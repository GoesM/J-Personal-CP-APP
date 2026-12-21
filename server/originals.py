"""Immutable original files, streamed in 2 MiB pieces, separate from previews."""

import base64
import hashlib
import io
import math
import os
import re
import struct
import tempfile
import threading
import warnings
from contextlib import contextmanager
from pathlib import Path
from typing import NamedTuple

from PIL import Image, ImageOps

import memories
from memories import Problem


CHUNK = 2 * 1024 * 1024
MAX_FILE = 50 * 1024 * 1024
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
PIXELS = {"JPEG": 80_000_000, "PNG": 40_000_000, "WEBP": 13_000_000}
SUFFIXES = {"image/jpeg": ("jpg", "jpeg"), "image/png": ("png",), "image/webp": ("webp",)}
_lock = threading.Lock()


def create_tables(db):
    # A pending upload has no media row. Completion atomically publishes both
    # JPEGs and makes the original follow the lifetime of the indexed photos.
    db.execute("""
        CREATE TABLE originals (
            session INTEGER PRIMARY KEY AUTOINCREMENT,
            media_id TEXT UNIQUE NOT NULL,
            size INTEGER NOT NULL, sha256 TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
            staged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            ready_id TEXT UNIQUE REFERENCES media(id) ON DELETE CASCADE,
            CHECK (ready_id IS NULL OR ready_id=media_id)
        )""")
    db.execute("""
        CREATE TABLE original_chunks (
            session INTEGER NOT NULL REFERENCES originals(session) ON DELETE CASCADE,
            part INTEGER NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY(session, part)
        ) WITHOUT ROWID""")


def safe_name(name, mime):
    leaf = re.split(r"[/\\]", name)[-1]
    leaf = re.sub(r'[<>:"|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]', "_", leaf)
    leaf = leaf.strip(" .")
    stem, dot, ext = leaf.rpartition(".")
    if not dot:
        stem = leaf
    if ext.lower() not in SUFFIXES[mime]:
        ext = SUFFIXES[mime][0]
    stem = stem.strip(" .") or "JCP"
    if re.fullmatch(r"(?i)con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]", stem.split(".")[0].rstrip()):
        stem = "_" + stem
    # Keep complete UTF-8 characters, reserve space for the matching extension.
    stem = stem.encode("utf-8")[:179 - len(ext)].decode("utf-8", errors="ignore").rstrip(" .")
    return stem + "." + ext


class Metadata(NamedTuple):
    size: int
    sha256: str
    name: str
    mime: str


class Part(NamedTuple):
    media_id: str
    index: int
    meta: Metadata
    raw: bytes

    @property
    def final(self):
        return (self.index + 1) * CHUNK >= self.meta.size


def parse(media_id, index, obj):
    if not isinstance(obj, dict) or obj.keys() != {"size", "sha256", "name", "mime", "chunk"}:
        raise Problem(400, "invalid_chunk")
    size, mime, name, digest = obj["size"], obj["mime"], obj["name"], obj["sha256"]
    if type(size) is not int or size <= 0:
        raise Problem(400, "invalid_size")
    if size > MAX_FILE:
        raise Problem(413, "too_large")
    if (not isinstance(mime, str) or mime not in FORMATS or not isinstance(name, str)
            or not 1 <= len(name) <= 1024 or not isinstance(digest, str)
            or not re.fullmatch(r"[a-f0-9]{64}", digest)):
        raise Problem(400, "invalid_metadata")
    expected = min(CHUNK, size - index * CHUNK)
    if (expected <= 0 or not isinstance(obj["chunk"], str)
            or len(obj["chunk"]) != 4 * ((expected + 2) // 3)):
        raise Problem(400, "invalid_chunk")
    try:
        raw = base64.b64decode(obj["chunk"], validate=True)
        if len(raw) != expected:
            raise ValueError()
        meta = Metadata(size, digest, safe_name(name, mime), mime)
    except ValueError:
        raise Problem(400, "invalid_chunk") from None
    return Part(media_id, index, meta, raw)


def describe(db, media_id):
    row = db.execute("""
        SELECT o.size,o.name,o.mime,length(m.image)
        FROM media m LEFT JOIN originals o ON o.ready_id=m.id WHERE m.id=?
    """, (media_id,)).fetchone()
    if not row:
        raise Problem(404, "media_not_found")
    if row[0] is None:
        return dict(original=False, size=row[3], name=f"JCP-{media_id}.jpg", mime="image/jpeg")
    return dict(original=True, size=row[0], name=row[1], mime=row[2])


def download(db, media_id, index):
    info = describe(db, media_id)
    start = index * CHUNK
    if start >= info["size"]:
        raise Problem(400, "invalid_index")
    if info["original"]:
        row = db.execute("""
            SELECT o.sha256,c.content FROM originals o JOIN original_chunks c ON c.session=o.session
            WHERE o.ready_id=? AND c.part=?
        """, (media_id, index)).fetchone()
        if not row or len(row[1]) != min(CHUNK, info["size"] - start):
            raise Problem(503, "unavailable")
        digest, raw = row
    else:
        # An older upload only retained its bounded JPEG. Never label it as
        # the photographer's original or invent a checksum for a missing file.
        image = db.execute("SELECT image FROM media WHERE id=?", (media_id,)).fetchone()[0]
        raw = image[start:start + CHUNK]
        digest = hashlib.sha256(image).hexdigest()
    return {**info, "sha256": digest, "chunk": base64.b64encode(raw).decode("ascii")}


def state(db, part):
    """Validate ordering and immutability. Return (session, already_received)."""
    row = db.execute("""
        SELECT session,size,sha256,name,mime FROM originals WHERE media_id=?
    """, (part.media_id,)).fetchone()
    if not row:
        if (db.execute("SELECT 1 FROM media WHERE id=?", (part.media_id,)).fetchone()
                or db.execute("SELECT 1 FROM authors WHERE kind='photos' AND item_id=?",
                              (part.media_id,)).fetchone()):
            raise Problem(409, "media_conflict")
        if part.index != 0:
            raise Problem(409, "out_of_order")
        return None, False
    if row[1:] != part.meta:
        raise Problem(409, "media_conflict")
    session = row[0]
    count = db.execute("SELECT count(*) FROM original_chunks WHERE session=?", (session,)).fetchone()[0]
    if part.index > count:
        raise Problem(409, "out_of_order")
    if part.index < count:
        prior = db.execute("SELECT content FROM original_chunks WHERE session=? AND part=?",
                           (session, part.index)).fetchone()
        if not prior or prior[0] != part.raw:
            raise Problem(409, "media_conflict")
        return session, True
    return session, False


def prepare(db, part):
    """Validate the final file before acquiring the SQLite writer lock."""
    if not part.final:
        return None
    with tempfile.TemporaryFile() as source:
        db.execute("BEGIN")
        try:
            session, duplicate = state(db, part)
            if duplicate:
                return None
            digest = hashlib.sha256()
            for (data,) in db.execute(
                    "SELECT content FROM original_chunks WHERE session=? ORDER BY part", (session,)):
                source.write(data)
                digest.update(data)
            source.write(part.raw)
            digest.update(part.raw)
            if source.tell() != part.meta.size or digest.hexdigest() != part.meta.sha256:
                raise Problem(400, "checksum_mismatch")
        finally:
            db.rollback()  # end the read snapshot, even on retries
        source.seek(0)
        return session, previews(source, FORMATS[part.meta.mime])


def upload(db, part, prepared):
    session, duplicate = state(db, part)
    if not duplicate:
        if part.final and (not prepared or prepared[0] != session):
            # Staged data expired or was replaced while the decoder ran.
            raise Problem(409, "media_conflict")
        if session is None:
            session = db.execute("""
                INSERT INTO originals(media_id,size,sha256,name,mime) VALUES(?,?,?,?,?)
            """, (part.media_id, *part.meta)).lastrowid
        db.execute("INSERT INTO original_chunks(session,part,content) VALUES(?,?,?)",
                   (session, part.index, part.raw))
        if part.final:
            db.execute("INSERT INTO media(id,image,thumb) VALUES(?,?,?)", (part.media_id, *prepared[1]))
            db.execute("UPDATE originals SET ready_id=media_id WHERE session=?", (session,))
    if duplicate:
        # A client may restart a completed transfer from index zero after a lost
        # acknowledgement. Keep it alive while the remaining retries arrive.
        db.execute("UPDATE media SET staged_at=CURRENT_TIMESTAMP WHERE id=?", (part.media_id,))
    if not part.final:
        db.execute("UPDATE originals SET staged_at=CURRENT_TIMESTAMP WHERE session=? AND ready_id IS NULL",
                   (session,))
    memories.cleanup(db)
    return {"ok": True, "complete": part.final}


@contextmanager
def preview_slot():
    # Both Gunicorn workers share a limited memory budget. Lock the decoder
    # only; downloads and unrelated data writes can run during image processing.
    with _lock:
        if os.name == "posix":
            import fcntl
            path = Path(os.environ.get("JCP_DATA_DIR", "/var/lib/jcp")) / ".preview.lock"
            with path.open("ab") as fd:
                fcntl.flock(fd.fileno(), fcntl.LOCK_EX)
                yield
        else:
            yield


def check_size(fmt, width, height):
    if min(width, height) < 1 or max(width, height) > 65535 or width * height > PIXELS[fmt]:
        raise Problem(422, "image_too_large")


def check_webp(source):
    # Pillow can initialize the native WebP animation decoder during open().
    # Read the canvas dimensions first, before it allocates decoded buffers.
    head = source.read(30)
    source.seek(0)
    if len(head) < 25 or head[:4] != b"RIFF" or head[8:12] != b"WEBP":
        raise ValueError()
    kind = head[12:16]
    if kind == b"VP8X" and len(head) == 30:
        width = int.from_bytes(head[24:27], "little") + 1
        height = int.from_bytes(head[27:30], "little") + 1
    elif kind == b"VP8L" and head[20] == 0x2F:
        packed = int.from_bytes(head[21:25], "little")
        width, height = (packed & 0x3FFF) + 1, ((packed >> 14) & 0x3FFF) + 1
    elif kind == b"VP8 " and head[23:26] == b"\x9d\x01\x2a":
        width, height = (v & 0x3FFF for v in struct.unpack_from("<HH", head, 26))
    else:
        raise ValueError()
    check_size("WEBP", width, height)


def fit(width, height, edge):
    scale = min(1, edge / max(width, height))
    return max(1, round(width * scale)), max(1, round(height * scale))


def render(source, fmt):
    if fmt == "WEBP":
        check_webp(source)
    with Image.open(source, formats=[fmt]) as image:
        if image.format != fmt:
            raise ValueError()
        check_size(fmt, *image.size)
        if fmt == "JPEG":
            image.draft("RGB", fit(*image.size, 2560))
        image.load()
        orientation = image.getexif().get(274, 1)
        width, height = image.size
        target = fit(width, height, 2560)
        preview = Image.new("RGB", target, "white")
        # Work in bounded horizontal bands, including the filter support at
        # both edges. Avoid a second full-resolution copy for PNG alpha/EXIF.
        step = max(1, target[1] * 1_000_000 // (width * height))
        ratio = height / target[1]
        margin = min(math.ceil(3 * ratio), 1_000_000 // width)
        for y in range(0, target[1], step):
            stop = min(y + step, target[1])
            top = max(0, math.floor(y * ratio) - margin)
            bottom = min(height, math.ceil(stop * ratio) + margin)
            tile = image.crop((0, top, width, bottom))
            if "A" in tile.getbands() or "transparency" in tile.info:
                rgba = tile.convert("RGBA")
                tile = Image.new("RGB", rgba.size, "white")
                tile.paste(rgba, mask=rgba.getchannel("A"))
                rgba.close()
            elif tile.mode != "RGB":
                tile = tile.convert("RGB")
            area = (0, max(0, y * ratio - top), width, min(bottom - top, stop * ratio - top))
            resampling = getattr(Image, "Resampling", Image)
            preview.paste(tile.resize((target[0], stop - y), resampling.LANCZOS, box=area), (0, y))
            tile.close()
    preview.getexif()[274] = orientation
    return ImageOps.exif_transpose(preview)


def jpeg(image, quality):
    output = io.BytesIO()
    image.save(output, "JPEG", quality=quality)
    return output.getvalue()


def previews(source, fmt):
    try:
        with preview_slot(), warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with render(source, fmt) as preview:
                thumb = jpeg(preview.resize(fit(*preview.size, 480)), 80)
                for edge, quality in ((2560, 90), (2560, 78), (1920, 78), (1280, 65)):
                    if max(preview.size) > edge:
                        preview.thumbnail((edge, edge))
                    image = jpeg(preview, quality)
                    if len(image) + len(thumb) < 3 * 1024 * 1024 - 2048:
                        return image, thumb
                raise Problem(422, "image_too_large")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise Problem(422, "image_too_large") from None
    except (ValueError, OSError, SyntaxError, OverflowError, struct.error, IndexError,
            TypeError, KeyError, EOFError, RuntimeError, ZeroDivisionError):
        raise Problem(400, "invalid_image") from None
