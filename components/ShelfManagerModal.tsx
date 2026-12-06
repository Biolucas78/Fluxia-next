'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { X, Loader2, Package, Archive, Plus, Minus, CheckCircle } from 'lucide-react';
import { Order, ProductItem } from '@/lib/types';
import {
  adjustShelf, adjustStock, AdjustResult, OperationResult, ShelfSurplus, SurplusEntry,
  shelfCount, surplusQty, setSurplusQty, productKey, productDisplayName, sampleOf,
} from '@/lib/production';
import ShelfMiniCard from './ShelfMiniCard';
import { ProductSelector, DraftProduct } from './QuickProductPicker';
import { BoardItem, OrderChips, StatusMovesList, statusMovesOf } from './ProductionActionModal';

export type ShelfManagerKind = 'prateleira' | 'estoque';

interface Props {
  kind: ShelfManagerKind;
  board: BoardItem[];            // minicards (prateleira: pedidos + sobra; estoque: só o Estoque)
  orders: Order[];               // pedidos em produção
  free: ShelfSurplus;            // sem pedido: sobra da prateleira ou Estoque
  initialKey?: string;
  onClose: () => void;
  onConfirm: (result: OperationResult, description: string, freeAfter?: ShelfSurplus) => Promise<void>;
}

interface Selected { key: string; display: string; sample?: Omit<SurplusEntry, 'qty'> }

const TEXT = {
  prateleira: {
    title: 'Gestão da prateleira',
    subtitle: 'Embalagens prontas (seladas)',
    icon: Package,
    accent: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600',
    empty: 'Nada na prateleira',
    other: 'Colocar outro produto na prateleira',
  },
  estoque: {
    title: 'Gestão do Estoque',
    subtitle: 'Pacotes com zíper — contam como separadas',
    icon: Archive,
    accent: 'bg-sky-100 dark:bg-sky-900/30 text-sky-600',
    empty: 'Nada no Estoque',
    other: 'Colocar outro produto no Estoque',
  },
};

export default function ShelfManagerModal({ kind, board, orders, free, initialKey, onClose, onConfirm }: Props) {
  const t = TEXT[kind];
  const Icon = t.icon;
  const isShelf = kind === 'prateleira';

  const fromBoard = (key: string): Selected | null => {
    const item = board.find(i => i.matchKey === key);
    if (!item) return null;
    return { key, display: item.displayName, sample: free[key] ? sampleOf(free[key]) : undefined };
  };

  const [selected, setSelected] = useState<Selected | null>(() => (initialKey ? fromBoard(initialKey) : null));
  const [mode, setMode] = useState<'colocar' | 'retirar'>('retirar');
  const [qty, setQty] = useState(1);
  const [isSaving, setIsSaving] = useState(false);
  const [done, setDone] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  // Escolheu um produto (no minicard ou no seletor lá embaixo): mostra o painel de colocar/retirar
  useEffect(() => {
    if (selected) panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const key = selected?.key || '';
  const freeHere = surplusQty(free, key);
  // Prateleira: tudo que está pronto (pedidos + sobra). Estoque: só o que não tem pedido.
  const current = useMemo(
    () => (!key ? 0 : isShelf ? shelfCount(orders, key, free) : freeHere),
    [key, isShelf, orders, free, freeHere],
  );
  const maxQty = mode === 'retirar' ? current : 9999;
  const safeQty = Math.max(0, Math.min(qty, maxQty));
  const newCount = mode === 'colocar' ? current + safeQty : current - safeQty;

  const run = (now: string): AdjustResult | null => {
    if (!selected || safeQty <= 0) return null;
    return isShelf
      ? adjustShelf(orders, key, newCount, freeHere, selected.display, now)
      : adjustStock(orders, key, newCount, freeHere, selected.display, now);
  };

  const preview = useMemo(() => run(new Date().toISOString()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, key, newCount, freeHere, safeQty]);

  const moves = statusMovesOf(preview);
  const backCount = moves.filter(m => m.back).length;

  const pick = (s: Selected, m: 'colocar' | 'retirar', q = 1) => {
    setSelected(s);
    setMode(m);
    setQty(q);
    setDone('');
  };

  const handleOther = (line: DraftProduct) => {
    const p = { id: '', checked: false, ...line } as ProductItem;
    const k = productKey(p);
    pick({ key: k, display: fromBoard(k)?.display || productDisplayName(p), sample: sampleOf(p) }, 'colocar', line.quantity);
  };

  const handleConfirm = async () => {
    if (!selected) return;
    setIsSaving(true);
    try {
      const result = run(new Date().toISOString());
      if (!result) return;
      const verb = mode === 'colocar' ? 'colocou' : 'retirou';
      const description = `${t.title}: ${verb} ${safeQty}x ${selected.display} (${current} → ${newCount})`;
      const freeAfter = result.surplusAfter !== freeHere
        ? setSurplusQty(free, key, result.surplusAfter, selected.sample || (free[key] ? sampleOf(free[key]) : undefined))
        : undefined;
      await onConfirm(result, description, freeAfter);
      setDone(`${verb === 'colocou' ? 'Colocado' : 'Retirado'}: ${safeQty}× ${selected.display}`);
      setSelected(null);
      setQty(1);
    } catch {
      // Não gravou (o aviso de erro já apareceu): mantém a escolha para tentar de novo
    } finally {
      setIsSaving(false);
    }
  };

  const received = preview?.received || [];
  const taken = preview?.taken || [];
  const toFree = preview?.toSurplus || 0;
  const fromFree = isShelf ? (preview?.fromSurplus || 0) : (mode === 'retirar' ? safeQty : 0);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        onClick={e => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex items-center gap-3">
          <div className={`size-10 rounded-2xl flex items-center justify-center ${t.accent}`}>
            <Icon className="size-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-black text-slate-900 dark:text-white">{t.title}</h2>
            <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">{t.subtitle}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors" title="Fechar (Esc)">
            <X className="size-4 text-slate-400" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto custom-scrollbar">
          {done && (
            <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3 py-2">
              <CheckCircle className="size-4" /> {done}
            </p>
          )}

          {/* Minicards */}
          <div>
            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Clique num produto para colocar ou retirar</p>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {board.map(item => (
                <ShelfMiniCard
                  key={item.matchKey}
                  displayName={item.displayName}
                  qty={item.qty}
                  selected={item.matchKey === key}
                  grindClass={isShelf ? 'text-primary' : 'text-sky-600'}
                  onClick={() => pick(fromBoard(item.matchKey)!, 'retirar')}
                />
              ))}
              {board.length === 0 && (
                <div className="col-span-full py-6 text-center text-slate-400">
                  <Icon className="size-7 mx-auto mb-1.5 opacity-30" />
                  <p className="text-xs font-bold">{t.empty}</p>
                </div>
              )}
            </div>
          </div>

          {/* Colocar / retirar o produto escolhido */}
          {selected && (
            <div ref={panelRef} className="p-4 rounded-2xl border-2 border-primary/30 bg-primary/5 space-y-3 scroll-mt-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-white">{selected.display}</p>
                  <p className="text-[10px] text-slate-500 font-bold mt-0.5">
                    {isShelf
                      ? `${current} na prateleira${freeHere > 0 ? ` (${freeHere} de sobra, sem pedido)` : ''}`
                      : `${current} no Estoque (sem pedido)`}
                  </p>
                </div>
                <button onClick={() => setSelected(null)} className="p-1 text-slate-400 hover:text-slate-600" title="Fechar">
                  <X className="size-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                {(['colocar', 'retirar'] as const).map(m => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); if (m === 'retirar') setQty(q => Math.min(q, current)); }}
                    disabled={m === 'retirar' && current === 0}
                    className={`py-1.5 rounded-lg text-xs font-black flex items-center justify-center gap-1 transition-all disabled:opacity-40 ${
                      mode === m
                        ? m === 'colocar' ? 'bg-emerald-600 text-white' : 'bg-red-500 text-white'
                        : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {m === 'colocar' ? <Plus className="size-3.5" /> : <Minus className="size-3.5" />}
                    {m === 'colocar' ? 'Colocar' : 'Retirar'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setQty(Math.max(0, safeQty - 1))}
                  className="size-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-black text-lg"
                >−</button>
                <input
                  type="number"
                  min={0}
                  max={maxQty}
                  value={safeQty}
                  onFocus={e => e.target.select()}
                  onChange={e => setQty(Math.max(0, parseInt(e.target.value) || 0))}
                  className="flex-1 text-center text-2xl font-black bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-1.5 outline-none focus:border-primary"
                />
                <button
                  onClick={() => setQty(Math.min(maxQty, safeQty + 1))}
                  className="size-9 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-black text-lg"
                >+</button>
              </div>
              <p className="text-center text-xs font-bold text-slate-500">
                {isShelf ? 'Prateleira' : 'Estoque'}: {current} → <span className="text-slate-900 dark:text-white font-black">{newCount}</span>
              </p>

              {preview && (
                <div className="p-3 bg-white dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-700 space-y-2">
                  {fromFree > 0 && (
                    <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      Sai {isShelf ? 'da sobra (sem pedido)' : 'do Estoque'}: {fromFree}{!isShelf ? ' — nenhum pedido é afetado' : ''}
                    </p>
                  )}
                  {taken.length > 0 && (
                    <OrderChips title="Perdem embalagens prontas (menor prioridade primeiro)" chips={taken} orders={orders} />
                  )}
                  {received.length > 0 && (
                    <OrderChips
                      title={isShelf ? 'Recebem embalagens prontas (prioridade primeiro)' : 'Recebem como separadas (prioridade primeiro)'}
                      chips={received}
                      orders={orders}
                    />
                  )}
                  {toFree > 0 && (
                    <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      {isShelf
                        ? `${toFree} fica${toFree > 1 ? 'm' : ''} como sobra na prateleira — nenhum pedido pega sozinho; você decide usar na separação.`
                        : `${toFree} fica${toFree > 1 ? 'm' : ''} no Estoque — nenhum pedido pega sozinho; você decide usar na separação.`}
                    </p>
                  )}
                  {(preview.lent?.length || 0) > 0 && (
                    <div className="pt-1">
                      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Reposição com embalagens já separadas</p>
                      {preview.lent.map((l, i) => (
                        <p key={i} className="text-[10px] text-slate-600 dark:text-slate-300">{l.qty}× de {l.from} → {l.to}</p>
                      ))}
                    </div>
                  )}
                  <StatusMovesList moves={moves} />
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => setSelected(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirm}
                  disabled={isSaving || !preview}
                  className={`flex-1 py-2.5 rounded-xl text-white text-sm font-black disabled:opacity-50 flex items-center justify-center gap-2 ${
                    backCount > 0 ? 'bg-red-500 hover:bg-red-600' : mode === 'colocar' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {isSaving && <Loader2 className="size-4 animate-spin" />}
                  {backCount > 0 ? `Confirmar (${backCount} volta${backCount > 1 ? 'm' : ''} de coluna)` : 'Confirmar'}
                </button>
              </div>
            </div>
          )}

          {/* Qualquer produto */}
          <div>
            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">{t.other}</p>
            <ProductSelector onAdd={handleOther} addVerb="Colocar" />
          </div>
        </div>
      </motion.div>
    </div>
  );
}
