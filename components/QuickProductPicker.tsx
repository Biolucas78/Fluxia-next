'use client';

import React, { useState } from 'react';
import { Plus, Minus, X, Package, FlaskConical, AlertTriangle } from 'lucide-react';
import { findProductMapping, type ProductMapping } from '@/lib/product-matching';

// Produto ainda em edição (antes de virar ProductItem do pedido)
export interface DraftProduct {
  quantity: number;
  name: string;
  weight: string;
  grindType: string;
  productionNotes?: string;
}

// Botões rápidos — ordem e peso padrão tirados do histórico de pedidos (2026-12):
// Catuaí 250g é o mais pedido; Gourmet sai mais em 500g.
// Drip: caixa com 10 (só nossa marca — não existe caixa personalizada) ou unidade avulsa por café.
const PRODUCTS: { name: string; weight: string; drip?: 'box' | 'unit'; label?: string }[] = [
  { name: 'Catuaí', weight: '250g' },
  { name: 'Bourbon', weight: '250g' },
  { name: 'Gourmet', weight: '500g' },
  { name: 'Yellow', weight: '250g' },
  { name: 'Torra Clara', weight: '250g' },
  { name: 'Torra Intensa', weight: '250g' },
  { name: 'DripCoffee Cx', weight: 'Cx', drip: 'box', label: 'Drip (caixa)' },
  { name: 'DripCoffee', weight: 'Un', drip: 'unit', label: 'Drip (unidade)' },
];
const WEIGHTS = ['40g', '120g', '250g', '500g', '1kg'];
const GRINDS = ['grãos', 'moído'] as const;
const DRIP_VARIETIES = ['Catuaí', 'Bourbon', 'Gourmet', 'Yellow'];
// Drip unidade: "DripCoffee" (Catuaí) ou "DripCoffee Bourbon" — o nome diz o café (lib/product-matching dripInfo)
const dripUnitName = (variety: string) => (variety === 'Catuaí' ? 'DripCoffee' : `DripCoffee ${variety}`);

// Mesmo kit que a IA gera para amostras
export function buildSampleKit(grind: string): DraftProduct[] {
  return [
    { quantity: 1, name: 'Catuaí', weight: '250g', grindType: grind },
    { quantity: 1, name: 'Bourbon', weight: '40g', grindType: grind },
    { quantity: 1, name: 'Torra Clara', weight: '40g', grindType: grind },
    { quantity: 1, name: 'Torra Intensa', weight: '40g', grindType: grind },
    { quantity: 1, name: 'Yellow', weight: '40g', grindType: grind },
    { quantity: 1, name: 'Gourmet', weight: '40g', grindType: grind },
  ];
}

const isDrip = (name: string) => /drip/i.test(name);
// "personalizado" fica gravado no nome (o Bling trata como outro produto), mas é exibido no fim:
// "12x Yellow 250g grãos personalizado"
const isPers = (name: string) => /personaliz/i.test(name);
const baseOf = (name: string) => name.replace(/\s*personalizad[oa]s?\s*/gi, ' ').trim();
const sameLine = (a: DraftProduct, b: DraftProduct) =>
  a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
  a.weight.trim().toLowerCase() === b.weight.trim().toLowerCase() &&
  a.grindType === b.grindType &&
  (a.productionNotes || '') === (b.productionNotes || '');

const chip = (active: boolean, disabled = false) =>
  `px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
    disabled
      ? 'opacity-40 cursor-not-allowed bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-400'
      : active
        ? 'bg-primary border-primary text-white shadow-sm'
        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary/50'
  }`;

interface QuickProductPickerProps {
  products: DraftProduct[];
  onChange: (products: DraftProduct[]) => void;
  onSampleKit?: (grind: string) => void;
  /** Mapeamentos Fluxia→Bling: avisa na linha quando o item não tem produto no Bling */
  mappings?: ProductMapping[];
}

interface ProductSelectorProps {
  onAdd: (line: DraftProduct) => void;
  onSampleKit?: (grind: string) => void;
  /** Verbo do botão (padrão "Adicionar") */
  addVerb?: string;
}

// Botões de produto/peso/moagem/personalizado/quantidade — usado no lançamento de pedidos e na
// Gestão da prateleira / do Estoque (Dashboard).
export function ProductSelector({ onAdd, onSampleKit, addVerb = 'Adicionar' }: ProductSelectorProps) {
  const [name, setName] = useState('Catuaí');
  const [weight, setWeight] = useState('250g');
  const [grind, setGrind] = useState<string>('grãos');
  const [qty, setQty] = useState(1);
  const [personalizado, setPersonalizado] = useState(false);
  const [dripVariety, setDripVariety] = useState('Catuaí');

  const selected = PRODUCTS.find(p => p.name === name);
  const drip = selected?.drip;
  // Caixa de drip só existe com a nossa marca
  const persAllowed = drip !== 'box';
  const baseName = drip === 'unit' ? dripUnitName(dripVariety) : name;
  const previewText = drip === 'box' ? 'DripCoffee Cx' : drip === 'unit' ? `${baseName} unidade` : `${name} ${weight} ${grind}`;

  const pickProduct = (p: typeof PRODUCTS[number]) => {
    setName(p.name);
    setWeight(p.weight);
    if (p.drip === 'box') setPersonalizado(false);
  };

  const handleAdd = () => {
    const q = Math.max(1, Math.round(qty) || 1);
    const pers = personalizado && persAllowed;
    const line: DraftProduct = {
      quantity: q,
      // "personalizado" vai no nome (mesma regra da IA), nunca nas observações
      name: pers ? `${baseName} personalizado` : baseName,
      weight: drip === 'box' ? 'Cx' : drip === 'unit' ? 'Un' : weight,
      grindType: drip ? 'N/A' : grind,
    };
    onAdd(line);
    setQty(1);
    setPersonalizado(false);
  };

  return (
    <div className="bg-slate-100/70 dark:bg-slate-900/60 rounded-2xl p-3 space-y-2.5 border border-slate-200/70 dark:border-slate-700/70">
      <div className="flex flex-wrap gap-1.5">
        {PRODUCTS.map(p => (
          <button key={p.name} type="button" onClick={() => pickProduct(p)} className={chip(name === p.name)}>
            {p.label || p.name}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {drip === 'unit' ? (
          DRIP_VARIETIES.map(v => (
            <button key={v} type="button" onClick={() => setDripVariety(v)} className={chip(dripVariety === v)}>
              {v}
            </button>
          ))
        ) : (
          <>
            {WEIGHTS.map(w => (
              <button key={w} type="button" disabled={!!drip} onClick={() => setWeight(w)} className={chip(!drip && weight === w, !!drip)}>
                {w}
              </button>
            ))}
            <span className="w-px h-5 bg-slate-300 dark:bg-slate-700 mx-1" />
            {GRINDS.map(g => (
              <button key={g} type="button" disabled={!!drip} onClick={() => setGrind(g)} className={chip(!drip && grind === g, !!drip)}>
                {g === 'grãos' ? 'Grãos' : 'Moído'}
              </button>
            ))}
          </>
        )}
        <button
          type="button"
          disabled={!persAllowed}
          onClick={() => setPersonalizado(v => !v)}
          className={`${chip(personalizado && persAllowed, !persAllowed)} ml-auto`}
          title={persAllowed ? "Adiciona 'personalizado' ao nome do produto" : 'Não existe caixa de drip personalizada — use Drip (unidade)'}
        >
          Personalizado
        </button>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-1">
          <button type="button" onClick={() => setQty(q => Math.max(1, q - 1))} className="p-1.5 text-slate-400 hover:text-primary">
            <Minus className="size-3.5" />
          </button>
          <input
            type="number"
            min={1}
            value={qty}
            onChange={(e) => setQty(parseInt(e.target.value) || 1)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAdd(); } }}
            className="w-14 text-center bg-transparent text-sm font-black outline-none"
          />
          <button type="button" onClick={() => setQty(q => q + 1)} className="p-1.5 text-slate-400 hover:text-primary">
            <Plus className="size-3.5" />
          </button>
        </div>
        <button
          type="button"
          onClick={handleAdd}
          className="flex-1 bg-primary hover:bg-primary/90 text-white rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-all"
        >
          <Plus className="size-3.5" />
          {addVerb} {Math.max(1, qty)}x {previewText}{personalizado && persAllowed ? ' personalizado' : ''}
        </button>
      </div>

      {onSampleKit && (
        <button
          type="button"
          onClick={() => onSampleKit(grind)}
          className="w-full flex items-center justify-center gap-1.5 text-[11px] font-bold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded-lg py-1.5 transition-all"
          title="Troca os produtos pelo kit de amostra (6 itens) e marca o pedido como amostra"
        >
          <FlaskConical className="size-3.5" />
          Kit de amostra ({grind === 'moído' ? 'moído' : 'grãos'})
        </button>
      )}
    </div>
  );
}

export default function QuickProductPicker({ products, onChange, onSampleKit, mappings }: QuickProductPickerProps) {
  const handleAdd = (line: DraftProduct) => {
    const idx = products.findIndex(p => sameLine(p, line));
    if (idx >= 0) {
      onChange(products.map((p, i) => (i === idx ? { ...p, quantity: p.quantity + line.quantity } : p)));
    } else {
      onChange([...products, line]);
    }
  };

  const updateLine = (i: number, patch: Partial<DraftProduct>) =>
    onChange(products.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  const removeLine = (i: number) => onChange(products.filter((_, idx) => idx !== i));

  const totalUnits = products.reduce((a, p) => a + (Number(p.quantity) || 0), 0);

  return (
    <div className="space-y-3">
      {/* Itens do pedido */}
      {products.length > 0 ? (
        <div className="space-y-1.5">
          {products.map((p, i) => (
            <div
              key={i}
              className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2 py-1.5"
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => (p.quantity <= 1 ? removeLine(i) : updateLine(i, { quantity: p.quantity - 1 }))}
                  className="p-1 rounded-md text-slate-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Diminuir"
                >
                  <Minus className="size-3" />
                </button>
                <input
                  type="number"
                  min={1}
                  value={p.quantity}
                  onChange={(e) => updateLine(i, { quantity: Math.max(1, parseInt(e.target.value) || 1) })}
                  className="w-12 text-center bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md py-0.5 text-xs font-bold outline-none focus:ring-1 focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={() => updateLine(i, { quantity: p.quantity + 1 })}
                  className="p-1 rounded-md text-slate-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Aumentar"
                >
                  <Plus className="size-3" />
                </button>
              </div>
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {baseOf(p.name)} {p.weight}
              </span>
              {!isDrip(p.name) && (
                <button
                  type="button"
                  onClick={() => updateLine(i, { grindType: p.grindType === 'moído' ? 'grãos' : 'moído' })}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    p.grindType === 'moído'
                      ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400'
                      : 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                  }`}
                  title="Clique para trocar grãos/moído"
                >
                  {p.grindType || 'grãos'}
                </button>
              )}
              {isPers(p.name) && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-amber-50 dark:bg-amber-900/20 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-400">
                  personalizado
                </span>
              )}
              {mappings && mappings.length > 0 && !findProductMapping(mappings, p) && (
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 flex items-center gap-1"
                  title="Não existe produto no Bling para esta combinação — o pedido não poderá ser enviado ao Bling até cadastrar e mapear em Produtos"
                >
                  <AlertTriangle className="size-3" /> sem produto no Bling
                </span>
              )}
              <input
                type="text"
                value={p.productionNotes || ''}
                onChange={(e) => updateLine(i, { productionNotes: e.target.value })}
                placeholder="obs. (ex: sem rótulo)"
                className="flex-1 min-w-[110px] bg-transparent border-b border-dashed border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 outline-none focus:border-primary py-0.5"
              />
              <button
                type="button"
                onClick={() => removeLine(i)}
                className="p-1 rounded-md text-slate-300 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                title="Remover"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest text-right">
            {products.length} {products.length === 1 ? 'item' : 'itens'} · {totalUnits} {totalUnits === 1 ? 'unidade' : 'unidades'}
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs text-slate-400 italic">
          <Package className="size-3.5" /> Nenhum produto ainda — use os botões abaixo.
        </div>
      )}

      {/* Seletor rápido */}
      <ProductSelector onAdd={handleAdd} onSampleKit={onSampleKit} />
    </div>
  );
}
