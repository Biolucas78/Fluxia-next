/**
 * Exportação do Fluxia para o marketing do Café Itaoca (app Fábrica de Conteúdo).
 *
 *   npm run exportar:marketing:previa   → só mostra quantos clientes/pedidos saem e o que falta (não grava nada)
 *   npm run exportar:marketing          → gera os dois arquivos e confere o arquivo A
 *
 * ARQUIVO A (análise, SEM dados pessoais) → G:\Meu Drive\Conteúdo\Café Itaoca\dados\marketing-AAAA-MM-DD.xlsx
 * ARQUIVO B (contatos, COM dados pessoais) → C:\Users\biolu\dados-fluxia\contatos.csv  (nunca vai pro Drive nem pra IA)
 *
 * Código do cliente (C0001…): pseudônimo estável entre exportações, guardado em
 * C:\Users\biolu\dados-fluxia\codigos-clientes.json (fora do Drive — liga o código ao CPF/CNPJ/telefone).
 *
 * Regras de cliente/ciclo são as mesmas da página Recorrência (lib/recurrence.ts): pedidos agrupados por
 * CNPJ → CPF → telefone → nome; amostras e Lixeira não contam; pedidos com < 3 dias de diferença são uma compra.
 * Lê só a coleção de produção (`orders`). Campo que o Fluxia não tem fica vazio — nada é inventado.
 */
import fs from 'fs';
import path from 'path';

const DRIVE_DIR = 'G:\\Meu Drive\\Conteúdo\\Café Itaoca\\dados';
const LOCAL_DIR = 'C:\\Users\\biolu\\dados-fluxia';
const CODES_FILE = path.join(LOCAL_DIR, 'codigos-clientes.json');
const DAY_MS = 86400000;
const PREVIEW = process.argv.includes('--previa');

// ── credenciais: mesma chave do .env.local usada pelo app (JSON em várias linhas) ──
function loadServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) return;
  const envTxt = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').replace(/\r\n/g, '\n');
  const key = 'FIREBASE_SERVICE_ACCOUNT_KEY=';
  const start = envTxt.indexOf(key);
  if (start < 0) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY não encontrada no .env.local');
  const from = start + key.length;
  const value = envTxt[from] === '{' ? envTxt.slice(from, envTxt.indexOf('\n}', from) + 2) : envTxt.slice(from, envTxt.indexOf('\n', from));
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = value.trim().replace(/^['"]|['"]$/g, '');
}

const N = (s: any) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const digits = (s: any) => String(s ?? '').replace(/\D/g, '');
const day = (iso?: string) => (iso ? String(iso).slice(0, 10) : '');
const money = (n: number) => Math.round(n * 100) / 100;
const firstName = (s: any) => String(s ?? '').trim().split(/\s+/)[0] || '';
const cap = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '';

// Canal (origem do pedido no Fluxia) → canais pedidos pelo marketing
function channelOf(origin?: string): string {
  const o = N(origin);
  if (!o) return '';
  if (o.includes('whatsapp')) return 'WhatsApp';
  if (o.includes('wix') || o.includes('site')) return 'site';
  if (o.includes('meli') || o.includes('mercado')) return 'Mercado Livre';
  if (o.includes('amazon')) return 'Amazon';
  return 'outro';
}

// Valor dos produtos: NF → venda sem NF → valor declarado no envio
function orderValue(o: any): { value: number | null; source: string } {
  const n = (v: any) => { const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) && x > 0 ? x : null; };
  if (n(o.invoiceValue)) return { value: n(o.invoiceValue)!, source: 'NF' };
  if (n(o.noInvoiceValue)) return { value: n(o.noInvoiceValue)!, source: 'venda sem NF' };
  if (n(o.insuranceValue)) return { value: n(o.insuranceValue)!, source: 'valor declarado no envio' };
  return { value: null, source: '' };
}

// Produto → variedade / torra / moagem / peso em kg (a partir do nome e campos do item)
function itemInfo(p: any, helpers: any) {
  const { productLineParts, dripInfo } = helpers;
  const name = N(p.name);
  const pers = /personaliz/.test(`${name} ${N(p.productionNotes)}`);
  const base = name.replace(/personalizad[oa]s?/g, '').trim();
  let variedade = '', torra = '';
  const drip = /drip/.test(base);
  if (drip) {
    const v = dripInfo(p.name, p.weight).variety;
    variedade = { catuai: 'Catuaí Vermelho', bourbon: 'Bourbon Amarelo', gourmet: 'Gourmet', yellow: 'Yellow Catuaí' }[v as string] || '';
    if (v === 'catuai') torra = 'média';
  } else if (/torra clara/.test(base)) { variedade = 'Catuaí Vermelho'; torra = 'clara'; }
  else if (/torra intensa/.test(base)) { variedade = 'Catuaí Vermelho'; torra = 'intensa'; }
  else if (/yellow/.test(base)) variedade = 'Yellow Catuaí';
  else if (/catua|torra media/.test(base)) { variedade = 'Catuaí Vermelho'; torra = 'média'; }
  else if (/bourbon/.test(base)) variedade = 'Bourbon Amarelo';
  else if (/gourmet/.test(base)) variedade = 'Gourmet';
  const g = N(p.grindType);
  const moagem = drip ? 'moído' : g.includes('moid') ? 'moído' : g.includes('gra') ? 'grãos' : '';
  const w = String(p.weight ?? '').trim();
  const qty = Number(p.quantity) || 0;
  let kg = 0;
  if (drip) kg = (dripInfo(p.name, p.weight).unit ? 0.01 : 0.1) * qty; // drip: 10 g/un, caixa com 10 = 100 g
  else { const v = parseFloat(w.replace(',', '.')); kg = isNaN(v) ? 0 : (/kg/i.test(w) ? v : /g/i.test(w) || /^\d+$/.test(w) ? v / 1000 : 0) * qty; }
  const peso = drip ? (dripInfo(p.name, p.weight).unit ? 'unidade' : 'caixa 10 un') : w.replace(/^(\d+)$/, '$1g');
  return { produto: productLineParts(p).text + (pers ? ' personalizado' : ''), variedade, torra, moagem, peso, qty, kg, pers };
}

async function main() {
  loadServiceAccount();
  const { getAdminDb } = await import('../lib/firebase-admin');
  const { buildCustomersIndex, buildRecurrenceClients, getOrderIdentifier, getCustomerPhone } = await import('../lib/recurrence');
  const { cleanPhone } = await import('../lib/parser');
  const { productLineParts } = await import('../lib/product-display');
  const { dripInfo, findProductMapping } = await import('../lib/product-matching');
  const helpers = { productLineParts, dripInfo };
  const db = getAdminDb();
  const now = new Date();

  const [ordersSnap, custSnap, catSnap, mapSnap] = await Promise.all([
    db.collection('orders').get(), db.collection('bling_customers').get(), db.collection('catalogo_produtos').get(),
    db.collection('product_mapping').get(),
  ]);
  // Preço unitário: item → produto do Bling (mesma regra do envio de pedidos) → preço do catálogo do Bling
  const mappings = mapSnap.docs.map((d: any) => d.data());
  const priceBySku = new Map<string, number>();
  catSnap.docs.forEach((d: any) => { const p = d.data(); if (p.codigo && Number(p.preco) > 0) priceBySku.set(String(p.codigo), Number(p.preco)); });
  const unitPrice = (p: any): number | '' => {
    const m = findProductMapping(mappings, p);
    const price = m?.blingSku ? priceBySku.get(m.blingSku) : undefined;
    return price ? money(price) : '';
  };
  const allOrders: any[] = ordersSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
  const sales = allOrders.filter(o => !o.isDeleted && !o.isSample && o.createdAt);
  const custDocs = custSnap.docs.map((d: any) => ({ id: d.id, data: d.data() }));
  const index = buildCustomersIndex(custDocs);
  const clients = buildRecurrenceClients(sales as any, index, null, now).filter(c => !c.sampleOnly);

  // pedidos de cada cliente (mesmo agrupamento da Recorrência)
  const ordersByClient = new Map<string, any[]>();
  sales.forEach(o => {
    const id = getOrderIdentifier(o);
    if (!id) return;
    if (!ordersByClient.has(id)) ordersByClient.set(id, []);
    ordersByClient.get(id)!.push(o);
  });

  // códigos estáveis
  const codes: Record<string, string> = fs.existsSync(CODES_FILE) ? JSON.parse(fs.readFileSync(CODES_FILE, 'utf8')) : {};
  let next = Object.values(codes).reduce((m, c) => Math.max(m, parseInt(c.slice(1)) || 0), 0);
  const firstDate = (c: any) => (ordersByClient.get(c.identifier) || []).map(o => o.createdAt).sort()[0] || '';
  [...clients].sort((a, b) => firstDate(a).localeCompare(firstDate(b))).forEach(c => {
    if (!codes[c.identifier]) codes[c.identifier] = `C${String(++next).padStart(4, '0')}`;
  });

  // ── monta as linhas ──
  type Row = Record<string, string | number>;
  const clientRows: Row[] = [], contactRows: Row[] = [], orderRows: Row[] = [], itemRows: Row[] = [];
  const pfNames = new Set<string>(); // nomes de pessoa física, para conferir que não vazaram no arquivo A
  const stats = { semValor: 0, meiSemFantasia: 0, comFrete: 0, comPrazo: 0, empresaSemDono: 0 };
  const clientCodeOfOrder = new Map<string, string>();

  for (const c of clients) {
    const code = codes[c.identifier];
    const orders = (ordersByClient.get(c.identifier) || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const data = c.customer?.data || {};
    const isCompany = c.docType === 'cnpj';
    const isPerson = c.docType === 'cpf';
    if (isPerson || !isCompany) { [c.razaoSocial, data.nome, ...orders.map(o => o.clientName)].forEach(n => { if (N(n).length >= 5) pfNames.add(N(n)); }); }

    // empresa: fantasia; razão social só se não for MEI (razão social de MEI = documento + nome da pessoa)
    let empresa = '';
    if (isCompany) {
      const meiLike = /^\s*\d{2}[.\s]?\d{3}[.\s]?\d{3}/.test(c.razaoSocial || '');
      empresa = (c.fantasia || (meiLike ? '' : c.razaoSocial) || '').replace(/\d[\d.\-\/]{7,}\d/g, '').trim();
      if (!empresa) stats.meiSemFantasia++;
    }
    const dono = isCompany ? cap(firstName(c.contatoNome)) : '';
    if (isCompany && !dono) stats.empresaSemDono++;

    let total = 0, withValue = 0;
    const units = new Map<string, number>(), grinds = new Map<string, number>(), sizes = new Map<string, number>();
    for (const o of orders) {
      clientCodeOfOrder.set(o.id, code);
      const v = orderValue(o);
      if (v.value != null) { total += v.value; withValue++; }
      for (const p of o.products || []) {
        const it = itemInfo(p, helpers);
        const label = it.variedade ? `${it.variedade}${it.torra && it.variedade === 'Catuaí Vermelho' ? ` torra ${it.torra}` : ''}` : it.produto;
        units.set(label, (units.get(label) || 0) + it.qty);
        if (it.moagem) grinds.set(it.moagem, (grinds.get(it.moagem) || 0) + it.qty);
        if (it.peso) sizes.set(it.peso, (sizes.get(it.peso) || 0) + it.qty);
      }
    }
    const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const tags: string[] = c.tags || [];
    const tipo = isPerson ? 'pessoa física' : tags.includes('Revendedor') ? 'revenda' : '';

    clientRows.push({
      'código': code, 'tipo': tipo, 'empresa': empresa, 'primeiro nome do dono': dono,
      'cidade': c.city || '', 'UF': (c.state || '').toUpperCase(), 'canal de origem': channelOf(orders[0]?.origin),
      'data do 1º pedido': day(orders[0]?.createdAt), 'data do último pedido': day(orders[orders.length - 1]?.createdAt),
      'nº de pedidos': orders.length, 'total gasto (R$)': money(total), 'ticket médio (R$)': withValue ? money(total / withValue) : '',
      'intervalo médio entre compras (dias)': c.cycleDays ?? '', 'dias desde a última compra': c.daysSinceLastOrder,
      'produto mais comprado': top(units), 'grão ou moído': top(grinds), 'tamanho mais comprado': top(sizes),
      'aceitou receber mensagens': 'sem registro',
    });

    // contato (arquivo B)
    const phoneRaw = getCustomerPhone(data) || cleanPhone(orders[orders.length - 1]?.phone) || cleanPhone(c.phone);
    let whatsapp = digits(phoneRaw);
    if (whatsapp.length === 10 || whatsapp.length === 11) whatsapp = '55' + whatsapp;
    const email = [data.email, ...orders.slice().reverse().map(o => o.email)].find(e => /@/.test(String(e || ''))) || '';
    contactRows.push({
      'código do cliente': code,
      'nome para chamar': cap(firstName(isCompany ? c.contatoNome : (c.razaoSocial || orders[0]?.clientName))),
      'empresa': isCompany ? (c.fantasia || c.razaoSocial || '') : '',
      'WhatsApp': whatsapp, 'e-mail': String(email).trim(),
      'aceitou receber mensagens': 'sem registro', 'pediu para sair': '',
    });
  }

  for (const o of sales.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const code = clientCodeOfOrder.get(o.id);
    if (!code) continue;
    const num = o.blingOrderNumero ? String(o.blingOrderNumero) : o.id;
    const v = orderValue(o);
    if (v.value == null) stats.semValor++;
    const frete = Number(o.selectedShippingOption?.price) || 0;
    if (frete) stats.comFrete++;
    const hist = o.statusHistory || [];
    const sent = hist.find((h: any) => h.status === 'enviado')?.timestamp;
    const delivered = o.deliveryDate || hist.find((h: any) => h.status === 'entregue')?.timestamp;
    const prazo = sent && delivered ? Math.round((new Date(delivered).getTime() - new Date(sent).getTime()) / DAY_MS) : null;
    const prazoOk = prazo != null && prazo >= 0 && prazo < 90;
    if (prazoOk) stats.comPrazo++;
    orderRows.push({
      'nº do pedido': num, 'código do cliente': code, 'data': day(o.createdAt), 'canal': channelOf(o.origin),
      'cidade': o.addressDetails?.city || '', 'UF': String(o.addressDetails?.state || '').toUpperCase(),
      'valor dos produtos (R$)': v.value != null ? money(v.value) : '', 'origem do valor': v.source,
      'frete (R$)': frete ? money(frete) : '', 'cupom ou desconto': '', 'prazo de entrega (dias)': prazoOk ? prazo! : '',
    });
    for (const p of o.products || []) {
      const it = itemInfo(p, helpers);
      itemRows.push({
        'nº do pedido': num, 'produto': it.produto, 'variedade': it.variedade, 'torra': it.torra, 'grão/moído': it.moagem,
        'peso': it.peso, 'quantidade': it.qty, 'kg': Math.round(it.kg * 1000) / 1000, 'preço unitário (R$)': unitPrice(p),
      });
    }
  }

  // Produtos: catálogo de cafés do Bling (preço do cadastro)
  const productRows: Row[] = catSnap.docs.map((d: any) => d.data())
    .filter((p: any) => p.situacao === 'A' && /^1\d{5}P?$/i.test(p.codigo || ''))
    .sort((a: any, b: any) => String(a.codigo).localeCompare(String(b.codigo)))
    .map((p: any) => {
      const code = String(p.codigo).toUpperCase();
      const tipo: Record<string, [string, string]> = { '10': ['Catuaí Vermelho', 'média'], '11': ['Bourbon Amarelo', ''], '12': ['Catuaí Vermelho', 'clara'], '13': ['Catuaí Vermelho', 'intensa'], '14': ['Gourmet', ''], '15': ['Yellow Catuaí', ''] };
      const [variedade, torra] = tipo[code.slice(0, 2)] || ['', ''];
      const gram = code.slice(2, 5);
      const peso = { '010': 'drip', '020': '20g', '040': '40g', '120': '120g', '250': '250g', '500': '500g', '100': '1kg' }[gram] || (code === '145000' ? '5kg' : '');
      const m = code.charAt(5);
      return {
        'código': code, 'produto': p.nome, 'variedade': variedade, 'torra': torra, 'peso': /DRIP/i.test(p.nome) ? (/CAIXA/i.test(p.nome) ? 'caixa 10 un' : 'unidade') : peso,
        'grão/moído': /GR[AÃ]OS/i.test(p.nome) ? 'grãos' : /MO[IÍ]DO/i.test(p.nome) ? 'moído' : (m === '1' ? 'grãos' : m === '2' ? 'moído' : ''),
        'personalizado': /P$/.test(code) ? 'sim' : 'não', 'preço (R$, cadastro Bling)': money(Number(p.preco) || 0),
        'preço por canal': '', 'custo (R$)': '', 'margem (%)': '',
      };
    });

  // ── resumos ──
  const sum = <T,>(arr: T[], f: (x: T) => number) => arr.reduce((a, x) => a + f(x), 0);
  const valOf = (r: Row) => (typeof r['valor dos produtos (R$)'] === 'number' ? r['valor dos produtos (R$)'] as number : 0);
  const kgByOrder = new Map<string, number>(); itemRows.forEach(r => kgByOrder.set(String(r['nº do pedido']), (kgByOrder.get(String(r['nº do pedido'])) || 0) + (r['kg'] as number)));
  const groupOrders = (keyFn: (r: Row) => string) => {
    const g = new Map<string, Row[]>(); orderRows.forEach(r => { const k = keyFn(r) || '(sem registro)'; if (!g.has(k)) g.set(k, []); g.get(k)!.push(r); }); return g;
  };
  const summaryOf = (rows: Row[]) => ({
    'pedidos': rows.length, 'clientes': new Set(rows.map(r => r['código do cliente'])).size, 'faturamento (R$)': money(sum(rows, valOf)),
    'ticket médio (R$)': rows.length ? money(sum(rows, valOf) / Math.max(1, rows.filter(r => valOf(r) > 0).length)) : 0,
    'kg vendidos': Math.round(sum(rows, r => kgByOrder.get(String(r['nº do pedido'])) || 0) * 10) / 10,
  });
  const byMonth = [...groupOrders(r => String(r['data']).slice(0, 7)).entries()].sort().map(([k, rows]) => ({ 'mês': k, ...summaryOf(rows) }));
  const byUF = [...groupOrders(r => String(r['UF'])).entries()].map(([k, rows]) => ({ 'UF': k, ...summaryOf(rows) })).sort((a, b) => b['faturamento (R$)'] - a['faturamento (R$)']);
  const byCity = [...groupOrders(r => r['cidade'] ? `${r['cidade']} / ${r['UF']}` : '').entries()].filter(([k]) => k !== '(sem registro)')
    .map(([k, rows]) => ({ 'cidade / UF': k, ...summaryOf(rows) })).sort((a, b) => b['faturamento (R$)'] - a['faturamento (R$)']).slice(0, 20);
  const byChannel = [...groupOrders(r => String(r['canal'])).entries()].map(([k, rows]) => ({ 'canal': k, ...summaryOf(rows) })).sort((a, b) => b['pedidos'] - a['pedidos']);
  const prodMap = new Map<string, { u: number; kg: number; orders: Set<string> }>();
  itemRows.forEach(r => { const k = String(r['produto']); const e = prodMap.get(k) || { u: 0, kg: 0, orders: new Set() }; e.u += r['quantidade'] as number; e.kg += r['kg'] as number; e.orders.add(String(r['nº do pedido'])); prodMap.set(k, e); });
  const byProduct = [...prodMap.entries()].map(([k, e]) => ({ 'produto': k, 'unidades': e.u, 'kg': Math.round(e.kg * 10) / 10, 'pedidos': e.orders.size })).sort((a, b) => b['unidades'] - a['unidades']);
  const tipoOf = (r: Row) => String(r['tipo']) || 'não classificado';
  const repurchase = [...new Set(['todos', ...clientRows.map(tipoOf)])].map(t => {
    const rows = clientRows.filter(r => t === 'todos' || tipoOf(r) === t);
    const re = rows.filter(r => typeof r['intervalo médio entre compras (dias)'] === 'number').length;
    return { 'tipo': t, 'clientes': rows.length, 'compraram 2+ vezes': re, 'taxa de recompra (%)': rows.length ? Math.round(1000 * re / rows.length) / 10 : 0 };
  });
  const gone = clientRows.filter(r => typeof r['intervalo médio entre compras (dias)'] === 'number' && (r['dias desde a última compra'] as number) > 2 * (r['intervalo médio entre compras (dias)'] as number));
  const goneByType = [...new Set(gone.map(tipoOf))].map(t => ({ 'tipo': t, 'clientes sumidos': gone.filter(r => tipoOf(r) === t).length }));
  const goneList = gone.map(r => ({ 'código': r['código'], 'tipo': r['tipo'], 'cidade': r['cidade'], 'UF': r['UF'], 'intervalo médio (dias)': r['intervalo médio entre compras (dias)'], 'dias sem comprar': r['dias desde a última compra'], 'produto mais comprado': r['produto mais comprado'], 'total gasto (R$)': r['total gasto (R$)'] }))
    .sort((a, b) => (b['total gasto (R$)'] as number) - (a['total gasto (R$)'] as number));

  // ── PRÉVIA ──
  const cov = (rows: Row[], col: string) => `${rows.filter(r => r[col] !== '' && r[col] != null).length}/${rows.length}`;
  console.log(`\n=== PRÉVIA — exportação de marketing (${day(now.toISOString())}) ===`);
  console.log(`Período: ${orderRows[0]?.['data']} a ${orderRows[orderRows.length - 1]?.['data']}`);
  console.log(`Clientes: ${clientRows.length} (${clientRows.filter(r => r['tipo'] === 'pessoa física').length} pessoa física, ${clients.filter(c => c.docType === 'cnpj').length} empresa, ${clients.filter(c => !c.docType).length} sem documento)`);
  console.log(`Pedidos: ${orderRows.length} (vendas; ${allOrders.filter(o => o.isSample && !o.isDeleted).length} amostras e ${allOrders.filter(o => o.isDeleted).length} da Lixeira ficam fora)`);
  console.log(`Itens: ${itemRows.length} · Produtos no catálogo: ${productRows.length} · Clientes sumidos: ${gone.length}`);
  console.log('\nPreenchimento das colunas (preenchidas/total):');
  for (const col of ['tipo', 'empresa', 'primeiro nome do dono', 'cidade', 'UF', 'canal de origem', 'ticket médio (R$)', 'intervalo médio entre compras (dias)', 'produto mais comprado', 'grão ou moído', 'tamanho mais comprado'])
    console.log(`  Clientes · ${col.padEnd(38)} ${cov(clientRows, col)}`);
  for (const col of ['canal', 'cidade', 'valor dos produtos (R$)', 'frete (R$)', 'cupom ou desconto', 'prazo de entrega (dias)'])
    console.log(`  Pedidos  · ${col.padEnd(38)} ${cov(orderRows, col)}`);
  for (const col of ['variedade', 'torra', 'grão/moído', 'preço unitário (R$)']) console.log(`  Itens    · ${col.padEnd(38)} ${cov(itemRows, col)}`);
  console.log(`  Contatos · WhatsApp ${cov(contactRows, 'WhatsApp')} · e-mail ${cov(contactRows, 'e-mail')}`);
  console.log(`\nEmpresas MEI sem nome fantasia (nome fica vazio para não expor o nome da pessoa): ${stats.meiSemFantasia}`);

  if (PREVIEW) { console.log('\n(prévia — nada foi gravado)'); process.exit(0); }

  // ── GERAR ──
  const ExcelJS = (await import('exceljs')).default;
  fs.mkdirSync(DRIVE_DIR, { recursive: true });
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fluxia';
  const sheets: [string, Row[]][] = [
    ['Clientes', clientRows], ['Pedidos', orderRows], ['Itens', itemRows], ['Produtos', productRows],
    ['Resumo mensal', byMonth as any], ['Resumo por UF', byUF as any], ['Resumo cidades top 20', byCity as any],
    ['Resumo por canal', byChannel as any], ['Resumo por produto', byProduct as any], ['Recompra', repurchase as any],
    ['Sumidos por tipo', goneByType as any], ['Sumidos (lista)', goneList as any],
  ];
  for (const [name, rows] of sheets) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const cols = rows.length ? Object.keys(rows[0]) : ['(sem dados)'];
    ws.columns = cols.map(c => ({ header: c, key: c, width: Math.min(45, Math.max(10, c.length + 2)) }));
    rows.forEach(r => ws.addRow(r));
    ws.getRow(1).font = { bold: true };
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    cols.forEach((c, i) => { if (/R\$/.test(c)) ws.getColumn(i + 1).numFmt = '#,##0.00'; });
  }
  const leiame = wb.addWorksheet('Leia-me');
  [
    'Exportação do Fluxia para marketing — sem dados pessoais (sem telefone, e-mail, CPF/CNPJ, endereço ou nome de pessoa física).',
    `Gerado em ${now.toLocaleString('pt-BR')}. Período: todo o histórico do Fluxia (${orderRows[0]?.['data']} a ${orderRows[orderRows.length - 1]?.['data']}).`,
    'Código do cliente (C0001…) é o mesmo em todas as exportações e no arquivo de contatos (que fica fora do Drive).',
    'Pedidos = vendas; amostras e pedidos na Lixeira não entram. Cliente = pedidos agrupados por CNPJ, CPF, telefone ou nome (mesma regra da página Recorrência).',
    'Valor dos produtos: valor da NF quando há; senão valor da venda sem NF; senão o valor declarado no envio (coluna "origem do valor"). O valor da NF pode incluir frete cobrado na nota.',
    'Frete: custo da etiqueta registrada no Fluxia (só para pedidos com etiqueta emitida/cotada pelo Fluxia).',
    'Intervalo médio entre compras: pedidos com menos de 3 dias de diferença contam como uma compra. Vazio = só uma compra.',
    'Sumidos: sem comprar há mais de 2 vezes o intervalo médio do próprio cliente.',
    'Preço unitário dos itens: preço ATUAL de cadastro do produto no Bling (tabela), não o preço negociado em cada venda. Vazio = item sem produto correspondente no Bling.',
    'Colunas vazias = o Fluxia não tem o dado: tipo de cliente (exceto pessoa física), cupom/desconto, preço por canal, custo/margem, consentimento.',
    'kg de drip: caixa = 100 g, unidade = 10 g.',
  ].forEach(t => leiame.addRow([t]));
  leiame.getColumn(1).width = 160;
  const fileA = path.join(DRIVE_DIR, `marketing-${day(now.toISOString())}.xlsx`);
  await wb.xlsx.writeFile(fileA);

  // Arquivo B — CSV ; com BOM (abre certo no Excel)
  const esc = (v: any) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const headers = Object.keys(contactRows[0] || {});
  const csv = '\uFEFF' + [headers.join(';'), ...contactRows.map(r => headers.map(h => esc(r[h])).join(';'))].join('\r\n');
  const fileB = path.join(LOCAL_DIR, 'contatos.csv');
  fs.writeFileSync(fileB, csv, 'utf8');
  fs.writeFileSync(CODES_FILE, JSON.stringify(codes, null, 1), 'utf8');

  // ── CONFERÊNCIA do arquivo A: nenhum telefone, e-mail, documento ou nome de pessoa física ──
  const check = new ExcelJS.Workbook();
  await check.xlsx.readFile(fileA);
  const problems: string[] = [];
  const patterns: [string, RegExp][] = [
    ['e-mail', /[^\s@]+@[^\s@]+\.[^\s@]+/],
    ['CPF', /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/],
    ['CNPJ', /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/],
    ['telefone', /(\(?\b\d{2}\)?\s?)?\b9?\d{4}[-\s]?\d{4}\b/],
    ['sequência longa de dígitos', /\d{8,}/],
  ];
  check.eachSheet(ws => ws.eachRow((row, rn) => row.eachCell((cell, cn) => {
    if (rn === 1 || ws.name === 'Leia-me') return;
    const v = cell.value;
    if (typeof v !== 'string') return; // números (valores, quantidades, dias) não são dado pessoal
    for (const [label, re] of patterns) if (re.test(v)) problems.push(`${ws.name}!${String.fromCharCode(64 + cn)}${rn}: parece ${label}`);
    // Nome de pessoa física: completo é sempre bloqueado; de uma palavra só (cliente cadastrado só com
    // o primeiro nome) é bloqueado em todas as colunas, menos "primeiro nome do dono" (permitido para empresas)
    const header = String(ws.getRow(1).getCell(cn).value || '');
    const n = N(v);
    if (pfNames.has(n) && (n.includes(' ') || header !== 'primeiro nome do dono')) problems.push(`${ws.name}!${String.fromCharCode(64 + cn)}${rn}: nome de pessoa física`);
  })));
  console.log(`\nArquivo A: ${fileA}`);
  console.log(`Arquivo B: ${fileB} (${contactRows.length} contatos — fora do Drive)`);
  if (problems.length) {
    console.log(`\n⚠ CONFERÊNCIA FALHOU — ${problems.length} célula(s) suspeita(s) no arquivo A:`);
    problems.slice(0, 30).forEach(p => console.log('  ' + p));
    fs.unlinkSync(fileA);
    console.log('O arquivo A foi APAGADO do Drive por segurança. Nada com dado pessoal ficou lá.');
    process.exit(1);
  }
  console.log('\n✓ Conferência do arquivo A: nenhum telefone, e-mail, CPF/CNPJ ou nome de pessoa física.');
  process.exit(0);
}

main().catch(e => { console.error('Erro:', e?.stack || e?.message || e); process.exit(1); });
