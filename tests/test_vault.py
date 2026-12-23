import os
from unittest.mock import MagicMock
import pytest
import vault_core
from app import VaultApi, TrayIconManager, SingleInstanceManager


@pytest.fixture(autouse=True)
def isolate_vault_for_tests(monkeypatch, tmp_path):
    """Garante 100% que nenhum teste leia ou escreva no cofre real do usuário."""
    temp_dir = tmp_path / "sandbox"
    temp_dir.mkdir(parents=True, exist_ok=True)
    temp_vault = temp_dir / "vault.enc"
    monkeypatch.setattr(vault_core, "BASE_DIR", str(temp_dir))
    monkeypatch.setattr(vault_core, "VAULT_FILE", str(temp_vault))
    monkeypatch.setattr(vault_core, "BACKUP_FILE", str(temp_vault) + ".bak")
    monkeypatch.setattr(vault_core, "SETTINGS_FILE", str(temp_dir / "settings.json"))


def test_derivar_chave_argon2id():
    salt = os.urandom(16)
    k1 = vault_core.derivar_chave("SenhaForte123!", salt)
    k2 = vault_core.derivar_chave("SenhaForte123!", salt)
    assert len(k1) == 32
    assert k1 == k2


def test_totp_rfc6238_vector():
    # RFC 6238 / 4226 test vector
    res = vault_core.gerar_totp("JBSWY3DPEHPK3PXP", 1234567890)
    assert res["valid"] is True
    assert res["code"] == "742275"
    assert 1 <= res["remaining"] <= 30


def test_totp_otpauth_uri_and_formatting():
    uri = "otpauth://totp/AegisVault:user@test.com?secret=jbswy3dpehpk3pxp&issuer=AegisVault"
    res = vault_core.gerar_totp(uri, 1234567890)
    assert res["valid"] is True
    assert res["code"] == "742275"


def test_totp_invalid():
    res = vault_core.gerar_totp("INVALID!*#1923")
    assert res["valid"] is False
    assert res["code"] == "INVÁLIDO"


def test_analisar_saude_cofre():
    vault = [
        {"id": "1", "servico": "GitHub", "usuario": "octo", "senha": "123", "totp_secret": ""},
        {"id": "2", "servico": "GitLab", "usuario": "octo", "senha": "123", "totp_secret": ""},
        {"id": "3", "servico": "AWS", "usuario": "root", "senha": "X9#mK$2!pL0@zQ8&vW4*bN1^", "totp_secret": "JBSWY3DPEHPK3PXP"},
    ]
    health = vault_core.analisar_saude_cofre(vault)
    assert health["total"] == 3
    assert health["fracas_count"] == 2
    assert health["reutilizadas_count"] == 2
    assert health["com_totp_count"] == 1
    assert health["score"] < 70


def test_csv_import_chrome_and_bitwarden():
    chrome_sample = """name,url,username,password,note
Google,https://google.com,test@gmail.com,secret123,my note
"""
    items, count = vault_core.importar_csv(chrome_sample)
    assert count == 1
    assert items[0]["servico"] == "Google"
    assert items[0]["usuario"] == "test@gmail.com"
    assert items[0]["senha"] == "secret123"

    bw_sample = """folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp
,1,login,Cloudflare,cf note,,0,https://cloudflare.com,cf_user,cf_pass,JBSWY3DPEHPK3PXP
"""
    items_bw, count_bw = vault_core.importar_csv(bw_sample)
    assert count_bw == 1
    assert items_bw[0]["servico"] == "Cloudflare"
    assert items_bw[0]["totp_secret"] == "JBSWY3DPEHPK3PXP"


def test_csv_export_roundtrip():
    original = [
        {
            "id": "abc",
            "servico": "ProtonMail",
            "usuario": "sec@pm.me",
            "senha": "super-secure-pass",
            "url": "https://proton.me",
            "notas": "offline",
            "totp_secret": "JBSWY3DPEHPK3PXP",
            "favorito": True,
            "criado_em": "19/09/2026 02:00",
        }
    ]
    csv_str = vault_core.exportar_csv(original)
    reimported, count = vault_core.importar_csv(csv_str)
    assert count == 1
    assert reimported[0]["servico"] == "ProtonMail"
    assert reimported[0]["usuario"] == "sec@pm.me"
    assert reimported[0]["senha"] == "super-secure-pass"
    assert reimported[0]["totp_secret"] == "JBSWY3DPEHPK3PXP"


def test_vault_api_in_memory(monkeypatch, tmp_path):
    temp_vault = tmp_path / "vault.enc"
    monkeypatch.setattr(vault_core, "VAULT_FILE", str(temp_vault))
    monkeypatch.setattr(vault_core, "BACKUP_FILE", str(temp_vault) + ".bak")

    api = VaultApi()
    salt = os.urandom(16)
    api._chave = vault_core.derivar_chave("MasterPass!", salt)
    api._salt = salt
    api._cofre = []

    # Salva entrada com TOTP em arquivo temporário isolado
    res = api.save_entry({
        "servico": "TestService",
        "usuario": "user1",
        "senha": "MyPassword123!",
        "totp_secret": "JBSWY3DPEHPK3PXP",
    })
    assert res["success"] is True

    tokens = api.get_vault_totp_tokens()
    assert len(tokens) == 1
    eid = list(tokens.keys())[0]
    assert tokens[eid]["valid"] is True

    health = api.get_vault_health()
    assert health["total"] == 1


def test_analisar_saude_cofre_edge_cases():
    # Testa cofre vazio
    h_vazio = vault_core.analisar_saude_cofre([])
    assert h_vazio["total"] == 0
    assert h_vazio["score"] == 100
    assert "cor_blindagem" in h_vazio

    # Testa itens com valores None
    vault_com_nulos = [
        {"id": "1", "servico": "Nulo1", "usuario": None, "senha": None, "totp_secret": None, "notas": None},
        {"id": "2", "servico": "Nulo2", "usuario": "", "senha": "", "totp_secret": None},
        {"id": "3", "servico": "Bom", "usuario": "u", "senha": "X9#mK$2!pL0@zQ8&vW4*bN1^", "totp_secret": "JBSWY3DPEHPK3PXP"},
    ]
    h_nulos = vault_core.analisar_saude_cofre(vault_com_nulos)
    assert h_nulos["total"] == 3
    assert h_nulos["com_totp_count"] == 1
    assert "cor_blindagem" in h_nulos


def test_analisar_saude_cofre_calibragem_cenario_usuario():
    # Cenário especificado pelo usuário:
    # 8 contas no total, 1 fraca, 0 reutilizadas, 0/8 com 2FA ativo.
    # Score esperado: entre 65% e 75% (devido ao peso da falta de 2FA).
    vault = [
        {"id": "1", "servico": "S1", "usuario": "u1", "senha": "123", "totp_secret": ""}, # fraca
        {"id": "2", "servico": "S2", "usuario": "u2", "senha": "StrongPass#2026!Alpha", "totp_secret": ""},
        {"id": "3", "servico": "S3", "usuario": "u3", "senha": "StrongPass#2026!Beta", "totp_secret": ""},
        {"id": "4", "servico": "S4", "usuario": "u4", "senha": "StrongPass#2026!Gamma", "totp_secret": ""},
        {"id": "5", "servico": "S5", "usuario": "u5", "senha": "StrongPass#2026!Delta", "totp_secret": ""},
        {"id": "6", "servico": "S6", "usuario": "u6", "senha": "StrongPass#2026!Epsilon", "totp_secret": ""},
        {"id": "7", "servico": "S7", "usuario": "u7", "senha": "StrongPass#2026!Zeta", "totp_secret": ""},
        {"id": "8", "servico": "S8", "usuario": "u8", "senha": "StrongPass#2026!Eta", "totp_secret": ""},
    ]
    h = vault_core.analisar_saude_cofre(vault)
    assert h["total"] == 8
    assert h["fracas_count"] == 1
    assert h["reutilizadas_count"] == 0
    assert h["com_totp_count"] == 0
    assert h["sem_totp_count"] == 8
    assert h["fortes_count"] == 7
    # Verifica calibração entre 65 e 75
    assert 65 <= h["score"] <= 75
    assert "Status:" in h["status_seguranca"]


def test_settings_load_save(tmp_path):
    # Padrões quando não existe arquivo
    settings_file = str(tmp_path / "custom_settings.json")
    cfg = vault_core.carregar_configuracoes(settings_file)
    assert cfg["auto_lock_minutes"] == 5
    assert cfg["clipboard_clear_seconds"] == 15

    # Salva novas configurações
    salvo = vault_core.salvar_configuracoes(
        {"auto_lock_minutes": 15, "clipboard_clear_seconds": 30},
        settings_path=settings_file,
    )
    assert salvo["auto_lock_minutes"] == 15
    assert salvo["clipboard_clear_seconds"] == 30

    # Recarrega do disco para confirmar persistência atômica
    recarregado = vault_core.carregar_configuracoes(settings_file)
    assert recarregado["auto_lock_minutes"] == 15
    assert recarregado["clipboard_clear_seconds"] == 30


def test_vault_api_settings_and_lock_clears_clipboard(monkeypatch):
    import pyperclip

    api = VaultApi()
    # Verifica leitura e atualização de settings via API
    settings = api.get_settings()
    assert "auto_lock_minutes" in settings

    res = api.update_settings({"auto_lock_minutes": 1, "clipboard_clear_seconds": 10})
    assert res["success"] is True
    assert res["settings"]["auto_lock_minutes"] == 1

    # Testa cópia sensível e limpeza na tranca do cofre
    copy_res = api.copy_to_clipboard("SensitivePasswordToWipe!", is_sensitive=True)
    assert copy_res["success"] is True
    assert copy_res["timeout"] == 10
    assert pyperclip.paste() == "SensitivePasswordToWipe!"

    # Ao bloquear o cofre, o clipboard e os buffers de RAM devem ser higienizados
    lock_res = api.lock_vault()
    assert lock_res["success"] is True
    assert pyperclip.paste() == ""
    assert api._chave == b""
    assert api._cofre == []


def test_gerar_passphrase_diceware():
    # 4 palavras com hífen, título e número
    p1 = vault_core.gerar_passphrase(4, separador="-", capitalizacao="title", incluir_numero=True)
    partes1 = p1.split("-")
    assert len(partes1) == 5  # 4 palavras + 1 número no final
    assert partes1[-1].isdigit()
    for w in partes1[:-1]:
        assert w.istitle()
        assert w.lower() in vault_core.DICEWARE_WORDS

    # 3 palavras minúsculas com ponto e sem número
    p2 = vault_core.gerar_passphrase(3, separador=".", capitalizacao="lower", incluir_numero=False)
    partes2 = p2.split(".")
    assert len(partes2) == 3
    for w in partes2:
        assert w.islower()
        assert w in vault_core.DICEWARE_WORDS

    # 5 palavras maiúsculas com sublinhado e com número
    p3 = vault_core.gerar_passphrase(5, separador="_", capitalizacao="upper", incluir_numero=True)
    partes3 = p3.split("_")
    assert len(partes3) == 6
    assert partes3[-1].isdigit()
    for w in partes3[:-1]:
        assert w.isupper()
        assert w.lower() in vault_core.DICEWARE_WORDS

    # Limites mínimo e máximo de palavras
    p_min = vault_core.gerar_passphrase(1, incluir_numero=False)  # deve restringir a 3
    assert len(p_min.split("-")) == 3

    p_max = vault_core.gerar_passphrase(20, incluir_numero=False)  # deve restringir a 8
    assert len(p_max.split("-")) == 8

    # Entropia calculada para passphrase
    ent = vault_core.calcular_entropia_passphrase(4, incluir_numero=True)
    assert ent["bits"] >= 40
    assert ent["nivel"] in ["Forte", "Impenetrável"]


def test_vault_api_generate_passphrase():
    api = VaultApi()
    res = api.generate_passphrase(words_count=4, separator="-", capitalize="title", include_number=True)
    assert "passphrase" in res
    assert "entropy" in res
    assert len(res["passphrase"].split("-")) == 5
    assert res["entropy"]["bits"] > 40


def test_settings_minimize_to_tray_persistence():
    cfg = vault_core.carregar_configuracoes()
    assert cfg["minimize_to_tray"] is True

    salvo = vault_core.salvar_configuracoes({"minimize_to_tray": False})
    assert salvo["minimize_to_tray"] is False

    reloaded = vault_core.carregar_configuracoes()
    assert reloaded["minimize_to_tray"] is False


def test_tray_icon_manager_actions_and_closing():
    api = VaultApi()
    api.lock_vault = MagicMock(return_value={"success": True})
    api.copy_to_clipboard = MagicMock(return_value={"success": True, "timeout": 15})

    mock_window = MagicMock()
    tray = TrayIconManager(api=api, window=mock_window, icon_path="aegiscore.ico")
    tray.notify = MagicMock()

    # 1. Testar restauração de janela
    tray.show_window()
    mock_window.show.assert_called_once()
    mock_window.restore.assert_called_once()

    # 2. Testar bloqueio tático via tray
    tray.lock_vault()
    api.lock_vault.assert_called_once()
    mock_window.evaluate_js.assert_called_once()

    # 3. Testar geração rápida de senha
    tray.quick_password()
    api.copy_to_clipboard.assert_called_once()

    # 4. Testar on_closing com minimize_to_tray=True (deve esconder janela e retornar False para não fechar processo)
    vault_core.salvar_configuracoes({"minimize_to_tray": True})
    mock_window.hide.reset_mock()
    res_closing_true = tray.on_closing()
    assert res_closing_true is False
    mock_window.hide.assert_called_once()

    # 5. Testar on_closing com minimize_to_tray=False (deve fechar aplicação e retornar True)
    vault_core.salvar_configuracoes({"minimize_to_tray": False})
    res_closing_false = tray.on_closing()
    assert res_closing_false is True
    assert tray.is_exiting is True
    mock_window.destroy.assert_called_once()


def test_autotype_settings_persistence():
    cfg = vault_core.carregar_configuracoes()
    assert cfg["autotype_press_enter"] is True
    assert cfg["autotype_delay_ms"] == 500

    salvo = vault_core.salvar_configuracoes({
        "autotype_press_enter": False,
        "autotype_delay_ms": 1000,
    })
    assert salvo["autotype_press_enter"] is False
    assert salvo["autotype_delay_ms"] == 1000

    reloaded = vault_core.carregar_configuracoes()
    assert reloaded["autotype_press_enter"] is False
    assert reloaded["autotype_delay_ms"] == 1000


def test_executar_autotype_simulated():
    from pynput.keyboard import Key
    mock_kb = MagicMock()

    # Cenário com usuário, senha e enter
    res = vault_core.executar_autotype(
        usuario="operador@aegis.corp",
        senha="TacticalVaultPassword123!",
        press_enter=True,
        delay_ms=0,
        keyboard_controller=mock_kb,
    )
    assert res is True
    assert mock_kb.type.call_count == 2
    mock_kb.tap.assert_any_call(Key.tab)
    mock_kb.tap.assert_any_call(Key.enter)

    # Cenário sem enter e apenas senha
    mock_kb.reset_mock()
    res2 = vault_core.executar_autotype(
        usuario="",
        senha="OnlyPassword456!",
        press_enter=False,
        delay_ms=0,
        keyboard_controller=mock_kb,
    )
    assert res2 is True
    assert mock_kb.type.call_count == 1
    mock_kb.type.assert_called_with("OnlyPassword456!")
    assert mock_kb.tap.call_count == 0


def test_vault_api_autotype_workflow():
    api = VaultApi()
    mock_window = MagicMock()
    api.set_window(mock_window)

    # 1. Com cofre bloqueado, deve falhar
    assert api.perform_autotype("entry-1")["success"] is False

    # 2. Desbloqueia cofre em memória
    salt = os.urandom(16)
    api._chave = vault_core.derivar_chave("MasterPass123!", salt)
    api._salt = salt
    api._cofre = [
        {"id": "entry-alpha", "servico": "ProtonMail", "usuario": "sec@pm.me", "senha": "SecretPassword!"}
    ]

    # 3. Credencial não encontrada
    assert api.perform_autotype("entry-inexistente")["success"] is False

    # 4. Credencial válida
    api.set_active_entry("entry-alpha")
    assert api._last_selected_entry_id == "entry-alpha"

    res = api.perform_autotype("entry-alpha")
    assert res["success"] is True
    assert res["servico"] == "ProtonMail"
    mock_window.minimize.assert_called_once()

    # 5. Lock vault higieniza _last_selected_entry_id
    api.lock_vault()
    assert api._last_selected_entry_id is None
    assert len(api._chave) == 0


def test_tray_icon_manager_autotype_actions():
    api = VaultApi()
    mock_window = MagicMock()
    tray = TrayIconManager(api=api, window=mock_window, icon_path="aegiscore.ico")
    tray.notify = MagicMock()

    # 1. Cofre bloqueado -> restaura janela e avisa
    tray.trigger_autotype()
    mock_window.show.assert_called()
    mock_window.restore.assert_called()

    # 2. Cofre desbloqueado sem credencial ativa -> restaura janela e foca busca
    api._chave = b"mock-key"
    mock_window.reset_mock()
    tray.trigger_autotype()
    mock_window.show.assert_called()
    mock_window.evaluate_js.assert_called_with("if (window.focusSearch) window.focusSearch();")

    # 3. Cofre desbloqueado com credencial ativa -> chama perform_autotype
    api._last_selected_entry_id = "cred-1"
    api.perform_autotype = MagicMock(return_value={"success": True, "servico": "AWS Cloud"})
    tray.trigger_autotype()
    api.perform_autotype.assert_called_with("cred-1")


def test_single_instance_manager_lifecycle():
    import sys
    app_id = f"AegisCore_Test_{os.getpid()}"
    inst1 = SingleInstanceManager(app_id=app_id)
    assert inst1.acquire() is True

    if sys.platform == "win32":
        woken = []
        inst1.start_listener(lambda: woken.append(True))

        # Segunda instância deve detectar a existência e falhar no acquire
        inst2 = SingleInstanceManager(app_id=app_id)
        assert inst2.acquire() is False

        import time
        time.sleep(0.3)
        assert len(woken) == 1

    inst1.release()


def test_normalizar_cofre_resilience():
    # Testa dados malformados, tipos incorretos e None
    assert vault_core.normalizar_cofre(None) == []
    assert vault_core.normalizar_cofre("invalido") == []
    assert vault_core.normalizar_cofre(123) == []

    # Lista com elementos inválidos misturados
    malformed_list = [
        None,
        "string_corrompida",
        12345,
        {"servico": "Valido", "senha": "123"},
        {},
    ]
    res = vault_core.normalizar_cofre(malformed_list)
    assert len(res) == 2
    assert res[0]["servico"] == "Valido"
    assert res[0]["senha"] == "123"
    assert len(res[0]["id"]) > 0
    assert res[1]["servico"] == ""
    assert len(res[1]["id"]) > 0


def test_importar_csv_with_utf8_bom_and_delimiters():
    # CSV com BOM UTF-8 (\ufeff) e ponto-e-vírgula
    bom_csv = "\ufeffServico;Usuario;Senha\nServicoBOM;userBOM;PassBOM123!\n"
    items, count = vault_core.importar_csv(bom_csv)
    assert count == 1
    assert items[0]["servico"] == "ServicoBOM"
    assert items[0]["usuario"] == "userBOM"
    assert items[0]["senha"] == "PassBOM123!"

    # CSV vazio ou apenas espaços
    assert vault_core.importar_csv("") == ([], 0)
    assert vault_core.importar_csv("   \n\n  ") == ([], 0)


def test_vault_api_delete_entry_clears_active_selection():
    api = VaultApi()
    salt = os.urandom(16)
    api._chave = vault_core.derivar_chave("MasterPass123!", salt)
    api._salt = salt
    api._cofre = [
        {"id": "entry-1", "servico": "Service1", "usuario": "u1", "senha": "p1"},
        {"id": "entry-2", "servico": "Service2", "usuario": "u2", "senha": "p2"},
    ]
    api.set_active_entry("entry-1")
    assert api._last_selected_entry_id == "entry-1"

    # Ao excluir o item selecionado, _last_selected_entry_id deve ser limpo
    res = api.delete_entry("entry-1")
    assert res["success"] is True
    assert api._last_selected_entry_id is None
    assert len(api._cofre) == 1


def test_vault_api_defensive_type_checks():
    api = VaultApi()
    salt = os.urandom(16)
    api._chave = vault_core.derivar_chave("MasterPass123!", salt)
    api._salt = salt
    api._cofre = []

    # save_entry com entrada inválida (None ou não-dict)
    res_none = api.save_entry(None)
    assert res_none["success"] is False

    # reorder_entries com tipo não-lista
    res_reorder = api.reorder_entries(None)
    assert res_reorder["success"] is False


def test_salvar_cofre_permission_retry(monkeypatch):
    import time
    tentativas = []
    original_replace = os.replace

    def mock_replace(src, dst):
        tentativas.append(True)
        if len(tentativas) < 3:
            raise PermissionError("Arquivo em uso pelo Windows Defender")
        return original_replace(src, dst)

    monkeypatch.setattr(os, "replace", mock_replace)
    monkeypatch.setattr(time, "sleep", lambda s: None)

    salt = os.urandom(16)
    chave = vault_core.derivar_chave("TestRetry123!", salt)
    vault_core.salvar_cofre([{"id": "1", "servico": "S", "senha": "P"}], chave, salt)

    assert len(tentativas) == 3


def test_extrair_dominio():
    # Casos com URL completa
    assert vault_core.extrair_dominio("https://github.com/login") == "github.com"
    assert vault_core.extrair_dominio("http://www.google.com/search?q=test") == "google.com"
    assert vault_core.extrair_dominio("https://accounts.google.com:443/signin") == "accounts.google.com"

    # Casos sem protocolo
    assert vault_core.extrair_dominio("www.netflix.com/browse") == "netflix.com"
    assert vault_core.extrair_dominio("gitlab.com") == "gitlab.com"

    # Localhost e IPs
    assert vault_core.extrair_dominio("http://localhost:8080/app") == "localhost"
    assert vault_core.extrair_dominio("http://192.168.1.100:5000") == "192.168.1.100"

    # Casos inválidos e vazios
    assert vault_core.extrair_dominio("") == ""
    assert vault_core.extrair_dominio(None) == ""
    assert vault_core.extrair_dominio("   ") == ""


def test_casar_dominio():
    # Casamento direto de URL completa com domínio cadastrado
    assert vault_core.casar_dominio("https://github.com/login", "https://github.com") is True
    assert vault_core.casar_dominio("https://github.com/login", "github.com") is True

    # Subdomínio casando com domínio pai
    assert vault_core.casar_dominio("https://accounts.google.com/signin", "google.com") is True
    assert vault_core.casar_dominio("https://aws.amazon.com/console", "amazon.com") is True

    # Tratamento de www
    assert vault_core.casar_dominio("https://www.netflix.com/login", "netflix.com") is True
    assert vault_core.casar_dominio("https://netflix.com", "www.netflix.com") is True

    # Prevenção contra falsos positivos de substring
    assert vault_core.casar_dominio("https://notgithub.com/login", "github.com") is False
    assert vault_core.casar_dominio("https://mygoogle.com", "google.com") is False
    assert vault_core.casar_dominio("https://evil-bank.com", "bank.com") is False

    # Casamento por nome de serviço quando URL cadastrada não está presente
    assert vault_core.casar_dominio("https://github.com/login", "", servico_cadastrado="GitHub") is True
    assert vault_core.casar_dominio("https://app.slack.com/client", "", servico_cadastrado="Slack") is True
    assert vault_core.casar_dominio("https://gitlab.com", "", servico_cadastrado="GitHub") is False

    # Entradas nulas ou inválidas
    assert vault_core.casar_dominio("", "") is False
    assert vault_core.casar_dominio(None, None) is False


def test_settings_browser_integration_persistence(tmp_path):
    settings_file = str(tmp_path / "settings_test.json")

    # Padrões
    defaults = vault_core.carregar_configuracoes(settings_file)
    assert defaults["browser_integration_enabled"] is True
    assert defaults["companion_port"] == 18291
    assert defaults["paired_clients"] == []

    # Salva novas configurações
    custom = {
        "browser_integration_enabled": False,
        "companion_port": 19000,
        "paired_clients": [{"token": "tok1", "client_name": "Chrome"}],
    }
    saved = vault_core.salvar_configuracoes(custom, settings_file)
    assert saved["browser_integration_enabled"] is False
    assert saved["companion_port"] == 19000
    assert len(saved["paired_clients"]) == 1

    # Recarrega do disco
    reloaded = vault_core.carregar_configuracoes(settings_file)
    assert reloaded["browser_integration_enabled"] is False
    assert reloaded["companion_port"] == 19000
    assert len(reloaded["paired_clients"]) == 1


def test_vault_api_companion_methods():
    from app import VaultApi
    from companion_server import CompanionServer

    api = VaultApi()
    server = CompanionServer(vault_provider=api, host="127.0.0.1", port=0)
    server.start()
    api.set_companion_server(server)

    try:
        # Status inicial
        status = api.get_companion_status()
        assert status["running"] is True
        assert status["port"] == server.get_bound_port()

        # Simula pedido de pareamento
        code = server.create_pairing_request("Test Chrome")
        status_pending = api.get_companion_status()
        assert status_pending["pending_pair"] is not None
        assert status_pending["pending_pair"]["code"] == code

        # Confirma pareamento via VaultApi
        confirm_res = api.confirm_pending_pair(code)
        assert confirm_res["success"] is True

        # Verifica se cliente foi pareado
        status_after = api.get_companion_status()
        assert status_after["pending_pair"] is None
        assert len(status_after["paired_clients"]) == 1
        paired_token = status_after["paired_clients"][0]["token"]

        # Revoga cliente
        revoke_res = api.revoke_paired_client(paired_token)
        assert revoke_res["success"] is True
        assert len(api.get_companion_status()["paired_clients"]) == 0
    finally:
        server.stop()









def test_v210_settings_view_mode_and_offline_favicons(tmp_path):
    settings_path = str(tmp_path / "settings_v210.json")

    # Padrões seguros v2.1.0 (100% offline por padrão, visualização em grade)
    defaults = vault_core.carregar_configuracoes(settings_path)
    assert defaults["view_mode"] == "list"
    assert defaults["fetch_favicons"] is False

    # Atualiza para lista compacta e ativa favicons externos
    saved = vault_core.salvar_configuracoes(
        {"view_mode": "list", "fetch_favicons": True},
        settings_path=settings_path,
    )
    assert saved["view_mode"] == "list"
    assert saved["fetch_favicons"] is True

    # Recarrega do disco e verifica persistência
    reloaded = vault_core.carregar_configuracoes(settings_path)
    assert reloaded["view_mode"] == "list"
    assert reloaded["fetch_favicons"] is True

    # Valor inválido de view_mode deve ser ignorado, preservando o anterior válido
    after_invalid = vault_core.salvar_configuracoes(
        {"view_mode": "invalid_mode", "fetch_favicons": False},
        settings_path=settings_path,
    )
    assert after_invalid["view_mode"] == "list"
    assert after_invalid["fetch_favicons"] is False


def test_v220_categories_tags_custom_fields_and_password_history():
    api = VaultApi()
    assert api.create_vault("MestraV220!@#")["success"] is True

    res_create = api.save_entry({
        "servico": "AWS Console",
        "usuario": "admin@corp.io",
        "senha": "OldPassword!123456",
        "categoria": "Servidores / Dev",
        "tags": ["aws", "producao", "aws"],
        "custom_fields": [
            {"label": "Account ID", "value": "123456789012", "sensitive": False},
            {"label": "Recovery Code", "value": "ABCD-EFGH", "sensitive": True},
        ],
    })
    assert res_create["success"] is True
    entry = res_create["entries"][0]
    assert entry["categoria"] == "Servidores / Dev"
    assert entry["tags"] == ["aws", "producao"]
    assert len(entry["custom_fields"]) == 2
    assert entry["custom_fields"][1]["sensitive"] is True
    assert entry["password_history"] == []

    # Atualiza senha -> deve registrar senha antiga no histórico
    res_update = api.save_entry({
        "id": entry["id"],
        "servico": "AWS Console",
        "usuario": "admin@corp.io",
        "senha": "NewSuperStrongPassword!999",
        "categoria": "Servidores / Dev",
        "tags": "aws, critico",
        "custom_fields": entry["custom_fields"],
    })
    assert res_update["success"] is True
    updated = res_update["entries"][0]
    assert updated["tags"] == ["aws", "critico"]
    assert len(updated["password_history"]) == 1
    assert updated["password_history"][0]["senha"] == "OldPassword!123456"
    assert updated["password_history"][0]["alterada_em"]


def test_v220_trash_restore_empty_and_isolation():
    api = VaultApi()
    assert api.create_vault("MestraTrash!@#")["success"] is True

    r1 = api.save_entry({"servico": "GitHub", "usuario": "dev", "senha": "123", "categoria": "Trabalho"})
    r2 = api.save_entry({"servico": "Nubank", "usuario": "me", "senha": "X9#kL2$mP8@qW4!vZ1", "categoria": "Finanças"})
    gh_id = r1["entries"][0]["id"]
    nu_id = r2["entries"][1]["id"]

    # Move GitHub (senha fraca) para a Lixeira
    res_trash = api.trash_entry(gh_id)
    assert res_trash["success"] is True

    # Extensão (get_entries / get_entry_by_id) deve ignorar item na lixeira
    active = api.get_entries()
    assert len(active) == 1
    assert active[0]["id"] == nu_id
    assert api.get_entry_by_id(gh_id) is None

    # Saúde do cofre deve ignorar o item fraco que está na lixeira
    health = api.get_vault_health()
    assert health["total"] == 1
    assert health["fracas_count"] == 0

    # Exportação CSV deve ignorar item na lixeira
    csv_out = vault_core.exportar_csv(api._cofre)
    assert "Nubank" in csv_out
    assert "GitHub" not in csv_out

    # Restaura GitHub da Lixeira
    res_restore = api.restore_entry(gh_id)
    assert res_restore["success"] is True
    assert len(api.get_entries()) == 2
    assert api.get_entry_by_id(gh_id) is not None

    # Move novamente e esvazia Lixeira
    api.trash_entry(gh_id)
    res_empty = api.empty_trash()
    assert res_empty["success"] is True
    assert res_empty["removed"] == 1
    assert len(api._cofre) == 1


def test_v220_sort_by_settings_persistence(tmp_path):
    settings_path = str(tmp_path / "settings_v220.json")
    defaults = vault_core.carregar_configuracoes(settings_path)
    assert defaults["sort_by"] == "manual"

    saved = vault_core.salvar_configuracoes({"sort_by": "name_asc"}, settings_path=settings_path)
    assert saved["sort_by"] == "name_asc"

    reloaded = vault_core.carregar_configuracoes(settings_path)
    assert reloaded["sort_by"] == "name_asc"

    after_invalid = vault_core.salvar_configuracoes({"sort_by": "bogus"}, settings_path=settings_path)
    assert after_invalid["sort_by"] == "name_asc"


def test_v221_auto_backup_mirror_and_restore(tmp_path):
    backup_dir = tmp_path / "GoogleDriveBackup"
    backup_dir.mkdir(parents=True, exist_ok=True)

    api = VaultApi()
    assert api.create_vault("MestraBackup!@#")["success"] is True

    # Configura pasta de backup automático
    vault_core.salvar_configuracoes({"auto_backup_dir": str(backup_dir)})

    # Ao salvar credencial, espelhamento automático deve criar AegisCore-vault.enc na pasta
    res = api.save_entry({"servico": "Google", "usuario": "me@gmail.com", "senha": "StrongPassword!123"})
    assert res["success"] is True

    mirrored_file = backup_dir / "AegisCore-vault.enc"
    assert mirrored_file.exists()

    # Verifica que o arquivo espelhado abre com a mesma senha mestra e tem a credencial
    cofre_mirror, _, _ = vault_core.carregar_cofre("MestraBackup!@#", vault_path=str(mirrored_file))
    assert len(cofre_mirror) == 1
    assert cofre_mirror[0]["servico"] == "Google"

    # Testa restauração via VaultApi.restore_vault_from_file()
    fake_win = MagicMock()
    fake_win.create_file_dialog.return_value = (str(mirrored_file),)
    api.set_window(fake_win)
    os.remove(vault_core.VAULT_FILE)
    assert not os.path.exists(vault_core.VAULT_FILE)

    res_restore = api.restore_vault_from_file()
    assert res_restore["success"] is True
    assert os.path.exists(vault_core.VAULT_FILE)
    assert api.is_vault_unlocked() is False

    # Desbloqueia o cofre restaurado e confirma dados intactos
    res_unlock = api.unlock_vault("MestraBackup!@#")
    assert res_unlock["success"] is True
    assert len(res_unlock["entries"]) == 1
    assert res_unlock["entries"][0]["servico"] == "Google"


def test_v310_secure_notes_crud_and_isolation():
    api = VaultApi()
    assert api.create_vault("MestraNotes!@#")["success"] is True

    # Validação de Nota Segura sem conteúdo deve falhar
    res_invalid = api.save_entry({"type": "note", "servico": "Chaves SSH", "notas": ""})
    assert res_invalid["success"] is False

    # Cria um login forte e uma Nota Segura
    r_login = api.save_entry({
        "type": "login",
        "servico": "GitHub",
        "usuario": "dev@corp.io",
        "senha": "X9#kL2$mP8@qW4!vZ1",
        "categoria": "Trabalho",
    })
    assert r_login["success"] is True

    r_note = api.save_entry({
        "type": "note",
        "servico": "Códigos de Recuperação 2FA",
        "notas": "CODE-1111\nCODE-2222\nCODE-3333",
        "categoria": "Documentos",
        "tags": ["backup", "2fa"],
    })
    assert r_note["success"] is True
    note_entry = next(e for e in r_note["entries"] if e["type"] == "note")
    assert note_entry["servico"] == "Códigos de Recuperação 2FA"
    assert note_entry["senha"] == ""
    assert note_entry["usuario"] == ""
    assert note_entry["tags"] == ["backup", "2fa"]

    # Auditoria de saúde deve considerar apenas o login, ignorando a Nota Segura
    health = api.get_vault_health()
    assert health["total"] == 1
    assert health["fracas_count"] == 0

    # Auto-Type deve recusar Nota Segura
    at_res = api.perform_autotype(note_entry["id"])
    assert at_res["success"] is False

    # Exportação e importação CSV devem preservar o tipo 'note'
    csv_text = vault_core.exportar_csv(api._cofre)
    imported, count = vault_core.importar_csv(csv_text)
    assert count == 2
    assert any(i["type"] == "note" and i["servico"] == "Códigos de Recuperação 2FA" for i in imported)
    assert any(i["type"] == "login" and i["servico"] == "GitHub" for i in imported)


def test_v310_change_master_password():
    api = VaultApi()
    assert api.create_vault("SenhaAntiga!123")["success"] is True
    api.save_entry({"servico": "Email", "usuario": "u@e.com", "senha": "StrongPassword!999"})
    salt_antes = api._salt

    # Senha atual errada deve falhar
    res_err = api.change_master_password("Errada!123", "NovaSenhaForte!456")
    assert res_err["success"] is False

    # Troca válida re-criptografa com novo salt
    res_ok = api.change_master_password("SenhaAntiga!123", "NovaSenhaForte!456")
    assert res_ok["success"] is True
    assert api._salt != salt_antes

    # Bloqueia e valida que senha antiga falha e nova desbloqueia com dados intactos
    api.lock_vault()
    assert api.unlock_vault("SenhaAntiga!123")["success"] is False
    unlock_ok = api.unlock_vault("NovaSenhaForte!456")
    assert unlock_ok["success"] is True
    assert len(unlock_ok["entries"]) == 1
    assert unlock_ok["entries"][0]["servico"] == "Email"


def test_v310_aegis_portable_encrypted_backup(tmp_path):
    from cryptography.exceptions import InvalidTag

    entries = [
        {"id": "l1", "type": "login", "servico": "GitHub", "usuario": "me", "senha": "Strong!Password123"},
        {"id": "n1", "type": "note", "servico": "Licença", "notas": "KEY-XXXX-YYYY"},
    ]

    # Exportação com senha própria de backup
    raw = vault_core.exportar_backup_aegis(entries, senha_backup="BackupPass!2026", vault_name="Principal")
    assert raw.startswith(vault_core.AEGIS_BACKUP_MAGIC)

    # Senha errada falha com InvalidTag
    with pytest.raises(InvalidTag):
        vault_core.importar_backup_aegis(raw, "SenhaErrada")

    # Senha correta restaura tudo
    parsed = vault_core.importar_backup_aegis(raw, "BackupPass!2026")
    assert parsed["count"] == 2
    assert parsed["vault_name"] == "Principal"
    assert any(e["type"] == "note" and e["notas"] == "KEY-XXXX-YYYY" for e in parsed["entries"])

    # Mesclagem sem duplicatas
    merged, added, skipped = vault_core.mesclar_entradas(entries, parsed["entries"] + [
        {"id": "n2", "type": "note", "servico": "Nova Nota", "notas": "Segredo extra"},
    ])
    assert len(merged) == 3
    assert added == 1
    assert skipped == 2

    # Fluxo completo via VaultApi (export com chave do cofre + import merge/replace)
    api = VaultApi()
    assert api.create_vault("MestraAegis!@#")["success"] is True
    api.save_entry({"servico": "Banco", "usuario": "cli", "senha": "SuperStrong!123456"})

    export_file = tmp_path / "meu-backup.aegis"
    fake_win = MagicMock()
    fake_win.create_file_dialog.return_value = str(export_file)
    api.set_window(fake_win)

    exp_res = api.export_aegis_backup(use_vault_key=True)
    assert exp_res["success"] is True
    assert export_file.exists()

    # Importa em modo merge (mesmo item -> 0 adicionados, 1 ignorado)
    fake_win.create_file_dialog.return_value = (str(export_file),)
    imp_res = api.import_aegis_backup("MestraAegis!@#", mode="merge")
    assert imp_res["success"] is True
    assert imp_res["added"] == 0
    assert imp_res["skipped"] == 1


def test_v310_multiple_vaults():
    api = VaultApi()
    assert api.create_vault("MestraPrincipal!1")["success"] is True
    api.save_entry({"servico": "PessoalEmail", "usuario": "eu@p.com", "senha": "StrongPassword!111"})

    # Cria cofre secundário "Trabalho"
    res_new = api.create_named_vault("Trabalho", "MestraTrabalho!2")
    assert res_new["success"] is True
    assert res_new["active_vault"]["name"] == "Trabalho"
    assert len(res_new["entries"]) == 0
    assert len(res_new["vaults"]) == 2

    api.save_entry({"servico": "JiraCorp", "usuario": "dev@corp.com", "senha": "CorpStrong!222"})
    assert len(api.get_entries()) == 1
    work_id = res_new["active_vault"]["id"]

    # Renomeia cofre secundário
    ren_res = api.rename_vault(work_id, "Empresa")
    assert ren_res["success"] is True
    assert ren_res["active_vault"]["name"] == "Empresa"

    # Alterna de volta para o Cofre Principal -> sessão deve trancar
    sel_res = api.select_vault("default")
    assert sel_res["success"] is True
    assert api.is_vault_unlocked() is False

    # Desbloqueia Cofre Principal e confirma isolamento total dos dados
    un_res = api.unlock_vault("MestraPrincipal!1")
    assert un_res["success"] is True
    assert len(un_res["entries"]) == 1
    assert un_res["entries"][0]["servico"] == "PessoalEmail"

    # Não permite excluir o Cofre Principal
    assert api.delete_vault("default")["success"] is False

    # Exclui o cofre secundário e seu arquivo
    work_file = next(v["path"] for v in api.list_vaults()["vaults"] if v["id"] == work_id)
    assert os.path.exists(work_file)
    del_res = api.delete_vault(work_id, delete_file=True)
    assert del_res["success"] is True
    assert not os.path.exists(work_file)
    assert len(del_res["vaults"]) == 1

