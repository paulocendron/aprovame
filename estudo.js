// AprovaMe – "Meu estudo": plano do dia, treino, revisão de erros, pesquisa,
// habilidades e tutor de IA. Tudo roda no navegador, de graça:
//   • Questões reais do ENEM pela API aberta enem.dev
//   • Pesquisa na Wikipédia em português (API pública)
//   • Tutor de IA com a chave gratuita do Google AI Studio (Gemini), que fica
//     só no navegador da pessoa. Sem chave, o tutor funciona no modo básico.
// O index.html chama Estudo.render(ctx) e repassa os cliques com data-e.
(function () {
  'use strict';

  /* ---------- utilidades ---------- */
  const DIA = 864e5;
  const pad = n => String(n).padStart(2, '0');
  const isoDe = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const hoje = () => isoDe(Date.now());
  const somaDias = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return isoDe(new Date(y, m - 1, d + n)); };
  const ls = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  const rnd = a => a[Math.floor(Math.random() * a.length)];
  const INTERVALO = [0, 1, 3, 7, 15, 30];   // caixa da revisão -> dias até rever
  const LETRAS = 'ABCDE';

  // Disciplinas que têm questões reais do ENEM. A ordem das provas mudou em 2017:
  // até 2016, humanas 1–45, natureza 46–90, linguagens 91–135 (91–95 língua estrangeira);
  // de 2017 em diante, linguagens 1–45 (1–5 estrangeira), humanas 46–90, natureza 91–135. Matemática sempre 136–180.
  const ENEM = {
    'Língua Portuguesa': ['linguagens', 'Linguagens'],
    'Matemática': ['matematica', 'Matemática'],
    'Raciocínio Lógico': ['matematica', 'Matemática'],
    'Conhecimentos Gerais': ['ciencias-humanas', 'Ciências Humanas'],
    'Ciências': ['ciencias-natureza', 'Ciências da Natureza'],
  };
  function faixa(area, ano) {
    const novo = ano >= 2017;
    return { linguagens: novo ? [6, 45] : [96, 135], 'ciencias-humanas': novo ? [46, 90] : [1, 45], 'ciencias-natureza': novo ? [91, 135] : [46, 90], matematica: [136, 180] }[area];
  }

  let X;            // contexto vindo do index.html
  let ocupado = ''; // o que está carregando agora
  let erro = '';    // última mensagem de erro para mostrar

  const S = () => X.S();
  const esc = s => X.esc(s);
  function salvarERender() { X.save(); X.rerender(); }
  async function tarefa(nome, fn) {
    ocupado = nome; erro = ''; X.rerender();
    try { await fn(); } catch (e) { erro = e.message || String(e); }
    ocupado = ''; salvarERender();
  }

  // Texto com um pouco de markdown, sempre escapado antes
  function md(s) {
    return esc(s)
      .replace(/!\[[^\]]*\]\((https:\/\/[^)\s]+)\)/g, (m, u) => /broken-image/.test(u) ? '' : `<img src="${u}" alt="Imagem da questão" loading="lazy">`)
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/^#{1,4}\s*(.+)$/gm, '<b>$1</b>')
      .replace(/^\s*[-*•]\s+/gm, '• ')
      .replace(/\n/g, '<br>');
  }

  /* ---------- estado próprio dentro de S ---------- */
  function garantir() {
    const s = S();
    s.est ??= {};
    const e = s.est;
    e.aba ??= 'hoje'; e.disc ??= ''; e.niv ??= ''; e.modo ??= 'treino'; e.q ??= null; e.resp ??= null; e.expIA ??= null;
    e.rev ??= {}; e.extras ??= []; e.notas ??= []; e.chat ??= []; e.meta ??= 20;
    e.pq ??= { termo: '', res: [], art: null, ia: '' };
    e.planoIA ??= null; e.lidosHoje ??= {};
    return e;
  }

  /* ---------- tutor de IA (Gemini, chave gratuita) ---------- */
  const GEM = 'https://generativelanguage.googleapis.com/v1beta';
  const chave = () => ls('aprovame-ia');
  const temIA = () => !!chave();
  function erroIA(st, txt) {
    if (st === 429) return new Error('O limite gratuito da IA foi atingido por agora. Espere um minuto e tente de novo.');
    if (st === 400 && /api key/i.test(txt)) return new Error('A chave da IA não é válida. Confira na aba Tutor IA.');
    if (st === 403) return new Error('Esta chave não tem permissão. Gere uma nova no Google AI Studio.');
    return new Error(`A IA respondeu com erro ${st}. Tente de novo em instantes.`);
  }
  async function modelo() {
    const m = ls('aprovame-ia-modelo');
    if (m) return m;
    const r = await fetch(`${GEM}/models?pageSize=200`, { headers: { 'x-goog-api-key': chave() } });
    if (!r.ok) throw erroIA(r.status, await r.text());
    const nomes = ((await r.json()).models || [])
      .filter(x => (x.supportedGenerationMethods || []).includes('generateContent'))
      .map(x => x.name.replace(/^models\//, ''));
    const bons = nomes.filter(n => /flash/.test(n) && !/(preview|exp|image|tts|live|audio|thinking|lite|8b)/.test(n))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    const esc_ = nomes.includes('gemini-flash-latest') ? 'gemini-flash-latest' : bons[0] || nomes.find(n => /flash/.test(n)) || nomes[0];
    if (!esc_) throw new Error('Nenhum modelo de IA disponível para esta chave.');
    lsSet('aprovame-ia-modelo', esc_);
    return esc_;
  }
  async function gerar(sistema, msgs, json) {
    const m = await modelo();
    const body = {
      systemInstruction: { parts: [{ text: sistema }] },
      contents: msgs.map(x => ({ role: x.r === 'a' ? 'model' : 'user', parts: [{ text: x.t }] })),
      generationConfig: { temperature: json ? 0.7 : 0.5, ...(json ? { responseMimeType: 'application/json' } : {}) },
    };
    const r = await fetch(`${GEM}/models/${encodeURIComponent(m)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': chave() }, body: JSON.stringify(body),
    });
    if (!r.ok) { if (r.status === 404) lsSet('aprovame-ia-modelo', ''); throw erroIA(r.status, await r.text()); }
    const j = await r.json();
    const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
    if (!t) throw new Error('A IA não devolveu resposta. Tente reformular a pergunta.');
    return t;
  }
  function sistemaTutor() {
    const c = X.foco(), hb = habilidades().filter(h => h.n >= 3).sort((a, b) => a.nota - b.nota);
    return `Você é o Tutor AprovaMe, um professor particular paciente que ajuda brasileiros a estudar para concursos públicos.
Responda sempre em português do Brasil, de forma clara e didática, com exemplos e, quando fizer sentido, a base legal (lei, artigo, súmula).
Seja honesto: se não tiver certeza de algo, diga e sugira conferir na lei, no edital ou no material oficial. Não invente números de artigos.
Contexto do aluno: concurso foco "${c.org}" (área ${c.area}, ${c.vinculo.toLowerCase()}). Disciplinas mais comuns: ${c.disc.map(d => d[0]).join(', ')}.
${hb.length ? `Pontos fracos: ${hb.slice(0, 3).map(h => `${h.disc} (${h.nota}% de acerto)`).join(', ')}.` : 'O aluno ainda tem pouco histórico de questões.'}
Prefira respostas de até 250 palavras, a menos que o aluno peça mais. Use listas curtas quando ajudar.`;
  }
  const DESC_NIV = { 'Fácil': 'fácil (conceitos básicos e definições diretas)', 'Médio': 'médio (aplicação típica de prova, exige entender o conceito)', 'Difícil': 'difícil (casos práticos, exceções, pegadinhas e detalhes da lei ou da técnica)' };
  async function iaQuestoes(disc, tema, n, niv) {
    const c = X.foco();
    const pedido = `Crie ${n} questões inéditas de múltipla escolha, no estilo das bancas de concursos públicos brasileiros, de ${disc}${tema ? ` sobre "${tema}"` : ''}, adequadas a um concurso de ${c.org} (área ${c.area}).
Nível de dificuldade: ${niv ? DESC_NIV[niv] : 'uma fácil, uma média e uma difícil'}. Todas as questões devem ser estritamente de ${disc}.
Cada questão tem 5 alternativas e só uma correta. Varie a alternativa correta. A explicação deve dizer por que a correta está certa e por que as outras estão erradas, citando a base legal quando houver.
Responda somente com JSON neste formato: {"questoes":[{"enunciado":"...","alternativas":["...","...","...","...","..."],"correta":0,"nivel":"Fácil|Médio|Difícil","explicacao":"...","assunto":"..."}]}`;
    const t = await gerar('Você é um elaborador experiente de questões de concursos públicos no Brasil. Escreve em português do Brasil, com precisão técnica.', [{ r: 'u', t: pedido }], true);
    let j;
    try { j = JSON.parse(t.replace(/^```(json)?|```$/g, '').trim()); } catch (e) { throw new Error('A IA respondeu num formato inesperado. Tente de novo.'); }
    return (j.questoes || []).filter(q => Array.isArray(q.alternativas) && q.alternativas.length >= 4 && Number.isInteger(+q.correta) && +q.correta >= 0 && +q.correta < q.alternativas.length)
      .map((q, k) => ({ id: `ia:${Date.now()}:${k}`, disc, niv: niv || (NIVEIS.includes(q.nivel) ? q.nivel : 'Médio'), src: 'Criada pelo tutor de IA · confira no material oficial', en: String(q.enunciado || ''), ops: q.alternativas.slice(0, 5).map(String), ok: +q.correta, exp: String(q.explicacao || ''), tema: String(q.assunto || tema || '') }));
  }

  /* ---------- Wikipédia ---------- */
  const WP = 'https://pt.wikipedia.org/w/api.php?format=json&origin=*&';
  const limpa = s => String(s).replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  async function wpBusca(q) {
    const r = await fetch(WP + 'action=query&list=search&srlimit=6&srsearch=' + encodeURIComponent(q));
    if (!r.ok) throw new Error('A Wikipédia não respondeu agora.');
    return ((await r.json()).query?.search || []).map(x => ({ titulo: x.title, trecho: limpa(x.snippet) }));
  }
  async function wpTexto(t) {
    const r = await fetch(WP + 'action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&titles=' + encodeURIComponent(t));
    if (!r.ok) throw new Error('A Wikipédia não respondeu agora.');
    const p = Object.values((await r.json()).query?.pages || {})[0] || {};
    const titulo = p.title || t;
    return { titulo, texto: (p.extract || 'Sem texto disponível.').slice(0, 7000), url: 'https://pt.wikipedia.org/wiki/' + encodeURIComponent(titulo.replace(/ /g, '_')) };
  }

  /* ---------- questões ---------- */
  let _locais = null;
  function locais() {
    return _locais ??= (window.BANCO || []).map(q => ({ id: 'l:' + q.id, disc: q.disc, niv: q.niv, src: `Banco AprovaMe, ${q.est}`, en: q.en, ops: q.ops.slice(), ok: q.ok, exp: q.exp }));
  }
  const NIVEIS = ['Fácil', 'Médio', 'Difícil'];
  // Nível automático: acompanha o acerto recente na disciplina
  function nivelAuto(disc) {
    const hs = S().hist.filter(h => h.disc === disc).slice(-20);
    const acc = hs.length >= 5 ? hs.filter(h => h.ok).length / hs.length : 0.5;
    const p = acc < 0.5 ? [0.55, 0.35, 0.10] : acc < 0.75 ? [0.25, 0.5, 0.25] : [0.1, 0.35, 0.55];
    let r = Math.random();
    for (let i = 0; i < 3; i++) { r -= p[i]; if (r <= 0) return NIVEIS[i]; }
    return 'Médio';
  }
  const disponiveis = (disc, niv) => [...locais(), ...garantir().extras].filter(q => q.disc === disc && (!niv || q.niv === niv));
  let aviso = '';
  async function enemQ(disc) {
    const [chaveArea, area] = ENEM[disc];
    for (let k = 0; k < 6; k++) {
      const ano = 2010 + Math.floor(Math.random() * 14), [a, b] = faixa(chaveArea, ano), i = a + Math.floor(Math.random() * (b - a + 1));
      try {
        const r = await fetch(`https://api.enem.dev/v1/exams/${ano}/questions/${i}`);
        if (!r.ok) continue;
        const q = await r.json();
        if (q.discipline !== chaveArea || q.language || !Array.isArray(q.alternatives) || q.alternatives.length < 2) continue;
        const ok = q.alternatives.findIndex(x => x.isCorrect);
        if (ok < 0) continue;
        const okUrl = u => typeof u === 'string' && /^https:\/\//.test(u) && !/broken-image/.test(u);
        return {
          id: `enem:${ano}:${i}`, disc, src: `ENEM ${ano} · questão ${i} · ${area}`,
          ctx: String(q.context || '').slice(0, 4000), imgs: (q.files || []).filter(okUrl).slice(0, 3),
          en: String(q.alternativesIntroduction || ''), ops: q.alternatives.map(x => String(x.text || '')),
          opImg: q.alternatives.map(x => okUrl(x.file) ? x.file : ''), ok,
        };
      } catch (e) { /* tenta outra */ }
    }
    throw new Error('Não consegui buscar uma questão do ENEM agora. Verifique a internet e tente de novo.');
  }
  function discsFoco() {
    const c = X.foco();
    return [...new Set([...c.disc.map(d => d[0]), 'Língua Portuguesa', 'Raciocínio Lógico'])];
  }
  function pesoDe(disc) { const d = X.foco().disc.find(x => x[0] === disc); return d ? d[1] : 5; }
  async function proxima() {
    const e = garantir(), s = S();
    if (e.modo === 'revisao') {
      const due = pendentes();
      if (!due.length) { e.modo = 'treino'; } else { e.q = due[0].q; e.resp = null; e.expIA = null; return; }
    }
    aviso = '';
    const fixo = e.niv || '';                       // '' = nível automático
    const ultima = {};                              // id -> quando foi respondida pela última vez
    for (const h of s.hist) ultima[String(h.id)] = h.t;
    const temFonte = d => disponiveis(d, fixo).length || (!fixo && ENEM[d]) || temIA();

    // 1. Disciplina: a escolhida pela pessoa NUNCA é trocada por outra
    let disc = e.disc;
    if (!disc) {
      let lista = discsFoco().filter(temFonte);
      if (!lista.length) lista = [...new Set(locais().map(q => q.disc))].filter(temFonte);
      const st = X.stats();
      const pesos = lista.map(d => { const x = st[d]; const acc = x && x.n ? x.ok / x.n : 0.5; return pesoDe(d) * (1.4 - acc); });
      let r = Math.random() * pesos.reduce((a, b) => a + b, 0); disc = lista[0];
      for (let i = 0; i < lista.length; i++) { r -= pesos[i]; if (r <= 0) { disc = lista[i]; break; } }
    }
    // 2. Nível: o escolhido, ou o automático conforme o acerto recente
    const niv = fixo || nivelAuto(disc);
    const todas = disponiveis(disc, fixo);
    const ineditas = pool => pool.filter(q => !ultima[q.id]);
    let banco = ineditas(disponiveis(disc, niv));
    if (!banco.length && !fixo) banco = ineditas(todas);   // no automático, aceita outro nível
    // 3. Fonte: banco (questões ainda não respondidas), ENEM (só no nível automático) e IA
    const op = [...(banco.length ? ['banco', 'banco'] : []), ...(ENEM[disc] && !fixo ? ['enem'] : []), ...(temIA() ? ['ia'] : [])];
    const nomeNiv = fixo ? ` no nível ${fixo.toLowerCase()}` : '';
    let q;
    if (!op.length) {
      // Acabaram as inéditas: repete as da MESMA disciplina, começando pelas respondidas há mais tempo
      const rep = todas.slice().sort((a, b) => (ultima[a.id] || 0) - (ultima[b.id] || 0));
      if (!rep.length) throw new Error(`Ainda não há questões de ${disc}${nomeNiv} no banco do AprovaMe. ${temIA() ? 'Tente de novo para a IA criar uma.' : 'Ative o tutor IA gratuito para gerar questões dessa disciplina, ou escolha outro nível.'}`);
      q = rep[0];
      aviso = `Você já respondeu todas as ${rep.length} questões de ${disc}${nomeNiv} do banco. O robô está repetindo as mais antigas.${temIA() ? '' : ' Ative o tutor IA gratuito para receber questões novas sem limite.'}`;
    } else {
      const escolha = rnd(op);
      if (escolha === 'banco') q = rnd(banco);
      else if (escolha === 'enem') q = await enemQ(disc);
      else {
        const novas = await iaQuestoes(disc, '', 3, niv);
        if (!novas.length) throw new Error('A IA não conseguiu criar questões agora. Tente de novo.');
        q = novas[0]; e.extras.push(...novas.slice(1));
      }
    }
    e.extras = e.extras.slice(-150);
    e.q = q; e.resp = null; e.expIA = null;
  }
  const enxuta = q => ({ ...q, ctx: q.ctx ? q.ctx.slice(0, 3000) : q.ctx });
  function pendentes() {
    const e = garantir(), h = hoje();
    return Object.values(e.rev).filter(r => r.due <= h).sort((a, b) => a.due.localeCompare(b.due));
  }
  function responder(pk) {
    const e = garantir(), s = S(), q = e.q;
    if (!q || e.resp != null) return;
    e.resp = pk;
    const acertou = pk === q.ok;
    s.hist.push({ id: q.id, disc: q.disc, niv: q.niv || '', ok: acertou, t: Date.now(), src: String(q.id).split(':')[0] });
    if (s.hist.length > 5000) s.hist = s.hist.slice(-5000);
    const r = e.rev[q.id];
    if (!acertou) e.rev[q.id] = { box: 1, due: somaDias(hoje(), 1), q: enxuta(q), err: (r?.err || 0) + 1 };
    else if (r) { const b = r.box + 1; if (b > 5) delete e.rev[q.id]; else e.rev[q.id] = { ...r, box: b, due: somaDias(hoje(), INTERVALO[b]) }; }
    const ks = Object.keys(e.rev); if (ks.length > 300) for (const k of ks.slice(0, ks.length - 300)) delete e.rev[k];
  }

  /* ---------- habilidades ---------- */
  function habilidades() {
    const s = S(), por = {};
    for (const h of s.hist) (por[h.disc] ??= []).push(h);
    return Object.entries(por).map(([disc, hs]) => {
      const ult = hs.slice(-40), ok = ult.filter(h => h.ok).length;
      const nota = Math.round((ok + 1) / (ult.length + 2) * 100);
      return { disc, n: hs.length, ok: hs.filter(h => h.ok).length, nota, nivel: nivel(hs.length, nota) };
    }).sort((a, b) => b.n - a.n);
  }
  function nivel(n, nota) {
    if (n < 5) return 'Começando';
    if (nota < 50) return 'Iniciante';
    if (nota < 70) return 'Intermediário';
    if (nota < 85) return 'Avançado';
    return 'Domínio';
  }
  function sequencia() {
    const dias = new Set(S().hist.map(h => isoDe(h.t)));
    let d = hoje(), n = 0;
    if (!dias.has(d)) d = somaDias(d, -1);
    while (dias.has(d)) { n++; d = somaDias(d, -1); }
    return n;
  }
  const xp = () => S().hist.reduce((a, h) => a + (h.ok ? 10 : 2), 0);
  const nivelGeral = v => Math.floor(Math.sqrt(v / 60)) + 1;

  /* ---------- telas ---------- */
  const ABAS = [['hoje', 'Hoje'], ['treino', 'Treinar'], ['revisao', 'Revisar erros'], ['pesquisa', 'Pesquisar'], ['habilidades', 'Minhas habilidades'], ['tutor', 'Tutor IA']];

  function render(ctx) {
    X = ctx;
    const e = garantir(), el = document.querySelector('#estudo');
    const due = pendentes().length;
    const feitasHoje = S().hist.filter(h => isoDe(h.t) === hoje()).length;
    const pct = Math.min(100, Math.round(feitasHoje / e.meta * 100));
    const corpo = { hoje: vHoje, treino: vTreino, revisao: vRevisao, pesquisa: vPesquisa, habilidades: vHab, tutor: vTutor }[e.aba] || vHoje;
    el.innerHTML = `<div class="vh"><div><h1>Meu estudo</h1><p>Seu robô de estudo monta o dia, busca questões, revisa o que você errou e explica o que não ficou claro, sem sair do site.</p></div>${X.alvoSel('alvoE')}</div>
<div class="es-top"><div class="ring" style="--p:${pct}"><b>${feitasHoje}</b><small>de ${e.meta} hoje</small></div>
<div class="es-k"><div><small>Sequência</small><b>${sequencia()} ${sequencia() === 1 ? 'dia' : 'dias'}</b></div><div><small>Nível</small><b>${nivelGeral(xp())}</b></div><div><small>Para revisar</small><b>${due}</b></div><div><small>Tutor IA</small><b>${temIA() ? 'Ativo' : 'Modo básico'}</b></div></div></div>
<nav class="chips es-nav" aria-label="Partes do estudo">${ABAS.map(([k, t]) => `<button data-e="aba" data-v="${k}" class="${e.aba === k ? 'on' : ''}" aria-pressed="${e.aba === k}">${t}${k === 'revisao' && due ? ` <span class="dot" style="margin:0">${due}</span>` : ''}</button>`).join('')}</nav>
${erro ? `<div class="es-err" role="alert">${esc(erro)} <button class="btn" data-e="limpaerro">Fechar</button></div>` : ''}
${corpo()}`;
  }

  function vHoje() {
    const e = garantir(), s = S(), h = hoje();
    const hojeH = s.hist.filter(x => isoDe(x.t) === h);
    const st = X.stats();
    const ds = discsFoco().map(d => { const x = st[d]; return { d, acc: x && x.n ? x.ok / x.n : null, n: x ? x.n : 0, peso: pesoDe(d) }; })
      .sort((a, b) => b.peso * (1.2 - (a.acc ?? 0.5)) - a.peso * (1.2 - (b.acc ?? 0.5)));
    const [d1, d2] = [ds[0], ds[1] || ds[0]];
    const n1 = Math.ceil(e.meta * 0.5), n2 = Math.ceil(e.meta * 0.3);
    const feitas = d => hojeH.filter(x => x.disc === d).length;
    const due = pendentes().length, revHoje = hojeH.filter(x => e.rev[x.id] || x.src && 0).length;
    const leu = !!e.lidosHoje[h];
    const miss = [
      ...(due || revHoje ? [{ t: due ? `Revisar ${due} ${due === 1 ? 'questão que você errou' : 'questões que você errou'}` : 'Revisão do dia feita', p: due ? 0 : 1, b: ['revisar', '', 'Revisar agora'] }] : []),
      { t: `Resolver ${n1} questões de ${d1.d}`, p: Math.min(1, feitas(d1.d) / n1), b: ['treinar', d1.d, 'Começar'] },
      { t: `Resolver ${n2} questões de ${d2.d}`, p: Math.min(1, feitas(d2.d) / n2), b: ['treinar', d2.d, 'Começar'] },
      { t: `Ler um resumo de ${d1.d}`, p: leu ? 1 : 0, b: ['pesquisar', d1.d, 'Pesquisar'] },
      { t: `Completar a meta de ${e.meta} questões`, p: Math.min(1, hojeH.length / e.meta), b: ['treinar', '', 'Treinar'] },
    ];
    const fraco = habilidades().filter(x => x.n >= 5).sort((a, b) => a.nota - b.nota)[0];
    const dica = !s.hist.length ? 'Comece com um diagnóstico: responda 10 questões variadas. Assim eu descubro seus pontos fortes e fracos e monto os próximos dias.'
      : due ? `Você tem ${due} ${due === 1 ? 'questão' : 'questões'} para revisar. Revisar o que errou é o que mais aumenta a nota: comece por aí.`
      : fraco && fraco.nota < 60 ? `Seu ponto mais fraco agora é ${fraco.disc} (${fraco.nota}% de acerto). Leia um resumo do tema e depois resolva questões dele.`
      : hojeH.length >= e.meta ? 'Meta de hoje cumprida! Se ainda tiver energia, faça uma revisão rápida das anotações.'
      : `Continue de onde parou: faltam ${e.meta - hojeH.length} questões para a meta de hoje.`;
    return `<div class="two"><div class="box"><h2>Missões de hoje</h2><ul class="miss">${miss.map(m => `<li class="${m.p >= 1 ? 'feito' : ''}"><span class="ck">${m.p >= 1 ? '✓' : ''}</span><span><b>${esc(m.t)}</b><span class="bar"><em style="width:${Math.round(m.p * 100)}%"></em></span></span>${m.p >= 1 ? '' : `<button class="btn" data-e="${m.b[0]}" data-v="${esc(m.b[1])}">${m.b[2]}</button>`}</li>`).join('')}</ul>
<label class="es-meta">Meta diária <select id="es-meta">${[10, 20, 30, 50, 80].map(n => `<option value="${n}"${n === e.meta ? ' selected' : ''}>${n} questões</option>`).join('')}</select></label></div>
<div class="stack-gap"><div class="box f"><b class="t es-tt">Seu robô de estudo diz</b><p style="margin:8px 0 0">${esc(dica)}</p>
${temIA() ? `<button class="btn" data-e="planoia" style="margin-top:12px"${ocupado ? ' disabled' : ''}>${ocupado === 'planoia' ? 'Montando…' : 'Pedir um plano detalhado ao tutor IA'}</button>${e.planoIA && e.planoIA.dia === h ? `<div class="tutor" style="margin-top:12px">${md(e.planoIA.t)}</div>` : ''}` : `<p style="margin:10px 0 0"><button class="btn" data-e="aba" data-v="tutor">Ativar o tutor IA gratuito</button></p>`}</div>
<div class="box"><h3>Ordem de prioridade</h3><div class="hb" style="margin-top:12px">${ds.slice(0, 6).map((x, i) => `<span>${esc(x.d)}<br><small>peso ${x.peso} · ${x.acc == null ? 'sem histórico' : Math.round(x.acc * 100) + '% de acerto'}</small></span><span class="bar"><em style="width:${x.acc == null ? 4 : Math.max(4, x.acc * 100)}%;background:${X.COL[i % 8]}"></em></span><button class="btn" data-e="treinar" data-v="${esc(x.d)}">Treinar</button>`).join('')}</div></div></div></div>`;
  }

  function vQuestao(q) {
    const e = garantir(), a = e.resp;
    const ce = q.ops.length === 2 && q.ops[0] === 'Certo';
    const letra = i => ce ? q.ops[i][0] : LETRAS[i];
    const r = e.rev[q.id];
    return `<div class="qc"><div class="qh"><b>${esc(q.disc)}</b><span class="niv n-${q.niv ? NIVEIS.indexOf(q.niv) : 'x'}">${q.niv ? esc(q.niv) : 'Nível ENEM'}</span><span>${ce ? 'Certo ou errado' : 'Múltipla escolha'}</span><small>${esc(q.src)}</small>${r ? `<small>· revisão ${r.box} de 5</small>` : ''}</div>
<div class="qb">${q.ctx ? `<div class="ctx">${md(q.ctx)}</div>` : ''}${(q.imgs || []).map(u => `<img src="${esc(u)}" alt="Figura da questão" loading="lazy">`).join('')}
${q.en ? `<p class="en">${md(q.en)}</p>` : ''}
${q.ops.map((o, i) => { const cl = a != null ? (i === q.ok ? ' right' : i === a ? ' wrong' : '') : ''; return `<button class="op${cl}" data-e="resp" data-v="${i}"${a != null ? ' disabled' : ''}><i>${letra(i)}</i><span>${md(o)}${q.opImg && q.opImg[i] ? `<img src="${esc(q.opImg[i])}" alt="Alternativa ${letra(i)}" loading="lazy">` : ''}</span></button>`; }).join('')}
${a != null ? `<div class="row" style="justify-content:space-between;margin-top:6px"><span class="res ${a === q.ok ? 'ok' : 'no'}">${a === q.ok ? 'Você acertou' : `Resposta certa: ${letra(q.ok)}`}</span><button class="btn pri" data-e="prox"${ocupado ? ' disabled' : ''}>${ocupado === 'prox' ? 'Buscando…' : 'Próxima questão'}</button></div>
${a !== q.ok ? '<small>Ela foi para a sua lista de revisão: volta amanhã, depois em 3, 7, 15 e 30 dias.</small>' : ''}
<div class="tutor"><b class="t es-tt">Tutor AprovaMe</b>${q.exp ? `<p>${md(q.exp)}</p>` : ''}${e.expIA && e.expIA.id === q.id ? `<div style="margin-top:8px">${md(e.expIA.t)}</div>` : ''}
<div class="acts" style="margin-top:12px">${temIA() ? `<button class="btn" data-e="explica"${ocupado ? ' disabled' : ''}>${ocupado === 'explica' ? 'Explicando…' : q.exp ? 'Explicar com mais detalhes' : 'Explicar esta questão'}</button>` : q.exp ? '' : '<button class="btn" data-e="aba" data-v="tutor">Ative o tutor IA para receber a explicação</button>'}<button class="btn" data-e="pesquisar" data-v="${esc(q.tema || q.disc)}">Pesquisar o tema</button>${temIA() ? `<button class="btn" data-e="iaq" data-v="${esc(q.tema || '')}"${ocupado ? ' disabled' : ''}>${ocupado === 'iaq' ? 'Criando…' : 'Mais questões parecidas'}</button>` : ''}</div></div>`
      : `<button class="btn" data-e="prox" style="align-self:flex-start"${ocupado ? ' disabled' : ''}>${ocupado === 'prox' ? 'Buscando…' : 'Pular'}</button>`}
</div></div>`;
  }

  function vTreino() {
    const e = garantir();
    const ds = discsFoco();
    const extra = [...new Set([...locais().map(q => q.disc), ...Object.keys(ENEM)])].filter(d => !ds.includes(d)).sort();
    const hj = S().hist.filter(h => isoDe(h.t) === hoje()), ok = hj.filter(h => h.ok).length;
    if (!e.q && !ocupado && !erro) setTimeout(() => tarefa('prox', proxima), 0);
    // Quadro da disciplina escolhida: quantas questões há por nível e o acerto da pessoa em cada nível
    const d = e.disc, respondidas = new Set(S().hist.map(h => String(h.id)));
    const quadro = d ? NIVEIS.map(n => { const t = disponiveis(d, n); const hs = S().hist.filter(h => h.disc === d && h.niv === n); return { n, tot: t.length, ined: t.filter(q => !respondidas.has(q.id)).length, resp: hs.length, acc: hs.length ? Math.round(hs.filter(h => h.ok).length / hs.length * 100) : null }; }) : [];
    return `<div class="two"><div class="stack-gap">
<div class="ctl"><label>Disciplina <select id="es-disc"><option value="">Escolha automática do robô</option><optgroup label="Do seu concurso">${ds.map(x => `<option${e.disc === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</optgroup>${extra.length ? `<optgroup label="Outras">${extra.map(x => `<option${e.disc === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</optgroup>` : ''}</select></label>
<label>Nível <select id="es-niv"><option value="">Automático (acompanha seu acerto)</option>${NIVEIS.map(n => `<option${e.niv === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
${e.modo === 'revisao' ? '<span class="tag">Modo revisão</span><button class="btn" data-e="modotreino">Voltar ao treino</button>' : ''}</div>
${aviso && e.modo !== 'revisao' ? `<div class="es-err" role="status">${esc(aviso)}</div>` : ''}
${e.q ? vQuestao(e.q) : `<div class="empty">${ocupado ? 'Buscando uma questão para você…' : 'Toque em "Próxima questão" para começar.'}<br><button class="btn pri" data-e="prox" style="margin-top:12px"${ocupado ? ' disabled' : ''}>Próxima questão</button></div>`}</div>
<div class="stack-gap"><div class="box f"><h3>Hoje</h3><div class="big" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:12px"><div><small>Respondidas</small><b>${hj.length}</b></div><div><small>Acertos</small><b>${hj.length ? Math.round(ok / hj.length * 100) + '%' : '–'}</b></div></div></div>
${d ? `<div class="box"><h3>${esc(d)} por nível</h3><table style="margin-top:10px"><thead><tr><th>Nível</th><th>No banco</th><th>Inéditas</th><th>Seu acerto</th></tr></thead><tbody>${quadro.map(x => `<tr><td><span class="niv n-${NIVEIS.indexOf(x.n)}">${x.n}</span></td><td class="n">${x.tot}</td><td class="n">${x.ined}</td><td class="n">${x.acc == null ? '–' : x.acc + '%'}</td></tr>`).join('')}</tbody></table>
<small style="display:block;margin-top:8px">${ENEM[d] ? 'Esta disciplina também recebe questões reais do ENEM quando o nível está em Automático.' : 'O ENEM não tem esta disciplina.'} ${temIA() ? 'Com o tutor IA ativo, as questões novas não acabam.' : 'Com o tutor IA ativo, o robô cria questões novas sem limite.'}</small></div>` : ''}
<div class="box"><h3>De onde vêm as questões</h3><ul class="ad" style="margin-top:10px;font-size:15px">
<li class="y">${X.ICK}<span><b>ENEM</b>: provas reais de 2010 a 2023, para português, matemática, raciocínio, conhecimentos gerais e ciências</span></li>
<li class="${temIA() ? 'y' : 'no'}">${temIA() ? X.ICK : X.IX}<span><b>Tutor IA</b>: cria questões inéditas no estilo das bancas para qualquer disciplina${temIA() ? '' : ' (ative na aba Tutor IA)'}</span></li>
<li class="y">${X.ICK}<span><b>Banco do AprovaMe</b>: questões de exemplo com explicação</span></li></ul></div></div></div>`;
  }

  function vRevisao() {
    const e = garantir(), h = hoje();
    const todas = Object.values(e.rev).sort((a, b) => a.due.localeCompare(b.due));
    const due = todas.filter(r => r.due <= h);
    return `<div class="two"><div class="box"><div class="vh" style="margin-bottom:12px"><div><h2>Revisar o que você errou</h2><p>Cada erro volta amanhã. Se acertar, volta em 3, 7, 15 e 30 dias; na 5ª vez certa, sai da lista.</p></div>${due.length ? `<button class="btn pri" data-e="revisar">Revisar ${due.length} agora</button>` : ''}</div>
${todas.length ? `<ul class="rl">${todas.slice(0, 60).map(r => `<li><span><b>${esc(r.q.disc)}</b><small>${esc((r.q.en || r.q.ctx || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').slice(0, 140))}…</small></span><span class="${r.due <= h ? 'hot' : ''}">${r.due <= h ? 'hoje' : X.fdate(r.due)}</span><small>${r.box}/5</small></li>`).join('')}</ul>` : '<div class="empty">Nenhum erro para revisar ainda. Quando você errar uma questão, ela aparece aqui.</div>'}</div>
<div class="box f"><h3>Erros por disciplina</h3>${(() => { const c = {}; for (const r of todas) c[r.q.disc] = (c[r.q.disc] || 0) + 1; const l = Object.entries(c).sort((a, b) => b[1] - a[1]); const mx = l[0]?.[1] || 1; return l.length ? `<div class="hb" style="margin-top:12px">${l.map(([d, n]) => `<span>${esc(d)}</span><span class="bar"><em style="width:${n / mx * 100}%;background:var(--ac)"></em></span><b>${n}</b>`).join('')}</div>` : '<p style="color:var(--mu)">Sem erros registrados.</p>'; })()}</div></div>`;
  }

  function vPesquisa() {
    const e = garantir(), p = e.pq;
    return `<div class="two"><div class="stack-gap"><div class="box"><h2>Pesquisar um assunto</h2><p style="margin:6px 0 12px;color:var(--mu)">O robô busca na Wikipédia em português e traz o texto para cá. Com o tutor IA ativo, ele também resume e cria questões sobre o tema.</p>
<div class="search" style="margin:0;border:1px solid var(--ln)"><input id="pq-in" type="search" value="${esc(p.termo)}" placeholder="Ex.: princípio da legalidade, regência verbal, juros compostos"><button class="btn acc" data-e="buscar">Buscar</button></div>
${ocupado === 'buscar' ? '<p class="note" style="margin-top:12px">Buscando…</p>' : ''}
${p.res.length ? `<ul class="rl" style="margin-top:12px">${p.res.map(r => `<li><button class="lk" data-e="abrir" data-v="${esc(r.titulo)}"><b>${esc(r.titulo)}</b><small>${esc(r.trecho)}…</small></button></li>`).join('')}</ul>` : ''}</div>
${p.art ? `<article class="box art"><div class="vh" style="margin-bottom:8px"><h2>${esc(p.art.titulo)}</h2><small>Fonte: <a href="${esc(p.art.url)}" target="_blank" rel="noopener">Wikipédia</a></small></div>
<div class="acts" style="margin-bottom:12px"><button class="btn" data-e="nota">Salvar nas anotações</button>${temIA() ? `<button class="btn pri" data-e="simples"${ocupado ? ' disabled' : ''}>${ocupado === 'simples' ? 'Resumindo…' : 'Resumir para concurso'}</button><button class="btn" data-e="iaq" data-v="${esc(p.art.titulo)}"${ocupado ? ' disabled' : ''}>${ocupado === 'iaq' ? 'Criando…' : 'Criar questões sobre isto'}</button>` : ''}</div>
${p.ia ? `<div class="tutor" style="margin-bottom:14px"><b class="t es-tt">Resumo do tutor</b><div style="margin-top:6px">${md(p.ia)}</div></div>` : ''}
<div class="txt">${esc(p.art.texto).replace(/\n{2,}/g, '</p><p>').replace(/^/, '<p>').replace(/$/, '</p>')}</div></article>` : ''}</div>
<div class="box f"><h3>Minhas anotações</h3>${e.notas.length ? `<ul class="rl" style="margin-top:10px">${e.notas.slice().reverse().map(n => `<li><span><b>${esc(n.t)}</b><small>${esc(n.d)} · ${esc(n.texto.slice(0, 160))}…</small></span><button class="btn" data-e="vernota" data-v="${esc(n.id)}">Abrir</button><button class="btn" data-e="delnota" data-v="${esc(n.id)}" aria-label="Apagar anotação">Apagar</button></li>`).join('')}</ul>` : '<p style="color:var(--mu)">O que você salvar aparece aqui, para revisar quando quiser.</p>'}</div></div>`;
  }

  function radar(hb) {
    if (hb.length < 3) return '';
    const n = hb.length, R = 110, cx = 180, cy = 150;
    const pt = (i, v) => { const a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + R * v * Math.cos(a), cy + R * v * Math.sin(a)]; };
    const anel = v => hb.map((_, i) => pt(i, v).join(',')).join(' ');
    return `<svg viewBox="0 0 360 300" class="radar" role="img" aria-label="Radar de habilidades">
${[0.25, 0.5, 0.75, 1].map(v => `<polygon points="${anel(v)}" fill="none" stroke="var(--ln)"/>`).join('')}
<polygon points="${hb.map((h, i) => pt(i, h.n ? h.nota / 100 : 0.02).join(',')).join(' ')}" fill="color-mix(in srgb,var(--co) 25%,transparent)" stroke="var(--co)" stroke-width="2"/>
${hb.map((h, i) => { const [x, y] = pt(i, 1.18); const nome = h.disc.length > 18 ? h.disc.slice(0, 17) + '…' : h.disc; return `<text x="${x}" y="${y}" font-size="11" text-anchor="${x < cx - 5 ? 'end' : x > cx + 5 ? 'start' : 'middle'}" dominant-baseline="middle" fill="var(--mu)">${esc(nome)}</text>`; }).join('')}</svg>`;
  }

  function vHab() {
    const s = S(), c = X.foco(), hb = habilidades(), v = xp(), lv = nivelGeral(v), prox = 60 * lv * lv;
    const tot = s.hist.length, ok = s.hist.filter(h => h.ok).length;
    const foco = discsFoco().map(d => hb.find(h => h.disc === d) || { disc: d, n: 0, nota: 0, nivel: 'Começando' }).slice(0, 8);
    const dias = Array.from({ length: 14 }, (_, i) => somaDias(hoje(), i - 13));
    const porDia = dias.map(d => { const hs = s.hist.filter(h => isoDe(h.t) === d); return { d, n: hs.length, acc: hs.length ? hs.filter(h => h.ok).length / hs.length : null }; });
    const mx = Math.max(1, ...porDia.map(x => x.n));
    const pr = X.ready(c), corte = c.corte;
    const badges = [[tot >= 1, 'Primeira questão'], [tot >= 50, '50 questões'], [tot >= 200, '200 questões'], [sequencia() >= 3, '3 dias seguidos'], [sequencia() >= 7, '7 dias seguidos'], [hb.some(h => h.nivel === 'Domínio'), 'Domínio em uma disciplina'], [garantir().notas.length >= 5, '5 anotações'], [pr >= corte, 'Na nota de corte']];
    return `<div class="big" style="margin-bottom:22px"><div><small>Questões respondidas</small><b>${X.nf(tot)}</b></div><div><small>Acerto geral</small><b>${tot ? Math.round(ok / tot * 100) + '%' : '–'}</b></div><div><small>Nível ${lv}</small><b>${X.nf(v)} XP</b><span class="bar" style="margin-top:6px"><em style="width:${Math.min(100, (v - 60 * (lv - 1) ** 2) / (prox - 60 * (lv - 1) ** 2) * 100)}%"></em></span></div><div><small>Prontidão para ${esc(c.org.split(' - ')[0])}</small><b style="color:${pr >= corte ? 'var(--ok)' : 'var(--ac)'}">${pr} / ${corte}</b></div></div>
<div class="two"><div class="box"><h2>Suas habilidades</h2><p style="margin:6px 0 0;color:var(--mu)">Baseadas nas suas últimas 40 respostas de cada disciplina.</p>${radar(foco)}
<div class="hb" style="margin-top:8px">${(hb.length ? hb : foco).map(h => `<span>${esc(h.disc)}<br><small>${h.nivel} · ${h.n} respondidas</small></span><span class="bar"><em style="width:${h.n ? h.nota : 0}%;background:${!h.n ? 'var(--ln)' : h.nota >= 70 ? 'var(--ok)' : h.nota >= 50 ? 'var(--co)' : 'var(--ac)'}"></em></span><b>${h.n ? h.nota + '%' : '–'}</b>`).join('')}</div></div>
<div class="stack-gap"><div class="box f"><h3>Evolução nos últimos 14 dias</h3><div class="evo">${porDia.map(x => `<div title="${x.d}: ${x.n} questões${x.acc == null ? '' : ', ' + Math.round(x.acc * 100) + '% de acerto'}"><span style="height:${x.n / mx * 100}%;background:${x.acc == null ? 'var(--ln)' : x.acc >= 0.7 ? 'var(--ok)' : x.acc >= 0.5 ? 'var(--co)' : 'var(--ac)'}"></span><small>${+x.d.slice(8)}</small></div>`).join('')}</div><small>Altura: questões no dia. Cor: verde a partir de 70% de acerto, azul a partir de 50%, laranja abaixo.</small></div>
<div class="box"><h3>Conquistas</h3><div class="pills">${badges.map(([g, t]) => `<span class="${g ? 'got' : ''}">${g ? '✓ ' : ''}${t}</span>`).join('')}</div></div>
<div class="box"><h3>Seu progresso fica neste aparelho</h3><p style="margin:6px 0 12px;color:var(--mu);font-size:15px">Não há login: tudo é salvo no navegador. Copie o backup para levar a outro aparelho.</p><div class="acts"><button class="btn" data-e="bkcopia">Copiar backup</button><button class="btn" data-e="bkmostra">Restaurar backup</button></div><div id="bk-area"></div></div></div></div>`;
  }

  function vTutor() {
    const e = garantir(), k = chave();
    return `<div class="two"><div class="box"><h2>Converse com o tutor</h2><p style="margin:6px 0 12px;color:var(--mu)">${temIA() ? 'Pergunte qualquer coisa sobre o conteúdo. O tutor sabe qual é o seu concurso e seus pontos fracos.' : 'Modo básico: sem a IA, o robô responde buscando na Wikipédia. Ative a IA gratuita ao lado para explicações completas.'}</p>
<div class="chat">${e.chat.length ? e.chat.map(m => `<div class="msg ${m.r}">${md(m.t)}${m.u ? `<br><a href="${esc(m.u)}" target="_blank" rel="noopener">Ler na Wikipédia</a>` : ''}</div>`).join('') : '<div class="msg a">Oi! Sou o seu tutor. Pergunte, por exemplo: "Qual a diferença entre ato vinculado e discricionário?" ou "Me explique regra de três composta".</div>'}${ocupado === 'chat' ? '<div class="msg a">Pensando…</div>' : ''}</div>
<div class="search" style="margin:12px 0 0;border:1px solid var(--ln)"><input id="ch-in" type="text" placeholder="Escreva sua dúvida" autocomplete="off"><button class="btn pri" data-e="enviar"${ocupado ? ' disabled' : ''}>Enviar</button></div>
${e.chat.length ? '<button class="btn" data-e="limpachat" style="margin-top:10px">Limpar conversa</button>' : ''}</div>
<div class="box f"><h3>Tutor IA gratuito</h3><p style="margin:6px 0 0">Status: <b style="color:${temIA() ? 'var(--ok)' : 'var(--ac)'}">${temIA() ? 'ativo' : 'desativado'}</b>${temIA() && ls('aprovame-ia-modelo') ? ` <small>(${esc(ls('aprovame-ia-modelo'))})</small>` : ''}</p>
<ol class="passos"><li>Entre em <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> com uma conta Google.</li><li>Clique em <b>Create API key</b> (criar chave). É gratuito e não pede cartão.</li><li>Copie a chave e cole aqui:</li></ol>
<div class="ctl"><input id="ia-key" type="password" autocomplete="off" placeholder="${k ? 'Chave salva neste aparelho' : 'Cole a chave aqui'}" style="min-height:44px;border:1px solid var(--ln);border-radius:12px;padding:0 12px;background:var(--bg);flex:1"><button class="btn pri" data-e="iasalva">Salvar e testar</button>${k ? '<button class="btn" data-e="iaremove">Remover</button>' : ''}</div>
${ocupado === 'iasalva' ? '<p class="note" style="margin-top:10px">Testando a chave…</p>' : ''}
<small style="display:block;margin-top:12px">A chave fica só neste navegador e vai direto para o Google, sem passar por nenhum servidor do AprovaMe. No plano gratuito há limite de pedidos por minuto e por dia, e o Google pode usar as conversas para melhorar os produtos dele: não escreva dados pessoais.</small></div></div>`;
  }

  /* ---------- ações ---------- */
  function acao(nome, v, ctx) {
    X = ctx;
    const e = garantir(), s = S();
    const ir = aba => { e.aba = aba; salvarERender(); scrollTo(0, 0); };
    switch (nome) {
      case 'aba': ir(v); break;
      case 'limpaerro': erro = ''; X.rerender(); break;
      case 'treinar': e.disc = v || ''; e.modo = 'treino'; aviso = ''; if (!e.q || e.resp != null || (v && e.q.disc !== v)) e.q = null; ir('treino'); break;
      case 'revisar': if (pendentes().length) { e.modo = 'revisao'; e.q = null; ir('treino'); } else ir('revisao'); break;
      case 'modotreino': e.modo = 'treino'; e.q = null; salvarERender(); break;
      case 'prox': tarefa('prox', proxima); break;
      case 'resp': responder(+v); salvarERender(); break;
      case 'explica': tarefa('explica', async () => {
        const q = e.q, ce = q.ops.length === 2 && q.ops[0] === 'Certo', L = i => ce ? q.ops[i] : LETRAS[i];
        const texto = `${q.ctx ? 'Texto de apoio: ' + q.ctx.replace(/!\[[^\]]*\]\([^)]*\)/g, '[imagem]').slice(0, 2500) + '\n' : ''}Enunciado: ${q.en}\nAlternativas:\n${q.ops.map((o, i) => `${L(i)}) ${o}`).join('\n')}\nGabarito: ${L(q.ok)}. O aluno marcou ${L(e.resp)}.`;
        const t = await gerar(sistemaTutor(), [{ r: 'u', t: `Explique esta questão de ${q.disc} passo a passo: por que o gabarito está certo e, se o aluno errou, onde está o erro do raciocínio dele. Termine com uma dica para lembrar na prova.\n\n${texto}` }]);
        e.expIA = { id: q.id, t };
      }); break;
      case 'iaq': tarefa('iaq', async () => {
        const disc = e.q?.disc && e.aba === 'treino' ? e.q.disc : (e.disc || discsFoco()[0]);
        const novas = await iaQuestoes(disc, v, 3, e.niv || (e.q && e.q.niv) || '');
        if (!novas.length) throw new Error('A IA não conseguiu criar questões agora.');
        e.extras.push(...novas.slice(1)); e.q = novas[0]; e.resp = null; e.expIA = null; e.modo = 'treino'; e.aba = 'treino';
      }); break;
      case 'planoia': tarefa('planoia', async () => {
        const hb = habilidades();
        const t = await gerar(sistemaTutor(), [{ r: 'u', t: `Monte meu plano de estudo para hoje, com cerca de ${Math.round(e.meta * 3 / 60 * 10) / 10} horas, em blocos com horário relativo (ex.: "bloco 1 – 40 min"). Considere meu histórico: ${hb.length ? hb.map(h => `${h.disc}: ${h.nota}% em ${h.n} questões`).join('; ') : 'ainda sem histórico'}. Tenho ${pendentes().length} questões para revisar. Inclua o que ler, quantas questões fazer e uma técnica de memorização.` }]);
        e.planoIA = { dia: hoje(), t };
      }); break;
      case 'pesquisar': e.pq.termo = v || ''; e.aba = 'pesquisa'; X.save(); if (v) tarefa('buscar', async () => { e.pq.res = await wpBusca(v); e.pq.art = null; e.pq.ia = ''; }); else X.rerender(); scrollTo(0, 0); break;
      case 'buscar': { const t = (document.querySelector('#pq-in')?.value || '').trim(); if (!t) break; e.pq.termo = t; tarefa('buscar', async () => { e.pq.res = await wpBusca(t); e.pq.art = null; e.pq.ia = ''; if (!e.pq.res.length) throw new Error('Nada encontrado na Wikipédia para esse termo. Tente outras palavras.'); }); break; }
      case 'abrir': tarefa('abrir', async () => { e.pq.art = await wpTexto(v); e.pq.ia = ''; e.lidosHoje = { [hoje()]: true }; }); break;
      case 'simples': tarefa('simples', async () => {
        e.pq.ia = await gerar(sistemaTutor(), [{ r: 'u', t: `Resuma para estudo de concurso, em tópicos curtos, os pontos que mais caem em prova sobre "${e.pq.art.titulo}". Use este texto como base e corrija-o se houver algo desatualizado:\n\n${e.pq.art.texto.slice(0, 5000)}` }]);
      }); break;
      case 'nota': { const a = e.pq.art; if (!a) break; e.notas.push({ id: String(Date.now()), t: a.titulo, texto: (e.pq.ia ? e.pq.ia + '\n\n' : '') + a.texto.slice(0, 2500), url: a.url, d: new Date().toLocaleDateString('pt-BR') }); e.notas = e.notas.slice(-100); salvarERender(); break; }
      case 'vernota': { const n = e.notas.find(x => x.id === v); if (n) { e.pq.art = { titulo: n.t, texto: n.texto, url: n.url }; e.pq.ia = ''; salvarERender(); scrollTo(0, 0); } break; }
      case 'delnota': e.notas = e.notas.filter(x => x.id !== v); salvarERender(); break;
      case 'enviar': enviarChat(); break;
      case 'limpachat': e.chat = []; salvarERender(); break;
      case 'iasalva': { const k = (document.querySelector('#ia-key')?.value || '').trim(); if (!k) { erro = 'Cole a chave antes de salvar.'; X.rerender(); break; }
        const antiga = chave(); lsSet('aprovame-ia', k); lsSet('aprovame-ia-modelo', '');
        tarefa('iasalva', async () => { try { await gerar('Responda só "ok".', [{ r: 'u', t: 'teste' }]); } catch (err) { lsSet('aprovame-ia', antiga); throw err; } }); break; }
      case 'iaremove': lsSet('aprovame-ia', ''); lsSet('aprovame-ia-modelo', ''); X.rerender(); break;
      case 'bkcopia': { const t = JSON.stringify({ hist: s.hist, est: { ...e, pq: undefined, q: null }, perfil: s.perfil, seg: s.seg }); navigator.clipboard?.writeText(t).then(() => { erro = 'Backup copiado. Cole num lugar seguro (e-mail, notas).'; X.rerender(); }, () => { const a = document.querySelector('#bk-area'); if (a) a.innerHTML = `<textarea readonly rows="4" style="width:100%;margin-top:10px">${esc(t)}</textarea>`; }); break; }
      case 'bkmostra': { const a = document.querySelector('#bk-area'); if (a) a.innerHTML = '<textarea id="bk-in" rows="4" style="width:100%;margin-top:10px;font-size:14px" placeholder="Cole o backup aqui"></textarea><button class="btn pri" data-e="bkrestaura" style="margin-top:8px">Restaurar</button>'; break; }
      case 'bkrestaura': try { const j = JSON.parse(document.querySelector('#bk-in').value); if (!Array.isArray(j.hist)) throw 0; s.hist = j.hist; s.est = { ...j.est, pq: undefined }; if (j.perfil) s.perfil = j.perfil; if (Array.isArray(j.seg)) s.seg = j.seg; garantir(); erro = 'Backup restaurado.'; salvarERender(); } catch (err) { erro = 'Esse texto não é um backup válido do AprovaMe.'; X.rerender(); } break;
    }
  }
  function enviarChat() {
    const e = garantir(), inp = document.querySelector('#ch-in'), t = (inp?.value || '').trim();
    if (!t || ocupado) return;
    e.chat.push({ r: 'u', t }); e.chat = e.chat.slice(-30);
    tarefa('chat', async () => {
      if (temIA()) { e.chat.push({ r: 'a', t: await gerar(sistemaTutor(), e.chat.slice(-12)) }); return; }
      const res = await wpBusca(t);
      if (!res.length) { e.chat.push({ r: 'a', t: 'Não encontrei nada na Wikipédia sobre isso. Tente com outras palavras, ou ative o tutor IA gratuito para uma explicação completa.' }); return; }
      const a = await wpTexto(res[0].titulo);
      e.chat.push({ r: 'a', t: `Modo básico (sem IA). Encontrei na Wikipédia: **${a.titulo}**\n${a.texto.slice(0, 700)}…`, u: a.url });
    });
  }
  function evento(ev, ctx) {
    X = ctx;
    const t = ev.target, e = garantir();
    if (ev.type === 'keydown' && ev.key === 'Enter') {
      if (t.id === 'ch-in') { ev.preventDefault(); enviarChat(); return true; }
      if (t.id === 'pq-in') { ev.preventDefault(); acao('buscar', '', ctx); return true; }
      if (t.id === 'ia-key') { ev.preventDefault(); acao('iasalva', '', ctx); return true; }
    }
    if (ev.type === 'change') {
      if (t.id === 'es-disc') { e.disc = t.value; e.modo = 'treino'; e.q = null; aviso = ''; erro = ''; salvarERender(); return true; }
      if (t.id === 'es-niv') { e.niv = t.value; e.modo = 'treino'; e.q = null; aviso = ''; erro = ''; salvarERender(); return true; }
      if (t.id === 'es-meta') { e.meta = +t.value; salvarERender(); return true; }
    }
    return false;
  }

  window.Estudo = { render, acao, evento };
})();
