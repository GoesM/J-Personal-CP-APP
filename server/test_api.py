"""Run with python3 -B -m unittest -v test_api inside server/."""

import concurrent.futures
import copy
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

import app
import manage


MBTI_QUERY = {"QUERY_STRING": "features=mbti"}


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


if __name__ == "__main__":
    unittest.main()
