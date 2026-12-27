"""Identity and handbook tests, using disposable databases and synthetic images."""

import base64
import io
import json
import os
import tempfile
import unittest
import uuid
from unittest.mock import patch

import app
import identity
import likes
import manage
import memories
import originals
from test_api import (AUDIT_QUERY, MBTI_QUERY, NEW_QUERY, PLANS_QUERY, STARS_QUERY, PHOTO_ID,
                      chunk, photo_bytes, planned, request)


def entry(**overrides):
    item = dict(id=str(uuid.uuid4()), subject="female", categoryId="food", attitude="love",
                title="热抹茶拿铁", notes="三分糖", private=False, pinned=True, photoId="")
    item.update(overrides)
    return item


class LikesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, JCP_DATA_DIR=tmp.name)
        env.start()
        self.addCleanup(env.stop)
        manage.initialize()
        self.one, self.two = manage.issue("windows"), manage.issue("android")
        self.assertTrue(manage.migrate())

    def api(self, query, session="", obj=None, *, device=None, **extra):
        auth = (device or self.one) + ("." + session if session else "")
        status, result, headers = request(auth, "GET" if obj is None else "PUT",
                                          value=obj, QUERY_STRING=query, **extra)
        self.assertIn("no-store", headers["Cache-Control"])
        return status, result

    def ok(self, *args, **kwargs):
        status, result = self.api(*args, **kwargs)
        self.assertEqual(status, 200, result)
        return result

    def login(self, actor="male", pin="", **kwargs):
        return self.ok("identity=login", obj=dict(actor=actor, pin=pin), **kwargs)["token"]

    def protect(self, actor="male", pin="012345"):
        session = self.login(actor)
        return self.ok("identity=pin", session, dict(current="", next=pin))["token"]

    def read(self, session):
        return self.ok("likes=1", session)

    def write(self, session, **fields):
        value = dict(revision=self.read(session)["revision"], **fields)
        return self.api("likes=1", session, value)

    def save(self, session, **fields):
        status, body = self.write(session, **fields)
        self.assertEqual(status, 200, body)
        return body

    def test_upgrade_from_three_preserves_snapshots_and_history(self):
        # Prepare a genuine version 3 file in a second, empty directory.
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, JCP_DATA_DIR=directory):
            manage.initialize()
            device = manage.issue("prior")
            with app.database() as db:
                db.execute("BEGIN IMMEDIATE")
                manage.migrate_memories(db)
                originals.create_tables(db)
                db.execute("PRAGMA user_version=2")
                manage.migrate_plans(db)
            doc = planned()
            doc["activities"][0]["score"] = 4.5
            self.assertEqual(request(device, "PUT", value=dict(revision=0, actor="male", data=doc),
                                     **STARS_QUERY)[0], 200)
            with app.database() as db:
                snapshots = db.execute("SELECT * FROM snapshots").fetchall()
                audit = db.execute("SELECT * FROM audit").fetchall()
            self.assertTrue(manage.migrate(dry_run=True))
            self.assertEqual(self.api("identity=1", device=device)[0], 426)
            with app.database() as db:
                self.assertEqual(memories.schema(db), 3)
                self.assertFalse(db.execute("SELECT 1 FROM sqlite_master WHERE name='identities'").fetchone())
            self.assertTrue(manage.migrate())
            self.assertFalse(manage.migrate())
            manage.initialize()
            with app.database() as db:
                self.assertEqual(memories.schema(db), 4)
                self.assertEqual(db.execute("SELECT * FROM snapshots").fetchall(), snapshots)
                self.assertEqual(db.execute("SELECT * FROM audit").fetchall(), audit)
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(self.ok("identity=1", device=device)["actor"], "")

    def test_session_binding_switch_logout_revoke_expiry(self):
        self.assertEqual(self.ok("identity=1"), dict(locked=dict(male=False, female=False), actor=""))
        for query in ("identity=1", "likes=1", "likeThumb=" + PHOTO_ID):
            self.assertEqual(self.api(query, device="x" * 43)[0], 401)
        self.assertEqual(self.api("likes=1"), (403, {"error": "identity_required"}))
        first = self.login()
        self.assertEqual(self.ok("identity=1", first)["actor"], "male")
        self.assertEqual(self.ok("identity=1", first, device=self.two)["actor"], "")
        self.assertEqual(self.api("likes=1", first, device=self.two)[0], 403)
        second = self.login("female", session=first)
        self.assertEqual(self.api("likes=1", first)[0], 403)
        self.assertEqual(self.ok("identity=1", second)["actor"], "female")
        self.assertEqual(self.ok("identity=logout", second, {}), dict(ok=True))
        self.assertEqual(self.api("likes=1", second)[0], 403)
        with patch.object(identity.time, "time", return_value=10):
            token = self.login()
        with patch.object(identity.time, "time", return_value=10 + 12 * 3600):
            self.assertEqual(self.ok("identity=1", token)["actor"], "")
            self.assertEqual(self.api("likes=1", token)[0], 403)
        session = self.login()
        manage.revoke("windows")
        self.assertEqual(self.api("identity=1", session)[0], 401)
        with app.database() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM identity_sessions").fetchone()[0], 0)

    def test_pin_format_and_session_rotation(self):
        other = self.login(device=self.two)
        unprotected = self.login()
        for bad in ("00000", "1234567", "１２３４５６", "12345\n", 123456, False, None, [], "ABCDEF"):
            self.assertEqual(self.api("identity=pin", unprotected, dict(current="", next=bad))[0], 400)
            self.assertEqual(self.api("identity=login", obj=dict(actor="female", pin=bad))[0], 400)
        self.assertEqual(self.api("identity=pin", obj=dict(current="", next="012345"))[0], 403)
        auth = self.ok("identity=pin", unprotected, dict(current="", next="012345"))
        self.assertEqual(auth["locked"], {"male": True, "female": False})
        self.assertEqual(self.api("likes=1", unprotected)[0], 403)
        self.assertEqual(self.api("likes=1", other, device=self.two)[0], 403)
        session = auth["token"]
        with app.database() as db:
            salt, key, steps = db.execute(
                "SELECT salt,verifier,iterations FROM identities WHERE actor='male'").fetchone()
            self.assertEqual((len(salt), len(key)), (16, 32))
            self.assertEqual(key, identity._derive("012345", salt, steps))
            self.assertEqual(db.execute("SELECT digest FROM identity_sessions").fetchone()[0],
                             app.digest(session))
        self.assertEqual(self.api("identity=login", obj=dict(actor="male", pin=""))[1]["error"], "pin_required")
        self.assertEqual(self.api("identity=pin", session, dict(current="012346", next=""))[1]["error"],
                         "pin_invalid")
        self.assertEqual(self.ok("identity=1", session)["actor"], "male")
        other = self.login("male", "012345", device=self.two)
        fresh = self.ok("identity=pin", session, dict(current="012345", next="678910"))["token"]
        self.assertEqual(self.api("likes=1", session)[0], 403)
        self.assertEqual(self.api("likes=1", other, device=self.two)[0], 403)
        self.assertEqual(self.api("identity=login", obj=dict(actor="male", pin="012345"))[0], 403)
        self.assertTrue(self.login("male", "678910"))
        disabled = self.ok("identity=pin", fresh, dict(current="678910", next=""))
        self.assertFalse(disabled["locked"]["male"])
        self.assertTrue(self.login())

    def test_persistent_pin_cooldown_even_on_another_device(self):
        session = self.protect()
        with patch.object(identity.time, "time", return_value=1234):
            for _ in range(3):
                self.assertEqual(self.api("identity=login", obj=dict(actor="male", pin="013456"))[1],
                                 {"error": "pin_invalid"})
            self.assertEqual(self.api("identity=pin", session, dict(current="013456", next=""))[0], 403)
            self.assertEqual(self.api("identity=login", device=self.two, obj=dict(actor="male", pin="013456")),
                             (429, {"error": "pin_limited"}))
        manage.initialize()
        with patch.object(identity.time, "time", return_value=1234 + 899):
            self.assertEqual(self.api("identity=login", obj=dict(actor="male", pin="012345"))[0], 429)
            self.assertTrue(self.login("female"))
        with patch.object(identity.time, "time", return_value=1234 + 900):
            self.assertTrue(self.login("male", "012345"))

    def test_legacy_writes_cannot_impersonate_locked_identity(self):
        male, female = self.protect(), self.login("female")
        for query in (NEW_QUERY, PLANS_QUERY, STARS_QUERY):
            data = request(self.one, **query)[1]["data"]
            payload = dict(actor="male", revision=0, data=data)
            self.assertEqual(request(self.one, "PUT", value=payload, **query)[0], 403)
            self.assertEqual(request(self.one + "." + female, "PUT", value=payload, **query)[0], 403)
        data = request(self.one, **STARS_QUERY)[1]["data"]
        self.assertEqual(request(self.one + "." + male, "PUT", value=dict(actor="male", revision=0,
                                                                          data=data), **STARS_QUERY)[0], 200)
        self.assertEqual(request(self.one, "PUT", value=dict(actor="female", revision=1,
                                                             data=data), **STARS_QUERY)[0], 200)
        self.assertEqual(self.api("audit=0", obj=dict(actor="male", action="identity"))[0], 403)
        self.assertEqual(self.api("audit=0", female, dict(actor="male", action="identity"))[0], 403)
        self.assertEqual(self.api("audit=0", male, dict(actor="male", action="identity"))[0], 200)

    def test_private_writes_do_not_change_other_view_or_legacy_data(self):
        female = self.login("female")
        hidden = entry(private=True, title="仅作者可见的惊喜")
        self.assertEqual(self.write(female, action="save", item=hidden)[1]["error"], "private_requires_pin")
        male = self.protect()
        initial = self.read(female)
        queries = [{}, MBTI_QUERY, NEW_QUERY, PLANS_QUERY, STARS_QUERY, AUDIT_QUERY]
        before = [request(self.one, **query)[1] for query in queries]
        saved = self.save(male, action="save", item=hidden)
        self.assertEqual(saved["items"][0]["author"], "male")
        self.assertEqual(self.read(female), initial)
        self.assertEqual(self.write(female, action="save", item={**hidden, "private": False})[0], 403)
        self.assertEqual(self.write(female, action="delete", id=hidden["id"])[0], 403)
        self.assertEqual(self.api("identity=pin", male, dict(current="012345", next=""))[1]["error"],
                         "private_exists")
        self.assertEqual([request(self.one, **query)[1] for query in queries], before)
        with app.database() as db:
            self.assertNotIn(hidden["title"], repr(db.execute("SELECT * FROM private_like_audit").fetchall()))
        public = entry(title="烤红薯")
        shared = self.save(female, action="save", item=public)
        self.assertEqual(shared["revision"], 1)
        self.assertEqual(len(self.read(male)["items"]), 2)
        self.assertEqual(self.api("likes=1", male, dict(action="save", revision=1, item=public))[0], 409)
        self.assertEqual(self.write(male, action="save", item={**public, "private": True})[0], 403)
        public["notes"] = "热乎的"
        self.save(male, action="save", item=public)
        updated = self.read(female)["items"][0]
        self.assertEqual((updated["editor"], updated["author"]), ("male", "female"))
        self.assertNotIn(public["title"], json.dumps(self.ok("audit=0"), ensure_ascii=False))
        self.save(male, action="save", item={**hidden, "private": False})
        self.assertEqual(len(self.read(female)["items"]), 2)
        self.save(male, action="save", item=hidden)
        self.assertEqual(len(self.read(female)["items"]), 1)
        self.save(male, action="delete", id=hidden["id"])
        self.assertEqual(self.api("identity=pin", male, dict(current="012345", next=""))[0], 200)

    def test_categories_projection_validation_and_conflicts(self):
        a, b = self.login(), self.login("female")
        categories = self.read(a)["categories"]
        self.assertEqual([c["id"] for c in categories], [r[0] for r in likes.CATEGORIES])
        custom = dict(id=str(uuid.uuid4()), title="奶茶", icon="Coffee")
        for invalid in ([], [{}], [custom], [*categories, categories[0]],
                        [*categories, {**custom, "title": ""}], [*categories, {**custom, "icon": "../x"}],
                        [*categories, {**custom, "id": "../../../"}]):
            self.assertEqual(self.write(b, action="categories", categories=invalid)[0], 400)
        new_categories = [custom, *reversed(categories)]
        self.save(a, action="categories", categories=new_categories)
        self.assertEqual(self.read(b)["categories"], new_categories)
        record = entry(categoryId=custom["id"])
        for invalid in [dict(id="x"), dict(author="male"), dict(categoryId="unknown"), dict(editor="male"),
                        dict(subject=[]), dict(private=1), dict(title=" "), dict(title="x"*121),
                        dict(notes="x"*4001), dict(pinned="on"), dict(attitude="stars"), dict(photoId=False)]:
            self.assertEqual(self.write(a, action="save", item={**record, **invalid})[0], 400)
        self.save(a, action="save", item=record)
        self.assertEqual(self.write(b, action="categories", categories=categories),
                         (409, dict(error="category_in_use")))
        self.assertEqual(self.read(a)["categories"], new_categories)
        self.save(b, action="delete", id=record["id"])
        self.save(b, action="categories", categories=categories)
        self.assertEqual(self.read(a)["categories"], categories)

    def test_isolated_media_namespace_and_lifetime(self):
        male, female = self.protect(), self.login("female")
        raw = photo_bytes()
        media = "likeMedia=" + PHOTO_ID
        queries = [media, "likeThumb=" + PHOTO_ID, "likeOriginal=" + PHOTO_ID + "&index=0"]
        item = entry(private=True, photoId=PHOTO_ID)
        self.assertEqual(self.write(male, action="save", item=item)[0], 400)
        with patch.object(originals, "CHUNK", len(raw) - 1):
            first = queries[-1]
            second = first[:-1] + "1"
            self.assertEqual(self.api(first, obj=chunk(raw))[0], 403)
            self.assertFalse(self.ok(first, male, chunk(raw))["complete"])
            self.assertEqual(self.api(second, female, chunk(raw, 1))[0], 409)
            self.assertTrue(self.ok(second, male, chunk(raw, 1))["complete"])
            self.assertEqual(self.api(media, male)[0], 200)
            self.assertEqual(self.api(media, female)[0], 404)
            self.assertEqual(self.write(female, action="save", item=entry(photoId=PHOTO_ID))[0], 400)
            self.save(male, action="save", item=item)
            with app.database() as db:
                db.execute("UPDATE media SET staged_at=datetime('now','-3 days')")
            self.assertEqual(manage.cleanup(), 0)
            for query in queries:
                self.assertEqual(self.api(query)[0], 403)
                self.assertEqual(self.api(query, female), (404, {"error": "media_not_found"}))
                self.assertEqual(self.api(query, male)[0], 200)
                legacy = query[4].lower() + query[5:]
                self.assertEqual(self.api(legacy, male)[0], 404)
            snapshot = self.ok("features=stars")
            snapshot["data"]["photos"].append(dict(id=PHOTO_ID, author="male", date="", activityId="",
                                                   albumId="", eventId=""))
            self.assertEqual(self.api("features=stars", male, {**snapshot, "actor": "male"})[1]["error"],
                             "missing_media")
            item["private"] = False
            self.save(male, action="save", item=item)
            self.assertEqual(b"".join(base64.b64decode(self.ok(query, female)["chunk"])
                                      for query in (first, second)), raw)
            self.save(female, action="delete", id=item["id"])
            self.assertEqual(self.api(media, male)[0], 404)
            self.assertEqual(self.api(second, female)[0], 404)
            with app.database() as db:
                self.assertEqual(db.execute("SELECT count(*) FROM original_chunks").fetchone()[0], 0)

    def test_other_uploader_loses_access_on_visibility_change(self):
        male, female = self.protect(), self.login("female")
        record = entry()
        self.save(male, action="save", item=record)
        query = "likeOriginal=" + PHOTO_ID + "&index=0"
        content = chunk(photo_bytes())
        self.ok(query, female, content)
        record["photoId"] = PHOTO_ID
        self.save(female, action="save", item=record)
        self.save(male, action="save", item={**record, "private": True})
        self.assertEqual(self.api(query, female)[0], 404)
        self.assertEqual(self.api(query, male)[0], 200)
        self.save(male, action="save", item={**record, "private": True, "photoId": ""})
        self.assertEqual(self.api(query, male)[0], 404)

    def test_session_revoked_during_image_preparation_and_document_upload(self):
        token = self.login()
        query = "likeOriginal=" + PHOTO_ID + "&index=0"
        content = chunk(photo_bytes())
        preview = originals.previews

        def logout(*args):
            self.ok("identity=logout", token, {})
            return preview(*args)

        with patch.object(originals, "previews", side_effect=logout):
            self.assertEqual(self.api(query, token, content)[0], 403)
        with app.database() as db:
            self.assertFalse(db.execute("SELECT 1 FROM media").fetchone())
        token = self.login()
        raw = app.encode(dict(revision=0, action="save", item=entry())).encode()

        class Switch(io.BytesIO):
            def read(inner, count):
                self.login("female", session=token)
                return super().read(count)

        self.assertEqual(self.api("likes=1", token, raw, **{"wsgi.input": Switch(raw)})[0], 403)
        self.assertEqual(self.read(self.login())["items"], [])
