'use client';

import React, { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Order, ProductItem } from '@/lib/types';
import {
  getLineCounts, lineShort, isProductionStatus, computeAutoStatus, productDisplayName, STATUS_LABELS,
} from '@/lib/production';

const STATUS_ORDER = ['pedidos', 'embalagens_separadas', 'embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'];

// Quantas embalagens prontas daquele item o pedido tem (ex: 10/12). Vermelho = desfalque
// (perdeu embalagens pra outro pedido ou no ajuste da prateleira e ainda não repôs).
export function itemProgressTone(order: Order, p: ProductItem): 'short' | 'done' | 'partial' {
  if (lineShort(order, p) > 0) return 'short';
  return getLineCounts(order, p).prod >= (p.quantity || 0) ? 'done' : 'partial';
}

const TONE: Record<'short' | 'done' | 'partial', string> = {
  short: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800',
  done: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-900/40',
  partial: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

interface Props {
  order: Order;
  product: ProductItem;
  onUpdateOrder: (order: Order) => void;
  userInfo?: { userId: string; userName?: string };
}

export default function ItemProgress({ order, product, onUpdateOrder, userInfo }: Props) {
  const [editing, setEditing] = useState(false);
  const q = product.quantity || 0;
  const c = getLineCounts(order, product);
  const [prod, setProd] = useState(c.prod);
  const [sep, setSep] = useState(c.sep);

  if (!isProductionStatus(order.status)) return null;
  const tone = itemProgressTone(order, product);
  const short = lineShort(order, product);

  const open = () => {
    setProd(c.prod);
    setSep(c.sep);
    setEditing(true);
  };

  const safeProd = Math.max(0, Math.min(q, prod));
  const safeSep = Math.max(0, Math.min(q - safeProd, sep));

  // Pedido com os contadores editados (todos os itens com contadores explícitos)
  const edited: Order = {
    ...order,
    products: order.products.map(p => {
      const pc = getLineCounts(order, p);
      return p.id === product.id
        ? { ...p, producedQty: safeProd, separatedQty: safeSep }
        : { ...p, producedQty: pc.prod, separatedQty: pc.sep };
    }),
  };
  const newStatus = computeAutoStatus(edited);
  const moves = newStatus !== order.status;
  const back = STATUS_ORDER.indexOf(newStatus) < STATUS_ORDER.indexOf(order.status);
  const changed = safeProd !== c.prod || safeSep !== c.sep;

  const save = () => {
    const now = new Date().toISOString();
    onUpdateOrder({
      ...edited,
      status: newStatus,
      statusHistory: [
        ...(order.statusHistory || []),
        {
          action: 'Contagem do item ajustada',
          details: `${productDisplayName(product)}: ${safeProd}/${q} prontas${safeSep ? ` · ${safeSep} separadas` : ''} (antes ${c.prod}/${q}${c.sep ? ` · ${c.sep} separadas` : ''})`,
          timestamp: now,
          ...(userInfo || {}),
        },
        ...(moves ? [{ status: newStatus, action: 'Movido pela contagem do item', timestamp: now, ...(userInfo || {}) }] : []),
      ],
    });
    setEditing(false);
  };

  const stepper = (label: string, value: number, set: (n: number) => void, max: number) => (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest w-20">{label}</span>
      <button type="button" onClick={() => set(Math.max(0, value - 1))} className="size-7 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-black text-slate-600 dark:text-slate-200">−</button>
      <input
        type="number"
        min={0}
        max={max}
        value={value}
        onChange={e => set(Math.max(0, Math.min(max, parseInt(e.target.value) || 0)))}
        className="w-12 text-center text-sm font-black bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg py-0.5 outline-none focus:border-primary"
      />
      <button type="button" onClick={() => set(Math.min(max, value + 1))} className="size-7 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-black text-slate-600 dark:text-slate-200">+</button>
      <span className="text-[10px] text-slate-400">/ {max}</span>
    </div>
  );

  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); editing ? setEditing(false) : open(); }}
        title={short > 0 ? `Faltam ${short} embalagem(ns) que saíram deste pedido — clique para ajustar` : 'Embalagens prontas deste item — clique para ajustar'}
        className={`shrink-0 px-2 py-1 rounded-lg border text-xs font-black tabular-nums whitespace-nowrap ${TONE[tone]}`}
      >
        {c.prod}/{q}
        {c.sep > 0 && <span className="ml-1 text-[9px] font-bold opacity-75">+{c.sep} sep.</span>}
      </button>

      {editing && (
        <div className="basis-full order-last p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-2" onClick={e => e.stopPropagation()}>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            Ajuste quantas embalagens deste item já estão prontas e quantas só separadas. Não mexe em outros pedidos.
          </p>
          {stepper('Prontas', safeProd, n => { setProd(n); setSep(s => Math.min(s, q - n)); }, q)}
          {stepper('Separadas', safeSep, setSep, q - safeProd)}
          {moves && (
            <p className={`text-[11px] font-bold flex items-center gap-1 ${back ? 'text-red-600' : 'text-emerald-600'}`}>
              O pedido vai de {STATUS_LABELS[order.status]} <ArrowRight className="size-3" /> {STATUS_LABELS[newStatus]}
            </p>
          )}
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300">
              Cancelar
            </button>
            <button
              type="button"
              disabled={!changed}
              onClick={save}
              className={`px-3 py-1.5 rounded-lg text-xs font-black text-white disabled:opacity-40 ${back ? 'bg-red-500 hover:bg-red-600' : 'bg-primary hover:bg-primary/90'}`}
            >
              {moves ? 'Confirmar e mover' : 'Salvar'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
