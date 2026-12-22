"""Run with python3 -B -m unittest -v test_api inside server/."""

import base64
import concurrent.futures
import copy
import hashlib
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import app
import manage
import memories
import originals
import plans


MBTI_QUERY = {"QUERY_STRING": "features=mbti"}
NEW_QUERY = {"QUERY_STRING": "features=memories"}
PLANS_QUERY = {"QUERY_STRING": "features=plans"}
STARS_QUERY = {"QUERY_STRING": "features=stars"}
PHOTO_ID = "0c884a12-1d3a-4220-8acd-6241a22ad9af"
MEDIA_QUERY = {"QUERY_STRING": "media=" + PHOTO_ID}
THUMB_QUERY = {"QUERY_STRING": "thumb=" + PHOTO_ID}
AUDIT_QUERY = {"QUERY_STRING": "audit=0"}


def example():
    return {
        "version": 1,
        "profile": dict(nameA="阿蓝", nameB="小雪", since="2024-02-29"),
        "events": [dict(id="e", title="七夕", month=7, day=7, lunar=True, remind=True)],
        "activities": [dict(id="a", title="猫咖", score=5, plan="", companions="", notes="")],
        "logs": [dict(id="l", activityId="a", date="2026-09-05", companions="", diary="下次再来🐈")],
        "cycles": [dict(id="c", start="2026-03-22", end="2026-03-25")],
    }


def request(secret=None, method="GET", path="/v1/data", value=None, **extra):
    body = value if isinstance(value, bytes) else app.encode(value).encode()
    env = {
        "REQUEST_METHOD": method, "PATH_INFO": path, "CONTENT_TYPE": "application/json",
        "CONTENT_LENGTH": str(len(body)), "wsgi.input": io.BytesIO(body), **extra,
    }
    if secret is not None:
        env["HTTP_AUTHORIZATION"] = "Bearer " + secret
    meta = {}

    def start(status, headers):
        meta["code"] = int(status[:3])
        meta["headers"] = dict(headers)

    raw = b"".join(app.application(env, start))
    return meta["code"], (json.loads(raw) if raw else None), meta["headers"]


def put(secret, revision, data, **extra):
    return request(secret, "PUT", value={"revision": revision, "data": data}, **extra)


def update(secret, revision, data, actor="female"):
    value = {"revision": revision, "data": data, "actor": actor}
    return request(secret, "PUT", value=value, **NEW_QUERY)


def update_plans(secret, revision, data, actor="male"):
    value = {"revision": revision, "data": data, "actor": actor}
    return request(secret, "PUT", value=value, **PLANS_QUERY)


def update_stars(secret, revision, data, actor="male"):
    value = {"revision": revision, "data": data, "actor": actor}
    return request(secret, "PUT", value=value, **STARS_QUERY)


def planned():
    data = plans.convert(memories.convert(example()))
    data["profile"].update(nickA="小蓝", nickB="小白")
    data["plans"].append(dict(id="p", activityId="a", date="2026-09-16",
                              companions="仅供测试的同行", notes="计划私密备注", logId=""))
    return data


def make_image(width=20, fmt="JPEG"):
    output = io.BytesIO()
    Image.new("RGB", (width, 12), "blue").save(output, fmt)
    return base64.b64encode(output.getvalue()).decode("ascii")


def media():
    return {"image": make_image(800), "thumb": make_image(120)}


def original_query(index=0, media_id=PHOTO_ID):
    return {"QUERY_STRING": f"original={media_id}&index={index}"}


def chunk(raw, index=0, name="合影.jpg", mime="image/jpeg"):
    part = raw[index * originals.CHUNK:(index + 1) * originals.CHUNK]
    return dict(chunk=base64.b64encode(part).decode("ascii"), size=len(raw),
                sha256=hashlib.sha256(raw).hexdigest(), name=name, mime=mime)


def photo_bytes(fmt="JPEG", size=(1600, 800), *, orientation=6):
    # Synthetic images only. No private files or credentials in fixtures.
    out = io.BytesIO()
    mode = "RGB" if fmt == "JPEG" else "RGBA"
    image = Image.new(mode, size, "blue" if mode == "RGB" else (20, 90, 120, 0))
    exif = image.getexif()
    exif[274], exif[270] = orientation, "synthetic metadata"
    image.save(out, fmt, exif=exif.tobytes())
    return out.getvalue()


def with_photo():
    doc = memories.convert(example())
    doc["albums"].append(dict(id="b", title="一起旅行"))
    doc["photos"].append(dict(id=PHOTO_ID, date="", activityId="a", eventId="e",
                              albumId="b", author="female"))
    doc["coverId"] = PHOTO_ID
    doc["logs"][0].update(activityId="", date="", albumId="b", eventId="e", author="female")
    return doc


class ApiTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name) / "仅测试"
        env = patch.dict(os.environ, JCP_DATA_DIR=str(self.directory))
        env.start()
        self.addCleanup(env.stop)
        manage.initialize()
        self.one = manage.issue("windows")
        self.two = manage.issue("android")

    def test_health_and_access_boundary(self):
        self.assertEqual(request(path="/health")[:2], (200, {"ok": True}))
        self.assertEqual(request(path="/v1/register")[0], 404)
        self.assertEqual(request(self.one, "DELETE")[0], 405)
        for secret in (None, "", "x" * 43, self.one + " "):
            for method in ("GET", "PUT"):
                code, body, headers = request(secret, method)
                self.assertEqual((code, body), (401, {"error": "unauthorized"}))
                self.assertIn("no-store", headers["Cache-Control"])
        self.assertEqual(request(self.one)[1], {"revision": 0, "data": app.EMPTY})

    def test_shared_data_etag_and_persistence(self):
        data = example()
        code, body, headers = put(self.one, 0, data)
        self.assertEqual(code, 200)
        self.assertEqual(body, {"revision": 1, "data": data})
        self.assertEqual(headers["ETag"], '"1"')
        manage.initialize()
        self.assertEqual(request(self.two, HTTP_IF_NONE_MATCH='"0"')[1], body)
        self.assertEqual(request(self.two, HTTP_IF_NONE_MATCH='"1"')[:2], (304, None))
        self.assertEqual(request(HTTP_IF_NONE_MATCH='"1"')[0], 401)
        self.assertEqual(put(self.two, 0, app.EMPTY)[0], 409)
        self.assertEqual(request(self.one)[1], body)

    def test_mbti_before_profile_setup_and_clear_one_side(self):
        self.assertEqual(request(**MBTI_QUERY)[0], 401)
        self.assertEqual(put(None, 0, app.EMPTY, **MBTI_QUERY)[0], 401)
        initial = request(self.one, **MBTI_QUERY)[1]
        blank = {"male": "", "female": ""}
        self.assertEqual(initial, {"revision": 0, "data": {**app.EMPTY, "mbti": blank}})
        for rev, (male, female) in enumerate([
            ("INTJ", ""), ("INTJ", "ENFP"), ("", "ENFP"), ("", ""),
        ]):
            doc = {**app.EMPTY, "mbti": {"male": male, "female": female}}
            code, response, headers = put(self.one, rev, doc, **MBTI_QUERY)
            self.assertEqual((code, response), (200, {"revision": rev + 1, "data": doc}))
            self.assertEqual(headers["ETag"], f'"{rev + 1}"')
            self.assertEqual(request(self.two, **MBTI_QUERY)[1], response)
            self.assertEqual(request(self.two, HTTP_IF_NONE_MATCH=headers["ETag"], **MBTI_QUERY)[0], 304)
            self.assertEqual(request(self.two)[1]["data"], app.EMPTY)

    def test_old_client_and_import_keep_new_client_choices(self):
        pair = {"male": "ISTJ", "female": "ESFP"}
        full = {**app.EMPTY, "mbti": pair}
        self.assertEqual(put(self.one, 0, full, **MBTI_QUERY)[0], 200)
        # A late 1.1.0 writer must refresh, even if only MBTI has changed.
        self.assertEqual(put(self.two, 0, example())[0], 409)
        self.assertEqual(request(self.two, HTTP_IF_NONE_MATCH='"0"')[1],
                         {"revision": 1, "data": app.EMPTY})
        imported = put(self.one, 1, example(), **MBTI_QUERY)[1]
        self.assertEqual(imported, {"revision": 2, "data": {**example(), "mbti": pair}})
        old = request(self.two)[1]["data"]
        self.assertEqual(old, example())
        old["profile"]["nameA"] = "小雨"
        self.assertEqual(put(self.two, 2, old)[:2], (200, {"revision": 3, "data": old}))
        self.assertEqual(put(self.one, 2, full, **MBTI_QUERY)[0], 409)
        manage.initialize()
        self.assertEqual(request(self.one, **MBTI_QUERY)[1],
                         {"revision": 3, "data": {**old, "mbti": pair}})

    def test_mbti_whitelist_and_legacy_shape(self):
        for value in [
            None, [], {}, {"male": "ISTJ"}, {"female": "ESFP"},
            {"male": "", "female": "", "token": "invalid"},
            *({"male": v, "female": ""} for v in
              (False, 0, None, [], {}, "intj", "ESTP ", " INFP", "ENTJ\n", "INTJ-A", "XXXX")),
            {"male": "", "female": "ABCD"},
        ]:
            code, body, _ = put(self.one, 0, {**app.EMPTY, "mbti": value}, **MBTI_QUERY)
            self.assertEqual((code, body), (400, {"error": "invalid_document"}))
        doc = {**app.EMPTY, "mbti": {"male": "INTJ", "female": "ENFP"}}
        self.assertEqual(put(self.one, 0, doc)[0], 400)
        self.assertEqual(put(self.one, 0, {**doc, "extra": 1}, **MBTI_QUERY)[0], 400)
        self.assertEqual(request(self.two)[1]["revision"], 0)
        for rev, code in enumerate("ISTJ ISFJ INFJ INTJ ISTP ISFP INFP INTP "
                                   "ESTP ESFP ENFP ENTP ESTJ ESFJ ENFJ ENTJ".split()):
            doc["mbti"] = {"male": code, "female": code}
            self.assertEqual(put(self.one, rev, doc, **MBTI_QUERY)[0], 200)

    def test_restore_both_legacy_and_mbti_snapshots(self):
        # Migration requires no rewriting of records, including the oldest ones.
        self.assertEqual(put(self.one, 0, example())[0], 200)
        pair = {"male": "ENTP", "female": "INFJ"}
        data = {**example(), "mbti": pair}
        self.assertEqual(put(self.two, 1, data, **MBTI_QUERY)[0], 200)
        self.assertEqual(manage.restore(1, 2), 3)
        self.assertEqual(request(self.two, **MBTI_QUERY)[1]["data"],
                         {**example(), "mbti": {"male": "", "female": ""}})
        self.assertEqual(manage.restore(2, 3), 4)
        self.assertEqual(request(self.one)[1], {"revision": 4, "data": example()})
        self.assertEqual(request(self.two, **MBTI_QUERY)[1], {"revision": 4, "data": data})

    def test_only_digests_are_persisted_and_revocation_is_independent(self):
        with app.database() as db:
            rows = db.execute("SELECT digest FROM devices").fetchall()
        self.assertEqual({row[0] for row in rows}, {app.digest(self.one), app.digest(self.two)})
        for file in self.directory.iterdir():
            self.assertFalse(self.one.encode() in file.read_bytes())
        with self.assertRaises(sqlite3.IntegrityError):
            manage.issue("windows")
        manage.revoke("windows")
        self.assertEqual(request(self.one)[0], 401)
        self.assertEqual(put(self.one, 0, example())[0], 401)
        self.assertEqual(request(self.two)[0], 200)
        renewed = manage.issue("windows")
        self.assertEqual(request(renewed)[0], 200)
        self.assertEqual(request(self.one)[0], 401)

    def test_device_revoked_during_upload(self):
        raw = app.encode({"revision": 0, "data": example()}).encode()

        class Upload(io.BytesIO):
            def read(self, n):
                manage.revoke("android")
                return super().read(n)

        status = request(self.two, "PUT", value=raw, **{"wsgi.input": Upload(raw)})[0]
        self.assertEqual(status, 401)
        self.assertEqual(request(self.one)[1]["revision"], 0)

    def test_two_simultaneous_writers(self):
        barrier = threading.Barrier(2, timeout=5)

        def writer(pair):
            secret, name = pair
            data = example()
            data["profile"]["nameA"] = name
            barrier.wait()
            return put(secret, 0, data)[0], name

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = dict(pool.map(writer, ((self.one, "A"), (self.two, "B"))))
        self.assertEqual(set(results), {200, 409})
        actual = request(self.one)[1]
        self.assertEqual(actual["revision"], 1)
        self.assertEqual(actual["data"]["profile"]["nameA"], results[200])

    def test_invalid_data_never_changes_store(self):
        docs = []
        for kind, field, value in [
            ("activities", "score", True), ("activities", "score", 0), ("activities", "score", 6),
            ("activities", "notes", None), ("activities", "id", "a\0b"), ("activities", "title", "  "),
            ("events", "remind", 1), ("events", "day", 31), ("events", "month", 13),
            ("logs", "activityId", "unknown"), ("logs", "date", "2026-02-29"),
            ("cycles", "end", "2026-03-20"), ("cycles", "start", "2026-3-1"),
        ]:
            doc = example()
            doc[kind][0][field] = value
            docs.append(doc)
        doc = example()
        doc["events"][0].update(lunar=False, month=2, day=30)
        docs.append(doc)
        doc = example()
        doc["cycles"].append(dict(id="second", start="2026-03-25", end=""))
        docs.append(doc)
        doc = example()
        doc["logs"].append(copy.copy(doc["logs"][0]))
        docs.append(doc)
        docs.extend([
            None, [], {}, {**app.EMPTY, "version": True}, {**app.EMPTY, "prefs": {}},
            {**app.EMPTY, "profile": {"token": "invalid"}}, {**app.EMPTY, "events": None},
        ])
        for i, data in enumerate(docs):
            with self.subTest(case=i):
                self.assertEqual(put(self.one, 0, data)[0], 400)
        self.assertEqual(request(self.two)[1]["revision"], 0)

    def test_wire_limits_and_json(self):
        self.assertEqual(request(self.one, "PUT", CONTENT_LENGTH=str(app.MAX_BYTES + 1))[0], 413)
        self.assertEqual(request(self.one, "PUT", CONTENT_LENGTH="")[0], 411)
        self.assertEqual(request(self.one, "PUT", CONTENT_TYPE="text/plain")[0], 415)
        self.assertEqual(put(self.one, True, example())[0], 400)
        raw = app.encode({"revision": 0, "data": example()}).encode()
        for body in (b"\xff", b"[" * 3000, raw[:-2], raw[:-1] + b',"revision":0}',
                     raw.replace("阿蓝".encode(), b"\\ud800")):
            self.assertEqual(request(self.one, "PUT", value=body)[0], 400)
        self.assertEqual(request(self.two)[1]["revision"], 0)

    def test_bounded_history_and_guarded_restore(self):
        with patch.object(app, "KEEP_REVISIONS", 3):
            for revision in range(3):
                data = example()
                data["profile"]["nameB"] = str(revision)
                self.assertEqual(put(self.one, revision, data)[0], 200)
            manage.initialize()
            with self.assertRaises(ValueError):
                manage.restore(0, 3)
            with self.assertRaises(ValueError):
                manage.restore(2, 2)
            self.assertEqual(manage.restore(1, 3), 4)
            self.assertEqual(request(self.two)[1]["data"]["profile"]["nameB"], "0")
            self.assertEqual(put(self.two, 3, app.EMPTY)[0], 409)
            with app.database() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM snapshots").fetchone()[0], 3)

    def test_missing_database_fails_closed(self):
        missing = self.directory / "unmounted"
        with patch.dict(os.environ, JCP_DATA_DIR=str(missing)):
            self.assertEqual(request(path="/health")[0], 503)
            self.assertEqual(request(self.one)[0], 503)
        self.assertFalse(missing.exists())

    def test_admin_cli(self):
        def cli(*args):
            proc = subprocess.run(
                [sys.executable, "-B", str(Path(__file__).with_name("manage.py")), *args],
                capture_output=True, check=True
            )
            self.assertEqual(proc.stderr, b"")
            return proc.stdout.decode().strip()

        cli("init")
        issued = cli("issue", "demo")
        self.assertTrue(len(issued) == 43 and request(issued)[0] == 200)
        self.assertTrue(issued not in cli("list"))
        cli("revoke", "demo")
        self.assertEqual(request(issued)[0], 401)
        self.assertTrue(cli("history").startswith("0\t"))
        self.assertIn("No changes", cli("migrate", "--dry-run"))
        self.assertIn("complete", cli("migrate"))
        self.assertIn("Already", cli("migrate"))
        self.assertEqual(cli("cleanup"), "0")

    def test_upgrade_dry_run_and_legacy_projection(self):
        for query in (NEW_QUERY, MEDIA_QUERY, THUMB_QUERY, AUDIT_QUERY):
            self.assertEqual(request(self.one, **query)[0], 426)
        self.assertEqual(put(self.one, 0, example())[0], 200)
        self.assertTrue(manage.migrate(dry_run=True))
        with app.database() as db:
            self.assertFalse(memories.enabled(db))
            self.assertFalse(db.execute("SELECT 1 FROM sqlite_master WHERE name='audit'").fetchone())
            self.assertEqual(app.read_snapshot(db, 1), example())
        data = {**example(), "mbti": {"male": "INTJ", "female": "INFP"}}
        self.assertEqual(put(self.one, 1, data, **MBTI_QUERY)[0], 200)
        self.assertTrue(manage.migrate())
        manage.initialize()
        self.assertFalse(manage.migrate())
        self.assertEqual(put(self.one, 2, example())[0], 426)
        self.assertEqual(put(self.one, 2, data, **MBTI_QUERY)[0], 426)
        self.assertEqual(request(self.one, **MBTI_QUERY)[1]["data"], data)
        self.assertEqual(request(self.one)[1]["data"], example())
        doc = request(self.one, **NEW_QUERY)[1]["data"]
        self.assertEqual(doc, memories.convert(copy.deepcopy(data)))
        self.assertEqual(doc["logs"][0]["author"], "male")
        self.assertEqual(request(self.two, HTTP_IF_NONE_MATCH='"2"', **NEW_QUERY)[0], 304)
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        self.assertEqual(len(rows), 6)
        self.assertEqual({row["actor"] for row in rows}, {"male"})
        self.assertEqual({row["kind"] for row in rows}, {"MBTI", "纪念日", "活动", "日记", "经期", "两人资料"})
        self.assertTrue(all(row["at"].endswith("Z") and row["action"] == "新增" for row in rows))
        self.assertEqual(manage.restore(1, 2), 3)
        self.assertEqual(request(self.two, **NEW_QUERY)[1]["data"], memories.convert(example()))
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"][0]["actor"], "unknown")

    def test_no_legacy_writer_can_cross_migration(self):
        raw = app.encode({"revision": 0, "data": example()}).encode()

        class Upload(io.BytesIO):
            def read(self, n):
                manage.migrate()
                return super().read(n)

        self.assertEqual(request(self.one, "PUT", value=raw, **{"wsgi.input": Upload(raw)})[0], 426)
        self.assertEqual(request(self.one, **NEW_QUERY)[1]["revision"], 0)

    def test_historical_baseline_and_rollback(self):
        with patch.object(app, "KEEP_REVISIONS", 2):
            self.assertEqual(put(self.one, 0, example())[0], 200)
            doc = example()
            doc["logs"][0]["diary"] = "只存在记录中"
            self.assertEqual(put(self.one, 1, doc)[0], 200)
        with app.database() as db:
            db.execute("UPDATE snapshots SET created_at='2025-01-02 01:02:03' WHERE revision=1")
            db.execute("UPDATE snapshots SET document='{}' WHERE revision=2")
        with self.assertRaises(ValueError):
            manage.migrate()
        with app.database() as db:
            self.assertFalse(memories.enabled(db))
            self.assertEqual(app.read_snapshot(db, 1), example())
            db.execute("UPDATE snapshots SET document=? WHERE revision=2", (app.encode(doc),))
        self.assertTrue(manage.migrate())
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        self.assertEqual((rows[0]["kind"], rows[0]["action"]), ("日记", "修改"))
        self.assertEqual(len(rows), 6)
        for row in rows[1:]:
            self.assertEqual((row["action"], row["at"]), ("历史导入", "2025-01-02T01:02:03Z"))
        self.assertNotIn("只存在记录中", str(rows))

    def test_new_routes_require_active_device(self):
        manage.migrate()
        manage.revoke("windows")
        for query in (NEW_QUERY, MEDIA_QUERY, THUMB_QUERY, AUDIT_QUERY):
            for method in ("GET", "PUT"):
                self.assertEqual(request(self.one, method, **query)[0], 401)
                self.assertEqual(request(None, method, **query)[0], 401)
        for query in ("media=" + PHOTO_ID.upper(), "media=abc", "thumb=../invalid", "audit=-1",
                      "audit=00", "audit=9999999999999999", "features=memories&extra=1"):
            self.assertEqual(request(self.two, QUERY_STRING=query)[0], 400)
        self.assertEqual(request(self.two, "PUT", QUERY_STRING="audit=1")[0], 400)
        self.assertEqual(request(self.two, "PUT", **THUMB_QUERY)[0], 405)
        self.assertEqual(request(self.two, **NEW_QUERY)[0], 200)

    def test_image_validation_retry_and_collision(self):
        manage.migrate()
        pair = media()
        self.assertEqual(request(self.one, **MEDIA_QUERY)[0], 404)
        for bad in (None, {}, {**pair, "name": "x"}, {**pair, "thumb": make_image(481)},
                    {**pair, "image": make_image(2561)}, {**pair, "image": make_image(fmt="PNG")},
                    {**pair, "image": base64.b64encode(b"\xff\xd8\xffinvalid\xff\xd9").decode()},
                    {**pair, "thumb": None}, {**pair, "thumb": "bad base64"}):
            self.assertEqual(request(self.one, "PUT", value=bad, **MEDIA_QUERY)[0], 400)
        self.assertEqual(request(self.one, "PUT", CONTENT_LENGTH=str(app.MAX_BYTES + 1), **MEDIA_QUERY)[0], 413)
        self.assertEqual(request(self.one, "PUT", value=pair, **MEDIA_QUERY)[:2], (200, {"ok": True}))
        self.assertEqual(request(self.one, "PUT", value=pair, **MEDIA_QUERY)[0], 200)
        self.assertEqual(request(self.two, "PUT", value={**pair, "thumb": make_image()}, **MEDIA_QUERY)[0], 409)
        self.assertEqual(request(self.two, **MEDIA_QUERY)[1],
                         dict(image=pair["image"], name=f"JCP-{PHOTO_ID}.jpg", mime="image/jpeg",
                              size=len(base64.b64decode(pair["image"])), original=False))
        self.assertEqual(request(self.two, **THUMB_QUERY)[1], {"image": pair["thumb"]})
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], [])

    def test_strict_memory_metadata_and_ownership(self):
        manage.migrate()
        data = with_photo()
        self.assertEqual(update(self.one, 0, data)[1]["error"], "missing_media")
        self.assertEqual(request(self.one, "PUT", value=media(), **MEDIA_QUERY)[0], 200)
        for role in (None, "unknown", "male", "FEMALE", [], True):
            self.assertEqual(update(self.one, 0, data, role)[0], 400)
        self.assertEqual(put(self.one, 0, data, **NEW_QUERY)[0], 400)
        for key in ("mbti", "photos", "albums", "coverId"):
            self.assertEqual(update(self.one, 0, {k: v for k, v in data.items() if k != key})[0], 400)
        for key, value in (("coverId", "none"), ("coverId", []), ("extra", 1),
                           ("albums", []), ("events", []), ("activities", [])):
            self.assertEqual(update(self.one, 0, {**data, key: value})[0], 400)
        for kind, field, value in (
            ("albums", "title", " "), ("albums", "title", "旅" * 41), ("logs", "author", "unknown"),
            ("logs", "activityId", "none"), ("logs", "eventId", "none"), ("photos", "albumId", "none"),
            ("photos", "date", "2026-02-29"), ("photos", "image", "raw"), ("photos", "author", "male"),
            ("photos", "id", PHOTO_ID.upper()), ("logs", "diary", 7),
        ):
            invalid = copy.deepcopy(data)
            invalid[kind][0][field] = value
            self.assertEqual(update(self.one, 0, invalid)[0], 400)
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], [])
        self.assertEqual(update(self.one, 0, data)[:2], (200, {"revision": 1, "data": data}))
        self.assertEqual(request(self.two, **NEW_QUERY)[1]["data"], data)
        self.assertEqual(request(self.one)[1]["data"], {**example(), "logs": []})
        self.assertEqual(request(self.two, **MBTI_QUERY)[1]["data"]["logs"], [])
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        self.assertEqual({r["actor"] for r in rows}, {"female"})
        self.assertEqual({r["kind"] for r in rows}, {"两人资料", "纪念日", "活动", "日记", "经期", "相册", "照片", "首页图片"})
        self.assertEqual(update(self.two, 0, data)[0], 409)
        for kind in ("logs", "photos"):
            changed = copy.deepcopy(data)
            changed[kind][0]["author"] = "male"
            self.assertEqual(update(self.two, 1, changed, "male")[0], 400)
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], rows)
        data["logs"][0].update(diary="不写入审计", albumId="", eventId="")
        self.assertEqual(update(self.two, 1, data, "male")[0], 200)
        edited = request(self.two, **AUDIT_QUERY)[1]["items"]
        self.assertEqual((edited[0]["actor"], edited[0]["action"], edited[0]["kind"]), ("male", "修改", "日记"))
        self.assertEqual(edited[1:], rows)
        self.assertNotIn("不写入审计", str(edited))
        self.assertEqual(update(self.two, 2, {**data, "logs": []}, "male")[0], 200)
        data["logs"][0]["author"] = "male"
        self.assertEqual(update(self.two, 3, data, "male")[1]["error"], "author_immutable")

    def test_history_keeps_media_until_unreferenced_and_expired(self):
        manage.migrate()
        self.assertEqual(request(self.one, "PUT", value=media(), **MEDIA_QUERY)[0], 200)
        self.assertEqual(manage.cleanup(), 0)
        data = with_photo()
        no_photo = {**data, "photos": [], "coverId": ""}
        with patch.object(app, "KEEP_REVISIONS", 2):
            self.assertEqual(update(self.one, 0, data)[0], 200)
            with app.database() as db:
                db.execute("UPDATE media SET staged_at=datetime('now','-2 days')")
            self.assertEqual(update(self.one, 1, no_photo)[0], 200)
            self.assertEqual(manage.cleanup(), 0)
            self.assertEqual(manage.restore(1, 2), 3)
            self.assertEqual(request(self.two, **NEW_QUERY)[1]["data"], data)
            self.assertEqual(request(self.two, **THUMB_QUERY)[0], 200)
            self.assertEqual(update(self.one, 3, no_photo)[0], 200)
            self.assertEqual(update(self.one, 4, no_photo)[0], 200)
            self.assertEqual(request(self.two, **MEDIA_QUERY)[0], 404)
            self.assertEqual(request(self.one, "PUT", value=media(), **MEDIA_QUERY)[0], 409)
        staged = {"QUERY_STRING": "media=" + PHOTO_ID.replace("0c", "1c")}
        self.assertEqual(request(self.one, "PUT", value=media(), **staged)[0], 200)
        with app.database() as db:
            db.execute("UPDATE media SET staged_at=datetime('now','-2 days')")
        self.assertEqual(manage.cleanup(), 1)

    def test_online_backup_includes_bytes_owners_audit_and_devices(self):
        manage.migrate()
        pair, doc = media(), with_photo()
        self.assertEqual(request(self.one, "PUT", value=pair, **MEDIA_QUERY)[0], 200)
        self.assertEqual(update(self.one, 0, doc)[0], 200)
        audit = request(self.two, **AUDIT_QUERY)[1]
        destination = self.directory / "restored"
        destination.mkdir()
        with app.database() as db:
            backup = sqlite3.connect(destination / "jcp.sqlite3")
            try:
                db.backup(backup)
            finally:
                backup.close()
        manage.revoke("android")
        with patch.dict(os.environ, JCP_DATA_DIR=str(destination)):
            self.assertFalse(manage.migrate())
            self.assertEqual(request(self.two, **NEW_QUERY)[1]["data"], doc)
            self.assertEqual(request(self.two, **MEDIA_QUERY)[1]["image"], pair["image"])
            self.assertEqual(request(self.two, **AUDIT_QUERY)[1], audit)
            with app.database() as db:
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
                self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
                self.assertEqual(db.execute("SELECT count(*) FROM authors").fetchone()[0], 2)
            manage.revoke("android")
            self.assertEqual(request(self.two, **THUMB_QUERY)[0], 401)

    def test_audit_paging_whitelist_and_privacy(self):
        manage.migrate()
        event = {"actor": "male", "action": "identity"}
        for value in (None, {}, {**event, "actor": "unknown"}, {**event, "action": "edit"},
                      {**event, "action": []}, {**event, "detail": "untrusted"}):
            self.assertEqual(request(self.one, "PUT", value=value, **AUDIT_QUERY)[0], 400)
        data = memories.convert(example())
        data["events"][0]["title"] = "jcp1.fake.secret"
        self.assertEqual(update(self.one, 0, data, "male")[0], 200)
        for index in range(48):
            event["action"] = ("login", "preferences", "identity", "logout")[index % 4]
            self.assertEqual(request(self.one, "PUT", value=event, **AUDIT_QUERY)[:2], (200, {"ok": True}))
        newest = request(self.two, **AUDIT_QUERY)[1]
        self.assertTrue(newest["more"])
        self.assertEqual(len(newest["items"]), 50)
        cursor = newest["items"][-1]["id"]
        older = request(self.two, QUERY_STRING=f"audit={cursor}")[1]
        self.assertFalse(older["more"])
        rows = newest["items"] + older["items"]
        self.assertEqual([row["id"] for row in rows], list(range(53, 0, -1)))
        for private in ("jcp1.", "下次再来", "阿蓝", "2026-03-22"):
            self.assertNotIn(private, str(rows))
        self.assertEqual(request(self.one, **NEW_QUERY)[1]["revision"], 1)

    def test_migrate_existing_photo_library_without_rewriting(self):
        self.assertEqual(request(self.one, **original_query())[0], 426)
        with app.database() as db:
            db.execute("BEGIN IMMEDIATE")
            manage.migrate_memories(db)
        pair, doc = media(), with_photo()
        self.assertEqual(request(self.one, "PUT", value=pair, **MEDIA_QUERY)[0], 200)
        self.assertEqual(update(self.one, 0, doc)[0], 200)
        self.assertEqual(request(self.two, **MEDIA_QUERY)[1], {"image": pair["image"]})
        self.assertEqual(request(self.one, **original_query())[0], 426)

        def inventory():
            tables = ("media", "audit", "authors", "photo_refs")
            with app.database() as db:
                rows = [db.execute("SELECT * FROM " + table).fetchall() for table in tables]
                snapshots = []
                for revision, raw, stamp in db.execute("SELECT * FROM snapshots ORDER BY revision"):
                    data = json.loads(raw)
                    snapshots.append((revision, plans.project(data) if "plans" in data else data, stamp))
                return rows, snapshots

        before = inventory()
        self.assertTrue(manage.migrate(dry_run=True))
        with app.database() as db:
            self.assertEqual(memories.schema(db), 1)
            self.assertFalse(db.execute("SELECT 1 FROM sqlite_master WHERE name='originals'").fetchone())
        self.assertTrue(manage.migrate())
        self.assertFalse(manage.migrate())
        self.assertEqual(inventory(), before)
        raw = base64.b64decode(pair["image"])
        self.assertEqual(request(self.one, **original_query())[1],
                         {**chunk(raw, name=f"JCP-{PHOTO_ID}.jpg"), "original": False})
        self.assertEqual(request(self.one, "PUT", value=chunk(raw), **original_query())[0], 409)
        self.assertEqual(request(self.two, **NEW_QUERY)[1]["data"], doc)
        self.assertEqual(request(self.two, **THUMB_QUERY)[1]["image"], pair["thumb"])

    def test_plan_schema_upgrade_from_originals_keeps_every_revision(self):
        with app.database() as db:
            db.execute("BEGIN IMMEDIATE")
            manage.migrate_memories(db)
            originals.create_tables(db)
            db.execute("PRAGMA user_version=2")
        self.assertEqual(request(self.one, **PLANS_QUERY)[0], 426)
        self.assertEqual(update_plans(self.one, 0, planned())[0], 426)
        payload = chunk(photo_bytes())
        self.assertEqual(request(self.one, "PUT", value=payload, **original_query())[0], 200)
        old = with_photo()
        old["activities"][0].update(plan="2026-11-03", companions="甲", notes="这是活动备注")
        self.assertEqual(update(self.one, 0, old)[0], 200)
        newer = copy.deepcopy(old)
        newer["activities"][0].update(plan="2026-11-20", companions="乙")
        self.assertEqual(update(self.one, 1, newer)[0], 200)

        def inventory():
            with app.database() as db:
                tables = ("audit", "authors", "media", "photo_refs", "originals", "original_chunks")
                rows = [db.execute("SELECT * FROM " + table).fetchall() for table in tables]
                return rows, db.execute("SELECT revision,created_at FROM snapshots ORDER BY revision").fetchall()

        before = inventory()
        self.assertTrue(manage.migrate(dry_run=True))
        with app.database() as db:
            self.assertEqual(memories.schema(db), 2)
            self.assertEqual(app.read_snapshot(db, 1), old)
        self.assertEqual(request(self.one, **PLANS_QUERY)[0], 426)
        self.assertTrue(manage.migrate())
        manage.initialize()
        self.assertFalse(manage.migrate())
        self.assertEqual(before, inventory())
        with app.database() as db:
            self.assertEqual(memories.schema(db), 3)
            self.assertEqual(app.read_snapshot(db, 0)["plans"], [])
            for rev, source in ((1, old), (2, newer)):
                data = app.read_snapshot(db, rev)
                self.assertEqual(plans.project(data), source)
                self.assertEqual(data["profile"], {**source["profile"], "nickA": "", "nickB": ""})
                activity = source["activities"][0]
                self.assertNotIn("plan", data["activities"][0])
                self.assertEqual(data["plans"], [dict(id="a", activityId="a", date=activity["plan"],
                                                     companions=activity["companions"], notes="", logId="")])
        self.assertEqual(manage.restore(1, 2), 3)
        self.assertEqual(request(self.two, **PLANS_QUERY)[1], {"revision": 3, "data": plans.convert(old)})
        self.assertEqual(request(self.two, **original_query())[1], {**payload, "original": True})

    def test_plan_upgrade_from_legacy_and_invalid_history_rollback(self):
        data = example()
        data["activities"][0].update(plan="2026-12-31", companions="朋友")
        self.assertEqual(put(self.one, 0, data)[0], 200)
        self.assertTrue(manage.migrate())
        actual = request(self.one, **PLANS_QUERY)[1]
        self.assertEqual(actual, {"revision": 1, "data": plans.convert(memories.convert(copy.deepcopy(data)))})
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        self.assertNotIn("约会计划", {item["kind"] for item in rows})
        self.assertEqual(request(self.one)[1]["data"], data)
        self.assertEqual(request(self.one, **NEW_QUERY)[1]["data"], memories.convert(copy.deepcopy(data)))
        self.assertEqual(request(self.one, **MBTI_QUERY)[1]["data"]["activities"], data["activities"])

        with app.database() as db:
            db.execute("BEGIN IMMEDIATE")
            for rev in (0, 1):
                doc = plans.project(app.read_snapshot(db, rev))
                if rev == 1:
                    doc["activities"][0]["plan"] = "2026-02-30"
                db.execute("UPDATE snapshots SET document=? WHERE revision=?", (app.encode(doc), rev))
            db.execute("PRAGMA user_version=2")
        with self.assertRaises(ValueError):
            manage.migrate()
        with app.database() as db:
            self.assertEqual(memories.schema(db), 2)
            self.assertNotIn("plans", app.read_snapshot(db, 0))
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], rows)

    def test_plan_validation_identity_and_cross_links(self):
        manage.migrate()
        data = planned()
        self.assertEqual(request(None, **PLANS_QUERY)[0], 401)
        self.assertEqual(update_plans(None, 0, data)[0], 401)
        self.assertEqual(put(self.one, 0, data, **PLANS_QUERY)[0], 400)
        self.assertEqual(update_plans(self.one, 0, data, "unknown")[0], 400)
        self.assertEqual(update_plans(self.one, 0, data, "female")[0], 400)
        self.assertEqual(update_plans(self.one, 0, memories.convert(example()))[0], 400)
        self.assertEqual(update(self.one, 0, data)[0], 400)
        bad = []
        for field, value in (("date", ""), ("date", "2026-02-29"), ("id", ""), ("logId", "gone"),
                             ("activityId", "gone"), ("companions", None), ("notes", False),
                             ("author", "male"), ("logId", [])):
            item = copy.deepcopy(data)
            item["plans"][0][field] = value
            bad.append(item)
        for profile in (example()["profile"], {**data["profile"], "nickB": None},
                        {**data["profile"], "since": "2026-02-30"}, {"nameA": "小雪"}):
            bad.append({**data, "profile": profile})
        item = copy.deepcopy(data)
        item["activities"][0]["plan"] = ""
        bad.append(item)
        item = copy.deepcopy(data)
        item["plans"][0]["logId"] = "l"
        item["plans"].append(dict(item["plans"][0], id="other"))
        bad.append(item)
        mismatch = copy.deepcopy(data)
        mismatch["activities"].append(dict(mismatch["activities"][0], id="b"))
        mismatch["plans"][0].update(activityId="b", logId="l")
        bad.append(mismatch)
        for i, doc in enumerate(bad):
            with self.subTest(case=i):
                self.assertEqual(update_plans(self.one, 0, doc)[0], 400)
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], [])
        data["profile"]["since"] = ""
        data["plans"].append(dict(data["plans"][0], id="p2", logId="l"))
        self.assertEqual(update_plans(self.one, 0, data)[:2], (200, {"revision": 1, "data": data}))
        self.assertEqual(request(self.two, **PLANS_QUERY, HTTP_IF_NONE_MATCH='"1"')[0], 304)
        self.assertEqual(update_plans(self.two, 0, data)[0], 409)
        self.assertEqual(request(self.two, **PLANS_QUERY)[1]["data"], data)

    def test_plan_audit_transitions_and_sensitive_fields(self):
        manage.migrate()
        doc = planned()
        self.assertEqual(update_plans(self.one, 0, doc)[0], 200)
        doc["activities"][0]["title"] = "猫猫咖啡"
        self.assertEqual(update_plans(self.one, 1, doc)[0], 200)
        doc["plans"][0]["date"] = "2026-10-21"
        self.assertEqual(update_plans(self.two, 2, doc, "female")[0], 200)
        doc["plans"][0]["logId"] = "l"
        self.assertEqual(update_plans(self.one, 3, doc)[0], 200)
        doc["plans"][0]["logId"] = ""
        doc["logs"] = []
        self.assertEqual(update_plans(self.two, 4, doc, "female")[0], 200)
        doc["plans"] = []
        self.assertEqual(update_plans(self.one, 5, doc)[0], 200)
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        changes = [(r["action"], r["actor"]) for r in rows if r["kind"] == "约会计划"]
        self.assertEqual(changes, [("删除", "male"), ("撤销实现", "female"), ("实现", "male"),
                                   ("编辑", "female"), ("新增", "male")])
        for private in ("计划私密备注", "仅供测试的同行", "下次再来", "阿蓝", "小蓝", "小白"):
            self.assertNotIn(private, str(rows))

    def test_half_star_validation_and_legacy_views(self):
        data = planned()
        self.assertEqual(request(self.one, **STARS_QUERY)[0], 426)
        self.assertEqual(update_stars(self.one, 0, data)[0], 426)
        manage.migrate()
        self.assertEqual(request(None, **STARS_QUERY)[0], 401)
        self.assertEqual(put(self.one, 0, data, **STARS_QUERY)[0], 400)
        self.assertEqual(update_stars(self.one, 0, data, "unknown")[0], 400)
        for bad in (True, None, "4.5", 0, 0.25, 4.25, 4.75, 5.5, float("nan"), float("inf")):
            with self.subTest(score=bad):
                data["activities"][0]["score"] = bad
                self.assertEqual(update_stars(self.one, 0, data)[:2], (400, {"error": "invalid_document"}))
        data["activities"][0]["score"] = 4.5
        self.assertEqual(update_plans(self.one, 0, data)[0], 400)
        old = plans.project(data)
        old["activities"][0]["score"] = 4.5
        self.assertEqual(update(self.one, 0, old)[0], 400)
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], [])

        for n in range(1, 11):
            data["activities"].append(dict(data["activities"][0], id=str(n), score=n / 2))
        self.assertEqual(update_stars(self.one, 0, data)[:2], (200, {"revision": 1, "data": data}))
        self.assertEqual(request(self.two, **STARS_QUERY)[1]["data"], data)
        self.assertEqual(request(self.two, **STARS_QUERY, HTTP_IF_NONE_MATCH='"1"')[0], 304)
        for query in (PLANS_QUERY, NEW_QUERY, MBTI_QUERY, {}):
            view = request(self.two, **query)[1]["data"]
            self.assertEqual("plans" in view, query == PLANS_QUERY)
            scores = [row["score"] for row in view["activities"]]
            self.assertEqual(scores, [5, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
            self.assertTrue(all(type(score) is int for score in scores))

    def test_legacy_writers_preserve_half_stars_by_id_and_can_change_scores(self):
        manage.migrate()
        data = planned()
        data["activities"][0]["score"] = 4.5
        data["activities"].append(dict(data["activities"][0], id="b", score=0.5))
        self.assertEqual(update_stars(self.one, 0, data)[0], 200)
        view = request(self.two, **PLANS_QUERY)[1]["data"]
        view["activities"].reverse()
        view["profile"]["nickA"] = "小月"
        view["activities"].append(dict(view["activities"][0], id="c", score=2))
        self.assertEqual(update_plans(self.two, 1, view, "female")[:2], (200, {"revision": 2, "data": view}))
        current = request(self.one, **STARS_QUERY)[1]["data"]
        self.assertEqual([row["score"] for row in current["activities"]], [0.5, 4.5, 2])
        rows = request(self.one, **AUDIT_QUERY)[1]["items"]
        self.assertFalse(any(row["kind"] == "活动" and row["action"] == "修改" for row in rows))

        old = request(self.two, **NEW_QUERY)[1]["data"]
        old["activities"][0]["score"] = 3
        old["activities"][1]["plan"] = "2026-11-05"
        self.assertEqual(update(self.two, 2, old)[:2], (200, {"revision": 3, "data": old}))
        current = request(self.one, **STARS_QUERY)[1]["data"]
        self.assertEqual([row["score"] for row in current["activities"]], [3, 4.5, 2])
        self.assertEqual(current["plans"], [dict(data["plans"][0], date="2026-11-05")])
        view = request(self.two, **PLANS_QUERY)[1]["data"]
        view["activities"][1]["score"] = 4
        self.assertEqual(update_plans(self.two, 3, view)[0], 200)
        self.assertEqual(request(self.one, **STARS_QUERY)[1]["data"], view)

    def test_score_conflicts_and_history_restore_exact_values(self):
        manage.migrate()
        data = planned()
        self.assertEqual(update_plans(self.one, 0, data)[0], 200)
        old = request(self.one, **NEW_QUERY)[1]["data"]
        exact = copy.deepcopy(data)
        exact["activities"][0]["score"] = 4.5
        self.assertEqual(update_stars(self.two, 1, exact)[0], 200)
        self.assertEqual(update_plans(self.one, 1, data)[0], 409)
        self.assertEqual(update(self.one, 1, old)[0], 409)
        self.assertEqual(update_stars(self.two, 1, data)[0], 409)
        self.assertFalse(manage.migrate())
        with app.database() as db:
            self.assertEqual(memories.schema(db), 3)
            self.assertEqual(app.read_snapshot(db, 2), exact)
        self.assertEqual(manage.restore(1, 2), 3)
        self.assertEqual(request(self.one, **STARS_QUERY)[1]["data"], data)
        self.assertEqual(manage.restore(2, 3), 4)
        self.assertEqual(request(self.one, **STARS_QUERY)[1]["data"], exact)
        self.assertEqual(request(self.one, **PLANS_QUERY)[1]["data"], data)

    def test_restored_half_stars_must_still_fit_the_request_limit(self):
        manage.migrate()
        data = planned()
        data["activities"][0]["score"] = 4.5
        self.assertEqual(update_stars(self.one, 0, data)[0], 200)
        old = request(self.two, **PLANS_QUERY)[1]["data"]
        old["activities"][0]["notes"] = "another edit"
        size = len(app.encode(dict(revision=1, data=old, actor="female")).encode())
        with patch.object(app, "MAX_BYTES", size):
            self.assertEqual(update_plans(self.two, 1, old, "female")[0], 413)
        self.assertEqual(request(self.one, **STARS_QUERY)[1], {"revision": 1, "data": data})

    def test_legacy_projection_and_safe_updates_preserve_hidden_plans(self):
        manage.migrate()
        data = planned()
        data["profile"]["nickB"] = ""
        data["plans"].extend([dict(data["plans"][0], id="done", date="2026-09-01", logId="l"),
                              dict(data["plans"][0], id="first", date="2026-09-10")])
        self.assertEqual(update_plans(self.one, 0, data)[0], 200)
        for query in ({}, MBTI_QUERY, NEW_QUERY):
            view = request(self.two, **query)[1]["data"]
            self.assertNotIn("plans", view)
            self.assertEqual(view["activities"][0]["plan"], "2026-09-10")
            self.assertEqual(view["profile"], dict(nameA="小蓝", nameB="小雪", since="2024-02-29"))
        self.assertEqual(put(self.two, 1, example())[0], 426)
        self.assertEqual(put(self.two, 1, example(), **MBTI_QUERY)[0], 426)
        visible = request(self.two, **NEW_QUERY)[1]["data"]
        visible["profile"].update(nameA="云朵", since="2026-08-23")
        visible["activities"][0].update(score=4, companions="只有我们")
        self.assertEqual(update(self.two, 1, visible)[:2], (200, {"revision": 2, "data": visible}))
        current = request(self.one, **PLANS_QUERY)[1]["data"]
        self.assertEqual(current["plans"], data["plans"])
        self.assertEqual(current["profile"], {**data["profile"], "nickA": "云朵", "since": "2026-08-23"})
        self.assertEqual(current["activities"][0]["score"], 4)
        audit = request(self.one, **AUDIT_QUERY)[1]
        for bad in ({**visible, "logs": []}, {**visible, "profile": {}},
                    {**visible, "profile": {**visible["profile"], "nameA": ""}},
                    {**visible, "logs": [], "activities": []},
                    {**visible, "logs": [dict(visible["logs"][0], activityId="")]},
                    {**visible, "activities": [dict(visible["activities"][0], plan="")]},
                    {**visible, "activities": [dict(visible["activities"][0], plan="2027-01-01")]}):
            self.assertEqual(update(self.two, 2, bad)[:2], (426, {"error": "upgrade_required"}))
        self.assertEqual(request(self.one, **PLANS_QUERY)[1], {"revision": 2, "data": current})
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1], audit)

    def test_legacy_reschedule_finish_and_repeat(self):
        manage.migrate()
        data = planned()
        data["plans"][0]["id"] = "a"
        self.assertEqual(update_plans(self.one, 0, data)[0], 200)
        view = request(self.two, **NEW_QUERY)[1]["data"]
        view["activities"][0]["plan"] = "2026-11-05"
        self.assertEqual(update(self.two, 1, view)[0], 200)
        item = request(self.one, **PLANS_QUERY)[1]["data"]["plans"][0]
        self.assertEqual(item, {**data["plans"][0], "date": "2026-11-05"})
        view["activities"][0]["plan"] = ""
        self.assertEqual(update(self.two, 2, view)[0], 426)
        view["logs"].append(dict(view["logs"][0], id="visit", author="female"))
        self.assertEqual(update(self.two, 2, view)[0], 200)
        item["logId"] = "visit"
        self.assertEqual(request(self.one, **PLANS_QUERY)[1]["data"]["plans"], [item])
        view["activities"][0]["plan"] = "2026-11-25"
        self.assertEqual(update(self.two, 3, view)[0], 200)
        active = request(self.one, **PLANS_QUERY)[1]["data"]["plans"]
        self.assertEqual(active[0], item)
        self.assertNotEqual(active[1]["id"], item["id"])
        self.assertEqual(active[1]["date"], "2026-11-25")
        view["activities"][0]["plan"] = ""
        self.assertEqual(update(self.two, 4, view)[0], 200)
        self.assertEqual(request(self.one, **PLANS_QUERY)[1]["data"]["plans"], [item])

    def test_original_formats_orientation_metadata_and_transparency(self):
        manage.migrate()
        for i, fmt in enumerate(("JPEG", "PNG", "WEBP")):
            with self.subTest(fmt=fmt):
                media_id = PHOTO_ID[:-1] + str(i)
                raw = photo_bytes(fmt, size=(3000, 1200))
                mime = "image/" + fmt.lower()
                name = "约会." + ("JPG" if fmt == "JPEG" else fmt.lower())
                value = chunk(raw, name=name, mime=mime)
                query = original_query(0, media_id)
                self.assertEqual(request(self.one, "PUT", value=value, **query)[:2],
                                 (200, {"ok": True, "complete": True}))
                self.assertEqual(request(self.two, **query)[1], {**value, "original": True})
                result = request(self.two, QUERY_STRING="media=" + media_id)[1]
                view = base64.b64decode(result.pop("image"))
                self.assertEqual(result, dict(original=True, name=name, mime=mime, size=len(raw)))
                thumb = request(self.two, QUERY_STRING="thumb=" + media_id)[1]
                self.assertEqual(set(thumb), {"image"})
                for preview, edge in ((view, 2560), (base64.b64decode(thumb["image"]), 480)):
                    with Image.open(io.BytesIO(preview)) as image:
                        self.assertEqual(image.format, "JPEG")
                        self.assertLessEqual(max(image.size), edge)
                        self.assertNotIn(b"synthetic metadata", preview)
                        self.assertFalse(image.getexif())
                        if fmt == "JPEG":
                            self.assertLess(image.width, image.height)
                        else:
                            self.assertGreater(min(image.getpixel((10, 10))), 245)
        self.assertEqual(request(self.one, **AUDIT_QUERY)[1]["items"], [])

    def test_two_part_upload_retry_integrity_and_legacy_bounds(self):
        manage.migrate()
        # A real uncompressed PNG > 2 MiB, not a padded placeholder.
        output = io.BytesIO()
        Image.new("RGB", (1000, 900), "red").save(output, "PNG", compress_level=0)
        raw = output.getvalue()
        self.assertGreater(len(raw), originals.CHUNK)
        first, second = (chunk(raw, i, "旅行.png", "image/png") for i in (0, 1))
        query, last = original_query(), original_query(1)
        self.assertEqual(request(self.one, "PUT", value=second, **last)[0], 409)
        for _ in range(2):
            self.assertEqual(request(self.one, "PUT", value=first, **query)[:2],
                             (200, {"ok": True, "complete": False}))
        self.assertEqual(request(self.one, **query)[0], 404)
        self.assertEqual(request(self.two, **MEDIA_QUERY)[0], 404)
        self.assertEqual(request(self.one, "PUT", value=media(), **MEDIA_QUERY)[0], 409)
        self.assertEqual(update(self.one, 0, with_photo())[1]["error"], "missing_media")
        changed = {**first, "chunk": "A" + first["chunk"][1:]}
        self.assertEqual(request(self.two, "PUT", value=changed, **query)[0], 409)
        self.assertEqual(request(self.two, "PUT", value={**second, "name": "重命名.png"}, **last)[0], 409)
        corrupted = {**second, "chunk": "B" + second["chunk"][1:]}
        self.assertEqual(request(self.two, "PUT", value=corrupted, **last)[1]["error"], "checksum_mismatch")
        self.assertEqual(request(self.one, **query)[0], 404)
        for _ in range(2):
            self.assertEqual(request(self.two, "PUT", value=second, **last)[:2],
                             (200, {"ok": True, "complete": True}))
        with app.database() as db:
            db.execute("UPDATE media SET staged_at=datetime('now','-2 days')")
        self.assertFalse(request(self.one, "PUT", value=first, **query)[1]["complete"])
        self.assertEqual(request(self.two, "PUT", value=corrupted, **last)[0], 409)
        saved = [request(self.one, **q)[1] for q in (query, last)]
        self.assertEqual(saved, [{**first, "original": True}, {**second, "original": True}])
        self.assertEqual(b"".join(base64.b64decode(p["chunk"]) for p in saved), raw)
        self.assertEqual(request(self.one, **original_query(2))[0], 400)
        self.assertEqual(update(self.one, 0, with_photo())[0], 200)
        self.assertNotIn("旅行.png", str(request(self.one, **AUDIT_QUERY)[1]))
        self.assertEqual(request(self.two, "PUT", value=media(), **MEDIA_QUERY)[0], 409)

    def test_original_validation_and_revocation(self):
        manage.migrate()
        raw, query = photo_bytes(), original_query()
        value = chunk(raw)
        for kwargs in ({"size": False}, {"size": 0}, {"size": len(raw) - 1}, {"name": ""},
                       {"name": None}, {"mime": "image/gif"}, {"mime": "image/webp"},
                       {"mime": "image/png"}, {"sha256": "a" * 64}, {"sha256": "F" * 64},
                       {"other": 1}, {"chunk": []}, {"chunk": "?" + value["chunk"][1:]}):
            self.assertEqual(request(self.one, "PUT", value={**value, **kwargs}, **query)[0], 400)
        self.assertEqual(request(self.one, "PUT", value=chunk(b"not a picture"), **query)[0], 400)
        self.assertEqual(request(self.one, "PUT", value={**value, "size": 50 * 1024 * 1024 + 1},
                                 **query)[0], 413)
        with patch.dict(originals.PIXELS, JPEG=200):
            self.assertEqual(request(self.one, "PUT", value=value, **query)[0], 422)
        for index in ("25", "01", "-1", "0&unsafe=1", ""):
            self.assertEqual(request(self.one, **original_query(index))[0], 400)
        self.assertEqual(request(self.two, **MEDIA_QUERY)[0], 404)
        original_previews = originals.previews

        def revoke(*args):
            manage.revoke("windows")
            return original_previews(*args)

        with patch.object(originals, "previews", side_effect=revoke):
            self.assertEqual(request(self.one, "PUT", value=value, **query)[0], 401)
        self.assertEqual(request(self.two, **query)[0], 404)
        self.assertEqual(request(self.two, "PUT", value=value, **query)[0], 200)
        self.assertEqual(request(self.one, **query)[0], 401)
        self.assertEqual(request(None, **query)[0], 401)
        self.assertEqual(request(self.one, "PUT", value=value, **query)[0], 401)

    def test_safe_filename_and_legacy_multipart_download(self):
        self.assertEqual(originals.safe_name(r"..\photos\CON.JPG", "image/jpeg"), "_CON.JPG")
        self.assertEqual(originals.safe_name("../../../a:b.exe", "image/png"), "a_b.png")
        self.assertEqual(originals.safe_name("中文照片.jpeg", "image/jpeg"), "中文照片.jpeg")
        self.assertEqual(originals.safe_name("\u202e测试?.jpg", "image/webp"), "_测试_.webp")
        long = originals.safe_name("旅" * 200 + ".jpg", "image/jpeg")
        self.assertLessEqual(len(long.encode("utf-8")), 180)
        self.assertTrue(long.endswith(".jpg"))
        manage.migrate()
        # Lower only this test's split threshold for the pre-upgrade image.
        pair = media()
        raw = base64.b64decode(pair["image"])
        self.assertEqual(request(self.one, "PUT", value=pair, **MEDIA_QUERY)[0], 200)
        with patch.object(originals, "CHUNK", len(raw) - 1):
            parts = [request(self.two, **original_query(i))[1] for i in range(2)]
        self.assertEqual(b"".join(base64.b64decode(row["chunk"]) for row in parts), raw)
        for row in parts:
            self.assertFalse(row["original"])
            self.assertEqual(row["sha256"], hashlib.sha256(raw).hexdigest())

    def test_original_expiry_backup_restore_and_cascade(self):
        manage.migrate()
        raw = photo_bytes()
        with patch.object(originals, "CHUNK", len(raw) - 1):
            self.assertEqual(request(self.one, "PUT", value=chunk(raw), **original_query())[0], 200)
            with app.database() as db:
                db.execute("UPDATE originals SET staged_at=datetime('now','-2 days')")
            self.assertEqual(manage.cleanup(), 1)
            self.assertEqual(request(self.one, "PUT", value=chunk(raw, 1), **original_query(1))[0], 409)
        doc = with_photo()
        value = chunk(raw)
        self.assertEqual(request(self.one, "PUT", value=value, **original_query())[0], 200)
        removed = {**doc, "photos": [], "coverId": ""}
        with patch.object(app, "KEEP_REVISIONS", 2):
            self.assertEqual(update(self.one, 0, doc)[0], 200)
            self.assertEqual(update(self.one, 1, removed)[0], 200)
            with app.database() as db:
                db.execute("UPDATE media SET staged_at=datetime('now','-2 days')")
                db.execute("UPDATE originals SET staged_at=datetime('now','-2 days')")
                target = self.directory / "copy"
                target.mkdir()
                backup = sqlite3.connect(target / "jcp.sqlite3")
                try:
                    db.backup(backup)
                finally:
                    backup.close()
            self.assertEqual(manage.cleanup(), 0)
            self.assertEqual(update(self.one, 2, removed)[0], 200)
            self.assertEqual(request(self.two, **original_query())[0], 404)
            with app.database() as db:
                self.assertFalse(db.execute("SELECT 1 FROM original_chunks").fetchone())
                self.assertFalse(db.execute("SELECT 1 FROM originals").fetchone())
            self.assertEqual(request(self.one, "PUT", value=value, **original_query())[0], 409)
            with patch.dict(os.environ, JCP_DATA_DIR=str(target)):
                self.assertEqual(manage.restore(1, 2), 3)
                self.assertEqual(request(self.two, **original_query())[1], {**value, "original": True})
                self.assertEqual(request(self.one, **NEW_QUERY)[1]["data"], doc)
                with app.database() as db:
                    self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())


if __name__ == "__main__":
    unittest.main()
