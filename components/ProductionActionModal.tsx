'use client';

import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Layers, Package, MinusCircle, Loader2, ArrowRight, AlertTriangle } from 'lucide-react';
import { Order } from '@/lib/types';
import {
  allocateSeparation, allocateProduction, withdrawFromShelf, OperationResult, WithdrawResult,
  ShipPriority, ShelfSurplus, compareOrderRank, getShipPriority, getLineCounts, productKey, orderLabel,
  surplusQty, setSurplusQty, STATUS_LABELS, SHIP_PRIORITY_LABELS,
} from '@/lib/production';
import { ShipPriorityBadge } from './ShipPriority';

export type ProductionAction = 'separar' | 'produzir' | 'retirar';

export interface BoardClient { id: string; name: string; qty: number; priority: ShipPriority | null }
export interface BoardItem { displayName: string; matchKey: string; qty: number; clientes: BoardClient[] }

export const SURPLUS_CLIENT_ID = '__sobra';

interface Props {
  action: ProductionAction;
  item: BoardItem;
  orders: Order[];
  surplus: ShelfSurplus;
  stock?: ShelfSurplus; // "separar": Estoque (pacotes com zíper) que o usuário pode escolher usar
  onClose: () => void;
  onManage?: (matchKey: string) => void; // "retirar": abrir a Gestão da prateleira nesse produto
  onConfirm: (result: OperationResult, description: string, surplusAfter?: ShelfSurplus, stockAfter?: ShelfSurplus) => Promise<void>;
}

// Escolha "usar ou não" da sobra / do Estoque na separação
function FreeChoice({ tone, title, detail, value, onChange }: {
  tone: 'emerald' | 'sky'; title: string; detail: string; value: boolean | null; onChange: (v: boolean) => void;
}) {
  const box = tone === 'emerald'
    ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800'
    : 'bg-sky-50 dark:bg-sky-900/20 border-sky-200 dark:border-sky-800';
  const on = tone === 'emerald' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-sky-600 text-white border-sky-600';
  const btn = (active: boolean) => `flex-1 py-1.5 rounded-lg border text-[11px] font-black transition-colors ${active ? on : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'}`;
  return (
    <div className={`p-3 rounded-2xl border space-y-2 ${box}`}>
      <div className="flex items-start gap-2">
        <AlertTriangle className="size-4 shrink-0 text-amber-500 mt-0.5" />
        <div>
          <p className="text-xs font-black text-slate-900 dark:text-white">{title}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">{detail}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => onChange(true)} className={btn(value === true)}>Usar</button>
        <button type="button" onClick={() => onChange(false)} className={btn(value === false)}>Não usar</button>
      </div>
    </div>
  );
}

const CONFIG: Record<ProductionAction, { title: string; subtitle: string; question: string; icon: React.ElementType; accent: string; button: string }> = {
  separar: {
    title: 'Confirmar separação',
    subtitle: 'Demanda de Embalagens',
    question: 'Quantas embalagens você separou?',
    icon: Layers,
    accent: 'bg-primary/10 text-primary',
    button: 'bg-primary hover:bg-primary/90',
  },
  produzir: {
    title: 'Confirmar produção',
    subtitle: 'Embalagens Separadas',
    question: 'Quantas embalagens você produziu?',
    icon: Package,
    accent: 'bg-orange-100 dark:bg-orange-900/30 text-orange-500',
    button: 'bg-orange-500 hover:bg-orange-600',
  },
  retirar: {
    title: 'Retirar da prateleira',
    subtitle: 'Pedido urgente / venda direta',
    question: 'Quantos pacotes retirar?',
    icon: MinusCircle,
    accent: 'bg-red-100 dark:bg-red-900/30 text-red-500',
    button: 'bg-red-500 hover:bg-red-600',
  },
};

const STATUS_FLOW = ['pedidos', 'embalagens_separadas', 'embalagens_prontas'];

// Pedidos que mudam de coluna numa operação (vermelho = volta de coluna)
export function statusMovesOf(result: OperationResult | null | undefined) {
  const moves = (result?.updates || [])
    .map(u => {
      const before = result!.originals.find(o => o.id === u.id);
      return before && before.status !== u.status ? { name: orderLabel(u), from: before.status, to: u.status } : null;
    })
    .filter(Boolean) as { name: string; from: Order['status']; to: Order['status'] }[];
  return moves.map(m => ({ ...m, back: STATUS_FLOW.indexOf(m.to) < STATUS_FLOW.indexOf(m.from) }));
}

export function StatusMovesList({ moves }: { moves: ReturnType<typeof statusMovesOf> }) {
  if (moves.length === 0) return null;
  return (
    <div className="pt-1">
      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Mudam de coluna no Kanban</p>
      {moves.map((m, i) => (
        <p key={i} className={`text-[10px] font-bold flex items-center gap-1 ${m.back ? 'text-red-600' : 'text-emerald-600'}`}>
          {m.name}: {STATUS_LABELS[m.from]} <ArrowRight className="size-3" /> {STATUS_LABELS[m.to]}
        </p>
      ))}
    </div>
  );
}

export function OrderChips({ title, chips, orders, empty }: {
  title: string; chips: { orderId: string; name: string; qty: number }[]; orders: Order[]; empty?: string;
}) {
  return (
    <>
      <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{title}</p>
      {chips.length === 0 && empty && <p className="text-xs text-slate-400">{empty}</p>}
      <div className="flex flex-wrap gap-1">
        {chips.map(a => (
          <span key={a.orderId} className="flex items-center gap-1 text-[10px] font-bold bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-600">
            <ShipPriorityBadge priority={getShipPriority(orders.find(o => o.id === a.orderId) || ({} as Order))} />
            {a.name} · {a.qty}
          </span>
        ))}
      </div>
    </>
  );
}

export default function ProductionActionModal({ action, item, orders, surplus, stock = {}, onClose, onManage, onConfirm }: Props) {
  const cfg = CONFIG[action];
  const Icon = cfg.icon;
  const matchKey = item.matchKey;
  const displayName = item.displayName;
  const available = item.qty;

  const [qty, setQty] = useState(action === 'retirar' ? 1 : (item.qty || 1));
  const [targetId, setTargetId] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // ── Separar: sobra da prateleira (prontas) e Estoque (zíper) — o usuário decide se usa ──
  // A sobra vem primeiro (já está pronta); o Estoque completa; o resto é separado agora.
  const isSep = action === 'separar';
  const sobraHere = isSep ? surplusQty(surplus, matchKey) : 0;
  const stockHere = isSep ? surplusQty(stock, matchKey) : 0;
  const [useSobra, setUseSobra] = useState<boolean | null>(null);
  const [useStock, setUseStock] = useState<boolean | null>(null);
  const sobraUse = useSobra ? Math.min(sobraHere, available) : 0;
  const stockAsked = stockHere > 0 && available - sobraUse > 0; // sobra já cobre tudo → nem pergunta
  const stockUse = useStock && stockAsked ? Math.min(stockHere, available - sobraUse) : 0;
  const freeUse = sobraUse + stockUse;
  const remaining = Math.max(0, available - freeUse);
  const choicesPending = isSep && ((sobraHere > 0 && useSobra === null) || (stockAsked && useStock === null));
  // Mudou a escolha: a quantidade a separar vira "o que ainda falta"
  React.useEffect(() => {
    if (isSep) setQty(remaining);
  }, [isSep, remaining]);

  // Pedidos que podem receber as embalagens retiradas: ainda falta item pronto desse produto
  const targets = useMemo(() => {
    if (action !== 'retirar') return [];
    return orders
      .filter(o => o.products.some(p => productKey(p) === matchKey && getLineCounts(o, p).prod < (p.quantity || 0)))
      .sort(compareOrderRank)
      .map(o => ({
        id: o.id,
        name: orderLabel(o),
        priority: getShipPriority(o),
        room: o.products.reduce((acc, p) => acc + (productKey(p) === matchKey ? (p.quantity || 0) - getLineCounts(o, p).prod : 0), 0),
      }));
  }, [action, orders, matchKey]);

  const target = targets.find(t => t.id === targetId);
  // Separando com sobra/Estoque, as embalagens novas podem ser 0 (tudo veio de lá)
  const minQty = isSep && freeUse > 0 ? 0 : 1;
  const maxQty = isSep ? Math.max(minQty, available - freeUse) : Math.max(1, Math.min(available, target ? target.room : available));
  const safeQty = Math.max(minQty, Math.min(qty, maxQty));
  const surplusHere = surplusQty(surplus, matchKey);

  const run = (now: string): OperationResult & Partial<WithdrawResult> & { fromStock?: number } => {
    if (action === 'separar') {
      return allocateSeparation(orders, matchKey, safeQty, now, { surplus: sobraUse, stock: stockUse, display: displayName });
    }
    if (action === 'produzir') return allocateProduction(orders, matchKey, safeQty, now);
    return withdrawFromShelf(orders, matchKey, safeQty, {
      targetId: target?.id || null,
      targetLabel: target?.name,
      targetReceives: !!target,
      surplus: surplusHere,
      display: displayName,
      now,
    });
  };

  const preview = useMemo(() => run(new Date().toISOString()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, matchKey, safeQty, target?.id, action, surplusHere, sobraUse, stockUse]);

  const moves = statusMovesOf(preview);
  const backCount = moves.filter(m => m.back).length;
  const fromSurplus = preview.fromSurplus || 0;
  const fromStock = preview.fromStock || 0;
  const changesSomething = preview.updates.length > 0 || fromSurplus > 0;

  const handleConfirm = async () => {
    if (choicesPending) return;
    setIsSaving(true);
    try {
      const result = run(new Date().toISOString());
      const extras = [
        ...(result.fromSurplus ? [`${result.fromSurplus} da sobra da prateleira`] : []),
        ...(result.fromStock ? [`${result.fromStock} do Estoque`] : []),
      ];
      const description = action === 'separar'
        ? `Separou: ${safeQty}x ${displayName}${extras.length ? ` + ${extras.join(' + ')}` : ''}`
        : action === 'produzir'
          ? `Embalou: ${safeQty}x ${displayName}`
          : `Retirou da prateleira: ${safeQty}x ${displayName}${target ? ` para ${target.name}` : ' (venda direta)'}`;
      const surplusAfter = (action === 'retirar' || action === 'separar') && result.fromSurplus
        ? setSurplusQty(surplus, matchKey, surplusHere - result.fromSurplus)
        : undefined;
      const stockAfter = action === 'separar' && result.fromStock
        ? setSurplusQty(stock, matchKey, stockHere - result.fromStock)
        : undefined;
      await onConfirm(result, description, surplusAfter, stockAfter);
      onClose();
    } catch {
      // Não gravou (o aviso de erro já apareceu): a janela fica aberta para tentar de novo
    } finally {
      setIsSaving(false);
    }
  };

  const chipsTitle = action === 'retirar' ? 'Sai dos pedidos (menor prioridade primeiro)' : 'Vai para os pedidos (prioridade primeiro)';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className={`size-10 rounded-2xl flex items-center justify-center ${cfg.accent}`}>
              <Icon className="size-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white">{cfg.title}</h2>
              <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">{cfg.subtitle}</p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto custom-scrollbar">
          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700">
            <p className="text-sm font-black text-slate-900 dark:text-white">{displayName}</p>
            <p className="text-[10px] text-slate-400 font-bold mt-0.5">
              {available} un. {action === 'separar' ? 'faltando separar' : action === 'produzir' ? 'separadas aguardando produção' : 'na prateleira'}
              {action === 'retirar' && surplusHere > 0 ? ` (${surplusHere} de sobra, sem pedido)` : ''}
            </p>
            {action === 'retirar' && onManage && (
              <button onClick={() => onManage(matchKey)} className="mt-1 text-[10px] font-bold text-emerald-600 hover:underline">
                Contagem errada ou retirar sem pedido? Gestão da prateleira
              </button>
            )}
          </div>

          {action === 'retirar' && (
            <div>
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-2">Para qual pedido?</label>
              <select
                value={targetId}
                onChange={e => setTargetId(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm outline-none focus:border-primary"
              >
                <option value="">Nenhum — venda direta</option>
                {targets.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.priority ? `[${SHIP_PRIORITY_LABELS[t.priority].toUpperCase()}] ` : ''}{t.name} (precisa de {t.room})
                  </option>
                ))}
              </select>
            </div>
          )}

          {isSep && sobraHere > 0 && (
            <FreeChoice
              tone="emerald"
              title={`Na prateleira, sem pedido (sobra): ${sobraHere} pronta${sobraHere > 1 ? 's' : ''}`}
              detail={`Usar a sobra primeiro? Vão ${Math.min(sobraHere, available)} pronta(s) para os pedidos.`}
              value={useSobra}
              onChange={setUseSobra}
            />
          )}
          {isSep && stockAsked && (
            <FreeChoice
              tone="sky"
              title={`No Estoque: ${stockHere} pacote${stockHere > 1 ? 's' : ''}`}
              detail={`Usar o Estoque? Vão ${Math.min(stockHere, available - sobraUse)} pacote(s) como separados.`}
              value={useStock}
              onChange={setUseStock}
            />
          )}
          {isSep && freeUse > 0 && (
            <div className="p-3 rounded-2xl bg-primary/5 border border-primary/20 text-xs font-bold text-slate-700 dark:text-slate-200 space-y-0.5">
              {sobraUse > 0 && <p>Da sobra da prateleira: {sobraUse}</p>}
              {stockUse > 0 && <p>Do Estoque: {stockUse}</p>}
              <p className="text-primary font-black">Faltam separar: {remaining} embalage{remaining === 1 ? 'm' : 'ns'}</p>
            </div>
          )}

          <div>
            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest block mb-2">
              {isSep && freeUse > 0 ? 'Quantas embalagens você separou agora?' : cfg.question}
            </label>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setQty(Math.max(minQty, safeQty - 1))}
                className="size-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-black text-lg"
              >−</button>
              <input
                type="number"
                min={minQty}
                max={maxQty}
                value={safeQty}
                onChange={e => setQty(parseInt(e.target.value) || minQty)}
                className="flex-1 text-center text-2xl font-black bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2 outline-none focus:border-primary"
              />
              <button
                onClick={() => setQty(Math.min(maxQty, safeQty + 1))}
                className="size-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-black text-lg"
              >+</button>
            </div>
          </div>

          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-2">
            {fromSurplus > 0 && (
              <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Sai da sobra (sem pedido): {fromSurplus}</p>
            )}
            {fromStock > 0 && (
              <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Sai do Estoque: {fromStock}</p>
            )}
            <OrderChips
              title={chipsTitle}
              chips={preview.allocations}
              orders={orders}
              empty={fromSurplus > 0 ? 'Nenhum pedido perde embalagens.' : 'Nenhum pedido afetado.'}
            />
            {(preview.lent?.length || 0) > 0 && (
              <div className="pt-1">
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Reposição com embalagens já separadas</p>
                {preview.lent!.map((l, i) => (
                  <p key={i} className="text-[10px] text-slate-600 dark:text-slate-300">{l.qty}× de {l.from} → {l.to}</p>
                ))}
              </div>
            )}
            <StatusMovesList moves={moves} />
          </div>

          <div className="flex gap-3 pt-1">
            <button
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Cancelar
            </button>
            <button
              onClick={handleConfirm}
              disabled={isSaving || !changesSomething || choicesPending}
              title={choicesPending ? 'Escolha se vai usar a sobra / o Estoque' : undefined}
              className={`flex-1 py-2.5 rounded-xl text-white text-sm font-black transition-colors disabled:opacity-50 flex items-center justify-center gap-2 ${backCount > 0 ? 'bg-red-500 hover:bg-red-600' : cfg.button}`}
            >
              {isSaving && <Loader2 className="size-4 animate-spin" />}
              {backCount > 0 ? `Confirmar (${backCount} volta${backCount > 1 ? 'm' : ''} de coluna)` : 'Confirmar'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
