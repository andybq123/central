"""Testes da API do Central: auth, mesas, pedidos, admin e API-ponte do Muse."""

import sqlite3

import main
from conftest import MUSE_HEADERS, criar_pedido, criar_usuario, login

# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------


def test_login_ok(client, admin_user):
    r = client.post("/api/auth/login", json={"email": "admin@teste.com", "senha": "senha123"})
    assert r.status_code == 200
    assert r.json()["user"]["email"] == "admin@teste.com"
    assert r.json()["user"]["admin"] is True
    assert "central_session" in r.cookies


def test_login_senha_errada_401(client, admin_user):
    r = client.post("/api/auth/login", json={"email": "admin@teste.com", "senha": "errada"})
    assert r.status_code == 401


def test_login_usuario_inexistente_401(client):
    r = client.post("/api/auth/login", json={"email": "ninguem@teste.com", "senha": "senha123"})
    assert r.status_code == 401


def test_me_sem_sessao_401(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 401


def test_me_com_sessao(client, admin_user):
    login(client, "admin@teste.com")
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json()["user"]["nome"] == "Admin"


def test_logout_limpa_sessao(client, admin_user):
    login(client, "admin@teste.com")
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").status_code == 401


# ---------------------------------------------------------------------------
# Mesas
# ---------------------------------------------------------------------------


def test_mesas_semeadas(client, admin_user):
    login(client, "admin@teste.com")
    r = client.get("/api/mesas")
    assert r.status_code == 200
    mesas = {m["id"]: m for m in r.json()}
    # 4 mesas principais + 34 mesas de setor (Sala dos Setores)
    assert len(mesas) == 38
    principais = {"ouvidorzinho", "backup", "triagem", "coordenacao"}
    setores = {mid for mid, m in mesas.items() if m.get("tipo") == "setor"}
    assert principais <= set(mesas)
    assert len(setores) == 34
    assert all(mesas[mid].get("tipo") == "principal" for mid in principais)
    assert mesas["ouvidorzinho"]["status"] == "aguardando"
    assert mesas["ouvidorzinho"]["cor"] == "#8b5cf6"
    assert "Rive v2 validado" in mesas["ouvidorzinho"]["ultimo_resultado"]
    assert mesas["ouvidorzinho"]["tarefa_atual"] == "Aguardar seu parecer sobre o Rive v2"
    assert mesas["backup"]["status"] == "precisa_de_voce"
    assert mesas["backup"]["cor"] == "#d97706"
    assert "auto-20261126-201503" in mesas["backup"]["ultimo_resultado"]
    assert mesas["triagem"]["status"] == "acompanhando"
    assert mesas["triagem"]["cor"] == "#2563eb"
    assert "367 em 27/11 07:08" in mesas["triagem"]["ultimo_resultado"]
    assert mesas["coordenacao"]["status"] == "trabalhando"
    assert mesas["coordenacao"]["cor"] == "#16a34a"
    # admin pode pedir em todas
    assert all(m["pode_pedir"] for m in r.json())


def test_mesas_pode_pedir_por_permissao(client, usuario_comum):
    login(client, "user@teste.com")
    r = client.get("/api/mesas")
    mesas = {m["id"]: m for m in r.json()}
    assert mesas["ouvidorzinho"]["pode_pedir"] is True
    assert mesas["backup"]["pode_pedir"] is False
    assert mesas["triagem"]["pode_pedir"] is False
    assert mesas["coordenacao"]["pode_pedir"] is False


def test_mesa_inexistente_404(client, admin_user):
    login(client, "admin@teste.com")
    assert client.get("/api/mesas/inexistente").status_code == 404


# ---------------------------------------------------------------------------
# Pedidos
# ---------------------------------------------------------------------------


def test_pedido_sem_permissao_403(client, usuario_comum):
    login(client, "user@teste.com")
    r = criar_pedido(client, mesa_id="triagem")
    assert r.status_code == 403


def test_pedido_com_permissao_201(client, usuario_comum):
    login(client, "user@teste.com")
    r = criar_pedido(client, mesa_id="ouvidorzinho", texto="Qual o status da triagem?")
    assert r.status_code == 201, r.text
    pedido = r.json()
    assert pedido["status"] == "pendente"
    assert pedido["texto"] == "Qual o status da triagem?"
    assert pedido["mesa_nome"] == "Ouvidorzinho"


def test_pedido_sem_login_401(client):
    assert criar_pedido(client).status_code == 401


def test_listar_pedidos_usuario_ve_so_os_seus(client, usuario_comum, admin_user):
    login(client, "user@teste.com")
    criar_pedido(client, texto="meu pedido")
    # outro usuário cria um pedido na mesma mesa
    criar_usuario("outro@teste.com", "Outro", mesas=["ouvidorzinho"])
    login(client, "outro@teste.com")
    criar_pedido(client, texto="pedido do outro")
    login(client, "user@teste.com")
    r = client.get("/api/pedidos")
    assert r.status_code == 200
    assert [p["texto"] for p in r.json()] == ["meu pedido"]
    # admin vê todos
    login(client, "admin@teste.com")
    assert len(client.get("/api/pedidos").json()) == 2
    # filtro por mesa
    assert len(client.get("/api/pedidos", params={"mesa_id": "triagem"}).json()) == 0


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------


def test_admin_somente_para_admin(client, usuario_comum):
    login(client, "user@teste.com")
    assert client.get("/api/admin/usuarios").status_code == 403
    assert client.post("/api/admin/usuarios", json={
        "email": "novo@teste.com", "nome": "Novo", "senha": "senha123",
        "admin": False, "mesas": []}).status_code == 403
    assert client.patch("/api/admin/mesas/triagem", json={"status": "trabalhando"}).status_code == 403


def test_admin_crud_usuarios(client, admin_user):
    login(client, "admin@teste.com")
    r = client.post("/api/admin/usuarios", json={
        "email": "novo@teste.com", "nome": "Novo", "senha": "senha123",
        "admin": False, "mesas": ["triagem"]})
    assert r.status_code == 201, r.text
    uid = r.json()["id"]
    assert r.json()["mesas"] == ["triagem"]

    # e-mail duplicado → 409
    assert client.post("/api/admin/usuarios", json={
        "email": "novo@teste.com", "nome": "Dup", "senha": "senha123"}).status_code == 409

    # patch: muda nome e permissões
    r = client.patch(f"/api/admin/usuarios/{uid}", json={"nome": "Novo Nome", "mesas": ["triagem", "coordenacao"]})
    assert r.status_code == 200
    assert r.json()["nome"] == "Novo Nome"
    assert sorted(r.json()["mesas"]) == ["coordenacao", "triagem"]

    # reset de senha: feito pelo admin; derruba as sessões do usuário,
    # a senha antiga deixa de funcionar e a nova passa a funcionar
    login(client, "novo@teste.com")  # abre uma sessão do usuário comum
    login(client, "admin@teste.com")  # volta a ser admin
    assert client.post(f"/api/admin/usuarios/{uid}/reset-senha", json={"senha": "novaSenha1"}).status_code == 200
    assert client.post("/api/auth/login", json={"email": "novo@teste.com", "senha": "senha123"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "novo@teste.com", "senha": "novaSenha1"}).status_code == 200

    # delete
    login(client, "admin@teste.com")
    assert client.delete(f"/api/admin/usuarios/{uid}").status_code == 200
    assert client.post("/api/auth/login", json={"email": "novo@teste.com", "senha": "novaSenha1"}).status_code == 401


def test_admin_nao_remove_ultimo_admin(client, admin_user):
    login(client, "admin@teste.com")
    r = client.get("/api/admin/usuarios")
    uid = r.json()[0]["id"]
    assert client.delete(f"/api/admin/usuarios/{uid}").status_code == 400
    assert client.patch(f"/api/admin/usuarios/{uid}", json={"admin": False}).status_code == 400


def test_admin_atualiza_mesa_e_valida_status(client, admin_user):
    login(client, "admin@teste.com")
    r = client.patch("/api/admin/mesas/triagem", json={
        "status": "precisa_de_voce", "ultimo_resultado": "Fila travada aguardando decisão — 27/11."})
    assert r.status_code == 200
    assert r.json()["status"] == "precisa_de_voce"
    assert r.json()["ultimo_resultado"] == "Fila travada aguardando decisão — 27/11."
    # status inválido → 422
    assert client.patch("/api/admin/mesas/triagem", json={"status": "dormindo"}).status_code == 422


# ---------------------------------------------------------------------------
# API-ponte do Muse
# ---------------------------------------------------------------------------


def test_muse_sem_token_401(client):
    assert client.get("/api/muse/pedidos-pendentes").status_code == 401
    assert client.get("/api/muse/mesas").status_code == 401
    assert client.post("/api/muse/pedidos/1/responder", json={"resposta": "x"}).status_code == 401


def test_muse_token_errado_403(client):
    headers = {"Authorization": "Bearer token-errado"}
    assert client.get("/api/muse/pedidos-pendentes", headers=headers).status_code == 403
    assert client.get("/api/muse/mesas", headers=headers).status_code == 403


def test_muse_fluxo_pendentes_responder(client, usuario_comum):
    login(client, "user@teste.com")
    criar_pedido(client, texto="O que falta para concluir a triagem?")
    r = client.get("/api/muse/pedidos-pendentes", headers=MUSE_HEADERS)
    assert r.status_code == 200
    pendentes = r.json()
    assert len(pendentes) == 1
    assert pendentes[0]["usuario_email"] == "user@teste.com"
    assert pendentes[0]["mesa_nome"] == "Ouvidorzinho"
    pid = pendentes[0]["id"]

    r = client.post(f"/api/muse/pedidos/{pid}/responder", headers=MUSE_HEADERS,
                    json={"resposta": "Falta só a conferência das atrasadas."})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "respondido"
    assert r.json()["resposta"] == "Falta só a conferência das atrasadas."
    assert r.json()["respondido_em"]

    # não aparece mais como pendente
    assert client.get("/api/muse/pedidos-pendentes", headers=MUSE_HEADERS).json() == []
    # e o usuário vê a resposta no próprio pedido
    login(client, "user@teste.com")
    pedido = client.get("/api/pedidos").json()[0]
    assert pedido["status"] == "respondido"
    assert pedido["resposta"] == "Falta só a conferência das atrasadas."


def test_muse_responder_pedido_inexistente_404(client):
    r = client.post("/api/muse/pedidos/999/responder", headers=MUSE_HEADERS,
                    json={"resposta": "x"})
    assert r.status_code == 404


def test_muse_listar_e_atualizar_mesas(client):
    r = client.get("/api/muse/mesas", headers=MUSE_HEADERS)
    assert r.status_code == 200
    assert len(r.json()) == 38  # 4 principais + 34 de setor
    r = client.post("/api/muse/mesas/ouvidorzinho", headers=MUSE_HEADERS,
                    json={"status": "trabalhando", "ultimo_resultado": "Triagem de 27/11 08:00 concluída."})
    assert r.status_code == 200
    assert r.json()["status"] == "trabalhando"
    assert r.json()["ultimo_resultado"] == "Triagem de 27/11 08:00 concluída."
    # status inválido → 422; mesa inexistente → 404
    assert client.post("/api/muse/mesas/ouvidorzinho", headers=MUSE_HEADERS,
                       json={"status": "invalido"}).status_code == 422
    assert client.post("/api/muse/mesas/inexistente", headers=MUSE_HEADERS,
                       json={"status": "trabalhando"}).status_code == 404


# ---------------------------------------------------------------------------
# Criação do admin via env (caminho 1)
# ---------------------------------------------------------------------------


def test_admin_via_env_cria_so_uma_vez(db, monkeypatch):
    monkeypatch.setattr(main, "ADMIN_EMAIL", "env@teste.com")
    monkeypatch.setattr(main, "ADMIN_PASSWORD", "senha-env-123")
    with main.conectar() as conn:
        main.criar_admin_via_env(conn)
        main.criar_admin_via_env(conn)  # segunda chamada não duplica
        n = conn.execute("SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1").fetchone()["n"]
    assert n == 1
    with main.conectar() as conn:
        row = conn.execute("SELECT * FROM usuarios WHERE email = 'env@teste.com'").fetchone()
    assert row is not None
    assert main.verificar_senha("senha-env-123", row["senha_hash"])


def test_admin_via_env_nao_cria_se_ja_existe_admin(db, admin_user, monkeypatch):
    monkeypatch.setattr(main, "ADMIN_EMAIL", "env@teste.com")
    monkeypatch.setattr(main, "ADMIN_PASSWORD", "senha-env-123")
    with main.conectar() as conn:
        main.criar_admin_via_env(conn)
        n = conn.execute("SELECT COUNT(*) AS n FROM usuarios WHERE admin = 1").fetchone()["n"]
    assert n == 1  # só o admin já existente


# ---------------------------------------------------------------------------
# Saúde / frontend ausente
# ---------------------------------------------------------------------------


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_raiz_serve_frontend_ou_json(client):
    # Com o frontend publicado, GET / serve o index.html; sem ele, o backend
    # responde um JSON informativo. Nos dois casos, 200 e menção ao Central.
    r = client.get("/")
    assert r.status_code == 200
    assert "Central" in r.text
