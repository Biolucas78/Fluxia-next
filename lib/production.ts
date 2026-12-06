import { Order, OrderStatus, ProductItem } from './types';

// Controle de produção por quantidade. Cada item do pedido guarda quantas unidades já foram
// separadas (separatedQty) e quantas já foram produzidas / estão na prateleira (producedQty).
// A coluna do Kanban (Pedidos → Emb. Separadas → Emb. Prontas) é consequência desses números.
// Pedidos antigos, sem os contadores, têm os valores deduzidos de status + checked (legacyCounts).

type HistoryEntry = NonNullable<Order['statusHistory']>[number];
type ShelfRemoval = NonNullable<Order['shelfRemovals']>[number];

const STATUS_SEQUENCE: OrderStatus[] = ['pedidos', 'embalagens_separadas', 'embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'];
export const PRODUCTION_STATUSES: OrderStatus[] = ['pedidos', 'embalagens_separadas', 'embalagens_prontas'];

const statusIndex = (s: OrderStatus) => STATUS_SEQUENCE.indexOf(s);
export const isProductionStatus = (s: OrderStatus) => PRODUCTION_STATUSES.includes(s);

const toInt = (n: unknown) => Math.max(0, Math.floor(Number(n) || 0));

export const orderLabel = (o: Order) => (o.tradeName || o.clientName || '').trim();

// ─── Chave do produto (agrupa itens iguais entre pedidos) ────────────────────────

export function normalizeGrindForKey(grindType: string): string {
  const g = (grindType || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  if (!g || g === 'n/a') return '';
  const especiais = ['prensa', 'espresso', 'aeropress', 'chemex', 'coado', 'moka', 'turco'];
  if (especiais.some(e => g.includes(e))) return grindType.trim();
  if (g.includes('moido') || g.includes('moida') || g.includes('moidos')) return 'Moido';
  if (g.includes('grao') || g.includes('graos')) return 'Graos';
  return grindType.trim();
}

const isPersonalizado = (p: ProductItem) =>
  (p.productionNotes || '').toLowerCase().includes('personaliz') || (p.name || '').toLowerCase().includes('personaliz');

const simplify = (s: string) => (s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function productKey(p: ProductItem): string {
  const grind = normalizeGrindForKey(p.grindType || '');
  return `${simplify(p.name)} ${simplify(p.weight)}${grind ? ` (${simplify(grind)})` : ''}${isPersonalizado(p) ? '_pers' : ''}`;
}

export function productDisplayName(p: ProductItem): string {
  const grind = normalizeGrindForKey(p.grindType || '');
  const nameHasPers = (p.name || '').toLowerCase().includes('personaliz');
  return `${(p.name || '').trim()} ${(p.weight || '').trim()}${grind ? ` (${grind})` : ''}${isPersonalizado(p) && !nameHasPers ? ' · Personalizado' : ''}`;
}

// ─── Contadores por item ─────────────────────────────────────────────────────────

export interface LineCounts { sep: number; prod: number }

export const hasExplicitCounts = (p: ProductItem) =>
  typeof p.separatedQty === 'number' && typeof p.producedQty === 'number';

function clampCounts(c: LineCounts, q: number): LineCounts {
  const prod = Math.min(toInt(c.prod), q);
  return { prod, sep: Math.min(toInt(c.sep), q - prod) };
}

// Significado antigo do checkbox, que mudava conforme a coluna.
function legacyCounts(order: Order, p: ProductItem, status: OrderStatus = order.status): LineCounts {
  const q = toInt(p.quantity);
  if (status === 'pedidos') {
    if (!p.checked) return { sep: 0, prod: 0 };
    // A retirada antiga da prateleira mandava o pedido de volta pra Pedidos mantendo
    // marcados os itens que já estavam prontos.
    return order.shelfRemovals?.length ? { sep: 0, prod: q } : { sep: q, prod: 0 };
  }
  if (status === 'embalagens_separadas') return p.checked ? { sep: 0, prod: q } : { sep: q, prod: 0 };
  return { sep: 0, prod: q };
}

export function getLineCounts(order: Order, p: ProductItem): LineCounts {
  const q = toInt(p.quantity);
  if (!isProductionStatus(order.status)) return { sep: 0, prod: q };
  if (hasExplicitCounts(p)) return clampCounts({ sep: p.separatedQty!, prod: p.producedQty! }, q);
  return legacyCounts(order, p);
}

// Em Emb. Prontas o checkbox significa "já foi pra caixa" — esse item não está mais na prateleira.
export const isBoxed = (order: Order, p: ProductItem) => order.status === 'embalagens_prontas' && !!p.checked;

export const shelfUnits = (order: Order, p: ProductItem) =>
  isProductionStatus(order.status) && !isBoxed(order, p) ? getLineCounts(order, p).prod : 0;

// Desfalque: unidades perdidas que ainda não voltaram (nem separadas nem prontas).
export const lineShort = (order: Order, p: ProductItem) =>
  isProductionStatus(order.status) ? toInt(p.shortQty) : 0;

// Acerta os campos derivados: desfalque ≤ o que falta; café do Estoque ≤ separadas + prontas.
function settleShort(p: ProductItem): ProductItem {
  let out = p;
  const sep = toInt(p.separatedQty);
  const prod = toInt(p.producedQty);
  const gap = Math.max(0, toInt(p.quantity) - sep - prod);
  const short = Math.min(toInt(p.shortQty), gap);
  if (short > 0) {
    if (short !== p.shortQty) out = { ...out, shortQty: short };
  } else if (out.shortQty !== undefined) {
    const { shortQty: _omit, ...rest } = out;
    out = rest;
  }
  if (out.stockQty !== undefined) {
    const stock = Math.min(toInt(out.stockQty), sep + prod);
    if (stock > 0) {
      if (stock !== out.stockQty) out = { ...out, stockQty: stock };
    } else {
      const { stockQty: _omit, ...rest } = out;
      out = rest;
    }
  }
  return out;
}

// Planejamento de Torra: quantas unidades do item ainda precisam de café torrado (needed) e
// quantas já consumiram café do estoque a granel (used). Unidades vindas do Estoque (pacotes
// com zíper) já têm café — não entram em nenhum dos dois. Elas entram como separadas; conta-se
// que continuam entre as separadas enquanto houver, e o que passou disso já foi produzido.
export function roastUnits(order: Order, p: ProductItem): { needed: number; used: number } {
  const q = toInt(p.quantity);
  const { sep, prod } = getLineCounts(order, p);
  const stock = Math.min(toInt(p.stockQty), sep + prod);
  const stockInSep = Math.min(stock, sep);
  const stockInProd = stock - stockInSep;
  return { needed: Math.max(0, q - prod - stockInSep), used: Math.max(0, prod - stockInProd) };
}

// ─── Sobra da prateleira (embalagens prontas sem pedido) ─────────────────────────
// Guardada em settings/shelf_surplus_{dev|prod}. Pedido novo pega dela automaticamente.

export interface SurplusEntry {
  qty: number;
  name: string;
  weight: string;
  grindType: ProductItem['grindType'];
  productionNotes?: string;
}
export type ShelfSurplus = Record<string, SurplusEntry>;

export const surplusQty = (s: ShelfSurplus | undefined, key: string) => toInt(s?.[key]?.qty);
export const surplusDisplay = (e: SurplusEntry) =>
  productDisplayName({ id: '', quantity: e.qty, checked: false, ...e });

export const sampleOf = (p: Pick<ProductItem, 'name' | 'weight' | 'grindType' | 'productionNotes'>): Omit<SurplusEntry, 'qty'> => ({
  name: p.name,
  weight: p.weight,
  grindType: p.grindType,
  ...(p.productionNotes ? { productionNotes: p.productionNotes } : {}),
});

export function setSurplusQty(s: ShelfSurplus, key: string, qty: number, sample?: Omit<SurplusEntry, 'qty'>): ShelfSurplus {
  const next = { ...s };
  const q = toInt(qty);
  if (q <= 0) {
    delete next[key];
    return next;
  }
  const base = next[key] || sample;
  if (!base) return next;
  next[key] = { ...base, qty: q };
  return next;
}

// Quantas embalagens prontas daquele produto o sistema acha que estão na prateleira.
export function shelfCount(allOrders: Order[], key: string, surplus?: ShelfSurplus, excludeId?: string): number {
  let total = surplusQty(surplus, key);
  for (const o of allOrders) {
    if (o.isDeleted || o.archived || o.id === excludeId || !isProductionStatus(o.status)) continue;
    for (const p of o.products) if (productKey(p) === key) total += shelfUnits(o, p);
  }
  return total;
}

function deriveChecked(status: OrderStatus, p: ProductItem, c: LineCounts, keepBoxed: boolean): boolean {
  const q = toInt(p.quantity);
  if (status === 'pedidos') return c.sep + c.prod >= q;
  if (status === 'embalagens_separadas') return c.prod >= q;
  if (status === 'embalagens_prontas') return keepBoxed ? !!p.checked : false;
  return !!p.checked;
}

export function computeAutoStatus(order: Order): OrderStatus {
  if (!isProductionStatus(order.status) || order.products.length === 0) return order.status;
  let allSep = true;
  let allProd = true;
  for (const p of order.products) {
    const q = toInt(p.quantity);
    const c = getLineCounts(order, p);
    if (c.prod < q) allProd = false;
    if (c.sep + c.prod < q) allSep = false;
  }
  return allProd ? 'embalagens_prontas' : allSep ? 'embalagens_separadas' : 'pedidos';
}

// ─── Prioridade de envio ─────────────────────────────────────────────────────────

export type ShipPriority = 'hoje' | 'amanha' | 'semana' | 'proxima_semana';

export const SHIP_PRIORITY_LABELS: Record<ShipPriority, string> = {
  hoje: 'Enviar hoje',
  amanha: 'Enviar amanhã',
  semana: 'Esta semana',
  proxima_semana: 'Próxima semana',
};

const pad = (n: number) => String(n).padStart(2, '0');
export const localDateStr = (d: Date = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function dateStrPlusDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

// Domingo da semana (segunda a domingo) de `date`, avançando `weeksAhead` semanas.
function weekEndStr(date: Date, weeksAhead = 0) {
  const d = new Date(date);
  const daysSinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - daysSinceMonday + 6 + 7 * weeksAhead);
  return localDateStr(d);
}

// "Esta semana" = semana em que o pedido entrou; "Próxima semana" = a seguinte.
export function shipByForChoice(choice: ShipPriority, createdAt?: string): { shipBy: string; shipByMode: 'dia' | 'semana' } {
  if (choice === 'hoje') return { shipBy: localDateStr(), shipByMode: 'dia' };
  if (choice === 'amanha') return { shipBy: dateStrPlusDays(1), shipByMode: 'dia' };
  const parsed = createdAt ? new Date(createdAt) : new Date();
  const base = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return { shipBy: weekEndStr(base, choice === 'semana' ? 0 : 1), shipByMode: 'semana' };
}

// Guarda a data-limite; o rótulo é relativo a hoje (marcado "amanhã" vira "hoje" no dia
// seguinte; prazo vencido também aparece como "hoje").
export function getShipPriority(order: Order): ShipPriority | null {
  if (!order.shipBy) return null;
  if (order.shipBy <= localDateStr()) return 'hoje';
  if (order.shipByMode === 'semana') {
    return order.shipBy <= weekEndStr(new Date()) ? 'semana' : 'proxima_semana';
  }
  if (order.shipBy === dateStrPlusDays(1)) return 'amanha';
  return null;
}

// Prazo efetivo pra ordenar: vencido conta como hoje; sem prazo vai pro fim.
const deadlineKey = (o: Order) => {
  if (!o.shipBy) return '9999-12-31';
  const today = localDateStr();
  return o.shipBy < today ? today : o.shipBy;
};

// Ordem de preferência na composição: prazo mais curto (hoje → amanhã → esta semana →
// próxima semana) → sem prazo; empate → prazo por dia antes do por semana → mais antigo.
export function compareOrderRank(a: Order, b: Order): number {
  const da = deadlineKey(a);
  const db = deadlineKey(b);
  if (da !== db) return da < db ? -1 : 1;
  const ma = a.shipBy && a.shipByMode === 'semana' ? 1 : 0;
  const mb = b.shipBy && b.shipByMode === 'semana' ? 1 : 0;
  if (ma !== mb) return ma - mb;
  const t = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  if (t !== 0 && !Number.isNaN(t)) return t;
  return a.id.localeCompare(b.id);
}

// ─── Área de trabalho das operações ──────────────────────────────────────────────

interface Work {
  now: string;
  orders: Map<string, Order>; // cópias com contadores explícitos
  // Estado anterior já com contadores explícitos — é o que vai pro histórico "Retornar";
  // sem os contadores, desfazer uma separação parcial não teria efeito.
  original: Map<string, Order>;
  changed: Set<string>;
  notes: Map<string, HistoryEntry[]>;
  removals: Map<string, ShelfRemoval[]>;
}

function createWork(allOrders: Order[], now: string): Work {
  const orders = new Map<string, Order>();
  const original = new Map<string, Order>();
  for (const o of allOrders) {
    if (o.isDeleted || o.archived || !isProductionStatus(o.status)) continue;
    const products = o.products.map(p => {
      const c = getLineCounts(o, p);
      return { ...p, separatedQty: c.sep, producedQty: c.prod };
    });
    original.set(o.id, { ...o, products });
    orders.set(o.id, { ...o, products: products.map(p => ({ ...p })) });
  }
  return { now, orders, original, changed: new Set(), notes: new Map(), removals: new Map() };
}

const ranked = (work: Work) => [...work.orders.values()].sort(compareOrderRank);

const lineMissing = (p: ProductItem) => toInt(p.quantity) - p.separatedQty! - p.producedQty!;

function addNote(work: Work, id: string, action: string, details: string) {
  const list = work.notes.get(id) || [];
  list.push({ action, details, timestamp: work.now });
  work.notes.set(id, list);
}

function finalize(work: Work, autoStatus: boolean): Order[] {
  const result: Order[] = [];
  for (const id of work.changed) {
    const o = work.orders.get(id)!;
    const orig = work.original.get(id)!;
    const status = autoStatus ? computeAutoStatus(o) : o.status;
    const statusChanged = status !== orig.status;
    const products = o.products.map(p => settleShort({
      ...p,
      checked: deriveChecked(status, p, { sep: p.separatedQty!, prod: p.producedQty! }, !statusChanged),
    }));
    const statusHistory = [...(o.statusHistory || []), ...(work.notes.get(id) || [])];
    if (statusChanged) {
      statusHistory.push({ status, action: 'Movido automaticamente pela produção', timestamp: work.now });
    }
    const shelfRemovals = statusIndex(status) >= statusIndex('embalagens_prontas')
      ? []
      : [...(o.shelfRemovals || []), ...(work.removals.get(id) || [])];
    result.push({ ...o, status, products, statusHistory, shelfRemovals });
  }
  return result;
}

export interface Allocation { orderId: string; name: string; qty: number }

export interface OperationResult {
  updates: Order[];        // pedidos alterados, prontos pra gravar
  originals: Order[];      // como estavam antes (pro histórico "Retornar")
  allocations: Allocation[];
}

// ─── Dashboard: confirmar separação de N unidades ────────────────────────────────

export interface SeparationResult extends OperationResult {
  fromSurplus: number; // prontas da sobra da prateleira que foram para os pedidos
  fromStock: number;   // pacotes do Estoque que foram para os pedidos (contam como separados)
}

// Separação com escolha do usuário: primeiro a sobra da prateleira (prontas), depois o Estoque
// (pacotes com zíper = separados), por fim as embalagens separadas agora. Tudo por prioridade.
// Nada disso acontece sozinho — quem decide usar a sobra/o Estoque é o usuário, na janela.
export function allocateSeparation(
  allOrders: Order[], key: string, qty: number, now: string,
  free: { surplus?: number; stock?: number; display?: string } = {},
): SeparationResult {
  const work = createWork(allOrders, now);
  const display = free.display || key;
  const given = new Map<string, number>();
  const addGiven = (list: Allocation[]) => list.forEach(a => given.set(a.orderId, (given.get(a.orderId) || 0) + a.qty));
  let fromSurplus = 0;
  let fromStock = 0;
  if (toInt(free.surplus) > 0) {
    const r = distributeReady(work, key, toInt(free.surplus), 'Usou a sobra da prateleira',
      n => `${n}× ${display} prontos sem pedido`, false);
    fromSurplus = toInt(free.surplus) - r.left;
    addGiven(r.allocations);
  }
  if (toInt(free.stock) > 0) {
    const r = distributeStock(work, key, toInt(free.stock), 'Usou o Estoque',
      n => `${n}× ${display} (pacotes com zíper — contam como separadas)`);
    fromStock = toInt(free.stock) - r.left;
    addGiven(r.allocations);
  }
  let left = toInt(qty);
  for (const o of ranked(work)) {
    if (left <= 0) break;
    let g = 0;
    o.products = o.products.map(p => {
      if (left <= 0 || productKey(p) !== key) return p;
      const missing = lineMissing(p);
      if (missing <= 0) return p;
      const t = Math.min(missing, left);
      left -= t;
      g += t;
      return { ...p, separatedQty: p.separatedQty! + t };
    });
    if (g > 0) {
      work.changed.add(o.id);
      addGiven([{ orderId: o.id, name: orderLabel(o), qty: g }]);
    }
  }
  const allocations: Allocation[] = [...given].map(([id, n]) => ({ orderId: id, name: orderLabel(work.orders.get(id)!), qty: n }));
  return {
    updates: finalize(work, true),
    originals: [...work.changed].map(id => work.original.get(id)!),
    allocations,
    fromSurplus,
    fromStock,
  };
}

// ─── Dashboard: confirmar produção de N unidades separadas ───────────────────────

export function allocateProduction(allOrders: Order[], key: string, qty: number, now: string): OperationResult {
  const work = createWork(allOrders, now);
  let left = toInt(qty);
  const allocations: Allocation[] = [];
  for (const o of ranked(work)) {
    if (left <= 0) break;
    let given = 0;
    o.products = o.products.map(p => {
      if (left <= 0 || productKey(p) !== key || p.separatedQty! <= 0) return p;
      const t = Math.min(p.separatedQty!, left);
      left -= t;
      given += t;
      return { ...p, separatedQty: p.separatedQty! - t, producedQty: p.producedQty! + t };
    });
    if (given > 0) {
      work.changed.add(o.id);
      allocations.push({ orderId: o.id, name: orderLabel(o), qty: given });
    }
  }
  return { updates: finalize(work, true), originals: [...work.changed].map(id => work.original.get(id)!), allocations };
}

// ─── Retirada da prateleira ──────────────────────────────────────────────────────

export interface WithdrawOptions {
  targetId?: string | null;
  targetLabel?: string;
  // true: o pedido-destino recebe as unidades aqui; false: quem chamou já cuida do destino
  targetReceives: boolean;
  now: string;
  surplus?: number;          // sobra da prateleira desse produto — sai dela primeiro
  display?: string;
  reason?: 'retirada' | 'ajuste';
}

export interface WithdrawResult extends OperationResult {
  taken: Allocation[];      // de quais pedidos saíram as unidades prontas
  lent: Array<{ from: string; to: string; qty: number }>; // separadas emprestadas
  targetGot: number;
  fromSurplus: number;      // quanto saiu da sobra (sem pedido)
}

function fillSeparated(order: Order, key: string, amount: number): number {
  let left = amount;
  order.products = order.products.map(p => {
    if (left <= 0 || productKey(p) !== key) return p;
    const missing = lineMissing(p);
    if (missing <= 0) return p;
    const t = Math.min(missing, left);
    left -= t;
    return { ...p, separatedQty: p.separatedQty! + t };
  });
  return amount - left;
}

const keyDeficit = (order: Order, key: string) =>
  order.products.reduce((acc, p) => acc + (productKey(p) === key ? Math.max(0, lineMissing(p)) : 0), 0);

export function withdrawFromShelf(allOrders: Order[], key: string, qty: number, opts: WithdrawOptions): WithdrawResult {
  const work = createWork(allOrders, opts.now);
  const targetId = opts.targetId || null;
  const target = targetId ? work.orders.get(targetId) : undefined;
  let left = toInt(qty);

  if (target && opts.targetReceives) {
    const room = target.products.reduce((acc, p) => acc + (productKey(p) === key ? toInt(p.quantity) - p.producedQty! : 0), 0);
    left = Math.min(left, room);
  }

  let display = opts.display || '';
  const taken: Allocation[] = [];
  const isAdjust = opts.reason === 'ajuste';

  // Sai primeiro da sobra (não é de ninguém), depois de quem pode esperar mais:
  // sem prioridade e mais novo.
  const fromSurplus = Math.min(toInt(opts.surplus), left);
  left -= fromSurplus;

  const sources = ranked(work).filter(o => o.id !== targetId).reverse();
  for (const s of sources) {
    if (left <= 0) break;
    let t = 0;
    s.products = s.products.map(p => {
      if (left <= 0 || productKey(p) !== key || isBoxed(s, p) || p.producedQty! <= 0) return p;
      const take = Math.min(p.producedQty!, left);
      left -= take;
      t += take;
      display = display || productDisplayName(p);
      return { ...p, producedQty: p.producedQty! - take, shortQty: toInt(p.shortQty) + take };
    });
    const line = s.products.find(p => productKey(p) === key);
    if (t > 0 && line) {
      work.changed.add(s.id);
      taken.push({ orderId: s.id, name: orderLabel(s), qty: t });
      work.removals.set(s.id, [
        ...(work.removals.get(s.id) || []),
        { productName: line.name, weight: line.weight, grindType: line.grindType, qty: t, timestamp: opts.now },
      ]);
      if (isAdjust) {
        addNote(work, s.id, 'Gestão da prateleira', `${t}× ${display} retirado(s) da prateleira (sem pedido)`);
      } else {
        addNote(work, s.id, 'Retirada da prateleira',
          `${t}× ${display} retirado(s) ${opts.targetLabel ? `para o pedido de ${opts.targetLabel}` : 'para venda direta'}`);
      }
    }
  }

  const totalTaken = fromSurplus + taken.reduce((acc, a) => acc + a.qty, 0);
  const sourceNames = [...(fromSurplus > 0 ? ['sobra da prateleira'] : []), ...taken.map(a => `pedido de ${a.name}`)];

  // O destino recebe as unidades prontas; embalagens separadas que ele tinha pra esse item
  // ficam sobrando e vão repor quem perdeu.
  let freedSep = 0;
  let targetGot = 0;
  if (target && opts.targetReceives && totalTaken > 0) {
    let give = totalTaken;
    target.products = target.products.map(p => {
      if (give <= 0 || productKey(p) !== key) return p;
      const q = toInt(p.quantity);
      const room = q - p.producedQty!;
      if (room <= 0) return p;
      const t = Math.min(room, give);
      give -= t;
      targetGot += t;
      const prod = p.producedQty! + t;
      const sep = Math.min(p.separatedQty!, q - prod);
      freedSep += p.separatedQty! - sep;
      return { ...p, producedQty: prod, separatedQty: sep };
    });
    work.changed.add(target.id);
    addNote(work, target.id, 'Itens retirados da prateleira',
      `${targetGot}× ${display} (${sourceNames.join(', ')})`);
  }

  // Quem perdeu unidades prontas tenta repor com embalagens já separadas: primeiro as que
  // sobraram no destino, depois as de pedidos de menor prioridade (que voltam a ter demanda).
  const lent: WithdrawResult['lent'] = [];
  const losers = taken.map(a => work.orders.get(a.orderId)!).sort(compareOrderRank);
  for (const s of losers) {
    let deficit = keyDeficit(s, key);
    if (deficit <= 0) continue;

    if (freedSep > 0 && target) {
      const used = fillSeparated(s, key, Math.min(freedSep, deficit));
      if (used > 0) {
        freedSep -= used;
        deficit -= used;
        lent.push({ from: orderLabel(target), to: orderLabel(s), qty: used });
        addNote(work, s.id, 'Reposição com embalagens separadas', `${used}× ${display} vinda(s) do pedido de ${orderLabel(target)}`);
      }
    }

    const lenders = ranked(work)
      .filter(l => l.id !== s.id && l.id !== targetId && compareOrderRank(l, s) > 0)
      .reverse();
    for (const l of lenders) {
      if (deficit <= 0) break;
      let t = 0;
      l.products = l.products.map(p => {
        if (deficit - t <= 0 || productKey(p) !== key || p.separatedQty! <= 0) return p;
        const take = Math.min(p.separatedQty!, deficit - t);
        t += take;
        return { ...p, separatedQty: p.separatedQty! - take, shortQty: toInt(p.shortQty) + take };
      });
      if (t > 0) {
        fillSeparated(s, key, t);
        deficit -= t;
        work.changed.add(l.id);
        lent.push({ from: orderLabel(l), to: orderLabel(s), qty: t });
        addNote(work, l.id, 'Embalagens separadas emprestadas', `${t}× ${display} passada(s) para o pedido de ${orderLabel(s)}`);
        addNote(work, s.id, 'Reposição com embalagens separadas', `${t}× ${display} vinda(s) do pedido de ${orderLabel(l)}`);
      }
    }
  }

  return {
    updates: finalize(work, true),
    originals: [...work.changed].map(id => work.original.get(id)!),
    allocations: taken,
    taken,
    lent,
    targetGot,
    fromSurplus,
  };
}

// ─── Embalagens prontas "novas" (sobra encontrada / sobra guardada) ─────────────
// Vão primeiro pra parte que ninguém separou ainda (sem trocar nada de cliente), por
// prioridade; o que sobrar substitui embalagens só separadas (elas ficam livres).

// fillSeparated=false: só preenche o que falta (não troca embalagens já separadas por prontas).
function distributeReady(work: Work, key: string, qty: number, action: string, detail: (n: number) => string, fillSeparated = true) {
  let left = toInt(qty);
  const given = new Map<string, number>();
  const give = (o: Order, room: (p: ProductItem) => number) => {
    let g = 0;
    o.products = o.products.map(p => {
      if (left <= 0 || productKey(p) !== key) return p;
      const r = room(p);
      if (r <= 0) return p;
      const t = Math.min(r, left);
      left -= t;
      g += t;
      const q = toInt(p.quantity);
      const prod = p.producedQty! + t;
      return { ...p, producedQty: prod, separatedQty: Math.min(p.separatedQty!, q - prod) };
    });
    if (g > 0) {
      work.changed.add(o.id);
      given.set(o.id, (given.get(o.id) || 0) + g);
    }
  };
  for (const o of ranked(work)) { if (left <= 0) break; give(o, lineMissing); }
  if (fillSeparated) for (const o of ranked(work)) { if (left <= 0) break; give(o, p => p.separatedQty!); }
  const allocations: Allocation[] = [];
  for (const [id, n] of given) {
    const o = work.orders.get(id)!;
    allocations.push({ orderId: id, name: orderLabel(o), qty: n });
    addNote(work, id, action, detail(n));
  }
  return { allocations, left };
}

// ─── Ajustar a contagem da prateleira ────────────────────────────────────────────

export interface AdjustResult extends OperationResult {
  before: number;
  after: number;
  taken: Allocation[];      // pedidos que perderam (contou menos)
  lent: WithdrawResult['lent'];
  received: Allocation[];   // pedidos que receberam (contou mais)
  fromSurplus: number;
  toSurplus: number;
  surplusAfter: number;
}

export function adjustShelf(
  allOrders: Order[], key: string, realCount: number, surplus: number, display: string, now: string,
): AdjustResult {
  const before = shelfCount(allOrders, key) + toInt(surplus);
  const after = toInt(realCount);
  if (after < before) {
    const r = withdrawFromShelf(allOrders, key, before - after, {
      targetReceives: false, surplus, display, reason: 'ajuste', now,
    });
    return { ...r, before, after, received: [], toSurplus: 0, surplusAfter: toInt(surplus) - r.fromSurplus };
  }
  // Colocar na prateleira vira SOBRA (sem pedido). Nenhum pedido pega sozinho — a sobra só vai
  // para um pedido quando o usuário escolhe usá-la na separação (Demanda de Embalagens).
  const added = Math.max(0, after - before);
  void display; void now;
  return {
    updates: [], originals: [], allocations: [],
    before, after, taken: [], lent: [], received: [],
    fromSurplus: 0, toSurplus: added, surplusAfter: toInt(surplus) + added,
  };
}

// ─── Pedido novo pega da sobra ───────────────────────────────────────────────────

export interface CaptureResult extends OperationResult {
  surplusAfter: ShelfSurplus;
  stockAfter: ShelfSurplus;
  used: Array<{ key: string; display: string; qty: number }>;      // da sobra da prateleira (prontas)
  usedStock: Array<{ key: string; display: string; qty: number }>; // do Estoque (separadas)
}

// Pedido novo pega primeiro da sobra da prateleira (prontas) e, no que ainda faltar, do Estoque
// (pacotes com zíper → contam como separadas).
export function captureSurplus(allOrders: Order[], surplus: ShelfSurplus, now: string, stock: ShelfSurplus = {}): CaptureResult {
  const work = createWork(allOrders, now);
  let surplusAfter = { ...surplus };
  let stockAfter = { ...stock };
  const allocations: Allocation[] = [];
  const used: CaptureResult['used'] = [];
  const usedStock: CaptureResult['usedStock'] = [];
  for (const [key, entry] of Object.entries(surplus)) {
    const qty = toInt(entry?.qty);
    if (qty <= 0) continue;
    const display = surplusDisplay(entry);
    const r = distributeReady(work, key, qty, 'Pegou da sobra da prateleira', n => `${n}× ${display} prontos sem pedido`);
    const n = qty - r.left;
    if (n > 0) {
      used.push({ key, display, qty: n });
      allocations.push(...r.allocations);
      surplusAfter = setSurplusQty(surplusAfter, key, r.left);
    }
  }
  for (const [key, entry] of Object.entries(stock)) {
    const qty = toInt(entry?.qty);
    if (qty <= 0) continue;
    const display = surplusDisplay(entry);
    const r = distributeStock(work, key, qty, 'Pegou do Estoque', n => `${n}× ${display} (pacotes com zíper — contam como separadas)`);
    const n = qty - r.left;
    if (n > 0) {
      usedStock.push({ key, display, qty: n });
      allocations.push(...r.allocations);
      stockAfter = setSurplusQty(stockAfter, key, r.left);
    }
  }
  return {
    updates: finalize(work, true),
    originals: [...work.changed].map(id => work.original.get(id)!),
    allocations,
    surplusAfter,
    stockAfter,
    used,
    usedStock,
  };
}

// ─── Estoque (pacotes com zíper: café que sobrou da torra, sem pedido) ───────────
// Guardado em settings/estoque_pacotes_{dev|prod}, mesmo formato da sobra. Conta como embalagem
// separada: o pedido que pega fica com o item separado (e o café já está dentro — stockQty).

function distributeStock(work: Work, key: string, qty: number, action: string, detail: (n: number) => string) {
  let left = toInt(qty);
  const allocations: Allocation[] = [];
  for (const o of ranked(work)) {
    if (left <= 0) break;
    let g = 0;
    o.products = o.products.map(p => {
      if (left <= 0 || productKey(p) !== key) return p;
      const missing = lineMissing(p);
      if (missing <= 0) return p;
      const t = Math.min(missing, left);
      left -= t;
      g += t;
      return { ...p, separatedQty: p.separatedQty! + t, stockQty: toInt(p.stockQty) + t };
    });
    if (g > 0) {
      work.changed.add(o.id);
      allocations.push({ orderId: o.id, name: orderLabel(o), qty: g });
      addNote(work, o.id, action, detail(g));
    }
  }
  return { allocations, left };
}

// Gestão do Estoque: colocar pacotes completa quem está esperando aquele produto (por prioridade)
// e o resto fica no Estoque; retirar só mexe no que não tem pedido.
export function adjustStock(
  allOrders: Order[], key: string, newCount: number, stockQty: number, display: string, now: string,
): AdjustResult {
  // Colocar só guarda no Estoque; retirar só tira do Estoque. Nenhum pedido muda — o Estoque só vai
  // para um pedido quando o usuário escolhe usá-lo na separação (Demanda de Embalagens).
  const before = toInt(stockQty);
  const after = toInt(newCount);
  void allOrders; void display; void now;
  return {
    updates: [], originals: [], allocations: [],
    before, after, taken: [], lent: [], received: [],
    fromSurplus: after < before ? before - after : 0,
    toSurplus: after > before ? after - before : 0,
    surplusAfter: after,
  };
}

// ─── Pedido que pula etapas (Pedidos/Emb. Separadas → Caixa Montada, Enviado, Entregue) ──
// O que faltava ficar pronto veio da prateleira ou foi montado na hora — quem decide é o
// usuário, numa janela de confirmação (components/ShelfDecisionHost.tsx).

export interface JumpNeed { key: string; display: string; need: number; available: number }
export type ShelfPlan = Record<string, number>;

export const isShelfJump = (prev: Order | undefined, incoming: Order) =>
  !!prev && !!incoming.status && isProductionStatus(prev.status)
  && statusIndex(incoming.status) > statusIndex('embalagens_prontas');

export function jumpNeeds(prev: Order | undefined, incoming: Order, allOrders: Order[], surplus?: ShelfSurplus): JumpNeed[] {
  if (!prev || !isShelfJump(prev, incoming)) return [];
  const next: Order = { ...prev, ...incoming };
  const prevById = new Map(prev.products.map(p => [p.id, p]));
  const needs = new Map<string, JumpNeed>();
  for (const p of next.products) {
    const pp = prevById.get(p.id);
    const c = pp ? getLineCounts(prev, pp) : { sep: 0, prod: 0 };
    const need = toInt(p.quantity) - c.prod;
    if (need <= 0) continue;
    const key = productKey(p);
    const entry = needs.get(key) || { key, display: productDisplayName(p), need: 0, available: 0 };
    entry.need += need;
    needs.set(key, entry);
  }
  for (const n of needs.values()) n.available = shelfCount(allOrders, n.key, surplus, prev.id);
  return [...needs.values()];
}

export const defaultShelfPlan = (needs: JumpNeed[]): ShelfPlan =>
  Object.fromEntries(needs.map(n => [n.key, Math.min(n.need, n.available)]));

// ─── Normalização de qualquer gravação de pedido ─────────────────────────────────
// Chamada por handleUpdateOrder (lib/hooks.ts). Traduz o que as telas fazem com o checkbox/coluna
// para os contadores. Regra: mover o pedido de coluna NÃO mexe na prateleira de ninguém — a única
// exceção é o pulo pra Caixa Montada/Enviado/Entregue, e aí quem decide o que saiu da prateleira é
// o usuário (ctx.shelfPlan, vindo da janela de confirmação).

export interface NormalizeResult {
  primary: Order;
  others: Order[];
  notice?: string;
  surplusAfter?: ShelfSurplus; // só quando a sobra mudou
}

export interface NormalizeContext {
  surplus?: ShelfSurplus;
  shelfPlan?: ShelfPlan;
}

export function normalizeOrderUpdate(
  prev: Order | undefined, incoming: Order, allOrders: Order[], now: string, ctx: NormalizeContext = {},
): NormalizeResult {
  if (!prev || (incoming.products === undefined && incoming.status === undefined)) {
    return { primary: incoming, others: [] };
  }
  const next: Order = { ...prev, ...incoming };
  const prevStatus = prev.status;
  const status = next.status;
  if (!isProductionStatus(prevStatus) && !isProductionStatus(status)) {
    return { primary: incoming, others: [] };
  }

  const prevById = new Map(prev.products.map(p => [p.id, p]));
  const explicit = next.products.some(p => {
    if (!hasExplicitCounts(p)) return false;
    const pp = prevById.get(p.id);
    return !pp || !hasExplicitCounts(pp) || pp.separatedQty !== p.separatedQty || pp.producedQty !== p.producedQty;
  });

  const withCounts = (p: ProductItem, c: LineCounts, keepBoxed: boolean): ProductItem => {
    const cc = clampCounts(c, toInt(p.quantity));
    return settleShort({ ...p, separatedQty: cc.sep, producedQty: cc.prod, checked: deriveChecked(status, p, cc, keepBoxed) });
  };

  // Gravação que já traz os contadores (Dashboard, contador do item, histórico "Retornar"): confia neles.
  if (explicit) {
    const products = next.products.map(p => {
      const c = hasExplicitCounts(p) ? { sep: p.separatedQty!, prod: p.producedQty! } : legacyCounts(next, p);
      return withCounts(p, c, prevStatus === status);
    });
    return { primary: { ...incoming, products }, others: [] };
  }

  // Mesma coluna: marcar/desmarcar item no card ou no modal, editar quantidade etc.
  if (status === prevStatus) {
    const products = next.products.map(p => {
      const q = toInt(p.quantity);
      const pp = prevById.get(p.id);
      let c = pp ? getLineCounts(prev, pp) : legacyCounts(next, p);
      if (pp && !!p.checked !== !!pp.checked) {
        if (status === 'pedidos') c = p.checked ? { prod: c.prod, sep: q - c.prod } : { prod: c.prod, sep: 0 };
        else if (status === 'embalagens_separadas') c = p.checked ? { prod: q, sep: 0 } : { prod: 0, sep: q };
      }
      return withCounts(p, c, true);
    });
    return { primary: { ...incoming, products }, others: [] };
  }

  // Voltou de coluna: mantém o que cada item já tinha (separado/pronto) — mover pra trás não
  // tira nada da prateleira. Exceção: "Retornar" de histórico antigo (sem contadores) segue o checkbox.
  if (statusIndex(status) < statusIndex(prevStatus)) {
    const products = next.products.map(p => {
      const pp = prevById.get(p.id);
      const oldUndo = !hasExplicitCounts(p) && pp && hasExplicitCounts(pp);
      const c = pp && !oldUndo ? getLineCounts(prev, pp) : legacyCounts(next, p, status);
      return withCounts(p, c, true);
    });
    return { primary: { ...incoming, products }, others: [] };
  }

  // Avançou de coluna manualmente.
  // → Emb. Separadas: o que faltava foi separado. → Emb. Prontas: foi tudo produzido pra ele.
  // Nenhum dos dois mexe em outro pedido.
  const needs = new Map<string, { need: number; display: string }>();
  const products = next.products.map(p => {
    const q = toInt(p.quantity);
    const pp = prevById.get(p.id);
    const c = pp ? getLineCounts(prev, pp) : { sep: 0, prod: 0 };
    if (status === 'embalagens_separadas') {
      return withCounts(p, { prod: c.prod, sep: q - c.prod }, false);
    }
    const notReady = q - c.prod;
    if (notReady > 0 && statusIndex(status) > statusIndex('embalagens_prontas')) {
      const key = productKey(p);
      const entry = needs.get(key) || { need: 0, display: productDisplayName(p) };
      entry.need += notReady;
      needs.set(key, entry);
    }
    return withCounts(p, { prod: q, sep: 0 }, false);
  });

  const extraHistory: HistoryEntry[] = [];
  const othersById = new Map<string, Order>();
  let notice: string | undefined;
  let surplusAfter: ShelfSurplus | undefined;

  // Pulou pra Caixa Montada / Enviado / Entregue sem ter tudo pronto: o plano diz quanto de cada
  // produto saiu da prateleira; o resto foi separado e produzido na hora.
  if (needs.size > 0) {
    let current = allOrders;
    let surplus = ctx.surplus || {};
    const plan = ctx.shelfPlan || {};
    const fromShelf: string[] = [];
    const fresh: string[] = [];
    const sources = new Set<string>();
    for (const [key, { need, display }] of needs) {
      const want = Math.min(need, toInt(plan[key]));
      let got = 0;
      if (want > 0) {
        const r = withdrawFromShelf(current, key, want, {
          targetId: next.id,
          targetLabel: orderLabel(next),
          targetReceives: false,
          surplus: surplusQty(surplus, key),
          display,
          now,
        });
        got = r.fromSurplus + r.taken.reduce((acc, a) => acc + a.qty, 0);
        if (r.fromSurplus > 0) {
          sources.add('sobra da prateleira');
          surplus = setSurplusQty(surplus, key, surplusQty(surplus, key) - r.fromSurplus);
          surplusAfter = surplus;
        }
        r.taken.forEach(a => sources.add(`pedido de ${a.name}`));
        const byId = new Map(r.updates.map(u => [u.id, u]));
        current = current.map(o => byId.get(o.id) || o);
        r.updates.forEach(u => othersById.set(u.id, u));
      }
      if (got > 0) fromShelf.push(`${got}× ${display}`);
      if (need - got > 0) fresh.push(`${need - got}× ${display}`);
    }
    const parts: string[] = [];
    if (fromShelf.length) parts.push(`da prateleira: ${fromShelf.join(', ')} (${[...sources].join(', ')})`);
    if (fresh.length) parts.push(`separado e produzido na hora: ${fresh.join(', ')}`);
    extraHistory.push({ action: 'Pedido composto', details: parts.join(' · '), timestamp: now });

    const backward = [...othersById.values()].filter(o => {
      const before = allOrders.find(a => a.id === o.id);
      return before && statusIndex(o.status) < statusIndex(before.status);
    });
    notice = `Pedido composto — ${parts.join(' · ')}.`
      + (backward.length ? ` Voltaram de coluna: ${backward.map(o => `${orderLabel(o)} (${STATUS_LABELS[o.status]})`).join(', ')}.` : '');
  }

  const others = [...othersById.values()];
  const reachedReady = statusIndex(status) >= statusIndex('embalagens_prontas');
  return {
    primary: {
      ...incoming,
      products,
      statusHistory: [...(next.statusHistory || []), ...extraHistory],
      ...(reachedReady && prev.shelfRemovals?.length ? { shelfRemovals: [] } : {}),
    },
    others,
    notice,
    surplusAfter,
  };
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pedidos: 'Pedidos',
  embalagens_separadas: 'Emb. Separadas',
  embalagens_prontas: 'Emb. Prontas',
  caixa_montada: 'Caixa Montada',
  enviado: 'Enviado',
  entregue: 'Entregue',
};
