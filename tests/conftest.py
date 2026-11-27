"""Fixtures dos testes do Central.

As variáveis de ambiente obrigatórias são definidas ANTES de importar o app
(main.py as exige no import). Cada teste usa um banco SQLite novo (tmp_path),
para não haver interferência entre testes.
"""

import os
import sqlite3
import sys
from pathlib import Path

import pytest

# Env obrigatória para o import de main.py (valores de teste, nunca de produção)
os.environ.setdefault("SECRET_KEY", "chave-de-teste")
os.environ.setdefault("MUSE_API_TOKEN", "token-muse-teste")
os.environ.setdefault("SETUP_TOKEN", "token-setup-teste")
os.environ.pop("ADMIN_EMAIL", None)
os.environ.pop("ADMIN_PASSWORD", None)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

MUSE_HEADERS = {"Authorization": "Bearer token-muse-teste"}
SETUP_TOKEN = "token-setup-teste"


@pytest.fixture()
def db(tmp_path, monkeypatch):
    """Banco novo por teste; aponta o módulo main para ele."""
    caminho = tmp_path / "central.db"
    monkeypatch.setattr(main, "DATABASE_PATH", caminho)
    main.init_db()
    return caminho


@pytest.fixture()
def client(db):
    with TestClient(main.app) as c:
        yield c


def criar_usuario(email, nome="Usuário Teste", senha="senha123", admin=False, mesas=()):
    """Cria um usuário direto no banco (atalho de teste) e devolve seu id."""
    with main.conectar() as conn:
        cur = conn.execute(
            "INSERT INTO usuarios (email, nome, senha_hash, admin, criado_em)"
            " VALUES (?, ?, ?, ?, ?)",
            (email, nome, main.hash_senha(senha), int(admin), main.agora_iso()),
        )
        usuario_id = cur.lastrowid
        for mesa_id in mesas:
            conn.execute(
                "INSERT INTO permissoes (usuario_id, mesa_id) VALUES (?, ?)",
                (usuario_id, mesa_id),
            )
        conn.commit()
    return usuario_id


@pytest.fixture()
def admin_user(db):
    criar_usuario("admin@teste.com", "Admin", admin=True)
    return {"email": "admin@teste.com", "senha": "senha123"}


@pytest.fixture()
def usuario_comum(db):
    """Usuário sem admin, com permissão só na mesa ouvidorzinho."""
    criar_usuario("user@teste.com", "Usuário", mesas=["ouvidorzinho"])
    return {"email": "user@teste.com", "senha": "senha123"}


def login(client, email, senha="senha123"):
    r = client.post("/api/auth/login", json={"email": email, "senha": senha})
    assert r.status_code == 200, r.text
    return r


def criar_pedido(client, mesa_id="ouvidorzinho", texto="Pedido de teste"):
    return client.post(f"/api/mesas/{mesa_id}/pedidos", json={"texto": texto})
