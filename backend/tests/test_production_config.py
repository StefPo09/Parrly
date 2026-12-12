import os
import subprocess
import sys
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]


def _import_app_with_environment(environment: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-c", "from app.main import app; print(app.user_middleware[0].kwargs)"],
        cwd=BACKEND_DIR,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )


def test_production_requires_an_explicit_origin_allowlist():
    environment = os.environ.copy()
    environment["PARRLY_ENVIRONMENT"] = "production"
    environment.pop("PARRLY_ALLOWED_ORIGINS", None)

    result = _import_app_with_environment(environment)

    assert result.returncode != 0
    assert "PARRLY_ALLOWED_ORIGINS must be configured in production" in result.stderr


def test_production_uses_only_the_configured_origins():
    environment = os.environ.copy()
    environment["PARRLY_ENVIRONMENT"] = "production"
    environment["PARRLY_ALLOWED_ORIGINS"] = "https://app.example, https://admin.example"

    result = _import_app_with_environment(environment)

    assert result.returncode == 0, result.stderr
    assert "https://app.example" in result.stdout
    assert "https://admin.example" in result.stdout
    assert "'allow_origin_regex': None" in result.stdout


def test_production_rejects_wildcard_or_insecure_origins():
    environment = os.environ.copy()
    environment["PARRLY_ENVIRONMENT"] = "production"
    environment["PARRLY_ALLOWED_ORIGINS"] = "*, http://app.example"

    result = _import_app_with_environment(environment)

    assert result.returncode != 0
    assert "explicit HTTPS origins" in result.stderr
