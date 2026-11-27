"""Testes da página de setup do primeiro admin (caminho 2, guardada por token)."""

from conftest import SETUP_TOKEN


def test_setup_sem_token_403(client):
    assert client.get("/setup").status_code == 403


def test_setup_token_errado_403(client):
    assert client.get("/setup", params={"token": "errado"}).status_code == 403


def test_setup_fluxo_completo_e_fecha_depois(client):
    # exibe o formulário com o token certo
    r = client.get("/setup", params={"token": SETUP_TOKEN})
    assert r.status_code == 200
    assert "configuração inicial" in r.text.lower()

    # senha curta → 422, sem criar admin
    r = client.post("/setup", params={"token": SETUP_TOKEN},
                    data={"email": "primeiro@teste.com", "nome": "Primeiro", "senha": "123"})
    assert r.status_code == 422

    # cria o admin
    r = client.post("/setup", params={"token": SETUP_TOKEN},
                    data={"email": "primeiro@teste.com", "nome": "Primeiro", "senha": "senha123"})
    assert r.status_code == 200
    assert "Administrador criado" in r.text

    # o login funciona com o admin criado
    r = client.post("/api/auth/login",
                    json={"email": "primeiro@teste.com", "senha": "senha123"})
    assert r.status_code == 200
    assert r.json()["user"]["admin"] is True

    # depois de criado, o setup fecha mesmo com o token certo
    assert client.get("/setup", params={"token": SETUP_TOKEN}).status_code == 404
    assert client.post("/setup", params={"token": SETUP_TOKEN},
                       data={"email": "outro@teste.com", "senha": "senha123"}).status_code == 404
