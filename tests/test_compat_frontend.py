"""Compatibilidade com os formatos que o frontend envia.

O frontend (`frontend/app.js`) envia permissões como
`permissoes: {mesa_id: bool}` e o reset de senha como `{nova_senha}`;
a API também aceita `mesas: [ids]` e `{senha}`. Estes testes travam os
dois formatos, para o painel de admin não falhar em silêncio.
"""

from conftest import criar_usuario, login


def test_criar_usuario_com_permissoes_dict(client, admin_user):
    login(client, **admin_user)
    r = client.post("/api/admin/usuarios", json={
        "email": "novo@teste.com", "nome": "Novo", "senha": "senha123",
        "admin": False,
        "permissoes": {"ouvidorzinho": True, "triagem": True, "backup": False},
    })
    assert r.status_code == 201, r.text
    corpo = r.json()
    assert set(corpo["mesas"]) == {"ouvidorzinho", "triagem"}
    assert corpo["permissoes"] == {"ouvidorzinho": True, "triagem": True}


def test_criar_usuario_com_mesas_lista_ainda_funciona(client, admin_user):
    login(client, **admin_user)
    r = client.post("/api/admin/usuarios", json={
        "email": "lista@teste.com", "nome": "Lista", "senha": "senha123",
        "mesas": ["backup"],
    })
    assert r.status_code == 201, r.text
    assert r.json()["mesas"] == ["backup"]
    assert r.json()["permissoes"] == {"backup": True}


def test_patch_com_permissoes_dict_substitui(client, admin_user):
    uid = criar_usuario("alvo@teste.com", mesas=["ouvidorzinho", "backup"])
    login(client, **admin_user)
    r = client.patch(f"/api/admin/usuarios/{uid}", json={
        "permissoes": {"ouvidorzinho": False, "triagem": True, "coordenacao": True},
    })
    assert r.status_code == 200, r.text
    assert set(r.json()["mesas"]) == {"triagem", "coordenacao"}
    assert r.json()["permissoes"] == {"triagem": True, "coordenacao": True}


def test_lista_usuarios_traz_permissoes_dict(client, admin_user):
    criar_usuario("alvo@teste.com", mesas=["backup"])
    login(client, **admin_user)
    r = client.get("/api/admin/usuarios")
    assert r.status_code == 200, r.text
    alvo = next(u for u in r.json() if u["email"] == "alvo@teste.com")
    assert alvo["mesas"] == ["backup"]
    assert alvo["permissoes"] == {"backup": True}


def test_reset_com_nova_senha(client, admin_user):
    uid = criar_usuario("alvo@teste.com", senha="senha123")
    login(client, **admin_user)
    r = client.post(f"/api/admin/usuarios/{uid}/reset-senha",
                    json={"nova_senha": "novaSenha456"})
    assert r.status_code == 200, r.text
    # Senha antiga não entra mais; a nova entra.
    assert client.post("/api/auth/login",
                       json={"email": "alvo@teste.com", "senha": "senha123"}).status_code == 401
    assert client.post("/api/auth/login",
                       json={"email": "alvo@teste.com", "senha": "novaSenha456"}).status_code == 200


def test_reset_com_senha_ainda_funciona(client, admin_user):
    uid = criar_usuario("alvo@teste.com", senha="senha123")
    login(client, **admin_user)
    r = client.post(f"/api/admin/usuarios/{uid}/reset-senha",
                    json={"senha": "outraSenha789"})
    assert r.status_code == 200, r.text
    assert client.post("/api/auth/login",
                       json={"email": "alvo@teste.com", "senha": "outraSenha789"}).status_code == 200


def test_permissao_criada_via_dict_vale_no_pedido(client, admin_user):
    login(client, **admin_user)
    client.post("/api/admin/usuarios", json={
        "email": "novo@teste.com", "nome": "Novo", "senha": "senha123",
        "permissoes": {"triagem": True},
    })
    login(client, "novo@teste.com")
    assert client.post("/api/mesas/triagem/pedidos",
                       json={"texto": "pode"}).status_code == 201
    assert client.post("/api/mesas/backup/pedidos",
                       json={"texto": "não pode"}).status_code == 403
