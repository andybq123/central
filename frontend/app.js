/* Central — Escritório do Ouvidorzinho (frontend estático, mesma origem: API em /api).
   Nenhum dado de mesa, tarefa ou resultado é inventado: tudo vem de GET /api/mesas.
   Enquanto carrega, a tela mostra "Carregando...". */
'use strict';

/* ================= Utilidades ================= */
const $ = (id) => document.getElementById(id);
const REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function normalizar(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}
function formatarData(valor) {
  if (!valor) return null;
  const d = new Date(valor);
  if (isNaN(d.getTime())) return String(valor);
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function mostrarToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(mostrarToast._t);
  mostrarToast._t = setTimeout(() => { t.hidden = true; }, 3500);
}

/* ================= Estado ================= */
/* Layout da cena 3D — igual ao do Space (Escritório do Ouvidorzinho):
   sala principal 24×15, fileira da frente (da esquerda para a direita)
   Ouvidorzinho, Backup, Triagem em z=3.4; Coordenação atrás, em z=-3.8.
   Sala dos Setores na ala leste, grande e espaçada: 6 colunas x 6 fileiras,
   corredores largos (dx 4.0, dz 3.0), 34 mesas bem distribuídas.
   Os nomes/cores abaixo são só o layout visual; nome, status, tarefa e
   último resultado sempre vêm de GET /api/mesas. */
const MESAS_FIXAS = [
  { chave: 'ouvidorzinho', nome: 'Ouvidorzinho', cor: 0x8b5cf6, css: '#8b5cf6', pos: [-7.6, 0, 3.4] },
  { chave: 'backup',       nome: 'Backup',       cor: 0xd97706, css: '#d97706', pos: [-2.4, 0, 3.4] },
  { chave: 'triagem',      nome: 'Triagem',      cor: 0x2563eb, css: '#2563eb', pos: [2.8, 0, 3.4] },
  { chave: 'coordenacao',  nome: 'Coordenação',  cor: 0x16a34a, css: '#16a34a', pos: [-3.4, 0, -3.8] },
];
/* Assentos da Sala de Descanso (canto nordeste, junto à parede do fundo),
   iguais aos do Space: sofá (2 lugares) e puffs. */
const REST_SEATS = {
  sofaA: { x: 5.75, z: -6.02, sitY: 0.19 },
  sofaB: { x: 7.15, z: -6.02, sitY: 0.19 },
  puffA: { x: 9.75, z: -4.35, sitY: -0.16 },
  puffB: { x: 10.3, z: -2.75, sitY: -0.16 },
};
const REST_SPOT = { ouvidorzinho: 'sofaA', coordenacao: 'sofaB', backup: 'puffA', triagem: 'puffB' };
/* Visões da câmera — iguais às do Space (FOV 41, câmera cinematográfica
   mais baixa e próxima, nunca vista de cima). A Sala de Reunião fica ao
   norte da Sala dos Setores; a Praça, ao sul da sala principal. */
const VIEWS = {
  principal: { pos: [0, 13.2, 15.9], tgt: [0, 0.2, -0.7] },
  setores: { pos: [27.7, 20, 24.5], tgt: [27.7, 0.2, 0] },
  reuniao: { pos: [23, 12.5, -24.5], tgt: [23, 0.2, -14.8] },
  praca: { pos: [0, 14, 32], tgt: [0, 0.2, 14] },
  geral: { pos: [15.5, 44, 46], tgt: [15.5, 0, 0] },
};
/* Sala de Reunião: ao norte da Sala dos Setores (x 14..32, z -19.5..-10.45),
   porta na parede dos fundos dos setores (x 19..21.5). 3 mesas: o agente
   senta ao norte (de frente para +z) e o usuário ao sul (de frente para -z). */
const REUNIAO_SALA = { x0: 14, x1: 32, z0: -19.5, z1: -10.45 };
const MESAS_REUNIAO_POS = [
  { n: 1, pos: [17.5, 0, -15] },
  { n: 2, pos: [23, 0, -15] },
  { n: 3, pos: [28.5, 0, -15] },
];
/* Praça: ao sul da sala principal (x -13..13, z 9..23), piso pavimentado,
   fonte central, bancos, canteiros, árvores e postes. A borda leste (x=13)
   alinha com a divisória da sala principal (12.95): a praça não invade a
   Sala dos Setores. */
const PRACA = { x0: -13, x1: 13, z0: 9, z1: 23 };
/* Bebedouro e mesa de café (cantinho do café, junto à Sala de Descanso):
   o café já existia como objeto (criarCantinhoCafe); o bebedouro fica ao
   lado, na parede leste. Serviço = onde o agente bebe; fila = onde espera
   quando o ponto está ocupado (a rotina do servidor decide quem espera). */
const PONTOS_CAFE = {
  cafe: { servico: [10.2, 1.4], fila: [8.9, 1.4], rotY: Math.PI / 2 },
  bebedouro: { servico: [10.9, 3.6], fila: [9.7, 3.6], rotY: Math.PI / 2 },
};
const CAFE_VEL = 1.4; // m/s andando até o café/bebedouro (igual à fadiga)
/* Texto único do alerta de setor (balão 3D, cartões do painel e relatório).
   A REGRA não muda: abertas >= 200 OU (atrasadas >= 10 E >= 70% das abertas). */
const ALERTA_TEXTO = '⚠ Muitas ouvidorias pendentes';
/* Assentos dos personagens dos usuários na Sala de Descanso (pontos no
   tapete, fora do sofá/puffs/mesinha, que pertencem às 4 mesas principais).
   Quando há mais usuários que assentos, o assento repete com um pequeno
   deslocamento. */
const USER_REST_SEATS = [
  { x: 4.4, z: -3.4 }, { x: 4.4, z: -5.2 }, { x: 10.9, z: -5.6 },
  { x: 11.2, z: -3.4 }, { x: 8.8, z: -2.2 }, { x: 5.2, z: -2.2 },
];
const CORES_USUARIO = [0x0ea5e9, 0xec4899, 0x84cc16, 0xf97316, 0x14b8a6, 0xeab308, 0xa855f7, 0xef4444];
/* Câmera livre (todas as salas, igual à da Sala dos Setores no Space):
   arrastar passeia pela sala e rodinha/pinça dá zoom. Trocar de visão nos
   botões volta ao enquadramento padrão. */
const freeCam = { active: false, tgt: null, dist: 0, dir: null };
let camScale = 1;
const STATUS_ROTULO = {
  trabalhando: 'Trabalhando',
  acompanhando: 'Acompanhando',
  aguardando: 'Aguardando (descansando)',
  precisa_de_voce: 'Precisa de você',
};

/* ---- Sala dos Setores (ala leste, grande e espaçada) ----
   Sala de 30.6×20.6 (x de 12.4 a 43, z de -10.3 a 10.3), 34 mesas em
   6 colunas x 6 fileiras com corredores largos: 4.6 m de respiro entre
   colunas e 3.4 m entre fileiras — iguais às do Space. */
const SETOR_COLS = [16.2, 20.8, 25.4, 30.0, 34.6, 39.2];
const SETOR_ROWS = [-8.5, -5.1, -1.7, 1.7, 5.1, 8.5];
const SETOR_SALA = { cx: 27.7, x0: 12.4, x1: 43.0, z0: -10.3, z1: 10.3 };

function corNumero(css) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(css || '').trim());
  return m ? parseInt(m[1], 16) : 0x64748b;
}
/* Regra de alerta da Sala dos Setores — a mesma vive no backend
   (main.py: precisa_de_ajuda); se mudar aqui, mude lá também. */
function precisaAjudaSetor(m) {
  if (!m) return false;
  if (m.precisa_ajuda === true) return true;
  if (m.precisa_ajuda === false) return false;
  const ab = m.abertas || 0, at = m.atrasadas || 0;
  return ab >= 200 || (at >= 10 && at * 10 >= ab * 7);
}
/* Tendência do setor a partir dos mensais (ago/set/out/nov). Só usa os
   números da API; sem inventar nada. */
function textoTendencia(m) {
  const mensais = (m && m.mensais) || {};
  const ago = mensais.ago || 0, set = mensais.set || 0, out = mensais.out || 0;
  const nov = mensais.nov ?? m.novas_mes ?? 0;
  const media = (ago + set + out) / 3;
  const partes = ['Ago: ' + ago + ' • Set: ' + set + ' • Out: ' + out + ' • Nov: ' + nov + '.'];
  if (out > 0) {
    const pct = Math.round(((nov - out) / out) * 100);
    partes.push(nov > out ? 'Em novembro, ' + pct + '% a mais que em outubro (' + out + ').'
      : nov < out ? 'Em novembro, ' + Math.abs(pct) + '% a menos que em outubro (' + out + ').'
      : 'Em novembro, o mesmo número de outubro (' + out + ').');
  } else if (nov > 0) {
    partes.push('Em outubro não houve novas; em novembro foram ' + nov + '.');
  } else {
    partes.push('Sem novas em outubro e novembro.');
  }
  if (media > 0) {
    const mediaTxt = media.toFixed(0) + '/mês';
    partes.push(nov > media ? 'Acima da média de ago–out (' + mediaTxt + ').'
      : nov < media ? 'Abaixo da média de ago–out (' + mediaTxt + ').'
      : 'Na média de ago–out (' + mediaTxt + ').');
  }
  return partes.join(' ');
}

const state = {
  usuario: null,
  mesas: [],          // dados crus da API, na ordem recebida
  mesaPorChave: {},   // chave fixa -> dados da API (ou null)
  mesaPorId: {},      // id da API -> dados da API (todas as mesas)
  mesasSetor: [],     // mesas tipo 'setor' (Sala dos Setores)
  mesaAberta: null,   // chave fixa (ou 'extra:<id>') da mesa com diálogo aberto
  mesasExtras: [],    // mesas devolvidas pela API sem correspondência com o layout
  cenaPronta: false,
  limpando: false,
  salaAtual: 'principal',
  setoresConstruidos: false,
  reuniaoConstruida: false,
  pracaConstruida: false,
  usuariosCena: [],   // [{id, nome}] de GET /api/usuarios-cena
  reunioes: [],       // reuniões ativas + aguardando, de GET /api/reunioes
  reuniaoAberta: null, // id do pedido com o diálogo de reunião aberto
  reunioesEncerradas: {}, // pedidoId -> {vistoEm, mesaId, usuarioId, mesaReuniao} (volta à mesa)
  estadoEscritorio: null, // snapshot de GET /api/estado-escritorio (+ recebidoEm local)
  rotinaCafe: null, // visitas de GET /api/rotina-cafe (+ recebidoEm local)
  sse: null,          // EventSource do canal em tempo real
  sseFallback: null,  // timer do polling curto quando o SSE falha
};

/* ================= Tempo do servidor + determinismo ================= */
/* O escritório é COMPARTILHADO: o servidor é a fonte da verdade e todas
   as sessões mostram o mesmo estado no mesmo instante. Animações que
   precisam ser iguais em todas as telas (faxina, reuniões, fadiga,
   pedestres da praça) são funções do CARIMBO DO SERVIDOR, nunca do
   relógio local nem de Math.random. O cliente compensa o relógio com o
   `servidor_agora` do último snapshot de /api/estado-escritorio. */
function agoraServidorMs() {
  const snap = state.estadoEscritorio;
  if (snap && snap.servidor_agora && snap.recebidoEm) {
    const srv = Date.parse(snap.servidor_agora);
    if (!isNaN(srv)) return srv + (Date.now() - snap.recebidoEm);
  }
  return Date.now();
}
/* Semente determinística por chave (para piscar, folhear, ciclos): o mesmo
   personagem pisca no mesmo instante em todas as sessões. */
function sementeDe(chave) {
  let h = 0;
  const s = String(chave || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}
/* Suavização (ease in-out) do progresso 0..1 de um trecho de caminhada:
   o bonequinho arranca e para com calma, sem tranco. */
function suavizar(p) {
  const c = Math.max(0, Math.min(1, p));
  return c * c * (3 - 2 * c);
}
/* Ponto de uma rota (lista de [x, z]) a uma distância percorrida: devolve
   [x, z, rotY] (rotY olhando para o próximo ponto). Rota fechada (o último
   ponto liga ao primeiro) quando `fechada` é true. */
function posicaoNaRota(rota, distancia, fechada) {
  if (!rota || !rota.length) return [0, 0, 0];
  const pts = fechada ? rota.concat([rota[0]]) : rota;
  let total = 0;
  const trechos = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dz);
    trechos.push({ len, x0: pts[i][0], z0: pts[i][1], dx, dz });
    total += len;
  }
  if (total <= 0) return [pts[0][0], pts[0][1], 0];
  let d = distancia;
  if (fechada) d = ((d % total) + total) % total;
  else d = Math.max(0, Math.min(total, d));
  for (const tr of trechos) {
    if (d <= tr.len || tr === trechos[trechos.length - 1]) {
      const p = tr.len > 0 ? d / tr.len : 0;
      const ps = suavizar(p);
      return [
        tr.x0 + tr.dx * ps,
        tr.z0 + tr.dz * ps,
        Math.atan2(tr.dx, tr.dz),
      ];
    }
    d -= tr.len;
  }
  const last = pts[pts.length - 1];
  return [last[0], last[1], 0];
}
function comprimentoRota(rota, fechada) {
  if (!rota || rota.length < 2) return 0;
  const pts = fechada ? rota.concat([rota[0]]) : rota;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return total;
}

/* ================= API (mesma origem) ================= */
async function api(path, options) {
  const opts = Object.assign({ credentials: 'same-origin', headers: {} }, options || {});
  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, opts);
  let data = null;
  const texto = await res.text();
  try { data = texto ? JSON.parse(texto) : null; } catch (e) { data = null; }
  return { ok: res.ok, status: res.status, data };
}
function extrairLista(data, chave) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[chave])) return data[chave];
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

/* ---- Normalização dos dados da mesa (aceita variações de nome de campo) ---- */
function campoMesa(m, nomes) {
  for (const n of nomes) if (m[n] !== undefined && m[n] !== null && m[n] !== '') return m[n];
  return null;
}
function idMesa(m) { return campoMesa(m, ['id', 'mesa_id', 'slug', 'chave']) || ''; }
function nomeMesa(m, fallback) { return campoMesa(m, ['nome', 'name', 'titulo']) || fallback; }
function statusMesa(m) {
  const s = normalizar(campoMesa(m, ['status', 'estado']) || '');
  if (s === 'precisadevoce' || s === 'precisadevocê' || s === 'precisando') return 'precisa_de_voce';
  if (['trabalhando', 'acompanhando', 'aguardando', 'precisa_de_voce'].includes(s)) return s;
  return '';
}
function tarefaMesa(m) { return campoMesa(m, ['tarefa_atual', 'tarefaAtual', 'tarefa', 'atividade_atual', 'atividade']) || ''; }
function resultadoMesa(m) { return campoMesa(m, ['ultimo_resultado', 'ultimoResultado', 'ultimo_resultado_texto', 'resultado']) || ''; }
function dataResultadoMesa(m) { return campoMesa(m, ['ultimo_resultado_data', 'ultimoResultadoData', 'data_ultimo_resultado', 'atualizado_em', 'updated_at']) || ''; }
function podePedirMesa(m, chave) {
  const direto = campoMesa(m, ['pode_pedir', 'permitido', 'tem_permissao', 'pode_pedir_nesta_mesa']);
  if (direto === false) return false;
  if (direto === true) return true;
  const perms = m.permissoes || m.permissao || m.mesas_permitidas;
  if (Array.isArray(perms)) {
    return perms.some((p) => normalizar(typeof p === 'string' ? p : (p.id || p.slug || p.nome || '')) === chave
      || (typeof p === 'object' && p && p.permitido === false ? false : normalizar(p.id || p.slug || '') === chave));
  }
  if (perms && typeof perms === 'object') {
    if (perms[chave] !== undefined) return !!perms[chave];
    const id = normalizar(idMesa(m));
    if (perms[id] !== undefined) return !!perms[id];
  }
  return true; // sem informação de restrição: permite; o backend responde 403 se não houver permissão
}
/* Associa cada mesa devolvida pela API a um lugar do layout (por id/slug/nome).
   Mesas da API sem correspondência com o layout não são descartadas nem
   forçadas em outro lugar: voltam em `extras` e aparecem no painel inferior. */
function casarMesas(listaApi) {
  const porChave = {};
  const extras = [];
  const usados = new Set();
  MESAS_FIXAS.forEach((fixa) => {
    const achada = listaApi.find((m, i) => {
      if (usados.has(i)) return false;
      const candidatos = [idMesa(m), nomeMesa(m, ''), m.slug || '', m.chave || ''];
      return candidatos.some((c) => normalizar(c) === fixa.chave);
    });
    if (achada) { porChave[fixa.chave] = achada; usados.add(listaApi.indexOf(achada)); }
    else porChave[fixa.chave] = null;
  });
  listaApi.forEach((m, i) => { if (!usados.has(i)) extras.push(m); });
  return { porChave, extras };
}

/* ================= Autenticação ================= */
async function verificarSessao() {
  try {
    const r = await api('/api/auth/me');
    if (r.ok && r.data) {
      const u = r.data.usuario || r.data.user || r.data;
      if (u && (u.email || u.nome || u.id)) { entrar(u); return true; }
      if (r.data && r.data.autenticado === false) return false;
      entrar(u && typeof u === 'object' ? u : { email: '' });
      return true;
    }
  } catch (e) { /* sem sessão / API fora do ar: fica no login */ }
  return false;
}

function entrar(usuario) {
  state.usuario = usuario || {};
  $('tela-login').hidden = true;
  $('app').hidden = false;
  const nome = state.usuario.nome || state.usuario.name || state.usuario.email || '';
  $('topo-usuario').textContent = nome ? ('Logado como ' + nome + (state.usuario.admin ? ' (admin)' : '')) : '';
  $('btn-admin').hidden = !state.usuario.admin;
  initCenaSePreciso();
  carregarMesas();
  carregarEstadoEscritorio();
  carregarUsuariosCena();
  carregarReunioes();
  carregarRotinaCafe();
  iniciarSSE();
}

function sairParaLogin() {
  pararSSE();
  state.usuario = null;
  $('app').hidden = true;
  $('modal-mesa').hidden = true;
  $('modal-admin').hidden = true;
  $('modal-reuniao').hidden = true;
  $('tela-login').hidden = false;
  $('login-erro').hidden = true;
  $('form-login').reset();
}

async function fazerLogin(e) {
  e.preventDefault();
  const email = $('login-email').value.trim();
  const senha = $('login-senha').value;
  const erro = $('login-erro');
  erro.hidden = true;
  $('btn-login').disabled = true;
  $('btn-login').textContent = 'Entrando...';
  try {
    const r = await api('/api/auth/login', { method: 'POST', body: { email, senha } });
    if (!r.ok) {
      erro.textContent = r.status === 401 || r.status === 403
        ? 'E-mail ou senha inválidos. Verifique os dados e tente novamente.'
        : 'Não foi possível entrar. Tente novamente em instantes.';
      erro.hidden = false;
      return;
    }
    const u = (r.data && (r.data.usuario || r.data.user)) || null;
    if (u) entrar(u);
    else await verificarSessao();
  } catch (err) {
    erro.textContent = 'Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.';
    erro.hidden = false;
  } finally {
    $('btn-login').disabled = false;
    $('btn-login').textContent = 'Entrar';
  }
}

async function fazerLogout() {
  try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch (e) { /* segue para o login mesmo assim */ }
  sairParaLogin();
}

/* ================= Mesas: carga + painel inferior ================= */
async function carregarMesas() {
  const lista = $('lista-mesas');
  const atividades = $('atividades-recentes');
  if (!state.mesas.length) {
    lista.innerHTML = '<p class="carregando">Carregando...</p>';
    atividades.innerHTML = '<li class="carregando">Carregando...</li>';
  }
  try {
    const r = await api('/api/mesas');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const dados = extrairLista(r.data, 'mesas');
    state.mesas = dados;
    const casadas = casarMesas(dados);
    state.mesaPorChave = casadas.porChave;
    state.mesasExtras = casadas.extras.filter((m) => (m.tipo || '') !== 'setor');
    state.mesasSetor = dados.filter((m) => (m.tipo || '') === 'setor');
    state.mesaPorId = {};
    dados.forEach((m) => { const id = idMesa(m); if (id) state.mesaPorId[id] = m; });
    renderPainelMesas();
    atualizarCenaComMesas();
    if (state.mesaAberta) preencherDialogoMesa(state.mesaAberta);
  } catch (err) {
    lista.innerHTML = '<p class="erro">Não foi possível carregar as mesas. Verifique a conexão e recarregue a página.</p>';
    atividades.innerHTML = '<li class="erro">Não foi possível carregar as atividades.</li>';
  }
}

function cartaoMesa(nome, css, status, tarefa, resultado, dataRes, aoAbrir, prefixoTarefa, classeExtra) {
  const rotulo = status ? (STATUS_ROTULO[status] || status) : 'Carregando...';
  const btn = document.createElement('button');
  btn.className = 'cartao-mesa' + (classeExtra ? ' ' + classeExtra : '');
  btn.style.setProperty('--cor-mesa', css);
  btn.type = 'button';
  btn.innerHTML =
    '<h3></h3>' +
    '<p><span class="pill' + (status ? ' pill-' + status : '') + '"></span></p>' +
    '<p class="mesa-tarefa"></p>' +
    '<p class="mesa-resultado"></p>';
  btn.querySelector('h3').textContent = nome;
  btn.querySelector('.pill').textContent = rotulo;
  const tarefaEl = btn.querySelector('.mesa-tarefa');
  if (tarefa) {
    tarefaEl.textContent = (prefixoTarefa === undefined ? 'Tarefa atual: ' : prefixoTarefa) + tarefa;
    if (prefixoTarefa === '') tarefaEl.classList.add('mesa-numeros');
  } else tarefaEl.remove();
  const resEl = btn.querySelector('.mesa-resultado');
  if (resultado) resEl.textContent = 'Último resultado' + (dataRes ? ' (' + dataRes + ')' : '') + ': ' + resultado;
  else resEl.remove();
  btn.addEventListener('click', aoAbrir);
  return btn;
}

function itemAtividade(nome, resultado, dataRes) {
  const li = document.createElement('li');
  const strong = document.createElement('strong');
  strong.textContent = nome + ': ';
  li.appendChild(strong);
  li.appendChild(document.createTextNode(resultado));
  if (dataRes) {
    li.appendChild(document.createElement('br'));
    const small = document.createElement('small');
    small.textContent = dataRes;
    li.appendChild(small);
  }
  return li;
}

function renderPainelMesas() {
  const lista = $('lista-mesas');
  lista.innerHTML = '';
  const atividades = $('atividades-recentes');
  atividades.innerHTML = '';
  let algumaAtividade = false;

  MESAS_FIXAS.forEach((fixa) => {
    const m = state.mesaPorChave[fixa.chave];
    const status = m ? statusMesa(m) : '';
    const resultado = m ? resultadoMesa(m) : '';
    const dataRes = m ? formatarData(dataResultadoMesa(m)) : null;
    lista.appendChild(cartaoMesa(
      nomeMesa(m, fixa.nome), fixa.css, status,
      m ? tarefaMesa(m) : '', resultado, dataRes,
      () => abrirMesa(fixa.chave)
    ));
    if (resultado) { algumaAtividade = true; atividades.appendChild(itemAtividade(nomeMesa(m, fixa.nome), resultado, dataRes)); }
  });

  // Sala dos Setores: uma mesa por secretaria, alertas primeiro.
  const listaSetores = $('lista-setores');
  listaSetores.innerHTML = '';
  const setoresOrdenados = [...(state.mesasSetor || [])].sort((a, b) =>
    (precisaAjudaSetor(b) - precisaAjudaSetor(a)) || ((b.abertas || 0) - (a.abertas || 0)));
  setoresOrdenados.forEach((m) => {
    const status = statusMesa(m);
    const resultado = resultadoMesa(m);
    const dataRes = formatarData(dataResultadoMesa(m));
    const card = cartaoMesa(
      nomeMesa(m, 'Setor'), m.cor || '#64748b', status,
      'Novas em nov: ' + (m.novas_mes ?? 0) + ' • ' + (m.abertas || 0) + ' abertas, ' + (m.atrasadas || 0) + ' atrasadas',
      resultado, dataRes,
      () => abrirMesa(String(idMesa(m))),
      '', 'setor'
    );
    if (precisaAjudaSetor(m)) {
      card.classList.add('alerta');
      const p = document.createElement('p');
      p.className = 'alerta-linha';
      p.textContent = ALERTA_TEXTO;
      card.appendChild(p);
      if (resultado) { algumaAtividade = true; atividades.appendChild(itemAtividade(nomeMesa(m, 'Setor') + ' ⚠', resultado, dataRes)); }
    }
    listaSetores.appendChild(card);
  });
  if (!setoresOrdenados.length) {
    listaSetores.innerHTML = '<p class="carregando">Nenhuma mesa de setor.</p>';
  }

  // Mesas devolvidas pela API sem lugar no layout 3D: aparecem no painel do mesmo jeito.
  state.mesasExtras.forEach((m) => {
    const status = statusMesa(m);
    const resultado = resultadoMesa(m);
    const dataRes = formatarData(dataResultadoMesa(m));
    lista.appendChild(cartaoMesa(
      nomeMesa(m, 'Mesa'), '#64748b', status,
      tarefaMesa(m), resultado, dataRes,
      () => abrirMesa('extra:' + String(idMesa(m) || nomeMesa(m, '')))
    ));
    if (resultado) { algumaAtividade = true; atividades.appendChild(itemAtividade(nomeMesa(m, 'Mesa'), resultado, dataRes)); }
  });

  if (!algumaAtividade) {
    atividades.innerHTML = '<li>Nenhum resultado registrado ainda.</li>';
  }
}

/* ================= Cena 3D (Three.js) ================= */
/* Visual igual ao do Space (Escritório do Ouvidorzinho): paredes marrons
   escuras e quentes, piso de tábuas detalhado, letreiro emoldurado,
   relógio, janela com céu, quadro branco, estante, luminárias, poças de
   luz quente, plantas, rack de T.I. na parede lateral (nunca sobre o
   letreiro) e Sala de Descanso com sofá verde-água. */
let renderer, scene, camera, clock;
let bonecos = {};        // chave -> { grupo, bracoE, bracoD, pernaE, pernaD, cabeca, olhoE, olhoD, estado, ... }
let limpador = null;
let manchas = [];        // { mesh, base }
let papeis = [];
let balaoAlvo = null;    // boneco cuja fala está visível
let balaoTimer = null;
let zzAlvo = null;
let clockSec = null;     // ponteiro de segundos do relógio de parede
let clockHour = null;    // ponteiro de horas (hora real, do servidor)
let clockMin = null;     // ponteiro de minutos (hora real, do servidor)
let rackBlinkers = [];   // LEDs do rack que piscam
let screenMats = [];     // materiais das telas (brilho que varia)
let curTgt = null;       // alvo atual da câmera (desliza até a visão)
let fallenPapers = [];   // folhas caídas das mesas em alerta, em animação
// Ponteiros ativos na cena (clique vs. arrastar, pinça de zoom)
let activePtrs = {};
let downX = 0, downY = 0, dragMoved = false, pinchDist = 0;

function std(cor, rough, extra) {
  const o = { color: cor, roughness: rough == null ? 0.85 : rough, metalness: 0 };
  if (extra) Object.assign(o, extra);
  return new THREE.MeshStandardMaterial(o);
}
function box(w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function rbox(w, h, d, r, material, x, y, z) {
  const geo = THREE.RoundedBoxGeometry ? new THREE.RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(geo, material);
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cyl(rt, rb, h, material, x, y, z, seg) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 20), material);
  m.position.set(x || 0, y || 0, z || 0);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function plateTexture(lines, w, h, opts) {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = Math.round(1024 * h / w);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = opts.bg; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.strokeStyle = opts.border; ctx.lineWidth = 14;
  ctx.strokeRect(12, 12, cv.width - 24, cv.height - 24);
  ctx.fillStyle = opts.fg;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (opts.glow) { ctx.shadowColor = 'rgba(255,190,90,0.8)'; ctx.shadowBlur = 26; }
  const fs = opts.fontSize || 92;
  ctx.font = '800 ' + fs + 'px "Trebuchet MS", "Segoe UI", Verdana, sans-serif';
  const step = fs * 1.18;
  const y0 = cv.height / 2 - step * (lines.length - 1) / 2;
  lines.forEach((ln, i) => { ctx.fillText(ln, cv.width / 2, y0 + i * step); });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}
function plate(lines, w, h, opts) {
  const t = plateTexture(lines, w, h, opts);
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: t })
  );
}
// Plaquinha flutuante / balãozinho: o tamanho acompanha o texto
function labelSprite(text, opts) {
  opts = opts || {};
  const fs = opts.fontSize || 100;
  const font = '800 ' + fs + 'px "Trebuchet MS", "Segoe UI", Verdana, sans-serif';
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = font;
  const tw = meas.measureText(text).width;
  const padX = Math.round(fs * 0.55), padY = Math.round(fs * 0.32);
  const tailH = opts.tail ? Math.round(fs * 0.36) : 0;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(tw + padX * 2);
  cv.height = Math.ceil(fs + padY * 2 + tailH);
  const ctx = cv.getContext('2d');
  const pillH = cv.height - tailH;
  function pillPath(x, y, w, h, rr) {
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  if (opts.tail) {
    const cx = cv.width / 2, tw2 = fs * 0.2;
    ctx.beginPath();
    ctx.moveTo(cx - tw2, pillH - 12);
    ctx.lineTo(cx + tw2, pillH - 12);
    ctx.lineTo(cx, cv.height - 4);
    ctx.closePath();
    ctx.fillStyle = opts.bg; ctx.fill();
    ctx.strokeStyle = opts.border; ctx.lineWidth = 7; ctx.stroke();
  }
  pillPath(5, 5, cv.width - 10, pillH - 10, pillH / 2 - 5);
  ctx.fillStyle = opts.bg || 'rgba(23,16,11,0.93)';
  ctx.fill();
  ctx.strokeStyle = opts.border || 'rgba(240,179,94,0.95)';
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.font = font;
  ctx.fillStyle = opts.fg || '#ffe9bd';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, cv.width / 2, pillH / 2 + fs * 0.05);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  const worldH = opts.worldH || 0.62;
  sp.scale.set(worldH * cv.width / cv.height, worldH, 1);
  return sp;
}
function nameSprite(text, worldH) {
  return labelSprite(text, { fontSize: 104, worldH: worldH || 0.62 });
}
/* Balão de várias linhas (nome + quantidades): uma pílula só, com a largura
   fixa no mundo (o texto encolhe para caber), para ficar legível de longe,
   mesmo com a câmera afastada. Cada linha tem seu tamanho e sua cor. */
function balloonSprite(lines, opts) {
  opts = opts || {};
  const fontOf = (ln) => '800 ' + ln.fontSize + 'px "Trebuchet MS", "Segoe UI", Verdana, sans-serif';
  const meas = document.createElement('canvas').getContext('2d');
  let maxW = 0;
  lines.forEach((ln) => { meas.font = fontOf(ln); maxW = Math.max(maxW, meas.measureText(ln.text).width); });
  const padX = 64, padY = 30;
  const lineH = lines.map((ln) => Math.round(ln.fontSize * 1.28));
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(maxW + padX * 2);
  cv.height = Math.ceil(lineH.reduce((a, b) => a + b, 0) + padY * 2);
  const ctx = cv.getContext('2d');
  const rr = Math.min(46, cv.height / 2 - 6);
  ctx.beginPath();
  ctx.moveTo(rr + 5, 5);
  ctx.arcTo(cv.width - 5, 5, cv.width - 5, cv.height - 5, rr);
  ctx.arcTo(cv.width - 5, cv.height - 5, 5, cv.height - 5, rr);
  ctx.arcTo(5, cv.height - 5, 5, 5, rr);
  ctx.arcTo(5, 5, cv.width - 5, 5, rr);
  ctx.closePath();
  ctx.fillStyle = opts.bg || 'rgba(23,16,11,0.93)';
  ctx.fill();
  ctx.strokeStyle = opts.border || 'rgba(240,179,94,0.95)';
  ctx.lineWidth = 7;
  ctx.stroke();
  let y = padY;
  lines.forEach((ln, i) => {
    ctx.font = fontOf(ln);
    ctx.fillStyle = ln.fg || '#ffe9bd';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(ln.text, cv.width / 2, y + lineH[i] / 2 + ln.fontSize * 0.05);
    y += lineH[i];
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  const worldW = opts.worldW || 3.6;
  sp.scale.set(worldW, worldW * cv.height / cv.width, 1);
  return sp;
}
function screenTexture(seed) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 152;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#a8def7'; ctx.fillRect(0, 0, 256, 152);
  ctx.fillStyle = '#7cc3e8'; ctx.fillRect(0, 0, 256, 26);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(16, 13, 5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(34, 13, 5, 0, 7); ctx.fill();
  let rnd = seed;
  function rand() { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; }
  for (let row = 0; row < 6; row++) {
    const y = 42 + row * 17;
    let x = 16 + (row % 3) * 14;
    const n = 2 + Math.floor(rand() * 3);
    for (let i = 0; i < n; i++) {
      const wln = 22 + rand() * 52;
      ctx.fillStyle = rand() > 0.72 ? '#e07b39' : (rand() > 0.5 ? '#3f7fbf' : '#5aa2d6');
      ctx.fillRect(x, y, wln, 7);
      x += wln + 10;
      if (x > 215) break;
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// Piso de tábuas de madeira detalhado (não listrado): 8 fileiras, tom
// próprio por tábua, veios ondulados, nós e juntas desencontradas
function woodTexture() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 1024;
  const ctx = cv.getContext('2d');
  let seed = 13579;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  const rows = 8, rh = 1024 / rows;
  for (let r = 0; r < rows; r++) {
    const base = 172 + Math.floor(rnd() * 34) - 17;
    ctx.fillStyle = 'rgb(' + (base + 24) + ',' + Math.floor(base * 0.68) + ',' + Math.floor(base * 0.4) + ')';
    ctx.fillRect(0, r * rh, 1024, rh);
    for (let gLine = 0; gLine < 16; gLine++) {
      const gy = r * rh + 6 + rnd() * (rh - 12);
      ctx.strokeStyle = rnd() > 0.5 ? 'rgba(255,230,190,0.10)' : 'rgba(90,50,20,0.14)';
      ctx.lineWidth = 1 + rnd() * 2;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      for (let x = 0; x <= 1024; x += 64) ctx.lineTo(x, gy + Math.sin(x / 160 + r * 2 + gLine) * 3 + (rnd() - 0.5) * 2);
      ctx.stroke();
    }
    if (rnd() > 0.45) {
      const kx = 80 + rnd() * 860, ky = r * rh + rh / 2 + (rnd() - 0.5) * 40;
      for (let ring = 3; ring >= 1; ring--) {
        ctx.strokeStyle = 'rgba(80,45,18,0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(kx, ky, ring * 7, ring * 4.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(70,40,16,0.8)';
    ctx.fillRect(0, r * rh, 1024, 2);
    ctx.fillStyle = 'rgba(255,220,170,0.12)';
    ctx.fillRect(0, r * rh + 3, 1024, 2);
    const joints = 1 + Math.floor(rnd() * 2);
    for (let j = 0; j < joints; j++) {
      const jx = ((r * 331 + j * 457) % 900) + 60;
      ctx.fillStyle = 'rgba(70,40,16,0.8)';
      ctx.fillRect(jx, r * rh, 3, rh);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}
// Poça de luz quente no chão
function lightPool(x, z, r, opacity) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,205,130,0.55)');
  gr.addColorStop(1, 'rgba(255,205,130,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(r * 2, r * 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.028, z);
  m.renderOrder = 0;
  scene.add(m);
}

function material(cor, opts) {
  return new THREE.MeshStandardMaterial(Object.assign({ color: cor, roughness: 0.85, metalness: 0 }, opts || {}));
}

function caixa(w, h, d, cor, x, y, z, pai) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material(cor));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  (pai || scene).add(m); return m;
}
function cilindro(rt, rb, h, cor, x, y, z, pai) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 20), material(cor));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  (pai || scene).add(m); return m;
}
function esfera(r, cor, x, y, z, pai, opts) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18), material(cor, opts));
  m.position.set(x, y, z); m.castShadow = true;
  (pai || scene).add(m); return m;
}
function capsula(r, comp, cor, x, y, z, pai) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, comp, 6, 16), material(cor));
  m.position.set(x, y, z); m.castShadow = true;
  (pai || scene).add(m); return m;
}

function criarPlanta(x, z, escala) {
  const g = new THREE.Group();
  g.add(cyl(0.2, 0.15, 0.34, std(0xa34d2d, 0.9), 0, 0.17, 0));
  const greens = [0x5d8a46, 0x6f9c55, 0x4c7539];
  for (let i = 0; i < 4; i++) {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3 - i * 0.03, 0), std(greens[i % 3], 0.95));
    leaf.position.set((i % 2 ? 0.17 : -0.15), 0.55 + i * 0.13, (i % 3 === 0 ? 0.12 : -0.08));
    leaf.castShadow = true;
    g.add(leaf);
  }
  g.scale.setScalar(escala || 1);
  g.position.set(x, 0, z);
  scene.add(g);
  return g;
}

/* Mesa principal — igual à do Space: tampo de madeira, monitor com a tela
   virada para o bonequinho, teclado na frente do monitor (z=-0.48, entre o
   monitor e a cadeira), mouse, caneca, papéis, luminária de mesa, lápis,
   cabo e vasinho; cadeira na cor da frente. Sem plaquinha: o nome vive só
   no rótulo flutuante acima do bonequinho. */
function criarMesa3D(fixa, seed) {
  const [x, , z] = fixa.pos;
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.userData = { tipo: 'mesa', chave: fixa.chave };
  const wood = std(0xd9a066, 0.7), woodDark = std(0xa9743f, 0.8), dark = std(0x26303a, 0.55);
  g.add(box(2.7, 0.12, 1.25, wood, 0, 0.8, 0));
  g.add(box(0.12, 0.74, 1.05, woodDark, -1.26, 0.4, 0));
  g.add(box(0.12, 0.74, 1.05, woodDark, 1.26, 0.4, 0));
  g.add(box(2.7, 0.6, 0.07, woodDark, 0, 0.42, 0.6));
  // Monitor (costas para a câmera, tela virada para o bonequinho)
  g.add(box(0.5, 0.05, 0.3, dark, -0.25, 0.885, -0.18));
  g.add(box(0.09, 0.3, 0.09, dark, -0.25, 1.02, -0.18));
  g.add(box(1.18, 0.74, 0.07, dark, -0.25, 1.5, -0.18));
  const scrMat = new THREE.MeshBasicMaterial({ map: screenTexture(seed || 1000) });
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 0.62), scrMat);
  scr.position.set(-0.25, 1.5, -0.22);
  scr.rotation.y = Math.PI;
  g.add(scr);
  screenMats.push(scrMat);
  // Teclado e mouse na frente do monitor, entre o monitor e a cadeira,
  // ao alcance das mãos do bonequinho
  const kb = box(0.66, 0.045, 0.24, std(0x3a3e34, 0.6), -0.25, 0.885, -0.48);
  kb.rotation.y = 0.06;
  g.add(kb);
  g.add(rbox(0.11, 0.04, 0.17, 0.02, std(0x3a3e34, 0.5), 0.22, 0.885, -0.46));
  // Caneca
  g.add(cyl(0.055, 0.048, 0.12, std(0xe07b39, 0.5), 0.72, 0.92, 0.12, 14));
  g.add(box(0.34, 0.05, 0.44, std(0xf7ecd9, 0.9), 0.62, 0.885, -0.28));
  // Luminária de mesa com cúpula acesa
  const lampM = std(0x37424e, 0.5);
  g.add(cyl(0.09, 0.11, 0.04, lampM, 1.02, 0.88, -0.38, 14));
  const lampArm = cyl(0.022, 0.022, 0.52, lampM, 0.93, 1.13, -0.36, 8);
  lampArm.rotation.z = 0.5;
  g.add(lampArm);
  const lampHead = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 0.16, 16, 1, true),
    std(0xf0b35e, 0.5, { emissive: 0xff9d2e, emissiveIntensity: 0.55, side: THREE.DoubleSide })
  );
  lampHead.position.set(0.76, 1.33, -0.3);
  lampHead.rotation.z = 0.7;
  lampHead.castShadow = true;
  g.add(lampHead);
  // Pilha de papéis, segunda caneca, porta-lápis, cabo e vasinho
  const paper1 = box(0.36, 0.02, 0.48, std(0xffffff, 0.95), 0.3, 0.87, 0.32);
  paper1.rotation.y = 0.18;
  g.add(paper1);
  const paper2 = box(0.36, 0.02, 0.48, std(0xf7ecd9, 0.95), 0.32, 0.89, 0.3);
  paper2.rotation.y = -0.1;
  g.add(paper2);
  g.add(cyl(0.05, 0.044, 0.11, std(0x5f83cc, 0.5), -0.78, 0.915, 0.28, 14));
  g.add(cyl(0.05, 0.042, 0.1, std(0x9a7fd1, 0.6), 1.08, 0.91, 0.3, 12));
  const pencil = cyl(0.008, 0.008, 0.16, std(0xd9b84a, 0.6), 1.06, 1.0, 0.29, 6);
  pencil.rotation.z = 0.25;
  g.add(pencil);
  const pencil2 = cyl(0.008, 0.008, 0.15, std(0xc94f30, 0.6), 1.11, 0.99, 0.32, 6);
  pencil2.rotation.z = -0.2;
  g.add(pencil2);
  const cable = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.016, 8, 20, Math.PI), std(0x22262c, 0.6));
  cable.position.set(0.12, 0.865, -0.05);
  cable.rotation.x = Math.PI / 2;
  cable.rotation.z = 0.4;
  cable.castShadow = true;
  g.add(cable);
  g.add(cyl(0.05, 0.04, 0.08, std(0xa34d2d, 0.9), -1.08, 0.9, -0.4, 12));
  const deskLeaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.085, 0), std(0x6f9c55, 0.95));
  deskLeaf.position.set(-1.08, 1.02, -0.4);
  deskLeaf.castShadow = true;
  g.add(deskLeaf);
  // Cadeira na cor da frente
  const chairG = new THREE.Group();
  chairG.position.set(0, 0, -1.08);
  const chairMat = std(fixa.cor, 0.85);
  chairG.add(rbox(0.64, 0.1, 0.6, 0.04, chairMat, 0, 0.54, 0));
  chairG.add(rbox(0.64, 0.72, 0.1, 0.04, chairMat, 0, 0.98, -0.3));
  chairG.add(cyl(0.05, 0.05, 0.5, dark, 0, 0.27, 0, 12));
  chairG.add(cyl(0.3, 0.34, 0.06, dark, 0, 0.03, 0, 18));
  g.add(chairG);
  g.traverse((n) => { n.userData = g.userData; });
  scene.add(g);
  return g;
}

/* Mesa de setor — versão menor da mesa principal, no mesmo estilo: monitor
   com a tela virada para o bonequinho, teclado na frente (z=-0.44), caneca
   e uma folha que o subagente folheia enquanto trabalha; cadeira na cor
   do setor. */
function criarMesaSetor(fixa, seed) {
  const [x, , z] = fixa.pos;
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.userData = { tipo: 'mesa', chave: fixa.chave };
  const wood = std(0xd9a066, 0.7), woodDark = std(0xa9743f, 0.8), dark = std(0x26303a, 0.55);
  g.add(box(1.9, 0.1, 0.95, wood, 0, 0.78, 0));
  g.add(box(0.1, 0.72, 0.8, woodDark, -0.88, 0.39, 0));
  g.add(box(0.1, 0.72, 0.8, woodDark, 0.88, 0.39, 0));
  // Monitor com a tela virada para o bonequinho
  g.add(box(0.4, 0.04, 0.24, dark, -0.15, 0.85, -0.15));
  g.add(box(0.07, 0.24, 0.07, dark, -0.15, 0.97, -0.15));
  g.add(box(0.95, 0.6, 0.06, dark, -0.15, 1.32, -0.15));
  const scrMat = new THREE.MeshBasicMaterial({ map: screenTexture(seed || 1000) });
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.83, 0.5), scrMat);
  scr.position.set(-0.15, 1.32, -0.19);
  scr.rotation.y = Math.PI;
  g.add(scr);
  screenMats.push(scrMat);
  // Teclado na frente do monitor, ao alcance das mãos do bonequinho
  const kb = box(0.52, 0.04, 0.2, std(0x3a3e34, 0.6), -0.15, 0.85, -0.44);
  kb.rotation.y = 0.06;
  g.add(kb);
  g.add(cyl(0.045, 0.04, 0.1, std(0xe07b39, 0.5), 0.55, 0.88, 0.1, 12));
  // Folha que o subagente folheia enquanto trabalha
  const flip = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.42), std(0xffffff, 0.95, { side: THREE.DoubleSide }));
  flip.position.set(0.48, 0.845, -0.1);
  flip.rotation.x = -Math.PI / 2;
  flip.castShadow = true;
  g.add(flip);
  g.userData.flipPaper = flip;
  // Cadeira na cor do setor
  const chairG = new THREE.Group();
  chairG.position.set(0, 0, -0.92);
  const chairMat = std(fixa.cor, 0.85);
  chairG.add(rbox(0.56, 0.09, 0.52, 0.04, chairMat, 0, 0.5, 0));
  chairG.add(rbox(0.56, 0.62, 0.09, 0.04, chairMat, 0, 0.9, -0.26));
  chairG.add(cyl(0.045, 0.045, 0.46, dark, 0, 0.25, 0, 10));
  chairG.add(cyl(0.26, 0.3, 0.05, dark, 0, 0.03, 0, 16));
  g.add(chairG);
  g.traverse((n) => { n.userData = g.userData; });
  scene.add(g);
  return g;
}

/* Sala de Descanso — igual à do Space, no canto nordeste junto à parede
   do fundo: tapete marrom, sofá verde-água com almofadas, dois puffs,
   mesinha de café com xícaras e letreiro na parede. */
function criarSalaDescanso() {
  const rest = new THREE.Group();
  scene.add(rest);
  const rugEdge = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6.1), std(0x5f3c20, 1));
  rugEdge.rotation.x = -Math.PI / 2; rugEdge.position.set(7.55, 0.012, -4.55); rugEdge.receiveShadow = true;
  rest.add(rugEdge);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(8.1, 5.7), std(0x8a5a36, 1));
  rug.rotation.x = -Math.PI / 2; rug.position.set(7.55, 0.025, -4.55); rug.receiveShadow = true;
  rest.add(rug);

  const restSign = plate(['Sala de Descanso'], 4.6, 1.0, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  restSign.position.set(6.45, 2.75, -7.48);
  rest.add(restSign);

  // Sofá verde-água
  const sofa = new THREE.Group();
  sofa.position.set(6.45, 0, -6.35);
  const sofaMat = std(0x4a7a8c, 0.95), sofaMat2 = std(0x5b8ea3, 0.95);
  sofa.add(rbox(3.3, 0.55, 1.15, 0.09, sofaMat, 0, 0.42, 0));
  sofa.add(rbox(3.3, 0.95, 0.3, 0.09, sofaMat2, 0, 0.95, -0.48));
  sofa.add(rbox(0.34, 0.42, 1.15, 0.08, sofaMat, -1.62, 0.78, 0));
  sofa.add(rbox(0.34, 0.42, 1.15, 0.08, sofaMat, 1.62, 0.78, 0));
  sofa.add(rbox(1.45, 0.18, 0.95, 0.06, sofaMat2, -0.78, 0.74, 0.05));
  sofa.add(rbox(1.45, 0.18, 0.95, 0.06, sofaMat2, 0.78, 0.74, 0.05));
  sofa.add(rbox(0.5, 0.34, 0.14, 0.05, std(0xf0b35e, 0.9), -0.95, 1.05, -0.34));
  sofa.add(rbox(0.5, 0.34, 0.14, 0.05, std(0xe07b39, 0.9), 0.95, 1.05, -0.34));
  rest.add(sofa);

  // Puffs
  function puff(x, z, color) {
    rest.add(cyl(0.46, 0.52, 0.4, std(color, 0.95), x, 0.22, z, 22));
    rest.add(cyl(0.47, 0.47, 0.07, std(color, 0.9), x, 0.44, z, 22));
  }
  puff(9.75, -4.35, 0xe07b39);
  puff(10.3, -2.75, 0x7ba05b);

  // Mesinha com café
  const table = new THREE.Group();
  table.position.set(6.45, 0, -4.55);
  table.add(rbox(1.5, 0.08, 0.8, 0.03, std(0x5f3c20, 0.8), 0, 0.5, 0));
  table.add(box(0.08, 0.5, 0.08, std(0x4a2d16, 0.85), -0.62, 0.25, -0.3));
  table.add(box(0.08, 0.5, 0.08, std(0x4a2d16, 0.85), 0.62, 0.25, -0.3));
  table.add(box(0.08, 0.5, 0.08, std(0x4a2d16, 0.85), -0.62, 0.25, 0.3));
  table.add(box(0.08, 0.5, 0.08, std(0x4a2d16, 0.85), 0.62, 0.25, 0.3));
  function cup(x, z, color) {
    const c = new THREE.Group();
    c.position.set(x, 0.54, z);
    c.add(cyl(0.075, 0.06, 0.11, std(color, 0.5), 0, 0.055, 0, 16));
    c.add(cyl(0.065, 0.065, 0.015, std(0x6b4226, 0.4), 0, 0.11, 0, 16));
    return c;
  }
  table.add(cup(-0.32, 0.05, 0xffffff));
  table.add(cup(0.3, -0.08, 0xffd98a));
  rest.add(table);
  criarPlanta(11.15, -6.8, 1.05);
  criarPlanta(11.35, -1.9, 0.9);
}

/* Bonequinho arredondado (estilo pelúcia) — igual ao do Space: pernas e
   braços em cápsula com pivô (para andar, sentar e digitar), torso com
   barriga clara, cabeça com cabelo, olhos com branco/pupila/brilho (em
   grupos, para piscar), sobrancelhas, três bocas (só uma visível por vez),
   bochechas e acessório de cabeça de cada um (fone, boné, coque, óculos).
   O nome flutua acima da cabeça (y=2.46) e, nas mesas de setor, as novas
   do mês ficam acima do nome (y=2.94). */
function capsuleLimb(r, len, material) {
  const pivot = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), material);
  m.position.y = -(len / 2 + r);
  m.castShadow = true;
  pivot.add(m);
  return pivot;
}

function criarBonequinho(fixa) {
  const cor = fixa.cor;
  const g = new THREE.Group();
  g.userData = { tipo: 'personagem', chave: fixa.chave };
  const LOOKS = {
    ouvidorzinho: { skin: 0xf0c297, hair: 0x4a3428, pants: 0x333a45, style: 'fone' },
    backup: { skin: 0xc98d64, hair: 0x2e2019, pants: 0x3d4a3a, style: 'bone' },
    triagem: { skin: 0x8a5a3b, hair: 0x1f150f, pants: 0x453a55, style: 'coque' },
    coordenacao: { skin: 0xe8b98a, hair: 0x6e5136, pants: 0x2f3e55, style: 'oculos' },
  };
  let LOOK = LOOKS[fixa.chave];
  if (!LOOK) {
    // Subagente de setor: varia pele, cabelo, calça e acessório pelo índice
    const i = fixa.indice || 0;
    const skins = [0xf0c297, 0xc98d64, 0xe8b98a, 0x8a5a3b];
    const hairs = [0x4a3428, 0x2e2019, 0x6e5136, 0x1f150f];
    const pants = [0x333a45, 0x3d4a3a, 0x453a55, 0x2f3e55];
    const styles = ['cabelo', 'fone', 'bone', 'coque', 'oculos'];
    LOOK = { skin: skins[i % 4], hair: hairs[i % 4], pants: pants[i % 4], style: styles[i % 5] };
  }
  const skin = std(LOOK.skin, 0.65);
  const cloth = std(cor, 0.8);
  const pantsM = std(LOOK.pants, 0.9);
  const hairM = std(LOOK.hair, 0.9);
  const phoneM = std(0x2b2f2a, 0.55);

  const pernaE = capsuleLimb(0.105, 0.32, pantsM); pernaE.position.set(-0.13, 0.64, 0); g.add(pernaE);
  const pernaD = capsuleLimb(0.105, 0.32, pantsM); pernaD.position.set(0.13, 0.64, 0); g.add(pernaD);
  [pernaE, pernaD].forEach((leg) => {
    const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 12), std(0x2a2320, 0.6));
    shoe.scale.set(1, 0.62, 1.45);
    shoe.position.set(0, -0.56, 0.05);
    shoe.castShadow = true;
    leg.add(shoe);
  });

  const corpo = new THREE.Group();
  corpo.position.y = 0.64;
  g.add(corpo);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.24, 8, 18), cloth);
  torso.scale.set(1, 1, 0.84);
  torso.position.y = 0.36;
  torso.castShadow = true;
  corpo.add(torso);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 14), std(0xf7ecd9, 0.85));
  belly.scale.set(1, 1.2, 0.55);
  belly.position.set(0, 0.3, 0.155);
  belly.castShadow = true;
  corpo.add(belly);

  const bracoE = capsuleLimb(0.082, 0.26, cloth); bracoE.position.set(-0.31, 0.58, 0); corpo.add(bracoE);
  const bracoD = capsuleLimb(0.082, 0.26, cloth); bracoD.position.set(0.31, 0.58, 0); corpo.add(bracoD);
  [bracoE, bracoD].forEach((arm) => {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.082, 14, 12), skin);
    hand.position.y = -0.44;
    hand.castShadow = true;
    arm.add(hand);
  });

  const cabeca = new THREE.Group();
  cabeca.position.y = 0.72;
  corpo.add(cabeca);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.3, 26, 20), std(LOOK.skin, 0.65));
  skull.scale.set(1, 0.96, 0.94);
  skull.position.y = 0.22;
  skull.castShadow = true;
  cabeca.add(skull);
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.313, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), hairM);
  hair.scale.set(1, 0.96, 0.94);
  hair.position.set(0, 0.245, -0.012);
  hair.castShadow = true;
  cabeca.add(hair);
  // Olhos com branco, pupila e brilho — em grupos, para piscar e expressar
  function makeEye(side) {
    const eg = new THREE.Group();
    eg.position.set(0.105 * side, 0.24, 0.25);
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.047, 14, 12), std(0xffffff, 0.35));
    white.scale.set(1, 1.15, 0.55);
    eg.add(white);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), std(0x2a2320, 0.3));
    pupil.position.set(0, 0.004, 0.026);
    eg.add(pupil);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    shine.position.set(0.01, 0.016, 0.042);
    eg.add(shine);
    cabeca.add(eg);
    return eg;
  }
  const olhoE = makeEye(-1);
  const olhoD = makeEye(1);
  // Sobrancelhas
  const browM = std(LOOK.hair, 0.8);
  function makeBrow(side) {
    const b = box(0.115, 0.024, 0.02, browM, 0.105 * side, 0.35, 0.262);
    b.castShadow = false;
    cabeca.add(b);
    return b;
  }
  makeBrow(-1); makeBrow(1);
  // Boca com três expressões (só uma visível por vez)
  const sorriso = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.015, 8, 18, Math.PI), std(0xa05a30, 0.6));
  sorriso.position.set(0, 0.145, 0.268);
  sorriso.rotation.z = Math.PI;
  cabeca.add(sorriso);
  const bocaAberta = new THREE.Mesh(new THREE.CircleGeometry(0.042, 16), std(0x7a3b26, 0.6));
  bocaAberta.position.set(0, 0.125, 0.272);
  bocaAberta.visible = false;
  cabeca.add(bocaAberta);
  const bocaLinha = box(0.085, 0.016, 0.012, std(0xa05a30, 0.6), 0, 0.135, 0.27);
  bocaLinha.castShadow = false;
  bocaLinha.visible = false;
  cabeca.add(bocaLinha);
  const cheekM = std(0xeda07e, 0.7);
  [-0.175, 0.175].forEach((cx) => {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 10), cheekM);
    cheek.scale.set(1, 0.8, 0.4);
    cheek.position.set(cx, 0.15, 0.232);
    cabeca.add(cheek);
  });
  // Acessório de cabeça de cada um
  if (LOOK.style === 'fone') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.325, 0.042, 10, 22, Math.PI), phoneM);
    band.position.y = 0.24;
    band.castShadow = true;
    cabeca.add(band);
    [-0.298, 0.298].forEach((cx) => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.09, 18), phoneM);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(cx, 0.22, 0);
      cup.castShadow = true;
      cabeca.add(cup);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), cloth);
      dot.position.set(cx + (cx > 0 ? 0.052 : -0.052), 0.22, 0);
      cabeca.add(dot);
    });
  } else if (LOOK.style === 'bone') {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.315, 26, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), cloth);
    cap.scale.set(1, 0.9, 0.95);
    cap.position.y = 0.25;
    cap.castShadow = true;
    cabeca.add(cap);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18), cloth);
    brim.scale.set(1, 1, 1.4);
    brim.position.set(0, 0.27, 0.3);
    cabeca.add(brim);
  } else if (LOOK.style === 'coque') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), hairM);
    bun.position.set(0, 0.52, -0.14);
    bun.castShadow = true;
    cabeca.add(bun);
  } else if (LOOK.style === 'oculos') {
    const glassM = std(0x2b2f2a, 0.4);
    [-0.105, 0.105].forEach((cx) => {
      const lens = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.011, 8, 20), glassM);
      lens.position.set(cx, 0.24, 0.272);
      cabeca.add(lens);
    });
    const bridge = box(0.07, 0.014, 0.012, glassM, 0, 0.255, 0.272);
    bridge.castShadow = false;
    cabeca.add(bridge);
  }

  // Nome flutuante grande e legível acima da cabeça (mesas principais e
  // limpeza). Nas mesas de setor o nome vai no balão com as quantidades
  // (definirBalaoSetor), maior e legível mesmo com a câmera afastada.
  // Pedestres da praça não têm nome nem barra de energia.
  if (!fixa.setor && !fixa.pedestre) {
    const sprite = nameSprite(fixa.nome, 0.62);
    sprite.position.set(0, 2.46, 0);
    g.add(sprite);
  }
  // Barrinha de energia (fadiga visual, como a sujeira) — só nas 4 mesas principais
  let energyFill = null;
  if (!fixa.setor && !fixa.pedestre && fixa.chave !== 'limpeza' && !fixa.usuario) {
    const energyBg = box(0.74, 0.1, 0.02, std(0x241811, 0.6), 0, 2.06, 0);
    energyBg.castShadow = false;
    g.add(energyBg);
    energyFill = box(0.68, 0.06, 0.03, std(0x7ba05b, 0.5), 0, 2.06, 0.004);
    energyFill.castShadow = false;
    g.add(energyFill);
  }
  g.traverse((n) => { n.userData = g.userData; });
  scene.add(g);
  // Valores iniciais determinísticos (semente da chave): todas as sessões
  // começam o bonequinho no mesmo ponto do ciclo (sem Math.random).
  const sem = sementeDe(fixa.chave);
  return {
    grupo: g, corpo, bracoE, bracoD, pernaE, pernaD, cabeca, olhoE, olhoD, sorriso,
    bocas: { smile: sorriso, open: bocaAberta, line: bocaLinha },
    balaoSetor: null, balaoChave: '', fixa,
    estado: 'trabalhar', timer: 12 + sem * 18, alvo: null, reagindo: null, baseY: 0,
    energia: 70 + sem * 30, energyFill, yawnT: 8 + sem * 10,
    blinkT: 1 + sem * 3, blink: 0, semente: sem,
  };
}

/* Balão da mesa de setor: nome + quantidades (novas no mês, abertas,
   atrasadas), legível mesmo com a câmera afastada. O nome é menor que
   antes (não dominava a mesa) e o balão traz só nome + números — o alerta
   fica acima, separado, ligado por uma linha vermelha. O balão é
   reconstruído quando os números mudam (atualização diária). */
function definirBalaoSetor(b, m) {
  if (!b || !m) return;
  const nome = nomeMesa(m, 'Setor');
  const chave = nome + '|' + (m.novas_mes ?? 0) + '|' + (m.abertas || 0) + '|' + (m.atrasadas || 0);
  if (b.balaoChave === chave) return;
  b.balaoChave = chave;
  if (b.balaoSetor) {
    b.grupo.remove(b.balaoSetor);
    b.balaoSetor.material.map.dispose();
    b.balaoSetor.material.dispose();
    b.balaoSetor = null;
  }
  b.balaoSetor = balloonSprite([
    { text: nome, fontSize: 92, fg: '#ffe9bd' },
    { text: (m.novas_mes ?? 0) + ' novas em nov', fontSize: 80, fg: '#cfe6ae' },
    { text: (m.abertas || 0) + ' abertas • ' + (m.atrasadas || 0) + ' atrasadas', fontSize: 80, fg: '#ffe9bd' },
  ], { worldW: 3.6 });
  b.balaoSetor.position.set(0, 2.95, 0);
  b.grupo.add(b.balaoSetor);
}

/* Troca a boca visível do bonequinho (sorriso, aberta ou linha). */
function definirBoca(b, nome) {
  if (!b || !b.bocas) return;
  b.bocas.smile.visible = nome === 'smile';
  b.bocas.open.visible = nome === 'open';
  b.bocas.line.visible = nome === 'line';
}

/* ================= Sala dos Setores (3D) ================= */
function criarPilhaFolhas(b, m, grupoMesa) {
  // Pilha de folhas no chão, ao lado direito da mesa: cresce com as abertas
  // (~1 folha a cada 10 abertas, teto visual de 15 folhas). Em alerta a
  // pilha tomba: selo vermelho + folhas caídas no chão.
  b.grupoMesa = grupoMesa;
  b.pilhaGroup = new THREE.Group();
  b.pilhaGroup.position.set(1.28, 0, 0.18);
  grupoMesa.add(b.pilhaGroup);
  b.fallenPapers = [];
  b.seloAlerta = null;
  b.alertaSetor = false;
  reconstruirPilha(b, m);
}

function reconstruirPilha(b, m) {
  if (!b.pilhaGroup || !b.grupoMesa) return;
  // Remove as folhas caídas antigas deste boneco da animação global
  if (b.fallenPapers.length) {
    fallenPapers = fallenPapers.filter((fp) => fp.boneco !== b);
    b.fallenPapers = [];
  }
  if (b.seloAlerta) {
    b.grupoMesa.remove(b.seloAlerta);
    b.seloAlerta.material.map.dispose();
    b.seloAlerta.material.dispose();
    b.seloAlerta = null;
  }
  if (b.linhaAlerta) {
    b.grupoMesa.remove(b.linhaAlerta);
    b.linhaAlerta = null;
  }
  while (b.pilhaGroup.children.length) b.pilhaGroup.remove(b.pilhaGroup.children[0]);
  const alerta = precisaAjudaSetor(m);
  b.pilhaGroup.add(box(0.5, 0.03, 0.62, std(0x8a5a36, 0.9), 0, 0.015, 0));
  const nSheets = Math.min(15, Math.ceil((m.abertas || 0) / 10));
  for (let pi = 0; pi < nSheets; pi++) {
    const sh = box(0.44, 0.03, 0.56, std(pi % 2 ? 0xf7ecd9 : 0xffffff, 0.95), (pi % 3 - 1) * 0.012, 0.045 + pi * 0.032, pi % 2 ? 0.008 : -0.008);
    sh.rotation.y = (pi % 5 - 2) * 0.05;
    b.pilhaGroup.add(sh);
  }
  if (alerta) {
    // Alerta separado do balão: fica bem acima (a mesa não fica amontoada
    // de informação — no balão só nome + números) e é ligado ao bonequinho
    // por uma linha vermelha fina e vertical. O selo pulsa suavemente
    // (fase do relógio do servidor: igual em todas as telas).
    const badge = labelSprite(ALERTA_TEXTO, {
      fontSize: 144, worldH: 1.2,
      bg: '#b91c1c', fg: '#ffe9bd', border: '#ff9d85'
    });
    badge.position.set(0, 5.3, 0);
    b.grupoMesa.add(badge);
    b.seloAlerta = badge;
    // Linha vermelha do selo até o topo do balão (balão em y 2.95, topo ~3.6)
    const linha = box(0.035, 1.1, 0.035, std(0xdc2626, 0.6), 0, 4.15, 0);
    linha.castShadow = false;
    b.grupoMesa.add(linha);
    b.linhaAlerta = linha;
    // Folhas caídas da pilha, espalhadas no chão ao redor da mesa
    const seed = (b.fixa.indice || 0) * 131 + 5000;
    for (let fi = 0; fi < 6; fi++) {
      const fs = new THREE.Mesh(
        new THREE.PlaneGeometry(0.3, 0.42),
        new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.95, side: THREE.DoubleSide })
      );
      fs.castShadow = true;
      const ang = fi * 1.13 + (seed % 7) * 0.3;
      const rad = 0.95 + (fi % 3) * 0.35;
      const endPos = { x: Math.cos(ang) * rad, y: 0.03 + fi * 0.004, z: Math.sin(ang) * rad * 0.7 + 0.35 };
      const startPos = { x: 1.28, y: 0.55 + fi * 0.06, z: 0.18 };
      if (REDUCED_MOTION) {
        fs.position.set(endPos.x, endPos.y, endPos.z);
        fs.rotation.set(-Math.PI / 2, 0, ang);
      } else {
        fs.position.set(startPos.x, startPos.y, startPos.z);
        fs.rotation.set(-0.6, 0, ang);
        const fp = { mesh: fs, from: startPos, to: endPos, t: -fi * 0.22, ang, boneco: b };
        fallenPapers.push(fp);
        b.fallenPapers.push(fp);
      }
      b.grupoMesa.add(fs);
    }
  }
}

function atualizarSetor(b, m) {
  if (!b || !m) return;
  const alertaAgora = precisaAjudaSetor(m);
  if (!b.dadosSetor || b.dadosSetor.abertas !== m.abertas || b.alertaSetor !== alertaAgora) {
    reconstruirPilha(b, m);
  }
  b.alertaSetor = alertaAgora;
  definirBalaoSetor(b, m);
  b.dadosSetor = m;
}

function construirSetores() {
  if (state.setoresConstruidos || !state.cenaPronta) return;
  const setores = (state.mesasSetor || []).filter((m) => idMesa(m))
    .sort((a, b) => ((b.abertas || 0) - (a.abertas || 0)) || String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
  if (!setores.length) return;
  setores.forEach((m, idx) => {
    const id = String(idMesa(m));
    const pos = [SETOR_COLS[idx % 6], 0, SETOR_ROWS[Math.floor(idx / 6)]];
    const css = m.cor || '#64748b';
    const fixa = { chave: id, nome: nomeMesa(m, 'Setor'), cor: corNumero(css), css, pos, setor: true, indice: idx };
    const grupoMesa = criarMesaSetor(fixa, 5000 + idx * 131);
    const b = criarBonequinho(fixa);
    bonecos[id] = b; // sem isso o subagente não animava nem reagia ao clique
    posicionarSentado(b);
    b.setor = true;
    b.statusAtual = statusMesa(m) || 'acompanhando';
    b.statusDesde = m.status_desde || null;
    criarPilhaFolhas(b, m, grupoMesa);
    atualizarSetor(b, m);
  });
  state.setoresConstruidos = true;
}

/* Troca de visão (câmera): sala principal <-> Sala dos Setores <-> visão geral.
   Trocar de visão desativa a câmera livre (zoom/passeio) da Sala dos Setores. */
function irParaSala(sala) {
  state.salaAtual = sala;
  freeCam.active = false;
  freeCam.dir = null;
  const v = VIEWS[sala] || VIEWS.principal;
  if (camera) {
    camera.position.set(v.pos[0], v.pos[1], v.pos[2]);
    if (!curTgt) curTgt = new THREE.Vector3(v.tgt[0], v.tgt[1], v.tgt[2]);
    curTgt.set(v.tgt[0], v.tgt[1], v.tgt[2]);
    camera.lookAt(curTgt);
  }
  atualizarInterfaceSala(sala);
}

/* Só a interface da sala (botões, dica, aria-label), sem tocar na câmera.
   Usada pela troca automática ao passear com a câmera livre. */
function atualizarInterfaceSala(sala) {
  $('btn-sala-principal').setAttribute('aria-pressed', String(sala === 'principal'));
  $('btn-sala-setores').setAttribute('aria-pressed', String(sala === 'setores'));
  $('btn-sala-reuniao').setAttribute('aria-pressed', String(sala === 'reuniao'));
  $('btn-sala-praca').setAttribute('aria-pressed', String(sala === 'praca'));
  $('btn-sala-geral').setAttribute('aria-pressed', String(sala === 'geral'));
  $('cena').setAttribute('aria-label', sala === 'setores'
    ? 'Sala dos Setores: 34 mesas, uma por secretaria da prefeitura'
    : sala === 'reuniao'
    ? 'Sala de Reunião: 3 mesas para conversar com os agentes de setor'
    : sala === 'praca'
    ? 'Praça do lado de fora do escritório, com fonte, bancos e pedestres'
    : sala === 'geral'
    ? 'Visão geral do escritório'
    : 'Escritório 3D com as quatro mesas de trabalho');
  $('cena-dica').textContent = sala === 'setores'
    ? 'Sala dos Setores — arraste para passear, rodinha ou pinça para zoom; toque em um bonequinho para ver o relatório do setor'
    : sala === 'reuniao'
    ? 'Sala de Reunião — arraste para passear, rodinha ou pinça para zoom; toque numa mesa de reunião para abrir a conversa'
    : sala === 'praca'
    ? 'Praça — arraste para passear, rodinha ou pinça para zoom; a porta da sala principal leva de volta ao escritório'
    : sala === 'geral'
    ? 'Visão geral do escritório — arraste para passear, rodinha ou pinça para zoom; use os botões para visitar cada sala'
    : 'Arraste para passear, rodinha ou pinça para zoom; toque em um bonequinho ou em uma mesa para falar com ela';
}

/* Salas ligadas: o escritório é um espaço só. Ao passear com a câmera livre
   de uma sala para a outra (pelas portas), a sala acompanha automaticamente
   — sem travar a câmera e sem precisar do botão. A câmera voa por cima das
   paredes (ela é mais alta que elas), então as portas são referência visual,
   não barreira. Histerese em torno das paredes para a sala não piscar quando
   o alvo para em cima delas. Na visão geral (distância >= 40) a sala não
   troca: a câmera vê o prédio todo. */
function atualizarSalaPeloAlvo() {
  if (!freeCam.active || freeCam.dist >= 40) return;
  const x = freeCam.tgt.x, z = freeCam.tgt.z;
  // Sala de Reunião: ao norte da Sala dos Setores (z < -11.5, x > 12.4).
  if (z < -11.5 && x > 12.4 && state.salaAtual !== 'reuniao') {
    state.salaAtual = 'reuniao';
    atualizarInterfaceSala('reuniao');
  } else if (z > 9.5 && x < 14.5 && state.salaAtual !== 'praca') {
    // Praça: ao sul da sala principal (além da parede sul, z 7.5).
    state.salaAtual = 'praca';
    atualizarInterfaceSala('praca');
  } else if (z < 8 && state.salaAtual === 'praca') {
    // Voltou para dentro do escritório pela porta.
    state.salaAtual = x > 14.5 ? 'setores' : 'principal';
    atualizarInterfaceSala(state.salaAtual);
  } else if (z >= -11.5 && x > 14.5 && state.salaAtual !== 'setores' && state.salaAtual !== 'praca') {
    state.salaAtual = 'setores';
    atualizarInterfaceSala('setores');
  } else if (x < 11.5 && z < 9.5 && state.salaAtual !== 'principal' && state.salaAtual !== 'praca') {
    state.salaAtual = 'principal';
    atualizarInterfaceSala('principal');
  }
}

/* ---------- Detalhes do ambiente (iguais aos do Space) ---------- */
function criarQuadroBranco() {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 340;
  const c = cv.getContext('2d');
  c.fillStyle = '#f4f7f5'; c.fillRect(0, 0, 512, 340);
  c.fillStyle = '#2f6db3';
  c.font = '700 30px "Trebuchet MS", "Segoe UI", sans-serif';
  c.fillText('Metas da semana', 26, 46);
  c.strokeStyle = '#2f6db3'; c.lineWidth = 4;
  c.beginPath(); c.moveTo(26, 60); c.lineTo(252, 60); c.stroke();
  const bars = [52, 84, 66, 108, 92];
  c.fillStyle = '#e07b39';
  bars.forEach((h, i) => { c.fillRect(34 + i * 42, 250 - h, 28, h); });
  c.strokeStyle = '#8a94a0'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(26, 250); c.lineTo(242, 250); c.stroke();
  c.strokeStyle = '#3f7fbf'; c.lineWidth = 3.5;
  for (let i = 0; i < 4; i++) {
    const y = 98 + i * 44;
    c.strokeRect(292, y - 16, 20, 20);
    if (i < 3) {
      c.beginPath(); c.moveTo(296, y - 6); c.lineTo(301, y + 1); c.lineTo(310, y - 14); c.stroke();
    }
    c.fillStyle = '#5a6a7a';
    c.fillRect(326, y - 12, 132 - (i % 2) * 36, 9);
  }
  c.strokeStyle = '#c94f30'; c.lineWidth = 4;
  c.beginPath(); c.moveTo(120, 292); c.quadraticCurveTo(225, 324, 332, 292); c.stroke();
  c.beginPath(); c.moveTo(332, 292); c.lineTo(317, 283); c.moveTo(332, 292); c.lineTo(319, 303); c.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const wb = new THREE.Group();
  wb.position.set(-10.5, 2.0, -7.44);
  wb.add(box(2.95, 2.0, 0.06, std(0x8a94a0, 0.5), 0, 0, -0.02));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.75, 1.83), new THREE.MeshBasicMaterial({ map: tex }));
  face.position.z = 0.02;
  wb.add(face);
  scene.add(wb);
}

function criarEstante() {
  const g = new THREE.Group();
  g.position.set(-11.88, 0, 0.6);
  g.rotation.y = Math.PI / 2;
  const frame = std(0x5f3c20, 0.85);
  g.add(box(0.08, 2.4, 0.34, frame, -1.1, 1.2, 0));
  g.add(box(0.08, 2.4, 0.34, frame, 1.1, 1.2, 0));
  g.add(box(2.28, 0.08, 0.34, frame, 0, 2.42, 0));
  g.add(box(2.28, 0.08, 0.34, frame, 0, 0.04, 0));
  const bookCols = [0xc94f30, 0x2f6db3, 0x7ba05b, 0xe0a33e, 0x9a7fd1, 0x4a7a8c, 0xdd9250, 0x8a5a36];
  let seed = 4242;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  [0.55, 1.32, 2.09].forEach((sy) => {
    g.add(box(2.2, 0.07, 0.32, frame, 0, sy - 0.35, 0));
    let x = -1.02;
    while (x < 0.95) {
      const bw = 0.09 + rnd() * 0.07, bh = 0.4 + rnd() * 0.24;
      if (rnd() > 0.12) {
        g.add(box(bw, bh, 0.22, std(bookCols[Math.floor(rnd() * bookCols.length)], 0.85), x + bw / 2, sy - 0.315 + bh / 2, 0));
      }
      x += bw + 0.014;
    }
  });
  scene.add(g);
}

function criarRelogio() {
  const g = new THREE.Group();
  g.position.set(-0.7, 2.62, -7.44);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.07, 28), std(0x2e1d13, 0.7));
  rim.rotation.x = Math.PI / 2;
  rim.castShadow = true;
  g.add(rim);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.46, 28), new THREE.MeshBasicMaterial({ color: 0xf7ecd9 }));
  face.position.z = 0.04;
  g.add(face);
  for (let i = 0; i < 12; i++) {
    const tick = box(0.03, 0.09, 0.01, std(0x2e1d13, 0.7), Math.sin(i * Math.PI / 6) * 0.38, Math.cos(i * Math.PI / 6) * 0.38, 0.045);
    tick.rotation.z = -i * Math.PI / 6;
    tick.castShadow = false;
    g.add(tick);
  }
  function hand(w, len, color, z) {
    const hg = new THREE.Group();
    const hm = box(w, len, 0.012, std(color, 0.6), 0, len / 2 - 0.05, 0);
    hm.castShadow = false;
    hg.add(hm);
    hg.position.z = z;
    g.add(hg);
    return hg;
  }
  const hourH = hand(0.05, 0.26, 0x2e1d13, 0.05);
  clockHour = hourH;
  const minH = hand(0.035, 0.4, 0x2e1d13, 0.06);
  clockMin = minH;
  clockSec = hand(0.016, 0.42, 0xc94f30, 0.07);
  scene.add(g);
}

function criarPosteres() {
  const poster1 = plate(['Foco no', 'prazo!'], 1.7, 1.15, {
    bg: '#274b73', border: '#f0b35e', fg: '#ffe9bd', fontSize: 118
  });
  poster1.position.set(-11.96, 2.15, -3.6);
  poster1.rotation.y = Math.PI / 2;
  scene.add(poster1);
  const poster2 = plate(['Pausa', 'pro café'], 1.7, 1.15, {
    bg: '#6b4226', border: '#ffd98a', fg: '#ffe9bd', fontSize: 118
  });
  poster2.position.set(10.7, 2.35, -7.47);
  scene.add(poster2);
}

function criarCantinhoCafe() {
  const g = new THREE.Group();
  g.position.set(11.15, 0, 1.4);
  g.rotation.y = -Math.PI / 2;
  g.add(rbox(2.3, 0.92, 0.8, 0.04, std(0x5f3c20, 0.85), 0, 0.46, 0));
  g.add(box(2.4, 0.06, 0.9, std(0x2e1d13, 0.7), 0, 0.95, 0));
  g.add(rbox(0.55, 0.62, 0.5, 0.05, std(0x37424e, 0.45), -0.55, 1.29, 0));
  g.add(box(0.4, 0.1, 0.36, std(0x22262c, 0.4), -0.55, 1.65, 0));
  g.add(cyl(0.11, 0.13, 0.2, std(0x6b4226, 0.3), -0.55, 1.08, 0.05, 14));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), std(0xe07b39, 0.5));
  knob.position.set(-0.36, 1.45, 0.26);
  knob.castShadow = true;
  g.add(knob);
  g.add(cyl(0.07, 0.055, 0.09, std(0xffffff, 0.5), 0.25, 1.03, 0.1, 14));
  g.add(cyl(0.07, 0.055, 0.09, std(0xffd98a, 0.5), 0.25, 1.12, 0.1, 14));
  g.add(cyl(0.07, 0.055, 0.09, std(0xc94f30, 0.5), 0.55, 1.03, -0.08, 14));
  g.add(cyl(0.09, 0.09, 0.22, std(0xd9c9a8, 0.4), 0.85, 1.09, 0.12, 14));
  scene.add(g);
}

/* Bebedouro ao lado do cantinho do café (parede leste, z 3.6): base com
   garrafão, torneiras fria (azul) e quente (vermelha) na face oeste e
   copos empilhados. O ponto de serviço fica em frente (10.9, 3.6). */
function criarBebedouro() {
  const g = new THREE.Group();
  g.position.set(11.55, 0, 3.6);
  g.add(rbox(0.55, 1.05, 0.55, 0.04, std(0x37424e, 0.45), 0, 0.52, 0));
  g.add(rbox(0.6, 0.06, 0.6, 0.03, std(0x22262c, 0.5), 0, 1.08, 0));
  const garrafao = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.19, 0.42, 18),
    new THREE.MeshStandardMaterial({ color: 0x9fc8e8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.75 })
  );
  garrafao.position.set(0, 1.32, 0);
  garrafao.castShadow = true;
  g.add(garrafao);
  g.add(cyl(0.07, 0.09, 0.08, std(0x2b6cb0, 0.5), 0, 1.56, 0, 12));
  [-0.12, 0.12].forEach((dz, i) => {
    const torneira = cyl(0.03, 0.03, 0.1, std(0xd9d9d9, 0.3, { metalness: 0.7 }), -0.3, 0.88, dz, 8);
    torneira.rotation.z = Math.PI / 2;
    g.add(torneira);
    const botao = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), std(i === 0 ? 0x2f6db3 : 0xc94f30, 0.5));
    botao.position.set(-0.32, 0.98, dz);
    g.add(botao);
  });
  g.add(cyl(0.06, 0.05, 0.16, std(0xffffff, 0.4), 0, 1.18, 0.2, 12));
  const placa = plate(['Água'], 0.5, 0.3, { bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 110 });
  placa.position.set(-0.29, 0.6, 0);
  placa.rotation.y = -Math.PI / 2;
  g.add(placa);
  scene.add(g);
}

function criarLuminaria(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const cord = cyl(0.016, 0.016, 1.7, std(0x2e1d13, 0.7), 0, 4.65, 0, 6);
  cord.castShadow = false;
  g.add(cord);
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.34, 0.3, 20, 1, true),
    std(0x37424e, 0.5, { side: THREE.DoubleSide })
  );
  shade.position.y = 3.72;
  shade.castShadow = true;
  g.add(shade);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd98a }));
  bulb.position.y = 3.6;
  g.add(bulb);
  scene.add(g);
}

/* Rack de T.I. na parede lateral esquerda, no canto dos fundos — longe do
   letreiro "Escritório do Ouvidorzinho" da parede principal. */
function criarRackTI() {
  const g = new THREE.Group();
  g.position.set(-11.35, 0, -5.9);
  g.rotation.y = Math.PI / 2;
  g.add(box(1.7, 2.7, 0.8, std(0x232830, 0.5), 0, 1.35, 0));
  g.add(box(1.5, 2.5, 0.04, std(0x171b20, 0.6), 0, 1.32, 0.41));
  const rackSign = plate(['Servidores'], 1.2, 0.3, {
    bg: '#10141a', border: '#5b8ea3', fg: '#bfe3f7', fontSize: 110
  });
  rackSign.position.set(0, 2.34, 0.44);
  g.add(rackSign);
  const unitCols = [0x2c333c, 0x272d35, 0x313842];
  for (let u = 0; u < 6; u++) {
    const uy = 0.38 + u * 0.29;
    g.add(box(1.42, 0.22, 0.05, std(unitCols[u % 3], 0.45), 0, uy, 0.42));
    for (let s = 0; s < 6; s++) {
      const slat = box(0.05, 0.14, 0.02, std(0x12161b, 0.7), -0.58 + s * 0.09, uy, 0.45);
      slat.castShadow = false;
      g.add(slat);
    }
    const nLed = 2 + (u % 2);
    for (let L = 0; L < nLed; L++) {
      const amber = (u + L) % 3 === 2;
      const led = new THREE.Mesh(
        new THREE.PlaneGeometry(0.05, 0.028),
        new THREE.MeshBasicMaterial({ color: amber ? 0xffb02e : 0x39ff6a })
      );
      led.position.set(0.28 + L * 0.14, uy + 0.04, 0.452);
      g.add(led);
      const mode = (u * 2 + L) % 4;
      if (mode === 1 || mode === 3) {
        rackBlinkers.push({ mesh: led, speed: 1.6 + ((u + L) % 3) * 1.1, phase: u * 1.7 + L * 2.3, cut: mode === 1 ? 0 : -0.4 });
      }
    }
  }
  // Cabos coloridos saindo pela lateral
  const cableCols = [0xc94f30, 0x2f6db3, 0xd9b84a];
  for (let cb = 0; cb < 3; cb++) {
    const loop = new THREE.Mesh(
      new THREE.TorusGeometry(0.3 - cb * 0.05, 0.02, 8, 18, Math.PI),
      std(cableCols[cb], 0.6)
    );
    loop.position.set(0.87, 1.95 - cb * 0.32, 0);
    loop.rotation.z = -Math.PI / 2;
    loop.castShadow = true;
    g.add(loop);
  }
  scene.add(g);
}

/* Sala de Reunião — terceira sala, ao norte da Sala dos Setores (x 14..32,
   z -19.5..-10.45), ligada pela porta na parede dos fundos dos setores.
   Mesmo padrão visual: paredes marrons escuras, piso de tábuas, letreiro,
   3 mesas de reunião (mesa + 2 cadeiras frente a frente) com plaquinha
   "Mesa 1/2/3", luminárias, plantas e um quadro branco na parede oeste. */
function construirSalaReuniao() {
  if (state.reuniaoConstruida) return;
  const wood = std(0xd9a066, 0.7), woodDark = std(0xa9743f, 0.8), dark = std(0x26303a, 0.55);
  const wallMat = std(0x54382a, 0.95);
  const rFloor = new THREE.Mesh(
    new THREE.BoxGeometry(18, 0.18, 9.05),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.48, metalness: 0.05 })
  );
  rFloor.position.set(23, -0.09, -14.975);
  rFloor.receiveShadow = true;
  scene.add(rFloor);
  const rTrim = box(18.5, 0.14, 9.55, std(0x5f3c20, 0.9), 23, -0.13, -14.975);
  rTrim.castShadow = false;
  scene.add(rTrim);
  const nWall = box(18.3, 3.6, 0.3, wallMat, 23, 1.8, -19.5);
  nWall.castShadow = false;
  scene.add(nWall);
  const wWall = box(0.3, 3.6, 9.05, wallMat, 14, 1.8, -14.975);
  wWall.castShadow = false;
  scene.add(wWall);
  const eWall = box(0.3, 3.6, 9.05, wallMat, 32, 1.8, -14.975);
  eWall.castShadow = false;
  scene.add(eWall);
  scene.add(box(18.3, 0.22, 0.36, std(0x2e1d13, 0.9), 23, 0.11, -19.5));
  const rSign = plate(['Sala de Reunião'], 6.4, 1.05, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118, glow: true
  });
  rSign.position.set(23, 2.4, -19.32);
  scene.add(rSign);
  // Quadro branco na parede oeste
  const qb = new THREE.Group();
  qb.position.set(14.18, 1.9, -15);
  qb.rotation.y = Math.PI / 2;
  qb.add(box(2.2, 1.5, 0.05, std(0x8a94a0, 0.5), 0, 0, -0.02));
  const qbFace = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.34), new THREE.MeshBasicMaterial({ color: 0xf4f7f5 }));
  qbFace.position.z = 0.01;
  qb.add(qbFace);
  scene.add(qb);
  // 3 mesas de reunião
  MESAS_REUNIAO_POS.forEach((mesa) => {
    const g = new THREE.Group();
    g.position.set(mesa.pos[0], 0, mesa.pos[2]);
    g.userData = { tipo: 'reuniao', mesa: mesa.n };
    g.add(rbox(1.9, 0.09, 1.1, 0.03, wood, 0, 0.78, 0));
    [[-0.85, -0.45], [0.85, -0.45], [-0.85, 0.45], [0.85, 0.45]].forEach((p) => {
      g.add(box(0.09, 0.74, 0.09, woodDark, p[0], 0.38, p[1]));
    });
    // Cadeiras: agente ao norte (de frente para +z), usuário ao sul (de frente para -z)
    function cadeiraReuniao(z, rotY) {
      const c = new THREE.Group();
      c.position.set(0, 0, z);
      c.rotation.y = rotY;
      c.add(rbox(0.56, 0.09, 0.52, 0.04, std(0x4a7a8c, 0.85), 0, 0.5, 0));
      c.add(rbox(0.56, 0.62, 0.09, 0.04, std(0x4a7a8c, 0.85), 0, 0.9, -0.26));
      c.add(cyl(0.045, 0.045, 0.46, dark, 0, 0.25, 0, 10));
      c.add(cyl(0.26, 0.3, 0.05, dark, 0, 0.03, 0, 16));
      g.add(c);
    }
    cadeiraReuniao(-0.92, 0);
    cadeiraReuniao(0.92, Math.PI);
    // Vasinho no centro + papéis
    g.add(cyl(0.05, 0.04, 0.09, std(0xa34d2d, 0.9), 0, 0.87, 0, 12));
    const fl = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 0), std(0x6f9c55, 0.95));
    fl.position.set(0, 0.98, 0);
    fl.castShadow = true;
    g.add(fl);
    const pap = box(0.34, 0.02, 0.44, std(0xffffff, 0.95), 0.55, 0.835, 0.15);
    pap.rotation.y = 0.2;
    g.add(pap);
    const rotulo = labelSprite('Mesa ' + mesa.n, { fontSize: 100, worldH: 0.5 });
    rotulo.position.set(0, 2.2, 0);
    g.add(rotulo);
    g.traverse((n) => { n.userData = g.userData; });
    scene.add(g);
  });
  criarLuminaria(19, -15);
  criarLuminaria(27, -15);
  lightPool(19, -15, 2.5, 0.5);
  lightPool(27, -15, 2.5, 0.5);
  const rLight = new THREE.PointLight(0xffc98a, 10, 14, 1.8);
  rLight.position.set(23, 3.0, -15);
  scene.add(rLight);
  criarPlanta(15, -18.5, 1.1);
  criarPlanta(31, -18.5, 1.1);
  state.reuniaoConstruida = true;
}

/* Sala dos Setores (estrutura): mesmo piso de madeira e iluminação da sala
   principal, parede dos fundos com letreiro grande, parede divisória com a
   porta que liga as duas salas. */
function construirSalaSetores() {
  const sFloor = new THREE.Mesh(
    new THREE.BoxGeometry(30.6, 0.18, 20.6),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.48, metalness: 0.05 })
  );
  sFloor.position.set(27.7, -0.09, 0);
  sFloor.receiveShadow = true;
  scene.add(sFloor);
  const sTrim = box(31.1, 0.14, 21.1, std(0x5f3c20, 0.9), 27.7, -0.13, 0);
  sTrim.castShadow = false;
  scene.add(sTrim);
  const wallMat = std(0x54382a, 0.95);
  // Parede dos fundos dividida: a porta da Sala de Reunião (x 19..21.5,
  // vão de 2.6 m de altura) fica no meio; o letreiro grande (x 23.7..31.7)
  // não é tocado pela porta.
  const sWallA = box(6.75, 3.6, 0.3, wallMat, 15.625, 1.8, -10.45);
  sWallA.castShadow = false;
  scene.add(sWallA);
  const sWallB = box(21.65, 3.6, 0.3, wallMat, 32.325, 1.8, -10.45);
  sWallB.castShadow = false;
  scene.add(sWallB);
  scene.add(box(2.5, 1.0, 0.3, wallMat, 20.25, 3.1, -10.45)); // verga sobre a porta
  scene.add(box(6.75, 0.22, 0.36, std(0x2e1d13, 0.9), 15.625, 0.11, -10.45));
  scene.add(box(21.65, 0.22, 0.36, std(0x2e1d13, 0.9), 32.325, 0.11, -10.45));
  const bigSign = plate(['Sala dos Setores'], 8, 1.2, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118, glow: true
  });
  bigSign.position.set(27.7, 2.3, -10.27);
  scene.add(bigSign);
  // Letreiros da porta da Sala de Reunião, nas duas faces da verga
  const doorSignR1 = plate(['Sala de Reunião'], 2.9, 0.62, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  doorSignR1.position.set(20.25, 3.1, -10.28);
  scene.add(doorSignR1);
  const doorSignR2 = plate(['Sala de Reunião'], 2.9, 0.62, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  doorSignR2.position.set(20.25, 3.1, -10.62);
  doorSignR2.rotation.y = Math.PI;
  scene.add(doorSignR2);
  construirSalaReuniao();
  // Parede divisória com a porta que liga as duas salas (vão de z 0.5 a 3.5)
  const d1 = box(0.3, 3.6, 10.95, wallMat, 12.95, 1.8, -4.97);
  d1.castShadow = false;
  scene.add(d1);
  const d2 = box(0.3, 3.6, 6.95, wallMat, 12.95, 1.8, 6.97);
  d2.castShadow = false;
  scene.add(d2);
  scene.add(box(0.34, 0.5, 3.3, std(0x2e1d13, 0.9), 12.95, 3.35, 2.0));
  const doorSignA = plate(['Sala dos Setores'], 2.9, 0.62, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  doorSignA.position.set(13.13, 2.72, 2.0);
  doorSignA.rotation.y = Math.PI / 2;
  scene.add(doorSignA);
  const doorSignB = plate(['Sala dos Setores'], 2.9, 0.62, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  doorSignB.position.set(12.77, 2.72, 2.0);
  doorSignB.rotation.y = -Math.PI / 2;
  scene.add(doorSignB);
  criarLuminaria(20.5, -5);
  criarLuminaria(34.9, -5);
  criarLuminaria(20.5, 5);
  criarLuminaria(34.9, 5);
  lightPool(20.5, -5, 2.8, 0.5);
  lightPool(34.9, -5, 2.8, 0.5);
  lightPool(20.5, 5, 2.8, 0.5);
  lightPool(34.9, 5, 2.8, 0.5);
  const sLight = new THREE.PointLight(0xffc98a, 10, 17, 1.8);
  sLight.position.set(20.5, 3.1, 0.4);
  scene.add(sLight);
  const sLight2 = new THREE.PointLight(0xffc98a, 10, 17, 1.8);
  sLight2.position.set(34.9, 3.1, 0.4);
  scene.add(sLight2);
  [[42.2, -9.5, 1.2], [42.2, 9.6, 1.15], [13.6, 9.7, 1.0], [13.6, -9.6, 1.05]].forEach((p) => {
    criarPlanta(p[0], p[1], p[2]);
  });
}

function criarSujeira() {
  const grupo = new THREE.Group();
  grupo.name = 'sujeira';
  // Manchas espalhadas pelas duas salas (sala principal + Sala dos Setores).
  // Posições com semente fixa: todas as sessões veem as mesmas manchas.
  let seed = 1234;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 26; i++) {
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(0.25 + rnd() * 0.45, 14),
      new THREE.MeshBasicMaterial({ color: 0x8a6d3b, transparent: true, opacity: 0, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(-11 + rnd() * 53, 0.03 + i * 0.0004, -9 + rnd() * 18);
    grupo.add(m);
    manchas.push({ mesh: m, base: 0.5 });
  }
  for (let i = 0; i < 10; i++) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide }));
    p.rotation.x = -Math.PI / 2;
    p.rotation.z = rnd() * Math.PI;
    p.position.set(-10 + rnd() * 50, 0.04, -8 + rnd() * 16);
    p.visible = false;
    grupo.add(p);
    papeis.push(p);
  }
  scene.add(grupo);
}

/* Parede sul da sala principal — separa o escritório da praça: 4 janelas
   com vidro e uma porta de saída para a praça (folha aberta). Sem ela, o
   escritório e a praça ficariam sem parede e com o chão emendado; aqui
   fica claro onde termina um e começa o outro (madeira dentro, pedra fora). */
function construirParedeSul() {
  const wallMat = std(0x54382a, 0.95);
  const dark = std(0x2e1d13, 0.8);
  const vidro = new THREE.MeshStandardMaterial({
    color: 0xaac4d8, transparent: true, opacity: 0.22, roughness: 0.08,
    metalness: 0.15, side: THREE.DoubleSide,
  });
  function parede(x0, x1, y0, y1) {
    const m = box(x1 - x0, y1 - y0, 0.3, wallMat, (x0 + x1) / 2, (y0 + y1) / 2, 7.5);
    m.castShadow = false;
    scene.add(m);
  }
  // Pilares (altura total) entre as aberturas
  parede(-12.15, -11.0, 0, 3.6);
  parede(-7.0, -5.5, 0, 3.6);
  parede(-1.5, -1.0, 0, 3.6);
  parede(1.0, 1.5, 0, 3.6);
  parede(5.5, 7.0, 0, 3.6);
  parede(11.0, 12.95, 0, 3.6);
  // Janelas: peitoril (0..1.0) + verga (3.0..3.6) + vidro + caixilho
  [-9.0, -3.5, 3.5, 9.0].forEach((cx) => {
    parede(cx - 2.0, cx + 2.0, 0, 1.0);
    parede(cx - 2.0, cx + 2.0, 3.0, 3.6);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 1.9), vidro);
    glass.position.set(cx, 2.0, 7.5);
    scene.add(glass);
    scene.add(box(4.0, 0.09, 0.1, dark, cx, 2.98, 7.5));
    scene.add(box(4.0, 0.09, 0.1, dark, cx, 1.02, 7.5));
    scene.add(box(0.09, 1.95, 0.1, dark, cx - 1.98, 2.0, 7.5));
    scene.add(box(0.09, 1.95, 0.1, dark, cx + 1.98, 2.0, 7.5));
    scene.add(box(0.06, 1.9, 0.08, dark, cx, 2.0, 7.5));
    scene.add(box(3.9, 0.06, 0.08, dark, cx, 2.0, 7.5));
    scene.add(box(4.2, 0.07, 0.42, std(0x2e1d13, 0.9), cx, 0.98, 7.42));
  });
  // Porta de saída: verga (2.4..3.6) + batentes + folha aberta para dentro + soleira
  parede(-1.0, 1.0, 2.4, 3.6);
  scene.add(box(0.12, 2.4, 0.34, dark, -1.02, 1.2, 7.5));
  scene.add(box(0.12, 2.4, 0.34, dark, 1.02, 1.2, 7.5));
  const folha = new THREE.Group();
  folha.position.set(-1.0, 0, 7.5);
  folha.rotation.y = 1.15; // aberta para dentro do escritório
  folha.add(box(1.9, 2.3, 0.07, std(0x6b4226, 0.7), 0.95, 1.15, 0));
  const folhaVidro = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), vidro);
  folhaVidro.position.set(0.95, 1.55, 0.045);
  folha.add(folhaVidro);
  const macaneta = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), std(0xd9b84a, 0.4, { metalness: 0.6 }));
  macaneta.position.set(1.75, 1.05, 0.08);
  folha.add(macaneta);
  scene.add(folha);
  // Soleira de pedra na passagem (marca onde termina a madeira e começa a pedra)
  scene.add(box(2.3, 0.08, 0.9, std(0x8a8378, 0.9), 0, 0.04, 7.65));
  const saidaSign = plate(['Saída para a Praça'], 2.6, 0.55, {
    bg: '#20242e', border: '#f0b35e', fg: '#ffd98a', fontSize: 118
  });
  saidaSign.position.set(0, 3.0, 7.32);
  saidaSign.rotation.y = Math.PI;
  scene.add(saidaSign);
  // Rodapé (lado de dentro), em dois trechos para não cruzar a porta
  scene.add(box(11.15, 0.22, 0.05, std(0x2e1d13, 0.9), -6.575, 0.11, 7.33));
  scene.add(box(11.95, 0.22, 0.05, std(0x2e1d13, 0.9), 6.975, 0.11, 7.33));
}

// Piso de pedra da praça (lajes com juntas e desgaste), distinto da madeira
function paverTexture() {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const ctx = cv.getContext('2d');
  let seed = 777;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  ctx.fillStyle = '#5f5a52'; ctx.fillRect(0, 0, 512, 512); // juntas
  const cols = 4, rows = 4, w = 512 / cols, h = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tone = 168 + Math.floor(rnd() * 36) - 18;
      ctx.fillStyle = 'rgb(' + tone + ',' + Math.floor(tone * 0.96) + ',' + Math.floor(tone * 0.88) + ')';
      ctx.fillRect(c * w + 3, r * h + 3, w - 6, h - 6);
      for (let s = 0; s < 8; s++) {
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(60,50,40,0.07)';
        ctx.beginPath();
        ctx.arc(c * w + 10 + rnd() * (w - 20), r * h + 10 + rnd() * (h - 20), 4 + rnd() * 14, 0, 7);
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/* Pedestres da praça — 8 pessoas em vida ambiente, em loop, no mesmo
   estilo arredondado dos bonequinhos. O movimento é DETERMINÍSTICO
   (posição em função do relógio do servidor): todas as sessões veem a
   mesma praça no mesmo instante. 4 passeando em circuitos, 2 sentados
   num banco e 2 conversando em dupla. */
const PEDESTRES = [
  { chave: 'pedestre-1', cor: 0x0ea5e9, tipo: 'loop', rota: [[-6, 12], [6, 12], [6, 20], [-6, 20]], velocidade: 1.0, fase: 0 },
  { chave: 'pedestre-2', cor: 0xec4899, tipo: 'loop', rota: [[-11, 10.5], [11, 10.5], [11, 22], [-11, 22]], velocidade: 0.85, fase: 25 },
  { chave: 'pedestre-3', cor: 0x84cc16, tipo: 'loop', rota: [[-3, 18], [3, 18], [3, 14], [-3, 14]], velocidade: 1.2, fase: 8 },
  { chave: 'pedestre-4', cor: 0xf97316, tipo: 'pingue-pongue', rota: [[-10, 21], [10, 21]], velocidade: 0.8, fase: 0 },
  { chave: 'pedestre-5', cor: 0x14b8a6, tipo: 'sentado', pos: [-7.15, 13.92], rotY: 1.23 },
  { chave: 'pedestre-6', cor: 0xeab308, tipo: 'sentado', pos: [-6.85, 13.08], rotY: 1.23 },
  { chave: 'pedestre-7', cor: 0xa855f7, tipo: 'conversa', pos: [10, 12.5], rotY: 0.87 },
  { chave: 'pedestre-8', cor: 0xef4444, tipo: 'conversa', pos: [11.3, 13.6], rotY: 4.01 },
];

function criarBancoPraca(x, z, rotY) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  const wood = std(0x8a5a36, 0.85), iron = std(0x2b2f2a, 0.5, { metalness: 0.4 });
  [-0.16, 0, 0.16].forEach((dz) => { g.add(box(1.8, 0.05, 0.14, wood, 0, 0.46, dz)); });
  const enc1 = box(1.8, 0.12, 0.05, wood, 0, 0.78, -0.26);
  enc1.rotation.x = -0.25;
  g.add(enc1);
  const enc2 = box(1.8, 0.12, 0.05, wood, 0, 0.95, -0.3);
  enc2.rotation.x = -0.25;
  g.add(enc2);
  [-0.8, 0.8].forEach((dx) => {
    g.add(box(0.08, 0.46, 0.5, iron, dx, 0.23, 0));
    g.add(box(0.08, 0.5, 0.08, iron, dx, 0.7, -0.28));
  });
  scene.add(g);
  return g;
}

function criarArvorePraca(x, z, escala) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(escala || 1);
  g.add(cyl(0.13, 0.19, 1.7, std(0x5f3c20, 1), 0, 0.85, 0, 10));
  const greens = [0x4c7539, 0x5d8a46, 0x6f9c55];
  [[0, 2.1, 0, 0.95], [0.5, 1.8, 0.25, 0.7], [-0.45, 1.85, -0.2, 0.65], [0.1, 2.6, -0.1, 0.6]].forEach((f, i) => {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(f[3], 1), std(greens[i % 3], 0.95));
    leaf.position.set(f[0], f[1], f[2]);
    leaf.castShadow = true;
    g.add(leaf);
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.09, 8, 20), std(0x8a8378, 0.95));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.09;
  ring.castShadow = true;
  g.add(ring);
  scene.add(g);
  return g;
}

function criarCanteiro(x, z, w) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const stone = std(0x8a8378, 0.95);
  g.add(box(w, 0.28, 0.1, stone, 0, 0.14, -0.35));
  g.add(box(w, 0.28, 0.1, stone, 0, 0.14, 0.35));
  g.add(box(0.1, 0.28, 0.8, stone, -w / 2, 0.14, 0));
  g.add(box(0.1, 0.28, 0.8, stone, w / 2, 0.14, 0));
  g.add(box(w - 0.1, 0.2, 0.7, std(0x3d2b1a, 1), 0, 0.12, 0));
  const coresFlor = [0xe86a92, 0xf2c94c, 0xffffff, 0xe07b39, 0x9a7fd1];
  let seed = 1000 + Math.floor(x * 10) + Math.floor(z);
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  for (let i = 0; i < 8; i++) {
    const fx = -w / 2 + 0.3 + rnd() * (w - 0.6);
    const fz = -0.22 + rnd() * 0.44;
    const stem = cyl(0.012, 0.012, 0.3, std(0x4c7539, 0.9), fx, 0.35, fz, 6);
    stem.castShadow = false;
    g.add(stem);
    const flor = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), std(coresFlor[i % 5], 0.7));
    flor.position.set(fx, 0.52, fz);
    flor.castShadow = true;
    g.add(flor);
  }
  scene.add(g);
  return g;
}

function criarPostePraca(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const iron = std(0x2b2f2a, 0.5, { metalness: 0.5 });
  g.add(cyl(0.09, 0.13, 0.25, iron, 0, 0.12, 0, 10));
  g.add(cyl(0.05, 0.07, 2.5, iron, 0, 1.45, 0, 10));
  const lamp = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.22, 0.3, 8),
    new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffc98a, emissiveIntensity: 0.7, roughness: 0.4 })
  );
  lamp.position.y = 2.85;
  g.add(lamp);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.18, 8), iron);
  cap.position.y = 3.08;
  cap.castShadow = true;
  g.add(cap);
  scene.add(g);
  lightPool(x, z, 2.4, 0.45);
  return g;
}

function criarFonte() {
  const g = new THREE.Group();
  g.position.set(0, 0, 16);
  const stone = std(0x9a938a, 0.9);
  const borda = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.22, 10, 28), stone);
  borda.rotation.x = -Math.PI / 2;
  borda.position.y = 0.42;
  borda.castShadow = true;
  borda.receiveShadow = true;
  g.add(borda);
  const fundo = new THREE.Mesh(new THREE.CircleGeometry(2.1, 28), std(0x6b7280, 0.9));
  fundo.rotation.x = -Math.PI / 2;
  fundo.position.y = 0.12;
  g.add(fundo);
  const aguaMat = new THREE.MeshStandardMaterial({ color: 0x7cc3e8, roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.85 });
  const agua = new THREE.Mesh(new THREE.CircleGeometry(1.95, 28), aguaMat);
  agua.rotation.x = -Math.PI / 2;
  agua.position.y = 0.38;
  g.add(agua);
  g.add(cyl(0.2, 0.3, 0.9, stone, 0, 0.45, 0, 14));
  const taca = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.35, 0.28, 18), stone);
  taca.position.y = 1.0;
  taca.castShadow = true;
  g.add(taca);
  const aguaTaca = new THREE.Mesh(new THREE.CircleGeometry(0.62, 18), aguaMat);
  aguaTaca.rotation.x = -Math.PI / 2;
  aguaTaca.position.y = 1.12;
  g.add(aguaTaca);
  const jato = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 0.8, 8),
    new THREE.MeshStandardMaterial({ color: 0xd6ecf7, transparent: true, opacity: 0.65, roughness: 0.2 }));
  jato.position.y = 1.5;
  g.add(jato);
  scene.add(g);
  return g;
}

/* Praça do lado de fora — ambiente SEPARADO do escritório: a parede sul
   (com janelas e porta de saída) separa os dois, e o piso da praça é de
   pedra (distinto da madeira de dentro, com meio-fio próprio). Fonte
   central, bancos, canteiros, árvores, postes e os 8 pedestres. */
function construirPraca() {
  if (state.pracaConstruida) return;
  const pav = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 15.4),
    new THREE.MeshStandardMaterial({ map: paverTexture(), roughness: 0.9, metalness: 0 })
  );
  pav.rotation.x = -Math.PI / 2;
  pav.position.set(0, 0.035, 15.3);
  pav.receiveShadow = true;
  scene.add(pav);
  const curb = std(0x8a8378, 0.95);
  scene.add(box(0.3, 0.14, 15.4, curb, -13, 0.07, 15.3));
  scene.add(box(0.3, 0.14, 15.4, curb, 13, 0.07, 15.3));
  scene.add(box(26.3, 0.14, 0.3, curb, 0, 0.07, 23));
  criarFonte();
  criarBancoPraca(-7, 13.5, 1.23);
  criarBancoPraca(7, 13.5, -1.23);
  criarBancoPraca(-7, 19, Math.PI);
  criarBancoPraca(7, 19, Math.PI);
  criarArvorePraca(-11.5, 10.5, 1.15);
  criarArvorePraca(11.5, 10.5, 1.05);
  criarArvorePraca(-11.5, 21.5, 1.1);
  criarArvorePraca(11.5, 21.5, 1.2);
  criarArvorePraca(-11.5, 16, 0.95);
  criarArvorePraca(11.5, 16, 1.0);
  criarCanteiro(-7, 8.7, 4.5);
  criarCanteiro(7, 8.7, 4.5);
  criarPostePraca(-11, 12);
  criarPostePraca(11, 12);
  criarPostePraca(-11, 20);
  criarPostePraca(11, 20);
  const pLight1 = new THREE.PointLight(0xffc98a, 6, 11, 1.8);
  pLight1.position.set(0, 2.9, 16);
  scene.add(pLight1);
  const pLight2 = new THREE.PointLight(0xffc98a, 5, 10, 1.8);
  pLight2.position.set(0, 2.9, 21);
  scene.add(pLight2);
  // Pedestres (o movimento é calculado a cada frame a partir do relógio
  // do servidor, em animar() — aqui só nascem no ponto inicial).
  PEDESTRES.forEach((p, i) => {
    const start = p.pos || p.rota[0];
    const b = criarBonequinho({ chave: p.chave, nome: '', cor: p.cor, pos: [start[0], 0, start[1]], pedestre: true, indice: i });
    b.pedestre = p;
    b.statusAtual = 'passeando';
    if (p.tipo === 'sentado') {
      b.grupo.position.set(start[0], 0, start[1]);
      b.grupo.rotation.y = p.rotY;
      b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
      b.bracoE.rotation.x = -0.3; b.bracoD.rotation.x = -0.3;
    } else if (p.tipo === 'conversa') {
      b.grupo.rotation.y = p.rotY;
    }
    bonecos[p.chave] = b;
  });
  state.pracaConstruida = true;
}

function initCenaSePreciso() {
  if (state.cenaPronta) { redimensionar(); return; }
  if (typeof THREE === 'undefined') {
    $('cena-dica').textContent = 'Não foi possível carregar o motor 3D. Use os cartões abaixo para falar com as mesas.';
    return;
  }
  const canvas = $('cena');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Tom cinematográfico quente (ACES): cores mais ricas e fiéis, sem mudar o layout.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a1a10);
  camera = new THREE.PerspectiveCamera(41, 1.6, 0.1, 120);
  camera.position.set(0, 13.2, 15.9);
  curTgt = new THREE.Vector3(0, 0.2, -0.7);
  camera.lookAt(curTgt);

  // ---------- Luzes (quentes e acolhedoras, com variação) ----------
  scene.add(new THREE.HemisphereLight(0xffe9cf, 0x5a3d28, 0.95));
  const sol = new THREE.DirectionalLight(0xffc98a, 1.7);
  sol.position.set(6, 11, 3);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  sol.shadow.camera.left = -30; sol.shadow.camera.right = 30;
  sol.shadow.camera.top = 20; sol.shadow.camera.bottom = -20;
  sol.shadow.camera.far = 60;
  sol.shadow.bias = -0.0004;
  scene.add(sol);
  const preenchimento = new THREE.DirectionalLight(0xbfd4ff, 0.35);
  preenchimento.position.set(-8, 6, 10);
  scene.add(preenchimento);
  const luzQuente = new THREE.PointLight(0xffbe78, 12, 16, 1.6);
  luzQuente.position.set(1.8, 2.6, -6.4);
  scene.add(luzQuente);

  // ---------- Sala principal: chão, paredes, janela, letreiro ----------
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), std(0x241811, 1));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05;
  scene.add(ground);
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(24, 0.18, 15),
    new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.48, metalness: 0.05 })
  );
  floor.position.y = -0.09;
  floor.receiveShadow = true;
  scene.add(floor);
  const floorTrim = box(24.5, 0.14, 15.5, std(0x5f3c20, 0.9), 0, -0.13, 0);
  floorTrim.castShadow = false;
  scene.add(floorTrim);
  const wallMat = std(0x54382a, 0.95);
  const backWall = box(24.4, 3.6, 0.3, wallMat, 0, 1.8, -7.65);
  backWall.castShadow = false;
  scene.add(backWall);
  const leftWall = box(0.3, 3.6, 15.4, wallMat, -12.15, 1.8, 0);
  leftWall.castShadow = false;
  scene.add(leftWall);
  scene.add(box(24.4, 0.22, 0.36, std(0x2e1d13, 0.9), 0, 0.11, -7.65));
  scene.add(box(0.36, 0.22, 15.4, std(0x2e1d13, 0.9), -12.15, 0.11, 0));
  const sign = plate(['Escritório do', 'Ouvidorzinho'], 7.4, 2.1, {
    bg: '#3a2718', border: '#7a5a38', fg: '#ffd98a', fontSize: 118, glow: true
  });
  sign.position.set(-5.2, 2.15, -7.48);
  scene.add(sign);
  // Janela com céu
  const winGroup = new THREE.Group();
  winGroup.position.set(1.6, 2.05, -7.47);
  const skyCv = document.createElement('canvas');
  skyCv.width = 256; skyCv.height = 192;
  const sctx = skyCv.getContext('2d');
  const skyGrad = sctx.createLinearGradient(0, 0, 0, 192);
  skyGrad.addColorStop(0, '#6fb6ec');
  skyGrad.addColorStop(0.7, '#bfe3f7');
  skyGrad.addColorStop(1, '#ffe3ae');
  sctx.fillStyle = skyGrad; sctx.fillRect(0, 0, 256, 192);
  sctx.fillStyle = '#fff3b0';
  sctx.beginPath(); sctx.arc(182, 50, 23, 0, 7); sctx.fill();
  sctx.fillStyle = 'rgba(255,255,255,0.94)';
  [[52, 48, 25], [86, 42, 19], [148, 100, 17], [198, 116, 21], [34, 128, 15]].forEach((c) => {
    sctx.beginPath(); sctx.arc(c[0], c[1], c[2], 0, 7); sctx.fill();
    sctx.beginPath(); sctx.arc(c[0] + c[2] * 0.85, c[1] + 4, c[2] * 0.68, 0, 7); sctx.fill();
    sctx.beginPath(); sctx.arc(c[0] - c[2] * 0.8, c[1] + 5, c[2] * 0.6, 0, 7); sctx.fill();
  });
  const skyTex = new THREE.CanvasTexture(skyCv);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  const winGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 2.0),
    new THREE.MeshBasicMaterial({ map: skyTex })
  );
  winGroup.add(winGlow);
  const frameMat = std(0x2e1d13, 0.8);
  winGroup.add(box(2.86, 0.12, 0.06, frameMat, 0, 1.03, 0.02));
  winGroup.add(box(2.86, 0.12, 0.06, frameMat, 0, -1.03, 0.02));
  winGroup.add(box(0.12, 2.1, 0.06, frameMat, -1.4, 0, 0.02));
  winGroup.add(box(0.12, 2.1, 0.06, frameMat, 1.4, 0, 0.02));
  winGroup.add(box(0.09, 2.0, 0.05, frameMat, 0, 0, 0.02));
  winGroup.add(box(2.7, 0.09, 0.05, frameMat, 0, 0, 0.02));
  scene.add(winGroup);
  // Plantas (as três do sul ficam em z 5.0: com a parede sul, as que
  // estavam em z 6.7..6.9 ficariam escondidas atrás dela na visão padrão)
  [[-11.25, -4.3, 1.25], [-11.2, 5.0, 1.35], [11.4, 5.0, 1.3], [4.05, -1.75, 0.85], [11.15, -6.8, 1.05], [-11.3, 0.5, 1.0], [7.9, 5.0, 1.1], [-5.6, -6.95, 0.95], [11.35, -1.9, 0.9]].forEach((p) => {
    criarPlanta(p[0], p[1], p[2]);
  });
  // Tapete grande sob as mesas da frente
  const frontRugEdge = new THREE.Mesh(new THREE.PlaneGeometry(17.9, 5.1), std(0x4a2d16, 1));
  frontRugEdge.rotation.x = -Math.PI / 2; frontRugEdge.position.set(-2.4, 0.008, 3.55); frontRugEdge.receiveShadow = true;
  scene.add(frontRugEdge);
  const frontRug = new THREE.Mesh(new THREE.PlaneGeometry(17.4, 4.6), std(0x74553a, 1));
  frontRug.rotation.x = -Math.PI / 2; frontRug.position.set(-2.4, 0.016, 3.55); frontRug.receiveShadow = true;
  scene.add(frontRug);
  criarQuadroBranco();
  criarEstante();
  criarRelogio();
  criarPosteres();
  criarCantinhoCafe();
  criarBebedouro();
  criarLuminaria(-3.4, -3.8);
  criarLuminaria(6.45, -4.55);
  criarLuminaria(-2.4, 3.4);
  lightPool(-2.4, 3.4, 2.7, 0.75);
  lightPool(-3.4, -3.8, 2.5, 0.65);
  lightPool(6.45, -4.55, 2.5, 0.55);
  lightPool(1.6, -5.0, 2.3, 0.5);
  const lampLight1 = new THREE.PointLight(0xffc98a, 10, 10, 1.8);
  lampLight1.position.set(-2.4, 3.2, 3.4);
  scene.add(lampLight1);
  const lampLight2 = new THREE.PointLight(0xffc98a, 8, 9, 1.8);
  lampLight2.position.set(-3.4, 3.2, -3.8);
  scene.add(lampLight2);
  criarRackTI();
  criarSalaDescanso();
  construirSalaSetores();
  construirParedeSul(); // parede sul com janelas + porta de saída para a praça
  construirPraca(); // praça do lado de fora (piso próprio, separada do escritório)

  MESAS_FIXAS.forEach((fixa, i) => {
    criarMesa3D(fixa, 1000 + i * 131);
    bonecos[fixa.chave] = criarBonequinho(fixa);
    posicionarSentado(bonecos[fixa.chave]);
  });
  criarSujeira();

  clock = new THREE.Clock();
  // Ponteiros na cena: clique vs. arrastar (câmera livre) e pinça de zoom.
  canvas.addEventListener('pointerdown', (e) => {
    activePtrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    downX = e.clientX; downY = e.clientY;
    dragMoved = false;
    if (Object.keys(activePtrs).length === 2) {
      const ps = Object.values(activePtrs);
      pinchDist = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
      dragMoved = true; // dois dedos nunca são clique
    }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* sem captura */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = activePtrs[e.pointerId];
    if (!p) {
      if (e.pointerType === 'mouse') canvas.style.cursor = pickNaTela(e.clientX, e.clientY) ? 'pointer' : '';
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    const n = Object.keys(activePtrs).length;
    if (n === 1) {
      if (Math.abs(e.clientX - downX) > 7 || Math.abs(e.clientY - downY) > 7) dragMoved = true;
      if (dragMoved) panBy(dx, dy);
    } else if (n === 2) {
      dragMoved = true;
      const ps = Object.values(activePtrs);
      const nd = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
      if (pinchDist > 0 && nd > 0) {
        ensureFree();
        freeCam.dist *= pinchDist / nd;
        clampFree();
      }
      pinchDist = nd;
    }
  });
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    ensureFree();
    freeCam.dist *= Math.exp(e.deltaY * 0.0012);
    clampFree();
  }, { passive: false });
  window.addEventListener('resize', redimensionar);
  redimensionar();
  state.cenaPronta = true;
  aplicarSujeira(); // nível 0 até chegar o estado do servidor
  renderer.setAnimationLoop(animar);
}

function redimensionar() {
  if (!renderer) return;
  const wrap = $('cena-wrap');
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camScale = camera.aspect >= 1.35 ? 1 : Math.min(1.8, 1.35 / Math.max(camera.aspect, 0.5));
  camera.updateProjectionMatrix();
}

/* Posição sentada: na cadeira da mesa (z=-1.08 nas principais, z=-0.92 nas de setor). */
function posSentado(fixa) { return [fixa.pos[0], 0, fixa.pos[2] - (fixa.setor ? 0.92 : 1.08)]; }
function posicionarSentado(b) {
  const [x, y, z] = posSentado(b.fixa);
  b.grupo.position.set(x, y, z);
  b.grupo.rotation.y = 0; // de frente para a mesa
  b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
  b.bracoE.rotation.x = -0.9; b.bracoD.rotation.x = -0.9;
  b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
  if (b.corpo) b.corpo.rotation.x = 0;
  definirBoca(b, 'smile');
}

/* Pose de descanso de um personagem de usuário (em pé no tapete da Sala
   de Descanso, respirando devagar) — os usuários não sentam no sofá/puffs
   (que pertencem às 4 mesas principais). */
function poseDescansoUsuario(b) {
  const seat = USER_REST_SEATS[(b.usuarioIndice || 0) % USER_REST_SEATS.length];
  const off = Math.floor((b.usuarioIndice || 0) / USER_REST_SEATS.length) * 0.55;
  b.grupo.position.set(seat.x + off, 0, seat.z);
  b.grupo.rotation.y = 0;
  b.pernaE.rotation.x = 0; b.pernaD.rotation.x = 0;
  b.bracoE.rotation.x = -0.15; b.bracoD.rotation.x = -0.15;
  b.bracoE.rotation.z = 0.12; b.bracoD.rotation.z = -0.12;
  if (b.corpo) b.corpo.rotation.x = 0;
  definirBoca(b, 'smile');
}

/* Fadiga DETERMINÍSTICA (a mesma em todas as sessões): a energia e o
   passeio de descanso são funções do status + do carimbo status_desde
   (servidor) + da semente do personagem — nunca de temporizadores locais.
   Modelo (simplificado, mas idêntico em todas as telas):
   - trabalhando: trabalha 400 s (energia 100→0), anda até o descanso
     (devagar, cansado), descansa 70 s (energia 0→70) e volta; repete.
   - acompanhando: trabalha 25 s, anda até o descanso, descansa 6 s e
     volta; repete (a energia quase não cai, como antes).
   Devolve {energia, modo, rota, distancia} — rota/distancia só para
   'ir'/'voltar'. */
function faseFadiga(b, agoraMs) {
  const status = b.statusAtual || '';
  const dados = state.mesaPorId[b.fixa.chave] || state.mesaPorChave[b.fixa.chave];
  let desde = b.statusDesde || (dados && dados.status_desde) || null;
  if (!desde) {
    desde = new Date(agoraMs).toISOString();
    b.statusDesde = desde;
  }
  const desdeMs = Date.parse(desde);
  const decorrido = Math.max(0, (agoraMs - (isNaN(desdeMs) ? agoraMs : desdeMs)) / 1000);
  const off = (b.semente || 0) * 7; // cada um começa o ciclo num ponto diferente
  const seat = REST_SEATS[REST_SPOT[b.fixa.chave]] || REST_SEATS.sofaA;
  const desk = posSentado(b.fixa);
  const rotaIda = [[desk[0], desk[2]], [seat.x, seat.z]];
  const rotaVolta = [[seat.x, seat.z], [desk[0], desk[2]]];
  const distIda = comprimentoRota(rotaIda, false);
  const distVolta = comprimentoRota(rotaVolta, false);
  if (status === 'trabalhando') {
    const irDur = distIda / 0.84, voltaDur = distVolta / 1.4;
    const ciclo = 400 + irDur + 70 + voltaDur;
    const fase = (decorrido + off) % ciclo;
    if (fase < 400) return { energia: 100 - 0.25 * fase, modo: 'trabalhar' };
    if (fase < 400 + irDur) return { energia: 0, modo: 'ir', rota: rotaIda, distancia: (fase - 400) * 0.84 };
    if (fase < 400 + irDur + 70) return { energia: Math.min(70, (fase - 400 - irDur) * 1.0), modo: 'descansar' };
    return { energia: 70, modo: 'voltar', rota: rotaVolta, distancia: (fase - 400 - irDur - 70) * 1.4 };
  }
  if (status === 'acompanhando') {
    const irDur = distIda / 1.4, voltaDur = distVolta / 1.4;
    const ciclo = 25 + irDur + 6 + voltaDur;
    const fase = (decorrido + off) % ciclo;
    if (fase < 25) return { energia: 100 - 0.25 * fase, modo: 'trabalhar' };
    if (fase < 25 + irDur) return { energia: 93.75, modo: 'ir', rota: rotaIda, distancia: (fase - 25) * 1.4 };
    if (fase < 25 + irDur + 6) return { energia: Math.min(100, 93.75 + (fase - 25 - irDur) * 1.0), modo: 'descansar' };
    return { energia: 100, modo: 'voltar', rota: rotaVolta, distancia: (fase - 25 - irDur - 6) * 1.4 };
  }
  if (status === 'aguardando') return { energia: 100, modo: 'descansar' };
  return { energia: 100, modo: 'trabalhar' };
}

/* Restaura a pose do boneco a partir do estado do servidor (usada depois
   de uma reação ao clique ou de uma mudança de status): nunca inventa
   posição — o animar() recalcula a fase determinística no próximo frame. */
function restaurarPose(b) {
  if (!b) return;
  if (b.usuario) { poseDescansoUsuario(b); return; }
  if (b.reuniao) return; // a reunião manda na pose (sincronizarReunioes)
  posicionarPorStatus(b);
}

/* ================= Comportamento dos bonequinhos ================= */

function posicionarPorStatus(b) {
  const dados = state.mesaPorId[b.fixa.chave] || state.mesaPorChave[b.fixa.chave];
  const status = dados ? statusMesa(dados) : '';
  b.statusAtual = status;
  if (dados && dados.status_desde) b.statusDesde = dados.status_desde;
  b.reagindo = null;
  b.grupo.position.y = 0;
  b.grupo.scale.y = 1;
  b.olhoE.scale.setScalar(1);
  b.olhoD.scale.setScalar(1);
  if (b.corpo) b.corpo.rotation.x = 0;
  definirBoca(b, 'smile');
  if (b.usuario) { poseDescansoUsuario(b); atualizarZz(); return; }
  if (b.setor) {
    // Subagente de setor: fica na própria mesa; só precisa_de_voce fica em
    // pé ao lado acenando. Nunca passeia até a Sala de Descanso.
    if (status === 'precisa_de_voce') {
      b.grupo.position.set(b.fixa.pos[0] + 1.7, 0, b.fixa.pos[2] + 0.4);
      b.grupo.rotation.y = 0;
      b.pernaE.rotation.x = 0; b.pernaD.rotation.x = 0;
      b.bracoE.rotation.x = -0.1; b.bracoD.rotation.x = -0.1;
      b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
    } else {
      posicionarSentado(b);
    }
    atualizarZz();
    return;
  }
  if (status === 'aguardando') {
    const seat = REST_SEATS[REST_SPOT[b.fixa.chave]] || REST_SEATS.sofaA;
    b.grupo.position.set(seat.x, 0, seat.z);
    b.grupo.rotation.y = 0;
    b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
    b.bracoE.rotation.x = -0.3; b.bracoD.rotation.x = -0.3;
    b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
  } else if (status === 'precisa_de_voce') {
    b.grupo.position.set(b.fixa.pos[0] + 1.7, 0, b.fixa.pos[2] + 0.4);
    b.grupo.rotation.y = 0;
    b.pernaE.rotation.x = 0; b.pernaD.rotation.x = 0;
    b.bracoE.rotation.x = -0.1; b.bracoD.rotation.x = -0.1;
    b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
  } else {
    posicionarSentado(b);
  }
  atualizarZz();
}

function atualizarCenaComMesas() {
  if (!state.cenaPronta) return;
  MESAS_FIXAS.forEach((fixa) => {
    const b = bonecos[fixa.chave];
    if (!b) return;
    const dados = state.mesaPorChave[fixa.chave];
    const status = dados ? statusMesa(dados) : '';
    if (b.statusAtual === status && b.statusAtual !== undefined) return; // sem mudança: não interrompe a animação
    posicionarPorStatus(b);
  });
  construirSetores();
  Object.values(bonecos).forEach((b) => {
    if (!b || !b.setor || b.reuniao) return; // em reunião, a reunião manda na pose
    const dados = state.mesaPorId[b.fixa.chave];
    if (!dados) return;
    const status = statusMesa(dados);
    if (b.statusAtual !== status) posicionarPorStatus(b);
    atualizarSetor(b, dados);
  });
  // As reuniões podem ter chegado antes das mesas: com os bonecos de setor
  // criados, liga agente + usuário às suas mesas de reunião.
  if ((state.reunioes || []).length) sincronizarReunioes();
}

function atualizarZz() {
  const descansando = MESAS_FIXAS.map((f) => bonecos[f.chave]).find((b) => b && b.statusAtual === 'aguardando');
  zzAlvo = descansando || null;
  if (!zzAlvo) $('zz').hidden = true;
}

function moverAte(b, alvo, dt, velocidade, t) {
  const dx = alvo[0] - b.grupo.position.x;
  const dz = alvo[2] - b.grupo.position.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.12) return true;
  const passo = Math.min(dist, velocidade * dt);
  b.grupo.position.x += (dx / dist) * passo;
  b.grupo.position.z += (dz / dist) * passo;
  b.grupo.rotation.y = Math.atan2(dx, dz);
  const balanco = Math.sin(t * 8) * 0.55;
  b.pernaE.rotation.x = balanco;
  b.pernaD.rotation.x = -balanco;
  b.bracoE.rotation.x = -0.2 + balanco * 0.5;
  b.bracoD.rotation.x = -0.2 - balanco * 0.5;
  b.grupo.position.y = Math.abs(Math.sin(t * 8)) * 0.04;
  return false;
}

/* Pose de caminhada determinística: posição na rota + balanço das pernas,
   tudo em função do instante do servidor (igual em todas as telas). */
function poseCaminhada(b, rota, distancia, agoraS) {
  const [x, z, rotY] = posicaoNaRota(rota, distancia, false);
  b.grupo.position.set(x, 0, z);
  b.grupo.rotation.y = rotY;
  const bal = Math.sin(agoraS * 8 + (b.semente || 0) * 6) * 0.55;
  b.pernaE.rotation.x = bal; b.pernaD.rotation.x = -bal;
  b.bracoE.rotation.x = -0.2 + bal * 0.5; b.bracoD.rotation.x = -0.2 - bal * 0.5;
  b.grupo.position.y = Math.abs(Math.sin(agoraS * 8 + (b.semente || 0) * 6)) * 0.04;
}

/* Pedestre da praça: loop, pingue-pongue, sentado ou conversando — sempre
   em função do relógio do servidor. */
function animarPedestre(b, agoraS) {
  const p = b.pedestre;
  const balanco = () => Math.sin(agoraS * 8 + (b.semente || 0) * 6) * 0.5;
  const andar = () => {
    const bal = balanco();
    b.pernaE.rotation.x = bal; b.pernaD.rotation.x = -bal;
    b.bracoE.rotation.x = -0.2 + bal * 0.5; b.bracoD.rotation.x = -0.2 - bal * 0.5;
    b.grupo.position.y = Math.abs(Math.sin(agoraS * 8)) * 0.04;
  };
  if (p.tipo === 'loop') {
    const [x, z, rotY] = posicaoNaRota(p.rota, p.velocidade * (agoraS + p.fase), true);
    b.grupo.position.set(x, 0, z);
    b.grupo.rotation.y = rotY;
    andar();
  } else if (p.tipo === 'pingue-pongue') {
    const len = comprimentoRota(p.rota, false);
    const cyc = 2 * len;
    const cru = ((p.velocidade * (agoraS + p.fase)) % cyc + cyc) % cyc;
    const indo = cru <= len;
    const [x, z, rotY] = posicaoNaRota(p.rota, indo ? cru : cyc - cru, false);
    b.grupo.position.set(x, 0, z);
    b.grupo.rotation.y = indo ? rotY : rotY + Math.PI;
    andar();
  } else if (p.tipo === 'sentado') {
    b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5 + (b.semente || 0) * 3) * 0.015;
  } else if (p.tipo === 'conversa') {
    b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5 + (b.semente || 0) * 3) * 0.015;
    b.bracoD.rotation.x = -0.4 + Math.sin(agoraS * 2 + (b.semente || 0) * 5) * 0.25;
  }
}

/* Rota da Sala de Reunião (ida e volta). Agente: da cadeira da sua mesa
   até a cadeira norte da mesa de reunião; usuário: da Sala de Descanso
   até a cadeira sul. Caminhos pelos corredores, sem atravessar mesas. */
function rotaReuniao(b) {
  const mesa = MESAS_REUNIAO_POS[(b.reuniao.mesaReuniao || 1) - 1];
  const [mx, , mz] = mesa.pos;
  if (b.reuniao.papel === 'agente') {
    const seat = posSentado(b.fixa);
    const linha = b.fixa.pos[2] - 1.6; // corredor entre as fileiras
    const ida = [[seat[0], seat[2]], [seat[0], linha], [18.5, linha], [18.5, -9.9], [20, -9.9], [20, -11.8], [mx, mz - 0.92]];
    return { ida, volta: [...ida].reverse(), cadeira: [mx, mz - 0.92], rotY: 0 };
  }
  const seat = USER_REST_SEATS[(b.usuarioIndice || 0) % USER_REST_SEATS.length];
  const off = Math.floor((b.usuarioIndice || 0) / USER_REST_SEATS.length) * 0.55;
  const ida = [[seat.x + off, seat.z], [seat.x + off, 3.2], [12.95, 3.2], [12.95, 2.0], [18.5, 0], [18.5, -9.9], [20, -9.9], [20, -11.8], [mx, mz + 0.92]];
  return { ida, volta: [...ida].reverse(), cadeira: [mx, mz + 0.92], rotY: Math.PI };
}

/* Reunião em curso: ida a 2.2 m/s a partir de criado_em, sentado à mesa
   até visto_em, e volta a 2.2 m/s — tudo função dos carimbos do pedido. */
function animarReuniao(b, agoraMs) {
  const r = rotaReuniao(b);
  const VEL = 2.2;
  const t0 = Date.parse(b.reuniao.criadoEm || '');
  const inicio = isNaN(t0) ? agoraMs : t0;
  const idaDurMs = (comprimentoRota(r.ida, false) / VEL) * 1000;
  const vistoEm = b.reuniao.vistoEm ? Date.parse(b.reuniao.vistoEm) : null;
  if (vistoEm !== null && !isNaN(vistoEm)) {
    const voltaDurMs = (comprimentoRota(r.volta, false) / VEL) * 1000;
    const dec = agoraMs - vistoEm;
    if (dec >= voltaDurMs) {
      b.reuniao = null;
      restaurarPose(b);
      return;
    }
    poseCaminhada(b, r.volta, (dec / 1000) * VEL, agoraMs / 1000);
    return;
  }
  const dec = agoraMs - inicio;
  if (dec < idaDurMs) {
    poseCaminhada(b, r.ida, (dec / 1000) * VEL, agoraMs / 1000);
    return;
  }
  b.grupo.position.set(r.cadeira[0], 0, r.cadeira[1]);
  b.grupo.rotation.y = r.rotY;
  b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
  b.bracoE.rotation.x = -0.9; b.bracoD.rotation.x = -0.9;
  b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
  if (b.corpo) b.corpo.rotation.x = 0;
  b.grupo.scale.y = 1 + Math.sin((agoraMs / 1000) * 1.5 + (b.semente || 0) * 3) * 0.01;
}

/* Rota até o café/bebedouro: corredores, sem atravessar mesas. Mesas de
   setor saem pelo corredor entre fileiras e pela porta (12.95, 2.0); a
   Coordenação contorna a própria mesa pelo oeste. */
function rotaParaCafe(b, ponto) {
  const alvo = PONTOS_CAFE[ponto];
  const seat = posSentado(b.fixa);
  if (b.setor) {
    const linha = b.fixa.pos[2] - 1.6;
    return [[seat[0], seat[2]], [seat[0], linha], [18.5, linha], [18.5, 0], [14.0, 0], [12.95, 2.0], alvo.servico];
  }
  if (b.fixa.pos[2] < 1.4) { // mesa atrás do corredor (Coordenação): contorna pelo oeste
    return [[seat[0], seat[2]], [seat[0] - 1.8, seat[2]], [seat[0] - 1.8, 1.4], alvo.servico];
  }
  return [[seat[0], seat[2]], [seat[0], 1.4], alvo.servico];
}

/* Visita ao café/bebedouro ativa neste instante (ou null): a agenda vem de
   GET /api/rotina-cafe (servidor). Fases: indo → aguardando (fila) →
   bebendo → voltando. A ida começa de forma que o agente chegue ao ponto
   exatamente em t_chegada. */
function visitaCafeAtiva(b, agoraMs) {
  const status = b.statusAtual || '';
  if (status !== 'trabalhando' && status !== 'acompanhando') return null;
  if (b.reuniao) return null;
  const rot = state.rotinaCafe;
  if (!rot || !rot.visitas) return null;
  const v = rot.visitas.find((x) => x.mesa_id === b.fixa.chave);
  if (!v) return null;
  const rota = rotaParaCafe(b, v.ponto);
  const idaLen = comprimentoRota(rota, false);
  const tChegada = Date.parse(v.t_chegada);
  const tBebidaIni = Date.parse(v.t_bebida_inicio);
  const tBebidaFim = Date.parse(v.t_bebida_fim);
  if (isNaN(tChegada) || isNaN(tBebidaFim)) return null;
  const tIda = tChegada - (idaLen / CAFE_VEL) * 1000;
  const tVoltaFim = tBebidaFim + (idaLen / CAFE_VEL) * 1000;
  if (agoraMs < tIda || agoraMs > tVoltaFim) return null;
  if (agoraMs < tChegada) return { fase: 'indo', rota, distancia: ((agoraMs - tIda) / 1000) * CAFE_VEL };
  if (agoraMs < tBebidaIni) return { fase: 'aguardando', pos: PONTOS_CAFE[v.ponto].fila, rotY: PONTOS_CAFE[v.ponto].rotY };
  if (agoraMs < tBebidaFim) return { fase: 'bebendo', pos: PONTOS_CAFE[v.ponto].servico, rotY: PONTOS_CAFE[v.ponto].rotY };
  return { fase: 'voltando', rota: [...rota].reverse(), distancia: ((agoraMs - tBebidaFim) / 1000) * CAFE_VEL };
}

function animarCafe(b, vc, agoraS) {
  if (vc.fase === 'indo' || vc.fase === 'voltando') {
    poseCaminhada(b, vc.rota, vc.distancia, agoraS);
    return;
  }
  b.grupo.position.set(vc.pos[0], 0, vc.pos[1]);
  b.grupo.rotation.y = vc.rotY;
  b.pernaE.rotation.x = 0; b.pernaD.rotation.x = 0;
  if (vc.fase === 'bebendo') {
    b.bracoD.rotation.x = -1.9; // leva o copo à boca
    b.bracoD.rotation.z = -0.3;
    b.bracoE.rotation.x = -0.15;
    b.grupo.position.y = Math.abs(Math.sin(agoraS * 2)) * 0.02;
  } else { // aguardando na fila
    b.bracoE.rotation.x = -0.15; b.bracoD.rotation.x = -0.15;
    b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5 + (b.semente || 0) * 3) * 0.015;
  }
}

function animar() {
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  // Relógio do servidor: todas as animações determinísticas (pedestres,
  // reuniões, café, fadiga, piscar) usam o MESMO instante em todas as telas.
  const agoraSrv = agoraServidorMs();
  const agoraS = agoraSrv / 1000;

  Object.values(bonecos).forEach((b) => {
    if (!b) return;
    const fixa = b.fixa;
    const status = b.statusAtual || '';

    // Reação ao clique tem prioridade sobre o comportamento normal.
    if (b.reagindo) {
      const dec = t - b.reagindo.t0;
      if (dec > 1.5) { b.reagindo = null; restaurarPose(b); return; }
      if (!REDUCED_MOTION) {
        if (b.reagindo.tipo === 'opa') {
          b.bracoD.rotation.x = -2.6; // levanta a mão
          b.grupo.position.y = Math.abs(Math.sin(dec * 6)) * 0.06;
        } else if (b.reagindo.tipo === 'assustado') {
          b.grupo.position.y = dec < 0.5 ? Math.sin((dec / 0.5) * Math.PI) * 0.3 : 0; // pulinho
          b.olhoE.scale.setScalar(1.7); b.olhoD.scale.setScalar(1.7); // olhos arregalados
        } else if (b.reagindo.tipo === 'alegria') {
          b.grupo.position.y = Math.abs(Math.sin(dec * 10)) * 0.35; // pula de alegria
          b.bracoE.rotation.x = -2.6; b.bracoD.rotation.x = -2.6;
        }
      }
      return;
    }
    // Piscar determinístico (ciclo de 3 s com fase da semente): o mesmo
    // personagem pisca no mesmo instante em todas as sessões.
    const piscando = ((agoraS + (b.semente || 0) * 3) % 3) < 0.12;
    if (piscando) { b.olhoE.scale.y = 0.1; b.olhoD.scale.y = 0.1; }
    else { b.olhoE.scale.setScalar(1); b.olhoD.scale.setScalar(1); }
    if (REDUCED_MOTION) return; // sem animações de andar/digitar/reação

    // Pedestres da praça: posição em função do relógio do servidor.
    if (b.pedestre) { animarPedestre(b, agoraS); return; }
    // Personagem de usuário fora de reunião: descansa na Sala de Descanso.
    if (b.usuario && !b.reuniao) {
      b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5 + (b.semente || 0) * 3) * 0.015;
      return;
    }
    // Reunião: ida, conversa e volta são funções dos carimbos criado_em /
    // visto_em do pedido — iguais em todas as telas.
    if (b.reuniao) { animarReuniao(b, agoraSrv); return; }
    // Café/bebedouro: a visita vem de GET /api/rotina-cafe (servidor).
    const vc = visitaCafeAtiva(b, agoraSrv);
    if (vc) { animarCafe(b, vc, agoraS); return; }

    if (b.setor) {
      // Subagente de setor: trabalha na mesa (digita); em alerta, acena
      // pedindo ajuda. Sem passeio até a Sala de Descanso.
      if (status === 'precisa_de_voce') {
        b.bracoD.rotation.x = -2.4;
        b.bracoD.rotation.z = -0.4 + Math.sin(agoraS * 6) * 0.45;
        b.grupo.position.y = Math.abs(Math.sin(agoraS * 2)) * 0.05;
      } else if (status === 'aguardando') {
        b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5) * 0.015;
      } else {
        const dig = Math.sin(agoraS * 9 + fixa.pos[0]) * 0.15;
        b.bracoE.rotation.x = -0.9 + dig;
        b.bracoD.rotation.x = -0.9 - dig;
      }
      // Folha que o subagente folheia: ciclo determinístico de 4.6 s.
      const cicloFlip = (agoraS + (b.semente || 0) * 4.6) % 4.6;
      if (cicloFlip < 0.6) {
        const fp = b.grupoMesa && b.grupoMesa.userData.flipPaper;
        if (fp) fp.rotation.x = -Math.PI / 2 + Math.sin((cicloFlip / 0.6) * Math.PI) * 0.7;
      }
      return;
    }

    // Fadiga DETERMINÍSTICA (faseFadiga): energia e passeio de descanso são
    // funções do status + status_desde (servidor) — iguais em todas as telas.
    const fase = faseFadiga(b, agoraSrv);
    if (b.energyFill) {
      const frac = Math.max(0, Math.min(1, fase.energia / 100));
      b.energyFill.scale.x = Math.max(frac, 0.02);
      b.energyFill.position.x = -(1 - frac) * 0.34;
      b.energyFill.material.color.setHex(frac > 0.5 ? 0x7ba05b : frac > 0.25 ? 0xe0a33e : 0xc94f30);
      if (b.corpo) b.corpo.rotation.x = fase.energia < 30 ? 0.12 : 0;
      definirBoca(b, fase.energia < 30 ? 'line' : 'smile');
      // Bocejo: uma vez por janela de 20 s, só quando cansado.
      const janelaBocejo = Math.floor(agoraS / 20);
      if (fase.energia < 30 && b.ultimoBocejo !== janelaBocejo && (agoraS % 20) < 1.6 && !balaoAlvo) {
        b.ultimoBocejo = janelaBocejo;
        definirBoca(b, 'open');
        const balao = $('balao');
        balao.textContent = 'Bocejo…';
        balao.hidden = false;
        balaoAlvo = b;
        clearTimeout(balaoTimer);
        balaoTimer = setTimeout(() => {
          if (balaoAlvo === b) { balao.hidden = true; balaoAlvo = null; }
          definirBoca(b, 'smile');
        }, 1600);
      }
    }
    if (fase.modo === 'trabalhar') {
      if (status === 'precisa_de_voce') {
        b.bracoD.rotation.x = -2.4; // acenando
        b.bracoD.rotation.z = -0.4 + Math.sin(agoraS * 6) * 0.45;
        b.grupo.position.y = Math.abs(Math.sin(agoraS * 2)) * 0.05;
      } else if (status === 'aguardando') {
        b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5) * 0.015; // respiração de quem descansa
      } else {
        // Sentado à mesa, digitando (posição recolocada a cada frame: a
        // fase é função pura do instante, sem estado local).
        const [sx, , sz] = posSentado(fixa);
        b.grupo.position.set(sx, 0, sz);
        b.grupo.rotation.y = 0;
        b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
        b.bracoE.rotation.z = 0.15; b.bracoD.rotation.z = -0.15;
        if (b.corpo) b.corpo.rotation.x = 0;
        const dig = Math.sin(agoraS * 9 + fixa.pos[0]) * 0.15;
        b.bracoE.rotation.x = -0.9 + dig;
        b.bracoD.rotation.x = -0.9 - dig;
      }
    } else if (fase.modo === 'ir' || fase.modo === 'voltar') {
      poseCaminhada(b, fase.rota, fase.distancia, agoraS);
    } else if (fase.modo === 'descansar') {
      const seat = REST_SEATS[REST_SPOT[b.fixa.chave]] || REST_SEATS.sofaA;
      b.grupo.position.set(seat.x, 0, seat.z);
      b.grupo.rotation.y = 0;
      b.pernaE.rotation.x = -1.35; b.pernaD.rotation.x = -1.35;
      b.bracoE.rotation.x = -0.3; b.bracoD.rotation.x = -0.3;
      b.grupo.scale.y = 1 + Math.sin(agoraS * 1.5) * 0.01;
    }
  });

  atualizarFaxineiro(agoraSrv, agoraS);
  // Selo de alerta pulsa suavemente (fase do relógio do servidor).
  Object.values(bonecos).forEach((bb) => {
    if (bb && bb.seloAlerta) {
      const s = 1 + Math.sin(agoraS * 2.2 + (bb.semente || 0) * 3) * 0.06;
      bb.seloAlerta.scale.set(s, s, 1);
    }
  });
  posicionarBalao();
  posicionarZz();
  // Folhas caídas das mesas em alerta, descendo até o chão
  for (let fpi = 0; fpi < fallenPapers.length; fpi++) {
    const fp = fallenPapers[fpi];
    if (fp.t < 1) {
      fp.t = Math.min(1, fp.t + dt / 1.6);
      if (fp.t > 0) {
        const fe = fp.t;
        fp.mesh.position.set(
          fp.from.x + (fp.to.x - fp.from.x) * fe,
          fp.from.y + (fp.to.y - fp.from.y) * fe,
          fp.from.z + (fp.to.z - fp.from.z) * fe
        );
        fp.mesh.rotation.x = -0.6 + (-Math.PI / 2 + 0.6) * fe;
        fp.mesh.rotation.z = fp.ang + (1 - fe) * 2.0;
      }
    }
  }
  // Telas piscando, relógio e LEDs do rack
  for (let j = 0; j < screenMats.length; j++) {
    const bb = 0.93 + Math.sin(t * 1.4 + j * 1.9) * 0.07;
    screenMats[j].color.setScalar(REDUCED_MOTION ? 1 : bb);
  }
  // Relógio de parede com a hora real (do servidor, não do ciclo local).
  const _d = new Date(agoraSrv);
  const _h = _d.getHours() % 12, _m = _d.getMinutes(), _s = _d.getSeconds();
  if (clockHour) clockHour.rotation.z = -((_h + _m / 60) / 12) * Math.PI * 2;
  if (clockMin) clockMin.rotation.z = -((_m + _s / 60) / 60) * Math.PI * 2;
  if (clockSec) clockSec.rotation.z = -(_s / 60) * Math.PI * 2;
  if (!REDUCED_MOTION) {
    for (let ri = 0; ri < rackBlinkers.length; ri++) {
      const rb = rackBlinkers[ri];
      rb.mesh.visible = Math.sin(t * rb.speed + rb.phase) > rb.cut;
    }
  }
  // Câmera: desliza até a visão escolhida, com o balanço suave de sempre.
  // Depois que o usuário arrasta ou dá zoom, a câmera livre dele assume —
  // até ele trocar de visão nos botões. Passeando de uma sala para a outra,
  // a sala troca sozinha (atualizarSalaPeloAlvo) e a câmera livre continua,
  // sem travar e sem mudar de direção.
  if (freeCam.active) atualizarSalaPeloAlvo();
  const vw = VIEWS[state.salaAtual] || VIEWS.principal;
  const freeHere = freeCam.active;
  const effTgt = freeHere ? freeCam.tgt : new THREE.Vector3(vw.tgt[0], vw.tgt[1], vw.tgt[2]);
  let desired;
  if (freeHere) {
    const dirF = freeCam.dir || new THREE.Vector3(vw.pos[0] - vw.tgt[0], vw.pos[1] - vw.tgt[1], vw.pos[2] - vw.tgt[2]).normalize();
    // dirF pode ser o próprio freeCam.dir: nunca mutá-lo no lugar, senão a
    // direção é multiplicada de novo a cada frame e a câmera explode para
    // fora do plano far (tela preta). Clonar antes de escalar.
    desired = freeCam.tgt.clone().add(dirF.clone().multiplyScalar(freeCam.dist * camScale));
  } else {
    desired = new THREE.Vector3(
      vw.tgt[0] + (vw.pos[0] - vw.tgt[0]) * camScale,
      vw.tgt[1] + (vw.pos[1] - vw.tgt[1]) * camScale,
      vw.tgt[2] + (vw.pos[2] - vw.tgt[2]) * camScale
    );
    if (!REDUCED_MOTION) {
      desired.x += Math.sin(t * 0.12) * 0.4 * camScale;
      desired.y += Math.sin(t * 0.09) * 0.15;
    }
  }
  const kp = REDUCED_MOTION ? 1 : 1 - Math.exp(-dt * (freeHere ? 14 : 2.8));
  camera.position.lerp(desired, kp);
  curTgt.lerp(effTgt, kp);
  camera.lookAt(curTgt);
  renderer.render(scene, camera);
}

/* ================= Clique na cena (raycast; funciona no toque) ================= */
const raycaster = typeof THREE !== 'undefined' ? new THREE.Raycaster() : null;

function acharClicavel(obj) {
  let o = obj;
  while (o) {
    if (o.userData && o.userData.tipo) return o.userData;
    o = o.parent;
  }
  return null;
}

/* O que há sob o ponto (x, y) da tela — usado pelo clique e pelo cursor. */
function pickNaTela(clientX, clientY) {
  if (!raycaster || !state.usuario || !scene || !camera) return null;
  const rect = $('cena').getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera({ x: nx, y: ny }, camera);
  const hits = raycaster.intersectObjects(scene.children, true);
  for (const hit of hits) {
    const alvo = acharClicavel(hit.object);
    if (alvo) return alvo;
  }
  return null;
}

/* Câmera livre (todas as salas): arrastar passeia pela sala e rodinha/pinça
   dá zoom, para ver as mesas de perto. Parte do enquadramento da visão atual. */
function ensureFree() {
  if (!freeCam.active) {
    freeCam.active = true;
    const vw = VIEWS[state.salaAtual] || VIEWS.principal;
    freeCam.tgt = new THREE.Vector3(vw.tgt[0], vw.tgt[1], vw.tgt[2]);
    freeCam.dist = Math.hypot(vw.pos[0] - vw.tgt[0], vw.pos[1] - vw.tgt[1], vw.pos[2] - vw.tgt[2]);
    // A direção de visão é fixada quando a câmera livre começa: ao passear
    // de uma sala para a outra ela não muda, então a vista não dá um salto
    // quando a sala troca automaticamente.
    freeCam.dir = new THREE.Vector3(vw.pos[0] - vw.tgt[0], vw.pos[1] - vw.tgt[1], vw.pos[2] - vw.tgt[2]).normalize();
  }
}
function clampFree() {
  // Limites do prédio inteiro (sala principal + Sala dos Setores + Sala de
  // Reunião ao norte + Praça ao sul). O z mínimo depende de x: a Sala de
  // Reunião só existe na ala leste (x > 12.4).
  freeCam.tgt.x = Math.max(-13.5, Math.min(42.2, freeCam.tgt.x));
  const zMin = freeCam.tgt.x > 12.4 ? -19.2 : -9.9;
  freeCam.tgt.z = Math.max(zMin, Math.min(24, freeCam.tgt.z));
  freeCam.tgt.y = 0.2;
  freeCam.dist = Math.max(5.5, Math.min(60, freeCam.dist));
}
function panBy(dxPx, dyPx) {
  ensureFree();
  const rect = $('cena').getBoundingClientRect();
  // Quantos metros de mundo cabem em 1 pixel na distância atual
  const wpp = (2 * freeCam.dist * camScale * Math.tan(camera.fov * Math.PI / 360)) / Math.max(rect.height, 1);
  const fwd = new THREE.Vector3();
  camera.getWorldDirection(fwd);
  fwd.y = 0;
  if (fwd.lengthSq() < 0.0001) return;
  fwd.normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
  freeCam.tgt.addScaledVector(right, -dxPx * wpp);
  freeCam.tgt.addScaledVector(fwd, dyPx * wpp);
  clampFree();
}
function endPtr(e) {
  if (!activePtrs[e.pointerId]) return;
  delete activePtrs[e.pointerId];
  pinchDist = 0;
  if (Object.keys(activePtrs).length > 0) return;
  const wasDrag = dragMoved;
  dragMoved = false;
  if (wasDrag || e.type === 'pointercancel') return;
  // Clique de verdade (quase sem movimento): abre a mesa/bonequinho
  aoClicarCena(e);
}

let abrirMesaTimer = null;
function aoClicarCena(e) {
  const alvo = pickNaTela(e.clientX, e.clientY);
  if (!alvo) return;
  if (alvo.tipo === 'reuniao') {
    // Mesa de reunião: abre a conversa daquela mesa (se houver uma ativa).
    const r = (state.reunioes || []).find((x) => x.mesa_reuniao === alvo.mesa);
    if (r) abrirReuniao(r.id);
    else mostrarToast('Mesa ' + alvo.mesa + ' livre no momento.');
    return;
  }
  if (alvo.tipo === 'personagem') {
    const b = bonecos[alvo.chave];
    if (b) reagir(b);
    if (!b || b.pedestre || b.usuario) return; // pedestres e usuários só reagem
    clearTimeout(abrirMesaTimer);
    if (b.reuniao) {
      // Agente em reunião: reação primeiro, diálogo da reunião depois.
      abrirMesaTimer = setTimeout(() => abrirReuniao(b.reuniao.pedidoId), 1500);
      return;
    }
    abrirMesaTimer = setTimeout(() => abrirMesa(alvo.chave), 1500); // reação primeiro, diálogo depois
  } else if (alvo.tipo === 'mesa') {
    abrirMesa(alvo.chave); // clicar na mesa abre só o diálogo, sem reação
  }
}

function reagir(b) {
  const status = b.statusAtual || '';
  const tipo = status === 'aguardando' ? 'assustado' : status === 'precisa_de_voce' ? 'alegria' : 'opa';
  const texto = status === 'aguardando' ? 'OI, diga, o que foi?' : status === 'precisa_de_voce' ? 'OBA!' : 'OPA!';
  b.reagindo = { tipo, t0: clock ? clock.elapsedTime : 0 };
  const balao = $('balao');
  balao.textContent = texto;
  balao.hidden = false;
  balaoAlvo = b;
  clearTimeout(balaoTimer);
  balaoTimer = setTimeout(() => { balao.hidden = true; balaoAlvo = null; }, 1600);
}

function projetarNaTela(pos, alturaExtra) {
  const v = new THREE.Vector3(pos.x, pos.y + alturaExtra, pos.z).project(camera);
  const wrap = $('cena-wrap');
  return { x: (v.x * 0.5 + 0.5) * wrap.clientWidth, y: (-v.y * 0.5 + 0.5) * wrap.clientHeight, visivel: v.z < 1 };
}
function posicionarBalao() {
  if (!balaoAlvo) return;
  const p = projetarNaTela(balaoAlvo.grupo.position, 2.35);
  const balao = $('balao');
  balao.style.left = p.x + 'px';
  balao.style.top = p.y + 'px';
  balao.hidden = !p.visivel;
}
function posicionarZz() {
  const zz = $('zz');
  if (!zzAlvo || (balaoAlvo === zzAlvo)) { zz.hidden = true; return; }
  const p = projetarNaTela(zzAlvo.grupo.position, 2.35);
  zz.style.left = p.x + 'px';
  zz.style.top = p.y + 'px';
  zz.hidden = !p.visivel;
}

/* ================= Sujeira + limpeza (estado do servidor) ================= */
/* O nível de sujeira e o faxineiro vivem no SERVIDOR (GET /api/estado-
   escritorio): todas as sessões veem o mesmo nível e o mesmo faxineiro no
   mesmo ponto do percurso, derivados dos carimbos. Nada em localStorage. */
let sujeiraNivel = 0;
let faxinaAtiva = null; // {b, rota, iniciadaMs, duracaoS, nivelInicial, velocidade, bocaAsp}

function nivelSujeiraEm(snap, agoraMs) {
  if (snap.limpeza) {
    const ini = Date.parse(snap.limpeza.iniciada_em);
    if (isNaN(ini)) return snap.limpeza.nivel_inicial || 0;
    const dec = Math.max(0, (agoraMs - ini) / 1000);
    const prog = snap.limpeza.duracao_s > 0 ? Math.min(1, dec / snap.limpeza.duracao_s) : 1;
    return Math.max(0, (snap.limpeza.nivel_inicial || 0) * (1 - prog));
  }
  const ult = Date.parse(snap.sujeira_ultima_limpeza);
  if (isNaN(ult)) return snap.sujeira_nivel || 0;
  return Math.min(100, ((agoraMs - ult) / 60000) / DIRT_MIN_PARA_CHEIO * 100);
}

async function carregarEstadoEscritorio() {
  if (state._estadoCarregando) return;
  state._estadoCarregando = true;
  try {
    const r = await api('/api/estado-escritorio');
    if (r.ok && r.data) {
      state.estadoEscritorio = Object.assign({}, r.data, { recebidoEm: Date.now() });
      aplicarEstadoEscritorio();
    }
  } catch (e) { /* mantém o último estado; o próximo refresh tenta de novo */ }
  finally { state._estadoCarregando = false; }
}

function aplicarEstadoEscritorio() {
  const snap = state.estadoEscritorio;
  if (!snap) return;
  const agora = agoraServidorMs();
  sujeiraNivel = nivelSujeiraEm(snap, agora);
  aplicarSujeira();
  if (snap.limpeza) garantirFaxineiro(snap, agora);
  else if (faxinaAtiva) removerFaxineiro();
  state.limpando = !!snap.limpeza;
  $('btn-limpeza').disabled = !!snap.limpeza;
  $('limpeza-status').textContent = snap.limpeza
    ? 'A limpeza está aspirando o escritório...'
    : (sujeiraNivel < 1 ? 'Escritório limpo!' : '');
}

/* A cada 5 s: recalcula o nível a partir do snapshot (sem fetch). Se o
   nível bateu 100 sem faxina, busca o estado — o servidor inicia a faxina
   sozinha na leitura. */
function tickEstado() {
  if ($('app').hidden) return;
  const snap = state.estadoEscritorio;
  if (!snap) return;
  aplicarEstadoEscritorio();
  if (!snap.limpeza && sujeiraNivel >= 100) carregarEstadoEscritorio();
}

function aplicarSujeira() {
  manchas.forEach((m) => { m.mesh.material.opacity = (sujeiraNivel / 100) * 0.5; });
  const visiveis = Math.round((sujeiraNivel / 100) * papeis.length);
  papeis.forEach((p, i) => { p.visible = i < visiveis; p.material.opacity = 0.95; });
  const n = Math.round(sujeiraNivel);
  const preenchimento = $('medidor-preenchimento');
  preenchimento.style.width = n + '%';
  preenchimento.style.background = n < 50 ? 'oklch(0.62 0.16 150)' : n < 85 ? 'oklch(0.75 0.16 75)' : 'oklch(0.58 0.22 25)';
  $('medidor-barra-wrap').setAttribute('aria-valuenow', String(n));
  $('medidor-valor').textContent = 'Sujeira: ' + n + '%' +
    (n < 15 ? ' — limpo' : n < 50 ? ' — começando a sujar' : n < 85 ? ' — precisa de limpeza' : ' — muito sujo!');
}

async function chamarLimpeza() {
  if (state.limpando) return;
  $('btn-limpeza').disabled = true;
  $('limpeza-status').textContent = 'A limpeza está a caminho...';
  try {
    const r = await api('/api/limpeza/iniciar', { method: 'POST', body: {} });
    if (r.ok && r.data) {
      state.estadoEscritorio = Object.assign({}, r.data, { recebidoEm: Date.now() });
      aplicarEstadoEscritorio();
    }
  } catch (e) { /* o próximo refresh corrige o estado */ }
  finally { if (!state.limpando) $('btn-limpeza').disabled = false; }
}

function criarFaxineiro() {
  const b = criarBonequinho({ chave: 'limpeza', nome: 'Limpeza', cor: 0x78716c, pos: [-9, 0, 6] });
  b.grupo.position.set(-9, 0, 6);
  b.pernaE.rotation.x = 0; b.pernaD.rotation.x = 0;
  b.bracoE.rotation.x = -0.2; b.bracoD.rotation.x = -0.2;
  // Aspirador: corpo com rodinhas, mangueira, boca que oscila no chão e luzinha
  const aspirador = new THREE.Group();
  aspirador.add(cyl(0.16, 0.18, 0.35, std(0x37424e, 0.5), 0, 0.22, 0, 16));
  const rodaE = cyl(0.07, 0.07, 0.04, std(0x22262c, 0.6), -0.14, 0.07, 0.1, 10);
  rodaE.rotation.z = Math.PI / 2;
  aspirador.add(rodaE);
  const rodaD = cyl(0.07, 0.07, 0.04, std(0x22262c, 0.6), 0.14, 0.07, 0.1, 10);
  rodaD.rotation.z = Math.PI / 2;
  aspirador.add(rodaD);
  const boca = box(0.34, 0.06, 0.14, std(0x2b2f2a, 0.5), 0, 0.05, 0.42);
  aspirador.add(boca);
  const luzAsp = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe9a8 }));
  luzAsp.position.set(0, 0.12, 0.48);
  aspirador.add(luzAsp);
  const mangueira = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 8, 14, Math.PI * 0.9), std(0x22262c, 0.6));
  mangueira.position.set(0, 0.35, 0.28);
  mangueira.rotation.set(0.4, 0.5, 0.3);
  aspirador.add(mangueira);
  aspirador.position.set(0.45, 0, 0.55);
  b.grupo.add(aspirador);
  return { b, bocaAsp: boca };
}

function garantirFaxineiro(snap, agoraMs) {
  if (REDUCED_MOTION || faxinaAtiva) return;
  if (!snap.limpeza || !snap.limpeza.rota || !snap.limpeza.rota.length) return;
  const ini = Date.parse(snap.limpeza.iniciada_em);
  if (isNaN(ini)) return;
  const criado = criarFaxineiro();
  faxinaAtiva = {
    b: criado.b, bocaAsp: criado.bocaAsp,
    rota: snap.limpeza.rota, iniciadaMs: ini,
    duracaoS: snap.limpeza.duracao_s || 0,
    nivelInicial: snap.limpeza.nivel_inicial || 0,
    velocidade: snap.limpeza.velocidade || 1.6,
  };
}

function removerFaxineiro() {
  if (!faxinaAtiva) return;
  scene.remove(faxinaAtiva.b.grupo);
  faxinaAtiva = null;
}

/* Faxineiro guiado pelo carimbo do servidor: a posição é o ponto do
   percurso canônico (rota do snapshot) no instante atual. */
function atualizarFaxineiro(agoraMs, agoraS) {
  if (!faxinaAtiva) return;
  const f = faxinaAtiva;
  const dec = Math.max(0, (agoraMs - f.iniciadaMs) / 1000);
  const dist = dec * f.velocidade;
  const total = comprimentoRota(f.rota, false);
  if (dist >= total) {
    removerFaxineiro();
    carregarEstadoEscritorio(); // o servidor finaliza a faxina na leitura
    mostrarToast('Escritório limpo! A sujeira volta a acumular com o tempo.');
    return;
  }
  poseCaminhada(f.b, f.rota, dist, agoraS);
  if (f.bocaAsp) f.bocaAsp.rotation.y = Math.sin(agoraS * 6) * 0.35;
}

/* ================= Rotina do café (servidor) ================= */
async function carregarRotinaCafe() {
  try {
    const r = await api('/api/rotina-cafe');
    if (r.ok && r.data) state.rotinaCafe = Object.assign({}, r.data, { recebidoEm: Date.now() });
  } catch (e) { /* a rotina volta no próximo refresh (60 s) */ }
}

/* ================= Reuniões (Sala de Reunião) ================= */
async function carregarReunioes() {
  try {
    const r = await api('/api/reunioes');
    if (!r.ok) return;
    state.reunioes = extrairLista(r.data, 'reunioes');
    sincronizarReunioes();
    if (state.reuniaoAberta) preencherDialogoReuniao();
  } catch (e) { /* a lista volta no próximo refresh */ }
}

function sincronizarReunioes() {
  const ativas = new Map();
  (state.reunioes || []).forEach((r) => { if (r.mesa_reuniao) ativas.set(r.id, r); });
  // Reunião que sumiu da lista sem evento de encerramento (SSE fora):
  // a volta começa agora.
  Object.values(bonecos).forEach((b) => {
    if (b && b.reuniao && !ativas.has(b.reuniao.pedidoId) && !b.reuniao.vistoEm) {
      b.reuniao.vistoEm = new Date(agoraServidorMs()).toISOString();
    }
  });
  (state.reunioes || []).forEach((r) => {
    if (!r.mesa_reuniao) return; // aguardando mesa livre: o agente fica na mesa
    const agente = bonecos[r.mesa_id];
    if (agente && (!agente.reuniao || agente.reuniao.pedidoId !== r.id)) {
      agente.reuniao = { pedidoId: r.id, mesaReuniao: r.mesa_reuniao, criadoEm: r.criado_em, vistoEm: null, papel: 'agente' };
    }
    const usuario = bonecos['usuario-' + r.usuario_id];
    if (usuario && (!usuario.reuniao || usuario.reuniao.pedidoId !== r.id)) {
      usuario.reuniao = { pedidoId: r.id, mesaReuniao: r.mesa_reuniao, criadoEm: r.criado_em, vistoEm: null, papel: 'usuario' };
    }
  });
}

function registrarReuniaoEncerrada(dados) {
  const vistoEm = dados.visto_em || new Date(agoraServidorMs()).toISOString();
  Object.values(bonecos).forEach((b) => {
    if (b && b.reuniao && b.reuniao.pedidoId === dados.pedido_id && !b.reuniao.vistoEm) {
      b.reuniao.vistoEm = vistoEm;
    }
  });
}

function abrirReuniao(pedidoId) {
  state.reuniaoAberta = pedidoId;
  preencherDialogoReuniao();
  $('modal-reuniao').hidden = false;
}
function fecharReuniao() {
  $('modal-reuniao').hidden = true;
  state.reuniaoAberta = null;
}
function preencherDialogoReuniao() {
  const r = (state.reunioes || []).find((x) => x.id === state.reuniaoAberta);
  if (!r) {
    if (state.reuniaoAberta && !$('modal-reuniao').hidden) fecharReuniao();
    return;
  }
  $('reuniao-titulo').textContent = 'Sala de Reunião — Mesa ' + (r.mesa_reuniao || '—');
  $('reuniao-quem').textContent = (r.usuario_nome || 'Você') + ' com ' + (r.mesa_nome || 'o agente');
  $('reuniao-pedido').textContent = r.texto ? 'Pedido: ' + r.texto : 'Pedido enviado.';
  const resp = $('reuniao-resposta');
  if (r.resposta) { resp.textContent = 'Resposta: ' + r.resposta; resp.hidden = false; }
  else resp.hidden = true;
  const ag = $('reuniao-aguardando');
  if (!r.mesa_reuniao) {
    ag.textContent = r.agente_ocupado ? 'O agente está em outra reunião. Aguardando mesa livre...'
      : r.usuario_ocupado ? 'Você já está em outra reunião. Aguardando mesa livre...'
      : 'Aguardando mesa livre na Sala de Reunião...';
    ag.hidden = false;
  } else if (!r.resposta) {
    ag.textContent = 'O agente está a caminho da mesa. A resposta aparece aqui.';
    ag.hidden = false;
  } else ag.hidden = true;
  const podeEncerrar = state.usuario && (state.usuario.admin || r.usuario_id === state.usuario.id);
  $('btn-encerrar-reuniao').hidden = !podeEncerrar;
}
async function encerrarReuniao() {
  const id = state.reuniaoAberta;
  if (!id) return;
  try {
    const r = await api('/api/pedidos/' + encodeURIComponent(id) + '/visto', { method: 'POST', body: {} });
    if (r.ok) {
      fecharReuniao();
      carregarReunioes();
      mostrarToast('Conversa encerrada. O agente voltou para a mesa.');
    } else mostrarToast('Não foi possível encerrar a conversa.');
  } catch (e) { mostrarToast('Não foi possível encerrar a conversa.'); }
}

/* ================= Personagens dos usuários ================= */
async function carregarUsuariosCena() {
  try {
    const r = await api('/api/usuarios-cena');
    if (!r.ok) return;
    state.usuariosCena = extrairLista(r.data, 'usuarios');
    sincronizarUsuariosCena();
  } catch (e) { /* os personagens voltam no próximo refresh */ }
}
function sincronizarUsuariosCena() {
  if (!state.cenaPronta) return;
  const vistos = new Set();
  (state.usuariosCena || []).forEach((u, i) => {
    const chave = 'usuario-' + u.id;
    vistos.add(chave);
    let b = bonecos[chave];
    if (!b) {
      const nome = String(u.nome || 'Usuário').split(' ')[0];
      const seat = USER_REST_SEATS[i % USER_REST_SEATS.length];
      b = criarBonequinho({ chave, nome, cor: CORES_USUARIO[i % CORES_USUARIO.length], pos: [seat.x, 0, seat.z], usuario: true, indice: i });
      b.usuario = true;
      b.usuarioIndice = i;
      b.usuarioId = u.id;
      b.statusAtual = 'descansando';
      bonecos[chave] = b;
    }
    if (!b.reuniao) poseDescansoUsuario(b);
  });
  Object.keys(bonecos).forEach((k) => {
    if (k.startsWith('usuario-') && !vistos.has(k)) {
      scene.remove(bonecos[k].grupo);
      delete bonecos[k];
    }
  });
}

/* ================= Canal em tempo real (SSE) ================= */
function iniciarSSE() {
  if (state.sse) return;
  if (typeof EventSource === 'undefined') { iniciarFallbackSSE(); return; }
  let es;
  try { es = new EventSource('/api/pedidos/stream'); } catch (e) { iniciarFallbackSSE(); return; }
  state.sse = es;
  ['pedido_criado', 'pedido_respondido', 'mesa_atualizada', 'reuniao_atualizada', 'limpeza_iniciada', 'limpeza_concluida', 'usuarios_atualizados'].forEach((tipo) => {
    es.addEventListener(tipo, (ev) => {
      let dados = {};
      try { dados = JSON.parse(ev.data); } catch (e) { /* evento sem dados */ }
      aoEventoTempoReal(tipo, dados);
    });
  });
  es.onopen = () => { pararFallbackSSE(); };
  es.onerror = () => { iniciarFallbackSSE(); };
}
function pararSSE() {
  if (state.sse) { try { state.sse.close(); } catch (e) {} state.sse = null; }
  pararFallbackSSE();
}
function iniciarFallbackSSE() {
  if (state.sseFallback) return;
  state.sseFallback = setInterval(() => {
    carregarReunioes();
    if (state.mesaAberta) carregarPedidos();
    carregarMesas();
  }, 10000);
}
function pararFallbackSSE() {
  if (state.sseFallback) { clearInterval(state.sseFallback); state.sseFallback = null; }
}
/* Evento do servidor chegou: atualiza na hora o diálogo, a mesa de
   reunião (balão com a resposta) e os personagens — sem recarregar. */
function aoEventoTempoReal(tipo, dados) {
  if (tipo === 'limpeza_iniciada' || tipo === 'limpeza_concluida') {
    carregarEstadoEscritorio();
    return;
  }
  if (tipo === 'usuarios_atualizados') {
    if (!$('modal-admin').hidden) carregarUsuarios();
    carregarUsuariosCena();
    return;
  }
  if (tipo === 'mesa_atualizada') { carregarMesas(); return; }
  if (tipo === 'pedido_criado') {
    if (state.mesaAberta) carregarPedidos();
    carregarReunioes();
    return;
  }
  if (tipo === 'pedido_respondido') {
    carregarReunioes();
    if (state.mesaAberta) carregarPedidos();
    if (dados && dados.mesa_reuniao) {
      const agente = bonecos[dados.mesa_id];
      const resp = String(dados.resposta || '');
      if (agente && resp) {
        const balao = $('balao');
        balao.textContent = resp.length > 80 ? resp.slice(0, 77) + '…' : resp;
        balao.hidden = false;
        balaoAlvo = agente;
        clearTimeout(balaoTimer);
        balaoTimer = setTimeout(() => { balao.hidden = true; balaoAlvo = null; }, 5000);
      }
      mostrarToast('Resposta na Sala de Reunião — Mesa ' + dados.mesa_reuniao);
      if (state.reuniaoAberta === dados.id) preencherDialogoReuniao();
    }
    return;
  }
  if (tipo === 'reuniao_atualizada') {
    if (dados && dados.encerrada) registrarReuniaoEncerrada(dados);
    carregarReunioes();
    if (state.reuniaoAberta && dados && dados.pedido_id === state.reuniaoAberta) preencherDialogoReuniao();
    return;
  }
}

/* ================= Diálogo da mesa + pedidos ================= */
function dadosMesaAberta() {
  const chave = state.mesaAberta || '';
  if (chave.startsWith('extra:')) {
    const id = chave.slice(6);
    return state.mesasExtras.find((m) => String(idMesa(m) || nomeMesa(m, '')) === id) || null;
  }
  return state.mesaPorId[chave] || state.mesaPorChave[chave] || null;
}
function fixaMesaAberta() {
  const chave = state.mesaAberta || '';
  const fixa = MESAS_FIXAS.find((f) => f.chave === chave);
  if (fixa) return fixa;
  const m = dadosMesaAberta();
  return { chave, nome: nomeMesa(m, 'Mesa'), css: (m && m.cor) || '#64748b' };
}

function abrirMesa(chave) {
  state.mesaAberta = chave;
  preencherDialogoMesa();
  $('modal-mesa').hidden = false;
  $('pedido-ok').hidden = true;
  $('pedido-erro').hidden = true;
  carregarPedidos();
}
function fecharMesa() {
  $('modal-mesa').hidden = true;
  state.mesaAberta = null;
}
function preencherDialogoMesa() {
  const fixa = fixaMesaAberta();
  const m = dadosMesaAberta();
  const status = m ? statusMesa(m) : '';
  $('mesa-nome').textContent = nomeMesa(m, fixa.nome);
  $('mesa-status').textContent = status ? (STATUS_ROTULO[status] || status) : 'Carregando...';
  $('mesa-tarefa').textContent = m && tarefaMesa(m) ? tarefaMesa(m) : 'Sem tarefa atual informada.';
  const res = m ? resultadoMesa(m) : '';
  const dataRes = m ? formatarData(dataResultadoMesa(m)) : null;
  $('mesa-resultado').textContent = res ? res + (dataRes ? ' (' + dataRes + ')' : '') : 'Sem resultado registrado.';
  const relatorio = $('setor-relatorio');
  if (m && (m.tipo || '') === 'setor') {
    relatorio.hidden = false;
    $('setor-numeros').textContent =
      'Novas em novembro: ' + (m.novas_mes ?? 0) +
      ' • Abertas: ' + (m.abertas || 0) +
      ' • Atrasadas: ' + (m.atrasadas || 0) +
      ' • Total: ' + (m.total_ouvidorias || 0) + '.';
    $('setor-tendencia').textContent = textoTendencia(m);
    $('setor-alerta').hidden = !precisaAjudaSetor(m);
  } else {
    relatorio.hidden = true;
  }
  $('pedido-rotulo').textContent = 'Fale com a Mesa ' + nomeMesa(m, fixa.nome);
  const pode = m ? podePedirMesa(m, normalizar(fixa.chave) || normalizar(idMesa(m))) : true;
  $('pedido-sem-permissao').hidden = pode;
  $('pedido-texto').disabled = !pode;
  $('btn-enviar-pedido').disabled = !pode;
}

async function carregarPedidos() {
  const lista = $('lista-pedidos');
  lista.innerHTML = '<li class="carregando">Carregando...</li>';
  const m = dadosMesaAberta();
  if (!m) { lista.innerHTML = '<li>Sem dados desta mesa.</li>'; return; }
  const id = idMesa(m) || state.mesaAberta;
  try {
    const r = await api('/api/pedidos?mesa_id=' + encodeURIComponent(id));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const pedidos = extrairLista(r.data, 'pedidos');
    lista.innerHTML = '';
    if (!pedidos.length) { lista.innerHTML = '<li>Nenhum pedido ainda nesta mesa.</li>'; return; }
    pedidos.forEach((p) => {
      const li = document.createElement('li');
      const texto = p.texto || p.pedido || p.mensagem || p.conteudo || '';
      const status = p.status || '';
      const resposta = p.resposta || p.answer || '';
      const data = formatarData(p.criado_em || p.created_at || p.data || '');
      li.innerHTML = '<div></div>';
      li.firstChild.textContent = texto;
      const meta = document.createElement('small');
      meta.textContent = (status ? 'Status: ' + status : 'Status: enviado') + (data ? ' • ' + data : '');
      li.appendChild(document.createElement('br'));
      li.appendChild(meta);
      if (resposta) {
        const div = document.createElement('div');
        div.className = 'resposta';
        div.textContent = 'Resposta: ' + resposta;
        li.appendChild(div);
      }
      // Pedido de setor: mostra onde está a conversa na Sala de Reunião.
      if (m && (m.tipo || '') === 'setor' && !p.visto) {
        const linha = document.createElement('div');
        linha.className = 'pedido-reuniao';
        if (p.mesa_reuniao) {
          linha.textContent = 'Na Sala de Reunião — Mesa ' + p.mesa_reuniao + (resposta ? ' (respondido)' : '');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-secundario btn-mini';
          btn.textContent = 'Abrir reunião';
          btn.addEventListener('click', () => abrirReuniao(p.id));
          linha.appendChild(document.createTextNode(' '));
          linha.appendChild(btn);
        } else {
          linha.textContent = 'Aguardando mesa livre na Sala de Reunião...';
        }
        li.appendChild(linha);
      }
      lista.appendChild(li);
    });
  } catch (err) {
    lista.innerHTML = '<li class="erro">Não foi possível carregar seus pedidos.</li>';
  }
}

async function enviarPedido(e) {
  e.preventDefault();
  const texto = $('pedido-texto').value.trim();
  if (!texto) return;
  const m = dadosMesaAberta();
  const id = m ? (idMesa(m) || state.mesaAberta) : state.mesaAberta;
  $('pedido-erro').hidden = true;
  $('pedido-ok').hidden = true;
  $('btn-enviar-pedido').disabled = true;
  try {
    const r = await api('/api/mesas/' + encodeURIComponent(id) + '/pedidos', { method: 'POST', body: { texto } });
    if (!r.ok && r.status === 403) {
      $('pedido-sem-permissao').hidden = false;
      $('pedido-texto').disabled = true;
      $('btn-enviar-pedido').disabled = true;
      return;
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    $('pedido-texto').value = '';
    // Retorno breve imediato: só o reconhecimento — a resposta real do
    // subagente chega pela ponte do Muse em alguns minutos.
    if (m && (m.tipo || '') === 'setor') {
      $('pedido-ok').textContent = r.data && r.data.mesa_reuniao
        ? 'Recebido! O agente está a caminho da Sala de Reunião — Mesa ' + r.data.mesa_reuniao + '. A resposta aparece lá.'
        : 'Recebido! Aguardando uma mesa livre na Sala de Reunião — a resposta aparece lá.';
    } else {
      $('pedido-ok').textContent = 'Recebido! Já estou trabalhando nisso — a resposta chega em alguns minutos.';
    }
    $('pedido-ok').hidden = false;
    carregarPedidos();
    carregarMesas(); // a mesa vira "trabalhando" no backend e o bonequinho volta para a mesa
    carregarReunioes(); // pedido de setor ganha mesa de reunião (ou fica aguardando)
  } catch (err) {
    $('pedido-erro').textContent = 'Não foi possível enviar o pedido. Tente novamente.';
    $('pedido-erro').hidden = false;
  } finally {
    if (!$('pedido-texto').disabled) $('btn-enviar-pedido').disabled = false;
  }
}

/* ================= Painel de admin ================= */
function mesasParaPermissoes() {
  const fixas = MESAS_FIXAS.map((f) => ({ chave: f.chave, nome: f.nome, grupo: 'Mesas principais' }));
  const setores = (state.mesasSetor || []).map((m) => ({ chave: String(idMesa(m)), nome: nomeMesa(m, 'Setor'), grupo: 'Setores' }));
  return fixas.concat(setores);
}
/* Permissões agrupadas e recolhíveis: "Mesas principais" (4) e
   "Mesas de setor" (34), cada grupo com marcar/desmarcar todas.
   Mesas principais começam abertas; setores, recolhidas. */
function renderChecksPermissoes(container, perms) {
  container.innerHTML = '';
  const grupos = {};
  mesasParaPermissoes().forEach((f) => {
    (grupos[f.grupo] = grupos[f.grupo] || []).push(f);
  });
  Object.keys(grupos).forEach((nomeGrupo) => {
    const lista = grupos[nomeGrupo];
    const aberto = nomeGrupo === 'Mesas principais';
    const grupo = document.createElement('div');
    grupo.className = 'permissoes-grupo';
    const cab = document.createElement('div');
    cab.className = 'permissoes-grupo-cab';
    const btnExp = document.createElement('button');
    btnExp.type = 'button';
    btnExp.className = 'grupo-expansor';
    btnExp.setAttribute('aria-expanded', aberto ? 'true' : 'false');
    const corpo = document.createElement('div');
    corpo.className = 'permissoes-grupo-corpo';
    corpo.hidden = !aberto;
    const rotuloExp = () => (corpo.hidden ? '▸ ' : '▾ ') + nomeGrupo + ' (' + lista.length + ')';
    btnExp.textContent = rotuloExp();
    btnExp.addEventListener('click', () => {
      corpo.hidden = !corpo.hidden;
      btnExp.setAttribute('aria-expanded', corpo.hidden ? 'false' : 'true');
      btnExp.textContent = rotuloExp();
    });
    const btnTodas = document.createElement('button');
    btnTodas.type = 'button';
    btnTodas.className = 'btn btn-secundario btn-mini grupo-toggle';
    const rotuloTodas = () => {
      const cbs = [...corpo.querySelectorAll('input[type="checkbox"]')];
      return cbs.length && cbs.every((cb) => cb.checked) ? 'Desmarcar todas' : 'Marcar todas';
    };
    btnTodas.textContent = 'Marcar todas';
    btnTodas.addEventListener('click', () => {
      const cbs = [...corpo.querySelectorAll('input[type="checkbox"]')];
      const marcar = !cbs.every((cb) => cb.checked);
      cbs.forEach((cb) => { cb.checked = marcar; });
      btnTodas.textContent = rotuloTodas();
    });
    cab.appendChild(btnExp);
    cab.appendChild(btnTodas);
    grupo.appendChild(cab);
    lista.forEach((f) => {
      const lab = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = f.chave;
      cb.checked = !perms ? true : Array.isArray(perms)
        ? perms.some((p) => normalizar(typeof p === 'string' ? p : (p.id || p.slug || p.nome || '')) === f.chave)
        : !!perms[f.chave];
      cb.addEventListener('change', () => { btnTodas.textContent = rotuloTodas(); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(' ' + f.nome));
      corpo.appendChild(lab);
    });
    btnTodas.textContent = rotuloTodas();
    grupo.appendChild(corpo);
    container.appendChild(grupo);
  });
}

/* Resumo curto das mesas que o usuário pode acessar (a lista completa
   fica dentro do editor, por grupo). */
function textoPermissoes(u) {
  const perms = u.permissoes || u.permissao || u.mesas_permitidas;
  if (u.admin) return 'Administrador — acesso a todas as mesas';
  if (!perms) return 'não informadas';
  const nomes = mesasParaPermissoes().filter((f) => {
    if (Array.isArray(perms)) return perms.some((p) => normalizar(typeof p === 'string' ? p : (p.id || p.slug || p.nome || '')) === f.chave);
    return !!perms[f.chave];
  }).map((f) => f.nome);
  if (!nomes.length) return 'nenhuma mesa';
  const extras = nomes.length - 3;
  return nomes.length + (nomes.length === 1 ? ' mesa: ' : ' mesas: ') + nomes.slice(0, 3).join(', ') + (extras > 0 ? ' e mais ' + extras : '');
}

function mostrarErroAdmin(msg) {
  $('admin-erro').textContent = msg;
  $('admin-erro').hidden = false;
}
function detalheErroAdmin(r, padrao) {
  return (r.data && (r.data.detail || r.data.erro || r.data.message || r.data.error)) || padrao;
}

let adminUsuarios = []; // usuários carregados (para a busca não refazer a requisição)
let adminBusca = '';

async function carregarUsuarios() {
  const box = $('lista-usuarios');
  box.innerHTML = '<p class="carregando">Carregando...</p>';
  try {
    const r = await api('/api/admin/usuarios');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    adminUsuarios = extrairLista(r.data, 'usuarios');
    renderListaUsuarios();
    return adminUsuarios;
  } catch (err) {
    box.innerHTML = '<p class="erro">Não foi possível carregar os usuários.</p>';
    return [];
  }
}

function renderListaUsuarios() {
  const box = $('lista-usuarios');
  const busca = normalizar(adminBusca);
  const filtrados = adminUsuarios.filter((u) =>
    !busca || normalizar(u.nome || '').includes(busca) || normalizar(u.email || '').includes(busca));
  box.innerHTML = '';
  if (!adminUsuarios.length) { box.innerHTML = '<p>Nenhum usuário cadastrado.</p>'; return; }
  if (!filtrados.length) { box.innerHTML = '<p>Nenhum usuário encontrado para essa busca.</p>'; return; }
  filtrados.forEach((u) => box.appendChild(cartaoUsuario(u)));
}

function cartaoUsuario(u) {
  const ativo = u.ativo !== false;
  const card = document.createElement('article');
  card.className = 'usuario-cartao' + (ativo ? '' : ' usuario-desativado');
  if (u.id !== undefined && u.id !== null) card.dataset.usuarioId = String(u.id);
  const cab = document.createElement('div');
  cab.className = 'usuario-cab';
  const nomeEl = document.createElement('strong');
  nomeEl.className = 'usuario-nome';
  nomeEl.textContent = u.nome || u.name || '—';
  cab.appendChild(nomeEl);
  if (u.admin) {
    const s = document.createElement('span');
    s.className = 'selo selo-admin';
    s.textContent = 'Admin';
    cab.appendChild(s);
  }
  if (!ativo) {
    const s = document.createElement('span');
    s.className = 'selo selo-inativo';
    s.textContent = 'Desativado';
    cab.appendChild(s);
  }
  const emailEl = document.createElement('div');
  emailEl.className = 'usuario-email';
  emailEl.textContent = u.email || '—';
  const resumo = document.createElement('div');
  resumo.className = 'usuario-resumo';
  resumo.textContent = textoPermissoes(u);

  const acoes = document.createElement('div');
  acoes.className = 'usuario-acoes';
  const btnEditar = document.createElement('button');
  btnEditar.type = 'button';
  btnEditar.className = 'btn btn-secundario btn-mini';
  btnEditar.textContent = 'Editar permissões';
  const btnAtivo = document.createElement('button');
  btnAtivo.type = 'button';
  btnAtivo.className = 'btn btn-secundario btn-mini';
  btnAtivo.textContent = ativo ? 'Desativar' : 'Ativar';
  const btnExcluir = document.createElement('button');
  btnExcluir.type = 'button';
  btnExcluir.className = 'btn btn-perigo btn-mini';
  btnExcluir.textContent = 'Excluir';
  acoes.appendChild(btnEditar);
  acoes.appendChild(btnAtivo);
  acoes.appendChild(btnExcluir);

  // Editor expansível: permissões por grupo, salvar, reset de senha.
  const editor = document.createElement('div');
  editor.className = 'usuario-editor';
  editor.hidden = true;
  const checks = document.createElement('div');
  checks.className = 'permissoes-checks';
  renderChecksPermissoes(checks, u.permissoes || u.permissao || u.mesas_permitidas);
  const btnSalvar = document.createElement('button');
  btnSalvar.className = 'btn btn-primario';
  btnSalvar.type = 'button';
  btnSalvar.textContent = 'Salvar permissões';
  btnSalvar.addEventListener('click', async () => {
    const permissoes = {};
    checks.querySelectorAll('input[type="checkbox"]').forEach((cb) => { permissoes[cb.value] = cb.checked; });
    btnSalvar.disabled = true;
    const r2 = await api('/api/admin/usuarios/' + encodeURIComponent(u.id), { method: 'PATCH', body: { permissoes } });
    btnSalvar.disabled = false;
    if (r2.ok) { mostrarToast('Permissões atualizadas.'); carregarUsuarios(); }
    else mostrarErroAdmin(detalheErroAdmin(r2, 'Não foi possível salvar as permissões.'));
  });
  const resetLinha = document.createElement('div');
  resetLinha.className = 'reset-linha';
  const inputSenha = document.createElement('input');
  inputSenha.type = 'password'; inputSenha.placeholder = 'Nova senha (mín. 6)'; inputSenha.minLength = 6;
  inputSenha.setAttribute('aria-label', 'Nova senha para ' + (u.email || 'usuário'));
  const btnReset = document.createElement('button');
  btnReset.className = 'btn btn-secundario'; btnReset.type = 'button'; btnReset.textContent = 'Resetar senha';
  btnReset.addEventListener('click', async () => {
    const nova = inputSenha.value;
    if (!nova || nova.length < 6) { mostrarErroAdmin('A nova senha precisa ter ao menos 6 caracteres.'); return; }
    btnReset.disabled = true;
    const r3 = await api('/api/admin/usuarios/' + encodeURIComponent(u.id) + '/reset-senha', { method: 'POST', body: { nova_senha: nova } });
    btnReset.disabled = false;
    if (r3.ok) { mostrarToast('Senha resetada.'); inputSenha.value = ''; carregarUsuarios(); }
    else mostrarErroAdmin(detalheErroAdmin(r3, 'Não foi possível resetar a senha.'));
  });
  resetLinha.appendChild(inputSenha);
  resetLinha.appendChild(btnReset);
  editor.appendChild(checks);
  editor.appendChild(btnSalvar);
  editor.appendChild(resetLinha);

  btnEditar.addEventListener('click', () => {
    editor.hidden = !editor.hidden;
    btnEditar.textContent = editor.hidden ? 'Editar permissões' : 'Fechar edição';
  });
  btnAtivo.addEventListener('click', async () => {
    if (ativo && !confirm('Desativar o acesso de ' + (u.nome || u.email) + '?\nEle não vai mais conseguir entrar na Central.')) return;
    btnAtivo.disabled = true;
    const r = await api('/api/admin/usuarios/' + encodeURIComponent(u.id), { method: 'PATCH', body: { ativo: !ativo } });
    btnAtivo.disabled = false;
    if (r.ok) { mostrarToast(ativo ? 'Acesso desativado.' : 'Acesso ativado.'); carregarUsuarios(); }
    else mostrarErroAdmin(detalheErroAdmin(r, 'Não foi possível ' + (ativo ? 'desativar' : 'ativar') + ' o usuário.'));
  });
  btnExcluir.addEventListener('click', async () => {
    if (!confirm('Excluir ' + (u.nome || u.email) + '?\n\nO usuário some da lista. Se ele já tiver pedidos registrados, a exclusão é bloqueada — desative o acesso em vez disso.')) return;
    btnExcluir.disabled = true;
    const r = await api('/api/admin/usuarios/' + encodeURIComponent(u.id), { method: 'DELETE' });
    btnExcluir.disabled = false;
    if (r.ok) { mostrarToast('Usuário excluído.'); carregarUsuarios(); }
    else mostrarErroAdmin(detalheErroAdmin(r, 'Não foi possível excluir o usuário.'));
  });

  card.appendChild(cab);
  card.appendChild(emailEl);
  card.appendChild(resumo);
  card.appendChild(acoes);
  card.appendChild(editor);
  return card;
}

function abrirAdmin() {
  if (!state.usuario || !state.usuario.admin) return;
  $('admin-erro').hidden = true;
  $('criar-erro').hidden = true;
  $('criar-ok').hidden = true;
  adminBusca = '';
  $('admin-busca').value = '';
  $('modal-admin').hidden = false;
  renderChecksPermissoes($('novo-permissoes'), null);
  carregarUsuarios();
}

async function criarUsuario(e) {
  e.preventDefault();
  $('criar-erro').hidden = true;
  $('criar-ok').hidden = true;
  const permissoes = {};
  $('novo-permissoes').querySelectorAll('input[type="checkbox"]').forEach((cb) => { permissoes[cb.value] = cb.checked; });
  const corpo = {
    nome: $('novo-nome').value.trim(),
    email: $('novo-email').value.trim(),
    senha: $('novo-senha').value,
    admin: $('novo-admin').checked,
    permissoes,
  };
  try {
    const r = await api('/api/admin/usuarios', { method: 'POST', body: corpo });
    if (!r.ok) {
      const msg = (r.data && (r.data.erro || r.data.message || r.data.error)) || '';
      $('criar-erro').textContent = msg || 'Não foi possível criar o usuário. Verifique os dados.';
      $('criar-erro').hidden = false;
      return;
    }
    $('criar-ok').hidden = false;
    $('form-criar-usuario').reset();
    // reset() desmarca todos os checkboxes (eles nascem marcados por
    // propriedade, não por atributo): recria a lista de permissões para o
    // próximo usuário não nascer sem permissão nenhuma.
    renderChecksPermissoes($('novo-permissoes'), null);
    await carregarUsuarios();
    // O novo usuário aparece no topo da lista e é destacado (antes o modal
    // ficava rolado no formulário e parecia que nada tinha acontecido).
    const novoId = r.data && r.data.id;
    if (novoId !== undefined && novoId !== null) {
      const card = document.querySelector('[data-usuario-id="' + novoId + '"]');
      if (card) {
        card.scrollIntoView({ block: 'center' });
        card.classList.add('destaque');
      }
    }
  } catch (err) {
    $('criar-erro').textContent = 'Não foi possível conectar ao servidor.';
    $('criar-erro').hidden = false;
  }
}

/* ================= Inicialização ================= */
function init() {
  $('form-login').addEventListener('submit', fazerLogin);
  $('btn-sair').addEventListener('click', fazerLogout);
  $('btn-admin').addEventListener('click', abrirAdmin);
  $('admin-busca').addEventListener('input', (e) => { adminBusca = e.target.value; renderListaUsuarios(); });
  $('admin-fechar').addEventListener('click', () => { $('modal-admin').hidden = true; });
  $('mesa-fechar').addEventListener('click', fecharMesa);
  $('form-pedido').addEventListener('submit', enviarPedido);
  $('form-criar-usuario').addEventListener('submit', criarUsuario);
  $('btn-limpeza').addEventListener('click', chamarLimpeza);
  $('btn-sala-principal').addEventListener('click', () => irParaSala('principal'));
  $('btn-sala-setores').addEventListener('click', () => irParaSala('setores'));
  $('btn-sala-reuniao').addEventListener('click', () => irParaSala('reuniao'));
  $('btn-sala-praca').addEventListener('click', () => irParaSala('praca'));
  $('btn-sala-geral').addEventListener('click', () => irParaSala('geral'));
  $('reuniao-fechar').addEventListener('click', fecharReuniao);
  $('btn-encerrar-reuniao').addEventListener('click', encerrarReuniao);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { fecharMesa(); fecharReuniao(); $('modal-admin').hidden = true; }
  });
  $('modal-mesa').addEventListener('click', (e) => { if (e.target === $('modal-mesa')) fecharMesa(); });
  $('modal-admin').addEventListener('click', (e) => { if (e.target === $('modal-admin')) $('modal-admin').hidden = true; });
  $('modal-reuniao').addEventListener('click', (e) => { if (e.target === $('modal-reuniao')) fecharReuniao(); });

  // Telas ao vivo: refresh do estado compartilhado a cada 60 s + sujeira a cada 5 s.
  setInterval(() => {
    if (!state.usuario) return;
    carregarMesas();
    carregarEstadoEscritorio();
    carregarUsuariosCena();
    carregarReunioes();
    carregarRotinaCafe();
  }, 60000);
  setInterval(tickEstado, 5000);

  verificarSessao().then((ok) => {
    if (!ok) { $('tela-login').hidden = false; $('app').hidden = true; }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
