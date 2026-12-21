"""Local-only administration. Run as the API's service user with JCP_DATA_DIR set."""

import argparse
import json
import os
import re
import secrets
import sqlite3
import sys

import app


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
        db.execute("""
            INSERT INTO snapshots(revision,document)
            SELECT 0, ? WHERE NOT EXISTS (SELECT 1 FROM snapshots)
        """, (app.encode(app.EMPTY),))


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
        app.validate(json.loads(row[0]))
        return app.add_snapshot(db, current, row[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="Initialize the database without resetting existing records")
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
    except (sqlite3.Error, OSError, ValueError, OverflowError):
        sys.exit("Operation failed. Check the data directory, device label and current revision.")
