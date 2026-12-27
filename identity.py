"""Identity sessions layered on a device grant, independent of shared snapshots."""

import hashlib
import hmac
import re
import secrets
import time

from memories import Problem, ROLES


PIN = re.compile(r"[0-9]{6}")
ITERATIONS = 600_000
MAX_FAILURES = 5
COOLDOWN_SECONDS = 15 * 60
SESSION_SECONDS = 12 * 60 * 60


def create_tables(db):
    db.execute("""
        CREATE TABLE identities (
            actor TEXT PRIMARY KEY CHECK(actor IN ('male','female')),
            salt BLOB, verifier BLOB, iterations INTEGER,
            failures INTEGER NOT NULL DEFAULT 0,
            blocked_until INTEGER NOT NULL DEFAULT 0,
            CHECK ((salt IS NULL) = (verifier IS NULL))
        ) WITHOUT ROWID""")
    db.executemany("INSERT INTO identities(actor) VALUES(?)", ((actor,) for actor in ROLES))
    db.execute("""
        CREATE TABLE identity_sessions (
            digest BLOB PRIMARY KEY,
            device BLOB NOT NULL REFERENCES devices(digest) ON DELETE CASCADE,
            actor TEXT NOT NULL REFERENCES identities(actor),
            expires INTEGER NOT NULL
        ) WITHOUT ROWID""")
    db.execute("CREATE INDEX session_expiry ON identity_sessions(expires)")


def locked(db, actor):
    return db.execute("SELECT verifier IS NOT NULL FROM identities WHERE actor=?", (actor,)).fetchone()[0] == 1


def current(db, device, session):
    row = db.execute("""
        SELECT actor FROM identity_sessions
        WHERE digest=? AND device=? AND expires>?
    """, (session, device, int(time.time()))).fetchone()
    return row[0] if row else ""


def require_actor(db, device, session):
    actor = current(db, device, session)
    if not actor:
        raise Problem(403, "identity_required")
    return actor


def check_writer(db, device, session, actor):
    # v1.5 and older never have a session. Preserve their regular writes only
    # for identities which have not enabled protection.
    if session:
        if require_actor(db, device, session) != actor:
            raise Problem(403, "forbidden")
    elif locked(db, actor):
        raise Problem(403, "identity_required")


def status(db, device, session):
    return {"actor": current(db, device, session),
            "locked": {actor: locked(db, actor) for actor in ROLES}}


def _derive(pin, salt, iterations):
    return hashlib.pbkdf2_hmac("sha256", pin.encode("ascii"), salt, iterations)


def _verify(db, actor, pin):
    """Called in an identity-only transaction, before any other changes."""
    salt, verifier, iterations, failures, blocked = db.execute("""
        SELECT salt,verifier,iterations,failures,blocked_until FROM identities WHERE actor=?
    """, (actor,)).fetchone()
    if verifier is None:
        # Don't accept an out-of-date change request after the PIN was removed.
        if pin:
            raise Problem(403, "pin_invalid")
        return
    now = int(time.time())
    if blocked > now:
        raise Problem(429, "pin_limited")
    if not pin:
        raise Problem(403, "pin_required")
    if not hmac.compare_digest(verifier, _derive(pin, salt, iterations)):
        failures = 1 if blocked else failures + 1
        until = now + COOLDOWN_SECONDS if failures >= MAX_FAILURES else 0
        db.execute("UPDATE identities SET failures=?,blocked_until=? WHERE actor=?", (failures, until, actor))
        # Failed attempts must survive raising Problem (normally a rollback).
        # No user or session mutation has occurred in this transaction.
        db.commit()
        if until:
            raise Problem(429, "pin_limited")
        raise Problem(403, "pin_invalid")
    db.execute("UPDATE identities SET failures=0,blocked_until=0 WHERE actor=?", (actor,))


def _check_pin(value):
    if not isinstance(value, str) or (value != "" and not PIN.fullmatch(value)):
        raise Problem(400, "invalid_document")


def _end(db, device, session):
    db.execute("DELETE FROM identity_sessions WHERE device=? AND digest=?", (device, session))


def _issue(db, device, actor):
    now = int(time.time())
    db.execute("DELETE FROM identity_sessions WHERE expires<=?", (now,))
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode("ascii")).digest()
    db.execute("INSERT INTO identity_sessions(digest,device,actor,expires) VALUES(?,?,?,?)",
               (digest, device, actor, now + SESSION_SECONDS))
    return {**status(db, device, digest), "token": token}


def update(db, device, session, command, obj):
    keys = {"login": {"actor", "pin"}, "pin": {"current", "next"}, "logout": set()}
    if not isinstance(obj, dict) or obj.keys() != keys[command]:
        raise Problem(400, "invalid_document")
    if command == "logout":
        _end(db, device, session)
        return {"ok": True}
    if command == "login":
        actor = obj["actor"]
        if actor not in ROLES:
            raise Problem(400, "invalid_document")
        _check_pin(obj["pin"])
        _verify(db, actor, obj["pin"])
        _end(db, device, session)
        return _issue(db, device, actor)

    actor = require_actor(db, device, session)
    old, new = obj["current"], obj["next"]
    _check_pin(old)
    _check_pin(new)
    if not old and not new:
        raise Problem(400, "invalid_document")
    _verify(db, actor, old)
    if not new and db.execute(
            "SELECT 1 FROM like_items WHERE author=? AND private=1 LIMIT 1", (actor,)).fetchone():
        raise Problem(403, "private_exists")
    salt = secrets.token_bytes(16) if new else None
    verifier = _derive(new, salt, ITERATIONS) if new else None
    db.execute("UPDATE identities SET salt=?,verifier=?,iterations=? WHERE actor=?",
               (salt, verifier, ITERATIONS if new else None, actor))
    db.execute("DELETE FROM identity_sessions WHERE actor=?", (actor,))
    return _issue(db, device, actor)
