"""
AegisCore — Auto-Updater Seguro via GitHub Releases
Consulta a API pública de Releases do GitHub, valida integridade SHA-256
e executa o instalador Inno Setup silenciosamente com reinício automático.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from typing import Callable

APP_VERSION = "2.2.2"
GITHUB_REPO = "MatheusgVentura/AegisCore"
GITHUB_LATEST_API = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"

ALLOWED_DOWNLOAD_PREFIXES = (
    "https://github.com/",
    "https://objects.githubusercontent.com/",
    "https://release-assets.githubusercontent.com/",
)


def parse_version(version_str: str) -> tuple[int, ...]:
    """Converte uma string de versão (ex: 'v2.1.0' ou '2.2.1') em tupla comparável."""
    if not version_str:
        return (0, 0, 0)
    cleaned = str(version_str).strip().lstrip("vV")
    nums = [int(p) for p in re.findall(r"\d+", cleaned)]
    while len(nums) < 3:
        nums.append(0)
    return tuple(nums[:4])


def is_newer_version(remote_version: str, current_version: str = APP_VERSION) -> bool:
    """Retorna True se remote_version for estritamente maior que current_version."""
    return parse_version(remote_version) > parse_version(current_version)


def _is_allowed_download_url(url: str) -> bool:
    if not url or not isinstance(url, str):
        return False
    return url.startswith(ALLOWED_DOWNLOAD_PREFIXES)


def check_for_updates(current_version: str = APP_VERSION, timeout: int = 8) -> dict:
    """
    Consulta a última release publicada no GitHub Releases.
    Não envia nenhuma telemetria além do User-Agent padrão do aplicativo.
    """
    req = urllib.request.Request(
        GITHUB_LATEST_API,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": f"AegisCore/{current_version}",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {
                "success": True,
                "update_available": False,
                "current_version": current_version,
                "latest_version": current_version,
                "message": "Nenhuma release publicada encontrada.",
            }
        return {"success": False, "error": f"Erro HTTP {e.code} ao consultar atualizações."}
    except Exception as e:
        return {"success": False, "error": f"Não foi possível conectar ao GitHub: {str(e)}"}

    tag_name = str(payload.get("tag_name") or "").strip()
    latest_version = tag_name.lstrip("vV") or current_version
    release_url = str(payload.get("html_url") or f"https://github.com/{GITHUB_REPO}/releases")
    release_notes = str(payload.get("body") or "").strip()
    published_at = str(payload.get("published_at") or "")

    installer_url = ""
    installer_name = ""
    checksum_url = ""

    for asset in payload.get("assets") or []:
        if not isinstance(asset, dict):
            continue
        name = str(asset.get("name") or "")
        dl_url = str(asset.get("browser_download_url") or "")
        lower_name = name.lower()
        if lower_name.endswith("-setup.exe") or (not installer_url and lower_name.endswith(".exe")):
            installer_url = dl_url
            installer_name = name
        elif lower_name in ("sha256sums.txt", "checksums.txt"):
            checksum_url = dl_url

    update_available = is_newer_version(latest_version, current_version)

    return {
        "success": True,
        "update_available": update_available,
        "current_version": current_version,
        "latest_version": latest_version,
        "tag_name": tag_name or f"v{latest_version}",
        "release_url": release_url,
        "release_notes": release_notes,
        "published_at": published_at,
        "installer_url": installer_url,
        "installer_name": installer_name,
        "checksum_url": checksum_url,
    }


def _fetch_expected_sha256(checksum_url: str, target_filename: str, timeout: int = 10) -> str | None:
    """Baixa o arquivo SHA256SUMS.txt da release e extrai o hash esperado para target_filename."""
    if not _is_allowed_download_url(checksum_url):
        return None
    req = urllib.request.Request(
        checksum_url,
        headers={"User-Agent": f"AegisCore/{APP_VERSION}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            text = resp.read().decode("utf-8", errors="replace")
        for line in text.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2:
                candidate_hash = parts[0].lower()
                candidate_name = parts[-1].lstrip("*").replace("\\", "/").split("/")[-1]
                if candidate_name.lower() == target_filename.lower() and re.fullmatch(r"[0-9a-f]{64}", candidate_hash):
                    return candidate_hash
    except Exception:
        return None
    return None


def download_and_verify_installer(
    installer_url: str,
    installer_name: str,
    checksum_url: str | None = None,
    progress_cb: Callable[[int], None] | None = None,
    timeout: int = 60,
) -> dict:
    """
    Baixa o instalador oficial da Release para uma pasta temporária segura
    e valida o hash SHA-256 quando SHA256SUMS.txt estiver disponível.
    """
    if not _is_allowed_download_url(installer_url):
        return {"success": False, "error": "URL de download não autorizada."}

    safe_name = os.path.basename(installer_name or "AegisCore-Setup.exe")
    if not safe_name.lower().endswith(".exe"):
        safe_name = "AegisCore-Setup.exe"

    updates_dir = os.path.join(tempfile.gettempdir(), "AegisCore-Updates")
    os.makedirs(updates_dir, exist_ok=True)
    dest_path = os.path.join(updates_dir, safe_name)

    req = urllib.request.Request(
        installer_url,
        headers={"User-Agent": f"AegisCore/{APP_VERSION}"},
    )

    hasher = hashlib.sha256()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            total_size = int(resp.headers.get("Content-Length") or 0)
            downloaded = 0
            last_pct = -1

            with open(dest_path, "wb") as f:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    f.write(chunk)
                    hasher.update(chunk)
                    downloaded += len(chunk)
                    if progress_cb and total_size > 0:
                        pct = min(99, int((downloaded / total_size) * 100))
                        if pct != last_pct:
                            last_pct = pct
                            progress_cb(pct)
    except Exception as e:
        try:
            if os.path.exists(dest_path):
                os.remove(dest_path)
        except Exception:
            pass
        return {"success": False, "error": f"Falha ao baixar instalador: {str(e)}"}

    actual_sha256 = hasher.hexdigest().lower()
    verified = False

    if checksum_url:
        expected_sha256 = _fetch_expected_sha256(checksum_url, safe_name)
        if expected_sha256:
            if actual_sha256 != expected_sha256:
                try:
                    os.remove(dest_path)
                except Exception:
                    pass
                return {
                    "success": False,
                    "error": "Falha na verificação de integridade (SHA-256 divergente). Download descartado.",
                }
            verified = True

    if progress_cb:
        progress_cb(100)

    return {
        "success": True,
        "path": dest_path,
        "sha256": actual_sha256,
        "verified": verified,
    }


def launch_installer(installer_path: str) -> dict:
    """
    Inicia o instalador Inno Setup em modo silencioso com reinício automático do app.
    No Windows usa ShellExecuteW para evitar WinError 740 caso elevação seja solicitada.
    """
    if not installer_path or not os.path.exists(installer_path):
        return {"success": False, "error": "Arquivo do instalador não encontrado."}

    args = "/SILENT /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS"
    try:
        if sys.platform == "win32":
            import ctypes
            ret = ctypes.windll.shell32.ShellExecuteW(
                None,
                "open",
                installer_path,
                args,
                os.path.dirname(installer_path),
                1,
            )
            if int(ret) <= 32:
                return {"success": False, "error": f"Windows recusou iniciar o instalador (código {ret})."}
            return {"success": True}

        subprocess.Popen(
            [
                installer_path,
                "/SILENT",
                "/CLOSEAPPLICATIONS",
                "/RESTARTAPPLICATIONS",
            ],
            close_fds=True,
        )
        return {"success": True}
    except Exception as e:
        return {"success": False, "error": f"Não foi possível iniciar o instalador: {str(e)}"}
