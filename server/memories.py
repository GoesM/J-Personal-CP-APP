"""Photo objects and change history for one authenticated couple space."""

import base64
import binascii
import datetime
import io
import re
import struct
import warnings

from PIL import Image


UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
AUDIT_PAGE = 50
ROLES = ("male", "female")
EVENTS = {
    "identity": ("选择", "身份", "当前设备"),
    "preferences": ("修改", "设置", "提醒与周期偏好"),
    "login": ("登录", "私人空间", "设备登录"),
    "logout": ("退出", "私人空间", "设备退出"),
}


class Problem(Exception):
    def __init__(self, status, error):
        self.status = status
        self.error = error


def schema(db):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version not in (0, 1, 2, 3, 4):
        raise Problem(503, "unsupported_schema")
    return version


def enabled(db):
    return schema(db) >= 1


def convert(data):
    """Convert legacy records without changing IDs or inferring new timestamps."""
    data.setdefault("mbti", {"male": "", "female": ""})
    data.setdefault("albums", [])
    data.setdefault("photos", [])
    data.setdefault("coverId", "")
    for item in data["logs"]:
        item.setdefault("eventId", "")
        item.setdefault("albumId", "")
        item.setdefault("author", "male")
    return data


def legacy(data):
    # Old clients cannot display standalone or undated diary entries.
    for key in ("albums", "photos", "coverId"):
        data.pop(key)
    keys = ("id", "activityId", "date", "companions", "diary")
    data["logs"] = [{k: row[k] for k in keys} for row in data["logs"]
                    if row["activityId"] and row["date"]]


def create_tables(db):
    # Execute statements separately. executescript would commit the surrounding
    # transaction before the migration (including a dry run) is complete.
    db.execute("""
        CREATE TABLE media (
            id TEXT PRIMARY KEY, image BLOB NOT NULL, thumb BLOB NOT NULL,
            staged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )""")
    db.execute("""
        CREATE TABLE photo_refs (
            revision INTEGER REFERENCES snapshots(revision) ON DELETE CASCADE,
            media_id TEXT REFERENCES media(id),
            PRIMARY KEY(revision, media_id)
        ) WITHOUT ROWID""")
    db.execute("CREATE INDEX media_versions ON photo_refs(media_id)")
    db.execute("""
        CREATE TABLE authors (
            kind TEXT NOT NULL, item_id TEXT NOT NULL, author TEXT NOT NULL,
            PRIMARY KEY(kind, item_id)
        ) WITHOUT ROWID""")
    db.execute("""
        CREATE TABLE audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
            kind TEXT NOT NULL, detail TEXT NOT NULL
        )""")


def cleanup(db):
    # Retained revisions always win, regardless of when the bytes were uploaded.
    version = schema(db)
    pending = 0
    if version >= 2:
        pending = db.execute("""
            DELETE FROM originals
            WHERE ready_id IS NULL AND staged_at < datetime('now', '-1 day')
        """).rowcount
    keep_likes = " AND NOT EXISTS (SELECT 1 FROM like_items WHERE media_id=media.id)" if version >= 4 else ""
    return pending + db.execute("""
        DELETE FROM media
        WHERE staged_at < datetime('now', '-1 day')
          AND NOT EXISTS (SELECT 1 FROM photo_refs WHERE media_id=media.id)
    """ + keep_likes).rowcount


def decode_jpeg(value, max_side):
    if not isinstance(value, str):
        raise ValueError()
    raw = base64.b64decode(value, validate=True)
    if not raw.startswith(b"\xff\xd8\xff") or not raw.endswith(b"\xff\xd9"):
        raise ValueError()
    # Read the frame dimensions before materializing any pixels. Restrict
    # Pillow to its JPEG decoder and reject truncated or multi-frame files.
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        with Image.open(io.BytesIO(raw), formats=["JPEG"]) as image:
            if image.format != "JPEG" or min(image.size) < 1 or max(image.size) > max_side:
                raise ValueError()
            image.load()
    return raw


def parse_media(obj):
    if not isinstance(obj, dict) or obj.keys() != {"image", "thumb"}:
        raise Problem(400, "invalid_media")
    try:
        return decode_jpeg(obj["image"], 2560), decode_jpeg(obj["thumb"], 480)
    except (ValueError, OSError, SyntaxError, binascii.Error, Image.DecompressionBombError,
            Warning, OverflowError, struct.error, IndexError, TypeError, KeyError):
        raise Problem(400, "invalid_jpeg") from None


def upload(db, media_id, content):
    # An acknowledged upload may be retried after a dropped connection. Reuse
    # the exact same pair only. Never replace bytes belonging to prior versions.
    prior = db.execute("SELECT image,thumb FROM media WHERE id=?", (media_id,)).fetchone()
    if prior is None:
        if schema(db) >= 2 and db.execute(
                "SELECT 1 FROM originals WHERE media_id=?", (media_id,)).fetchone():
            raise Problem(409, "media_conflict")
        if db.execute("SELECT 1 FROM authors WHERE kind='photos' AND item_id=?", (media_id,)).fetchone():
            raise Problem(409, "media_conflict")
        db.execute("INSERT INTO media(id,image,thumb) VALUES(?,?,?)", (media_id, *content))
    elif prior == content:
        db.execute("UPDATE media SET staged_at=CURRENT_TIMESTAMP WHERE id=?", (media_id,))
    else:
        raise Problem(409, "media_conflict")
    cleanup(db)
    return {"ok": True}


def download(db, media_id, thumb):
    sql = "SELECT thumb FROM media WHERE id=?" if thumb else "SELECT image FROM media WHERE id=?"
    row = db.execute(sql, (media_id,)).fetchone()
    if not row:
        raise Problem(404, "media_not_found")
    return {"image": base64.b64encode(row[0]).decode("ascii")}


def link_media(db, revision, data):
    db.executemany("INSERT INTO photo_refs(revision,media_id) VALUES(?,?)",
                   ((revision, photo["id"]) for photo in data["photos"]))
    cleanup(db)


def check_media(db, data):
    for photo in data["photos"]:
        if not db.execute("SELECT 1 FROM media WHERE id=?", (photo["id"],)).fetchone():
            raise Problem(400, "missing_media")


def record_authors(db, before, after, actor):
    # Keep ownership even across delete/recreate cycles. Administrative restores
    # use the recorded historical author, never the administrator as the owner.
    for kind in ("logs", "photos"):
        previous = {item["id"]: item["author"] for item in before.get(kind, [])}
        for item in after[kind]:
            key, author = item["id"], item["author"]
            if key in previous:
                if previous[key] != author:
                    raise Problem(400, "author_immutable")
                continue
            if actor != "unknown" and author != actor:
                raise Problem(400, "invalid_author")
            saved = db.execute("SELECT author FROM authors WHERE kind=? AND item_id=?",
                               (kind, key)).fetchone()
            if saved and saved[0] != author:
                raise Problem(400, "author_immutable")
            if not saved:
                db.execute("INSERT INTO authors(kind,item_id,author) VALUES(?,?,?)", (kind, key, author))


def timestamp(value=None):
    if value:
        when = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if not when.tzinfo:
            when = when.replace(tzinfo=datetime.timezone.utc)
        return when.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def record(db, at, actor, action, kind, detail):
    db.execute("INSERT INTO audit(at,actor,action,kind,detail) VALUES(?,?,?,?,?)",
               (at, actor, action, kind, detail))


def personal_event(db, obj):
    if (not isinstance(obj, dict) or obj.keys() != {"actor", "action"}
            or obj["actor"] not in ROLES or not isinstance(obj["action"], str)
            or obj["action"] not in EVENTS):
        raise Problem(400, "invalid_action")
    record(db, timestamp(), obj["actor"], *EVENTS[obj["action"]])
    return {"ok": True}


def page(db, before):
    rows = db.execute("""
        SELECT id,at,actor,action,kind,detail FROM audit
        WHERE id < ? ORDER BY id DESC LIMIT ?
    """, (before or 2**63 - 1, AUDIT_PAGE + 1)).fetchall()
    fields = ("id", "at", "actor", "action", "kind", "detail")
    return {"items": [dict(zip(fields, row)) for row in rows[:AUDIT_PAGE]],
            "more": len(rows) > AUDIT_PAGE}


def audit_title(title):
    # Never copy credentials pasted into a title, URLs, or multiline text.
    if re.search(r"(?i)jcp1\.|bearer\s|https?://|[a-z0-9_-]{32,}|[\x00-\x1f]", title):
        return "已隐藏名称"
    return title.strip()[:40]


def objects(data):
    # Summaries intentionally omit names, notes, companions, diary text,
    # cycle dates, filenames, identifiers, hashes, and image content.
    if data.get("profile"):
        detail = "姓名、爱称和相恋日" if "plans" in data else "昵称和相恋日"
        yield ("两人资料", ""), (data["profile"], detail)
    if any(data.get("mbti", {}).values()):
        yield ("MBTI", ""), (data["mbti"], "双方类型")
    for key, category in (("events", "纪念日"), ("activities", "活动"), ("cycles", "经期"),
                          ("albums", "相册"), ("photos", "照片"), ("logs", "日记")):
        for row in data.get(key, []):
            if key in ("activities", "events", "albums"):
                detail = audit_title(row["title"])
            elif key in ("photos", "logs"):
                detail = row["date"] or "未标日期"
            else:
                detail = "经期记录"
            yield (category, row["id"]), (row, detail)
    if data.get("plans"):
        titles = {item["id"]: audit_title(item["title"]) for item in data["activities"]}
        for row in data["plans"]:
            yield ("约会计划", row["id"]), (row, f'{row["date"]} · {titles[row["activityId"]]}')
    if data.get("coverId"):
        yield ("首页图片", ""), (data["coverId"], "首页封面")


def audit_changes(db, old, new, actor, *, at=None, imported=False):
    when = timestamp(at)
    left, right = dict(objects(old)), dict(objects(new))
    for key in dict.fromkeys((*left, *right)):
        # Renaming an activity changes its label, not each linked plan.
        if key in left and key in right and left[key][0] == right[key][0]:
            continue
        if imported:
            action = "历史导入"
        elif key not in left:
            action = "新增"
        elif key not in right:
            action = "删除"
        elif key[0] == "约会计划":
            before, after = left[key][0]["logId"], right[key][0]["logId"]
            if not before and after:
                action = "实现"
            elif before and not after:
                action = "撤销实现"
            else:
                action = "编辑"
        else:
            action = "修改"
        detail = (right.get(key) or left[key])[1]
        record(db, when, actor, action, key[0], detail)
