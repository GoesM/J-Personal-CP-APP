"""Local-only administration. Run as the API's service user with JCP_DATA_DIR set."""

import argparse
import json
import os
import re
import secrets
import sqlite3
import sys

import app
import identity
import likes
import memories
import originals
import plans


def initialize():
    with app.database(initialize=True) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("BEGIN IMMEDIATE")
        db.execute("""
            CREATE TABLE IF NOT EXISTS devices (
                label TEXT PRIMARY KEY NOT NULL,
                digest BLOB UNIQUE NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS snapshots (
                revision INTEGER PRIMARY KEY,
                document TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        # Old revision 0 eventually expires. Re-running init must not recreate it.
        empty = memories.convert(json.loads(app.encode(app.EMPTY))) if memories.enabled(db) else app.EMPTY
        if memories.schema(db) >= 3:
            empty = plans.convert(empty)
        db.execute("""
            INSERT INTO snapshots(revision,document)
            SELECT 0, ? WHERE NOT EXISTS (SELECT 1 FROM snapshots)
        """, (app.encode(empty),))


def migrate_memories(db):
    history = db.execute("SELECT revision,created_at FROM snapshots ORDER BY revision").fetchall()
    if not history:
        raise ValueError("No snapshots.")
    memories.create_tables(db)
    previous, last = {}, None
    for revision, stamp in history:
        data = app.read_snapshot(db, revision)
        app.validate(data)
        memories.convert(data)
        app.validate(data, expanded=True)
        memories.record_authors(db, previous, data, "male")
        contiguous = last is not None and revision == last + 1
        memories.audit_changes(db, previous if contiguous else {}, data, "male",
                               at=stamp, imported=not contiguous)
        db.execute("UPDATE snapshots SET document=? WHERE revision=?", (app.encode(data), revision))
        previous, last = data, revision
    db.execute("PRAGMA user_version=1")


def migrate_plans(db):
    # A schema change is not a user edit. Keep revision numbers, timestamps,
    # audit, authors, media and photo_refs exactly as recorded.
    history = db.execute("SELECT revision FROM snapshots ORDER BY revision").fetchall()
    if not history:
        raise ValueError("No snapshots.")
    for (revision,) in history:
        original = app.read_snapshot(db, revision)
        app.validate(original, expanded=True)
        data = plans.convert(original)
        app.validate(data, with_plans=True)
        if plans.project(data) != original:
            raise ValueError("Unsafe conversion.")
        document = app.converted_document(data, revision)
        db.execute("UPDATE snapshots SET document=? WHERE revision=?", (document, revision))
    db.execute("PRAGMA user_version=3")


def migrate(*, dry_run=False):
    """Upgrade deltas in one transaction. Existing media and history stay intact."""
    with app.database() as db:
        db.execute("BEGIN IMMEDIATE")
        version = memories.schema(db)
        if version == 4:
            return False
        if version == 0:
            migrate_memories(db)
        if version < 2:
            originals.create_tables(db)
            db.execute("PRAGMA user_version=2")
        if version < 3:
            migrate_plans(db)
        identity.create_tables(db)
        likes.create_tables(db)
        db.execute("PRAGMA user_version=4")
        if dry_run:
            db.rollback()
        return True


def cleanup():
    with app.database() as db:
        db.execute("BEGIN IMMEDIATE")
        if not memories.enabled(db):
            raise ValueError("Migration required.")
        return memories.cleanup(db)


def issue(label):
    if not re.fullmatch(r"[\w.-]{1,64}", label):
        raise ValueError("Invalid device name.")
    secret = secrets.token_urlsafe(32)
    with app.database() as db:
        db.execute("INSERT INTO devices(label,digest) VALUES(?,?)", (label, app.digest(secret)))
    return secret


def revoke(label):
    with app.database() as db:
        if db.execute("DELETE FROM devices WHERE label=?", (label,)).rowcount != 1:
            raise ValueError("Unknown device.")


def restore(revision, expected):
    with app.database() as db:
        db.execute("BEGIN IMMEDIATE")
        current = db.execute("SELECT MAX(revision) FROM snapshots").fetchone()[0]
        if current != expected:
            raise ValueError("Revision changed. Review history before retrying.")
        row = db.execute("SELECT document FROM snapshots WHERE revision=?", (revision,)).fetchone()
        if not row:
            raise ValueError("Revision not available.")
        data = json.loads(row[0])
        if memories.enabled(db):
            app.validate(data, expanded=True, with_plans=memories.schema(db) >= 3)
            result = app.save_memories(db, current, data, row[0], "unknown")
            memories.record(db, memories.timestamp(), "unknown", "恢复", "历史版本", f"版本 {revision}")
            return result
        app.validate(data)
        return app.add_snapshot(db, current, row[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="Initialize the database without resetting existing records")
    migration = commands.add_parser("migrate", help="Upgrade records and enable identities and likes")
    migration.add_argument("--dry-run", action="store_true", help="Validate and roll back all changes")
    commands.add_parser("cleanup", help="Remove unreferenced media older than one day")
    commands.add_parser("issue", help="Write a new secret to stdout ONCE").add_argument("label")
    commands.add_parser("list", help="List device names and creation times in UTC")
    commands.add_parser("revoke", help="Invalidate a device immediately").add_argument("label")
    commands.add_parser("history", help="List retained revisions and timestamps in UTC")
    rollback = commands.add_parser("restore", help="Create a new revision from retained history")
    rollback.add_argument("revision", type=int)
    rollback.add_argument("--expected", required=True, type=int, help="Current revision number")
    args = parser.parse_args()
    if args.command == "init":
        initialize()
    elif args.command == "migrate":
        updated = migrate(dry_run=args.dry_run)
        if not updated:
            print("Already migrated.")
        else:
            print("Migration checked. No changes committed." if args.dry_run else "Migration complete.")
    elif args.command == "cleanup":
        print(cleanup())
    elif args.command == "issue":
        print(issue(args.label))
    elif args.command == "revoke":
        revoke(args.label)
    elif args.command == "restore":
        print(restore(args.revision, args.expected))
    else:
        with app.database() as db:
            sql = ("SELECT label,created_at FROM devices ORDER BY label" if args.command == "list"
                   else "SELECT revision,created_at FROM snapshots ORDER BY revision DESC")
            for record in db.execute(sql):
                print(*record, sep="\t")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except sqlite3.IntegrityError:
        sys.exit("Device already exists. Use another label or revoke it before issuing a replacement.")
    except (sqlite3.Error, OSError, ValueError, OverflowError, memories.Problem):
        sys.exit("Operation failed. Check the data directory, device label and current revision.")
