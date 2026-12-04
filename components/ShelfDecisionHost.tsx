'use client';

import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { motion } from 'motion/react';
import { PackageCheck, ArrowRight, AlertTriangle } from 'lucide-react';
import {
  normalizeOrderUpdate, defaultShelfPlan, orderLabel, surplusQty, ShelfPlan, STATUS_LABELS,
} from '@/lib/production';
import {
  subscribeShelfDecisions, currentShelfDecision, resolveShelfDecision, ShelfDecisionRequest,
} from '@/lib/shelf-decision';

const STATUS_ORDER = ['pedidos', 'embalagens_separadas', 'embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'];

// Janela "De onde vieram as embalagens?" — aparece quando um pedido pula de Pedidos/Emb. Separadas
// direto pra Caixa Montada/Enviado/Entregue (ver lib/shelf-decision.ts).
export default function ShelfDecisionHost() {
  const request = useSyncExternalStore(subscribeShelfDecisions, currentShelfDecision, () => null);
  if (!request) return null;
  return <ShelfDecisionModal key={`${request.prev.id}-${request.incoming.status}`} request={request} />;
}

function ShelfDecisionModal({ request }: { request: ShelfDecisionRequest }) {
  const { prev, incoming, orders, surplus, needs } = request;
  const [plan, setPlan] = useState<ShelfPlan>(() => defaultShelfPlan(needs));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') resolveShelfDecision(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const preview = useMemo(
    () => normalizeOrderUpdate(prev, incoming, orders, new Date().toISOString(), { surplus, shelfPlan: plan }),
    [prev, incoming, orders, surplus, plan],
  );

  const affected = preview.others.map(o => {
    const before = orders.find(b => b.id === o.id);
    const notes = (o.statusHistory || []).slice((before?.statusHistory || []).length)
      .filter(h => h.details)
      .map(h => h.details as string);
    const back = before ? STATUS_ORDER.indexOf(o.status) < STATUS_ORDER.indexOf(before.status) : false;
    return { id: o.id, name: orderLabel(o), from: before?.status, to: o.status, back, notes };
  });
  const goingBack = affected.filter(a => a.back).length;
  const surplusUsed = needs
    .map(n => ({ display: n.display, qty: surplusQty(surplus, n.key) - surplusQty(preview.surplusAfter ?? surplus, n.key) }))
    .filter(s => s.qty > 0);

  const setAll = (fromShelf: boolean) =>
    setPlan(Object.fromEntries(needs.map(n => [n.key, fromShelf ? Math.min(n.need, n.available) : 0])));

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-2xl flex items-center justify-center bg-red-100 dark:bg-red-900/30 text-red-500 shrink-0">
              <PackageCheck className="size-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-slate-900 dark:text-white leading-tight">De onde vieram as embalagens?</h2>
              <p className="text-xs text-slate-500 font-bold truncate">
                {orderLabel(prev)}: {STATUS_LABELS[prev.status]} → {STATUS_LABELS[incoming.status]}
              </p>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Este pedido ainda não tinha tudo pronto. Diga quanto de cada produto você pegou da prateleira —
            o resto conta como separado e produzido na hora, só pra ele.
          </p>

          <div className="flex gap-2">
            <button onClick={() => setAll(true)} className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
              Tudo da prateleira
            </button>
            <button onClick={() => setAll(false)} className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
              Tudo montado na hora
            </button>
          </div>

          <div className="space-y-2">
            {needs.map(n => {
              const max = Math.min(n.need, n.available);
              const value = Math.max(0, Math.min(max, plan[n.key] ?? 0));
              const set = (v: number) => setPlan(p => ({ ...p, [n.key]: Math.max(0, Math.min(max, v)) }));
              return (
                <div key={n.key} className="p-3 rounded-2xl border border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-black text-slate-900 dark:text-white">{n.display}</p>
                    <p className="text-[10px] font-bold text-slate-400 whitespace-nowrap">faltavam {n.need}</p>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest w-24">Da prateleira</span>
                    <button onClick={() => set(value - 1)} className="size-7 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-black text-slate-600 dark:text-slate-200">−</button>
                    <input
                      type="number"
                      min={0}
                      max={max}
                      value={value}
                      onChange={e => set(parseInt(e.target.value) || 0)}
                      className="w-14 text-center text-base font-black bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 rounded-lg py-0.5 outline-none focus:border-primary"
                    />
                    <button onClick={() => set(value + 1)} className="size-7 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-black text-slate-600 dark:text-slate-200">+</button>
                    <span className="text-[10px] text-slate-400">de {n.available} na prateleira</span>
                  </div>
                  <p className="mt-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    Montado na hora: {n.need - value}
                  </p>
                </div>
              );
            })}
          </div>

          {(affected.length > 0 || surplusUsed.length > 0) && (
            <div className="p-3 rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50 dark:bg-amber-900/10 space-y-2">
              <p className="text-[9px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest flex items-center gap-1">
                <AlertTriangle className="size-3" /> O que muda na prateleira
              </p>
              {surplusUsed.map((s, i) => (
                <p key={i} className="text-[11px] text-slate-700 dark:text-slate-300">
                  Sobra da prateleira (sem pedido): sai {s.qty}× {s.display}
                </p>
              ))}
              {affected.map(a => (
                <div key={a.id}>
                  <p className="text-[11px] font-black text-slate-800 dark:text-slate-200 flex flex-wrap items-center gap-1">
                    {a.name}
                    {a.from && a.from !== a.to && (
                      <span className={`flex items-center gap-1 ${a.back ? 'text-red-600' : 'text-emerald-600'}`}>
                        · {STATUS_LABELS[a.from]} <ArrowRight className="size-3" /> {STATUS_LABELS[a.to]}
                      </span>
                    )}
                  </p>
                  {a.notes.map((n, i) => <p key={i} className="text-[10px] text-slate-500 dark:text-slate-400 pl-2">{n}</p>)}
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button
              onClick={() => resolveShelfDecision(null)}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              onClick={() => resolveShelfDecision(plan)}
              className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-black"
            >
              {goingBack > 0 ? `Confirmar (${goingBack} volta${goingBack > 1 ? 'm' : ''} de coluna)` : 'Confirmar'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
