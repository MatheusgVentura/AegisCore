import os
import json
import math
import uuid
import secrets
import string
import shutil
import sys
import time
import hmac
import hashlib
import struct
import base64
import re
import csv
import io
from urllib.parse import urlparse
from typing import Any
from datetime import datetime
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id


def get_data_dir() -> str:
    """
    Retorna o diretório de persistência dos dados do cofre.
    Prioridades:
    1. Se houver um arquivo 'portable.dat' na pasta do executável, força modo 100% portátil local.
    2. Utiliza %APPDATA%/AegisCore como padrão seguro no Windows (evita perdas em rebuilds ou limpezas).
    3. Se ainda não houver cofre no APPDATA mas houver na pasta do app, migra/copia automaticamente.
    """
    if getattr(sys, "frozen", False):
        app_dir = os.path.dirname(sys.executable)
    else:
        app_dir = os.path.dirname(os.path.abspath(__file__))

    # Modo portátil explícito (ex: pendrive ou pasta isolada)
    if os.path.exists(os.path.join(app_dir, "portable.dat")):
        return app_dir

    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    vault_dir = os.path.join(appdata, "AegisCore")
    os.makedirs(vault_dir, exist_ok=True)

    appdata_vault = os.path.join(vault_dir, "vault.enc")
    local_vault = os.path.join(app_dir, "vault.enc")

    # Migração automática e transparente de cofre legado local se ainda não existir no APPDATA
    if not os.path.exists(appdata_vault) and os.path.exists(local_vault):
        try:
            shutil.copy2(local_vault, appdata_vault)
            bak = os.path.join(app_dir, "vault.enc.bak")
            if os.path.exists(bak):
                shutil.copy2(bak, os.path.join(vault_dir, "vault.enc.bak"))
        except Exception:
            return app_dir

    return vault_dir


BASE_DIR = get_data_dir()
VAULT_FILE = os.path.join(BASE_DIR, "vault.enc")
BACKUP_FILE = os.path.join(BASE_DIR, "vault.enc.bak")
SETTINGS_FILE = os.path.join(BASE_DIR, "settings.json")


def derivar_chave(senha_mestra: str, salt: bytes) -> bytes:
    """Deriva uma chave AES-256 de 32 bytes usando Argon2id."""
    kdf = Argon2id(
        salt=salt,
        length=32,
        iterations=4,
        lanes=4,
        memory_cost=64 * 1024,  # 64 MB RAM
    )
    return kdf.derive(senha_mestra.encode("utf-8"))


def normalizar_cofre(dados_descriptografados: Any) -> list[dict]:
    """
    Garante que o cofre seja sempre uma lista de objetos padronizados,
    mantendo compatibilidade retroativa com a versão anterior baseada em dicionário.
    """
    if isinstance(dados_descriptografados, list):
        itens_normalizados = []
        for raw_item in dados_descriptografados:
            if not isinstance(raw_item, dict):
                continue
            item = dict(raw_item)
            if "id" not in item or not item.get("id"):
                item["id"] = uuid.uuid4().hex[:12]
            raw_type = str(item.get("type") or "login").strip().lower()
            item["type"] = raw_type if raw_type in ("login", "note") else "login"
            if "servico" not in item or item.get("servico") is None:
                item["servico"] = ""
            if "usuario" not in item or item.get("usuario") is None:
                item["usuario"] = ""
            if "senha" not in item or item.get("senha") is None:
                item["senha"] = ""
            if "url" not in item or item.get("url") is None:
                item["url"] = ""
            if "notas" not in item or item.get("notas") is None:
                item["notas"] = ""
            if "favorito" not in item or item.get("favorito") is None:
                item["favorito"] = False
            if "totp_secret" not in item or item.get("totp_secret") is None:
                item["totp_secret"] = ""
            if "categoria" not in item or not str(item.get("categoria") or "").strip():
                item["categoria"] = "Geral"
            else:
                item["categoria"] = str(item["categoria"]).strip()
            raw_tags = item.get("tags")
            if isinstance(raw_tags, list):
                item["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()]
            elif isinstance(raw_tags, str):
                item["tags"] = [t.strip() for t in raw_tags.split(",") if t.strip()]
            else:
                item["tags"] = []
            raw_fields = item.get("custom_fields")
            if isinstance(raw_fields, list):
                item["custom_fields"] = [
                    {
                        "label": str(cf.get("label") or "").strip(),
                        "value": str(cf.get("value") or ""),
                        "sensitive": bool(cf.get("sensitive", False)),
                    }
                    for cf in raw_fields
                    if isinstance(cf, dict) and (str(cf.get("label") or "").strip() or str(cf.get("value") or ""))
                ]
            else:
                item["custom_fields"] = []
            raw_hist = item.get("password_history")
            if isinstance(raw_hist, list):
                item["password_history"] = [
                    {
                        "senha": str(h.get("senha") or ""),
                        "alterada_em": str(h.get("alterada_em") or ""),
                    }
                    for h in raw_hist
                    if isinstance(h, dict) and h.get("senha")
                ][:10]
            else:
                item["password_history"] = []
            if "deleted_at" not in item or item.get("deleted_at") is None:
                item["deleted_at"] = ""
            else:
                item["deleted_at"] = str(item["deleted_at"]).strip()
            if "criado_em" not in item or not item.get("criado_em"):
                item["criado_em"] = datetime.now().strftime("%d/%m/%Y %H:%M")
            if "atualizado_em" not in item or not item.get("atualizado_em"):
                item["atualizado_em"] = item.get("criado_em", "")
            itens_normalizados.append(item)
        return itens_normalizados

    if isinstance(dados_descriptografados, dict):
        lista_migrada = []
        for servico, info in dados_descriptografados.items():
            if not isinstance(info, dict):
                info = {}
            lista_migrada.append({
                "id": uuid.uuid4().hex[:12],
                "type": "login",
                "servico": str(servico or ""),
                "usuario": info.get("usuario", ""),
                "senha": info.get("senha", ""),
                "url": info.get("url", ""),
                "notas": info.get("notas", ""),
                "totp_secret": info.get("totp_secret", ""),
                "favorito": info.get("favorito", False),
                "categoria": str(info.get("categoria") or "Geral").strip() or "Geral",
                "tags": [],
                "custom_fields": [],
                "password_history": [],
                "deleted_at": "",
                "criado_em": info.get("criado_em", datetime.now().strftime("%d/%m/%Y %H:%M")),
                "atualizado_em": info.get("atualizado_em", datetime.now().strftime("%d/%m/%Y %H:%M")),
            })
        return lista_migrada

    return []


def carregar_cofre(senha_mestra: str, vault_path: str | None = None) -> tuple[list[dict], bytes, bytes]:
    """
    Carrega e descriptografa o cofre de senhas existente.
    Retorna (lista_de_entradas, chave_derivada, salt).
    Lança FileNotFoundError se não existir o arquivo, ou InvalidTag se senha incorreta.
    """
    if vault_path is None:
        vault_path = VAULT_FILE

    if not os.path.exists(vault_path):
        raise FileNotFoundError(f"Arquivo '{vault_path}' não encontrado.")

    with open(vault_path, "rb") as f:
        dados = f.read()

    # Cabeçalho mínimo: Salt (16) + Nonce (12) + Tag GCM (16) = 44 bytes
    if len(dados) < 44:
        raise ValueError("Arquivo de cofre corrompido ou incompleto (menos de 44 bytes).")

    salt = dados[:16]
    nonce = dados[16:28]
    ciphertext = dados[28:]

    chave = derivar_chave(senha_mestra, salt)
    aesgcm = AESGCM(chave)

    conteudo_bytes = aesgcm.decrypt(nonce, ciphertext, None)
    dados_json = json.loads(conteudo_bytes.decode("utf-8"))
    cofre = normalizar_cofre(dados_json)

    return cofre, chave, salt


def inicializar_novo_cofre(senha_mestra: str, vault_path: str | None = None) -> tuple[list[dict], bytes, bytes]:
    """Inicializa um novo arquivo de cofre criptografado com a senha mestra fornecida."""
    if vault_path is None:
        vault_path = VAULT_FILE

    salt = os.urandom(16)
    chave = derivar_chave(senha_mestra, salt)
    cofre: list[dict] = []
    salvar_cofre(cofre, chave, salt, vault_path=vault_path)
    return cofre, chave, salt


def salvar_cofre(cofre: list[dict], chave: bytes, salt: bytes, vault_path: str | None = None) -> None:
    """
    Salva o cofre de forma 100% atômica e segura contra quedas de energia e falhas.
    Cria automaticamente um backup prévio (vault.enc.bak).
    """
    if vault_path is None:
        vault_path = VAULT_FILE

    aesgcm = AESGCM(chave)
    nonce = os.urandom(12)
    conteudo_bytes = json.dumps(cofre, ensure_ascii=False, indent=2).encode("utf-8")
    ciphertext = aesgcm.encrypt(nonce, conteudo_bytes, None)

    pacote_completo = salt + nonce + ciphertext
    temp_path = f"{vault_path}.tmp"

    # 1. Escreve primeiro no arquivo temporário com flush e fsync
    with open(temp_path, "wb") as f:
        f.write(pacote_completo)
        f.flush()
        os.fsync(f.fileno())

    # 2. Faz backup automático do cofre anterior, se existir
    if os.path.exists(vault_path):
        shutil.copy2(vault_path, f"{vault_path}.bak")

    # 3. Substituição atômica no sistema de arquivos com retentativas para evitar bloqueios do Windows
    for tentativa in range(5):
        try:
            os.replace(temp_path, vault_path)
            break
        except PermissionError:
            if tentativa == 4:
                raise
            time.sleep(0.05)

    # 4. Espelhamento automático criptografado (ex: Google Drive / OneDrive) se configurado
    try:
        abs_vault = os.path.abspath(vault_path)
        abs_base = os.path.abspath(BASE_DIR)
        is_managed_vault = os.path.dirname(abs_vault) == abs_base and abs_vault.endswith(".enc")
        if is_managed_vault:
            cfg = carregar_configuracoes()
            backup_dir = str(cfg.get("auto_backup_dir") or "").strip()
            if backup_dir:
                espelhar_backup_criptografado(vault_path, backup_dir)
    except Exception:
        # Nunca interrompe o salvamento principal se a pasta de nuvem estiver indisponível
        pass


def alterar_senha_mestra(
    senha_atual: str,
    nova_senha: str,
    vault_path: str | None = None,
) -> tuple[list[dict], bytes, bytes]:
    """
    Valida a senha mestra atual contra o arquivo em disco, deriva nova chave Argon2id
    com um novo salt aleatório de 16 bytes e re-criptografa o cofre atomicamente.
    Retorna (cofre, nova_chave, novo_salt).
    """
    if not senha_atual or not nova_senha:
        raise ValueError("Senha atual e nova senha são obrigatórias.")

    if vault_path is None:
        vault_path = VAULT_FILE

    # Valida senha atual descriptografando o cofre atual do disco
    cofre, _, _ = carregar_cofre(senha_atual, vault_path=vault_path)

    novo_salt = os.urandom(16)
    nova_chave = derivar_chave(nova_senha, novo_salt)
    salvar_cofre(cofre, nova_chave, novo_salt, vault_path=vault_path)
    return cofre, nova_chave, novo_salt


AEGIS_BACKUP_MAGIC = b"AEGIS1"


def exportar_backup_aegis(
    cofre: list[dict],
    senha_backup: str | None = None,
    vault_name: str = "Cofre Principal",
    chave_existente: bytes | None = None,
    salt_existente: bytes | None = None,
) -> bytes:
    """
    Gera um arquivo binário criptografado portátil (.aegis) usando Argon2id + AES-256-GCM.
    Formato: [Magic 6B 'AEGIS1'][Salt 16B][Nonce 12B][Ciphertext + Tag GCM 16B].
    Pode usar uma senha própria de backup ou reutilizar (chave_existente, salt_existente) do cofre.
    """
    if senha_backup:
        salt = os.urandom(16)
        chave = derivar_chave(senha_backup, salt)
    elif chave_existente and salt_existente and len(salt_existente) == 16:
        chave = chave_existente
        salt = salt_existente
    else:
        raise ValueError("Informe uma senha de backup ou uma chave de cofre válida.")

    payload = {
        "format": "aegis-backup",
        "version": 1,
        "exported_at": datetime.now().strftime("%d/%m/%Y %H:%M"),
        "vault_name": str(vault_name or "Cofre Principal").strip() or "Cofre Principal",
        "entries": normalizar_cofre(cofre),
    }
    conteudo_bytes = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    nonce = os.urandom(12)
    ciphertext = AESGCM(chave).encrypt(nonce, conteudo_bytes, AEGIS_BACKUP_MAGIC)
    return AEGIS_BACKUP_MAGIC + salt + nonce + ciphertext


def importar_backup_aegis(dados_bytes: bytes, senha_backup: str) -> dict:
    """
    Descriptografa e valida um arquivo de backup portátil .aegis.
    Lança ValueError se o formato for inválido ou InvalidTag se a senha estiver incorreta.
    """
    if not senha_backup:
        raise ValueError("A senha do backup não pode ser vazia.")

    if not isinstance(dados_bytes, (bytes, bytearray)) or len(dados_bytes) < 50:
        raise ValueError("Arquivo .aegis inválido ou corrompido.")

    if bytes(dados_bytes[:6]) != AEGIS_BACKUP_MAGIC:
        raise ValueError("Cabeçalho inválido: este arquivo não é um backup .aegis válido.")

    salt = bytes(dados_bytes[6:22])
    nonce = bytes(dados_bytes[22:34])
    ciphertext = bytes(dados_bytes[34:])

    chave = derivar_chave(senha_backup, salt)
    conteudo_bytes = AESGCM(chave).decrypt(nonce, ciphertext, AEGIS_BACKUP_MAGIC)
    dados = json.loads(conteudo_bytes.decode("utf-8"))

    if not isinstance(dados, dict) or dados.get("format") != "aegis-backup":
        raise ValueError("Estrutura interna do backup .aegis inválida.")

    entries = normalizar_cofre(dados.get("entries", []))
    return {
        "entries": entries,
        "vault_name": str(dados.get("vault_name") or "Cofre"),
        "exported_at": str(dados.get("exported_at") or ""),
        "count": len(entries),
    }


def mesclar_entradas(existentes: list[dict], importadas: list[dict]) -> tuple[list[dict], int, int]:
    """
    Mescla entradas importadas com as existentes evitando duplicatas por ID ou assinatura de conteúdo.
    Retorna (lista_mesclada, adicionadas, ignoradas).
    """
    resultado = [dict(e) for e in (existentes or [])]
    ids_existentes = {str(e.get("id") or "") for e in resultado if e.get("id")}

    def assinatura(item: dict) -> tuple:
        tipo = item.get("type", "login")
        if tipo == "note":
            return ("note", str(item.get("servico") or "").strip().lower(), str(item.get("notas") or "").strip())
        return (
            "login",
            str(item.get("servico") or "").strip().lower(),
            str(item.get("usuario") or "").strip().lower(),
            str(item.get("senha") or ""),
        )

    assinaturas = {assinatura(e) for e in resultado}
    adicionadas = 0
    ignoradas = 0

    for raw in normalizar_cofre(importadas):
        eid = str(raw.get("id") or "")
        sig = assinatura(raw)
        if (eid and eid in ids_existentes) or sig in assinaturas:
            ignoradas += 1
            continue
        if not eid:
            raw["id"] = uuid.uuid4().hex[:12]
        resultado.append(raw)
        ids_existentes.add(raw["id"])
        assinaturas.add(sig)
        adicionadas += 1

    return resultado, adicionadas, ignoradas


def espelhar_backup_criptografado(vault_path: str, target_dir: str) -> dict:
    """
    Copia atomicamente o arquivo criptografado vault.enc para uma pasta de backup
    (ex: Google Drive, OneDrive, Dropbox ou HD externo).
    """
    if not vault_path or not os.path.exists(vault_path):
        return {"success": False, "error": "Arquivo do cofre ainda não existe."}

    target_dir = str(target_dir or "").strip()
    if not target_dir or not os.path.isdir(target_dir):
        return {"success": False, "error": "Pasta de backup não encontrada ou inacessível."}

    base_name = os.path.basename(vault_path)
    dest_name = "AegisCore-vault.enc" if base_name == "vault.enc" else f"AegisCore-{base_name}"
    dest_file = os.path.join(target_dir, dest_name)
    temp_dest = f"{dest_file}.tmp"

    try:
        with open(vault_path, "rb") as src:
            raw_bytes = src.read()

        with open(temp_dest, "wb") as dst:
            dst.write(raw_bytes)
            dst.flush()
            os.fsync(dst.fileno())

        if os.path.exists(dest_file):
            try:
                shutil.copy2(dest_file, f"{dest_file}.bak")
            except Exception:
                pass

        for tentativa in range(5):
            try:
                os.replace(temp_dest, dest_file)
                break
            except PermissionError:
                if tentativa == 4:
                    raise
                time.sleep(0.05)

        agora = datetime.now().strftime("%d/%m/%Y %H:%M")
        salvar_configuracoes({"last_auto_backup": agora})
        return {"success": True, "path": dest_file, "timestamp": agora}
    except Exception as e:
        try:
            if os.path.exists(temp_dest):
                os.remove(temp_dest)
        except Exception:
            pass
        return {"success": False, "error": f"Falha ao espelhar backup: {str(e)}"}


def gerar_senha_forte(
    tamanho: int = 24,
    usar_maiusculas: bool = True,
    usar_minusculas: bool = True,
    usar_numeros: bool = True,
    usar_simbolos: bool = True,
) -> str:
    """Gera uma senha com entropia criptograficamente segura via secrets."""
    pools = []
    if usar_maiusculas:
        pools.append(string.ascii_uppercase)
    if usar_minusculas:
        pools.append(string.ascii_lowercase)
    if usar_numeros:
        pools.append(string.digits)
    if usar_simbolos:
        pools.append("!@#$%^&*()_+-=[]{}|;:,.<>?")

    if not pools:
        pools.append(string.ascii_letters + string.digits)

    # Garante pelo menos um caractere de cada pool selecionado
    senha_chars = [secrets.choice(p) for p in pools]

    # Preenche o restante aleatoriamente
    alfabeto_completo = "".join(pools)
    while len(senha_chars) < tamanho:
        senha_chars.append(secrets.choice(alfabeto_completo))

    # Embaralha com CSPRNG
    rng = secrets.SystemRandom()
    rng.shuffle(senha_chars)
    return "".join(senha_chars)


DICEWARE_WORDS = [
    "abrigo", "acesso", "aco", "adaga", "aguia", "aldeia", "alfa", "algoritmo", "aliado", "alvo",
    "ambar", "ametista", "amuleto", "ancora", "anel", "antena", "apogeu", "apolo", "arcano", "arena",
    "argonio", "armadura", "artefato", "asa", "asfalto", "astro", "astuto", "atlas", "atomo", "audaz",
    "aurora", "avanco", "avatar", "azimute", "azul", "baleia", "bambu", "barao", "barreira", "bastiao",
    "bateria", "bazar", "besouro", "bisonte", "blindagem", "bloqueio", "boreal", "bosque", "brasa", "bravo",
    "brisa", "bronze", "bruxo", "bussola", "cabine", "cacto", "caderno", "calibre", "calor", "camelo",
    "campeao", "campo", "canal", "canion", "capitao", "capsula", "carbono", "cardume", "cascata", "castelo",
    "cavaleiro", "caverna", "cedro", "celeste", "celula", "centelha", "centro", "cereal", "cerne", "chama",
    "chave", "chicote", "chumbo", "ciclo", "cidra", "cilindro", "cimento", "cinza", "circuito", "cisne",
    "citadela", "clarim", "claro", "clube", "cobra", "codigo", "coiote", "colina", "colmeia", "coluna",
    "comando", "cometa", "compasso", "concha", "condor", "cone", "conexao", "confins", "coral", "coroa",
    "corredor", "coruja", "corvo", "cosmos", "cratera", "cristal", "cromo", "cruzeiro", "cupula", "curva",
    "dardo", "delta", "deserto", "destino", "diamante", "dique", "disco", "divino", "dourado", "dragao",
    "duna", "duque", "eclipse", "eco", "edificio", "elemento", "elmo", "emblema", "energia", "enigma",
    "epicentro", "equipe", "ermitao", "escudo", "esfera", "esmeralda", "espada", "espelho", "espiral", "estacao",
    "estrela", "eterno", "falcao", "farao", "farol", "fauna", "feroz", "ferro", "fibra", "firme",
    "flama", "flecha", "flora", "floresta", "fluxo", "foco", "fonte", "forja", "formula", "fortaleza",
    "fosforo", "fossil", "fracao", "fronteira", "fulgor", "fumaca", "furacao", "fusao", "futuro", "galaxia",
    "galho", "gaviao", "geada", "gelo", "geminis", "general", "geodo", "gigante", "glaciar", "globo",
    "gnomo", "golfo", "gralha", "granito", "gravidade", "grifo", "gruta", "guarda", "guerreiro", "habitat",
    "harpia", "helice", "helios", "heroi", "hidra", "hifem", "horizonte", "humano", "iapeto", "iceberg",
    "icone", "ideal", "iguana", "ilhar", "impacto", "imperio", "impulso", "indice", "infinito", "insignia",
    "intacto", "iris", "jaguar", "jardim", "jasmim", "jazida", "labirinto", "lacre", "lacuna", "laguna",
    "lamina", "lampada", "lanca", "lapiseira", "laser", "lateral", "lava", "legado", "legiao", "leme",
    "lente", "leopardo", "leviata", "liberdade", "lider", "limiar", "lince", "linhagem", "litoral", "livro",
    "lobo", "lotus", "lunar", "lustre", "luva", "luz", "machado", "madrepola", "maestro", "magma",
    "magneto", "magnitude", "malha", "manancial", "manto", "manual", "mapa", "marfim", "marina", "marmore",
    "marte", "mascara", "mastiff", "matriz", "maximo", "medalha", "megafone", "melodia", "menir", "mercurio",
    "meseta", "meteoro", "metropole", "microbio", "milagre", "mineral", "miragem", "missao", "mistico", "modulo",
    "moeda", "moinho", "monarca", "monolito", "montanha", "morada", "mosaico", "motor", "muralha", "mutante",
    "nadire", "nanico", "nativo", "navio", "nebula", "nefron", "neon", "netuno", "neutro", "nevoeiro",
    "nexus", "nicho", "ninfa", "nitrogenio", "nobre", "nodo", "nomade", "nordico", "notavel", "nova",
    "nucleo", "nuvem", "oasis", "obelisco", "observador", "oceano", "octante", "oculos", "odisseia", "ogiva",
    "omega", "onix", "opala", "orbita", "ordem", "oriente", "origem", "orion", "orvalho", "ouro",
    "outono", "oxigenio", "padrao", "pagina", "painel", "paladino", "palacio", "pantano", "pantera", "pantografo",
    "papirus", "parabola", "paralelo", "parametro", "particula", "passagem", "patrono", "patrulha", "pegaso", "pelicano",
    "pendulo", "penhasco", "pepita", "perfil", "pergaminho", "periscopio", "petala", "petroleo", "pilar", "piloto",
    "pinaculo", "pioneiro", "piramide", "pirata", "pistao", "planeta", "planalto", "plasma", "platina", "pluma",
    "podio", "poente", "poesia", "polar", "poligono", "polvo", "pomar", "ponte", "portal", "portento",
    "posicao", "postigo", "potencia", "pradaria", "prata", "prisma", "proa", "profundo", "prossiga", "proton",
    "pulpito", "pulsar", "pureza", "quadrante", "quantum", "quartzo", "quimera", "radar", "radiante", "radon",
    "raio", "ramal", "raposa", "reator", "recife", "redoma", "reflexo", "refugio", "regente", "reino",
    "relogio", "remoto", "repuxo", "resina", "ressonancia", "retina", "rinoceronte", "rio", "rocha", "rochedo",
    "rodovia", "rotor", "rubi", "ruina", "safira", "sagaz", "salao", "salto", "santuario", "satelite",
    "sauro", "selva", "semente", "senhor", "sentinela", "serpente", "serra", "sideral", "sigilo", "silicio",
    "silvano", "simbolo", "sincero", "sirene", "sirius", "sistema", "soberano", "solar", "soldado", "solsticio",
    "sombra", "sonda", "sonho", "submarino", "sulfeto", "sumario", "supremo", "talisma", "tambor", "tanque",
    "tarantula", "tatico", "tectonico", "telescopio", "tempestade", "templo", "tenaz", "tensor", "terremoto", "tesouro",
    "tita", "titanio", "tocha", "tornado", "torpedo", "torre", "tribuna", "tridente", "trofeu", "trovao",
    "tubarao", "tulipa", "tungstenio", "turbina", "turquesa", "tutela", "ultravioleta", "umbral", "universo", "urano",
    "ursa", "usina", "utopia", "vagalume", "valente", "valquiria", "valvula", "vanguarda", "vapor", "veiculo",
    "veleiro", "velocidade", "ventania", "venus", "vereda", "vertice", "vesper", "viaduto", "viajante", "vigia",
    "vigor", "vinculo", "violeta", "viper", "virtude", "visao", "viser", "vital", "volante", "voltagem",
    "vortex", "vulcao", "xenon", "zenite", "zepelim", "zodiaco"
]


def gerar_passphrase(
    palavras_count: int = 4,
    separador: str = "-",
    capitalizacao: str = "title",
    incluir_numero: bool = True,
) -> str:
    """
    Gera uma frase-senha memorável e criptograficamente segura baseada no conceito Diceware.
    Usa secrets.choice sobre uma lista curada de palavras em português.
    """
    count = max(3, min(8, int(palavras_count)))
    escolhidas = [secrets.choice(DICEWARE_WORDS) for _ in range(count)]

    if capitalizacao == "title":
        escolhidas = [w.capitalize() for w in escolhidas]
    elif capitalizacao == "upper":
        escolhidas = [w.upper() for w in escolhidas]
    else:
        escolhidas = [w.lower() for w in escolhidas]

    base = separador.join(escolhidas)
    if incluir_numero:
        num = str(secrets.randbelow(90) + 10)
        return f"{base}{separador}{num}" if separador else f"{base}{num}"
    return base


def calcular_entropia_passphrase(palavras_count: int, incluir_numero: bool = True) -> dict:
    """
    Calcula a entropia no espaço amostral do dicionário Diceware (536 palavras).
    """
    bits_por_palavra = math.log2(len(DICEWARE_WORDS))  # ~9.06 bits por palavra
    bits = max(3, min(8, int(palavras_count))) * bits_por_palavra
    if incluir_numero:
        bits += math.log2(90)  # ~6.49 bits para números 10-99
    # Capitalização e separador adicionam variações adicionais
    bits += 2.0

    bits = round(bits, 1)
    if bits < 40:
        return {"bits": bits, "nivel": "Moderada", "cor": "#f59e0b", "percentual": 50}
    elif bits < 60:
        return {"bits": bits, "nivel": "Forte", "cor": "#10b981", "percentual": 75}
    else:
        return {"bits": bits, "nivel": "Impenetrável", "cor": "#06b6d4", "percentual": 100}


def calcular_entropia(senha: str) -> dict:
    """Calcula a entropia em bits e classificação da senha."""
    if not senha:
        return {"bits": 0, "nivel": "Vazia", "cor": "#64748b", "percentual": 0}

    pool_size = 0
    if any(c in string.ascii_lowercase for c in senha):
        pool_size += 26
    if any(c in string.ascii_uppercase for c in senha):
        pool_size += 26
    if any(c in string.digits for c in senha):
        pool_size += 10
    if any(c not in string.ascii_letters and c not in string.digits for c in senha):
        pool_size += 32

    if pool_size == 0:
        pool_size = 1

    bits = len(senha) * math.log2(pool_size)

    if bits < 40:
        return {"bits": round(bits, 1), "nivel": "Vulnerável", "cor": "#f43f5e", "percentual": 25}
    elif bits < 60:
        return {"bits": round(bits, 1), "nivel": "Moderada", "cor": "#f59e0b", "percentual": 50}
    elif bits < 80:
        return {"bits": round(bits, 1), "nivel": "Forte", "cor": "#10b981", "percentual": 75}
    else:
        return {"bits": round(bits, 1), "nivel": "Impenetrável", "cor": "#06b6d4", "percentual": 100}


def gerar_totp(secret: str, timestamp: int | None = None) -> dict:
    """
    Gera token TOTP (RFC 6238 / RFC 4226) de 6 dígitos sem dependências externas.
    Suporta segredos Base32 puros ou URLs no formato otpauth://totp/...
    """
    if not secret:
        return {"code": "", "remaining": 0, "valid": False}

    # Se for uma URL otpauth, extrai o parâmetro secret
    m = re.search(r"[?&]secret=([A-Za-z2-7=]+)", secret, re.IGNORECASE)
    clean_secret = m.group(1) if m else secret
    clean_secret = clean_secret.strip().replace(" ", "").replace("-", "").upper()

    if not clean_secret:
        return {"code": "", "remaining": 0, "valid": False}

    try:
        # Preenche com padding Base32 '=' se faltar
        padding = (8 - len(clean_secret) % 8) % 8
        clean_secret += "=" * padding
        key = base64.b32decode(clean_secret, casefold=True)

        t = int(time.time()) if timestamp is None else timestamp
        remaining = 30 - (t % 30)
        counter = t // 30
        counter_bytes = struct.pack(">Q", counter)

        digest = hmac.new(key, counter_bytes, hashlib.sha1).digest()
        offset = digest[-1] & 0x0F
        code = (
            (digest[offset] & 0x7F) << 24
            | (digest[offset + 1] & 0xFF) << 16
            | (digest[offset + 2] & 0xFF) << 8
            | (digest[offset + 3] & 0xFF)
        ) % 1_000_000

        return {
            "code": f"{code:06d}",
            "remaining": remaining,
            "valid": True,
        }
    except Exception:
        return {"code": "INVÁLIDO", "remaining": 0, "valid": False}


def analisar_saude_cofre(cofre: list[dict]) -> dict:
    """
    Executa auditoria de segurança e calcula a pontuação de resiliência do cofre (0 a 100).
    Critérios com pesos calibrados de segurança:
    - Senhas fracas / baixa entropia (< 60 bits): penalidade proporcional de até 35 pontos.
    - Senhas reutilizadas: penalidade proporcional de até 35 pontos.
    - Ausência de segundo fator (2FA / TOTP): penalidade proporcional de até 25 pontos.
    """
    # Ignora itens na Lixeira e Notas Seguras durante a auditoria de senhas
    ativos = [
        item
        for item in (cofre or [])
        if not item.get("deleted_at") and item.get("type", "login") == "login"
    ]
    total = len(ativos)
    if total == 0:
        return {
            "score": 100,
            "total": 0,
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
            "status_seguranca": "Status: Sem Credenciais",
            "nivel_blindagem": "Status: Sem Credenciais",
            "cor_status": "#10b981",
            "cor_blindagem": "#10b981",
            "resumo": "Nenhuma credencial cadastrada no cofre no momento.",
        }

    fracas_ids = []
    fortes_ids = []
    passwords_map: dict[str, list[str]] = {}
    com_totp_ids = []
    sem_totp_ids = []

    for item in ativos:
        eid = str(item.get("id") or "")
        pwd = str(item.get("senha") or "")
        totp = str(item.get("totp_secret") or "").strip()

        # Análise de entropia (limiar seguro da indústria: 60 bits)
        entropy = calcular_entropia(pwd)
        if entropy["bits"] < 60:
            fracas_ids.append(eid)
        else:
            fortes_ids.append(eid)

        # Segundo fator (2FA / TOTP)
        if totp:
            com_totp_ids.append(eid)
        else:
            sem_totp_ids.append(eid)

        # Mapeamento para detecção de reuso
        if pwd.strip():
            if pwd not in passwords_map:
                passwords_map[pwd] = []
            passwords_map[pwd].append(eid)

    reutilizadas_ids = []
    for pwd, eids in passwords_map.items():
        if len(eids) > 1:
            reutilizadas_ids.extend(eids)
    reutilizadas_ids = list(set(reutilizadas_ids))

    # Cálculo da pontuação calibrada de resiliência (0 a 100)
    fracas_ratio = len(fracas_ids) / total
    reutilizadas_ratio = len(reutilizadas_ids) / total
    totp_ratio = len(com_totp_ids) / total

    # Pesos dos pilares de segurança:
    penalidade_fracas = fracas_ratio * 35.0
    penalidade_reuso = reutilizadas_ratio * 35.0
    penalidade_sem_totp = (1.0 - totp_ratio) * 25.0

    score = round(100.0 - penalidade_fracas - penalidade_reuso - penalidade_sem_totp)
    score = max(5, min(100, score))

    if score >= 90:
        status_seguranca = "Status: Excelente (Alta Resiliência)"
        cor_status = "#10b981"
        resumo = "Seu cofre apresenta alta resiliência criptográfica, senhas exclusivas e ampla cobertura de autenticação multifator."
    elif score >= 75:
        status_seguranca = "Status: Forte (Boa Resiliência)"
        cor_status = "#06b6d4"
        resumo = "Seu cofre possui boa segurança geral, com oportunidades pontuais de melhoria em 2FA ou complexidade."
    elif score >= 50:
        status_seguranca = "Status: Atenção Requerida (Resiliência Moderada)"
        cor_status = "#b89153"
        resumo = "Foram identificadas vulnerabilidades como senhas fracas, reutilizadas ou baixa adoção de autenticação em duas etapas."
    else:
        status_seguranca = "Status: Crítico (Vulnerável)"
        cor_status = "#f43f5e"
        resumo = "Ação imediata recomendada. Existem senhas de baixa entropia ou reutilizadas expondo suas contas a risco de comprometimento."

    return {
        "score": score,
        "total": total,
        "fracas_count": len(fracas_ids),
        "fracas_ids": fracas_ids,
        "reutilizadas_count": len(reutilizadas_ids),
        "reutilizadas_ids": reutilizadas_ids,
        "com_totp_count": len(com_totp_ids),
        "com_totp_ids": com_totp_ids,
        "sem_totp_count": len(sem_totp_ids),
        "sem_totp_ids": sem_totp_ids,
        "fortes_count": len(fortes_ids),
        "fortes_ids": fortes_ids,
        "status_seguranca": status_seguranca,
        "nivel_blindagem": status_seguranca,
        "cor_status": cor_status,
        "cor_blindagem": cor_status,
        "resumo": resumo,
    }


def importar_csv(conteudo_csv: str) -> tuple[list[dict], int]:
    """
    Importa credenciais de um texto CSV, detectando automaticamente formatos comuns:
    - Google Chrome / Edge / Brave (name, url, username, password, note)
    - Bitwarden (folder, favorite, type, name, notes, login_uri, login_username, login_password, login_totp)
    - KeePassXC (Group, Title, Username, Password, URL, Notes, TOTP)
    - Formatos genéricos compatíveis.
    Retorna (lista_de_novos_registros, quantidade_importada).
    """
    if not conteudo_csv or not str(conteudo_csv).strip():
        return [], 0

    # Remove BOM UTF-8 (\ufeff) se presente
    conteudo_csv = str(conteudo_csv).lstrip("\ufeff").strip()
    if not conteudo_csv:
        return [], 0

    f = io.StringIO(conteudo_csv)
    # Usa Sniffer para detectar delimitador (vírgula ou ponto-e-vírgula)
    try:
        sample = conteudo_csv[:2048]
        dialect = csv.Sniffer().sniff(sample, delimiters=";,|\t")
    except Exception:
        dialect = "excel"

    f.seek(0)
    reader = csv.DictReader(f, dialect=dialect)
    if not reader.fieldnames:
        return [], 0

    novos_itens = []
    agora = datetime.now().strftime("%d/%m/%Y %H:%M")

    for row in reader:
        if not isinstance(row, dict):
            continue
        # Cria mapa normalizado de colunas em minúsculas removendo BOM residual
        cols = {
            str(k).lstrip("\ufeff").lower().strip(): (v.strip() if v else "")
            for k, v in row.items()
            if k is not None
        }

        # Reconhecimento do Serviço / Nome
        servico = (
            cols.get("name")
            or cols.get("title")
            or cols.get("serviço")
            or cols.get("servico")
            or cols.get("service")
            or cols.get("group")
            or ""
        )

        # Reconhecimento do Usuário
        usuario = (
            cols.get("login_username")
            or cols.get("username")
            or cols.get("usuário")
            or cols.get("usuario")
            or cols.get("user")
            or cols.get("email")
            or cols.get("login")
            or ""
        )

        # Reconhecimento da Senha
        senha = (
            cols.get("login_password")
            or cols.get("password")
            or cols.get("senha")
            or cols.get("pass")
            or ""
        )

        # Reconhecimento da URL
        url = (
            cols.get("login_uri")
            or cols.get("url")
            or cols.get("website")
            or cols.get("link")
            or ""
        )

        # Reconhecimento de Notas
        notas = (
            cols.get("notes")
            or cols.get("note")
            or cols.get("notas")
            or cols.get("observações")
            or cols.get("observacoes")
            or ""
        )

        # Reconhecimento de TOTP
        totp_secret = (
            cols.get("login_totp")
            or cols.get("totp")
            or cols.get("totp_secret")
            or cols.get("2fa")
            or cols.get("otp")
            or ""
        )

        # Reconhecimento de Categoria / Pasta e Tags
        categoria = (
            cols.get("categoria")
            or cols.get("category")
            or cols.get("folder")
            or cols.get("pasta")
            or "Geral"
        )
        raw_tags = cols.get("tags") or ""
        tags_list = [t.strip() for t in raw_tags.split(",") if t.strip()] if raw_tags else []

        # Reconhecimento de Tipo (login ou note)
        raw_tipo = (cols.get("tipo") or cols.get("type") or "login").lower()
        tipo_item = "note" if raw_tipo in ("note", "nota", "secure_note", "nota segura") else "login"

        # Se for login e não tiver serviço nem senha, ignora; se for nota e não tiver serviço nem notas, ignora
        if tipo_item == "note":
            if not servico and not notas:
                continue
            if not servico:
                servico = "Nota Importada"
        else:
            if not servico and not senha:
                continue
            if not servico:
                servico = url or usuario or "Credencial Importada"

        novos_itens.append({
            "id": uuid.uuid4().hex[:12],
            "type": tipo_item,
            "servico": servico,
            "usuario": usuario,
            "senha": senha,
            "url": url,
            "notas": notas,
            "totp_secret": totp_secret,
            "favorito": cols.get("favorito") in ("1", "true", "sim") or cols.get("favorite") in ("1", "true"),
            "categoria": categoria or "Geral",
            "tags": tags_list,
            "custom_fields": [],
            "password_history": [],
            "deleted_at": "",
            "criado_em": agora,
            "atualizado_em": agora,
        })

    return novos_itens, len(novos_itens)


def exportar_csv(cofre: list[dict]) -> str:
    """
    Gera uma exportação no padrão CSV universal RFC 4180 de todas as credenciais do cofre.
    """
    output = io.StringIO()
    writer = csv.writer(output, quoting=csv.QUOTE_MINIMAL)

    # Cabeçalho
    writer.writerow(["Servico", "Usuario", "Senha", "URL", "Notas", "TOTP_Secret", "Favorito", "Criado_Em", "Categoria", "Tags", "Tipo"])

    for item in cofre:
        if item.get("deleted_at"):
            continue
        tags_str = ", ".join(item.get("tags") or []) if isinstance(item.get("tags"), list) else str(item.get("tags") or "")
        writer.writerow([
            str(item.get("servico") or ""),
            str(item.get("usuario") or ""),
            str(item.get("senha") or ""),
            str(item.get("url") or ""),
            str(item.get("notas") or ""),
            str(item.get("totp_secret") or ""),
            "1" if item.get("favorito") else "0",
            str(item.get("criado_em") or ""),
            str(item.get("categoria") or "Geral"),
            tags_str,
            str(item.get("type") or "login"),
        ])

    return output.getvalue()


DEFAULT_VAULTS = [
    {"id": "default", "name": "Cofre Principal", "file": "vault.enc"},
]


DEFAULT_SETTINGS = {
    "auto_lock_minutes": 5,
    "clipboard_clear_seconds": 15,
    "minimize_to_tray": True,
    "autotype_press_enter": True,
    "autotype_delay_ms": 500,
    "browser_integration_enabled": True,
    "companion_port": 18291,
    "paired_clients": [],
    "view_mode": "list",
    "fetch_favicons": False,
    "auto_check_updates": True,
    "sort_by": "manual",
    "auto_backup_dir": "",
    "last_auto_backup": "",
    "vaults": DEFAULT_VAULTS,
    "active_vault_id": "default",
}


def _normalizar_lista_cofres(raw_vaults: Any) -> list[dict]:
    """Normaliza a lista de cofres registrados garantindo ao menos o cofre padrão."""
    result = []
    seen_ids = set()
    if isinstance(raw_vaults, list):
        for v in raw_vaults:
            if not isinstance(v, dict):
                continue
            vid = re.sub(r"[^a-zA-Z0-9_-]", "", str(v.get("id") or "")).strip()
            vfile = os.path.basename(str(v.get("file") or "").strip())
            vname = str(v.get("name") or "").strip()
            if not vid or not vfile or not vfile.endswith(".enc") or vid in seen_ids:
                continue
            seen_ids.add(vid)
            result.append({
                "id": vid,
                "name": vname or "Cofre",
                "file": vfile,
            })
    if not result:
        result = [dict(DEFAULT_VAULTS[0])]
    return result


def carregar_configuracoes(settings_path: str | None = None) -> dict:
    """
    Carrega as preferências locais do usuário (auto-bloqueio, clipboard, bandeja, auto-type, integração com navegador, etc.).
    Retorna os padrões seguros caso o arquivo não exista ou ocorra erro de leitura.
    """
    path = settings_path or SETTINGS_FILE
    config = dict(DEFAULT_SETTINGS)

    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                dados = json.load(f)
                if isinstance(dados, dict):
                    if "auto_lock_minutes" in dados:
                        try:
                            config["auto_lock_minutes"] = max(0, int(dados["auto_lock_minutes"]))
                        except (ValueError, TypeError):
                            pass
                    if "clipboard_clear_seconds" in dados:
                        try:
                            config["clipboard_clear_seconds"] = max(5, int(dados["clipboard_clear_seconds"]))
                        except (ValueError, TypeError):
                            pass
                    if "minimize_to_tray" in dados:
                        config["minimize_to_tray"] = bool(dados["minimize_to_tray"])
                    if "autotype_press_enter" in dados:
                        config["autotype_press_enter"] = bool(dados["autotype_press_enter"])
                    if "autotype_delay_ms" in dados:
                        try:
                            config["autotype_delay_ms"] = max(200, min(3000, int(dados["autotype_delay_ms"])))
                        except (ValueError, TypeError):
                            pass
                    if "browser_integration_enabled" in dados:
                        config["browser_integration_enabled"] = bool(dados["browser_integration_enabled"])
                    if "companion_port" in dados:
                        try:
                            config["companion_port"] = max(1024, min(65535, int(dados["companion_port"])))
                        except (ValueError, TypeError):
                            pass
                    if "paired_clients" in dados and isinstance(dados["paired_clients"], list):
                        config["paired_clients"] = list(dados["paired_clients"])
                    if "view_mode" in dados and dados["view_mode"] in ("grid", "list"):
                        config["view_mode"] = dados["view_mode"]
                    if "fetch_favicons" in dados:
                        config["fetch_favicons"] = bool(dados["fetch_favicons"])
                    if "auto_check_updates" in dados:
                        config["auto_check_updates"] = bool(dados["auto_check_updates"])
                    if "sort_by" in dados and dados["sort_by"] in ("manual", "name_asc", "name_desc", "recent", "favorites"):
                        config["sort_by"] = dados["sort_by"]
                    if "auto_backup_dir" in dados and isinstance(dados["auto_backup_dir"], str):
                        config["auto_backup_dir"] = dados["auto_backup_dir"].strip()
                    if "last_auto_backup" in dados and isinstance(dados["last_auto_backup"], str):
                        config["last_auto_backup"] = dados["last_auto_backup"].strip()
                    if "vaults" in dados:
                        config["vaults"] = _normalizar_lista_cofres(dados["vaults"])
                    if "active_vault_id" in dados and isinstance(dados["active_vault_id"], str):
                        active_id = dados["active_vault_id"].strip()
                        if any(v["id"] == active_id for v in config["vaults"]):
                            config["active_vault_id"] = active_id
                        else:
                            config["active_vault_id"] = config["vaults"][0]["id"]
        except Exception:
            pass

    if not config.get("vaults"):
        config["vaults"] = [dict(DEFAULT_VAULTS[0])]
    if not any(v["id"] == config.get("active_vault_id") for v in config["vaults"]):
        config["active_vault_id"] = config["vaults"][0]["id"]

    return config


def salvar_configuracoes(novas_configuracoes: dict, settings_path: str | None = None) -> dict:
    """
    Salva as preferências do usuário de forma atômica no arquivo settings.json.
    """
    path = settings_path or SETTINGS_FILE
    config = carregar_configuracoes(path)

    if isinstance(novas_configuracoes, dict):
        if "auto_lock_minutes" in novas_configuracoes:
            try:
                config["auto_lock_minutes"] = max(0, int(novas_configuracoes["auto_lock_minutes"]))
            except (ValueError, TypeError):
                pass
        if "clipboard_clear_seconds" in novas_configuracoes:
            try:
                config["clipboard_clear_seconds"] = max(5, int(novas_configuracoes["clipboard_clear_seconds"]))
            except (ValueError, TypeError):
                pass
        if "minimize_to_tray" in novas_configuracoes:
            config["minimize_to_tray"] = bool(novas_configuracoes["minimize_to_tray"])
        if "autotype_press_enter" in novas_configuracoes:
            config["autotype_press_enter"] = bool(novas_configuracoes["autotype_press_enter"])
        if "autotype_delay_ms" in novas_configuracoes:
            try:
                config["autotype_delay_ms"] = max(200, min(3000, int(novas_configuracoes["autotype_delay_ms"])))
            except (ValueError, TypeError):
                pass
        if "browser_integration_enabled" in novas_configuracoes:
            config["browser_integration_enabled"] = bool(novas_configuracoes["browser_integration_enabled"])
        if "companion_port" in novas_configuracoes:
            try:
                config["companion_port"] = max(1024, min(65535, int(novas_configuracoes["companion_port"])))
            except (ValueError, TypeError):
                pass
        if "paired_clients" in novas_configuracoes and isinstance(novas_configuracoes["paired_clients"], list):
            config["paired_clients"] = list(novas_configuracoes["paired_clients"])
        if "view_mode" in novas_configuracoes and novas_configuracoes["view_mode"] in ("grid", "list"):
            config["view_mode"] = novas_configuracoes["view_mode"]
        if "fetch_favicons" in novas_configuracoes:
            config["fetch_favicons"] = bool(novas_configuracoes["fetch_favicons"])
        if "auto_check_updates" in novas_configuracoes:
            config["auto_check_updates"] = bool(novas_configuracoes["auto_check_updates"])
        if "sort_by" in novas_configuracoes and novas_configuracoes["sort_by"] in ("manual", "name_asc", "name_desc", "recent", "favorites"):
            config["sort_by"] = novas_configuracoes["sort_by"]
        if "auto_backup_dir" in novas_configuracoes and isinstance(novas_configuracoes["auto_backup_dir"], str):
            config["auto_backup_dir"] = novas_configuracoes["auto_backup_dir"].strip()
        if "last_auto_backup" in novas_configuracoes and isinstance(novas_configuracoes["last_auto_backup"], str):
            config["last_auto_backup"] = novas_configuracoes["last_auto_backup"].strip()
        if "vaults" in novas_configuracoes:
            config["vaults"] = _normalizar_lista_cofres(novas_configuracoes["vaults"])
        if "active_vault_id" in novas_configuracoes and isinstance(novas_configuracoes["active_vault_id"], str):
            active_id = novas_configuracoes["active_vault_id"].strip()
            if any(v["id"] == active_id for v in config["vaults"]):
                config["active_vault_id"] = active_id
            else:
                config["active_vault_id"] = config["vaults"][0]["id"]

    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    temp_path = f"{path}.tmp"
    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2, ensure_ascii=False)
    for tentativa in range(5):
        try:
            os.replace(temp_path, path)
            break
        except PermissionError:
            if tentativa == 4:
                raise
            time.sleep(0.05)

    return config


def executar_autotype(
    usuario: str,
    senha: str,
    press_enter: bool = True,
    delay_ms: int = 500,
    keyboard_controller: Any | None = None,
) -> bool:
    """
    Simula a digitação segura do usuário e senha em primeiro plano no aplicativo ativo.
    Usa pynput.keyboard.Controller ou mock injetado para testes unitários isolados.
    """
    import time
    if keyboard_controller is None:
        try:
            from pynput.keyboard import Controller, Key
            kb = Controller()
        except Exception:
            return False
    else:
        from pynput.keyboard import Key
        kb = keyboard_controller

    # Atraso de foco para garantir que a janela de destino esteja ativa
    if delay_ms > 0:
        time.sleep(max(0.05, delay_ms / 1000.0))

    try:
        if usuario:
            kb.type(usuario)
            time.sleep(0.05)

        if usuario and senha:
            kb.tap(Key.tab)
            time.sleep(0.05)

        if senha:
            kb.type(senha)
            time.sleep(0.05)

        if press_enter:
            kb.tap(Key.enter)

        return True
    except Exception:
        return False


def extrair_dominio(url_ou_texto: str | None) -> str:
    """
    Extrai e normaliza o hostname/domínio base a partir de uma URL ou string.
    Remove protocolo, porta, caminho, parâmetros e prefixo 'www.'.
    """
    if not url_ou_texto or not isinstance(url_ou_texto, str):
        return ""

    texto = url_ou_texto.strip().lower()
    if not texto:
        return ""

    # Se não tiver protocolo, adiciona http:// para urlparse processar corretamente
    if not (texto.startswith("http://") or texto.startswith("https://")):
        parsed = urlparse("http://" + texto)
    else:
        parsed = urlparse(texto)

    netloc = parsed.netloc or parsed.path.split("/")[0]
    # Remove porta se presente (ex: localhost:8080 -> localhost)
    if ":" in netloc:
        netloc = netloc.split(":")[0]

    # Remove 'www.' do início
    if netloc.startswith("www."):
        netloc = netloc[4:]

    return netloc.strip()


def casar_dominio(
    url_alvo: str | None,
    url_cadastrada: str | None,
    servico_cadastrado: str = "",
) -> bool:
    """
    Verifica se a URL ativa na aba do navegador corresponde à credencial cadastrada.
    Suporta:
    - Casamento exato de domínio
    - Casamento de subdomínios (ex: accounts.google.com -> google.com)
    - Casamento pelo nome do serviço se a URL cadastrada for vazia
    """
    if not url_alvo:
        return False

    dom_alvo = extrair_dominio(url_alvo)
    if not dom_alvo:
        return False

    # 1. Se houver URL cadastrada, tenta casar pelo domínio
    if url_cadastrada:
        dom_cadastrado = extrair_dominio(url_cadastrada)
        if dom_cadastrado:
            if dom_alvo == dom_cadastrado:
                return True
            # Subdomínio casando com domínio principal (ex: accounts.google.com casando com google.com)
            if dom_alvo.endswith("." + dom_cadastrado):
                return True
            # Domínio cadastrado é subdomínio e alvo é o pai ou vice-versa
            if dom_cadastrado.endswith("." + dom_alvo):
                return True

    # 2. Se a URL cadastrada estiver vazia ou não casou, tenta heurística pelo nome do serviço
    if servico_cadastrado and isinstance(servico_cadastrado, str):
        servico_limpo = re.sub(r"[^a-z0-9]", "", servico_cadastrado.lower())
        if len(servico_limpo) >= 3:
            partes_alvo = dom_alvo.split(".")
            # Se uma das partes do domínio coincidir com o nome do serviço
            if any(servico_limpo == p for p in partes_alvo):
                return True

    return False


def listar_cofres(settings_path: str | None = None, base_dir: str | None = None) -> list[dict]:
    """
    Lista todos os cofres cadastrados com caminho completo, status de existência em disco e indicador de ativo.
    """
    cfg = carregar_configuracoes(settings_path)
    data_dir = base_dir or BASE_DIR
    active_id = cfg.get("active_vault_id", "default")
    cofres = []
    for v in cfg.get("vaults", DEFAULT_VAULTS):
        full_path = os.path.join(data_dir, v["file"])
        cofres.append({
            "id": v["id"],
            "name": v["name"],
            "file": v["file"],
            "path": full_path,
            "exists": os.path.exists(full_path),
            "is_active": v["id"] == active_id,
            "is_default": v["id"] == "default",
        })
    return cofres


def obter_cofre_ativo(settings_path: str | None = None, base_dir: str | None = None) -> dict:
    """Retorna os metadados e o caminho do cofre atualmente selecionado."""
    cofres = listar_cofres(settings_path=settings_path, base_dir=base_dir)
    for c in cofres:
        if c["is_active"]:
            return c
    return cofres[0]


def criar_registro_cofre(
    nome: str,
    settings_path: str | None = None,
    base_dir: str | None = None,
) -> dict:
    """
    Registra um novo cofre secundário no settings.json e retorna seus metadados.
    Não cria o arquivo .enc ainda (quem cria é inicializar_novo_cofre).
    """
    nome_limpo = str(nome or "").strip()
    if not nome_limpo:
        raise ValueError("O nome do cofre não pode ser vazio.")

    cfg = carregar_configuracoes(settings_path)
    vaults = list(cfg.get("vaults", DEFAULT_VAULTS))
    if any(v["name"].lower() == nome_limpo.lower() for v in vaults):
        raise ValueError(f"Já existe um cofre chamado '{nome_limpo}'.")

    vid = f"v_{uuid.uuid4().hex[:8]}"
    vfile = f"vault_{vid}.enc"
    novo = {"id": vid, "name": nome_limpo, "file": vfile}
    vaults.append(novo)
    salvar_configuracoes({"vaults": vaults, "active_vault_id": vid}, settings_path=settings_path)

    data_dir = base_dir or BASE_DIR
    full_path = os.path.join(data_dir, vfile)
    return {
        "id": vid,
        "name": nome_limpo,
        "file": vfile,
        "path": full_path,
        "exists": os.path.exists(full_path),
        "is_active": True,
        "is_default": False,
    }


def definir_cofre_ativo(
    vault_id: str,
    settings_path: str | None = None,
    base_dir: str | None = None,
) -> dict:
    """Define o cofre ativo pelo ID e retorna seus metadados."""
    cfg = carregar_configuracoes(settings_path)
    vaults = list(cfg.get("vaults", DEFAULT_VAULTS))
    alvo = next((v for v in vaults if v["id"] == vault_id), None)
    if not alvo:
        raise ValueError("Cofre não encontrado.")

    salvar_configuracoes({"active_vault_id": vault_id}, settings_path=settings_path)
    return obter_cofre_ativo(settings_path=settings_path, base_dir=base_dir)


def renomear_cofre(
    vault_id: str,
    novo_nome: str,
    settings_path: str | None = None,
) -> dict:
    """Renomeia um cofre existente no settings.json."""
    nome_limpo = str(novo_nome or "").strip()
    if not nome_limpo:
        raise ValueError("O novo nome do cofre não pode ser vazio.")

    cfg = carregar_configuracoes(settings_path)
    vaults = list(cfg.get("vaults", DEFAULT_VAULTS))
    alvo = next((v for v in vaults if v["id"] == vault_id), None)
    if not alvo:
        raise ValueError("Cofre não encontrado.")
    if any(v["id"] != vault_id and v["name"].lower() == nome_limpo.lower() for v in vaults):
        raise ValueError(f"Já existe um cofre chamado '{nome_limpo}'.")

    alvo["name"] = nome_limpo
    salvar_configuracoes({"vaults": vaults}, settings_path=settings_path)
    return dict(alvo)


def excluir_cofre(
    vault_id: str,
    apagar_arquivo: bool = False,
    settings_path: str | None = None,
    base_dir: str | None = None,
) -> dict:
    """
    Remove um cofre secundário do registro (e opcionalmente apaga o arquivo .enc/.bak do disco).
    O cofre padrão ('default') não pode ser excluído.
    """
    if vault_id == "default":
        raise ValueError("O Cofre Principal não pode ser excluído.")

    cfg = carregar_configuracoes(settings_path)
    vaults = list(cfg.get("vaults", DEFAULT_VAULTS))
    alvo = next((v for v in vaults if v["id"] == vault_id), None)
    if not alvo:
        raise ValueError("Cofre não encontrado.")

    restantes = [v for v in vaults if v["id"] != vault_id]
    novo_ativo = cfg.get("active_vault_id", "default")
    if novo_ativo == vault_id:
        novo_ativo = restantes[0]["id"] if restantes else "default"

    salvar_configuracoes({"vaults": restantes, "active_vault_id": novo_ativo}, settings_path=settings_path)

    if apagar_arquivo:
        data_dir = base_dir or BASE_DIR
        for suffix in ("", ".bak"):
            p = os.path.join(data_dir, alvo["file"] + suffix)
            if os.path.exists(p):
                try:
                    os.remove(p)
                except Exception:
                    pass

    return {"removed_id": vault_id, "active_vault_id": novo_ativo}




