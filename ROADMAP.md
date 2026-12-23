# 🗺️ AegisCore — Roadmap de Evolução & Arquitetura

Este documento consolida a visão de futuro, arquitetura técnica e o cronograma de funcionalidades planejadas para o **AegisCore**, garantindo a preservação dos princípios fundamentais: **100% Offline, Zero Telemetria, Criptografia Militar e Design HUD Desert Gold**.

---

## 🧭 Visão Estratégica das Versões

```
[ v1.0.0 ] ──> [ v1.1.0 ] ──> [ v1.2.0 ] ──> [ v2.0.0 ]
  Lançamento     Super App       Auto-Type       Extensão de
  Oficial        • 2FA / TOTP    • Atalho Global Navegador
                 • Auditoria     • Tray Icon     • Native Messaging
                 • Import/Export                 • Preenchimento Web
```

---

## 📦 Versão 1.2.0 — Operação Tática, Atalhos & Bandeja (Versão Atual)

### 🎯 Objetivos
Agilizar a operação diária no Windows eliminando atrito ao fazer login em programas, navegadores e jogos, oferecendo background daemon com auto-bloqueio proativo e persistência atômica de preferências.

### 🧩 Funcionalidades Entregues
1. **Auto-Type Global & Local (Preenchimento Universal por Atalho)**
   - Atalho global de teclado (`Ctrl + Alt + V`) via `pynput` em qualquer aplicativo do Windows.
   - Botão tático de Auto-Type em cada card de credencial no Web HUD.
   - Minimização instantânea para devolução do foco à janela anterior e simulação sequencial: `Usuário` ➔ `[Tab]` ➔ `Senha` ➔ `[Enter]`.
   - Preferências configuráveis para envio de `Enter` e delay de foco (300ms a 1500ms).

2. **Ícone e Menu na Bandeja do Sistema (System Tray Icon)**
   - Ícone do escudo AegisCore no relógio do Windows gerenciado via `pystray`.
   - Minimização inteligente para segundo plano ao clicar no botão Fechar [X].
   - Menu de contexto com ações rápidas: *Abrir AegisCore, Auto-Type (Ctrl+Alt+V), Bloquear Cofre, Gerar Senha Rápida, Sair*.

3. **Auto-Bloqueio por Inatividade (Inactivity Auto-Lock)**
   - Temporizador de inatividade configurável (1, 5, 15, 30, 60 min ou desativado).
   - Detecção reativa de eventos do usuário com throttling e higienização imediata da memória RAM e área de transferência.
   - Banner tático na tela de desbloqueio informando o auto-bloqueio preventivo.

4. **Gerador de Frases-Senha (Passphrases estilo Diceware)**
   - Dicionário curado de 536 palavras em português (`DICEWARE_WORDS`).
   - Abas no modal de geração ("Senha Aleatória" vs "Frase-Senha (Diceware)").
   - Controles dinâmicos de quantidade de palavras (3 a 7), separador customizado, capitalização e número de sufixo.
   - Cálculo de entropia matemática em tempo real baseado no espaço amostral do dicionário.

5. **Central de Preferências do Sistema (Settings HUD)**
   - Modal de configurações com design Desert Gold para auto-bloqueio, limpeza de clipboard, bandeja e auto-type.
   - Engine atômica de persistência (`settings.json`).

---

## 📦 Versão 1.1.0 — Super App de Segurança & Migração (Versão Anterior)

---

## 📦 Versão 2.0.0 — Integração com Navegadores & Companion Extension (Versão Atual)

### 🎯 Objetivos
Criar a extensão oficial para Google Chrome, Brave, Edge e Firefox (Manifest V3) e mini-servidor local seguro em loopback (`127.0.0.1:18291`), permitindo preenchimento de login com 1 clique diretamente nas páginas web com zero telemetria e operação 100% offline.

### 🧩 Funcionalidades Entregues
1. **Mini-Servidor Local Seguro em Loopback (`127.0.0.1:18291`)**
   - Ouvindo estritamente em loopback (rejeição automática 403 para IPs externos).
   - Handshake de pareamento tático com código de confirmação de 6 dígitos e emissão de `X-Aegis-Token`.
   - Consulta protegida de credenciais por domínio e preenchimento sob demanda com 2FA/TOTP em tempo real.
   - Motor de matching inteligente de URLs/domínios com prevenção de falsos positivos.

2. **AegisCore Companion Extension (Manifest V3)**
   - Compatível com Google Chrome, Microsoft Edge, Brave Browser e Mozilla Firefox.
   - **Content Script:** Injeção do badge do escudo Desert Gold em campos de login com menu dropdown tático e eventos sintéticos para frameworks reativos (React, Vue, Angular).
   - **Popup HUD:** Interface Desert Gold com status de conexão, detecção do site ativo, cópia de credenciais, TOTP e gerador de senhas.
   - **Service Worker:** Gerenciador persistente de sessão, reconexão e badge de status no ícone do navegador.

3. **Desktop HUD & Central de Preferências**
   - Modal tático de pareamento com código de 6 dígitos em tempo real no AegisCore Desktop.
   - Gestão de extensões autorizadas com possibilidade de revogação de acessos e porta customizável.

4. **Empacotamento & Distribuição**
   - Script automatizado `build_extension.py` gerando `dist/AegisCore-Companion-Extension-v2.0.0.zip`.
   - Inclusão da extensão descompactada no instalador oficial do Windows (`installer.iss`).

---

## 📦 Versão 1.2.x — Operação Tática, Atalhos & Bandeja (Versão Anterior)

---

## 📦 Versão 2.1.0 — Redesign "Desert Gold 2.0" & UX de Elite (Versão Atual)

### 🎯 Objetivos
Elevar a interface e a experiência de uso diário do AegisCore ao padrão de produto comercial de alta precisão, mantendo a operação 100% offline e zero telemetria.

### 🧩 Funcionalidades Entregues
1. **Alternância Grade vs. Lista Compacta + Gaveta Lateral de Inspeção (Vault Inspector Drawer)**
   - Alternância instantânea entre visualização em Grade e Lista Compacta de alta densidade com persistência em `settings.json`.
   - Gaveta lateral deslizante para inspeção completa da credencial (usuário, senha com medidor de entropia detalhado, 2FA/TOTP, URL clicável, notas completas sem corte e ação rápida de Auto-Type).
2. **Paleta de Comandos (`Ctrl + K`)**
   - Busca estilo Spotlight/Raycast com navegação total por teclado (`↑/↓`, `Enter`, `Shift+Enter` para copiar senha, `Alt+Enter` para Auto-Type, `Esc`).
   - Acesso imediato a credenciais e comandos rápidos do sistema.
3. **Polimento Visual Desert Gold 2.0 & Micro-interações**
   - Anel circular SVG animado de contagem regressiva de 30s no 2FA/TOTP com alerta visual nos últimos 5 segundos.
   - Indicador real de força da senha (pílula + barra hairline) substituindo o badge genérico nos cards.
   - Toast de área de transferência com barra de progresso contínua sincronizada com o timer de limpeza.
4. **Central de Configurações com Abas & Modo 100% Offline Real**
   - Configurações reorganizadas em 4 abas (*Segurança*, *Auto-Type*, *Navegador*, *Privacidade*).
   - Remoção completa de requisições externas do Google Fonts e correção das fontes locais empacotadas.
   - Toggle explícito de privacidade para favicons externos (desativado por padrão, usando monogramas geométricos locais).

---

## 📦 Versão 2.2.0 — Organização Inteligente, Lixeira & Histórico (Versão Atual)

### 🎯 Objetivos
Tornar o AegisCore escalável e à prova de erros no dia a dia com organização por pastas/tags, histórico automático de senhas, lixeira recuperável e campos customizados.

### 🧩 Funcionalidades Entregues
1. **Pastas / Categorias & Tags Personalizadas**
   - Organização por pastas com navegação dedicada na sidebar e contadores dinâmicos.
   - Tags livres pesquisáveis na busca rápida e na Paleta de Comandos (`Ctrl+K`), exibidas como micro-badges nos cards e no Inspector Drawer.
2. **Histórico Automático de Senhas**
   - Ao alterar a senha de qualquer credencial, a versão anterior é preservada automaticamente com data/hora (até 10 versões) e acessível no Inspector Drawer com revelar/copiar.
3. **Lixeira (Trash) com Restauração Segura**
   - Exclusões movem o item para a Lixeira (soft-delete) com opção de restaurar, excluir permanentemente ou esvaziar a Lixeira.
   - Itens na Lixeira ficam isolados da extensão do navegador, da auditoria de saúde e da exportação CSV.
4. **Campos Customizados & Notas Multilinha**
   - Suporte a pares Chave/Valor ilimitados com opção de mascaramento (*Oculto*) para PINs, códigos de recuperação 2FA e chaves secundárias.
   - Campo de notas expandido para texto multilinha (`textarea`).
5. **Ordenação Rápida Persistida**
   - Seletor na barra superior: *Ordem manual (arrastar)*, *Nome (A → Z)*, *Nome (Z → A)*, *Mais recentes* e *Favoritos primeiro*.

---

## 📦 Versão 3.0.0 — Redesign Desert Gold 3.0 & UX de Alta Precisão (Versão Atual)

### 🎯 Objetivos
Reconstruir a experiência visual e ergonômica do AegisCore com base nas **10 Heurísticas de Nielsen**, preservando 100% da paleta oficial Desert Gold (obsidiana quente + bronze imperial) e adicionando transições suaves em toda a interface.

### 🧩 Funcionalidades Entregues
1. **Modo Lista Compacta como Padrão + Inspector Lateral Docked com Transição Suave**
   - Lista de alta densidade alinhada por colunas (Serviço, Usuário, Pasta & Status, Ações) com alternância 1-clique para Grade uniforme.
   - Em telas largas (`>= 1200px`), o Vault Inspector entra deslizando suavemente ao lado do cofre sem escurecer ou bloquear a lista; em telas menores, mantém o modo Drawer com animação fluida.
2. **Cards Uniformes & Fim da Fadiga de Dourado**
   - Em repouso, `Copiar Senha` usa bronze fosco translúcido; apenas o card sob o cursor/selecionado e o CTA `+ Nova credencial` brilham em ouro sólido.
   - Títulos sem truncamento, domínio limpo no subtítulo e alertas visuais apenas para senhas vulneráveis/moderadas.
3. **Proteção de Notas Seguras & Zero Duplicação de Filtros**
   - Notas nunca são expostas na grade (apenas micro-badge `Nota`) e ficam mascaradas por padrão no Inspector com botão `Revelar` contra *shoulder surfing*.
   - Barra superior enxuta apenas com chips de auditoria (`Todos`, `Vulneráveis`, `Reutilizadas`, `Sem 2FA`) sem repetir a navegação da sidebar.
4. **Sidebar Recolhível (`Ctrl+B`), Status do Ecossistema, Atalhos (`?`) & Toast com "Desfazer"**
   - Cor semântica real na `Saúde do Cofre` (verde/âmbar/vermelho), mini indicadores de Extensão e Backup, modal de atalhos (`?`) e botão `Desfazer` ao mover itens para a Lixeira.
5. **Auditoria & Saúde do Cofre v3.0 + Tela de Desbloqueio Lapidada**
   - Novo card de **Entropia Média** em bits com barra segmentada e tradução prática de resistência, barras de progresso nos 4 KPIs e tela de desbloqueio com halo bronze radial e especificações criptográficas.

---

## 📦 Versão 3.1.0 — Notas Seguras, Troca de Senha Mestra, Backup `.aegis` & Múltiplos Cofres (Versão Atual)

### 🎯 Objetivos
Expandir a capacidade do AegisCore para além de logins simples com Notas Seguras protegidas, gestão completa de ciclo de vida da Senha Mestra, backups portáteis criptografados e isolamento em múltiplos cofres.

### 🧩 Funcionalidades Entregues
1. **Notas Seguras (`type: "note"`)**
   - Novo tipo de item no cofre para documentos confidenciais, chaves de licença e códigos de recuperação, com filtro dedicado na sidebar, proteção contra *shoulder surfing* no Inspector e isolamento automático da Auditoria de Senhas, Auto-Type e Extensão Companion.
2. **Troca de Senha Mestra**
   - Fluxo dedicado em *Configurações → Segurança* (e via `Ctrl+K`) que valida a senha atual, gera novo salt aleatório (16B) via `Argon2id` e re-criptografa o cofre atomicamente em disco e RAM.
3. **Backup Criptografado Portátil (`.aegis`)**
   - Exportação em arquivo binário criptografado (`AEGIS1` + `Argon2id` + `AES-256-GCM`) usando a senha do cofre ou uma senha exclusiva de backup, com importação em modo **Mesclar (sem duplicar)** ou **Substituir**.
4. **Suporte a Múltiplos Cofres**
   - Criação, renomeação, exclusão e alternância rápida entre cofres isolados (ex: *Cofre Principal*, *Trabalho*, *Pessoal*), cada um com arquivo `.enc` e Senha Mestra independentes.

---

## 🧩 Próximos Releases Planejados
* **v3.2.0:** Extensão Companion 2.0 (detecção e salvamento automático de senhas no navegador, gerador inline e atalho `Alt+Shift+V`).
* **v3.3.0:** Auditoria profunda (senhas antigas + verificação opcional k-Anonymity) e Desbloqueio Rápido no Windows.
* **Plano Futuro:** Novos tipos de itens adicionais (**Cartões** de crédito/débito e **Chaves de API / SSH**).
