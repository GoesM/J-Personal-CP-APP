"""A separate handbook, filtered on the server before serialization."""

import hashlib

import identity
import memories
from memories import Problem, ROLES, UUID


CATEGORIES = (
    ("food", "饮食口味", "Utensils"),
    ("style", "穿搭配饰", "Shirt"),
    ("fun", "兴趣娱乐", "Gamepad2"),
    ("gift", "鲜花礼物", "Gift"),
    ("daily", "生活习惯", "House"),
    ("love", "恋爱偏好", "Heart"),
    ("pet", "动植物", "Cat"),
    ("size", "尺码信息", "Ruler"),
    ("health", "健康注意", "HeartPulse"),
    ("other", "其他", "Tags"),
)
BUILTINS = {key for key, _, _ in CATEGORIES}
ICONS = {icon for _, _, icon in CATEGORIES} | {"Coffee", "Camera", "Music", "Flower2", "BookHeart", "MapPin"}
ATTITUDES = ("love", "like", "dislike", "caution", "info")
ITEM_FIELDS = {"id", "subject", "categoryId", "attitude", "title", "notes", "private", "pinned", "photoId"}


def create_tables(db):
    db.execute("""
        CREATE TABLE like_categories (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, icon TEXT NOT NULL, position INTEGER NOT NULL
        ) WITHOUT ROWID""")
    db.executemany("INSERT INTO like_categories VALUES(?,?,?,?)",
                   ((*row, i) for i, row in enumerate(CATEGORIES)))
    # The two revisions diverge on private changes, so even an ETag or a
    # conflict on a shared edit cannot report a partner's private activity.
    db.execute("""
        CREATE TABLE like_revisions (
            actor TEXT PRIMARY KEY REFERENCES identities(actor), revision INTEGER NOT NULL DEFAULT 0
        ) WITHOUT ROWID""")
    db.executemany("INSERT INTO like_revisions(actor) VALUES(?)", ((actor,) for actor in ROLES))
    db.execute("""
        CREATE TABLE like_items (
            id TEXT PRIMARY KEY, subject TEXT NOT NULL,
            category_id TEXT NOT NULL REFERENCES like_categories(id) DEFERRABLE INITIALLY DEFERRED,
            attitude TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL,
            private INTEGER NOT NULL, pinned INTEGER NOT NULL,
            photo_id TEXT UNIQUE, media_id TEXT UNIQUE REFERENCES media(id),
            author TEXT NOT NULL REFERENCES identities(actor), editor TEXT NOT NULL REFERENCES identities(actor),
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        ) WITHOUT ROWID""")
    # Keep private actions entirely separate, including sequence numbers.
    db.execute("""
        CREATE TABLE private_like_audit (
            at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL
        )""")


def upload_key(session, photo_id):
    # Originals in the album API require UUIDs. The internal prefix cannot
    # be selected via any album, cover, thumbnail or ordinary download route.
    # Unattached parts are reachable only from this authenticated session.
    return "like:" + hashlib.sha256(session + photo_id.encode("ascii")).hexdigest()


def media_key(db, actor, session, photo_id):
    row = db.execute("""
        SELECT media_id FROM like_items WHERE photo_id=? AND (private=0 OR author=?)
    """, (photo_id, actor)).fetchone()
    if row:
        return row[0]
    # An uploader may have attached the file to someone else's shared item
    # which later became private. Never return an attached file as staging.
    key = upload_key(session, photo_id)
    if db.execute("SELECT 1 FROM like_items WHERE media_id=?", (key,)).fetchone():
        raise Problem(404, "media_not_found")
    return key


def revision(db, actor):
    return db.execute("SELECT revision FROM like_revisions WHERE actor=?", (actor,)).fetchone()[0]


def handbook(db, actor):
    categories = [
        dict(id=key, title=title, icon=icon)
        for key, title, icon in db.execute("SELECT id,title,icon FROM like_categories ORDER BY position")
    ]
    items = []
    for row in db.execute("""
        SELECT id,subject,category_id,attitude,title,notes,private,pinned,photo_id,
               author,editor,created_at,updated_at
        FROM like_items WHERE private=0 OR author=? ORDER BY updated_at DESC,id
    """, (actor,)):
        items.append(dict(id=row[0], subject=row[1], categoryId=row[2], attitude=row[3], title=row[4],
                          notes=row[5], private=bool(row[6]), pinned=bool(row[7]), photoId=row[8] or "",
                          author=row[9], editor=row[10], createdAt=row[11], updatedAt=row[12]))
    return dict(revision=revision(db, actor), categories=categories, items=items)


def _require(valid):
    if not valid:
        raise Problem(400, "invalid_document")


def _text(value, limit, *, optional=False):
    _require(isinstance(value, str) and (optional or value.strip()) and "\0" not in value)
    try:
        _require(len(value.encode("utf-16-le")) <= 2 * limit)
    except UnicodeError:
        raise Problem(400, "invalid_document") from None


def _categories(db, actor, categories):
    _require(isinstance(categories, list) and 1 <= len(categories) <= 30)
    ids, titles = set(), set()
    for category in categories:
        _require(isinstance(category, dict) and category.keys() == {"id", "title", "icon"})
        key, title, icon = category["id"], category["title"], category["icon"]
        _text(title, 16)
        _require(isinstance(icon, str) and icon in ICONS)
        _require(isinstance(key, str) and (key in BUILTINS or UUID.fullmatch(key)) and key not in ids)
        _require(title.strip().casefold() not in titles)
        ids.add(key)
        titles.add(title.strip().casefold())
    _require("other" in ids)
    if any(key not in ids for key, in db.execute("SELECT DISTINCT category_id FROM like_items")):
        raise Problem(409, "category_in_use")
    db.execute("DELETE FROM like_categories")
    db.executemany("INSERT INTO like_categories VALUES(?,?,?,?)",
                   ((c["id"], c["title"], c["icon"], i) for i, c in enumerate(categories)))
    memories.record(db, memories.timestamp(), actor, "修改", "喜好分类", "分类列表")


def _validate(db, item):
    _require(isinstance(item, dict) and item.keys() == ITEM_FIELDS)
    _require(item["subject"] in ROLES and item["attitude"] in ATTITUDES)
    _require(type(item["private"]) is bool and type(item["pinned"]) is bool)
    _text(item["title"], 120)
    _text(item["notes"], 4000, optional=True)
    key, photo = item["categoryId"], item["photoId"]
    _require(isinstance(key, str) and (key in BUILTINS or UUID.fullmatch(key)))
    _require(db.execute("SELECT 1 FROM like_categories WHERE id=?", (key,)).fetchone())
    _require(photo == "" or (isinstance(photo, str) and UUID.fullmatch(photo)))


def _item(db, actor, session, key, item):
    """Save one item, or delete when item is None. Return who needs a new revision."""
    _require(isinstance(key, str) and UUID.fullmatch(key))
    previous = db.execute("""
        SELECT author,created_at,private,photo_id,media_id FROM like_items WHERE id=?
    """, (key,)).fetchone()
    stamp = memories.timestamp()
    author, created, was_private, prior_photo, prior_media = previous or (actor, stamp, False, None, None)
    if was_private and author != actor:
        raise Problem(403, "forbidden")
    media_id = None
    if item is None:
        if not previous:
            raise Problem(403, "forbidden")
        db.execute("DELETE FROM like_items WHERE id=?", (key,))
        action, private = "删除", was_private
    else:
        action = "修改" if previous else "新增"
        private = item["private"]
        if private != was_private and author != actor:
            raise Problem(403, "forbidden")
        if private and not identity.locked(db, author):
            raise Problem(403, "private_requires_pin")
        photo_id = item["photoId"] or None
        if photo_id and photo_id == prior_photo:
            media_id = prior_media
        elif photo_id:
            media_id = upload_key(session, photo_id)
            if (not db.execute("SELECT 1 FROM media WHERE id=?", (media_id,)).fetchone()
                    or db.execute("SELECT 1 FROM like_items WHERE photo_id=?", (photo_id,)).fetchone()):
                raise Problem(400, "missing_media")
        db.execute("""
            INSERT INTO like_items
                (id,subject,category_id,attitude,title,notes,private,pinned,photo_id,media_id,
                 author,editor,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET
                subject=excluded.subject,category_id=excluded.category_id,attitude=excluded.attitude,
                title=excluded.title,notes=excluded.notes,private=excluded.private,pinned=excluded.pinned,
                photo_id=excluded.photo_id,media_id=excluded.media_id,
                editor=excluded.editor,updated_at=excluded.updated_at
        """, (key, item["subject"], item["categoryId"], item["attitude"], item["title"], item["notes"],
              int(private), int(item["pinned"]), photo_id, media_id, author, actor, created, stamp))
    if prior_media and prior_media != media_id:
        # No album or other entry can reference it. Cascades remove all parts.
        db.execute("DELETE FROM media WHERE id=?", (prior_media,))
    if private:
        db.execute("INSERT INTO private_like_audit(at,actor,action) VALUES(?,?,?)", (stamp, actor, action))
    else:
        memories.record(db, stamp, actor, action, "喜好", "共享条目")
    return not private or bool(previous and not was_private)


def update(db, actor, session, obj, encode):
    _require(isinstance(obj, dict) and obj.get("action") in ("save", "delete", "categories"))
    field = {"save": "item", "delete": "id", "categories": "categories"}[obj["action"]]
    _require(obj.keys() == {"revision", "action", field})
    _require(type(obj["revision"]) is int and 0 <= obj["revision"] < 2**53)
    if obj["revision"] != revision(db, actor):
        raise Problem(409, "revision_conflict")
    if field == "categories":
        _categories(db, actor, obj["categories"])
        both = True
    else:
        if field == "item":
            _validate(db, obj["item"])
        key = obj["item"]["id"] if field == "item" else obj["id"]
        both = _item(db, actor, session, key, obj.get("item"))
    db.execute("UPDATE like_revisions SET revision=revision+1 WHERE actor=? OR ?", (actor, int(both)))
    result = handbook(db, actor)
    # Keep each visibility group below 2 MiB, so a shared edit cannot cause
    # the other actor's combined response to overflow the native read limit.
    if field == "item":
        group = [row for row in result["items"] if row["private"] == obj["item"]["private"]]
        if len(encode(group).encode("utf-8")) > 2 * 1024 * 1024:
            raise Problem(413, "too_large")
    return result
