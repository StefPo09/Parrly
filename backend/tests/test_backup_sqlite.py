import sqlite3

import pytest

from scripts.backup_sqlite import backup


def test_backup_creates_verified_consistent_copy(tmp_path):
    source = tmp_path / "source.db"
    destination = tmp_path / "backups" / "copy.db"
    with sqlite3.connect(source) as connection:
        connection.execute("CREATE TABLE expenses (description TEXT)")
        connection.execute("INSERT INTO expenses VALUES ('Taxi')")

    backup(source, destination)

    with sqlite3.connect(destination) as connection:
        assert connection.execute("SELECT description FROM expenses").fetchone() == ("Taxi",)
        assert connection.execute("PRAGMA integrity_check").fetchone() == ("ok",)


def test_backup_refuses_to_overwrite_or_copy_missing_source(tmp_path):
    source = tmp_path / "source.db"
    destination = tmp_path / "existing.db"
    source.touch()
    destination.write_text("keep existing backup")

    with pytest.raises(FileExistsError):
        backup(source, destination)
    with pytest.raises(FileNotFoundError):
        backup(tmp_path / "missing.db", tmp_path / "missing-copy.db")
    assert destination.read_text() == "keep existing backup"
