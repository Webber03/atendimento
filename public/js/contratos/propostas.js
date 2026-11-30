// Contratos › Propostas digitadas: um contrato por linha ou agrupado por operação.

const Propostas = {
  iniciado: false,
  modo: 'lista',           // 'lista' | 'grupo'
  filtros: { fase: '', status_id: '', busca: '', periodo: 'mes', campo_data: 'subida', de: '', ate: '', closer_id: '', banco_id: '', canal_id: '' },
  pagina: 1,
  porPagina: 50,
  dados: null,
  listas: null,
  consultores: [],
  selecionados: new Map(), // contratoId -> operacaoId
  abertos: new Set(),      // operações expandidas no modo agrupado
  ultimoPedido: 0
};

function ppEsc(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function ppMoeda(v) {
  if (v === null || v === undefined || v === '') return '—';
  return 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function ppData(v, comHora) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d)) return '';
  return comHora
    ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function ppPodeMover() {
  const u = typeof getUser === 'function' ? getUser() : null;
  return !!u && ['admin', 'operacional'].includes(u.role);
}
// Tipo sempre visível; embaixo o nº do contrato (port) ou da proposta no banco
function ppCelTipo(c) {
  const num = c.numero_contrato ? `nº ${ppEsc(c.numero_contrato)}` : c.numero_proposta ? `proposta ${ppEsc(c.numero_proposta)}` : '';
  return `<span role="cell" class="pp-tipo"><strong>${ppEsc(c.tipo || '—')}</strong>${num ? `<small>${num}</small>` : ''}</span>`;
}
function ppStatusClasse(nome) {
  return nome === 'PAGO' ? 'pp-st pp-st-pago' : nome === 'CANCELADO' ? 'pp-st pp-st-cancelado' : 'pp-st';
}
function ppDatasPeriodo(p) {
  const hoje = new Date();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (p === 'mes') return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: iso(hoje) };
  if (p === 'hoje') return { de: iso(hoje), ate: iso(hoje) };
  if (p === 'ontem') { const d = new Date(hoje); d.setDate(d.getDate() - 1); return { de: iso(d), ate: iso(d) }; }
  if (p === '7dias') { const d = new Date(hoje); d.setDate(d.getDate() - 6); return { de: iso(d), ate: iso(hoje) }; }
  if (p === 'custom') return { de: Propostas.filtros.de || '', ate: Propostas.filtros.ate || '' };
  return { de: '', ate: '' };
}

function ppQuery(extra = {}) {
  const f = Propostas.filtros;
  const { de, ate } = ppDatasPeriodo(f.periodo);
  const p = new URLSearchParams();
  const add = (k, v) => { if (v !== '' && v != null) p.set(k, v); };
  add('fase', f.fase); add('status_id', f.status_id); add('busca', f.busca.trim());
  add('de', de); add('ate', ate); add('closer_id', f.closer_id);
  if (f.campo_data === 'liberacao') p.set('campo_data', 'liberacao'); add('banco_id', f.banco_id); add('canal_id', f.canal_id);
  add('pagina', Propostas.pagina); add('por_pagina', Propostas.porPagina);
  if (Propostas.modo === 'grupo') p.set('agrupar', '1');
  Object.entries(extra).forEach(([k, v]) => p.set(k, v));
  return p.toString();
}

async function carregarPropostas() {
  if (!Propostas.iniciado) await ppIniciar();
  const pedido = ++Propostas.ultimoPedido;
  const alvo = document.getElementById('pp-conteudo');
  alvo.setAttribute('aria-busy', 'true');
  try {
    const res = await fetchWithAuth('/api/contratos/propostas?' + ppQuery());
    const dados = await res.json();
    if (pedido !== Propostas.ultimoPedido) return;
    if (!res.ok) throw new Error(dados.error || 'Erro ao carregar.');
    Propostas.dados = dados;
    ppRender();
  } catch (err) {
    alvo.innerHTML = `<p class="pp-vazio">Não foi possível carregar: ${ppEsc(err.message)} <button type="button" class="btn btn-secondary pp-btn-sm" onclick="carregarPropostas()">Tentar de novo</button></p>`;
  } finally {
    alvo.removeAttribute('aria-busy');
  }
}

async function ppIniciar() {
  Propostas.iniciado = true;
  try {
    const [listas, consultores] = await Promise.all([
      fetchWithAuth('/api/contratos/listas').then(r => r.json()),
      fetchWithAuth('/api/contratos/consultores').then(r => r.json())
    ]);
    Propostas.listas = listas;
    Propostas.consultores = Array.isArray(consultores) ? consultores : [];
  } catch (_) { Propostas.listas = { fases: [], status: [], banco: [] }; }

  const selConsultor = document.getElementById('pp-consultor');
  selConsultor.innerHTML = '<option value="">Todos os consultores</option>' +
    Propostas.consultores.map(c => `<option value="${c.id}">${ppEsc(c.nome)}</option>`).join('');
  const u = typeof getUser === 'function' ? getUser() : null;
  if (u && u.role === 'closer') selConsultor.closest('.pp-campo').hidden = true;
  const selBanco = document.getElementById('pp-banco');
  selBanco.innerHTML = '<option value="">Todos os bancos</option>' +
    (Propostas.listas.banco || []).filter(b => b.ativo).map(b => `<option value="${b.id}">${ppEsc(b.nome)}</option>`).join('');
  const selCanal = document.getElementById('pp-canal');
  selCanal.innerHTML = '<option value="">Todos os canais</option>' +
    (Propostas.listas.canais || []).map(c => `<option value="${c.id}">${ppEsc(c.nome)}</option>`).join('');

  let tempo = null;
  document.getElementById('pp-busca').addEventListener('input', e => {
    clearTimeout(tempo);
    tempo = setTimeout(() => { Propostas.filtros.busca = e.target.value; Propostas.pagina = 1; carregarPropostas(); }, 350);
  });
  const datas = document.getElementById('pp-datas');
  const hoje = new Date();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  document.getElementById('pp-de').value = iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  document.getElementById('pp-ate').value = iso(hoje);
  document.getElementById('pp-periodo').addEventListener('change', e => {
    datas.hidden = e.target.value !== 'custom';
    if (!datas.hidden) { Propostas.filtros.de = document.getElementById('pp-de').value; Propostas.filtros.ate = document.getElementById('pp-ate').value; }
  });
  ['pp-de', 'pp-ate'].forEach(id => document.getElementById(id).addEventListener('change', e => {
    Propostas.filtros[id === 'pp-de' ? 'de' : 'ate'] = e.target.value; Propostas.pagina = 1; carregarPropostas();
  }));
  [['pp-campo-data', 'campo_data'], ['pp-periodo', 'periodo'], ['pp-consultor', 'closer_id'], ['pp-banco', 'banco_id'], ['pp-canal', 'canal_id']].forEach(([id, k]) => {
    document.getElementById(id).addEventListener('change', e => { Propostas.filtros[k] = e.target.value; Propostas.pagina = 1; carregarPropostas(); });
  });
  document.getElementById('pp-por-pagina').addEventListener('change', e => { Propostas.porPagina = Number(e.target.value); Propostas.pagina = 1; carregarPropostas(); });
  document.getElementById('pp-modos').addEventListener('click', e => {
    const b = e.target.closest('[data-modo]');
    if (!b || b.dataset.modo === Propostas.modo) return;
    Propostas.modo = b.dataset.modo; Propostas.pagina = 1;
    document.querySelectorAll('#pp-modos [data-modo]').forEach(x => x.setAttribute('aria-pressed', x.dataset.modo === Propostas.modo ? 'true' : 'false'));
    carregarPropostas();
  });
  document.getElementById('pp-exportar').addEventListener('click', ppExportar);
  // Seletor de colunas da esteira
  const btnCol = document.getElementById('pp-colunas');
  const painelCol = document.getElementById('pp-colunas-painel');
  const fecharCol = () => { painelCol.hidden = true; btnCol.setAttribute('aria-expanded', 'false'); };
  btnCol.addEventListener('click', e => {
    e.stopPropagation();
    const abrir = painelCol.hidden;
    if (abrir) ppRenderSeletorColunas();
    painelCol.hidden = !abrir; btnCol.setAttribute('aria-expanded', String(abrir));
  });
  painelCol.addEventListener('click', e => {
    e.stopPropagation();
    if (e.target.closest('[data-acao="colunas-padrao"]')) { ppSalvarColunas(null); ppRenderSeletorColunas(); if (Propostas.modo === 'lista' && Propostas.dados) ppRender(); }
  });
  painelCol.addEventListener('change', () => {
    const ks = [...painelCol.querySelectorAll('input:checked')].map(i => i.value);
    if (!ks.length) { ppRenderSeletorColunas(); return; } // pelo menos uma coluna
    ppSalvarColunas(ks);
    painelCol.querySelector('.pp-colunas-rodape span').textContent = `${ks.length} de ${PP_COLUNAS.length} colunas`;
    if (Propostas.modo === 'lista' && Propostas.dados) ppRender();
  });
  document.addEventListener('click', e => { if (!painelCol.hidden && !e.target.closest('#pp-colunas-painel')) fecharCol(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !painelCol.hidden) { fecharCol(); btnCol.focus(); } });
  // Subida avulsa: closer (no próprio nome), supervisor, Operacional e Admin
  const btnSubir = document.getElementById('pp-subir');
  if (u && ['closer', 'supervisor', 'admin', 'operacional'].includes(u.role) && typeof abrirNovaOperacaoAvulsa === 'function') {
    btnSubir.style.display = '';
    btnSubir.addEventListener('click', () => abrirNovaOperacaoAvulsa({ aoSalvar: () => { Propostas.pagina = 1; carregarPropostas(); } }));
  }
  document.getElementById('pp-filtros-fase').addEventListener('click', e => {
    const b = e.target.closest('[data-fase]');
    if (b) { Propostas.filtros.fase = b.dataset.fase; Propostas.filtros.status_id = ''; Propostas.pagina = 1; carregarPropostas(); return; }
    const s = e.target.closest('[data-status]');
    if (s) { Propostas.filtros.status_id = s.dataset.status; Propostas.pagina = 1; carregarPropostas(); }
  });
  document.getElementById('pp-conteudo').addEventListener('click', ppCliqueConteudo);
  document.getElementById('pp-conteudo').addEventListener('change', ppMudouSelecao);
  document.getElementById('pp-lote').addEventListener('click', e => {
    if (e.target.closest('[data-acao="limpar"]')) { Propostas.selecionados.clear(); ppRender(); }
    if (e.target.closest('[data-acao="atualizar"]')) ppAtualizarSelecionados();
  });
}

function ppRender() {
  const d = Propostas.dados;
  const wrapCol = document.querySelector('.pp-colunas-wrap'); if (wrapCol) wrapCol.hidden = Propostas.modo !== 'lista';
  const fases = Propostas.listas.fases || [];
  const f = Propostas.filtros;
  const totalTodas = Object.values(d.contagem_fases || {}).reduce((a, b) => a + b, 0);
  const chip = (chave, nome, n) => `<button type="button" class="pp-chip" data-fase="${chave}" aria-pressed="${f.fase === chave}">${ppEsc(nome)} · ${n}</button>`;
  let html = `<div class="pp-chips" role="group" aria-label="Filtrar por fase">${chip('', 'Todas as fases', totalTodas)}${fases.map(x => chip(x.chave, x.nome, d.contagem_fases[x.chave] || 0)).join('')}</div>`;
  if (f.fase) {
    const sts = (Propostas.listas.status || []).filter(s => s.fase === f.fase && (s.ativo || d.contagem_status[s.id]));
    html += `<div class="pp-chips pp-chips-sub" role="group" aria-label="Status da fase">
      <button type="button" class="pp-chip pp-chip-sub" data-status="" aria-pressed="${!f.status_id}">Todos desta fase</button>
      ${sts.map(s => `<button type="button" class="pp-chip pp-chip-sub" data-status="${s.id}" aria-pressed="${String(f.status_id) === String(s.id)}"><i class="st-ponto"${stCorAttr(s.cor)} aria-hidden="true"></i>${ppEsc(s.nome)} · ${d.contagem_status[s.id] || 0}</button>`).join('')}
    </div>`;
  }
  document.getElementById('pp-filtros-fase').innerHTML = html;

  const alvo = document.getElementById('pp-conteudo');
  const vazio = Propostas.modo === 'grupo' ? !d.operacoes.length : !d.linhas.length;
  if (vazio) {
    const temFiltro = f.fase || f.status_id || f.busca || f.closer_id || f.banco_id || f.canal_id;
    alvo.innerHTML = `<p class="pp-vazio">${temFiltro ? 'Nenhum contrato com esses filtros.' : f.campo_data === 'liberacao' ? 'Nenhum contrato liberado (pago) neste período.' : 'Nenhum contrato digitado neste período.'}${f.periodo !== 'todos' ? ' <button type="button" class="pp-link" data-acao="todo-periodo">Ver todo o período</button>' : ''}</p>`;
  } else {
    alvo.innerHTML = Propostas.modo === 'grupo' ? ppHtmlGrupo(d) : ppHtmlLista(d);
  }

  const total = d.total || 0;
  const ini = total ? (d.pagina - 1) * d.por_pagina + 1 : 0;
  const fim = Math.min(d.pagina * d.por_pagina, total);
  const paginas = Math.max(1, Math.ceil(total / d.por_pagina));
  const rotulo = Propostas.modo === 'grupo' ? 'operações' : 'contratos';
  document.getElementById('pp-rodape-info').textContent = `${ini}–${fim} de ${total} ${rotulo}` +
    (Propostas.modo === 'lista' && d.valor_liberado_total ? ` · valor liberado no filtro: ${ppMoeda(d.valor_liberado_total)}` : '');
  document.getElementById('pp-pagina').textContent = `Página ${d.pagina} de ${paginas}`;
  document.getElementById('pp-ant').disabled = d.pagina <= 1;
  document.getElementById('pp-prox').disabled = d.pagina >= paginas;
  ppRenderLote();
  if (window.lucide) lucide.createIcons();
}

// ---------------------------------------------------------------------------
// Colunas da esteira: cada usuário escolhe o que ver (fica salvo neste navegador)
// ---------------------------------------------------------------------------
const PP_COL_CHAVE = 'lf.propostas.colunas';
const ppTxt = v => (v === null || v === undefined || v === '' ? '<span class="pp-vazio-cel">—</span>' : ppEsc(v));
const ppDataCurta = v => (v ? ppData(String(v).slice(0, 10) + 'T12:00:00') : '<span class="pp-vazio-cel">—</span>');
const PP_COLUNAS = [
  { k: 'operacao', t: 'Operação', min: 112, w: 'minmax(112px, 0.9fr)', grupo: 'Operação',
    cel: l => `<span role="cell" class="pp-cliente"><button type="button" class="pp-link" data-abrir="${l.operacao_id}">${ppEsc(l.codigo)}</button><small>${ppData(l.operacao_em, true)} · ${ppEsc(l.produto || '')}${l.canal_venda ? ' · ' + ppEsc(l.canal_venda) : ''}</small></span>` },
  { k: 'digitado', t: 'Digitado em', min: 120, w: '120px', grupo: 'Operação', cel: l => `<span role="cell">${ppData(l.operacao_em, true)}</span>` },
  { k: 'convenio', t: 'Convênio', min: 90, w: 'minmax(90px, 0.8fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.produto)}</span>` },
  { k: 'canal', t: 'Canal de venda', min: 110, w: 'minmax(110px, 0.9fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.canal_venda)}</span>` },
  { k: 'tipo_venda', t: 'Tipo de venda', min: 90, w: '96px', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.tipo_venda)}</span>` },
  { k: 'consultor', t: 'Consultor', min: 90, w: 'minmax(90px, 0.9fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.consultor)}</span>` },
  { k: 'filial', t: 'Filial', min: 90, w: 'minmax(90px, 0.8fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.filial)}</span>` },
  { k: 'digitador', t: 'Digitador', min: 100, w: 'minmax(100px, 0.9fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.digitador)}</span>` },
  { k: 'parceiro', t: 'Parceiro', min: 100, w: 'minmax(100px, 0.9fr)', grupo: 'Operação', cel: l => `<span role="cell">${ppTxt(l.parceiro)}</span>` },
  { k: 'cliente', t: 'Cliente', min: 120, w: 'minmax(120px, 1.3fr)', grupo: 'Cliente',
    cel: l => `<span role="cell" class="pp-cliente"><strong>${ppEsc(l.cliente)}</strong><small>${ppEsc(typeof formatCpf === 'function' ? formatCpf(l.cpf) : l.cpf)}</small></span>` },
  { k: 'cpf', t: 'CPF', min: 118, w: '118px', grupo: 'Cliente', cel: l => `<span role="cell" class="pp-tab">${ppEsc(typeof formatCpf === 'function' ? formatCpf(l.cpf) : l.cpf)}</span>` },
  { k: 'telefone', t: 'Telefone', min: 118, w: '118px', grupo: 'Cliente', cel: l => `<span role="cell" class="pp-tab">${ppTxt(l.telefone)}</span>` },
  { k: 'tipo', t: 'Tipo', min: 110, w: 'minmax(110px, 1fr)', grupo: 'Contrato', cel: l => ppCelTipo(l) },
  { k: 'tabela', t: 'Tabela', min: 100, w: 'minmax(100px, 0.9fr)', grupo: 'Contrato', cel: l => `<span role="cell">${ppTxt(l.tabela)}</span>` },
  { k: 'banco', t: 'Banco', min: 90, w: 'minmax(90px, 0.9fr)', grupo: 'Contrato', cel: l => `<span role="cell">${ppTxt(l.banco)}</span>` },
  { k: 'n_contrato', t: 'Nº contrato', min: 110, w: '120px', grupo: 'Contrato', cel: l => `<span role="cell" class="pp-tab">${ppTxt(l.numero_contrato)}</span>` },
  { k: 'n_proposta', t: 'Nº proposta', min: 110, w: '120px', grupo: 'Contrato', cel: l => `<span role="cell" class="pp-tab">${ppTxt(l.numero_proposta)}</span>` },
  { k: 'status', t: 'Status', min: 170, w: 'minmax(170px, 1.2fr)', grupo: 'Contrato',
    cel: l => `<span role="cell"><span class="${ppStatusClasse(l.status)}"${stCorAttr(l.status_cor)}>${ppEsc(l.status)}</span>${l.data_liberacao ? ` <small class="pp-liberado">em ${ppData(String(l.data_liberacao).slice(0, 10) + 'T12:00:00')}</small>` : ''}</span>` },
  { k: 'obs', t: 'Observação', min: 100, w: 'minmax(100px, 1.4fr)', grupo: 'Contrato',
    cel: l => `<span role="cell" class="pp-obs"${l.ultima_obs ? ` title="${ppEsc(l.ultima_obs)}"` : ''}>${ppTxt(l.ultima_obs)}</span>` },
  { k: 'data_lib', t: 'Data liberação', min: 100, w: '104px', grupo: 'Contrato', cel: l => `<span role="cell">${ppDataCurta(l.data_liberacao)}</span>` },
  { k: 'parcela', t: 'Parcela', min: 86, w: '88px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${l.parcela != null ? ppMoeda(l.parcela) : '—'}</span>` },
  { k: 'prazo', t: 'Prazo', min: 60, w: '64px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${ppTxt(l.prazo)}</span>` },
  { k: 'prazo_rest', t: 'Prazo rest.', min: 72, w: '76px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${ppTxt(l.prazo_restante)}</span>` },
  { k: 'taxa', t: 'Taxa', min: 60, w: '64px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${l.taxa != null ? ppEsc(String(Number(l.taxa)).replace('.', ',')) : '—'}</span>` },
  { k: 'saldo', t: 'Saldo devedor', min: 110, w: '112px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${l.saldo_devedor != null ? ppMoeda(l.saldo_devedor) : '—'}</span>` },
  { k: 'liberado', t: 'Valor liberado', min: 110, w: '112px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${l.valor_liberado != null ? ppMoeda(l.valor_liberado) : '—'}</span>` },
  { k: 'saldo_lib', t: 'Saldo / liberado', min: 104, w: '108px', num: true, grupo: 'Valores', cel: l => `<span role="cell" class="pp-num">${l.tipo === 'PORTABILIDADE' ? ppMoeda(l.saldo_devedor) : ppMoeda(l.valor_liberado)}</span>` }
];
const PP_COL_PADRAO = ['operacao', 'cliente', 'tipo', 'banco', 'consultor', 'status', 'obs', 'parcela', 'saldo_lib'];
// Ordem na esteira (parecida com a do ProGestor), independente da ordem em que foram marcadas
const PP_COL_ORDEM = ['operacao', 'digitado', 'n_proposta', 'cliente', 'cpf', 'telefone', 'convenio', 'tipo', 'tabela', 'consultor', 'filial', 'digitador',
  'parceiro', 'status', 'obs', 'banco', 'n_contrato', 'parcela', 'prazo', 'prazo_rest', 'taxa', 'saldo', 'liberado', 'saldo_lib', 'data_lib', 'canal', 'tipo_venda'];

function ppColunasEscolhidas() {
  let salvas = null;
  try { salvas = JSON.parse(localStorage.getItem(PP_COL_CHAVE) || 'null'); } catch (_) { salvas = null; }
  const ks = Array.isArray(salvas) && salvas.length ? salvas : PP_COL_PADRAO;
  const ordem = k => PP_COL_ORDEM.indexOf(k);
  let cols = PP_COLUNAS.filter(c => ks.includes(c.k));
  if (!cols.length) cols = PP_COLUNAS.filter(c => PP_COL_PADRAO.includes(c.k));
  return cols.sort((a, b) => ordem(a.k) - ordem(b.k));
}
function ppSalvarColunas(ks) {
  try { if (ks) localStorage.setItem(PP_COL_CHAVE, JSON.stringify(ks)); else localStorage.removeItem(PP_COL_CHAVE); } catch (_) {}
}

function ppRenderSeletorColunas() {
  const painel = document.getElementById('pp-colunas-painel');
  if (!painel) return;
  const marcadas = new Set(ppColunasEscolhidas().map(c => c.k));
  const grupos = [...new Set(PP_COLUNAS.map(c => c.grupo))];
  painel.innerHTML = `<div class="pp-colunas-grupos">${grupos.map(g => `<fieldset><legend>${g}</legend>${PP_COLUNAS.filter(c => c.grupo === g).map(c =>
    `<label class="pp-colunas-item"><input type="checkbox" value="${c.k}" ${marcadas.has(c.k) ? 'checked' : ''}> ${c.t}</label>`).join('')}</fieldset>`).join('')}</div>
    <div class="pp-colunas-rodape"><span>${marcadas.size} de ${PP_COLUNAS.length} colunas</span><button type="button" class="pp-link" data-acao="colunas-padrao">Voltar ao padrão</button></div>`;
}

function ppHtmlLista(d) {
  const mover = ppPodeMover();
  const cols = ppColunasEscolhidas();
  const idsPagina = d.linhas.map(l => l.id);
  const todos = idsPagina.length && idsPagina.every(i => Propostas.selecionados.has(i));
  const grade = (mover ? '32px ' : '') + cols.map(c => c.w).join(' ');
  const largura = (mover ? 32 : 0) + cols.reduce((t, c) => t + c.min, 0) + (cols.length - (mover ? 0 : 1)) * 10 + 28;
  return `<div class="pp-tabela pp-tabela-lista" role="table" aria-label="Contratos" style="--pp-cols:${grade};min-width:${Math.max(largura, 640)}px">
    <div class="pp-row pp-row-head" role="row">
      ${mover ? `<span role="columnheader"><label class="pp-check"><input type="checkbox" data-acao="todos" ${todos ? 'checked' : ''} aria-label="Selecionar todos os contratos da página"></label></span>` : ''}
      ${cols.map(c => `<span role="columnheader"${c.num ? ' class="pp-num"' : ''}>${c.t}</span>`).join('')}
    </div>
    ${d.linhas.map(l => {
      const sel = Propostas.selecionados.has(l.id);
      return `<div class="pp-row ${sel ? 'pp-sel' : ''}" role="row">
        ${mover ? `<span role="cell"><label class="pp-check"><input type="checkbox" data-contrato="${l.id}" data-op="${l.operacao_id}" ${sel ? 'checked' : ''} aria-label="Selecionar ${ppEsc(l.cliente)} · ${ppEsc(l.tipo || '')}"></label></span>` : ''}
        ${cols.map(c => c.cel(l)).join('')}
      </div>`;
    }).join('')}
  </div>`;
}

const PP_FORMATO = {
  unico: () => 'Contrato único',
  portabilidades: n => `${n} portabilidades`,
  port_refin: n => `${n - 1} port + refin`
};

function ppHtmlGrupo(d) {
  const mover = ppPodeMover();
  return `<div class="pp-tabela pp-tabela-grupo ${mover ? 'pp-com-check' : ''}" role="table" aria-label="Operações">
    <div class="pp-row pp-row-head" role="row">
      ${mover ? '<span role="columnheader"><span class="pp-sr">Selecionar</span></span>' : ''}
      <span role="columnheader"><span class="pp-sr">Expandir</span></span>
      <span role="columnheader">Cliente / operação</span><span role="columnheader">Consultor</span><span role="columnheader">Composição</span>
      <span role="columnheader">Contratos por status</span><span role="columnheader" class="pp-num">Valor liberado</span><span role="columnheader">Digitado em</span>
    </div>
    ${d.operacoes.map(op => {
      const aberto = Propostas.abertos.has(op.id);
      const marcados = op.contratos.filter(c => Propostas.selecionados.has(c.id)).length;
      const porStatus = {}; const corDe = {};
      op.contratos.forEach(c => { porStatus[c.status] = (porStatus[c.status] || 0) + 1; corDe[c.status] = c.status_cor; });
      const chips = Object.entries(porStatus).map(([s, n]) => `<span class="${ppStatusClasse(s)}"${stCorAttr(corDe[s])}>${n} ${ppEsc(s)}</span>`).join('');
      const filhos = aberto ? op.contratos.map(c => `<div class="pp-row pp-filho ${c.no_filtro ? '' : 'pp-fora'}" role="row">
          ${mover ? '<span role="cell"></span>' : ''}<span role="cell"></span>
          ${ppCelTipo(c)}
          <span role="cell"></span><span role="cell">${ppEsc(c.banco || '—')}</span>
          <span role="cell"><span class="${ppStatusClasse(c.status)}"${stCorAttr(c.status_cor)}>${ppEsc(c.status)}</span>${c.no_filtro ? '' : ' <small class="pp-fora-tag">fora do filtro</small>'}</span>
          <span role="cell" class="pp-num">${c.tipo === 'PORTABILIDADE' ? ppMoeda(c.saldo_devedor) : ppMoeda(c.valor_liberado)}</span><span role="cell"></span>
        </div>`).join('') : '';
      return `<div class="pp-row ${marcados ? 'pp-sel' : ''}" role="row">
          ${mover ? `<span role="cell"><label class="pp-check"><input type="checkbox" data-op-inteira="${op.id}" ${marcados === op.contratos.length ? 'checked' : ''} aria-label="Selecionar a operação de ${ppEsc(op.cliente)}"></label></span>` : ''}
          <span role="cell"><button type="button" class="pp-expandir" data-expandir="${op.id}" aria-expanded="${aberto}" aria-label="${aberto ? 'Recolher' : 'Expandir'} contratos de ${ppEsc(op.cliente)}"><i data-lucide="${aberto ? 'chevron-down' : 'chevron-right'}"></i></button></span>
          <span role="cell" class="pp-cliente"><button type="button" class="pp-link" data-abrir="${op.id}"><strong>${ppEsc(op.cliente)}</strong></button><small>${ppEsc(op.codigo)} · ${ppEsc(op.produto || '')}${op.canal_venda ? ' · ' + ppEsc(op.canal_venda) : ''}</small></span>
          <span role="cell">${ppEsc(op.consultor || '—')}</span>
          <span role="cell">${PP_FORMATO[op.formato] ? PP_FORMATO[op.formato](op.contratos.length) : ''}</span>
          <span role="cell" class="pp-chips-status">${chips}</span>
          <span role="cell" class="pp-num">${ppMoeda(op.valor_liberado)}</span>
          <span role="cell" class="pp-muted">${ppData(op.created_at)}</span>
        </div>${filhos}`;
    }).join('')}
  </div>`;
}

function ppCliqueConteudo(e) {
  const abrir = e.target.closest('[data-abrir]');
  if (abrir) {
    const id = Number(abrir.dataset.abrir);
    const seq = Propostas.modo === 'grupo'
      ? Propostas.dados.operacoes.map(o => o.id)
      : [...new Set(Propostas.dados.linhas.map(l => l.operacao_id))];
    abrirAtualizarOperacao(id, { sequencia: seq, aoMudar: carregarPropostas });
    return;
  }
  const exp = e.target.closest('[data-expandir]');
  if (exp) {
    const id = Number(exp.dataset.expandir);
    if (Propostas.abertos.has(id)) Propostas.abertos.delete(id); else Propostas.abertos.add(id);
    ppRender();
    return;
  }
  if (e.target.closest('[data-acao="todo-periodo"]')) {
    Propostas.filtros.periodo = 'todos';
    document.getElementById('pp-periodo').value = 'todos';
    document.getElementById('pp-datas').hidden = true;
    carregarPropostas();
  }
}

function ppMudouSelecao(e) {
  const t = e.target;
  if (t.dataset.acao === 'todos') {
    Propostas.dados.linhas.forEach(l => { if (t.checked) Propostas.selecionados.set(l.id, l.operacao_id); else Propostas.selecionados.delete(l.id); });
  } else if (t.dataset.contrato) {
    if (t.checked) Propostas.selecionados.set(Number(t.dataset.contrato), Number(t.dataset.op));
    else Propostas.selecionados.delete(Number(t.dataset.contrato));
  } else if (t.dataset.opInteira) {
    const op = Propostas.dados.operacoes.find(o => o.id === Number(t.dataset.opInteira));
    op.contratos.forEach(c => { if (t.checked) Propostas.selecionados.set(c.id, op.id); else Propostas.selecionados.delete(c.id); });
  } else return;
  ppRender();
}

function ppRenderLote() {
  const barra = document.getElementById('pp-lote');
  const n = Propostas.selecionados.size;
  if (!n || !ppPodeMover()) { barra.hidden = true; return; }
  const opsSel = new Set(Propostas.selecionados.values());
  barra.hidden = false;
  barra.innerHTML = `<span><strong>${n} contrato${n > 1 ? 's' : ''}</strong> de ${opsSel.size} operaç${opsSel.size > 1 ? 'ões' : 'ão'}</span>
    <button type="button" class="btn btn-primary pp-btn-sm" data-acao="atualizar">Atualizar operação${opsSel.size > 1 ? ' (uma por vez)' : ''}</button>
    <span class="pp-muted pp-lote-dica">Abre a atualização com estes contratos já marcados.</span>
    <button type="button" class="btn btn-secondary pp-btn-sm" data-acao="limpar">Limpar seleção</button>`;
}

function ppAtualizarSelecionados() {
  const porOp = new Map();
  Propostas.selecionados.forEach((op, contrato) => { if (!porOp.has(op)) porOp.set(op, []); porOp.get(op).push(contrato); });
  const seq = [...porOp.keys()];
  abrirAtualizarOperacao(seq[0], {
    sequencia: seq,
    preSelecionados: porOp,
    aoMudar: () => { Propostas.selecionados.clear(); carregarPropostas(); }
  });
}

function ppPagina(delta) {
  Propostas.pagina = Math.max(1, Propostas.pagina + delta);
  carregarPropostas();
}

async function ppExportar() {
  const btn = document.getElementById('pp-exportar');
  btn.disabled = true;
  try {
    const modo = Propostas.modo; Propostas.modo = 'lista';
    const q = ppQuery({ formato: 'csv' }); Propostas.modo = modo;
    const res = await fetchWithAuth('/api/contratos/propostas?' + q);
    if (!res.ok) throw new Error('Não foi possível exportar.');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `propostas-digitadas-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}
