<div align="center">

# 🛡️ AegisCore — Vault Engine v3.0.0

**[ 🇺🇸 English ](README.md)** • **[ 🇧🇷 Português (Brasil) ](README.pt-BR.md)**

[![Release](https://img.shields.io/badge/Vers%C3%A3o-v3.0.0-c49b59.svg)](https://github.com/MatheusgVentura/AegisCore/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-gold.svg)](./LICENSE)
[![Python](https://img.shields.io/badge/Python-3.10%2B-blue.svg)](https://www.python.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D6.svg)](https://www.microsoft.com/windows)
[![Security](https://img.shields.io/badge/Security-Argon2id%20%2B%20AES--256--GCM-success.svg)](#-arquitetura-criptográfica--segurança)

<p align="center">
  <strong>Cofre de senhas local, 100% offline e de código aberto para Windows, baseado em Argon2id e AES-256-GCM com interface Desert Gold 3.0.</strong>
</p>

<p align="center">
  <img src="./docs/screenshots/dashboard.png" alt="AegisCore v3.0.0 Dashboard — Lista Compacta e Inspector Lateral Docked" width="900" style="border-radius: 8px;">
</p>

</div>

---

## 📖 Visão Geral

O **AegisCore** é um gerenciador de senhas e credenciais local, independente e de código aberto (*Open Source*), projetado sob o lema **Privacidade Absoluta e Zero Telemetria**. Seus dados jamais saem do seu computador — sem servidores externos, rastreadores ou dependência de nuvens de terceiros.

Na **v3.0.0 ("Desert Gold 3.0")**, a interface desktop foi redesenhada seguindo as **10 Heurísticas de Usabilidade de Jakob Nielsen**, trazendo **Modo Lista Compacta** como padrão, **Vault Inspector Docked** com transições suaves, proteção de notas contra *shoulder surfing*, barra lateral recolhível (`Ctrl+B`), central de atalhos (`?`) e um dashboard de **Auditoria & Saúde do Cofre** com análise de **Entropia Média**.

---

## 📸 Demonstração Visual (v3.0.0)

<div align="center">

| Tela de Desbloqueio (Desert Gold 3.0) | Gerador de Senhas & Diceware PT-BR |
| :---: | :---: |
| <img src="./docs/screenshots/unlock.png" width="440" style="border-radius: 6px;"/> | <img src="./docs/screenshots/generator.png" width="440" style="border-radius: 6px;"/> |
| *Cofre selado por derivação de chave Argon2id (64 MB) + AES-256-GCM* | *Geração CSPRNG e frases-senha Diceware com entropia em tempo real* |

| Dashboard de Auditoria & Saúde do Cofre (v3.0.0) |
| :---: |
| <img src="./docs/screenshots/audit_health.png" width="900" style="border-radius: 8px;"/> |
| *Monitoramento de entropia média, barra segmentada, detecção de reuso e cobertura 2FA* |

</div>

---

## 🔒 Arquitetura Criptográfica & Segurança

A segurança do AegisCore segue rigorosamente o **Princípio de Kerckhoffs**: a proteção reside na força matemática das primitivas criptográficas padronizadas e na sua senha mestra.

- **Derivação de Chaves (KDF):** `Argon2id` com **64 MB** de memória RAM, 4 iterações, 4 pistas paralelas (`lanes`) e Salt aleatório de 16 bytes (`os.urandom(16)`).
- **Cifra Autenticada (AEAD):** `AES-256-GCM` com tag de integridade de 128 bits e Nonce aleatório de 96 bits a cada gravação.
- **Persistência Atômica com `os.fsync()`:** Gravações em arquivo temporário com flush em disco antes da substituição atômica + backup prévio (`vault.enc.bak`).
- **Backup Automático Criptografado:** Espelhamento automático do `vault.enc` cifrado para uma pasta local escolhida por você (ex: Google Drive / OneDrive) com restauração em 1 clique.
- **Higienização de Memória, Clipboard & Anti *Shoulder Surfing*:** Chaves limpas da RAM ao bloquear, limpeza automática da área de transferência (15s configuráveis) e notas mascaradas por padrão no Inspector.

---

## ✨ Funcionalidades Principais

- **Interface Desert Gold 3.0 & Transições Suaves:** **Lista Compacta** de alta densidade como padrão com alternância 1-clique para **Grade uniforme**, **Vault Inspector Docked** com abertura fluida em telas largas (`>= 1200px`), sidebar recolhível (`Ctrl+B`) e botão rápido **Logos** na barra superior (mantendo o modo 100% offline por padrão).
- **AegisCore Companion Extension (Chrome, Brave, Edge & Firefox):** Extensão Manifest V3 para preenchimento de login e códigos 2FA/TOTP em 1 clique via servidor local em loopback (`127.0.0.1:18291`) com pareamento de 6 dígitos.
- **Organização, Lixeira & Histórico de Senhas:** Pastas/Categorias, `#tags` pesquisáveis, campos customizados (com opção oculta para PINs/chaves), **Histórico automático de senhas** (até 10 versões) e **Lixeira** com toast de **Desfazer (6s)**.
- **Paleta de Comandos (`Ctrl + K`) & Atalhos (`?`):** Busca instantânea pelo teclado (`Enter`, `Shift+Enter` copiar senha, `Alt+Enter` Auto-Type).
- **Auto-Type Global (`Ctrl + Alt + V`) & Bandeja do Sistema:** Digite credenciais em qualquer janela do Windows, minimize para a bandeja e bloqueie automaticamente por inatividade.
- **Autenticador 2FA / TOTP Integrado (RFC 6238):** Códigos de 6 dígitos com anel circular animado de 30s e cópia em 1 clique.
- **Auditoria & Saúde do Cofre:** Pontuação de resiliência (`0–100%`), entropia média em bits com estimativa prática de resistência, detecção de senhas vulneráveis/reutilizadas e cobertura 2FA.
- **Importação/Exportação CSV & Auto-Updater 1-Clique:** Migre de Chrome, Edge, Brave, Bitwarden e KeePassXC; atualize via GitHub Releases com validação `SHA-256` e instalação em `%LOCALAPPDATA%\Programs\AegisCore` sem prompt UAC.

---

## 🚀 Como Usar e Instalar

### 🌟 Para Usuários Finais (Windows — Sem precisar de Python)
1. Acesse a aba [**Releases**](https://github.com/MatheusgVentura/AegisCore/releases) do repositório.
2. Baixe o instalador oficial **`AegisCore-v3.0.0-Setup.exe`** (instalação sem UAC) ou o pacote portátil **`AegisCore-Portable-Windows.zip`**.
3. Execute o instalador ou extraia o `.zip` e inicie o **`AegisCore.exe`**.

### 🧩 Como Instalar a Extensão de Navegador (Companion Extension)
1. No **Google Chrome**, **Brave** ou **Edge**, acesse `chrome://extensions` (ou `edge://extensions` / `brave://extensions`).
2. Ative o **"Modo do desenvolvedor"** no canto superior direito.
3. Clique em **"Carregar sem compactação"** e selecione a pasta `extension/` (ou extraia `AegisCore-Companion-Extension-v3.0.0.zip` da Release).
4. Clique no ícone do AegisCore na barra do navegador, clique em **"Conectar ao AegisCore"** e confirme o código de 6 dígitos no AegisCore Desktop.

### 💻 Para Desenvolvedores (Rodando do código-fonte)

```powershell
git clone https://github.com/MatheusgVentura/AegisCore.git
cd AegisCore
pip install -r requirements.txt
python app.py
```

#### Testes e Build Local
```powershell
pytest -v
.\build.bat
python build_extension.py
```

---

## 📁 Estrutura do Repositório

```text
📁 AegisCore/
├── 📄 app.py                  # Ponto de entrada Desktop (PyWebview VaultApi, System Tray, Auto-Type)
├── 📄 vault_core.py           # Motor criptográfico (Argon2id + AES-256-GCM, TOTP, Diceware, Auditoria, CSV, Backup)
├── 📄 companion_server.py     # Servidor local seguro em loopback (127.0.0.1:18291) para a extensão
├── 📄 updater.py              # Auto-Updater 1-clique via GitHub Releases com verificação SHA-256
├── 📁 ui/                     # Frontend Desert Gold 3.0 100% offline (HTML/CSS/JS puro + fontes locais)
├── 📁 extension/              # Extensão Companion Manifest V3 (Chrome/Edge/Brave/Firefox)
├── 📁 tests/                  # Suíte de testes automatizados (pytest)
├── 📄 AegisCore.spec          # Configuração PyInstaller
├── 📄 installer.iss           # Script Inno Setup (instalação por usuário, sem UAC)
├── 📄 build.bat               # Script de build local Windows
├── 📄 build_extension.py      # Empacotador ZIP da extensão
├── 📄 ROADMAP.md              # Histórico e próximos passos
├── 📄 AGENTS.md               # Guia de arquitetura e contexto para contribuidores e agentes de IA
└── 📁 docs/screenshots/       # Capturas de tela da v3.0.0
```

---

## ⚖️ Licença

Este projeto é software livre e de código aberto sob a licença [MIT](./LICENSE).

Copyright (c) 2026 Matheus Ventura.
