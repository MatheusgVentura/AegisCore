"""
AegisCore — Password Vault Engine
Motor Criptográfico: Argon2id (KDF 64MB) + AES-256-GCM (AEAD)
Persistência Atômica com Backup e Higienização de Memória
"""

import os
import sys
import time
import uuid
import threading
import webbrowser
from typing import Any
from datetime import datetime
import pyperclip
import webview
from cryptography.exceptions import InvalidTag
import pystray
from PIL import Image

import vault_core
import updater
from companion_server import CompanionServer


class VaultApi:
    """API exposta para a interface Web HUD via pywebview."""

    def __init__(self):
        # Variáveis internas privadas prefixadas com '_' para não serem inspecionadas pelo JS bridge
        self._cofre: list[dict] = []
        self._chave: bytes = b""
        self._salt: bytes = b""
        self._clipboard_timer: threading.Timer | None = None
        self._last_copied_sensitive: str = ""
        self._last_selected_entry_id: str | None = None
        self._window = None
        self._companion_server: Any | None = None
        self._pending_pair_code: str | None = None
        self._pending_pair_client: str | None = None
        self._pending_pair_time: float = 0
        self._exit_callback: Any | None = None
        self._latest_update_info: dict | None = None

    def set_window(self, window):
        """Define a referência para a janela ativa do pywebview para diálogos do sistema."""
        self._window = window

    def set_exit_callback(self, callback):
        """Define callback de encerramento gracioso (ex: usado pelo Auto-Updater)."""
        self._exit_callback = callback

    def _get_active_vault(self) -> dict:
        """Retorna os metadados e o caminho em disco do cofre atualmente ativo."""
        return vault_core.obter_cofre_ativo()

    def _get_active_vault_path(self) -> str:
        """Retorna o caminho absoluto do arquivo .enc do cofre ativo."""
        return self._get_active_vault()["path"]

    def check_vault_status(self) -> dict:
        """Verifica se o cofre ativo já foi criado no disco e lista cofres disponíveis."""
        active = self._get_active_vault()
        vaults = vault_core.listar_cofres()
        return {
            "exists": active["exists"],
            "unlocked": len(self._chave) > 0,
            "active_vault": active,
            "vaults": vaults,
        }

    def unlock_vault(self, senha_mestra: str) -> dict:
        """Descriptografa o cofre ativo usando a senha mestra."""
        if not senha_mestra:
            return {"success": False, "error": "Senha mestra não pode ser vazia."}

        active = self._get_active_vault()
        try:
            cofre, chave, salt = vault_core.carregar_cofre(senha_mestra, vault_path=active["path"])
            self._cofre = cofre
            self._chave = chave
            self._salt = salt
            return {
                "success": True,
                "entries": self._cofre,
                "active_vault": active,
                "vaults": vault_core.listar_cofres(),
            }
        except InvalidTag:
            return {
                "success": False,
                "error": "Senha incorreta ou integridade do cofre violada.",
            }
        except FileNotFoundError:
            return {"success": False, "error": "Arquivo de cofre não encontrado."}
        except Exception as e:
            return {"success": False, "error": f"Erro ao descriptografar: {str(e)}"}

    def create_vault(self, senha_mestra: str) -> dict:
        """Inicializa o cofre ativo com senha mestra confirmada."""
        if not senha_mestra:
            return {"success": False, "error": "A senha mestra não pode ser vazia."}

        active = self._get_active_vault()
        try:
            cofre, chave, salt = vault_core.inicializar_novo_cofre(senha_mestra, vault_path=active["path"])
            self._cofre = cofre
            self._chave = chave
            self._salt = salt
            return {
                "success": True,
                "entries": self._cofre,
                "active_vault": self._get_active_vault(),
                "vaults": vault_core.listar_cofres(),
            }
        except Exception as e:
            return {"success": False, "error": f"Erro ao criar cofre: {str(e)}"}

    def lock_vault(self) -> dict:
        """Higieniza dados sensíveis da memória RAM e bloqueia a sessão."""
        self._cofre = []
        self._chave = b""
        self._salt = b""
        if self._clipboard_timer:
            self._clipboard_timer.cancel()
            self._clipboard_timer = None
        if self._last_copied_sensitive:
            try:
                if pyperclip.paste() == self._last_copied_sensitive:
                    pyperclip.copy("")
            except Exception:
                pass
            self._last_copied_sensitive = ""
        self._last_selected_entry_id = None
        return {"success": True}

    def set_active_entry(self, entry_id: str) -> dict:
        """Define a credencial ativa para atalhos rápidos como Auto-Type."""
        self._last_selected_entry_id = entry_id
        return {"success": True}

    def perform_autotype(self, entry_id: str | None = None) -> dict:
        """
        Executa a sequência de auto-digitação (usuário -> TAB -> senha -> ENTER)
        após minimizar a janela para retornar o foco à aplicação ativa.
        """
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        target_id = entry_id or self._last_selected_entry_id
        if not target_id:
            return {"success": False, "error": "Nenhuma credencial selecionada para Auto-Type."}

        entry = next((item for item in self._cofre if item.get("id") == target_id), None)
        if not entry:
            return {"success": False, "error": "Credencial não encontrada no cofre."}

        if entry.get("type", "login") != "login":
            return {"success": False, "error": "Auto-Type está disponível apenas para credenciais de login."}

        self._last_selected_entry_id = target_id

        settings = vault_core.carregar_configuracoes()
        press_enter = settings.get("autotype_press_enter", True)
        delay_ms = settings.get("autotype_delay_ms", 500)

        # Minimiza a janela para que o foco volte ao navegador/aplicativo anterior
        if self._window:
            try:
                self._window.minimize()
            except Exception:
                pass

        # Dispara thread com a sequência de digitação
        usuario = str(entry.get("usuario") or "")
        senha = str(entry.get("senha") or "")

        def worker():
            vault_core.executar_autotype(
                usuario=usuario,
                senha=senha,
                press_enter=press_enter,
                delay_ms=delay_ms,
            )

        threading.Thread(target=worker, daemon=True).start()
        return {
            "success": True,
            "servico": entry.get("servico", ""),
            "delay_ms": delay_ms,
        }

    def save_entry(self, entry_data: dict) -> dict:
        """Adiciona ou atualiza uma credencial de forma atômica."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        if not isinstance(entry_data, dict):
            return {"success": False, "error": "Dados inválidos."}

        entry_id = entry_data.get("id")
        raw_type = str(entry_data.get("type") or "login").strip().lower()
        item_type = raw_type if raw_type in ("login", "note") else "login"
        servico = str(entry_data.get("servico") or "").strip()
        usuario = "" if item_type == "note" else str(entry_data.get("usuario") or "").strip()
        senha = "" if item_type == "note" else str(entry_data.get("senha") or "")
        url = "" if item_type == "note" else str(entry_data.get("url") or "").strip()
        notas = str(entry_data.get("notas") or "").strip()
        totp_secret = "" if item_type == "note" else str(entry_data.get("totp_secret") or "").strip()
        categoria = str(entry_data.get("categoria") or "Geral").strip() or "Geral"

        raw_tags = entry_data.get("tags")
        if isinstance(raw_tags, list):
            tags = [str(t).strip() for t in raw_tags if str(t).strip()]
        elif isinstance(raw_tags, str):
            tags = [t.strip() for t in raw_tags.split(",") if t.strip()]
        else:
            tags = []
        # Deduplica preservando ordem
        tags = list(dict.fromkeys(tags))

        raw_fields = entry_data.get("custom_fields")
        custom_fields = []
        if isinstance(raw_fields, list):
            for cf in raw_fields:
                if not isinstance(cf, dict):
                    continue
                lbl = str(cf.get("label") or "").strip()
                val = str(cf.get("value") or "")
                if lbl or val:
                    custom_fields.append({
                        "label": lbl or "Campo",
                        "value": val,
                        "sensitive": bool(cf.get("sensitive", False)),
                    })

        if item_type == "note":
            if not servico or not notas:
                return {"success": False, "error": "Título e conteúdo da Nota Segura são obrigatórios."}
        else:
            if not servico or not senha:
                return {"success": False, "error": "Serviço e Senha são obrigatórios."}

        agora = datetime.now().strftime("%d/%m/%Y %H:%M")

        if entry_id:
            # Atualização de registro existente
            encontrado = False
            for item in self._cofre:
                if item["id"] == entry_id:
                    item["type"] = item_type
                    if item_type == "login":
                        senha_anterior = str(item.get("senha") or "")
                        if senha_anterior and senha_anterior != senha:
                            hist = list(item.get("password_history") or [])
                            hist.insert(0, {"senha": senha_anterior, "alterada_em": agora})
                            item["password_history"] = hist[:10]
                    item["servico"] = servico
                    item["usuario"] = usuario
                    item["senha"] = senha
                    item["url"] = url
                    item["notas"] = notas
                    item["totp_secret"] = totp_secret
                    item["categoria"] = categoria
                    item["tags"] = tags
                    item["custom_fields"] = custom_fields
                    if "favorito" in entry_data:
                        item["favorito"] = bool(entry_data["favorito"])
                    item["atualizado_em"] = agora
                    encontrado = True
                    break
            if not encontrado:
                return {"success": False, "error": "Registro não encontrado."}
        else:
            # Novo registro
            novo = {
                "id": uuid.uuid4().hex[:12],
                "type": item_type,
                "servico": servico,
                "usuario": usuario,
                "senha": senha,
                "url": url,
                "notas": notas,
                "totp_secret": totp_secret,
                "favorito": bool(entry_data.get("favorito", False)),
                "categoria": categoria,
                "tags": tags,
                "custom_fields": custom_fields,
                "password_history": [],
                "deleted_at": "",
                "criado_em": agora,
                "atualizado_em": agora,
            }
            self._cofre.append(novo)

        # Salva atomicamente no disco
        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao persistir cofre: {str(e)}"}

    def open_url(self, url: str) -> dict:
        """Abre uma URL no navegador padrão do sistema operacional com segurança."""
        if not url:
            return {"success": False, "error": "URL não informada."}
        url = url.strip()
        if not url.startswith(("http://", "https://")):
            url = f"https://{url}"
        try:
            webbrowser.open(url)
            return {"success": True}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def toggle_favorite(self, entry_id: str) -> dict:
        """Alterna o status de favorito de uma credencial e salva atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        encontrado = False
        for item in self._cofre:
            if item["id"] == entry_id:
                item["favorito"] = not item.get("favorito", False)
                encontrado = True
                break

        if not encontrado:
            return {"success": False, "error": "Credencial não encontrada."}

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao persistir favorito: {str(e)}"}

    def reorder_entries(self, ordered_ids: list[str]) -> dict:
        """Reordena o cofre conforme a ordem manual do drag-and-drop e salva atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        if not isinstance(ordered_ids, (list, tuple)):
            return {"success": False, "error": "Lista de IDs inválida."}

        id_map = {item["id"]: item for item in self._cofre}
        nova_ordem = []
        for eid in ordered_ids:
            if eid in id_map:
                nova_ordem.append(id_map[eid])

        # Adiciona por segurança qualquer item que não estava na lista recebida
        for item in self._cofre:
            if item["id"] not in ordered_ids:
                nova_ordem.append(item)

        self._cofre = nova_ordem

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao persistir nova ordem: {str(e)}"}

    def trash_entry(self, entry_id: str) -> dict:
        """Move uma credencial para a Lixeira (soft-delete) e persiste atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        agora = datetime.now().strftime("%d/%m/%Y %H:%M")
        encontrado = False
        for item in self._cofre:
            if item["id"] == entry_id:
                item["deleted_at"] = agora
                encontrado = True
                break

        if not encontrado:
            return {"success": False, "error": "Credencial não encontrada."}

        if self._last_selected_entry_id == entry_id:
            self._last_selected_entry_id = None

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao mover para a lixeira: {str(e)}"}

    def restore_entry(self, entry_id: str) -> dict:
        """Restaura uma credencial da Lixeira e persiste atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        encontrado = False
        for item in self._cofre:
            if item["id"] == entry_id:
                item["deleted_at"] = ""
                encontrado = True
                break

        if not encontrado:
            return {"success": False, "error": "Credencial não encontrada na lixeira."}

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao restaurar credencial: {str(e)}"}

    def empty_trash(self) -> dict:
        """Remove permanentemente todas as credenciais na Lixeira."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        antes = len(self._cofre)
        self._cofre = [item for item in self._cofre if not item.get("deleted_at")]
        removidos = antes - len(self._cofre)

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "removed": removidos, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao esvaziar lixeira: {str(e)}"}

    def delete_entry(self, entry_id: str) -> dict:
        """Remove permanentemente uma credencial por ID e persiste atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        self._cofre = [item for item in self._cofre if item["id"] != entry_id]
        if self._last_selected_entry_id == entry_id:
            self._last_selected_entry_id = None

        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao persistir cofre: {str(e)}"}

    def generate_password(
        self,
        length: int = 24,
        upper: bool = True,
        lower: bool = True,
        digits: bool = True,
        symbols: bool = True,
    ) -> dict:
        """Gera uma senha forte e calcula sua entropia em tempo real."""
        pwd = vault_core.gerar_senha_forte(
            tamanho=length,
            usar_maiusculas=upper,
            usar_minusculas=lower,
            usar_numeros=digits,
            usar_simbolos=symbols,
        )
        entropy = vault_core.calcular_entropia(pwd)
        return {"password": pwd, "entropy": entropy}

    def generate_passphrase(
        self,
        words_count: int = 4,
        separator: str = "-",
        capitalize: str = "title",
        include_number: bool = True,
    ) -> dict:
        """Gera uma frase-senha memorável (Diceware) e calcula sua entropia."""
        passphrase = vault_core.gerar_passphrase(
            palavras_count=words_count,
            separador=separator,
            capitalizacao=capitalize,
            incluir_numero=include_number,
        )
        entropy = vault_core.calcular_entropia_passphrase(words_count, include_number)
        return {"passphrase": passphrase, "entropy": entropy}

    def calculate_entropy(self, pwd: str) -> dict:
        """Calcula a entropia da string informada."""
        return vault_core.calcular_entropia(pwd)

    def copy_to_clipboard(self, text: str, is_sensitive: bool = True) -> dict:
        """Copia para o clipboard e inicia timer de higienização configurável se for sensível."""
        try:
            pyperclip.copy(text)
        except Exception as e:
            return {"success": False, "error": str(e)}

        if is_sensitive:
            self._last_copied_sensitive = text
            if self._clipboard_timer:
                self._clipboard_timer.cancel()

            cfg = vault_core.carregar_configuracoes()
            timeout_sec = float(cfg.get("clipboard_clear_seconds", 15))

            def limpar():
                try:
                    if pyperclip.paste() == self._last_copied_sensitive:
                        pyperclip.copy("")
                except Exception:
                    pass
                self._last_copied_sensitive = ""

            self._clipboard_timer = threading.Timer(timeout_sec, limpar)
            self._clipboard_timer.daemon = True
            self._clipboard_timer.start()

            return {"success": True, "timeout": int(timeout_sec)}

        return {"success": True, "timeout": 0}

    def get_settings(self) -> dict:
        """Retorna as preferências configuradas no aplicativo."""
        return vault_core.carregar_configuracoes()

    def update_settings(self, settings: dict) -> dict:
        """Atualiza e persiste as preferências do usuário no disco."""
        try:
            old_settings = vault_core.carregar_configuracoes()
            saved = vault_core.salvar_configuracoes(settings)

            # Ajusta ciclo de vida do Companion Server se a configuração mudou
            if self._companion_server:
                novo_habilitado = saved.get("browser_integration_enabled", True)
                nova_porta = saved.get("companion_port", 18291)
                antigo_habilitado = old_settings.get("browser_integration_enabled", True)
                antiga_porta = old_settings.get("companion_port", 18291)

                if not novo_habilitado and self._companion_server.is_running:
                    self._companion_server.stop()
                elif novo_habilitado:
                    if not self._companion_server.is_running:
                        self._companion_server.port = nova_porta
                        self._companion_server.start()
                    elif nova_porta != antiga_porta:
                        self._companion_server.stop()
                        self._companion_server.port = nova_porta
                        self._companion_server.start()

            return {"success": True, "settings": saved}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def is_vault_unlocked(self) -> bool:
        """Indica se o cofre está desbloqueado em memória."""
        return len(self._chave) > 0

    def get_entries(self) -> list[dict]:
        """Retorna lista de entradas ativas em memória (ignora itens na Lixeira)."""
        return [item for item in self._cofre if not item.get("deleted_at")]

    def get_entry_by_id(self, entry_id: str) -> dict | None:
        """Busca credencial ativa pelo ID (ignora itens na Lixeira)."""
        return next(
            (item for item in self._cofre if item.get("id") == entry_id and not item.get("deleted_at")),
            None,
        )

    def set_companion_server(self, server: Any):
        """Define o servidor companion para controle de ciclo de vida e pareamento."""
        self._companion_server = server
        if server:
            server.vault_provider = self
            server.on_pair_request = self.on_companion_pair_request
            # Carrega clientes pareados salvos nas configurações
            settings = vault_core.carregar_configuracoes()
            server.load_paired_tokens(settings.get("paired_clients", []))

    def on_companion_pair_request(self, code: str, client_name: str):
        """Callback acionado quando uma extensão solicita pareamento."""
        self._pending_pair_code = code
        self._pending_pair_client = client_name
        self._pending_pair_time = time.time()
        if self._window:
            try:
                self._window.evaluate_js(
                    f"window.onCompanionPairRequest && window.onCompanionPairRequest('{code}', '{client_name}')"
                )
            except Exception:
                pass

    def get_companion_status(self) -> dict:
        """Retorna status atual do servidor para a extensão e pareamento."""
        settings = vault_core.carregar_configuracoes()
        running = self._companion_server.is_running if self._companion_server else False
        port = self._companion_server.get_bound_port() if self._companion_server else settings.get("companion_port", 18291)
        paired_clients = self._companion_server.list_paired_clients() if self._companion_server else []

        pending = None
        if self._pending_pair_code:
            if time.time() - self._pending_pair_time <= 120:
                pending = {
                    "code": self._pending_pair_code,
                    "client_name": self._pending_pair_client or "Navegador Web",
                }
            else:
                self._pending_pair_code = None
                self._pending_pair_client = None

        return {
            "enabled": settings.get("browser_integration_enabled", True),
            "running": running,
            "port": port,
            "paired_clients": paired_clients,
            "pending_pair": pending,
        }

    def confirm_pending_pair(self, code: str) -> dict:
        """Aprova o pareamento solicitado pelo navegador a partir do HUD Desktop."""
        if not self._companion_server:
            return {"success": False, "error": "Servidor de extensão inativo."}

        token = self._companion_server.approve_pairing(code)
        if not token:
            token = self._companion_server.confirm_pairing(code)
        if not token:
            return {"success": False, "error": "Código de pareamento inválido ou expirado."}

        # Atualiza configurações salvas no disco
        settings = vault_core.carregar_configuracoes()
        paired = settings.get("paired_clients", [])
        paired = [p for p in paired if p.get("token") != token]
        paired.append({
            "token": token,
            "client_name": self._pending_pair_client or "Navegador Web",
            "created_at": time.time(),
        })
        vault_core.salvar_configuracoes({"paired_clients": paired})

        self._pending_pair_code = None
        self._pending_pair_client = None
        return {"success": True}

    def reject_pending_pair(self) -> dict:
        """Rejeita ou cancela o pedido pendente de pareamento."""
        if self._companion_server and self._pending_pair_code:
            with self._companion_server._lock:
                if self._pending_pair_code in self._companion_server.pending_pairs:
                    del self._companion_server.pending_pairs[self._pending_pair_code]

        self._pending_pair_code = None
        self._pending_pair_client = None
        return {"success": True}

    def revoke_paired_client(self, token: str) -> dict:
        """Revoga um token autorizado e atualiza as configurações."""
        if self._companion_server:
            self._companion_server.revoke_token(token)

        settings = vault_core.carregar_configuracoes()
        paired = settings.get("paired_clients", [])
        novo_paired = [p for p in paired if p.get("token") != token]
        vault_core.salvar_configuracoes({"paired_clients": novo_paired})

        return {"success": True}

    def get_totp_token(self, secret: str) -> dict:
        """Gera código TOTP para um segredo individual."""
        return vault_core.gerar_totp(secret)

    def get_vault_totp_tokens(self) -> dict:
        """Retorna os códigos TOTP ativos de todos os registros ativos que possuem chave 2FA configurada."""
        tokens = {}
        for item in self._cofre:
            if item.get("deleted_at"):
                continue
            sec = str(item.get("totp_secret") or "").strip()
            if sec:
                tokens[item["id"]] = vault_core.gerar_totp(sec)
        return tokens

    def get_vault_health(self) -> dict:
        """Executa a auditoria de saúde e cálculo de pontuação do cofre."""
        try:
            return vault_core.analisar_saude_cofre(self._cofre)
        except Exception as e:
            return {
                "score": 100,
                "total": len(self._cofre) if self._cofre else 0,
                "fracas_count": 0,
                "fracas_ids": [],
                "reutilizadas_count": 0,
                "reutilizadas_ids": [],
                "com_totp_count": 0,
                "com_totp_ids": [],
                "sem_totp_count": 0,
                "sem_totp_ids": [],
                "fortes_count": 0,
                "fortes_ids": [],
                "status_seguranca": "Status: Indisponível",
                "nivel_blindagem": "Status: Indisponível",
                "cor_status": "#f43f5e",
                "cor_blindagem": "#f43f5e",
                "resumo": "Não foi possível concluir a auditoria no momento.",
                "error": str(e),
            }

    def import_csv_data(self, csv_text: str) -> dict:
        """Importa credenciais a partir de uma string CSV e persiste atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}

        novos_itens, count = vault_core.importar_csv(csv_text)
        if count == 0:
            return {"success": False, "error": "Nenhuma credencial válida encontrada no arquivo CSV."}

        self._cofre.extend(novos_itens)
        try:
            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {"success": True, "count": count, "entries": self._cofre}
        except Exception as e:
            return {"success": False, "error": f"Falha ao persistir dados importados: {str(e)}"}

    def export_csv_data(self) -> dict:
        """Exporta o cofre atual em formato CSV RFC 4180."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        try:
            csv_content = vault_core.exportar_csv(self._cofre)
            return {"success": True, "csv_content": csv_content, "count": len(self._cofre)}
        except Exception as e:
            return {"success": False, "error": f"Erro ao exportar CSV: {str(e)}"}

    def select_and_import_csv(self) -> dict:
        """Abre o diálogo nativo do Windows para selecionar e importar arquivo CSV."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}

        file_types = ("Arquivos CSV (*.csv)", "Todos os arquivos (*.*)")
        try:
            result = self._window.create_file_dialog(
                webview.OPEN_DIALOG,
                allow_multiple=False,
                file_types=file_types,
            )
            if not result:
                return {"cancelled": True}
            file_path = result[0] if isinstance(result, (list, tuple)) else result
            with open(file_path, "r", encoding="utf-8-sig", errors="replace") as f:
                content = f.read()
            return self.import_csv_data(content)
        except Exception as e:
            return {"success": False, "error": f"Falha ao abrir arquivo: {str(e)}"}

    def export_csv_to_file(self) -> dict:
        """Abre o diálogo nativo do Windows para salvar o arquivo de backup CSV."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}

        default_name = f"AegisCore-Backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.csv"
        file_types = ("Arquivos CSV (*.csv)", "Todos os arquivos (*.*)")
        try:
            save_path = self._window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=default_name,
                file_types=file_types,
            )
            if not save_path:
                return {"cancelled": True}
            if isinstance(save_path, (list, tuple)):
                save_path = save_path[0]
            csv_str = vault_core.exportar_csv(self._cofre)
            with open(save_path, "w", encoding="utf-8", newline="") as f:
                f.write(csv_str)
            return {"success": True, "path": save_path, "count": len(self._cofre)}
        except Exception as e:
            return {"success": False, "error": f"Erro ao salvar arquivo: {str(e)}"}

    def select_auto_backup_dir(self) -> dict:
        """Abre seletor nativo de pastas (ex: Google Drive / OneDrive) para backup automático criptografado."""
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}

        try:
            result = self._window.create_file_dialog(webview.FOLDER_DIALOG)
            if not result:
                return {"cancelled": True}
            folder_path = result[0] if isinstance(result, (list, tuple)) else result
            folder_path = str(folder_path or "").strip()
            if not folder_path or not os.path.isdir(folder_path):
                return {"success": False, "error": "Pasta selecionada inválida."}

            vault_core.salvar_configuracoes({"auto_backup_dir": folder_path})
            mirror_res = vault_core.espelhar_backup_criptografado(self._get_active_vault_path(), folder_path)
            settings = vault_core.carregar_configuracoes()
            return {
                "success": True,
                "auto_backup_dir": folder_path,
                "last_auto_backup": settings.get("last_auto_backup", ""),
                "backup_path": mirror_res.get("path", ""),
                "backed_up": bool(mirror_res.get("success")),
            }
        except Exception as e:
            return {"success": False, "error": f"Erro ao selecionar pasta: {str(e)}"}

    def clear_auto_backup_dir(self) -> dict:
        """Desativa o backup automático criptografado."""
        try:
            vault_core.salvar_configuracoes({"auto_backup_dir": ""})
            return {"success": True}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def run_auto_backup_now(self) -> dict:
        """Executa imediatamente o espelhamento criptografado do vault.enc para a pasta configurada."""
        cfg = vault_core.carregar_configuracoes()
        folder = str(cfg.get("auto_backup_dir") or "").strip()
        if not folder:
            return {"success": False, "error": "Nenhuma pasta de backup automático configurada."}
        return vault_core.espelhar_backup_criptografado(self._get_active_vault_path(), folder)

    def restore_vault_from_file(self) -> dict:
        """
        Permite restaurar um arquivo vault.enc / AegisCore-vault.enc existente (ex: após formatar o PC).
        Valida integridade mínima do cabeçalho criptográfico (>= 44 bytes) antes de substituir.
        """
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}

        file_types = ("Cofre Criptografado (*.enc)", "Todos os arquivos (*.*)")
        try:
            result = self._window.create_file_dialog(
                webview.OPEN_DIALOG,
                allow_multiple=False,
                file_types=file_types,
            )
            if not result:
                return {"cancelled": True}
            src_path = result[0] if isinstance(result, (list, tuple)) else result
            if not src_path or not os.path.exists(src_path):
                return {"success": False, "error": "Arquivo não encontrado."}

            with open(src_path, "rb") as f:
                data = f.read()

            if len(data) < 44:
                return {"success": False, "error": "Arquivo inválido ou corrompido (não é um cofre AegisCore válido)."}

            target_vault = self._get_active_vault_path()
            os.makedirs(os.path.dirname(os.path.abspath(target_vault)), exist_ok=True)
            if os.path.exists(target_vault):
                try:
                    import shutil
                    shutil.copy2(target_vault, f"{target_vault}.pre-restore.bak")
                except Exception:
                    pass

            temp_path = f"{target_vault}.restore.tmp"
            with open(temp_path, "wb") as dst:
                dst.write(data)
                dst.flush()
                os.fsync(dst.fileno())
            os.replace(temp_path, target_vault)

            # Bloqueia sessão atual para exigir a senha mestra do cofre restaurado
            self.lock_vault()
            return {"success": True}
        except Exception as e:
            return {"success": False, "error": f"Erro ao restaurar cofre: {str(e)}"}

    def change_master_password(self, current_password: str, new_password: str) -> dict:
        """Re-deriva a chave Argon2id com novo salt e re-criptografa o cofre ativo atomicamente."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        if not current_password or not new_password:
            return {"success": False, "error": "Informe a senha mestra atual e a nova senha."}

        active_path = self._get_active_vault_path()
        try:
            _, nova_chave, novo_salt = vault_core.alterar_senha_mestra(
                current_password,
                new_password,
                vault_path=active_path,
            )
            self._chave = nova_chave
            self._salt = novo_salt
            return {"success": True}
        except InvalidTag:
            return {"success": False, "error": "Senha mestra atual incorreta."}
        except Exception as e:
            return {"success": False, "error": f"Erro ao alterar senha mestra: {str(e)}"}

    def export_aegis_backup(self, backup_password: str = "", use_vault_key: bool = True) -> dict:
        """Exporta o cofre atual em formato binário criptografado portátil (.aegis)."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}

        if not use_vault_key and not str(backup_password or ""):
            return {"success": False, "error": "Informe uma senha para proteger o backup .aegis."}

        active = self._get_active_vault()
        safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "-" for c in active["name"]).strip("-") or "Cofre"
        default_name = f"AegisCore-{safe_name}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.aegis"
        file_types = ("Backup Criptografado AegisCore (*.aegis)", "Todos os arquivos (*.*)")

        try:
            save_path = self._window.create_file_dialog(
                webview.SAVE_DIALOG,
                save_filename=default_name,
                file_types=file_types,
            )
            if not save_path:
                return {"cancelled": True}
            if isinstance(save_path, (list, tuple)):
                save_path = save_path[0]

            if not str(save_path).lower().endswith(".aegis"):
                save_path = f"{save_path}.aegis"

            if use_vault_key:
                raw_bytes = vault_core.exportar_backup_aegis(
                    self._cofre,
                    vault_name=active["name"],
                    chave_existente=self._chave,
                    salt_existente=self._salt,
                )
            else:
                raw_bytes = vault_core.exportar_backup_aegis(
                    self._cofre,
                    senha_backup=str(backup_password),
                    vault_name=active["name"],
                )

            temp_path = f"{save_path}.tmp"
            with open(temp_path, "wb") as f:
                f.write(raw_bytes)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp_path, save_path)

            return {"success": True, "path": save_path, "count": len(self._cofre)}
        except Exception as e:
            return {"success": False, "error": f"Erro ao exportar backup .aegis: {str(e)}"}

    def import_aegis_backup(self, backup_password: str, mode: str = "merge") -> dict:
        """Importa um backup criptografado portátil (.aegis) mesclando ou substituindo o cofre atual."""
        if not self._chave:
            return {"success": False, "error": "Cofre bloqueado."}
        if not self._window:
            return {"success": False, "error": "Janela indisponível."}
        if not backup_password:
            return {"success": False, "error": "Digite a senha do backup .aegis."}

        file_types = ("Backup Criptografado AegisCore (*.aegis)", "Todos os arquivos (*.*)")
        try:
            result = self._window.create_file_dialog(
                webview.OPEN_DIALOG,
                allow_multiple=False,
                file_types=file_types,
            )
            if not result:
                return {"cancelled": True}
            src_path = result[0] if isinstance(result, (list, tuple)) else result
            with open(src_path, "rb") as f:
                raw_bytes = f.read()

            parsed = vault_core.importar_backup_aegis(raw_bytes, backup_password)
            imported_entries = parsed["entries"]

            if mode == "replace":
                self._cofre = imported_entries
                added = len(imported_entries)
                skipped = 0
            else:
                self._cofre, added, skipped = vault_core.mesclar_entradas(self._cofre, imported_entries)

            vault_core.salvar_cofre(self._cofre, self._chave, self._salt, vault_path=self._get_active_vault_path())
            return {
                "success": True,
                "entries": self._cofre,
                "added": added,
                "skipped": skipped,
                "total_in_backup": parsed["count"],
                "vault_name": parsed["vault_name"],
                "mode": mode,
            }
        except InvalidTag:
            return {"success": False, "error": "Senha do backup .aegis incorreta ou arquivo corrompido."}
        except Exception as e:
            return {"success": False, "error": f"Falha ao importar backup .aegis: {str(e)}"}

    def list_vaults(self) -> dict:
        """Lista todos os cofres configurados e indica o cofre ativo."""
        return {
            "success": True,
            "vaults": vault_core.listar_cofres(),
            "active_vault": self._get_active_vault(),
        }

    def select_vault(self, vault_id: str) -> dict:
        """Alterna o cofre ativo, higienizando RAM e clipboard da sessão anterior."""
        try:
            self.lock_vault()
            active = vault_core.definir_cofre_ativo(vault_id)
            return {
                "success": True,
                "exists": active["exists"],
                "active_vault": active,
                "vaults": vault_core.listar_cofres(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def create_named_vault(self, name: str, master_password: str) -> dict:
        """Cria um novo cofre nomeado, inicializa seu arquivo criptografado e desbloqueia a sessão."""
        if not str(name or "").strip():
            return {"success": False, "error": "Informe um nome para o novo cofre."}
        if not master_password:
            return {"success": False, "error": "A senha mestra do novo cofre não pode ser vazia."}

        try:
            self.lock_vault()
            novo = vault_core.criar_registro_cofre(name)
            cofre, chave, salt = vault_core.inicializar_novo_cofre(master_password, vault_path=novo["path"])
            self._cofre = cofre
            self._chave = chave
            self._salt = salt
            return {
                "success": True,
                "entries": self._cofre,
                "active_vault": self._get_active_vault(),
                "vaults": vault_core.listar_cofres(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def rename_vault(self, vault_id: str, new_name: str) -> dict:
        """Renomeia um cofre existente."""
        try:
            vault_core.renomear_cofre(vault_id, new_name)
            return {
                "success": True,
                "active_vault": self._get_active_vault(),
                "vaults": vault_core.listar_cofres(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def delete_vault(self, vault_id: str, delete_file: bool = True) -> dict:
        """Remove um cofre secundário (e seu arquivo .enc se solicitado)."""
        try:
            was_active = self._get_active_vault()["id"] == vault_id
            if was_active:
                self.lock_vault()
            vault_core.excluir_cofre(vault_id, apagar_arquivo=bool(delete_file))
            active = self._get_active_vault()
            return {
                "success": True,
                "was_active": was_active,
                "exists": active["exists"],
                "active_vault": active,
                "vaults": vault_core.listar_cofres(),
            }
        except Exception as e:
            return {"success": False, "error": str(e)}

    def get_app_version(self) -> dict:
        """Retorna a versão atual do AegisCore."""
        return {"version": updater.APP_VERSION}

    def check_for_updates(self) -> dict:
        """Consulta o GitHub Releases por uma nova versão do AegisCore."""
        info = updater.check_for_updates(updater.APP_VERSION)
        if info.get("success"):
            self._latest_update_info = info
        return info

    def install_update(self) -> dict:
        """
        Baixa o instalador oficial da última release, valida SHA-256,
        higieniza o cofre em memória, dispara o instalador silencioso e encerra o app.
        """
        info = self._latest_update_info
        if not info or not info.get("update_available"):
            info = updater.check_for_updates(updater.APP_VERSION)
            if info.get("success"):
                self._latest_update_info = info

        if not info or not info.get("success"):
            return {"success": False, "error": (info or {}).get("error", "Falha ao obter dados da atualização.")}

        if not info.get("update_available"):
            return {"success": False, "error": "O AegisCore já está na versão mais recente."}

        installer_url = info.get("installer_url") or ""
        installer_name = info.get("installer_name") or f"AegisCore-v{info.get('latest_version', '')}-Setup.exe"
        checksum_url = info.get("checksum_url") or ""

        if not installer_url:
            return {
                "success": False,
                "error": "Instalador .exe ainda não anexado nesta release. Abra a página do GitHub para baixar.",
                "release_url": info.get("release_url", ""),
            }

        def report_progress(pct: int):
            if self._window:
                try:
                    self._window.evaluate_js(
                        f"window.onUpdateDownloadProgress && window.onUpdateDownloadProgress({int(pct)})"
                    )
                except Exception:
                    pass

        dl = updater.download_and_verify_installer(
            installer_url=installer_url,
            installer_name=installer_name,
            checksum_url=checksum_url or None,
            progress_cb=report_progress,
        )
        if not dl.get("success"):
            return dl

        # Higieniza chaves/senhas da RAM antes de lançar o instalador
        self.lock_vault()

        launch_res = updater.launch_installer(dl["path"])
        if not launch_res.get("success"):
            return launch_res

        if self._exit_callback:
            t = threading.Timer(0.5, self._exit_callback)
            t.daemon = True
            t.start()

        return {
            "success": True,
            "verified": dl.get("verified", False),
            "version": info.get("latest_version", ""),
        }



class TrayIconManager:
    """Gerencia o ícone da bandeja do sistema (System Tray) e menu de acesso tático rápido."""

    def __init__(self, api: VaultApi, window: webview.Window, icon_path: str):
        self.api = api
        self.window = window
        self.icon_path = icon_path
        self.icon: pystray.Icon | None = None
        self.hotkeys = None
        self.is_exiting = False

    def _create_image(self) -> Image.Image:
        """Carrega o ícone oficial ou cria fallback na memória se não encontrado."""
        if os.path.exists(self.icon_path):
            try:
                return Image.open(self.icon_path)
            except Exception:
                pass
        return Image.new("RGBA", (64, 64), color=(12, 11, 8, 255))

    def notify(self, message: str, title: str = "AegisCore"):
        """Dispara uma notificação do sistema via bandeja."""
        if self.icon:
            try:
                self.icon.notify(message, title)
            except Exception:
                pass

    def show_window(self, icon=None, item=None):
        """Restaura e traz para o primeiro plano a janela do AegisCore."""
        try:
            self.window.show()
            self.window.restore()
        except Exception:
            pass

    def trigger_autotype(self, icon=None, item=None):
        """Dispara a rotina de preenchimento automático para a credencial ativa."""
        if not self.api._chave:
            self.show_window()
            self.notify(
                "Cofre bloqueado. Desbloqueie sua sessão para utilizar o Auto-Type.",
                "AegisCore — Auto-Type",
            )
            return

        if self.api._last_selected_entry_id:
            res = self.api.perform_autotype(self.api._last_selected_entry_id)
            if res.get("success"):
                self.notify(
                    f"Digitando credenciais de '{res.get('servico', 'Serviço')}'...",
                    "AegisCore — Auto-Type",
                )
        else:
            self.show_window()
            try:
                self.window.evaluate_js("if (window.focusSearch) window.focusSearch();")
            except Exception:
                pass
            self.notify(
                "Selecione uma credencial ou clique no botão de Auto-Type.",
                "AegisCore — Auto-Type",
            )

    def lock_vault(self, icon=None, item=None):
        """Tranca o cofre imediatamente, higieniza a RAM e reflete na interface visual."""
        try:
            self.api.lock_vault()
            self.window.evaluate_js("if (window.handleLock) window.handleLock();")
            self.notify(
                "Cofre trancado e credenciais higienizadas da memória.",
                "AegisCore — Bloqueado",
            )
        except Exception:
            pass

    def quick_password(self, icon=None, item=None):
        """Gera uma senha forte e copia diretamente com expiração de clipboard."""
        try:
            pwd = vault_core.gerar_senha_forte(
                tamanho=18,
                usar_maiusculas=True,
                usar_minusculas=True,
                usar_numeros=True,
                usar_simbolos=True,
            )
            self.api.copy_to_clipboard(pwd, is_sensitive=True)
            self.notify(
                "Senha tática de 18 caracteres gerada e copiada para a área de transferência.",
                "AegisCore — Senha Rápida",
            )
        except Exception:
            pass

    def exit_app(self, icon=None, item=None):
        """Finaliza a aplicação, higieniza a sessão e encerra a bandeja e a janela."""
        self.is_exiting = True
        try:
            self.api.lock_vault()
        except Exception:
            pass
        if self.hotkeys:
            try:
                self.hotkeys.stop()
            except Exception:
                pass
            self.hotkeys = None
        if self.icon:
            try:
                self.icon.stop()
            except Exception:
                pass
        try:
            self.window.destroy()
        except Exception:
            pass

    def on_closing(self, *args, **kwargs) -> bool:
        """
        Intercepta o evento de fechamento da janela.
        Se minimize_to_tray estiver ativado, esconde a janela e cancela o encerramento do processo.
        """
        if self.is_exiting:
            return True

        settings = vault_core.carregar_configuracoes()
        if settings.get("minimize_to_tray", True):
            try:
                self.window.hide()
                self.notify(
                    "AegisCore continua protegido em segundo plano na bandeja do sistema.",
                    "AegisCore Minimizado",
                )
            except Exception:
                pass
            return False

        self.exit_app()
        return True

    def start(self):
        """Inicia o ícone da bandeja e o listener de atalhos globais em segundo plano."""
        image = self._create_image()
        menu = pystray.Menu(
            pystray.MenuItem("Abrir AegisCore", self.show_window, default=True),
            pystray.MenuItem("Auto-Type (Ctrl+Alt+V)", self.trigger_autotype),
            pystray.MenuItem("Bloquear Cofre", self.lock_vault),
            pystray.MenuItem("Gerar Senha Rápida", self.quick_password),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Sair do AegisCore", self.exit_app),
        )
        self.icon = pystray.Icon("AegisCore", image, "AegisCore — Password Vault", menu=menu)
        self.icon.run_detached()

        # Inicia o atalho global Ctrl+Alt+V
        try:
            from pynput import keyboard
            self.hotkeys = keyboard.GlobalHotKeys({
                '<ctrl>+<alt>+v': self.trigger_autotype,
            })
            self.hotkeys.start()
        except Exception:
            self.hotkeys = None

    def stop(self):
        """Para o ícone da bandeja e o listener de atalhos."""
        if self.hotkeys:
            try:
                self.hotkeys.stop()
            except Exception:
                pass
            self.hotkeys = None
        if self.icon:
            try:
                self.icon.stop()
            except Exception:
                pass


class SingleInstanceManager:
    """Garante que apenas uma única instância do AegisCore execute por sessão do usuário."""

    def __init__(self, app_id: str = "AegisCore_SingleInstance"):
        self.app_id = app_id
        self.mutex_name = f"Local\\{app_id}_Mutex"
        self.event_name = f"Local\\{app_id}_WakeupEvent"
        self._mutex = None
        self._event = None
        self._stop_listening = False
        self._listener_thread = None

    def acquire(self) -> bool:
        """
        Tenta obter o lock de instância única no Windows via Mutex do Kernel32.
        Se já existir outra instância em execução, sinaliza para ela restaurar a janela e retorna False.
        """
        if sys.platform != "win32":
            return True

        try:
            import ctypes
            k32 = ctypes.windll.kernel32
            ERROR_ALREADY_EXISTS = 183

            self._mutex = k32.CreateMutexW(None, False, self.mutex_name)
            last_error = k32.GetLastError()

            if last_error == ERROR_ALREADY_EXISTS:
                # Já existe uma instância ativa! Sinaliza para ela acordar e restaurar a janela.
                wakeup_event = k32.OpenEventW(0x0002, False, self.event_name)  # EVENT_MODIFY_STATE
                if wakeup_event:
                    k32.SetEvent(wakeup_event)
                    k32.CloseHandle(wakeup_event)
                if self._mutex:
                    k32.CloseHandle(self._mutex)
                    self._mutex = None
                return False

            # Primeira instância: cria o evento para escutar futuras tentativas
            self._event = k32.CreateEventW(None, False, False, self.event_name)
            return True
        except Exception:
            return True

    def start_listener(self, on_wakeup_callback):
        """Inicia uma thread em segundo plano aguardando sinais de novas instâncias para restaurar a janela."""
        if sys.platform != "win32" or not self._event:
            return

        def listener():
            import ctypes
            k32 = ctypes.windll.kernel32
            while not self._stop_listening:
                wait_result = k32.WaitForSingleObject(self._event, 500)
                if wait_result == 0:  # WAIT_OBJECT_0
                    try:
                        on_wakeup_callback()
                    except Exception:
                        pass

        self._listener_thread = threading.Thread(target=listener, daemon=True)
        self._listener_thread.start()

    def release(self):
        """Libera os handles do mutex e evento do Windows."""
        self._stop_listening = True
        if sys.platform != "win32":
            return

        try:
            import ctypes
            k32 = ctypes.windll.kernel32
            if self._event:
                k32.CloseHandle(self._event)
                self._event = None
            if self._mutex:
                k32.CloseHandle(self._mutex)
                self._mutex = None
        except Exception:
            pass


def get_resource_path(relative_path: str) -> str:
    """Obtém o caminho absoluto para recursos, funcionando em dev e empacotado pelo PyInstaller."""
    base_path = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base_path, relative_path)


def main():
    single_instance = SingleInstanceManager()
    if not single_instance.acquire():
        sys.exit(0)

    if sys.platform == "win32":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("aegiscore.vault.app.2.0")
        except Exception:
            pass

    ui_index = get_resource_path(os.path.join("ui", "index.html"))
    icon_path = get_resource_path("aegiscore.ico")

    api = VaultApi()

    # Inicializa Companion Server se configurado
    settings = vault_core.carregar_configuracoes()
    companion_srv = None
    if settings.get("browser_integration_enabled", True):
        port = settings.get("companion_port", 18291)
        companion_srv = CompanionServer(vault_provider=api, host="127.0.0.1", port=port, on_pair_request=api.on_companion_pair_request)
        api.set_companion_server(companion_srv)
        try:
            companion_srv.start()
        except Exception:
            pass

    window = webview.create_window(
        title="AegisCore",
        url=ui_index,
        js_api=api,
        width=1060,
        height=700,
        min_size=(900, 580),
        background_color="#0c0b08",
        text_select=False,
    )
    api.set_window(window)

    tray_mgr = TrayIconManager(api, window, icon_path)
    api.set_exit_callback(tray_mgr.exit_app)
    window.events.closing += tray_mgr.on_closing
    tray_mgr.start()

    single_instance.start_listener(tray_mgr.show_window)

    try:
        webview.start(debug=False, icon=icon_path if os.path.exists(icon_path) else None)
    finally:
        if companion_srv:
            companion_srv.stop()
        single_instance.release()
        tray_mgr.stop()


if __name__ == "__main__":
    main()