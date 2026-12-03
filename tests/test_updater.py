import hashlib
import io
import json
import os
from unittest.mock import MagicMock
import pytest

import updater
from app import VaultApi


class _FakeResponse:
    def __init__(self, content: bytes, headers: dict | None = None):
        self._stream = io.BytesIO(content)
        self.headers = headers or {"Content-Length": str(len(content))}

    def read(self, size: int = -1) -> bytes:
        return self._stream.read(size)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def test_parse_and_compare_versions():
    assert updater.parse_version("v2.1.0") == (2, 1, 0)
    assert updater.parse_version("2.2.0") == (2, 2, 0)
    assert updater.is_newer_version("v2.2.0", "2.1.0") is True
    assert updater.is_newer_version("v2.1.1", "2.1.0") is True
    assert updater.is_newer_version("v2.1.0", "2.1.0") is False
    assert updater.is_newer_version("v2.0.0", "2.1.0") is False


def test_check_for_updates_detects_newer_release(monkeypatch):
    payload = {
        "tag_name": "v2.2.0",
        "html_url": "https://github.com/MatheusgVentura/AegisCore/releases/tag/v2.2.0",
        "body": "Pastas, Lixeira e Histórico de Senhas",
        "published_at": "2026-12-10T12:00:00Z",
        "assets": [
            {
                "name": "AegisCore-v2.2.0-Setup.exe",
                "browser_download_url": "https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/AegisCore-v2.2.0-Setup.exe",
            },
            {
                "name": "SHA256SUMS.txt",
                "browser_download_url": "https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/SHA256SUMS.txt",
            },
        ],
    }

    monkeypatch.setattr(
        updater.urllib.request,
        "urlopen",
        lambda req, timeout=8: _FakeResponse(json.dumps(payload).encode("utf-8")),
    )

    res = updater.check_for_updates("2.1.0")
    assert res["success"] is True
    assert res["update_available"] is True
    assert res["latest_version"] == "2.2.0"
    assert res["installer_name"] == "AegisCore-v2.2.0-Setup.exe"
    assert res["checksum_url"].endswith("SHA256SUMS.txt")


def test_download_rejects_untrusted_domain():
    res = updater.download_and_verify_installer(
        installer_url="https://evil.example.com/AegisCore-Setup.exe",
        installer_name="AegisCore-Setup.exe",
    )
    assert res["success"] is False
    assert "não autorizada" in res["error"]


def test_download_and_verify_sha256_success_and_mismatch(monkeypatch, tmp_path):
    fake_exe_bytes = b"MZ-AEGISCORE-FAKE-INSTALLER-PAYLOAD"
    good_hash = hashlib.sha256(fake_exe_bytes).hexdigest()
    bad_hash = "0" * 64

    monkeypatch.setattr(updater.tempfile, "gettempdir", lambda: str(tmp_path))

    # 1. Caso SHA-256 válido
    def fake_urlopen_ok(req, timeout=60):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if url.endswith("SHA256SUMS.txt"):
            return _FakeResponse(f"{good_hash}  AegisCore-v2.2.0-Setup.exe\n".encode("ascii"))
        return _FakeResponse(fake_exe_bytes)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fake_urlopen_ok)

    progress_values = []
    res_ok = updater.download_and_verify_installer(
        installer_url="https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/AegisCore-v2.2.0-Setup.exe",
        installer_name="AegisCore-v2.2.0-Setup.exe",
        checksum_url="https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/SHA256SUMS.txt",
        progress_cb=progress_values.append,
    )
    assert res_ok["success"] is True
    assert res_ok["verified"] is True
    assert os.path.exists(res_ok["path"])
    assert 100 in progress_values

    # 2. Caso SHA-256 divergente (deve descartar o arquivo baixado)
    def fake_urlopen_bad(req, timeout=60):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if url.endswith("SHA256SUMS.txt"):
            return _FakeResponse(f"{bad_hash}  AegisCore-v2.2.0-Setup.exe\n".encode("ascii"))
        return _FakeResponse(fake_exe_bytes)

    monkeypatch.setattr(updater.urllib.request, "urlopen", fake_urlopen_bad)

    res_bad = updater.download_and_verify_installer(
        installer_url="https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/AegisCore-v2.2.0-Setup.exe",
        installer_name="AegisCore-v2.2.0-Setup.exe",
        checksum_url="https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/SHA256SUMS.txt",
    )
    assert res_bad["success"] is False
    assert "SHA-256" in res_bad["error"]
    assert not os.path.exists(res_ok["path"])


def test_vault_api_install_update_locks_vault_and_launches(monkeypatch, tmp_path):
    api = VaultApi()
    api._chave = b"k" * 32
    api._cofre = [{"id": "1", "servico": "Test", "senha": "secret"}]

    exit_mock = MagicMock()
    api.set_exit_callback(exit_mock)

    fake_installer = str(tmp_path / "AegisCore-v2.2.0-Setup.exe")
    with open(fake_installer, "wb") as f:
        f.write(b"MZ")

    monkeypatch.setattr(
        updater,
        "check_for_updates",
        lambda ver=updater.APP_VERSION: {
            "success": True,
            "update_available": True,
            "current_version": "2.1.0",
            "latest_version": "2.2.0",
            "installer_url": "https://github.com/MatheusgVentura/AegisCore/releases/download/v2.2.0/AegisCore-v2.2.0-Setup.exe",
            "installer_name": "AegisCore-v2.2.0-Setup.exe",
            "checksum_url": "",
        },
    )
    monkeypatch.setattr(
        updater,
        "download_and_verify_installer",
        lambda **kwargs: {"success": True, "path": fake_installer, "sha256": "abc", "verified": True},
    )
    launch_mock = MagicMock(return_value={"success": True})
    monkeypatch.setattr(updater, "launch_installer", launch_mock)

    res = api.install_update()
    assert res["success"] is True
    assert res["version"] == "2.2.0"
    assert api.is_vault_unlocked() is False
    launch_mock.assert_called_once_with(fake_installer)
