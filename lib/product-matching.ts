// Regra única para achar o produto do Bling de um item do pedido (coleção `product_mapping`).
// Usada no envio do pedido ao Bling (app/api/bling/create-order) e no aviso do seletor rápido.
//
// Personalizado (embalagem do cliente) é OUTRO produto, com preço próprio. Vale a palavra no nome
// (padrão atual) ou, em pedidos antigos, na observação do item. Peso e moagem precisam bater —
// nunca escolhe um produto "parecido" (antes "Catuaí personalizado 120g" ia para "Catuaí 1kg moído").

export interface ProductMapping {
  appName: string;
  appWeight?: string;
  appGrind?: string;
  blingSku?: string;
  blingName?: string;
  blingId?: number | string;
}

export interface MatchableProduct {
  name?: string;
  weight?: string;
  grindType?: string;
  productionNotes?: string;
  quantity?: number | string;
  blingSku?: string;
}

export const normalizeText = (str: any) =>
  !str ? '' : String(str).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const isPersonalizado = (p: { name?: string; appName?: string; productionNotes?: string }) =>
  /personaliz/.test(normalizeText(`${p?.name || p?.appName || ''} ${p?.productionNotes || ''}`));

// Tipo do café sem "personalizado"/"café" e com apelidos unificados
export const baseName = (s: any) => {
  const n = normalizeText(s).replace(/personalizad[oa]s?/g, '').replace(/^cafe\s+/, '').replace(/\s+/g, ' ').trim();
  if (/drip/.test(n)) return 'dripcoffee';
  if (/^yellow/.test(n)) return 'yellow';
  if (n === 'torra media' || n === 'catuai torra media' || n === 'catuai vermelho') return 'catuai';
  return n;
};

// "40" → "40g", "1 Kg"/"1Kg" → "1kg"
export const normWeightOf = (w: any) => {
  const x = normalizeText(w).replace(/\s+/g, '');
  return /^\d+$/.test(x) ? `${x}g` : x;
};

export const normGrindOf = (g: any) => {
  const x = normalizeText(g);
  if (x.includes('moid')) return 'moido';
  if (x.includes('grao')) return 'graos';
  return x;
};

/** Drip: qual café e se é unidade avulsa ("Un"/"unidade") ou caixa (padrão) */
export const dripInfo = (name: any, weight: any) => {
  const n = normalizeText(`${name || ''} ${weight || ''}`);
  const variety = /bourbon/.test(n) ? 'bourbon' : /gourmet/.test(n) ? 'gourmet' : /yellow/.test(n) ? 'yellow' : 'catuai';
  return { variety, unit: /\bun(idade)?s?\b/.test(n) };
};

/** "60x Catuaí 120g moído personalizado" */
export const describeProduct = (p: MatchableProduct) => {
  const pers = isPersonalizado(p);
  const name = String(p.name || '').replace(/\s*personalizad[oa]s?\s*/gi, ' ').trim();
  const grind = normalizeText(p.grindType) === 'n/a' ? '' : (p.grindType || '');
  return `${Number(p.quantity) || 1}x ${name} ${p.weight || ''} ${grind}${pers ? ' personalizado' : ''}`.replace(/\s+/g, ' ').trim();
};

export function findProductMapping(mappings: ProductMapping[], product: MatchableProduct): ProductMapping | null {
  if (product.blingSku) {
    const bySku = mappings.find(m => m.blingSku === product.blingSku);
    if (bySku) return bySku;
  }
  const pBase = baseName(product.name);
  const pPers = isPersonalizado(product);
  const pWeight = normWeightOf(product.weight);
  const pGrind = normGrindOf(product.grindType);

  // Só aceita mapeamento do MESMO tipo e da mesma versão (personalizado ou não)
  const sameProduct = mappings.filter(m => baseName(m.appName) === pBase && isPersonalizado(m) === pPers);

  if (pBase === 'dripcoffee') {
    // Drip: café (Catuaí é o padrão quando não diz) + formato (caixa com 10 ou unidade avulsa).
    // Peso/moagem do pedido variam ("Cx", "100g", "N/A") e não importam.
    const want = dripInfo(product.name, product.weight);
    const hits = sameProduct.filter(m => {
      const info = dripInfo(m.appName, m.appWeight);
      return info.variety === want.variety && info.unit === want.unit;
    });
    if (hits.length > 0 && new Set(hits.map(m => m.blingSku)).size === 1) return hits[0];
    return null;
  }

  // 1. Tipo + peso + moagem
  const exact = sameProduct.find(m => normWeightOf(m.appWeight) === pWeight && normGrindOf(m.appGrind) === pGrind);
  if (exact) return exact;

  // 2. Tipo + peso, quando o Bling tem um produto só para esse peso (40g e Gourmet personalizado não
  //    separam grãos/moído). Não vale quando o nome no Bling fixa a moagem ("GOURMET 5KG GRÃOS" ≠ moído).
  const byWeight = sameProduct.filter(m => normWeightOf(m.appWeight) === pWeight);
  if (byWeight.length > 0 && new Set(byWeight.map(m => m.blingSku)).size === 1) {
    const g = normGrindOf(byWeight[0].blingName || '');
    const nameFixesGrind = (g === 'moido' || g === 'graos') && g !== pGrind;
    if (!nameFixesGrind) return byWeight[0];
  }
  return null;
}
