// Exibição padrão de um item de pedido: "10x Catuaí 250g moído personalizado"
// Quantidade, tipo, gramatura, moagem e "personalizado" no fim (quando for o caso).
// Personalizado (embalagem do cliente) é produto próprio no Bling — vale a palavra no nome
// (padrão atual) ou, em pedidos antigos, na observação do item.

export interface ProductLike {
  quantity?: number | string;
  name?: string;
  weight?: string;
  grindType?: string;
  productionNotes?: string;
}

const PERS_RE = /\s*personalizad[oa]s?\s*/gi;

export function isPersonalizadoProduct(p: ProductLike): boolean {
  return /personaliz/i.test(`${p.name || ''} ${p.productionNotes || ''}`);
}

export function productLineParts(p: ProductLike): { text: string; pers: boolean; notes: string } {
  const base = (p.name || '').replace(PERS_RE, ' ').replace(/\s+/g, ' ').trim();
  const drip = /drip/i.test(base);
  const rawWeight = (p.weight || '').trim();
  // Drip: "DripCoffee Cx" já diz a unidade — não repete "Cx"/"N/A"
  const weight = drip && /^(cx|n\/a)?$/i.test(rawWeight) ? '' : drip && /^un/i.test(rawWeight) ? 'unidade' : rawWeight;
  const g = (p.grindType || '').trim();
  const grind = !g || /^n\/a$/i.test(g) ? '' : g;
  const notes = (p.productionNotes || '').replace(PERS_RE, ' ').replace(/^[\s,;.-]+|[\s,;.-]+$/g, '').trim();
  return { text: [base, weight, grind].filter(Boolean).join(' '), pers: isPersonalizadoProduct(p), notes };
}
