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

import identity
import likes
import memories
import originals
import plans
from memories import Problem


MAX_BYTES = 4 * 1024 * 1024
KEEP_REVISIONS = 30
EMPTY = dict(version=1, profile={}, events=[], activities=[], logs=[], cycles=[])
BEARER = re.compile(r"Bearer ([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{43}))?")
PLAN_FEATURES = ("plans", "stars")
MEMORY_FEATURES = ("memories", *PLAN_FEATURES)
LIKE_ROUTES = ("likes", "likeThumb", "likeMedia", "likeOriginal")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def converted_document(data, revision):
    # A converted snapshot must fit back into a full PUT, including its envelope.
    document = encode(data)
    envelope = len(encode(dict(revision=revision, actor="female", data=None))) - len("null")
    if len(document.encode("utf-8")) + envelope > MAX_BYTES:
        raise Problem(413, "too_large")
    return document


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
        db.execute("PRAGMA foreign_keys=ON")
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


def star_score(value):
    return type(value) in (int, float) and 0.5 <= value <= 5 and value % 0.5 == 0


def flag(value):
    return type(value) is bool


def personality(value):
    return text(value) and (value == "" or re.fullmatch(r"[EI][SN][TF][JP]", value) is not None)


PROFILE = dict(nameA=text, nameB=text, since=optional_date)
PLAN_PROFILE = dict(**PROFILE, nickA=text, nickB=text)
MBTI = dict(male=personality, female=personality)
COLLECTIONS = {
    "events": dict(id=identifier, title=title, month=integer(1, 12), day=integer(1, 31),
                   lunar=flag, remind=flag),
    "activities": dict(id=identifier, title=title, score=integer(1, 5), companions=text,
                       plan=optional_date, notes=text),
    "logs": dict(id=identifier, activityId=identifier, date=date, companions=text, diary=text),
    "cycles": dict(id=identifier, start=date, end=optional_date),
}
TAGS = dict(date=optional_date, author=lambda value: value in memories.ROLES,
            **{key: lambda value: value == "" or identifier(value)
               for key in ("activityId", "eventId", "albumId")})
EXPANDED = {
    **COLLECTIONS,
    "albums": dict(id=identifier, title=lambda value: title(value) and len(value) <= 40),
    "photos": dict(id=lambda value: text(value) and memories.UUID.fullmatch(value), **TAGS),
    "logs": dict(id=identifier, diary=text, companions=text, **TAGS),
}
WITH_PLANS = {
    **EXPANDED,
    "activities": dict(id=identifier, title=title, score=star_score, companions=text, notes=text),
    "plans": dict(id=identifier, activityId=identifier, date=date, companions=text, notes=text,
                  logId=lambda value: value == "" or identifier(value)),
}


def fields(obj, schema):
    require(isinstance(obj, dict) and obj.keys() == schema.keys())
    require(all(check(obj[key]) for key, check in schema.items()))


def validate(data, *, expanded=False, with_plans=False):
    require(isinstance(data, dict))
    expanded = expanded or with_plans
    if expanded:
        keys = EMPTY.keys() | {"mbti", "photos", "albums", "coverId"}
        if with_plans:
            keys.add("plans")
        require(data.keys() == keys)
    else:
        require(data.keys() - {"mbti"} == EMPTY.keys())
    require(type(data["version"]) is int and data["version"] == 1)
    if "mbti" in data:
        fields(data["mbti"], MBTI)
    if data["profile"] != {}:
        fields(data["profile"], PLAN_PROFILE if with_plans else PROFILE)
    ids = {}
    collections = WITH_PLANS if with_plans else EXPANDED if expanded else COLLECTIONS
    for kind, schema in collections.items():
        require(isinstance(data[kind], list))
        ids[kind] = set()
        for item in data[kind]:
            fields(item, schema)
            require(item["id"] not in ids[kind])
            ids[kind].add(item["id"])
            if kind == "events":
                last = 30 if item["lunar"] else calendar.monthrange(2000, item["month"])[1]
                require(item["day"] <= last)
            if kind == "logs" and not expanded:
                require(item["activityId"] in ids["activities"])
    if expanded:
        require(text(data["coverId"]) and (not data["coverId"] or data["coverId"] in ids["photos"]))
        for kind in ("photos", "logs"):
            for item in data[kind]:
                for key, target in (("activityId", "activities"), ("eventId", "events"), ("albumId", "albums")):
                    require(not item[key] or item[key] in ids[target])
    if with_plans:
        linked = set()
        logs = {item["id"]: item["activityId"] for item in data["logs"]}
        for plan in data["plans"]:
            require(plan["activityId"] in ids["activities"])
            key = plan["logId"]
            if key:
                require(key not in linked and logs.get(key) == plan["activityId"])
                linked.add(key)
    latest = ""
    for period in sorted(data["cycles"], key=lambda item: item["start"]):
        require(period["start"] > latest)
        latest = period["end"] or period["start"]
        require(latest >= period["start"])


def unique_keys(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj


def read_json(env):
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
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys)
    except (ValueError, RecursionError):
        raise Problem(400, "invalid_document") from None


def read_update(obj, feature):
    expanded = feature in MEMORY_FEATURES
    try:
        expected = {"revision", "data", "actor"} if expanded else {"revision", "data"}
        require(isinstance(obj, dict) and obj.keys() == expected)
        require(not expanded or obj["actor"] in memories.ROLES)
        require(type(obj["revision"]) is int and 0 <= obj["revision"] < 2**53)
        data = obj["data"]
        validate(data, expanded=expanded, with_plans=feature in PLAN_FEATURES)
        if feature == "plans":
            require(all(type(row["score"]) is int for row in data["activities"]))
        require(feature or "mbti" not in data)
        document = encode(data)
        document.encode("utf-8")  # Reject unpaired surrogate escapes before SQLite.
        return obj["revision"], data, document, obj.get("actor")
    except (ValueError, RecursionError):
        raise Problem(400, "invalid_document") from None


def authorize(db, key):
    if not db.execute("SELECT 1 FROM devices WHERE digest=?", (key,)).fetchone():
        raise Problem(401, "unauthorized")


def read_snapshot(db, revision):
    row = db.execute("SELECT document FROM snapshots WHERE revision=?", (revision,)).fetchone()
    return json.loads(row[0])


def save_memories(db, revision, data, document, actor, *, feature=None):
    previous = read_snapshot(db, revision)
    # Only merge old client views. An administrative restore uses the exact
    # historical snapshot, even when its integer score matches a rounded one.
    if feature in ("memories", "plans") and "plans" in previous:
        if feature == "memories":
            data = plans.merge_legacy(previous, data)
            validate(data, with_plans=True)
        plans.preserve_scores(previous, data)
        document = converted_document(data, revision + 1)
    memories.check_media(db, data)
    memories.record_authors(db, previous, data, actor)
    memories.audit_changes(db, previous, data, actor)
    revision = add_snapshot(db, revision, document)
    memories.link_media(db, revision, data)
    return revision


def route(query, method):
    name, _, value = query.partition("=")
    if not query or (name == "features" and value in ("mbti", *MEMORY_FEATURES)):
        return "data", value
    if name == "identity":
        if (method == "GET" and value == "1") or (method == "PUT" and value in ("login", "pin", "logout")):
            return name, value
    if name == "likes" and value == "1":
        return name, value
    if name in ("original", "likeOriginal"):
        media_id, _, index = value.partition("&index=")
        if (memories.UUID.fullmatch(media_id) and re.fullmatch(r"0|[1-9][0-9]?", index)
                and int(index) * originals.CHUNK < originals.MAX_FILE):
            return name, (media_id, int(index))
        raise Problem(400, "invalid_query")
    if name in ("media", "thumb", "likeMedia", "likeThumb") and memories.UUID.fullmatch(value):
        if name != "media" and method == "PUT":
            raise Problem(405, "method_not_allowed")
        return name, value
    if name == "audit" and re.fullmatch(r"0|[1-9][0-9]{0,15}", value) and int(value) < 2**53:
        if method == "GET" or value == "0":
            return name, int(value)
    raise Problem(400, "invalid_query")


def check_version(db, name, value, method):
    if name == "identity" or name in LIKE_ROUTES:
        if memories.schema(db) < 4:
            raise Problem(426, "migration_required")
    elif name == "data" and value in PLAN_FEATURES:
        if memories.schema(db) < 3:
            raise Problem(426, "migration_required")
    elif name == "original":
        if memories.schema(db) < 2:
            raise Problem(426, "migration_required")
    elif name != "data" or value == "memories":
        if not memories.enabled(db):
            raise Problem(426, "migration_required")
    elif method == "PUT" and memories.enabled(db):
        raise Problem(426, "upgrade_required")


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
    session = digest(match[2]) if match[2] else None
    with database() as db:
        if method == "GET":
            db.execute("BEGIN")
        authorize(db, key)
        name, value = route(env.get("QUERY_STRING", ""), method)
        check_version(db, name, value, method)
        if name in LIKE_ROUTES:
            actor = identity.require_actor(db, key, session)
        if method == "PUT":
            # Don't read untrusted bodies before authentication or hold a
            # database write lock while the network or JSON decoder is busy.
            obj = read_json(env)
            if name == "data":
                expected, data, document, actor = read_update(obj, value)
            elif name in ("original", "likeOriginal"):
                media_id, index = value
                if name == "likeOriginal":
                    media_id = likes.upload_key(session, media_id)
                part = originals.parse(media_id, index, obj)
                del obj
                prepared = originals.prepare(db, part)
            elif name == "media":
                content = memories.parse_media(obj)
            db.execute("BEGIN IMMEDIATE")
            # Recheck for revocation or migration during a slow upload.
            authorize(db, key)
            check_version(db, name, value, method)
            if name in LIKE_ROUTES:
                actor = identity.require_actor(db, key, session)
            elif memories.schema(db) >= 4:
                if name == "data":
                    identity.check_writer(db, key, session, actor)
                elif name == "audit" and isinstance(obj, dict) and obj.get("actor") in memories.ROLES:
                    identity.check_writer(db, key, session, obj["actor"])
        if name == "identity":
            result = identity.status(db, key, session) if method == "GET" else identity.update(
                db, key, session, value, obj)
            return 200, result, []
        if name == "likes":
            result = likes.handbook(db, actor) if method == "GET" else likes.update(
                db, actor, session, obj, encode)
            return 200, result, []
        if name == "audit":
            result = memories.page(db, value) if method == "GET" else memories.personal_event(db, obj)
            return 200, result, []
        if name in ("original", "likeOriginal"):
            if method == "GET":
                media_id, index = value
                if name == "likeOriginal":
                    media_id = likes.media_key(db, actor, session, media_id)
                return 200, originals.download(db, media_id, index), []
            return 200, originals.upload(db, part, prepared), []
        if name in ("likeMedia", "likeThumb"):
            value = likes.media_key(db, actor, session, value)
            name = "thumb" if name == "likeThumb" else "media"
        if name in ("media", "thumb"):
            if method == "GET":
                result = memories.download(db, value, name == "thumb")
                if name == "media" and memories.schema(db) >= 2:
                    result.update(originals.describe(db, value))
                return 200, result, []
            return 200, memories.upload(db, value, content), []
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
            if value in MEMORY_FEATURES:
                revision = save_memories(db, revision, data, document, actor, feature=value)
            else:
                revision = add_snapshot(db, revision, document)
        if value != "stars" and "plans" in data:
            data = plans.project(data, with_plans=value == "plans")
        if value not in MEMORY_FEATURES and memories.enabled(db):
            memories.legacy(data)
        # v1.1.0 strictly validates the exact six data keys on both GET and PUT.
        if value:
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
