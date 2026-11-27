"""
Central — backend do Escritório do Ouvidorzinho.

FastAPI + SQLite (arquivo único, modo WAL).
Sessões server-side (tabela `sessoes`, cookie httpOnly + Secure quando HTTPS
+ SameSite=Lax). Senhas com bcrypt. Sem senha padrão e sem credencial no
repositório: SECRET_KEY, MUSE_API_TOKEN e SETUP_TOKEN vêm de variáveis de
ambiente (arquivo .env, chmod 600 na VPS).
"""

import asyncio
import hashlib
import hmac
import json
import logging
import os
import random
import secrets
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, EmailStr, Field

from setores import SETORES_INICIAIS

logger = logging.getLogger("central")

# ---------------------------------------------------------------------------
# Configuração (variáveis de ambiente)
# ---------------------------------------------------------------------------

SECRET_KEY = os.environ.get("SECRET_KEY", "")
MUSE_API_TOKEN = os.environ.get("MUSE_API_TOKEN", "")
SETUP_TOKEN = os.environ.get("SETUP_TOKEN", "")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
FRONTEND_DIR = Path(
    os.environ.get("FRONTEND_DIR", str(Path(__file__).resolve().parent / ".." / "frontend"))
).resolve()
DATABASE_PATH = Path(os.environ.get("DATABASE_PATH", "/app/data/central.db"))

SESSION_COOKIE = "central_session"
SESSION_DAYS = 7

if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY não definida — configure no .env (veja .env.example).")
if not MUSE_API_TOKEN:
    raise RuntimeError("MUSE_API_TOKEN não definido — configure no .env (veja .env.example).")
if not SETUP_TOKEN:
    raise RuntimeError("SETUP_TOKEN não definido — configure no .env (veja .env.example).")

# ---------------------------------------------------------------------------
# Constantes
# ---------------------------------------------------------------------------

STATUS_MESAS = ("trabalhando", "acompanhando", "aguardando", "precisa_de_voce")
STATUS_PEDIDOS = ("pendente", "em_andamento", "respondido")

# Sala de Reunião: 3 mesas (1, 2, 3). Um pedido de setor ganha uma mesa
# livre quando é criado; a mesa fica ocupada até o usuário ver/encerrar a
# conversa (coluna `visto` do pedido).
MESAS_REUNIAO = (1, 2, 3)

# Dados iniciais das mesas — valores reais de 27/11/2026.
MESAS_INICIAIS = [
    {
        "id": "ouvidorzinho",
        "nome": "Ouvidorzinho",
        "status": "aguardando",
        "tarefa_atual": "Aguardar seu parecer sobre o Rive v2",
        "ultimo_resultado": "Rive v2 validado (15 animações, 0 erros) e Escritório animado entregue — 26/11.",
        "cor": "#8b5cf6",
    },
    {
        "id": "backup",
        "nome": "Backup",
        "status": "precisa_de_voce",
        "tarefa_atual": "Configurar destinos do backup no painel e testar Fazer backup agora",
        "ultimo_resultado": "VPS atualizada (HEAD 32f10bf); timer ouvidesk-backup ativo e primeiro backup automático auto-20261126-201503 gerado — 26/11.",
        "cor": "#d97706",
    },
    {
        "id": "triagem",
        "nome": "Triagem",
        "status": "acompanhando",
        "tarefa_atual": "Triagem automática a cada 30 min e conferência das atrasadas",
        "ultimo_resultado": "Fila só com o e-SIC 0.116/2026, nenhuma ouvidoria nova — 27/11 06:33. "
        "PRs #30 e #32 mergeados em 26/11; atrasadas (métrica Muse): 367 em 27/11 07:08.",
        "cor": "#2563eb",
    },
    {
        "id": "coordenacao",
        "nome": "Coordenação",
        "status": "trabalhando",
        "tarefa_atual": "Atualização diária do Dash e do Escritório",
        "ultimo_resultado": "Refresh de 27/11 07:00 concluído.",
        "cor": "#16a34a",
    },
]

# ---------------------------------------------------------------------------
# Banco de dados (SQLite)
# ---------------------------------------------------------------------------


def agora_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def conectar() -> sqlite3.Connection:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DATABASE_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    """Cria as tabelas (se não existirem), semeia as mesas e cria o admin via env."""
    with conectar() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS usuarios (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                nome TEXT NOT NULL,
                senha_hash TEXT NOT NULL,
                admin INTEGER NOT NULL DEFAULT 0,
                criado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mesas (
                id TEXT PRIMARY KEY,
                nome TEXT NOT NULL,
                status TEXT NOT NULL,
                tarefa_atual TEXT NOT NULL DEFAULT '',
                ultimo_resultado TEXT NOT NULL DEFAULT '',
                cor TEXT NOT NULL DEFAULT '#6b7280'
            );
            CREATE TABLE IF NOT EXISTS permissoes (
                usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
                mesa_id TEXT NOT NULL REFERENCES mesas(id) ON DELETE CASCADE,
                PRIMARY KEY (usuario_id, mesa_id)
            );
            CREATE TABLE IF NOT EXISTS pedidos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mesa_id TEXT NOT NULL REFERENCES mesas(id),
                usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
                texto TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pendente',
                resposta TEXT,
                criado_em TEXT NOT NULL,
                atualizado_em TEXT NOT NULL,
                respondido_em TEXT
            );
            CREATE TABLE IF NOT EXISTS sessoes (
                token TEXT PRIMARY KEY,
                usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
                expira_em TEXT NOT NULL,
                criado_em TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS estado_escritorio (
                chave TEXT PRIMARY KEY,
                valor TEXT NOT NULL
            );
            """
        )
        # Migração leve da coluna `ativo` de usuários (idempotente; roda a
        # cada boot). Bancos criados antes do recurso ganham a coluna com
        # valor padrão 1 (ativo) — nada é apagado.
        _colunas_u = {r[1] for r in conn.execute("PRAGMA table_info(usuarios)").fetchall()}
        if "ativo" not in _colunas_u:
            conn.execute("ALTER TABLE usuarios ADD COLUMN ativo INTEGER NOT NULL DEFAULT 1")
        # Migração leve das colunas da Sala de Reunião em pedidos
        # (idempotente; roda a cada boot). `mesa_reuniao` é a mesa 1, 2 ou 3
        # atribuída ao pedido de setor (NULL = aguardando mesa livre);
        # `visto` marca que o usuário viu/encerrou a conversa — aí a mesa
        # libera. Bancos antigos ganham as colunas vazias — nada é apagado.
        _colunas_p = {r[1] for r in conn.execute("PRAGMA table_info(pedidos)").fetchall()}
        if "mesa_reuniao" not in _colunas_p:
            conn.execute("ALTER TABLE pedidos ADD COLUMN mesa_reuniao INTEGER")
        if "visto" not in _colunas_p:
            conn.execute("ALTER TABLE pedidos ADD COLUMN visto INTEGER NOT NULL DEFAULT 0")
        for mesa in MESAS_INICIAIS:
            conn.execute(
                "INSERT OR IGNORE INTO mesas (id, nome, status, tarefa_atual, ultimo_resultado, cor)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (mesa["id"], mesa["nome"], mesa["status"], mesa["tarefa_atual"],
                 mesa["ultimo_resultado"], mesa["cor"]),
            )
        # Migração leve das colunas de setor (idempotente; roda a cada boot).
        # Bancos criados antes da Sala dos Setores ganham as colunas com os
        # valores padrão (tipo 'principal', zeros) — nada é apagado.
        _colunas = {r[1] for r in conn.execute("PRAGMA table_info(mesas)").fetchall()}
        _novas_colunas = {
            "tipo": "TEXT NOT NULL DEFAULT 'principal'",
            "secretaria_id": "TEXT",
            "secretaria_nome": "TEXT NOT NULL DEFAULT ''",
            "novas_mes": "INTEGER NOT NULL DEFAULT 0",
            "abertas": "INTEGER NOT NULL DEFAULT 0",
            "atrasadas": "INTEGER NOT NULL DEFAULT 0",
            "total_ouvidorias": "INTEGER NOT NULL DEFAULT 0",
            "mensais": "TEXT NOT NULL DEFAULT '{}'",
            # Quando o status mudou pela última vez (fonte da verdade para a
            # fadiga determinística: todas as sessões derivam a energia e o
            # passeio de descanso do mesmo carimbo). Bancos antigos ganham o
            # instante da migração.
            "status_desde": "TEXT",
        }
        for _nome, _ddl in _novas_colunas.items():
            if _nome not in _colunas:
                conn.execute(f"ALTER TABLE mesas ADD COLUMN {_nome} {_ddl}")
        # Mesas antigas sem carimbo ganham o instante da migração; mesas
        # novas já nascem com o carimbo do seed (abaixo, no INSERT).
        conn.execute(
            "UPDATE mesas SET status_desde = ? WHERE status_desde IS NULL", (agora_iso(),)
        )
        # Estado compartilhado do escritório (sujeira/limpeza): nasce limpo
        # no primeiro boot; depois disso só muda por ação ou pelo tempo.
        conn.execute(
            "INSERT OR IGNORE INTO estado_escritorio (chave, valor) VALUES ('sujeira_ultima_limpeza', ?)",
            (agora_iso(),),
        )
        conn.execute(
            "INSERT OR IGNORE INTO estado_escritorio (chave, valor) VALUES ('limpeza_iniciada_em', '')"
        )
        conn.execute(
            "INSERT OR IGNORE INTO estado_escritorio (chave, valor) VALUES ('limpeza_nivel_inicial', '0')"
        )
        conn.execute(
            "INSERT OR IGNORE INTO estado_escritorio (chave, valor) VALUES ('limpeza_duracao_s', '0')"
        )
        conn.execute(
            "INSERT OR IGNORE INTO estado_escritorio (chave, valor) VALUES ('limpeza_rota', '[]')"
        )
        # Seed das 34 mesas de setor (INSERT OR IGNORE: só cria quando a mesa
        # ainda não existe; nunca sobrescreve os números, que a atualização
        # diária mantém frescos via API-ponte).
        for setor in SETORES_INICIAIS:
            conn.execute(
                "INSERT OR IGNORE INTO mesas (id, nome, status, tarefa_atual, ultimo_resultado, cor,"
                " tipo, secretaria_id, secretaria_nome, novas_mes, abertas, atrasadas,"
                " total_ouvidorias, mensais)"
                " VALUES (?, ?, ?, ?, ?, ?, 'setor', ?, ?, ?, ?, ?, ?, ?)",
                (setor["id"], setor["nome"], setor["status"], setor["tarefa_atual"],
                 setor["ultimo_resultado"], setor["cor"], setor["secretaria_id"],
                 setor["secretaria_nome"], setor["novas_mes"], setor["abertas"],
                 setor["atrasadas"], setor["total_ouvidorias"],
                 json.dumps(setor["mensais"], ensure_ascii=False)),
            )
        # Qualquer mesa sem carimbo (ex.: setores semeados agora) ganha o
        # instante deste boot.
        conn.execute(
            "UPDATE mesas SET status_desde = ? WHERE status_desde IS NULL", (agora_iso(),)
        )
        conn.commit()
        criar_admin_via_env(conn)


def criar_admin_via_env(conn: sqlite3.Connection) -> None:
    """Caminho 1 de criação do primeiro admin: via ADMIN_EMAIL/ADMIN_PASSWORD.

    Só cria se ainda não existir nenhum admin. A senha em texto no .env só é
    lida neste primeiro boot; depois disso o hash fica no banco.
    """
    if not ADMIN_EMAIL or not ADMIN_PASSWORD:
        return
    row = conn.execute("SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1").fetchone()
    if row["n"] > 0:
        return
    existente = conn.execute("SELECT id FROM usuarios WHERE email = ?", (ADMIN_EMAIL,)).fetchone()
    if existente:
        conn.execute("UPDATE usuarios SET admin = 1 WHERE id = ?", (existente["id"],))
        logger.info("Usuário %s promovido a admin (via env).", ADMIN_EMAIL)
    else:
        conn.execute(
            "INSERT INTO usuarios (email, nome, senha_hash, admin, criado_em)"
            " VALUES (?, ?, ?, 1, ?)",
            (ADMIN_EMAIL, ADMIN_EMAIL.split("@")[0], hash_senha(ADMIN_PASSWORD), agora_iso()),
        )
        logger.info("Admin inicial criado via env: %s", ADMIN_EMAIL)
    conn.commit()


# ---------------------------------------------------------------------------
# Mesas de setor (Sala dos Setores)
# ---------------------------------------------------------------------------


def precisa_de_ajuda(abertas: int, atrasadas: int) -> bool:
    """Regra de alerta da Sala dos Setores: pilha de folhas alta demais ou
    quase tudo atrasado. A mesma regra vive no frontend (app.js); se mudar
    aqui, mude lá também."""
    if abertas >= 200:
        return True
    return atrasadas >= 10 and atrasadas * 10 >= abertas * 7


def serializar_mesa(row: sqlite3.Row) -> dict:
    """Mesa do banco → JSON da API: `mensais` volta como objeto (no banco é
    texto JSON) e `precisa_ajuda` é derivado dos números atuais."""
    mesa = dict(row)
    try:
        mesa["mensais"] = json.loads(mesa.get("mensais") or "{}")
    except (ValueError, TypeError):
        mesa["mensais"] = {}
    mesa["precisa_ajuda"] = precisa_de_ajuda(
        mesa.get("abertas") or 0, mesa.get("atrasadas") or 0
    )
    return mesa


# ---------------------------------------------------------------------------
# Canal em tempo real (SSE) — publicação de eventos
# ---------------------------------------------------------------------------
# Os endpoints são síncronos (rodam num threadpool) e o SSE é assíncrono:
# a publicação usa o loop do servidor capturado pelo endpoint do stream
# (`call_soon_threadsafe`) para enfileirar sem condição de corrida. O app
# roda com um único worker do uvicorn, então o pub/sub em processo alcança
# todos os navegadores conectados.
_loop: asyncio.AbstractEventLoop | None = None
_assinantes: list[dict] = []


def publicar_evento(
    tipo: str, dados: dict, dono_id: int | None = None, para_todos: bool = False
) -> None:
    """Empurra um evento para os navegadores conectados no SSE.

    Visibilidade: `para_todos` entrega a todos os logados (presença de
    reunião, status de mesa); senão, só ao dono do pedido e aos admins.
    Sem assinantes, não faz nada. Nunca bloqueia o endpoint que publica.
    """
    if not _assinantes or _loop is None:
        return
    evento = {"tipo": tipo, "dados": dados}
    for sub in list(_assinantes):
        if para_todos or sub["admin"] or (dono_id is not None and sub["usuario_id"] == dono_id):
            try:
                _loop.call_soon_threadsafe(sub["queue"].put_nowait, evento)
            except RuntimeError:
                pass


# ---------------------------------------------------------------------------
# Sala de Reunião — atribuição de mesas
# ---------------------------------------------------------------------------


def _reunioes_ativas(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """Pedidos com mesa de reunião atribuída e conversa ainda aberta."""
    return conn.execute(
        "SELECT * FROM pedidos WHERE mesa_reuniao IS NOT NULL AND visto = 0"
        " AND status IN ('pendente', 'respondido')"
    ).fetchall()


def _atribuir_mesas_reuniao(conn: sqlite3.Connection) -> list[dict]:
    """Atribui mesas livres aos pedidos de setor aguardando (mais antigos
    primeiro). Uma mesa só é atribuída quando há mesa livre E o agente e o
    usuário estão livres (sem outra reunião ativa) — um agente e um usuário
    só estão numa reunião por vez. Retorna os pedidos que ganharam mesa."""
    ativas = _reunioes_ativas(conn)
    ocupadas = {r["mesa_reuniao"] for r in ativas}
    agentes_ocupados = {r["mesa_id"] for r in ativas}
    usuarios_ocupados = {r["usuario_id"] for r in ativas}
    livres = [n for n in MESAS_REUNIAO if n not in ocupadas]
    aguardando = conn.execute(
        "SELECT p.* FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
        " WHERE m.tipo = 'setor' AND p.mesa_reuniao IS NULL AND p.visto = 0"
        " AND p.status IN ('pendente', 'respondido')"
        " ORDER BY p.criado_em ASC, p.id ASC"
    ).fetchall()
    atribuidos = []
    for row in aguardando:
        if not livres:
            break
        if row["mesa_id"] in agentes_ocupados or row["usuario_id"] in usuarios_ocupados:
            continue
        n = livres.pop(0)
        conn.execute("UPDATE pedidos SET mesa_reuniao = ? WHERE id = ?", (n, row["id"]))
        agentes_ocupados.add(row["mesa_id"])
        usuarios_ocupados.add(row["usuario_id"])
        atribuidos.append(dict(row, mesa_reuniao=n))
    return atribuidos


def _serializar_pedido(conn: sqlite3.Connection, pedido_id: int) -> dict | None:
    row = conn.execute(
        "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
        " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
        " JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = ?",
        (pedido_id,),
    ).fetchone()
    return dict(row) if row else None


def _presenca_reuniao(pedido: dict) -> dict:
    """Presença na Sala de Reunião (pública entre logados): quem, com qual
    agente, em qual mesa — sem o texto nem a resposta do pedido."""
    return {
        "pedido_id": pedido["id"],
        "mesa_id": pedido["mesa_id"],
        "mesa_nome": pedido.get("mesa_nome"),
        "usuario_id": pedido["usuario_id"],
        "usuario_nome": pedido.get("usuario_nome"),
        "mesa_reuniao": pedido.get("mesa_reuniao"),
        "status": pedido["status"],
        "encerrada": False,
    }


# ---------------------------------------------------------------------------
# Estado compartilhado do escritório (sujeira/limpeza)
# ---------------------------------------------------------------------------
# A sujeira e a faxina são estado do SERVIDOR, não de cada navegador: todas
# as sessões leem o mesmo nível e o mesmo faxineiro, derivados de carimbos
# de tempo — o progresso é uma função pura do instante, então todas as
# telas mostram o mesmo ponto do percurso no mesmo instante.
SUJEIRA_MIN_PARA_CHEIO = 180  # minutos de tempo real para o chão ficar 100% sujo
VELOCIDADE_FAXINA = 1.6  # m/s do faxineiro no percurso (o frontend usa o mesmo valor)

# Percurso canônico da faxina (fixo, nas duas salas): começa e termina na
# entrada sudoeste. O frontend desenha o faxineiro sobre ele.
ROTA_FAXINA = [
    [-9, 6], [-4, 3], [0, 2], [4, 3], [8, 0], [6, -5], [0, -4], [-4, -2],
    [12.95, 2], [20, 0], [28, -3], [36, 2], [40, -4], [34, 6], [24, 5],
    [16, 3], [-9, 6],
]


def _comprimento_rota(rota: list) -> float:
    total = 0.0
    for (x1, z1), (x2, z2) in zip(rota, rota[1:]):
        total += ((x2 - x1) ** 2 + (z2 - z1) ** 2) ** 0.5
    return total


def _ler_estado_escritorio(conn: sqlite3.Connection) -> dict:
    rows = conn.execute("SELECT chave, valor FROM estado_escritorio").fetchall()
    return {r["chave"]: r["valor"] for r in rows}


def _escrever_estado_escritorio(conn: sqlite3.Connection, **valores: str) -> None:
    for chave, valor in valores.items():
        conn.execute(
            "INSERT INTO estado_escritorio (chave, valor) VALUES (?, ?)"
            " ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
            (chave, str(valor)),
        )


def _iso_para_dt(valor: str | None):
    if not valor:
        return None
    try:
        return datetime.fromisoformat(valor)
    except ValueError:
        return None


def _estado_escritorio_atual(
    conn: sqlite3.Connection, agora: datetime | None = None
) -> tuple[dict, bool, bool]:
    """Estado compartilhado do escritório, derivado dos carimbos do servidor.

    Chamar com a conexão já em BEGIN IMMEDIATE (a escrita aqui é atômica:
    duas leituras simultâneas não iniciam duas faxinas).

    - Sujeira: cresce 0→100 em SUJEIRA_MIN_PARA_CHEIO minutos desde a
      última limpeza; durante a faxina, cai do nível inicial até 0; depois
      da faxina, recomeça do zero.
    - Faxina: quando o nível chega a 100, começa sozinha (idempotente); a
      duração é o comprimento do percurso / velocidade.
    - A finalização (faxina terminou) acontece aqui, na leitura: a última
      limpeza passa a ser o fim da faxina e a faxina some do estado.

    Retorna (estado, iniciou, concluiu). O estado traz `servidor_agora`
    para o cliente compensar o relógio.
    """
    agora = agora or datetime.now(timezone.utc)
    estado = _ler_estado_escritorio(conn)
    ultima = _iso_para_dt(estado.get("sujeira_ultima_limpeza")) or agora
    iniciada = _iso_para_dt(estado.get("limpeza_iniciada_em") or None)
    nivel_inicial = float(estado.get("limpeza_nivel_inicial") or 0)
    duracao = float(estado.get("limpeza_duracao_s") or 0)
    rota = json.loads(estado.get("limpeza_rota") or "[]")
    iniciou = False
    concluiu = False
    if iniciada is not None:
        fim = iniciada + timedelta(seconds=duracao)
        if agora >= fim:
            # Faxina terminou: o chão recomeça limpo a partir do fim dela.
            _escrever_estado_escritorio(
                conn,
                sujeira_ultima_limpeza=fim.isoformat(timespec="seconds"),
                limpeza_iniciada_em="",
                limpeza_nivel_inicial="0",
                limpeza_duracao_s="0",
                limpeza_rota="[]",
            )
            conn.commit()
            concluiu = True
            ultima = fim
            iniciada = None
            rota = []
    if iniciada is None:
        minutos = (agora - ultima).total_seconds() / 60
        nivel = min(100.0, minutos / SUJEIRA_MIN_PARA_CHEIO * 100)
        if nivel >= 100:
            # Sujeira em 100%: a faxina vai sozinha (idempotente).
            nivel_inicial = 100.0
            duracao = _comprimento_rota(ROTA_FAXINA) / VELOCIDADE_FAXINA
            _escrever_estado_escritorio(
                conn,
                limpeza_iniciada_em=agora.isoformat(timespec="seconds"),
                limpeza_nivel_inicial="100",
                limpeza_duracao_s=str(duracao),
                limpeza_rota=json.dumps(ROTA_FAXINA, ensure_ascii=False),
            )
            conn.commit()
            iniciou = True
            iniciada = agora
            rota = [list(p) for p in ROTA_FAXINA]
    else:
        decorrido = (agora - iniciada).total_seconds()
        progresso = min(1.0, decorrido / duracao) if duracao > 0 else 1.0
        nivel = nivel_inicial * (1 - progresso)
    faxina = None
    if iniciada is not None:
        faxina = {
            "iniciada_em": iniciada.isoformat(timespec="seconds"),
            "duracao_s": duracao,
            "nivel_inicial": nivel_inicial,
            "rota": rota,
            "velocidade": VELOCIDADE_FAXINA,
        }
    return (
        {
            "sujeira_nivel": round(nivel, 2),
            "sujeira_ultima_limpeza": ultima.isoformat(timespec="seconds"),
            "limpeza": faxina,
            "servidor_agora": agora.isoformat(timespec="seconds"),
        },
        iniciou,
        concluiu,
    )


def _iniciar_limpeza(
    conn: sqlite3.Connection, agora: datetime | None = None
) -> tuple[dict, bool, bool]:
    """Inicia a faxina se nenhuma estiver em curso (idempotente: se já há
    uma ativa, devolve o estado atual sem reiniciar). Chamar com a conexão
    já em BEGIN IMMEDIATE."""
    agora = agora or datetime.now(timezone.utc)
    estado = _ler_estado_escritorio(conn)
    iniciada = _iso_para_dt(estado.get("limpeza_iniciada_em") or None)
    if iniciada is not None:
        return _estado_escritorio_atual(conn, agora)
    minutos = (agora - (_iso_para_dt(estado.get("sujeira_ultima_limpeza")) or agora)).total_seconds() / 60
    nivel_inicial = min(100.0, minutos / SUJEIRA_MIN_PARA_CHEIO * 100)
    duracao = _comprimento_rota(ROTA_FAXINA) / VELOCIDADE_FAXINA
    _escrever_estado_escritorio(
        conn,
        limpeza_iniciada_em=agora.isoformat(timespec="seconds"),
        limpeza_nivel_inicial=str(nivel_inicial),
        limpeza_duracao_s=str(duracao),
        limpeza_rota=json.dumps(ROTA_FAXINA, ensure_ascii=False),
    )
    conn.commit()
    estado_atual, _iniciou, concluiu = _estado_escritorio_atual(conn, agora)
    return estado_atual, True, concluiu


# ---------------------------------------------------------------------------
# Rotina do café — bebedouro e mesa de café (determinística/compartilhada)
# ---------------------------------------------------------------------------
# A rotina NÃO é sorteada por navegador: é uma função pura do relógio do
# servidor (faixas de 10 minutos) + das mesas e das reuniões ativas. Todas
# as sessões recebem as mesmas visitas, nos mesmos instantes, pela mesma
# API — o frontend só desenha a posição a partir dos carimbos.
# Pontos (as mesmas coordenadas vivem no frontend, em PONTOS_CAFE):
#   café: serviço em [10.2, 1.4], fila em [8.9, 1.4]
#   bebedouro: serviço em [10.9, 3.6], fila em [9.7, 3.6]
ROTINA_CAFE_SLOT_S = 600  # cada sorteio vale 10 minutos
ROTINA_CAFE_BEBIDA_S = 25  # segundos bebendo/tomando café
ROTINA_CAFE_MAX_POR_SLOT = 2  # nunca tira mais de 2 da mesa ao mesmo tempo


def _ordenar_fila(visitas: list[dict]) -> list[dict]:
    """Aplica a regra de espera: cada ponto atende UM agente por vez. Se
    dois chegam ao mesmo ponto com a bebida sobreposta, o segundo ESPERA
    na fila (t_bebida_inicio adiado para o fim da bebida do primeiro).
    Entrada/saída com datetimes; devolve ordenado por t_chegada."""
    por_ponto: dict[str, list[dict]] = {}
    for v in visitas:
        por_ponto.setdefault(v["ponto"], []).append(v)
    for ponto, lista in por_ponto.items():
        lista.sort(key=lambda v: (v["t_chegada"], v["mesa_id"]))
        livre_em = None
        for v in lista:
            if livre_em is not None and v["t_bebida_inicio"] < livre_em:
                v["t_bebida_inicio"] = livre_em
                v["t_bebida_fim"] = livre_em + timedelta(seconds=ROTINA_CAFE_BEBIDA_S)
                v["espera"] = True
            livre_em = v["t_bebida_fim"]
    return sorted(visitas, key=lambda v: (v["t_chegada"], v["mesa_id"]))


def _rotina_cafe_slot(conn: sqlite3.Connection, slot: int) -> list[dict]:
    """Visitas de uma faixa de 10 minutos (slot = nº da faixa desde a época
    Unix). Determinístico: mesmo slot, mesmas mesas, mesmas visitas."""
    inicio = datetime.fromtimestamp(slot * ROTINA_CAFE_SLOT_S, tz=timezone.utc)
    semente = int.from_bytes(
        hashlib.sha256(f"rotina-cafe:{slot}".encode()).digest()[:8], "big"
    )
    rng = random.Random(semente)
    ativas = _reunioes_ativas(conn)
    em_reuniao = {r["mesa_id"] for r in ativas}
    candidatas = [
        r["id"]
        for r in conn.execute(
            "SELECT id FROM mesas WHERE status IN ('trabalhando', 'acompanhando')"
            " ORDER BY id"
        ).fetchall()
        if r["id"] not in em_reuniao
    ]
    if not candidatas:
        return []
    n = rng.choice([0, 1, 1, 2])
    escolhidas = rng.sample(candidatas, min(n, len(candidatas)))
    visitas = []
    for mesa_id in escolhidas:
        chegada = inicio + timedelta(seconds=rng.randint(30, 420))
        visitas.append(
            {
                "mesa_id": mesa_id,
                "ponto": rng.choice(["cafe", "bebedouro"]),
                "t_chegada": chegada,
                "t_bebida_inicio": chegada,
                "t_bebida_fim": chegada + timedelta(seconds=ROTINA_CAFE_BEBIDA_S),
                "espera": False,
            }
        )
    return _ordenar_fila(visitas)


def _rotina_cafe(conn: sqlite3.Connection, agora: datetime | None = None) -> dict:
    """Visitas da faixa atual + da próxima (para o cliente atravessar a
    virada da faixa sem ficar sem rotina). Carimbos em ISO UTC."""
    agora = agora or datetime.now(timezone.utc)
    slot = int(agora.timestamp()) // ROTINA_CAFE_SLOT_S
    visitas = _rotina_cafe_slot(conn, slot) + _rotina_cafe_slot(conn, slot + 1)

    def serializar(v: dict) -> dict:
        return {
            "mesa_id": v["mesa_id"],
            "ponto": v["ponto"],
            "t_chegada": v["t_chegada"].isoformat(timespec="seconds"),
            "t_bebida_inicio": v["t_bebida_inicio"].isoformat(timespec="seconds"),
            "t_bebida_fim": v["t_bebida_fim"].isoformat(timespec="seconds"),
            "espera": bool(v.get("espera")),
        }

    return {
        "visitas": [serializar(v) for v in visitas],
        "servidor_agora": agora.isoformat(timespec="seconds"),
    }


# ---------------------------------------------------------------------------
# Senhas e sessões
# ---------------------------------------------------------------------------


def hash_senha(senha: str) -> str:
    if len(senha.encode("utf-8")) > 72:
        raise ValueError("A senha deve ter no máximo 72 bytes (limite do bcrypt).")
    return bcrypt.hashpw(senha.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verificar_senha(senha: str, senha_hash: str) -> bool:
    try:
        return bcrypt.checkpw(senha.encode("utf-8"), senha_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def criar_sessao(usuario_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expira = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat(timespec="seconds")
    with conectar() as conn:
        conn.execute(
            "INSERT INTO sessoes (token, usuario_id, expira_em, criado_em) VALUES (?, ?, ?, ?)",
            (token, usuario_id, expira, agora_iso()),
        )
        conn.commit()
    return token


def buscar_usuario_por_token(token: str | None) -> dict | None:
    if not token:
        return None
    with conectar() as conn:
        row = conn.execute(
            "SELECT u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id"
            " WHERE s.token = ? AND s.expira_em > ? AND u.ativo = 1",
            (token, agora_iso()),
        ).fetchone()
    return dict(row) if row else None


def encerrar_sessao(token: str | None) -> None:
    if not token:
        return
    with conectar() as conn:
        conn.execute("DELETE FROM sessoes WHERE token = ?", (token,))
        conn.commit()


def tem_permissao(usuario: dict, mesa_id: str) -> bool:
    if usuario["admin"]:
        return True
    with conectar() as conn:
        row = conn.execute(
            "SELECT 1 FROM permissoes WHERE usuario_id = ? AND mesa_id = ?",
            (usuario["id"], mesa_id),
        ).fetchone()
    return row is not None


def usuario_publico(usuario: dict) -> dict:
    return {"id": usuario["id"], "email": usuario["email"],
            "nome": usuario["nome"], "admin": bool(usuario["admin"]),
            "ativo": bool(usuario.get("ativo", 1))}


# ---------------------------------------------------------------------------
# Modelos de entrada (Pydantic)
# ---------------------------------------------------------------------------


class LoginIn(BaseModel):
    email: EmailStr
    senha: str = Field(min_length=1)


class PedidoIn(BaseModel):
    texto: str = Field(min_length=1, max_length=5000)


class UsuarioIn(BaseModel):
    email: EmailStr
    nome: str = Field(min_length=1, max_length=120)
    senha: str = Field(min_length=6)
    admin: bool = False
    ativo: bool = True
    mesas: list[str] = Field(default_factory=list)
    # Formato alternativo que o frontend envia: {mesa_id: bool}.
    permissoes: dict[str, bool] | None = None


class UsuarioPatch(BaseModel):
    nome: str | None = Field(default=None, min_length=1, max_length=120)
    admin: bool | None = None
    ativo: bool | None = None
    mesas: list[str] | None = None
    permissoes: dict[str, bool] | None = None


class ResetSenhaIn(BaseModel):
    # O frontend envia `nova_senha`; a API também aceita `senha`.
    senha: str | None = Field(default=None, min_length=6)
    nova_senha: str | None = Field(default=None, min_length=6)


def mesas_efetivas(
    mesas: list[str] | None, permissoes: dict[str, bool] | None
) -> list[str] | None:
    """Resolve os dois formatos de permissão por mesa.

    A API aceita `mesas: [ids]` e o frontend envia
    `permissoes: {mesa_id: bool}`. Quando os dois vêm, `mesas` vence.
    Retorna None quando nenhum dos dois foi informado.
    """
    if mesas:
        return mesas
    if permissoes is not None:
        return [mid for mid, ok in permissoes.items() if ok]
    return None


class MesaPatch(BaseModel):
    status: str | None = None
    tarefa_atual: str | None = None
    ultimo_resultado: str | None = None
    # Números do setor (Sala dos Setores). A API-ponte usa estes campos para
    # a atualização diária manter os números frescos; o admin também pode.
    novas_mes: int | None = Field(default=None, ge=0)
    abertas: int | None = Field(default=None, ge=0)
    atrasadas: int | None = Field(default=None, ge=0)
    total_ouvidorias: int | None = Field(default=None, ge=0)
    # Mensais: {"ago": n, "set": n, "out": n, "nov": n} — mescla com os
    # meses já guardados, não apaga os não informados.
    mensais: dict[str, int] | None = None


class ResponderIn(BaseModel):
    resposta: str = Field(min_length=1, max_length=20000)


class SetupIn(BaseModel):
    email: EmailStr
    senha: str = Field(min_length=6)
    nome: str | None = Field(default=None, max_length=120)


# ---------------------------------------------------------------------------
# App e dependências
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    if not (FRONTEND_DIR / "index.html").exists():
        logger.warning(
            "Frontend não encontrado em %s — servindo só a API. "
            "O app sobe mesmo assim; coloque o build do frontend nesse diretório.",
            FRONTEND_DIR,
        )
    yield


app = FastAPI(title="Central — Escritório do Ouvidorzinho", version="1.0.0", lifespan=lifespan)


def get_usuario_atual(request: Request) -> dict:
    usuario = buscar_usuario_por_token(request.cookies.get(SESSION_COOKIE))
    if not usuario:
        raise HTTPException(status_code=401, detail="Não autenticado.")
    return usuario


def get_admin(request: Request) -> dict:
    usuario = get_usuario_atual(request)
    if not usuario["admin"]:
        raise HTTPException(status_code=403, detail="Acesso restrito a administradores.")
    return usuario


def verificar_token_muse(authorization: str | None = Header(default=None)) -> None:
    """API-ponte do Muse: sem token → 401; token errado → 403."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Token do Muse ausente.")
    token = authorization[len("Bearer "):].strip()
    if not hmac.compare_digest(token, MUSE_API_TOKEN):
        raise HTTPException(status_code=403, detail="Token do Muse inválido.")


def _set_cookie_sessao(response: Response, request: Request, token: str) -> None:
    # Secure só quando a requisição chegou por HTTPS (atrás do Caddy, com
    # X-Forwarded-Proto, o scheme já é https; localmente é http).
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 24 * 3600,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="lax",
        path="/",
    )


def _validar_status_mesa(status: str | None) -> None:
    if status is not None and status not in STATUS_MESAS:
        raise HTTPException(
            status_code=422,
            detail=f"status inválido. Válidos: {', '.join(STATUS_MESAS)}.",
        )


def _buscar_mesa(mesa_id: str) -> dict:
    with conectar() as conn:
        row = conn.execute("SELECT * FROM mesas WHERE id = ?", (mesa_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Mesa não encontrada.")
    return serializar_mesa(row)


def _aplicar_patch_mesa(mesa_id: str, dados: MesaPatch) -> dict:
    """PATCH de mesa compartilhado pelo admin e pela API-ponte do Muse.

    Valida o status e os números do setor; `mensais` é mesclado com os
    meses já guardados (não apaga os não informados). Quando o status, a
    tarefa ou o último resultado mudam de verdade, o evento `mesa_atualizada`
    vai para o SSE (a atualização diária de números não dispara evento).
    """
    antes = _buscar_mesa(mesa_id)
    _validar_status_mesa(dados.status)
    if dados.mensais is not None:
        for chave, valor in dados.mensais.items():
            if not isinstance(valor, int) or valor < 0:
                raise HTTPException(
                    status_code=422,
                    detail="mensais deve ter só meses com valores inteiros >= 0.",
                )
    campos, valores = [], []
    if dados.status is not None:
        campos.append("status = ?")
        valores.append(dados.status)
        # O status mudou de verdade: o carimbo reinicia o ciclo da fadiga
        # determinística (todas as sessões derivam dele).
        if dados.status != antes.get("status"):
            campos.append("status_desde = ?")
            valores.append(agora_iso())
    if dados.tarefa_atual is not None:
        campos.append("tarefa_atual = ?")
        valores.append(dados.tarefa_atual)
    if dados.ultimo_resultado is not None:
        campos.append("ultimo_resultado = ?")
        valores.append(dados.ultimo_resultado)
    if dados.novas_mes is not None:
        campos.append("novas_mes = ?")
        valores.append(dados.novas_mes)
    if dados.abertas is not None:
        campos.append("abertas = ?")
        valores.append(dados.abertas)
    if dados.atrasadas is not None:
        campos.append("atrasadas = ?")
        valores.append(dados.atrasadas)
    if dados.total_ouvidorias is not None:
        campos.append("total_ouvidorias = ?")
        valores.append(dados.total_ouvidorias)
    if dados.mensais is not None:
        atuais = _buscar_mesa(mesa_id)["mensais"] or {}
        atuais.update(dados.mensais)
        campos.append("mensais = ?")
        valores.append(json.dumps(atuais, ensure_ascii=False))
    if campos:
        valores.append(mesa_id)
        with conectar() as conn:
            conn.execute(f"UPDATE mesas SET {', '.join(campos)} WHERE id = ?", valores)
            conn.commit()
    depois = _buscar_mesa(mesa_id)
    mudou = (
        (dados.status is not None and dados.status != antes.get("status"))
        or (dados.tarefa_atual is not None and dados.tarefa_atual != antes.get("tarefa_atual"))
        or (dados.ultimo_resultado is not None and dados.ultimo_resultado != antes.get("ultimo_resultado"))
    )
    if mudou:
        publicar_evento("mesa_atualizada", depois, para_todos=True)
    return depois


# ---------------------------------------------------------------------------
# Auth (cookie de sessão)
# ---------------------------------------------------------------------------


@app.post("/api/auth/login")
def login(dados: LoginIn, request: Request, response: Response):
    with conectar() as conn:
        row = conn.execute(
            "SELECT * FROM usuarios WHERE email = ?", (dados.email.lower(),)
        ).fetchone()
    if not row or not verificar_senha(dados.senha, row["senha_hash"]):
        raise HTTPException(status_code=401, detail="E-mail ou senha inválidos.")
    if not row["ativo"]:
        raise HTTPException(
            status_code=401, detail="Conta desativada. Fale com o administrador."
        )
    token = criar_sessao(row["id"])
    _set_cookie_sessao(response, request, token)
    return {"user": usuario_publico(dict(row))}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    encerrar_sessao(request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/auth/me")
def me(usuario: dict = Depends(get_usuario_atual)):
    return {"user": usuario_publico(usuario)}


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Mesas e pedidos (login obrigatório)
# ---------------------------------------------------------------------------


@app.get("/api/mesas")
def listar_mesas(usuario: dict = Depends(get_usuario_atual)):
    with conectar() as conn:
        rows = conn.execute("SELECT * FROM mesas ORDER BY id").fetchall()
    return [
        {**serializar_mesa(r), "pode_pedir": tem_permissao(usuario, r["id"])} for r in rows
    ]


@app.get("/api/mesas/{mesa_id}")
def obter_mesa(mesa_id: str, usuario: dict = Depends(get_usuario_atual)):
    mesa = _buscar_mesa(mesa_id)
    mesa["pode_pedir"] = tem_permissao(usuario, mesa_id)
    return mesa


@app.get("/api/usuarios-cena")
def usuarios_cena(usuario: dict = Depends(get_usuario_atual)):
    """Só id e nome dos usuários ativos, para desenhar os personagens na
    cena. Nunca devolve e-mail nem senha."""
    with conectar() as conn:
        rows = conn.execute(
            "SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome"
        ).fetchall()
    return [{"id": r["id"], "nome": r["nome"]} for r in rows]


@app.get("/api/estado-escritorio")
def estado_escritorio(usuario: dict = Depends(get_usuario_atual)):
    """Estado compartilhado do escritório: nível de sujeira e faxina em
    curso, derivados dos carimbos do servidor. Igual para todas as
    sessões (o nível e o faxineiro não vivem mais no navegador)."""
    with conectar() as conn:
        conn.execute("BEGIN IMMEDIATE")
        estado, iniciou, concluiu = _estado_escritorio_atual(conn)
        conn.commit()
    if iniciou:
        publicar_evento("limpeza_iniciada", estado["limpeza"], para_todos=True)
    if concluiu:
        publicar_evento(
            "limpeza_concluida", {"sujeira_nivel": estado["sujeira_nivel"]}, para_todos=True
        )
    return estado


@app.post("/api/limpeza/iniciar")
def iniciar_limpeza(usuario: dict = Depends(get_usuario_atual)):
    """Dispara a faxina (botão "Chamar limpeza"). Idempotente: se já há
    uma faxina em curso, devolve o estado atual sem reiniciar."""
    with conectar() as conn:
        conn.execute("BEGIN IMMEDIATE")
        estado, iniciou, concluiu = _iniciar_limpeza(conn)
        conn.commit()
    if iniciou:
        publicar_evento("limpeza_iniciada", estado["limpeza"], para_todos=True)
    if concluiu:
        publicar_evento(
            "limpeza_concluida", {"sujeira_nivel": estado["sujeira_nivel"]}, para_todos=True
        )
    return estado


@app.get("/api/rotina-cafe")
def rotina_cafe(usuario: dict = Depends(get_usuario_atual)):
    """Rotina do café (bebedouro e mesa de café): visitas da faixa atual +
    da próxima, sorteadas pelo relógio do servidor. Idêntica para todas
    as sessões — o frontend só desenha a posição a partir dos carimbos."""
    with conectar() as conn:
        return _rotina_cafe(conn)


@app.get("/api/pedidos")
def listar_pedidos(
    mesa_id: str | None = None, usuario: dict = Depends(get_usuario_atual)
):
    sql = (
        "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
        " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
        " JOIN usuarios u ON u.id = p.usuario_id"
    )
    params: list = []
    filtros = []
    if mesa_id:
        filtros.append("p.mesa_id = ?")
        params.append(mesa_id)
    if not usuario["admin"]:
        filtros.append("p.usuario_id = ?")
        params.append(usuario["id"])
    if filtros:
        sql += " WHERE " + " AND ".join(filtros)
    sql += " ORDER BY p.criado_em DESC, p.id DESC"
    with conectar() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/reunioes")
def listar_reunioes(usuario: dict = Depends(get_usuario_atual)):
    """Reuniões na Sala de Reunião: as ativas (com mesa atribuída) e os
    pedidos de setor aguardando mesa livre. Visível a todos os logados
    (presença); o texto e a resposta só aparecem para o dono ou admin.
    Pedidos aguardando trazem o motivo (sem mesa livre, agente ocupado
    ou usuário ocupado)."""
    with conectar() as conn:
        rows = conn.execute(
            "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
            " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
            " JOIN usuarios u ON u.id = p.usuario_id"
            " WHERE m.tipo = 'setor' AND p.visto = 0"
            " AND p.status IN ('pendente', 'respondido')"
            " ORDER BY p.criado_em, p.id"
        ).fetchall()
        ativas = _reunioes_ativas(conn)
    mesas_livres = len(MESAS_REUNIAO) - len(ativas)
    agentes_ocupados = {r["mesa_id"] for r in ativas}
    usuarios_ocupados = {r["usuario_id"] for r in ativas}
    saida = []
    for r in rows:
        d = dict(r)
        if d["mesa_reuniao"] is None:
            d["mesas_livres"] = mesas_livres
            d["agente_ocupado"] = d["mesa_id"] in agentes_ocupados
            d["usuario_ocupado"] = d["usuario_id"] in usuarios_ocupados
        if not usuario["admin"] and d["usuario_id"] != usuario["id"]:
            d.pop("texto", None)
            d.pop("resposta", None)
        saida.append(d)
    return saida


@app.post("/api/mesas/{mesa_id}/pedidos", status_code=201)
def criar_pedido(mesa_id: str, dados: PedidoIn, usuario: dict = Depends(get_usuario_atual)):
    mesa = _buscar_mesa(mesa_id)
    if not tem_permissao(usuario, mesa_id):
        raise HTTPException(
            status_code=403, detail="Você não tem permissão para pedir nesta mesa."
        )
    agora = agora_iso()
    with conectar() as conn:
        cur = conn.execute(
            "INSERT INTO pedidos (mesa_id, usuario_id, texto, status, criado_em, atualizado_em)"
            " VALUES (?, ?, ?, 'pendente', ?, ?)",
            (mesa_id, usuario["id"], dados.texto.strip(), agora, agora),
        )
        pedido_id = cur.lastrowid
        # Só as 4 mesas principais vão trabalhar com o pedido: a mesa vai
        # para "trabalhando" e o bonequinho volta para a mesa e digita (o
        # frontend reage ao status). As mesas de setor NÃO mudam de status
        # com o pedido — elas vão para a Sala de Reunião: o pedido ganha
        # uma mesa livre (1, 2 ou 3) quando há mesa livre e o agente e o
        # usuário estão livres; se não há, fica aguardando (mesa_reuniao
        # NULL) e o agente continua na sua mesa.
        if mesa.get("tipo") == "principal":
            resumo = dados.texto.strip()
            if len(resumo) > 120:
                resumo = resumo[:117] + "..."
            if mesa.get("status") == "trabalhando":
                conn.execute(
                    "UPDATE mesas SET tarefa_atual = ? WHERE id = ?",
                    (f"Atender pedido: {resumo}", mesa_id),
                )
            else:
                # O status mudou: reinicia o carimbo da fadiga.
                conn.execute(
                    "UPDATE mesas SET status = 'trabalhando', tarefa_atual = ?, status_desde = ? WHERE id = ?",
                    (f"Atender pedido: {resumo}", agora, mesa_id),
                )
        elif mesa.get("tipo") == "setor":
            _atribuir_mesas_reuniao(conn)
        conn.commit()
        row = conn.execute(
            "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
            " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
            " JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = ?",
            (pedido_id,),
        ).fetchone()
    pedido = dict(row)
    if mesa.get("tipo") == "principal":
        publicar_evento("mesa_atualizada", _buscar_mesa(mesa_id), para_todos=True)
    publicar_evento("pedido_criado", pedido, dono_id=usuario["id"])
    if mesa.get("tipo") == "setor":
        publicar_evento("reuniao_atualizada", _presenca_reuniao(pedido), para_todos=True)
    return pedido


@app.post("/api/pedidos/{pedido_id}/visto")
def marcar_pedido_visto(pedido_id: int, usuario: dict = Depends(get_usuario_atual)):
    """Marca a conversa como vista (o usuário fechou o diálogo da
    reunião): a mesa de reunião libera, o agente volta para a sua mesa e
    o usuário para a Sala de Descanso. Só o dono do pedido ou um admin.
    Ao liberar, o próximo pedido aguardando ganha a mesa."""
    with conectar() as conn:
        row = conn.execute(
            "SELECT p.*, m.tipo AS mesa_tipo FROM pedidos p"
            " JOIN mesas m ON m.id = p.mesa_id WHERE p.id = ?",
            (pedido_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Pedido não encontrado.")
        if not usuario["admin"] and row["usuario_id"] != usuario["id"]:
            raise HTTPException(
                status_code=403,
                detail="Só quem pediu (ou um admin) pode encerrar a conversa.",
            )
        if row["mesa_tipo"] != "setor":
            raise HTTPException(
                status_code=400, detail="Só pedidos de setor usam a Sala de Reunião."
            )
        agora = agora_iso()
        conn.execute(
            "UPDATE pedidos SET visto = 1, atualizado_em = ? WHERE id = ?",
            (agora, pedido_id),
        )
        ganharam = _atribuir_mesas_reuniao(conn)
        conn.commit()
        atualizado = conn.execute(
            "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
            " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
            " JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = ?",
            (pedido_id,),
        ).fetchone()
        ganharam_serializados = [
            s for s in (_serializar_pedido(conn, g["id"]) for g in ganharam) if s
        ]
    encerrado = dict(atualizado)
    if row["mesa_reuniao"] is not None:
        # A reunião existia: todas as sessões veem os personagens voltando.
        publicar_evento(
            "reuniao_atualizada",
            {
                "pedido_id": encerrado["id"],
                "mesa_id": encerrado["mesa_id"],
                "mesa_nome": encerrado.get("mesa_nome"),
                "usuario_id": encerrado["usuario_id"],
                "usuario_nome": encerrado.get("usuario_nome"),
                "mesa_reuniao": row["mesa_reuniao"],
                "status": encerrado["status"],
                "encerrada": True,
                "visto_em": agora,
            },
            para_todos=True,
        )
    for g in ganharam_serializados:
        publicar_evento("reuniao_atualizada", _presenca_reuniao(g), para_todos=True)
    return encerrado


@app.get("/api/pedidos/stream")
async def stream_pedidos(request: Request, usuario: dict = Depends(get_usuario_atual)):
    """Canal em tempo real (SSE): empurra os eventos do escritório para o
    navegador no instante em que acontecem. Autenticado pela sessão
    (mesmo cookie do login). Eventos de conteúdo de pedido vão só ao
    dono e aos admins; eventos de estado do escritório (mesa, reunião,
    limpeza, usuários) vão a todas as sessões logadas."""
    global _loop
    _loop = asyncio.get_running_loop()
    fila: asyncio.Queue = asyncio.Queue(maxsize=100)
    inscrito = {
        "queue": fila,
        "usuario_id": usuario["id"],
        "admin": bool(usuario.get("admin")),
    }
    _assinantes.append(inscrito)
    logger.info("SSE conectado: usuário %s", usuario["id"])

    async def gerador():
        try:
            yield ": conectado\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    evento = await asyncio.wait_for(fila.get(), timeout=20)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
                    continue
                payload = json.dumps(evento["dados"], ensure_ascii=False)
                yield f"event: {evento['tipo']}\ndata: {payload}\n\n"
        finally:
            try:
                _assinantes.remove(inscrito)
            except ValueError:
                pass
            logger.info("SSE desconectado: usuário %s", usuario["id"])

    return StreamingResponse(
        gerador(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ---------------------------------------------------------------------------
# Admin (só admin=true)
# ---------------------------------------------------------------------------


@app.get("/api/admin/usuarios")
def listar_usuarios(admin: dict = Depends(get_admin)):
    with conectar() as conn:
        rows = conn.execute(
            "SELECT id, email, nome, admin, ativo, criado_em FROM usuarios ORDER BY nome"
        ).fetchall()
        usuarios = [dict(r) for r in rows]
        for u in usuarios:
            u["ativo"] = bool(u["ativo"])
            perms = conn.execute(
                "SELECT mesa_id FROM permissoes WHERE usuario_id = ?", (u["id"],)
            ).fetchall()
            u["mesas"] = [p["mesa_id"] for p in perms]
            u["permissoes"] = {m: True for m in u["mesas"]}
    return usuarios


@app.post("/api/admin/usuarios", status_code=201)
def criar_usuario(dados: UsuarioIn, admin: dict = Depends(get_admin)):
    mesas = mesas_efetivas(dados.mesas, dados.permissoes) or []
    try:
        senha_hash = hash_senha(dados.senha)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    with conectar() as conn:
        for mesa_id in mesas:
            if not conn.execute("SELECT 1 FROM mesas WHERE id = ?", (mesa_id,)).fetchone():
                raise HTTPException(status_code=422, detail=f"Mesa inexistente: {mesa_id}.")
        try:
            cur = conn.execute(
                "INSERT INTO usuarios (email, nome, senha_hash, admin, ativo, criado_em)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (dados.email.lower(), dados.nome, senha_hash, int(dados.admin),
                 int(dados.ativo), agora_iso()),
            )
            usuario_id = cur.lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="Já existe um usuário com este e-mail.")
        for mesa_id in mesas:
            conn.execute(
                "INSERT INTO permissoes (usuario_id, mesa_id) VALUES (?, ?)",
                (usuario_id, mesa_id),
            )
        conn.commit()
    # Todas as sessões (painel de admin e personagens da cena) se
    # atualizam na hora pelo SSE.
    publicar_evento("usuarios_atualizados", {}, para_todos=True)
    return {"id": usuario_id, "email": dados.email.lower(), "nome": dados.nome,
            "admin": dados.admin, "ativo": dados.ativo, "mesas": mesas,
            "permissoes": {m: True for m in mesas}}


@app.patch("/api/admin/usuarios/{usuario_id}")
def atualizar_usuario(usuario_id: int, dados: UsuarioPatch, admin: dict = Depends(get_admin)):
    with conectar() as conn:
        row = conn.execute("SELECT * FROM usuarios WHERE id = ?", (usuario_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        if dados.admin is False and row["admin"]:
            outros = conn.execute(
                "SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1 AND id != ?",
                (usuario_id,),
            ).fetchone()
            if outros["n"] == 0:
                raise HTTPException(
                    status_code=400, detail="Não é possível remover o último administrador."
                )
        if dados.ativo is False:
            # Desativar não pode deixar o sistema sem admin nem trancar o
            # próprio admin para fora.
            if usuario_id == admin["id"]:
                raise HTTPException(
                    status_code=400, detail="Você não pode desativar a si mesmo."
                )
            if row["admin"]:
                outros = conn.execute(
                    "SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1 AND id != ?",
                    (usuario_id,),
                ).fetchone()
                if outros["n"] == 0:
                    raise HTTPException(
                        status_code=400, detail="Não é possível desativar o último administrador."
                    )
        if dados.nome is not None:
            conn.execute("UPDATE usuarios SET nome = ? WHERE id = ?", (dados.nome, usuario_id))
        if dados.admin is not None:
            conn.execute(
                "UPDATE usuarios SET admin = ? WHERE id = ?", (int(dados.admin), usuario_id)
            )
        if dados.ativo is not None:
            conn.execute(
                "UPDATE usuarios SET ativo = ? WHERE id = ?", (int(dados.ativo), usuario_id)
            )
            if dados.ativo is False:
                # Desativado perde o acesso na hora: as sessões abertas caem.
                conn.execute("DELETE FROM sessoes WHERE usuario_id = ?", (usuario_id,))
        mesas_novas = mesas_efetivas(dados.mesas, dados.permissoes)
        if mesas_novas is not None:
            for mesa_id in mesas_novas:
                if not conn.execute("SELECT 1 FROM mesas WHERE id = ?", (mesa_id,)).fetchone():
                    raise HTTPException(status_code=422, detail=f"Mesa inexistente: {mesa_id}.")
            conn.execute("DELETE FROM permissoes WHERE usuario_id = ?", (usuario_id,))
            for mesa_id in mesas_novas:
                conn.execute(
                    "INSERT INTO permissoes (usuario_id, mesa_id) VALUES (?, ?)",
                    (usuario_id, mesa_id),
                )
        conn.commit()
        atualizado = conn.execute(
            "SELECT id, email, nome, admin, ativo, criado_em FROM usuarios WHERE id = ?",
            (usuario_id,),
        ).fetchone()
        perms = conn.execute(
            "SELECT mesa_id FROM permissoes WHERE usuario_id = ?", (usuario_id,)
        ).fetchall()
    resultado = dict(atualizado)
    resultado["ativo"] = bool(resultado["ativo"])
    resultado["mesas"] = [p["mesa_id"] for p in perms]
    resultado["permissoes"] = {m: True for m in resultado["mesas"]}
    publicar_evento("usuarios_atualizados", {}, para_todos=True)
    return resultado


@app.post("/api/admin/usuarios/{usuario_id}/reset-senha")
def reset_senha(usuario_id: int, dados: ResetSenhaIn, admin: dict = Depends(get_admin)):
    senha = dados.senha or dados.nova_senha
    if not senha:
        raise HTTPException(status_code=422, detail="Informe a nova senha.")
    try:
        senha_hash = hash_senha(senha)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    with conectar() as conn:
        row = conn.execute("SELECT id FROM usuarios WHERE id = ?", (usuario_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        conn.execute(
            "UPDATE usuarios SET senha_hash = ? WHERE id = ?", (senha_hash, usuario_id)
        )
        conn.execute("DELETE FROM sessoes WHERE usuario_id = ?", (usuario_id,))
        conn.commit()
    publicar_evento("usuarios_atualizados", {}, para_todos=True)
    return {"ok": True}


@app.delete("/api/admin/usuarios/{usuario_id}")
def remover_usuario(usuario_id: int, admin: dict = Depends(get_admin)):
    if usuario_id == admin["id"]:
        raise HTTPException(status_code=400, detail="Você não pode remover a si mesmo.")
    with conectar() as conn:
        row = conn.execute("SELECT admin FROM usuarios WHERE id = ?", (usuario_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuário não encontrado.")
        if row["admin"]:
            outros = conn.execute(
                "SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1 AND id != ?",
                (usuario_id,),
            ).fetchone()
            if outros["n"] == 0:
                raise HTTPException(
                    status_code=400, detail="Não é possível remover o último administrador."
                )
        # Pedidos registrados ficam no histórico: quem já pediu não pode ser
        # apagado (a exclusão quebraria a referência). Desative o acesso.
        n_pedidos = conn.execute(
            "SELECT COUNT(*) AS n FROM pedidos WHERE usuario_id = ?", (usuario_id,)
        ).fetchone()["n"]
        if n_pedidos > 0:
            raise HTTPException(
                status_code=400,
                detail="Este usuário já tem pedidos registrados e não pode ser excluído."
                " Desative o acesso dele em vez disso.",
            )
        conn.execute("DELETE FROM usuarios WHERE id = ?", (usuario_id,))
        conn.commit()
    publicar_evento("usuarios_atualizados", {}, para_todos=True)
    return {"ok": True}


@app.patch("/api/admin/mesas/{mesa_id}")
def atualizar_mesa(mesa_id: str, dados: MesaPatch, admin: dict = Depends(get_admin)):
    return _aplicar_patch_mesa(mesa_id, dados)


# ---------------------------------------------------------------------------
# API-ponte do Muse (Bearer MUSE_API_TOKEN)
# ---------------------------------------------------------------------------


@app.get("/api/muse/pedidos-pendentes")
def muse_pedidos_pendentes(_: None = Depends(verificar_token_muse)):
    with conectar() as conn:
        rows = conn.execute(
            "SELECT p.id, p.mesa_id, m.nome AS mesa_nome, u.email AS usuario_email,"
            " u.nome AS usuario_nome, p.texto, p.criado_em"
            " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
            " JOIN usuarios u ON u.id = p.usuario_id"
            " WHERE p.status = 'pendente' ORDER BY p.criado_em ASC, p.id ASC"
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/muse/pedidos/{pedido_id}/responder")
def muse_responder_pedido(pedido_id: int, dados: ResponderIn, _: None = Depends(verificar_token_muse)):
    agora = agora_iso()
    with conectar() as conn:
        row = conn.execute("SELECT * FROM pedidos WHERE id = ?", (pedido_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Pedido não encontrado.")
        conn.execute(
            "UPDATE pedidos SET status = 'respondido', resposta = ?,"
            " atualizado_em = ?, respondido_em = ? WHERE id = ?",
            (dados.resposta, agora, agora, pedido_id),
        )
        # Pedido respondido: só as mesas principais voltam a acompanhar
        # (e o último resultado passa a ser a resposta) quando não há mais
        # nenhum pendente. As mesas de setor não mudam de status com o
        # pedido — elas vão para a Sala de Reunião.
        linha_mesa = conn.execute(
            "SELECT tipo, status FROM mesas WHERE id = ?", (row["mesa_id"],)
        ).fetchone()
        tipo_mesa = linha_mesa["tipo"]
        pendentes = conn.execute(
            "SELECT COUNT(*) AS n FROM pedidos WHERE mesa_id = ? AND status = 'pendente'",
            (row["mesa_id"],),
        ).fetchone()["n"]
        if tipo_mesa == "principal" and pendentes == 0:
            res = dados.resposta.strip()
            if len(res) > 200:
                res = res[:197] + "..."
            if linha_mesa["status"] == "acompanhando":
                conn.execute(
                    "UPDATE mesas SET ultimo_resultado = ? WHERE id = ?",
                    (res, row["mesa_id"]),
                )
            else:
                # O status mudou: reinicia o carimbo da fadiga.
                conn.execute(
                    "UPDATE mesas SET status = 'acompanhando', ultimo_resultado = ?, status_desde = ? WHERE id = ?",
                    (res, agora, row["mesa_id"]),
                )
        conn.commit()
        atualizado = conn.execute(
            "SELECT p.*, m.nome AS mesa_nome, u.nome AS usuario_nome"
            " FROM pedidos p JOIN mesas m ON m.id = p.mesa_id"
            " JOIN usuarios u ON u.id = p.usuario_id WHERE p.id = ?",
            (pedido_id,),
        ).fetchone()
    respondido = dict(atualizado)
    publicar_evento("pedido_respondido", respondido, dono_id=row["usuario_id"])
    if tipo_mesa == "setor":
        publicar_evento("reuniao_atualizada", _presenca_reuniao(respondido), para_todos=True)
    elif tipo_mesa == "principal" and pendentes == 0:
        publicar_evento("mesa_atualizada", _buscar_mesa(row["mesa_id"]), para_todos=True)
    return respondido


@app.get("/api/muse/mesas")
def muse_listar_mesas(_: None = Depends(verificar_token_muse)):
    with conectar() as conn:
        rows = conn.execute("SELECT * FROM mesas ORDER BY id").fetchall()
    return [serializar_mesa(r) for r in rows]


@app.post("/api/muse/mesas/{mesa_id}")
def muse_atualizar_mesa(mesa_id: str, dados: MesaPatch, _: None = Depends(verificar_token_muse)):
    return _aplicar_patch_mesa(mesa_id, dados)


# ---------------------------------------------------------------------------
# Setup do primeiro admin (guardado por token)
# ---------------------------------------------------------------------------

SETUP_FORM_HTML = """<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Central — Configuração inicial</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:4rem auto;padding:0 1rem;color:#111}
input{display:block;width:100%;padding:.6rem;margin:.4rem 0 1rem;border:1px solid #ccc;border-radius:6px}
button{padding:.7rem 1.2rem;background:#8b5cf6;color:#fff;border:0;border-radius:6px;cursor:pointer}
.error{color:#b91c1c}</style></head><body>
<h1>Central — configuração inicial</h1>
<p>Crie o primeiro administrador. Depois disso, esta página deixa de funcionar.</p>
__ERRO__
<form method="post">
<label>E-mail <input type="email" name="email" required></label>
<label>Nome <input type="text" name="nome"></label>
<label>Senha (mín. 6 caracteres) <input type="password" name="senha" required minlength="6"></label>
<button type="submit">Criar administrador</button>
</form></body></html>"""


def _existe_admin() -> bool:
    with conectar() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1").fetchone()
    return row["n"] > 0


@app.get("/setup", response_class=HTMLResponse)
def setup_form(token: str | None = None):
    if _existe_admin():
        raise HTTPException(status_code=404, detail="A configuração inicial já foi concluída.")
    if not token or not hmac.compare_digest(token, SETUP_TOKEN):
        raise HTTPException(status_code=403, detail="Token de setup inválido.")
    return SETUP_FORM_HTML.replace("__ERRO__", "")


@app.post("/setup", response_class=HTMLResponse)
async def setup_criar(request: Request, token: str | None = None):
    if _existe_admin():
        raise HTTPException(status_code=404, detail="A configuração inicial já foi concluída.")
    if not token or not hmac.compare_digest(token, SETUP_TOKEN):
        raise HTTPException(status_code=403, detail="Token de setup inválido.")
    form = await request.form()
    email = str(form.get("email", "")).strip().lower()
    senha = str(form.get("senha", ""))
    nome = str(form.get("nome", "")).strip() or email.split("@")[0]
    if "@" not in email or len(senha) < 6:
        return HTMLResponse(
            SETUP_FORM_HTML.replace("__ERRO__", '<p class="error">Informe um e-mail válido e uma senha com no mínimo 6 caracteres.</p>'),
            status_code=422,
        )
    with conectar() as conn:
        try:
            conn.execute(
                "INSERT INTO usuarios (email, nome, senha_hash, admin, criado_em)"
                " VALUES (?, ?, ?, 1, ?)",
                (email, nome, hash_senha(senha), agora_iso()),
            )
            conn.commit()
        except sqlite3.IntegrityError:
            return HTMLResponse(
                SETUP_FORM_HTML.replace("__ERRO__", '<p class="error">Já existe um usuário com este e-mail.</p>'),
                status_code=409,
            )
    return HTMLResponse(
        "<!DOCTYPE html><html lang='pt-BR'><head><meta charset='utf-8'>"
        "<title>Central — pronto</title></head><body style='font-family:system-ui,sans-serif;max-width:420px;margin:4rem auto'>"
        "<h1>Administrador criado.</h1><p>A configuração inicial foi concluída e esta "
        "página não funciona mais.</p><p><a href='/'>Ir para o Central</a></p>"
        "</body></html>"
    )


# ---------------------------------------------------------------------------
# Servir o frontend estático (SPA) — após as rotas /api
# ---------------------------------------------------------------------------


@app.get("/")
def raiz():
    index = FRONTEND_DIR / "index.html"
    if index.exists():
        return FileResponse(index)
    return JSONResponse(
        {"app": "Central — Escritório do Ouvidorzinho", "api": "/api/health",
         "aviso": "Frontend ainda não publicado neste diretório."}
    )


@app.get("/{caminho:path}")
def servir_frontend(caminho: str):
    if caminho.startswith("api/"):
        raise HTTPException(status_code=404, detail="Rota da API não encontrada.")
    if ".." in Path(caminho).parts:
        raise HTTPException(status_code=400, detail="Caminho inválido.")
    arquivo = (FRONTEND_DIR / caminho).resolve()
    if FRONTEND_DIR not in arquivo.parents and arquivo != FRONTEND_DIR:
        raise HTTPException(status_code=400, detail="Caminho inválido.")
    if arquivo.is_file():
        return FileResponse(arquivo)
    index = FRONTEND_DIR / "index.html"
    if index.exists():
        return FileResponse(index)
    raise HTTPException(status_code=404, detail="Frontend não encontrado.")
