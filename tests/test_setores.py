"""Testes da Sala dos Setores: 34 mesas de subagentes, uma por secretaria.

Os números do seed são reais (API Muse, 27/11/2026, novembro parcial até
26/11). A regra de alerta é: abertas >= 200 OU (atrasadas >= 10 E
atrasadas >= 70% das abertas) — hoje: SOSU, Tesouraria, SETA e Defesa Civil.
"""

import sqlite3

import main
from conftest import MUSE_HEADERS, criar_pedido, criar_usuario, login


def _mesas_por_tipo(client):
    login(client, "admin@teste.com")
    r = client.get("/api/muse/mesas", headers=MUSE_HEADERS)
    assert r.status_code == 200
    mesas = {m["id"]: m for m in r.json()}
    principais = {k: v for k, v in mesas.items() if v.get("tipo") == "principal"}
    setores = {k: v for k, v in mesas.items() if v.get("tipo") == "setor"}
    return mesas, principais, setores


def test_seed_cria_38_mesas_4_principais_34_setores(client, admin_user):
    _, principais, setores = _mesas_por_tipo(client)
    assert set(principais) == {"ouvidorzinho", "backup", "triagem", "coordenacao"}
    assert len(setores) == 34
    # Toda mesa de setor tem secretaria e números.
    for mesa_id, m in setores.items():
        assert mesa_id.startswith("setor-"), mesa_id
        assert m["secretaria_id"], mesa_id
        assert m["secretaria_nome"], mesa_id
        assert m["status"] == "acompanhando"
        assert set(m["mensais"]) == {"ago", "set", "out", "nov"}
        assert all(isinstance(v, int) and v >= 0 for v in m["mensais"].values())
        assert m["novas_mes"] == m["mensais"]["nov"]
        assert m["abertas"] >= 0 and m["atrasadas"] >= 0 and m["total_ouvidorias"] >= 0
    # Nenhuma secretaria repetida.
    assert len({m["secretaria_id"] for m in setores.values()}) == 34


def test_setores_valores_reais_do_seed(client, admin_user):
    _, _, setores = _mesas_por_tipo(client)
    sosu = setores["setor-sosu"]
    assert sosu["nome"] == "SOSU"
    assert sosu["abertas"] == 283 and sosu["atrasadas"] == 205
    assert sosu["mensais"] == {"ago": 115, "set": 94, "out": 88, "nov": 66}
    assert sosu["total_ouvidorias"] == 1138
    sms = setores["setor-sms"]
    assert sms["novas_mes"] == 133 and sms["abertas"] == 177 and sms["atrasadas"] == 31
    assert sms["mensais"] == {"ago": 122, "set": 156, "out": 113, "nov": 133}
    # 8 secretarias sem nenhuma ouvidoria ficam com zeros e sem alerta.
    sem_nada = [m for m in setores.values() if m["total_ouvidorias"] == 0]
    assert len(sem_nada) == 8
    assert all(m["abertas"] == 0 and m["atrasadas"] == 0 and m["novas_mes"] == 0
               for m in sem_nada)


def test_alertas_atuais_sao_sosu_tesouraria_seta_defesa_civil(client, admin_user):
    _, _, setores = _mesas_por_tipo(client)
    alertas = sorted(mid for mid, m in setores.items() if m["precisa_ajuda"])
    assert alertas == ["setor-defesa-civil", "setor-seta", "setor-sosu", "setor-tesouraria"]
    # A regra em Python bate com a regra do seed: SOSU por volume, as outras
    # três por proporção de atrasadas.
    assert main.precisa_de_ajuda(283, 205) is True
    assert main.precisa_de_ajuda(20, 17) is True
    assert main.precisa_de_ajuda(177, 31) is False
    assert main.precisa_de_ajuda(124, 69) is False
    assert main.precisa_de_ajuda(0, 0) is False
    assert main.precisa_de_ajuda(199, 9) is False


def test_muse_atualiza_numeros_do_setor(client):
    r = client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS, json={
        "novas_mes": 140, "abertas": 180, "atrasadas": 30,
        "total_ouvidorias": 2020, "mensais": {"nov": 140},
        "ultimo_resultado": "140 novas em nov; 180 abertas, 30 atrasadas — 28/11.",
    })
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["novas_mes"] == 140 and m["abertas"] == 180 and m["atrasadas"] == 30
    assert m["total_ouvidorias"] == 2020
    # mensais mescla: só nov mudou; ago/set/out continuam os do seed.
    assert m["mensais"] == {"ago": 122, "set": 156, "out": 113, "nov": 140}
    assert m["precisa_ajuda"] is False
    # E um volume alto liga o alerta.
    r = client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS,
                    json={"abertas": 250})
    assert r.status_code == 200
    assert r.json()["precisa_ajuda"] is True


def test_muse_atualiza_numeros_rejeita_negativo(client):
    assert client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS,
                       json={"abertas": -1}).status_code == 422
    assert client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS,
                       json={"mensais": {"nov": -5}}).status_code == 422
    assert client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS,
                       json={"mensais": {"nov": "muitas"}}).status_code == 422


def test_pedido_na_mesa_de_setor(client, usuario_comum):
    # Sem permissão na mesa do setor → 403; com permissão → 201 e o pedido
    # aparece na fila da ponte do Muse com o nome da mesa.
    login(client, "user@teste.com")
    assert criar_pedido(client, mesa_id="setor-sosu", texto="Como está a SOSU?").status_code == 403
    uid = criar_usuario("setor@teste.com", "Setor", mesas=["setor-sosu"])
    login(client, "setor@teste.com")
    r = criar_pedido(client, mesa_id="setor-sosu", texto="Quantas atrasadas na SOSU?")
    assert r.status_code == 201, r.text
    assert r.json()["mesa_nome"] == "SOSU"
    r = client.get("/api/muse/pedidos-pendentes", headers=MUSE_HEADERS)
    pendentes = [p for p in r.json() if p["mesa_id"] == "setor-sosu"]
    assert len(pendentes) == 1
    assert pendentes[0]["texto"] == "Quantas atrasadas na SOSU?"


def test_admin_cria_usuario_com_permissao_de_setor(client, admin_user):
    login(client, "admin@teste.com")
    r = client.post("/api/admin/usuarios", json={
        "email": "setor2@teste.com", "nome": "Setor 2", "senha": "senha123",
        "permissoes": {"setor-sms": True, "setor-sosu": False},
    })
    assert r.status_code == 201, r.text
    assert r.json()["mesas"] == ["setor-sms"]
    # Permissão para mesa inexistente → 422.
    r = client.post("/api/admin/usuarios", json={
        "email": "ruim@teste.com", "nome": "Ruim", "senha": "senha123",
        "mesas": ["setor-inexistente"],
    })
    assert r.status_code == 422


def test_mesas_setor_pode_pedir(client, usuario_comum, admin_user):
    # Usuário comum sem permissão: nenhuma mesa de setor liberada.
    login(client, "user@teste.com")
    r = client.get("/api/mesas")
    setores = [m for m in r.json() if m.get("tipo") == "setor"]
    assert len(setores) == 34
    assert all(m["pode_pedir"] is False for m in setores)
    # Admin pode pedir em todas as 38.
    login(client, "admin@teste.com")
    r = client.get("/api/mesas")
    assert len(r.json()) == 38
    assert all(m["pode_pedir"] for m in r.json())


def test_seed_nao_sobrescreve_numeros_ja_atualizados(client):
    # A atualização diária muda os números; um novo boot (init_db) não pode
    # resetar para o seed de 27/11.
    client.post("/api/muse/mesas/setor-sms", headers=MUSE_HEADERS,
                json={"abertas": 150, "atrasadas": 25})
    main.init_db()
    r = client.get("/api/muse/mesas", headers=MUSE_HEADERS)
    sms = next(m for m in r.json() if m["id"] == "setor-sms")
    assert sms["abertas"] == 150 and sms["atrasadas"] == 25


def test_migracao_banco_antigo_ganha_colunas_e_setores(tmp_path, monkeypatch):
    # Simula o banco da VPS antes da Sala dos Setores: tabela mesas sem as
    # colunas novas e só as 4 mesas principais. init_db() deve migrar e semear.
    caminho = tmp_path / "antigo.db"
    monkeypatch.setattr(main, "DATABASE_PATH", caminho)
    conn = sqlite3.connect(str(caminho))
    conn.execute(
        "CREATE TABLE mesas (id TEXT PRIMARY KEY, nome TEXT NOT NULL,"
        " status TEXT NOT NULL, tarefa_atual TEXT NOT NULL DEFAULT '',"
        " ultimo_resultado TEXT NOT NULL DEFAULT '',"
        " cor TEXT NOT NULL DEFAULT '#6b7280')"
    )
    for mid, nome in [("ouvidorzinho", "Ouvidorzinho"), ("backup", "Backup"),
                      ("triagem", "Triagem"), ("coordenacao", "Coordenação")]:
        conn.execute(
            "INSERT INTO mesas (id, nome, status, tarefa_atual, ultimo_resultado, cor)"
            " VALUES (?, ?, 'trabalhando', '', '', '#000000')", (mid, nome))
    conn.commit()
    conn.close()
    main.init_db()
    with main.conectar() as c:
        colunas = {r[1] for r in c.execute("PRAGMA table_info(mesas)")}
        assert {"tipo", "secretaria_id", "secretaria_nome", "novas_mes",
                "abertas", "atrasadas", "total_ouvidorias", "mensais"} <= colunas
        total = c.execute("SELECT COUNT(*) AS n FROM mesas").fetchone()["n"]
        n_setores = c.execute(
            "SELECT COUNT(*) AS n FROM mesas WHERE tipo = 'setor'").fetchone()["n"]
        sosu = c.execute(
            "SELECT abertas, atrasadas FROM mesas WHERE id = 'setor-sosu'").fetchone()
    assert total == 38
    assert n_setores == 34
    assert (sosu["abertas"], sosu["atrasadas"]) == (283, 205)
