<div align="center">

# 🛡️ AegisCore — Vault Engine v3.0.0

**[ 🇺🇸 English ](README.md)** • **[ 🇧🇷 Português (Brasil) ](README.pt-BR.md)**

[![Release](https://img.shields.io/badge/Version-v3.0.0-c49b59.svg)](https://github.com/MatheusgVentura/AegisCore/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-gold.svg)](./LICENSE)
[![Python](https://img.shields.io/badge/Python-3.10%2B-blue.svg)](https://www.python.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](https://www.microsoft.com/windows)
[![Security](https://img.shields.io/badge/Security-Argon2id%20%2B%20AES--256--GCM-success.svg)](#-cryptographic-architecture--security)

<p align="center">
  <strong>Local-first, 100% offline open-source password vault for Windows, built on Argon2id and AES-256-GCM with the Desert Gold 3.0 interface.</strong>
</p>

<p align="center">
  <img src="./docs/screenshots/dashboard.png" alt="AegisCore v3.0.0 Dashboard — Compact List & Docked Vault Inspector" width="900" style="border-radius: 8px;">
</p>

</div>

---

## 📖 Overview

**AegisCore** is an independent, local-first, open-source credential and password manager built under the core principle of **Absolute Privacy & Zero Telemetry**. Your vault data never leaves your computer — there are no remote servers, analytics, trackers, or third-party cloud lock-in.

With **v3.0.0 ("Desert Gold 3.0")**, the desktop interface was redesigned following **Jakob Nielsen's 10 Usability Heuristics**, introducing a high-density Compact List view, a smoothly animated Docked Vault Inspector, shoulder-surfing note protection, collapsible sidebar (`Ctrl+B`), keyboard shortcuts modal (`?`), and an upgraded Security Audit dashboard with Average Entropy analytics.

---

## 📸 Visual Showcase (v3.0.0)

<div align="center">

| Unlock Vault (Desert Gold 3.0) | Password & Diceware Generator |
| :---: | :---: |
| <img src="./docs/screenshots/unlock.png" width="440" style="border-radius: 6px;"/> | <img src="./docs/screenshots/generator.png" width="440" style="border-radius: 6px;"/> |
| *Master key unlock powered by Argon2id (64 MB) + AES-256-GCM* | *CSPRNG passwords & PT-BR Diceware passphrases with live entropy* |

| Vault Health & Security Audit Dashboard (v3.0.0) |
| :---: |
| <img src="./docs/screenshots/audit_health.png" width="900" style="border-radius: 8px;"/> |
| *Real-time cryptographic entropy average, segmented strength bar, password reuse detection, and 2FA coverage* |

</div>

---

## 🔒 Cryptographic Architecture & Security

AegisCore follows **Kerckhoffs's Principle**: security resides entirely in the mathematical strength of standard algorithms and your master password.

- **Key Derivation Function (KDF):** `Argon2id` with **64 MB** RAM, 4 iterations, 4 parallel lanes, and a 16-byte random salt (`os.urandom(16)`).
- **Authenticated Encryption (AEAD):** `AES-256-GCM` with 128-bit authentication tag and fresh 96-bit random nonces on every write.
- **Atomic Persistence with `os.fsync()`:** Disk writes go to temporary files with hardware flush before atomic replacement, plus an automatic safety backup (`vault.enc.bak`).
- **Encrypted Auto-Backup Mirroring:** Optionally mirror your encrypted `vault.enc` automatically to a local folder of your choice (e.g., Google Drive / OneDrive) with 1-click restore.
- **Memory, Clipboard & Shoulder-Surfing Protection:** In-memory keys are wiped on lock, sensitive clipboard items auto-clear after 15s (configurable), and vault notes are masked by default in the Inspector.

---

## ✨ Key Features

- **Desert Gold 3.0 Interface & Smooth Transitions:** Default high-density **Compact List** with 1-click switch to **Uniform Grid**, smoothly animated **Docked Vault Inspector** on desktop (`>= 1200px`), collapsible sidebar (`Ctrl+B`), and 1-click **Logos** toggle (keeping 100% offline mode by default).
- **AegisCore Companion Extension (Chrome, Brave, Edge & Firefox):** Manifest V3 extension for 1-click login autofill and 2FA/TOTP codes via authenticated local loopback server (`127.0.0.1:18291`) with 6-digit pairing.
- **Organization, Trash & Password History:** Folders/Categories, searchable `#tags`, unlimited custom fields (with hidden/sensitive toggle), automatic **Password History** (up to 10 previous versions), and recoverable **Trash** with 6-second **Undo** toast.
- **Command Palette (`Ctrl + K`) & Shortcuts (`?`):** Spotlight-style search with keyboard-only workflows (`Enter`, `Shift+Enter` copy password, `Alt+Enter` Auto-Type).
- **Universal Auto-Type (`Ctrl + Alt + V`) & System Tray:** Type credentials into any Windows app or browser, minimize to tray, and lock automatically on inactivity.
- **Integrated 2FA / TOTP Authenticator (RFC 6238):** Live 6-digit codes with animated 30s countdown ring and 1-click copy.
- **Vault Health & Security Audit:** Resilience score (`0–100%`), average entropy in bits with practical crack-time estimate, weak/reused password detection, and 2FA coverage.
- **CSV Import/Export & 1-Click Auto-Updater:** Import from Chrome, Edge, Brave, Bitwarden, and KeePassXC; update via verified SHA-256 GitHub Releases installed in `%LOCALAPPDATA%\Programs\AegisCore` without UAC prompts.

---

## 🚀 Getting Started

### 🌟 For End Users (Windows — No Python required)
1. Go to the [**Releases**](https://github.com/MatheusgVentura/AegisCore/releases) tab.
2. Download the official installer **`AegisCore-v3.0.0-Setup.exe`** (no admin/UAC required) or the portable package **`AegisCore-Portable-Windows.zip`**.
3. Run the installer or extract the zip and launch **`AegisCore.exe`**.

### 🧩 Installing the Browser Companion Extension
1. In **Google Chrome**, **Brave**, or **Edge**, open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `extension/` folder (or extract `AegisCore-Companion-Extension-v3.0.0.zip` from Releases).
4. Click the AegisCore shield icon in the browser toolbar, click **"Conectar ao AegisCore"**, and confirm the 6-digit pairing code in AegisCore Desktop.

### 💻 For Developers (Running from source)

```powershell
git clone https://github.com/MatheusgVentura/AegisCore.git
cd AegisCore
pip install -r requirements.txt
python app.py
```

#### Build & Tests
```powershell
pytest -v
.\build.bat
python build_extension.py
```

---

## 📁 Repository Structure

```text
📁 AegisCore/
├── 📄 app.py                  # Desktop entry point (PyWebview VaultApi, System Tray, Auto-Type)
├── 📄 vault_core.py           # Crypto engine (Argon2id + AES-256-GCM, TOTP, Diceware, Audit, CSV, Backup)
├── 📄 companion_server.py     # Secure local loopback server (127.0.0.1:18291) for browser extension
├── 📄 updater.py              # 1-click GitHub Releases Auto-Updater with SHA-256 verification
├── 📁 ui/                     # 100% offline vanilla HTML/CSS/JS Desert Gold 3.0 HUD + local fonts
├── 📁 extension/              # Manifest V3 Browser Companion Extension (Chrome/Edge/Brave/Firefox)
├── 📁 tests/                  # Automated pytest test suite
├── 📄 AegisCore.spec          # PyInstaller packaging spec
├── 📄 installer.iss           # Inno Setup installer script (per-user, no UAC)
├── 📄 build.bat               # Windows build script
├── 📄 build_extension.py      # Companion extension zip packager
├── 📄 ROADMAP.md              # Version history & future roadmap
├── 📄 AGENTS.md               # Architecture & context guide for contributors and AI agents
└── 📁 docs/screenshots/       # v3.0.0 UI showcase screenshots
```

---

## ⚖️ License

This project is licensed under the [MIT License](./LICENSE).

Copyright (c) 2026 Matheus Ventura.
