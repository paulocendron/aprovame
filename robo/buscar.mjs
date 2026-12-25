// Robô do AprovaMe: busca concursos abertos em fontes públicas e gratuitas
// e grava dados/concursos.json para o app.
//
// Fontes:
//   1. PCI Concursos (lista pública de concursos e de vagas para professor;
//      o robots.txt do site permite estas páginas).
//      Para cada concurso novo, o robô abre a página dele uma vez e lê a lista
//      completa de cargos e um resumo do edital (guardados em dados/detalhes.json).
//   2. Querido Diário (API aberta da Open Knowledge Brasil com os diários
//      oficiais municipais): editais de abertura publicados nos últimos dias.
//
// Uso:  node robo/buscar.mjs        (Node 18 ou mais novo, sem dependências)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(RAIZ, 'dados', 'concursos.json');
const VISTOS = join(RAIZ, 'dados', 'vistos.json');
const DETALHES = join(RAIZ, 'dados', 'detalhes.json');
const MAX_DETALHES = +process.env.MAX_DETALHES || 400;   // páginas novas lidas por execução
const PAUSA_DETALHE = 600;                                // ms entre páginas, para não sobrecarregar o site
const UA = 'Mozilla/5.0 (compatible; AprovaMeBot/0.1; robo de estudo sem fins comerciais)';
const DIAS_DIARIOS = 7;

const espera = ms => new Promise(r => setTimeout(r, ms));
const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function baixar(url, tentativas = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i >= tentativas) throw new Error(`${url}: ${e.message}`);
      await espera(2000 * i);
    }
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª' };
const texto = s => s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m)
  .replace(/\s+/g, ' ').trim();
const numBR = s => +s.replace(/\./g, '').replace(',', '.');
const sem = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

// ---------- Classificação por palavras-chave ----------
// Um concurso pode ter várias áreas (ex.: prefeitura com vagas de saúde, TI e professor).
// A ordem importa só para escolher a área principal: as mais específicas vêm primeiro.
const AREAS = [
  ['Tecnologia', /tecnologia da informa|informatica|\bti\b|desenvolvedor|analista de sistemas|sistemas de informa|programador|suporte tecnico|ciencia de dados|banco de dados|redes de computadores|infraestrutura de ti|seguranca da informa|tecnico em informatica/],
  ['Saúde', /medic|enferm|saude|hospital|odont|farmac|fisioter|nutric|psicolog|agente comunitario|\bsus\b|ebserh|biomed|radiolog|fonoaud|veterin|socorr|samu|terapeuta/],
  ['Segurança pública', /policia|guarda (civil|municipal)|bombeiro|militar|marinha|exercito|aeronautica|penal|penitenci|soldado|oficia(l|is) tempor|distrito naval|delegado|agente de transito|vigia|vigilante/],
  ['Tribunais e jurídico', /tribunal(?! de contas)|\btr[tfe]\b|\btj[a-z]{0,2}\b|ministerio publico|\bmp[a-z]{0,2}\b|defensoria|procurad|juridic|advoga|cartorio|oficial de justica|direito/],
  ['Fiscal e controle', /receita|fiscal|auditor|tribut|fazenda|controlador|controle (externo|interno)|tribunal de contas|\btc[a-z]{0,2}\b|contador|contab|economista/],
  ['Bancária', /\bbanco\b|caixa economica|banrisul|bndes|banestes|\bbrb\b|bancari/],
  ['Engenharia e arquitetura', /engenh|arquitet|agronom|geolog|topograf|agrimens/],
  ['Educação', /professor|docente|pedagog|educa[cç]|ensino|tutor|monitor (escolar|de creche)|magist|instituto federal|universidade|\bif[a-z]{1,4}\b|escola|creche|interprete de libras/],
  ['Assistência social', /assistente social|assistencia social|\bcras\b|\bcreas\b|cuidador|educador social|conselho tutelar|conselheiro tutelar/],
  ['Administrativa', /administra|assistente|auxiliar|agente|escriturari|secretari|recepcion|almoxarif|oficial|analista|tecnico/],
  ['Serviços e operacional', /motorista|operador|gari|servente|zelador|merendeir|cozinheir|pedreiro|eletricista|mecanico|jardineiro|limpeza|coveiro|braçal|bracal|encanador|pintor|carpinteiro/],
];
const areas = s => { const r = AREAS.filter(([, re]) => re.test(s)).map(([n]) => n); return r.length ? r : ['Diversas áreas']; };

const FED = /federal|\bif[a-z]{1,4}\b|universidade federal|\buf[a-z]{1,4}\b|marinha|exercito|aeronautica|distrito naval|comando|\binss\b|\bibge\b|ebserh|receita federal|ministerio(?! publico (do|de) estado)|agencia nacional|\bana\b|anatel|aneel|anvisa|\btr[tf]\b|tribunal regional|tribunal superior|banco do brasil|caixa economica|petrobras|correios|embrapa|fiocruz|capes|cnpq|agsus|conselho (federal|regional)|\bcr[a-z]{1,4}\b|\bcoren\b|\bcrea\b|\bcrm\b|\boab\b|hospital universitario/;
const MUN = /prefeitura|municipio|municipal|camara (municipal|de vereadores|de )|\bsaae\b|\bsamae\b|\bdae\b|consorcio|autarquia municipal|fundacao municipal|instituto de previdencia|servico autonomo/;
const EST = /estado|estadual|governo d[eo]|secretaria de estado|assembleia legislativa|tribunal de justica|policia (militar|civil|penal)|corpo de bombeiros|detran|defensoria publica|ministerio publico|universidade estadual|\buerj\b|\bunesp\b|\bunicamp\b|\busp\b/;
function esfera(org, uf) {
  const s = sem(org).replace(/distrito federal/g, 'df');
  if (/\bdf\b/.test(s) && !/universidade federal|tribunal regional|\btr[tf]\b/.test(s)) return 'Estadual';
  if (MUN.test(s)) return 'Municipal';
  if (FED.test(s)) return 'Federal';
  if (EST.test(s)) return 'Estadual';
  return uf === 'Nacional' ? 'Federal' : 'Estadual';
}
// Efetivo (concurso público), temporário/substituto (processo seletivo) ou estágio
function vinculo(titulo, cargos) {
  const s = sem(`${titulo} ${cargos}`);
  if (/estagi/.test(s) && !/concurso/.test(s)) return 'Estágio';
  if (/substitut|temporari|processo seletivo|selecao|seletivo|contrata|chamamento|credenciamento|cadastro reserva para contrat/.test(s)) return 'Temporário ou substituto';
  if (/concurso/.test(s)) return 'Efetivo';
  return 'Temporário ou substituto';
}

// ---------- 1. PCI Concursos ----------
function lerPCI(html, origem) {
  const out = [];
  const re = /<h2>([^<]*)<\/h2>|<div id="([A-Z]+)" class="ua">|<div class="(?:da|na)"[^>]*data-url="([^"]+)"/g;
  const marcas = [];
  let m, regiao = '', uf = 'Nacional';
  while ((m = re.exec(html))) {
    if (m[1]) regiao = texto(m[1]);
    else if (m[2]) uf = m[2] === 'NACIONAL' ? 'Nacional' : m[2];
    else marcas.push({ i: m.index, url: m[3], uf, regiao });
  }
  marcas.forEach((k, n) => {
    const bloco = html.slice(k.i, marcas[n + 1]?.i ?? k.i + 4000);
    const a = bloco.match(/<div class="ca"><a href="([^"]+)" title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/);
    const cd = bloco.match(/<div class="cd">([\s\S]*?)<\/div>/);
    const ce = bloco.match(/<div class="ce">([\s\S]*?)<\/div>/);
    if (!a) return;
    const org = texto(a[3]);
    const titulo = texto(a[2]);
    const cdh = cd ? cd[1] : '';
    const resumo = texto(cdh.split(/<br\s*\/?>/i)[0] || '');
    const spans = [...cdh.matchAll(/<span>([^<]*)/g)].map(x => texto(x[1]));
    const cargos = spans[0] || '';
    const niveis = (spans[1] || '').split('/').map(s => s.trim()).filter(Boolean);
    const ceTxt = ce ? texto(ce[1]) : '';
    const dt = ceTxt.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const ate = dt ? `${dt[3]}-${dt[2]}-${dt[1]}` : null;
    const vg = resumo.match(/(\d[\d.]*)\s+vagas?/i);
    const sal = resumo.match(/R\$\s*([\d.]+,\d{2})/);
    const chave = sem(`${org} ${titulo} ${cargos}`);
    const sigla = (() => { const p = org.split(' - ')[0].trim(); if (p.length <= 8 && p !== org) return p;
      const iniciais = sem(org).replace(/\b(de|da|do|das|dos|e|em)\b/g, ' ').split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('');
      return iniciais.slice(0, 4) || org.slice(0, 2).toUpperCase(); })();
    const ufReal = k.uf !== 'Nacional' ? k.uf : (UFS.find(u => new RegExp(`\\b${u}\\b`).test(titulo)) || 'Nacional');
    out.push({
      id: a[1].replace(/^.*\/noticias\//, '').slice(0, 120),
      org, sigla, titulo, cargos, niveis,
      vagas: vg ? numBR(vg[1]) : null,
      cadastroReserva: /cadastro|reserva|\bcr\b/i.test(resumo),
      salario: sal ? numBR(sal[1]) : null,
      inscricaoAte: ate,
      prorrogado: /prorrog/i.test(ceTxt),
      uf: ufReal, regiao: k.regiao.replace(/^REGI[ÃA]O\s+/i, ''),
      esfera: esfera(org, ufReal), areas: areas(chave), vinculo: vinculo(titulo, cargos),
      professor: origem === 'professores' || /professor|docente|magist/.test(chave), tutor: /tutor/.test(chave),
      link: a[1], listas: [origem],
    });
  });
  return out;
}

function lerDetalhe(html) {
  const i = html.indexOf('itemprop="articleBody"');
  if (i < 0) return null;
  const e = html.indexOf('Compartilhe', i);
  const art = html.slice(i, e > i ? e : i + 40000);
  const cargos = [...new Set([...art.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(m => texto(m[1])).filter(t => t.length > 2 && t.length < 140))].slice(0, 80);
  const paras = [...art.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map(m => texto(m[1])).filter(t => t.length > 40 && !/material b[aá]sico|podcast|compartilhe/i.test(t));
  let resumo = paras.slice(0, 2).join(' ');
  if (resumo.length > 420) resumo = resumo.slice(0, 420).replace(/\s+\S*$/, '') + '…';
  return { cargos, resumo };
}

// ---------- 2. Querido Diário ----------
// "+" exige todos os termos (sintaxe da busca do Querido Diário)
const BUSCAS_QD = [
  ['concurso', '"edital de abertura" + "concurso público"'],
  ['concurso', '"abertura de inscrições" + "concurso público"'],
  ['professor', '"processo seletivo" + professor + "inscrições"'],
  ['tutor', 'tutor + "processo seletivo" + "inscrições"'],
];
// Fica só o que parece abertura de vagas; convocações e resultados saem.
const ABERTURA = /abertura|inscri[cç]/i;
const NAO_E = /convoca|homolog|resultado|classifica[cç][aã]o final|nomea|nomeia|exonera|posse\b|ratifica/i;
async function lerQD() {
  const desde = new Date(hoje); desde.setDate(desde.getDate() - DIAS_DIARIOS);
  const vistos = new Map();
  for (const [tag, q] of BUSCAS_QD) {
    const url = `https://api.queridodiario.org.br/gazettes?querystring=${encodeURIComponent(q)}&published_since=${isoLocal(desde)}&published_until=${isoLocal(hoje)}&size=30&sort_by=descending_date&excerpt_size=360&number_of_excerpts=1`;
    try {
      const j = JSON.parse(await baixar(url));
      for (const g of j.gazettes || []) {
        const id = `${g.territory_id}-${g.date}-${g.edition || ''}`;
        const trecho = texto((g.excerpts || [])[0] || '').replace(/\.{4,}/g, '…');
        if (!ABERTURA.test(trecho) || NAO_E.test(trecho)) continue;
        if (!vistos.has(id)) vistos.set(id, { id, municipio: g.territory_name, uf: g.state_code, data: g.date, trecho, pdf: g.url, tags: [tag] });
        else if (!vistos.get(id).tags.includes(tag)) vistos.get(id).tags.push(tag);
      }
      console.log(`Querido Diário (${tag}): ${j.gazettes?.length ?? 0} diários`);
    } catch (e) { console.warn(`Querido Diário (${tag}) falhou: ${e.message}`); }
    await espera(1500);
  }
  return [...vistos.values()].sort((a, b) => b.data.localeCompare(a.data));
}

// ---------- Execução ----------
const fontes = [];
const todos = new Map();
for (const [lista, url] of [['concursos', 'https://www.pciconcursos.com.br/concursos/'], ['professores', 'https://www.pciconcursos.com.br/professores/']]) {
  try {
    const itens = lerPCI(await baixar(url), lista);
    for (const c of itens) {
      const ant = todos.get(c.id);
      if (ant) { if (!ant.listas.includes(lista)) ant.listas.push(lista); if (lista === 'professores') ant.professor = true; }
      else todos.set(c.id, c);
    }
    fontes.push({ nome: `PCI Concursos – ${lista}`, url, itens: itens.length, ok: true });
    console.log(`PCI ${lista}: ${itens.length} itens`);
  } catch (e) {
    fontes.push({ nome: `PCI Concursos – ${lista}`, url, itens: 0, ok: false, erro: e.message });
    console.warn(`PCI ${lista} falhou: ${e.message}`);
  }
  await espera(1500);
}

// Detalhes: primeiro os que só dizem "Vários cargos", depois os demais
let cache = {};
try { cache = JSON.parse(await readFile(DETALHES, 'utf8')); } catch {}
const abertos = [...todos.values()].filter(c => !c.inscricaoAte || c.inscricaoAte >= isoLocal(hoje));
const faltam = abertos.filter(c => !cache[c.id]).sort((a, b) => (/^v[aá]rios cargos$/i.test(b.cargos) ? 1 : 0) - (/^v[aá]rios cargos$/i.test(a.cargos) ? 1 : 0));
let lidas = 0, falhas = 0;
for (const c of faltam.slice(0, MAX_DETALHES)) {
  try { const d = lerDetalhe(await baixar(c.link, 2)); if (d) { cache[c.id] = d; lidas++; } else falhas++; }
  catch { falhas++; }
  if ((lidas + falhas) % 50 === 0) console.log(`  páginas de concursos: ${lidas + falhas} de ${Math.min(faltam.length, MAX_DETALHES)}`);
  await espera(PAUSA_DETALHE);
}
console.log(`Páginas de concursos: ${lidas} lidas agora, ${falhas} falhas, ${Math.max(0, faltam.length - MAX_DETALHES)} ficam para a próxima execução`);
fontes.push({ nome: 'PCI Concursos – páginas dos concursos', url: 'https://www.pciconcursos.com.br/concursos/', itens: abertos.filter(c => cache[c.id]).length, ok: true });
for (const c of abertos) {
  const d = cache[c.id];
  if (!d) continue;
  if (d.cargos.length && (/^v[aá]rios cargos$/i.test(c.cargos) || d.cargos.length > c.cargos.split(',').length)) c.cargos = d.cargos.join(', ');
  c.resumo = d.resumo;
  const chave = sem(`${c.org} ${c.titulo} ${c.cargos}`);
  c.areas = areas(chave);
  c.professor = c.professor || /professor|docente|magist/.test(chave);
  c.tutor = c.tutor || /tutor/.test(chave);
}
// Guarda só o que ainda está aberto, para o arquivo não crescer sem fim
const cacheNovo = Object.fromEntries(abertos.filter(c => cache[c.id]).map(c => [c.id, cache[c.id]]));

const diarios = await lerQD();
fontes.push({ nome: 'Querido Diário – diários oficiais municipais', url: 'https://queridodiario.ok.org.br', itens: diarios.length, ok: true });

// Marca o que apareceu pela primeira vez desde a última execução
let vistos = null;
try { vistos = new Set(JSON.parse(await readFile(VISTOS, 'utf8'))); } catch {}
const hojeISO = isoLocal(hoje);
const concursos = [...todos.values()]
  .filter(c => !c.inscricaoAte || c.inscricaoAte >= hojeISO)
  .map(c => {
    // Quem tem vaga de professor também é Educação, sem perder as outras áreas
    const ar = c.professor && !c.areas.includes('Educação') ? [...c.areas.filter(a => a !== 'Diversas áreas'), 'Educação'] : c.areas;
    return { ...c, areas: ar, area: ar[0], novo: vistos ? !vistos.has(c.id) : false };
  })
  .sort((a, b) => (a.inscricaoAte || '9999').localeCompare(b.inscricaoAte || '9999'));

if (!concursos.length) { console.error('Nenhum concurso lido: arquivo anterior mantido.'); process.exit(1); }

await mkdir(dirname(SAIDA), { recursive: true });
await writeFile(SAIDA, JSON.stringify({ geradoEm: new Date().toISOString(), primeiraExecucao: !vistos, fontes, concursos, diarios }));
await writeFile(DETALHES, JSON.stringify(cacheNovo));
await writeFile(VISTOS, JSON.stringify([...new Set([...(vistos || []), ...concursos.map(c => c.id)])]));

const cont = k => concursos.filter(c => c[k]).length;
console.log(`\n${concursos.length} concursos com inscrições abertas (${cont('professor')} com vaga de professor, ${cont('tutor')} de tutor), ${concursos.filter(c => c.novo).length} novos desde a última execução, ${diarios.length} diários municipais.`);
console.log(`Gravado em ${SAIDA}`);
