"""Single-space J人情侣APP API. Run behind a TLS proxy as app:application."""

import calendar
import datetime
import hashlib
import json
import os
import re
import sqlite3
from contextlib import contextmanager
from http import HTTPStatus
from pathlib import Path


MAX_BYTES = 4 * 1024 * 1024
KEEP_REVISIONS = 30
EMPTY = dict(version=1, profile={}, events=[], activities=[], logs=[], cycles=[])
BEARER = re.compile(r"Bearer ([A-Za-z0-9_-]{43})")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


@contextmanager
def database(*, initialize=False):
    directory = Path(os.environ.get("JCP_DATA_DIR", "/var/lib/jcp")).resolve()
    if initialize:
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    # An absent mount or misconfiguration must never silently start a new space.
    mode = "rwc" if initialize else "rw"
    uri = (directory / "jcp.sqlite3").as_uri() + "?mode=" + mode
    db = sqlite3.connect(uri, uri=True, timeout=5, isolation_level=None)
    try:
        db.execute("PRAGMA synchronous=FULL")
        yield db
        db.commit()
    finally:
        db.close()  # Rolls back any unsuccessful transaction.


def digest(secret):
    return hashlib.sha256(secret.encode("ascii")).digest()


def add_snapshot(db, current, document):
    """Caller holds a write lock and has compared the expected revision."""
    revision = current + 1
    db.execute("INSERT INTO snapshots(revision,document) VALUES(?,?)", (revision, document))
    db.execute("DELETE FROM snapshots WHERE revision <= ?", (revision - KEEP_REVISIONS,))
    return revision


def require(condition):
    if not condition:
        raise ValueError("Invalid document")


def identifier(value):
    return (isinstance(value, str) and value.strip() and
            len(value.encode("utf-16-le")) <= 256 and not re.search(r"[\x00-\x1f]", value))


def date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return False
    datetime.date.fromisoformat(value)  # Also checks the actual month length.
    return True


def optional_date(value):
    return value == "" or date(value)


def text(value):
    return isinstance(value, str)


def title(value):
    return text(value) and value.strip()


def integer(low, high):
    # JSON true/false must not pass as the integers 1/0.
    return lambda value: type(value) is int and low <= value <= high


def flag(value):
    return type(value) is bool


def personality(value):
    return text(value) and (value == "" or re.fullmatch(r"[EI][SN][TF][JP]", value) is not None)


PROFILE = dict(nameA=text, nameB=text, since=optional_date)
MBTI = dict(male=personality, female=personality)
COLLECTIONS = {
    "events": dict(id=identifier, title=title, month=integer(1, 12), day=integer(1, 31),
                   lunar=flag, remind=flag),
    "activities": dict(id=identifier, title=title, score=integer(1, 5), companions=text,
                       plan=optional_date, notes=text),
    "logs": dict(id=identifier, activityId=identifier, date=date, companions=text, diary=text),
    "cycles": dict(id=identifier, start=date, end=optional_date),
}


def fields(obj, schema):
    require(isinstance(obj, dict) and obj.keys() == schema.keys())
    require(all(check(obj[key]) for key, check in schema.items()))


def validate(data):
    """Accept snapshots from before and after MBTI support, including restores."""
    require(isinstance(data, dict) and data.keys() - {"mbti"} == EMPTY.keys())
    require(type(data["version"]) is int and data["version"] == 1)
    if "mbti" in data:
        fields(data["mbti"], MBTI)
    if data["profile"] != {}:
        fields(data["profile"], PROFILE)
    ids = {}
    for kind, schema in COLLECTIONS.items():
        require(isinstance(data[kind], list))
        ids[kind] = set()
        for item in data[kind]:
            fields(item, schema)
            require(item["id"] not in ids[kind])
            ids[kind].add(item["id"])
            if kind == "events":
                last = 30 if item["lunar"] else calendar.monthrange(2000, item["month"])[1]
                require(item["day"] <= last)
            if kind == "logs":
                require(item["activityId"] in ids["activities"])
    latest = ""
    for period in sorted(data["cycles"], key=lambda item: item["start"]):
        require(period["start"] > latest)
        latest = period["end"] or period["start"]
        require(latest >= period["start"])


def unique_keys(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj


class Problem(Exception):
    def __init__(self, status, error):
        self.status = status
        self.error = error


def read_update(env, with_mbti):
    if env.get("CONTENT_TYPE", "").partition(";")[0].strip().lower() != "application/json":
        raise Problem(415, "json_required")
    size = env.get("CONTENT_LENGTH") or ""
    if not re.fullmatch(r"[0-9]{1,10}", size):
        raise Problem(411, "length_required")
    size = int(size)
    if size > MAX_BYTES:
        raise Problem(413, "too_large")
    try:
        raw = env["wsgi.input"].read(size)
        require(len(raw) == size)
        obj = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys)
        require(isinstance(obj, dict) and obj.keys() == {"revision", "data"})
        require(type(obj["revision"]) is int and 0 <= obj["revision"] < 2**53)
        data = obj["data"]
        validate(data)
        require(with_mbti or "mbti" not in data)
        document = encode(data)
        document.encode("utf-8")  # Reject unpaired surrogate escapes before SQLite.
        return obj["revision"], data, document
    except (ValueError, RecursionError):
        raise Problem(400, "invalid_document") from None


def authorize(db, key):
    if not db.execute("SELECT 1 FROM devices WHERE digest=?", (key,)).fetchone():
        raise Problem(401, "unauthorized")


def read_snapshot(db, revision):
    row = db.execute("SELECT document FROM snapshots WHERE revision=?", (revision,)).fetchone()
    return json.loads(row[0])


def dispatch(env):
    path = env.get("PATH_INFO")
    method = env.get("REQUEST_METHOD")
    if path == "/health" and method == "GET":
        with database() as db:
            if not db.execute("SELECT revision FROM snapshots LIMIT 1").fetchone():
                raise Problem(503, "unavailable")
        return 200, {"ok": True}, []
    if path != "/v1/data":
        raise Problem(404, "not_found")
    if method not in ("GET", "PUT"):
        return 405, {"error": "method_not_allowed"}, [("Allow", "GET, PUT")]
    match = BEARER.fullmatch(env.get("HTTP_AUTHORIZATION", ""))
    if not match:
        raise Problem(401, "unauthorized")
    key = digest(match[1])
    with_mbti = env.get("QUERY_STRING") == "features=mbti"
    with database() as db:
        if method == "PUT":
            # Don't read untrusted bodies before authentication or hold a
            # database write lock while the network or JSON decoder is busy.
            authorize(db, key)
            expected, data, document = read_update(env, with_mbti)
            db.execute("BEGIN IMMEDIATE")
        else:
            db.execute("BEGIN")
        # Check again inside the transaction in case this device was revoked.
        authorize(db, key)
        revision = db.execute("SELECT MAX(revision) FROM snapshots").fetchone()[0]
        if revision is None:
            raise Problem(503, "unavailable")
        if method == "GET":
            etag = f'"{revision}"'
            if env.get("HTTP_IF_NONE_MATCH") == etag:
                return 304, None, [("ETag", etag)]
            data = read_snapshot(db, revision)
        else:
            if expected != revision:
                raise Problem(409, "revision_conflict")
            # Older clients and legacy imports don't know this field. Preserve
            # it from the checked revision while holding the same write lock.
            if "mbti" not in data:
                current = read_snapshot(db, revision)
                if "mbti" in current:
                    data["mbti"] = current["mbti"]
                    document = encode(data)
            revision = add_snapshot(db, revision, document)
        # v1.1.0 strictly validates the exact six data keys on both GET and PUT.
        if with_mbti:
            data.setdefault("mbti", {"male": "", "female": ""})
        else:
            data.pop("mbti", None)
        payload = {"revision": revision, "data": data}
        return 200, payload, [("ETag", f'"{revision}"')]


def application(environ, start_response):
    try:
        status, payload, headers = dispatch(environ)
    except Problem as exc:
        status, payload, headers = exc.status, {"error": exc.error}, []
        if status == 401:
            headers.append(("WWW-Authenticate", "Bearer"))
    except (sqlite3.Error, OSError, ValueError):
        # Do not send database paths, records, or the original exception.
        status, payload, headers = 503, {"error": "unavailable"}, []
    headers.extend([("Cache-Control", "private, no-store"), ("X-Content-Type-Options", "nosniff")])
    body = b""
    if status != 304:
        body = encode(payload).encode("utf-8")
        headers.extend([("Content-Type", "application/json; charset=utf-8"),
                        ("Content-Length", str(len(body)))])
    start_response(f"{status} {HTTPStatus(status).phrase}", headers)
    return [body]
