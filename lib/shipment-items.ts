import { getValidBlingTokenServer } from '@/lib/bling-server';
import { fetchWithRetry } from '@/lib/bling-utils';

// Lista de produtos enviada às transportadoras (declaração de conteúdo / itens do pedido).
//
// Antes, cada transportadora recebia "valor total ÷ número de linhas" como preço UNITÁRIO —
// e todas multiplicam o unitário pela quantidade (Frenet, Melhor Envio, Superfrete, e o
// schema oficial dos Correios define `itensDeclaracaoConteudo.valor` como "Valor Unitário
// do Item"). Resultado: 40 pacotes de um pedido de R$ 1.120 viravam R$ 44.800.
//
// Agora: se o pedido tem NF, os itens vêm da própria nota no Bling (descrição, SKU,
// quantidade, preço unitário e peso). Sem NF (ou se o Bling falhar), usa os produtos do
// Fluxia com preço unitário = valor total ÷ quantidade total de pacotes, pra soma bater.

export interface ShipmentItem {
  name: string;
  sku?: string;
  quantity: number;
  unitValue: number;   // R$ por unidade
  unitWeightKg: number; // kg por unidade (0 = desconhecido)
}

export interface ShipmentInvoice {
  number: string;
  series: string;
  key: string;
  value: number;
}

export interface ShipmentItemsResult {
  items: ShipmentItem[];
  totalValue: number;
  source: 'nf' | 'pedido';
  invoice?: ShipmentInvoice;
}

const BLING_BASE = 'https://api.bling.com.br/Api/v3';
const round2 = (n: number) => Math.round(n * 100) / 100;

export function parseWeightToGrams(raw: any): number {
  if (!raw) return 0;
  const str = raw.toString().trim().toLowerCase();
  const val = parseFloat(str.replace(/[^0-9.]/g, ''));
  if (isNaN(val)) return 0;
  return str.includes('kg') ? val * 1000 : val;
}

// "CAFÉ GOURMET 500G MOÍDO" → 0.5 (usado quando a NF vem sem peso cadastrado)
function weightFromDescriptionKg(desc: string): number {
  const m = desc.match(/(\d+(?:[.,]\d+)?)\s*(KG|G)\b/i);
  if (!m) return 0;
  const val = parseFloat(m[1].replace(',', '.'));
  return m[2].toUpperCase() === 'KG' ? val : val / 1000;
}

async function fetchInvoiceItems(order: any): Promise<{ items: ShipmentItem[]; invoice: ShipmentInvoice } | null> {
  const key = String(order.invoiceKey || '').replace(/\D/g, '');
  const number = String(order.invoiceNumber || '').trim()
    || (key.length === 44 ? String(parseInt(key.substring(25, 34), 10)).padStart(6, '0') : '');
  if (!number) return null;

  try {
    const token = await getValidBlingTokenServer();
    if (!token) return null;
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };

    const listRes = await fetchWithRetry(`${BLING_BASE}/nfe?numero=${encodeURIComponent(number)}`, { headers }, 1, 1000);
    if (!listRes.ok) return null;
    const list: any[] = (await listRes.json())?.data || [];
    const match = key.length === 44
      ? list.find(n => String(n.chaveAcesso || '').replace(/\D/g, '') === key)
      : list.find(n => String(n.numero) === number) || (list.length === 1 ? list[0] : null);
    if (!match?.id) return null;

    const detRes = await fetchWithRetry(`${BLING_BASE}/nfe/${match.id}`, { headers }, 1, 1000);
    if (!detRes.ok) return null;
    const nf = (await detRes.json())?.data;

    const items: ShipmentItem[] = (nf?.itens || [])
      .filter((it: any) => Number(it.quantidade) > 0)
      .map((it: any) => {
        const name = String(it.descricao || 'Produto').trim();
        return {
          name,
          sku: it.codigo ? String(it.codigo) : undefined,
          quantity: Number(it.quantidade),
          unitValue: round2(Number(it.valor) || 0),
          unitWeightKg: Number(it.pesoBruto) || Number(it.pesoLiquido) || weightFromDescriptionKg(name),
        };
      });
    if (!items.length) return null;

    const itemsTotal = round2(items.reduce((acc, it) => acc + it.unitValue * it.quantity, 0));
    return {
      items,
      invoice: {
        number: String(nf.numero || number),
        series: nf.serie != null ? String(nf.serie) : '',
        key: String(nf.chaveAcesso || key).replace(/\D/g, ''),
        value: Number(nf.valorNota) || itemsTotal,
      },
    };
  } catch (e) {
    console.warn('[shipment-items] Não consegui ler a NF no Bling, usando produtos do pedido:', e);
    return null;
  }
}

function itemsFromOrder(order: any, totalValue: number): ShipmentItem[] {
  const products = (order.products || []).filter((p: any) => p?.name);
  const totalQty = products.reduce((acc: number, p: any) => acc + (Number(p.quantity) || 1), 0) || 1;
  const unitValue = Math.max(0.01, round2(totalValue / totalQty));
  return products.map((p: any) => ({
    name: [p.name, p.weight].filter(Boolean).join(' ').trim(),
    quantity: Number(p.quantity) || 1,
    unitValue,
    unitWeightKg: parseWeightToGrams(p.weight) / 1000,
  }));
}

/**
 * @param order pedido (como chega na rota de etiqueta)
 * @param goodsValue valor real da mercadoria (NF ou pedido) — independe de ter seguro ou não
 */
export async function buildShipmentItems(order: any, goodsValue: number): Promise<ShipmentItemsResult> {
  const hasInvoice = !!(order.invoiceNumber || String(order.invoiceKey || '').replace(/\D/g, '').length === 44);
  if (hasInvoice) {
    const fromNf = await fetchInvoiceItems(order);
    if (fromNf) {
      return { items: fromNf.items, invoice: fromNf.invoice, totalValue: fromNf.invoice.value, source: 'nf' };
    }
  }
  const totalValue = Math.max(1, goodsValue || 0);
  return { items: itemsFromOrder(order, totalValue), totalValue, source: 'pedido' };
}
