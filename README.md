# Central — Escritório do Ouvidorzinho

Aplicativo separado do Escritório do Ouvidorzinho, com login, que roda na VPS
de produção em **central.brusque.app.br**.

O escritório tem 4 mesas principais e uma segunda sala, a **Sala dos
Setores**, com 34 mesas de subagentes — uma por secretaria da prefeitura.
Cada usuário só pode fazer pedidos nas mesas para as quais tem permissão
(o admin tem todas). O Muse responde os pedidos pela API-ponte (não há
chat em tempo real: o pedido fica pendente, o Muse lê e responde, e a
resposta aparece no escritório em minutos).

## Sala dos Setores

Uma mesa por secretaria (`backend/setores.py`, dados reais de 27/11/2026
via API Muse: novas por mês ago–nov, abertas, atrasadas, total). Cada mesa
de setor tem fila própria de pedidos, igual às 4 principais, e o
atendimento do Muse consulta a API Muse com o `secretaria_id` da mesa.

- **Alerta "precisa de ajuda"**: `abertas >= 200` OU (`atrasadas >= 10` E
  `atrasadas >= 70%` das abertas). Hoje: SOSU, Tesouraria, SETA e Defesa
  Civil. Na cena, a pilha de folhas ao lado da mesa cresce com as abertas
  (~1 folha a cada 10) e, em alerta, as folhas caem e o selo vermelho
  "⚠ Precisa de ajuda" aparece acima do balão da mesa.
- **Balão da mesa**: nome do setor em destaque + novas do mês, abertas e
  atrasadas em linhas próprias, legíveis mesmo com a câmera afastada.
- **Relatório**: clicar no boneco mostra atrasadas, abertas, novas no mês
  e tendência vs. meses anteriores.
- **Câmera livre nas duas salas**: zoom (rodinha/pinça) e arrastar para
  passear; as salas são ligadas — dá para atravessar a porta da sala
  principal para a Sala dos Setores arrastando, e a sala ativa troca
  sozinha, sem travar a câmera. Os botões de visão continuam como atalho.
- **Sujeira unificada**: o chão das duas salas suja junto, um só medidor e
  um só botão; o aspirador limpa as duas salas numa passada só (e vai
  sozinho aos 100%).
- **Visual**: a cena 3D segue o Space (paredes marrons escuras, piso de
  tábuas, letreiro, relógio, rack de T.I. na parede lateral); o chrome da
  aplicação (login, painéis, diálogos, admin) segue o padrão visual do
  OuviDesk (fundo claro, cartões brancos, verde institucional de Brusque).

## Mesas

| id | Nome | Status inicial | Cor | Tarefa atual |
|---|---|---|---|---|
| `ouvidorzinho` | Ouvidorzinho | `aguardando` | `#8b5cf6` (roxo) | Aguardar seu parecer sobre o Rive v2 |
| `backup` | Backup | `precisa_de_voce` | `#d97706` (âmbar) | Configurar destinos do backup no painel e testar Fazer backup agora |
| `triagem` | Triagem | `acompanhando` | `#2563eb` (azul) | Triagem automática a cada 30 min e conferência das atrasadas |
| `coordenacao` | Coordenação | `trabalhando` | `#16a34a` (verde) | Atualização diária do Dash e do Escritório |

Status válidos de mesa: `trabalhando`, `acompanhando`, `aguardando`,
`precisa_de_voce`. Os valores iniciais de tarefa e último resultado (de
27/11/2026) estão semeados em `backend/main.py` (`MESAS_INICIAIS`) e são
criados no primeiro boot; depois disso, só mudam via API (admin ou Muse).

## Stack

- **Python 3.12 + FastAPI + Uvicorn**
- **SQLite (arquivo único, modo WAL)** — decisão deliberada: o Central é um
  app interno com poucos usuários e baixo volume de escrita. SQLite dispensa
  um serviço de banco extra na VPS (menos peça para quebrar e monitorar) e o
  backup é literalmente copiar o arquivo `central.db`. O modo WAL permite
  leituras concorrentes com a escrita e o `timeout=30` absorve contenção
  eventual. Se um dia o volume justificar, a troca por PostgreSQL é só
  trocar a camada de acesso — a API não muda.
- **Sessões server-side** (tabela `sessoes`, cookie `central_session`
  httpOnly + Secure quando HTTPS + SameSite=Lax, validade de 7 dias).
- **Senhas com bcrypt** (limite de 72 bytes do bcrypt; senhas maiores são
  recusadas com 422).
- **Sem senha padrão e sem credencial no repositório**: nunca `.env`, tokens
  ou hashes no Git (`.gitignore` cobre `.env`, `*.db`, `__pycache__`).
  O `.env.example` só tem placeholders.

## Estrutura

```
central/
├── backend/
│   ├── main.py           # toda a API (auth, mesas, pedidos, admin, ponte Muse, setup)
│   ├── requirements.txt
│   └── Dockerfile        # python:3.12-slim; serve o frontend estático
├── frontend/             # app web (outro agente); o backend serve na raiz /
├── tests/                # pytest (conftest.py, test_central.py, test_setup.py)
├── docker-compose.yml    # serviço app → 127.0.0.1:18080:8000
├── .env.example
├── .gitignore
└── data/                 # SQLite (volume); criado no boot, não vai ao Git
```

## Como rodar local

```bash
cp .env.example .env   # preencha SECRET_KEY, MUSE_API_TOKEN e SETUP_TOKEN
docker compose up --build
# app em http://localhost:18080  (API em http://localhost:18080/api/health)
```

Sem Docker (desenvolvimento):

```bash
cd backend
pip install -r requirements.txt
SECRET_KEY=... MUSE_API_TOKEN=... SETUP_TOKEN=... \
  DATABASE_PATH=../data/central.db FRONTEND_DIR=../frontend \
  uvicorn main:app --reload --port 8000
```

O backend sobe mesmo sem o diretório do frontend (só a API) e loga um aviso;
quando o frontend existe, ele é servido na raiz `/` com fallback para
`index.html` (SPA). Rotas desconhecidas fora de `/api` caem no `index.html`;
rotas `/api/*` inexistentes retornam 404 JSON.

## Variáveis de ambiente

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `SECRET_KEY` | sim | — | Chave das sessões. Gere com `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`. |
| `MUSE_API_TOKEN` | sim | — | Token da API-ponte do Muse (`Authorization: Bearer <token>`). Gere um aleatório e entregue ao Muse pelo canal seguro. |
| `SETUP_TOKEN` | sim | — | Token que libera a página de setup do primeiro admin (`/setup?token=...`). |
| `ADMIN_EMAIL` | não | — | Se preenchido junto com `ADMIN_PASSWORD`, cria o primeiro admin no boot (só se não existir nenhum admin). |
| `ADMIN_PASSWORD` | não | — | Senha do primeiro admin via env. A senha em texto só é lida nesse primeiro boot; depois só o hash fica no banco. |
| `FRONTEND_DIR` | não | `../frontend` (relativo a `backend/`) | Diretório dos arquivos estáticos do frontend. |
| `DATABASE_PATH` | não | `/app/data/central.db` | Caminho do arquivo SQLite. |

## Criação do primeiro admin

Dois caminhos (implementados; use um deles):

**1. Via env (automático no boot).** Preencha `ADMIN_EMAIL` e
`ADMIN_PASSWORD` no `.env` antes do primeiro boot. Se ainda não existir
nenhum admin, ele é criado com hash bcrypt. Depois disso as variáveis são
ignoradas (pode removê-las do `.env`). Na VPS, o `.env` deve ter `chmod 600`.

**2. Página de setup guardada por token.** Com o app no ar e ainda sem
nenhum admin, acesse:

```
GET /setup?token=<SETUP_TOKEN>
```

Preencha e-mail, nome e senha (mín. 6 caracteres). Depois de criado, o
setup fecha: o token passa a não valer mais e `/setup` retorna 404. Token
errado retorna 403.

Depois do primeiro admin, os demais usuários são criados por um admin em
`POST /api/admin/usuarios` (com a lista de mesas permitidas).

## API

Tudo em JSON. Auth de usuário por cookie de sessão; API-ponte do Muse por
Bearer token. Códigos: 401 sem autenticação (ou sem token Muse), 403 sem
permissão/token errado, 404 recurso inexistente, 409 e-mail duplicado,
422 validação.

### Auth (cookie de sessão)

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/auth/login` | `{email, senha}` → 200 `{user:{id,email,nome,admin}}` + cookie; 401 se inválido. |
| `POST` | `/api/auth/logout` | Encerra a sessão e limpa o cookie. |
| `GET` | `/api/auth/me` | Usuário atual ou 401. |
| `GET` | `/api/health` | `{status:"ok"}` (sem auth; para o proxy/monitoramento). |

### Mesas e pedidos (login obrigatório)

Pedir numa mesa exige permissão naquela mesa — 403 sem permissão. Admin tem
todas (`pode_pedir: true` em todas).

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/mesas` | `[{id, nome, status, tarefa_atual, ultimo_resultado, cor, pode_pedir}]`. |
| `GET` | `/api/mesas/{id}` | Uma mesa (+ `pode_pedir`). |
| `GET` | `/api/pedidos?mesa_id=` | Pedidos do usuário logado (admin vê todos). `[{id, mesa_id, mesa_nome, usuario_nome, texto, status, resposta, criado_em, respondido_em}]`. O filtro `mesa_id` é opcional. |
| `POST` | `/api/mesas/{id}/pedidos` | `{texto}` → 201, pedido criado com status `pendente`. |

### Admin (só `admin=true`)

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/admin/usuarios` | `[{id, email, nome, admin, criado_em, mesas:[ids], permissoes:{id:true}}]`. |
| `POST` | `/api/admin/usuarios` | `{email, nome, senha, admin, mesas:[ids]}` → 201. Também aceita `permissoes:{id:bool}` no lugar de `mesas`. |
| `PATCH` | `/api/admin/usuarios/{id}` | `{nome?, admin?, mesas?}` (ou `permissoes:{id:bool}`). Não permite remover/demotar o último admin (400). |
| `POST` | `/api/admin/usuarios/{id}/reset-senha` | `{senha}` (também aceita `{nova_senha}`). Derruba todas as sessões do usuário. |
| `DELETE` | `/api/admin/usuarios/{id}` | Remove o usuário (não a si mesmo, nem o último admin). |
| `PATCH` | `/api/admin/mesas/{id}` | `{status?, tarefa_atual?, ultimo_resultado?}`. Status validado (422 se inválido). |

### API-ponte do Muse

Header `Authorization: Bearer <MUSE_API_TOKEN>`. Sem token → 401; token
errado → 403. O Muse **não** conclui/fecha protocolos aqui — só responde
pedidos e atualiza status/tarefa/resultado das mesas.

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/muse/pedidos-pendentes` | `[{id, mesa_id, mesa_nome, usuario_email, usuario_nome, texto, criado_em}]` (só `pendente`, mais antigos primeiro). |
| `POST` | `/api/muse/pedidos/{id}/responder` | `{resposta}` → marca `respondido`, grava `respondido_em` e a resposta. |
| `GET` | `/api/muse/mesas` | Todas as mesas (4 principais + 34 de setor) com status/tarefa/último resultado e, nas de setor, os números (`novas_mes`, `abertas`, `atrasadas`, `total_ouvidorias`, `mensais`, `precisa_ajuda`). |
| `POST` | `/api/muse/mesas/{id}` | `{status?, tarefa_atual?, ultimo_resultado?, novas_mes?, abertas?, atrasadas?, total_ouvidorias?, mensais?}` → atualiza a mesa (a atualização diária usa os campos numéricos para manter os setores frescos). |

Exemplo (poll do Muse):

```bash
curl -H "Authorization: Bearer $MUSE_API_TOKEN" \
  https://central.brusque.app.br/api/muse/pedidos-pendentes
curl -X POST -H "Authorization: Bearer $MUSE_API_TOKEN" \
  -H "Content-Type: application/json" -d '{"resposta":"..."}' \
  https://central.brusque.app.br/api/muse/pedidos/12/responder
```

## Banco (SQLite)

| Tabela | Colunas |
|---|---|
| `usuarios` | `id`, `email` (único), `nome`, `senha_hash`, `admin` (bool), `criado_em` |
| `mesas` | `id` (slug), `nome`, `status`, `tarefa_atual`, `ultimo_resultado`, `cor`, `tipo` (`principal`/`setor`), `secretaria_id`, `secretaria_nome`, `novas_mes`, `abertas`, `atrasadas`, `total_ouvidorias`, `mensais` (JSON) |
| `permissoes` | `usuario_id`, `mesa_id` (PK composta) |
| `pedidos` | `id`, `mesa_id`, `usuario_id`, `texto`, `status` (`pendente`/`em_andamento`/`respondido`), `resposta` (nullable), `criado_em`, `atualizado_em`, `respondido_em` |
| `sessoes` | `token`, `usuario_id`, `expira_em`, `criado_em` |

Backup: copiar `data/central.db` (com o app parado, ou copie também o
`-wal` se existir). Restore: devolver o arquivo e subir o app.

## Testes

```bash
pip install -r tests/requirements.txt   # pytest + httpx
python -m pytest tests/ -q
```

Cobertura: login ok/falha, `me` sem sessão → 401, pedido sem permissão →
403, pedido com permissão → 201, fluxo da API-ponte (401 sem token, 403 com
token errado, lista pendentes, responder marca respondido, atualizar mesa),
admin só para admin (CRUD de usuários, proteção do último admin, reset de
senha), setup do primeiro admin (token errado → 403, fecha após criar),
criação do admin via env e as 34 mesas de setor (seed, números reais, regra
de alerta, atualização dos números pela ponte, pedido em mesa de setor com
e sem permissão, migração de banco antigo). **46 testes, todos passando.**

## Notas de segurança

- Nunca commite `.env`, `*.db` ou hashes/senhas. O `.env.example` só tem
  placeholders.
- Na VPS: `chmod 600 .env` e o volume `./data` com permissão só para o
  usuário do Docker.
- O cookie de sessão só sai com flag `Secure` quando a requisição chega por
  HTTPS (atrás do Caddy, com `X-Forwarded-Proto`). Localmente (http) ele
  sai sem `Secure` — comportamento esperado.
- O reset de senha de um usuário derruba todas as sessões dele.
- Não existe endpoint para concluir/arquivar protocolo ou apagar mesas —
  de propósito: o Muse só responde pedidos e atualiza o quadro das mesas.
