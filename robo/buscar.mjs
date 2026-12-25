// Robô do AprovaMe: busca concursos abertos em fontes públicas e gratuitas
// e grava dados/concursos.json para o app.
//
// Fontes:
//   1. PCI Concursos (lista pública de concursos e de vagas para professor;
//      o robots.txt do site permite estas páginas).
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
const AREAS = [
  ['Educação', /professor|docente|pedagog|educa[cç]|ensino|tutor|monitor escolar|magist|instituto federal|universidade|\bif[a-z]{1,4}\b|escola/],
  ['Saúde', /medic|enferm|saude|hospital|odont|farmac|fisioter|nutric|psicolog|agente comunitario|sus\b|ebserh|biomed|radiolog|fonoaud|veterin/],
  ['Segurança pública', /policia|guarda|bombeiro|militar|marinha|exercito|aeronautica|penal|penitenci|soldado|oficia(l|is) tempor|distrito naval|delegado|agente de transito/],
  ['Tribunais e jurídico', /tribunal|\btr[tfe]\b|\btj[a-z]{0,2}\b|ministerio publico|\bmp[a-z]{0,2}\b|defensoria|procurad|juridic|advoga|cartorio|oficial de justica/],
  ['Fiscal e controle', /receita|fiscal|auditor|tribut|fazenda|controlador|controle externo|tribunal de contas|\btc[a-z]{0,2}\b|contador|contab/],
  ['Bancária', /\bbanco\b|caixa economica|banrisul|bndes|banestes|\bbrb\b/],
  ['Tecnologia', /tecnologia da informa|informatica|\bti\b|desenvolvedor|analista de sistemas|programador|suporte tecnico|dados/],
  ['Engenharia', /engenh|arquitet|agronom|geolog/],
];
const area = s => (AREAS.find(([, re]) => re.test(s)) || ['Administrativa'])[0];

const FED = /federal|\bif[a-z]{1,4}\b|universidade federal|uf[a-z]{1,4}\b|marinha|exercito|aeronautica|distrito naval|comando|inss|ibge|ebserh|receita federal|ministerio(?! publico do estado)|agencia nacional|\bana\b|anatel|aneel|anvisa|\btr[tf]\b|tribunal regional|tribunal superior|banco do brasil|caixa economica|petrobras|correios|embrapa|fiocruz|capes|cnpq|agsus|conselho (federal|regional)|\bcr[a-z]{1,4}\b|core?n|crea|crm\b|oab/;
const MUN = /prefeitura|municipio|municipal|camara (municipal|de vereadores)|\bsaae\b|\bsamae\b|consorcio|autarquia municipal|fundacao municipal|instituto de previdencia/;
function esfera(org, uf) {
  const s = sem(org);
  if (FED.test(s)) return 'Federal';
  if (MUN.test(s)) return 'Municipal';
  return uf === 'Nacional' ? 'Federal' : 'Estadual';
}
function tipo(s) {
  if (/tutor/.test(s)) return 'tutor';
  if (/professor|docente|magist/.test(s)) return 'professor';
  return 'concurso';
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
      esfera: esfera(org, ufReal), area: area(chave), tipo: tipo(chave),
      link: a[1], listas: [origem],
    });
  });
  return out;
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
      if (ant) { if (!ant.listas.includes(lista)) ant.listas.push(lista); if (lista === 'professores' && ant.tipo === 'concurso') ant.tipo = 'professor'; }
      else { if (lista === 'professores' && c.tipo === 'concurso') c.tipo = 'professor'; if (lista === 'professores') c.area = 'Educação'; todos.set(c.id, c); }
    }
    fontes.push({ nome: `PCI Concursos – ${lista}`, url, itens: itens.length, ok: true });
    console.log(`PCI ${lista}: ${itens.length} itens`);
  } catch (e) {
    fontes.push({ nome: `PCI Concursos – ${lista}`, url, itens: 0, ok: false, erro: e.message });
    console.warn(`PCI ${lista} falhou: ${e.message}`);
  }
  await espera(1500);
}

const diarios = await lerQD();
fontes.push({ nome: 'Querido Diário – diários oficiais municipais', url: 'https://queridodiario.ok.org.br', itens: diarios.length, ok: true });

// Marca o que apareceu pela primeira vez desde a última execução
let vistos = null;
try { vistos = new Set(JSON.parse(await readFile(VISTOS, 'utf8'))); } catch {}
const hojeISO = isoLocal(hoje);
const concursos = [...todos.values()]
  .filter(c => !c.inscricaoAte || c.inscricaoAte >= hojeISO)
  .map(c => ({ ...c, novo: vistos ? !vistos.has(c.id) : false }))
  .sort((a, b) => (a.inscricaoAte || '9999').localeCompare(b.inscricaoAte || '9999'));

if (!concursos.length) { console.error('Nenhum concurso lido: arquivo anterior mantido.'); process.exit(1); }

await mkdir(dirname(SAIDA), { recursive: true });
await writeFile(SAIDA, JSON.stringify({ geradoEm: new Date().toISOString(), primeiraExecucao: !vistos, fontes, concursos, diarios }));
await writeFile(VISTOS, JSON.stringify([...new Set([...(vistos || []), ...concursos.map(c => c.id)])]));

const cont = k => concursos.filter(c => c.tipo === k).length;
console.log(`\n${concursos.length} concursos com inscrições abertas (${cont('professor')} professor, ${cont('tutor')} tutor), ${concursos.filter(c => c.novo).length} novos desde a última execução, ${diarios.length} diários municipais.`);
console.log(`Gravado em ${SAIDA}`);
