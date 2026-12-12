"""Create a consistent SQLite backup using SQLite's online backup API."""

import argparse
import sqlite3
from pathlib import Path


def backup(source_path: Path, destination_path: Path) -> None:
    source_path = source_path.resolve()
    destination_path = destination_path.resolve()
    if source_path == destination_path:
        raise ValueError("Backup destination must differ from the source database")
    if not source_path.is_file():
        raise FileNotFoundError(f"SQLite database not found: {source_path}")
    if destination_path.exists():
        raise FileExistsError(f"Backup already exists: {destination_path}")

    destination_path.parent.mkdir(parents=True, exist_ok=True)
    destination_path.touch(exist_ok=False)
    try:
        with sqlite3.connect(source_path) as source, sqlite3.connect(destination_path) as target:
            source.backup(target)
            result = target.execute("PRAGMA integrity_check").fetchone()
            if result is None or result[0] != "ok":
                raise sqlite3.DatabaseError(f"Backup integrity check failed: {result}")
    except Exception:
        destination_path.unlink(missing_ok=True)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Path to the SQLite database")
    parser.add_argument("destination", type=Path, help="New backup file path")
    args = parser.parse_args()
    backup(args.source, args.destination)
    print(f"SQLite backup verified: {args.destination.resolve()}")


if __name__ == "__main__":
    main()
