# AGENTS.md — Guia de Contexto do Projeto AegisCore

Este arquivo fornece contexto completo para **qualquer agente de IA ou desenvolvedor** que trabalhar no repositório **AegisCore**. Leia-o antes de propor ou implementar alterações.

---

## 1. Visão Geral do Projeto

- **Nome:** AegisCore — Password Vault Engine
- **Versão Atual:** `v3.1.0`
- **Plataforma Alvo:** Windows (Desktop nativo via PyWebview + Extensão de Navegador Manifest V3)
- **Licença:** MIT (Open Source)
- **Repositório:** `MatheusgVentura/AegisCore`
- **Proposta:** Cofre de senhas local, **100% offline**, **zero telemetria**, com criptografia forte (`Argon2id` + `AES-256-GCM`) e interface tática **Desert Gold 2.0**.

### Princípios Inegociáveis
1. **100% Offline & Zero Telemetria:** Nenhum dado do cofre sai da máquina do usuário. Nunca adicione CDNs externos (ex: Google Fonts, ícones remotos sem opt-in), analytics ou rastreadores.
   - *Únicas exceções de rede:*
     - **Auto-Updater (`updater.py`):** consulta a API pública de GitHub Releases com whitelist de domínios (`github.com`, `*.githubusercontent.com`) e validação obrigatória de `SHA-256`.
     - **Favicons externos:** desativados por padrão; só carregam se o usuário habilitar explicitamente na aba *Privacidade*.
2. **Criptografia Padrão de Mercado:** `Argon2id` (64 MB RAM, 4 iterações, 4 lanes, salt 16B) + `AES-256-GCM` (nonce 12B, tag 16B). Nunca invente criptografia própria.
3. **Persistência Atômica & Resiliência:** Gravações em disco usam arquivo temporário + `os.fsync()` + substituição atômica + backup prévio (`vault.enc.bak`).
4. **Higienização de Memória e Clipboard:** Ao bloquear o cofre, limpar chaves (`_chave`, `_salt`, `_cofre`) da RAM e cancelar timers/limpar clipboard sensível.
5. **Compatibilidade Retroativa:** Toda evolução do schema do cofre deve ser tratada em `vault_core.normalizar_cofre()` sem quebrar cofres antigos.

---

## 2. Arquitetura e Mapa de Arquivos

```text
AegisCore/
├── app.py                     # Entrypoint Desktop: VaultApi (pywebview bridge), System Tray (pystray),
│                              # SingleInstance lock e atalho global Auto-Type (Ctrl+Alt+V via pynput)
├── vault_core.py              # Motor criptográfico, schema/normalização, I/O atômico, backup espelhado,
│                              # gerador de senhas/Diceware PT-BR, entropia, TOTP (RFC 6238), auditoria,
│                              # CSV import/export, settings.json, Auto-Type e matching de domínios
├── companion_server.py        # Servidor HTTP local em loopback (127.0.0.1:18291) para a extensão,
│                              # pareamento por código de 6 dígitos e autenticação via X-Aegis-Token
├── updater.py                 # Auto-Updater 1-clique via GitHub Releases, verificação SHA-256 e
│                              # execução do instalador Inno Setup via ShellExecuteW (sem UAC)
├── ui/                        # Frontend Desktop HUD (HTML/CSS/JS vanilla, 100% offline)
│   ├── index.html             # Estrutura HUD, sidebar, cards/lista, Inspector Drawer, modais e Command Palette
│   ├── style.css              # Design System Desert Gold 2.0 & Obsidiana Quente
│   ├── app.js                 # Estado da UI, comunicação com window.pywebview.api, drag-and-drop, Ctrl+K
│   ├── fonts/                 # Fontes locais empacotadas (Orbitron / Michroma em .woff2)
│   └── logo.png, logo-full.png
├── extension/                 # AegisCore Companion Extension (Manifest V3 — Chrome/Edge/Brave/Firefox)
│   ├── manifest.json          # Permissões mínimas + host_permissions apenas em 127.0.0.1:18291
│   ├── background.js          # Service Worker: sessão, status, badge e comunicação com CompanionServer
│   ├── content.js / .css      # Injeção do emblema Aegis em inputs de login e preenchimento reativo
│   ├── popup/                 # Popup HUD Desert Gold (popup.html, popup.css, popup.js)
│   └── icons/                 # Ícones gerados por generate_extension_icons.py
├── tests/                     # Suíte de testes automatizados (pytest)
│   ├── test_vault.py          # Criptografia, normalização, TOTP, entropia, CSV, lixeira, histórico, backup
│   ├── test_companion_server.py # Loopback, pareamento, tokens e endpoints da API local
│   └── test_updater.py        # Semver, whitelist de URLs, SHA-256 e fluxo de update
├── AegisCore.spec             # Configuração PyInstaller
├── build.bat                  # Build local do executável portátil Windows
├── build_extension.py         # Empacota dist/AegisCore-Companion-Extension-vX.Y.Z.zip
├── installer.iss              # Instalador Inno Setup (instala em %LOCALAPPDATA%\Programs\AegisCore sem UAC)
├── ROADMAP.md                 # Histórico detalhado e visão estratégica das versões
└── .github/workflows/         # CI/CD: release.yml, security.yml (flake8, bandit, pip-audit), codeql, gitleaks
```

### Regra Crítica do Bridge PyWebview (`app.py`)
Na classe `VaultApi`, **todos os atributos internos/sensíveis devem ser prefixados com `_`** (ex: `self._chave`, `self._salt`, `self._cofre`). O `pywebview` introspecciona atributos públicos da classe exposta ao JS; manter `_` impede vazamento de estado interno para o WebView.

---

## 3. Persistência e Modelo de Dados

### Diretório de Dados (`vault_core.get_data_dir()`)
- **Padrão Windows:** `%APPDATA%\AegisCore\` (`vault.enc`, `vault.enc.bak`, `settings.json`).
- **Modo Portátil:** Se existir `portable.dat` na pasta do executável, usa o diretório local.
- **Formato binário de `vault.enc`:** `[Salt 16 bytes][Nonce 12 bytes][Ciphertext + Tag GCM 16 bytes]` (mínimo 44 bytes).

### Schema de uma Entrada do Cofre (`normalizar_cofre`)
```json
{
  "id": "a1b2c3d4e5f6",
  "type": "login",
  "servico": "GitHub",
  "usuario": "user@example.com",
  "senha": "...",
  "url": "https://github.com",
  "notas": "Texto multilinha",
  "totp_secret": "JBSWY3DPEHPK3PXP",
  "favorito": false,
  "categoria": "Geral",
  "tags": ["dev", "trabalho"],
  "custom_fields": [
    { "label": "PIN", "value": "1234", "sensitive": true }
  ],
  "password_history": [
    { "senha": "...", "alterada_em": "22/12/2026 03:30" }
  ],
  "deleted_at": "",
  "criado_em": "22/12/2026 03:00",
  "atualizado_em": "22/12/2026 03:30"
}
```
- `password_history`: preserva automaticamente até **10 versões anteriores** ao editar a senha.
- `deleted_at`: string vazia = ativo; preenchida = item na **Lixeira (soft-delete)**. Itens na Lixeira devem ficar **isolados** da extensão do navegador, da auditoria de saúde e da exportação CSV.

---

## 4. Design System — Desert Gold 2.0

Tokens definidos em `ui/style.css`:
- **Fundos (Obsidiana Quente):** `--bg-app: #0a0906`, `--bg-sidebar: #0e0c09`, `--bg-card: #14110c`, `--bg-card-hover: #1b1710`, `--bg-input: #0f0d09`
- **Acentos (Bronze Imperial / Areia):** `--gold-primary: #c49b59`, `--gold-hover: #d4ad6c`, `--gold-sand: #d8c6a8`, `--gold-light: #f0e5d1`, `--gold-bronze: #7d5f32`
- **Texto:** `--text-primary: #f7f3eb`, `--text-secondary: #b8a892`, `--text-muted: #7c6f5d`
- **Semânticas:** `--accent-green: #22c55e`, `--accent-red: #ef4444`, `--accent-amber: #f59e0b`, `--accent-cyan: #06b6d4`
- **Tipografia (100% local):** `--font-brand` (`Orbitron` / `Michroma`), `--font-sans` (`Segoe UI Variable`), `--font-mono` (`Cascadia Code` / `JetBrains Mono` / `Consolas`).
- **Design em OpenPencil:** Existe um documento de design chamado `"Aegis Core"` no OpenPencil para prototipagem e evolução visual da interface.

---

## 5. O Que Já Foi Implementado (Histórico)

- **v1.0.0 — Base Criptográfica & HUD:** Cofre Argon2id + AES-256-GCM, persistência atômica + `.bak`, gerador CSPRNG com entropia, favoritos, drag-and-drop, limpeza de clipboard (15s).
- **v1.1.0 — Super App de Segurança:** Autenticador 2FA/TOTP (RFC 6238), Dashboard de Auditoria & Saúde do Cofre (0–100%, entropia, reuso, cobertura 2FA), Importação/Exportação CSV (Chrome, Edge, Brave, Bitwarden, KeePassXC).
- **v1.2.0 — Operação Tática:** Auto-Type global (`Ctrl+Alt+V` via `pynput`) e local, System Tray (`pystray`), Auto-Bloqueio por inatividade, Gerador de Frases-Senha Diceware em PT-BR (536 palavras), `settings.json` atômico.
- **v2.0.0 — Extensão Companion:** Mini-servidor loopback (`127.0.0.1:18291`), pareamento por código de 6 dígitos + `X-Aegis-Token`, Extensão Manifest V3 (content script com badge Aegis, popup HUD, service worker) e empacotamento automatizado.
- **v2.1.0 — Desert Gold 2.0 & UX de Elite:** Alternância Grade/Lista Compacta, Vault Inspector Drawer lateral, Command Palette (`Ctrl+K`), anel SVG animado de 30s no TOTP, medidor real de força nos cards, configurações em 4 abas, remoção total de Google Fonts e toggle de privacidade para favicons, Auto-Updater 1-clique.
- **v2.2.0 — Organização, Lixeira & Histórico:** Pastas/Categorias na sidebar, Tags pesquisáveis, Histórico automático de senhas (até 10 versões), Lixeira com restauração/esvaziamento, Campos customizados (com opção oculta), notas multilinha e ordenação rápida persistida.
- **v2.2.1 — Backup Automático Criptografado:** Espelhamento automático de `vault.enc` para pasta escolhida pelo usuário (ex: Google Drive / OneDrive) e restauração 1-clique de arquivo `vault.enc`.
- **v2.2.2 — Correção do Auto-Updater & Instalador:** Execução do instalador via `ShellExecuteW` e instalação em `%LOCALAPPDATA%\Programs\AegisCore` com `PrivilegesRequired=lowest` (sem prompt UAC).
- **v3.0.0 — Redesign Desert Gold 3.0 & Heurísticas de Nielsen:** Modo Lista Compacta como padrão, Vault Inspector Docked com transição suave, cards uniformes sem fadiga de dourado, notas protegidas contra *shoulder surfing*, zero duplicação de filtros, Sidebar recolhível (`Ctrl+B`), status bar de Extensão/Backup, modal de atalhos (`?`), toast com "Desfazer" na Lixeira e Auditoria com card de Entropia Média.
- **v3.1.0 — Notas Seguras, Troca de Senha Mestra, Backup `.aegis` & Múltiplos Cofres:** Novo tipo de item **Nota Segura** (`type: "note"`) isolado de auditoria/Auto-Type/extensão, **Troca de Senha Mestra** com novo salt Argon2id e re-criptografia atômica, **Backup Criptografado Portátil (`.aegis`)** com exportação/importação (mesclar ou substituir) e **Múltiplos Cofres** independentes com seletor na tela de desbloqueio e sidebar.

---

## 6. Próximas Mudanças Planejadas (Roadmap)

### 🎯 v3.2.0 — Extensão Companion 2.0
- Detecção e **salvamento automático de novas senhas / atualizações** direto pelo navegador.
- **Gerador de senhas inline** nos campos de cadastro da web.
- Atalho rápido `Alt+Shift+V` na extensão para preenchimento instantâneo.

### 🎯 v3.3.0 — Auditoria Profunda & Desbloqueio Rápido
- Auditoria de **senhas antigas** (baseada em `atualizado_em` / `password_history`).
- Verificação opcional (opt-in explícito) de vazamentos via **k-Anonymity (HIBP)** sem expor a senha.
- **Desbloqueio Rápido no Windows** (integração nativa, ex: Windows Hello / PIN).

### 🎯 Plano Futuro — Expansão Adicional de Tipos de Itens
- **Cartões** (crédito/débito) e **Chaves de API / SSH**.

---

## 7. Comandos de Desenvolvimento, Testes e Release

### Executar localmente
```powershell
pip install -r requirements.txt
python app.py
```

### Testes e Verificações de Segurança (CI)
```powershell
pytest -v
flake8 . --count --select=E9,F63,F7,F82 --show-source --statistics
bandit -r app.py vault_core.py -ll
```

### Build local (Windows)
```powershell
.\build.bat
python build_extension.py
```

### Checklist de Bump de Versão (para novas releases)
Ao subir de versão (ex: `2.2.2` → `2.3.0`), atualize a versão em **todos** os arquivos abaixo:
1. `updater.py` (`APP_VERSION`)
2. `companion_server.py` (`VERSION`)
3. `installer.iss` (`#define MyAppVersion`)
4. `build_extension.py` (`ZIP_NAME` e docstring)
5. `extension/manifest.json` (`"version"`)
6. `ui/index.html` (`#sidebar-app-version` e `#settings-version-tag`)
7. `ROADMAP.md` e este `AGENTS.md` (mover itens concluídos para o histórico)

---

## 8. Boas Práticas para Agentes de IA neste Repo

- **Padrão de Commits (obrigatório):** Siga **Conventional Commits** em português (`feat`, `fix`, `docs`, `refactor`, `style`, `test`, `chore`, `ci`, com escopo quando aplicável, ex: `feat(v2.3.0): ...` ou `docs: ...`). **Todo commit deve incluir corpo/descrição detalhada** (linha em branco após o título + lista objetiva do que mudou) para facilitar a leitura do histórico.
- **Não commite** `vault.enc`, `vault.enc.bak`, `settings.json`, arquivos temporários ou segredos reais (o repo roda `gitleaks` no CI).
- **Teste sempre** mudanças em `vault_core.py`, `companion_server.py` e `updater.py` adicionando casos em `tests/`.
- **Mantenha o frontend sem build step** (HTML/CSS/JS puro em `ui/` e `extension/`), respeitando a paleta **Desert Gold 2.0** e o funcionamento 100% offline.
- **Atualize `AGENTS.md`** sempre que uma versão for lançada, um novo módulo for criado ou a arquitetura/roadmap mudar.
