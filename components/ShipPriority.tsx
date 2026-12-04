'use client';

import React from 'react';
import { Order } from '@/lib/types';
import { ShipPriority, SHIP_PRIORITY_LABELS, getShipPriority, shipByForChoice } from '@/lib/production';

const OPTIONS: ShipPriority[] = ['hoje', 'amanha', 'semana', 'proxima_semana'];

// Prazo por dia em vermelho; por semana em laranja/âmbar
export const SHIP_PRIORITY_STYLES: Record<ShipPriority, { active: string; idle: string; badge: string; border: string }> = {
  hoje: {
    active: 'bg-red-600 border-red-600 text-white',
    idle: 'border-red-200 dark:border-red-900/50 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20',
    badge: 'bg-red-600 text-white',
    border: 'border-red-500 dark:border-red-600 ring-1 ring-red-500/60 shadow-[0_0_10px_rgba(239,68,68,0.25)]',
  },
  amanha: {
    active: 'bg-red-500 border-red-500 text-white',
    idle: 'border-red-200 dark:border-red-900/50 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20',
    badge: 'bg-red-500 text-white',
    border: 'border-red-400 dark:border-red-700 ring-1 ring-red-400/50',
  },
  semana: {
    active: 'bg-orange-500 border-orange-500 text-white',
    idle: 'border-orange-200 dark:border-orange-900/50 text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20',
    badge: 'bg-orange-500 text-white',
    border: 'border-orange-400 dark:border-orange-700',
  },
  proxima_semana: {
    active: 'bg-amber-500 border-amber-500 text-white',
    idle: 'border-amber-200 dark:border-amber-900/50 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20',
    badge: 'bg-amber-500 text-white',
    border: '',
  },
};

export function ShipPriorityBadge({ priority, className = '' }: { priority: ShipPriority | null; className?: string }) {
  if (!priority) return null;
  return (
    <span className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wide whitespace-nowrap ${SHIP_PRIORITY_STYLES[priority].badge} ${className}`}>
      {SHIP_PRIORITY_LABELS[priority]}
    </span>
  );
}

// Seletor sem estado — clicar no botão já ativo desmarca (onChange(null))
export function ShipPrioritySelector({ value, onChange, size = 'sm' }: {
  value: ShipPriority | null;
  onChange: (value: ShipPriority | null) => void;
  size?: 'sm' | 'md';
}) {
  const base = size === 'md' ? 'px-3 py-1.5 text-xs' : 'px-2 py-1 text-[10px]';
  return (
    <div className="flex flex-wrap gap-1.5">
      {OPTIONS.map(option => (
        <button
          key={option}
          type="button"
          onClick={e => { e.stopPropagation(); onChange(value === option ? null : option); }}
          onPointerDown={e => e.stopPropagation()}
          className={`${base} rounded-lg font-black uppercase tracking-wide border transition-all ${
            value === option ? SHIP_PRIORITY_STYLES[option].active : SHIP_PRIORITY_STYLES[option].idle
          }`}
        >
          {SHIP_PRIORITY_LABELS[option]}
        </button>
      ))}
    </div>
  );
}

// Seletor ligado a um pedido existente (card do Kanban e modal de detalhes)
export function ShipPriorityToggle({ order, onUpdateOrder, size = 'sm' }: {
  order: Order;
  onUpdateOrder: (o: Order) => void;
  size?: 'sm' | 'md';
}) {
  const current = getShipPriority(order);
  const handleChange = (choice: ShipPriority | null) => {
    const deadline = choice ? shipByForChoice(choice, order.createdAt) : { shipBy: null, shipByMode: null };
    onUpdateOrder({
      ...order,
      ...deadline,
      statusHistory: [
        ...(order.statusHistory || []),
        { action: choice ? `Prioridade: ${SHIP_PRIORITY_LABELS[choice].toLowerCase()}` : 'Prioridade removida', timestamp: new Date().toISOString() },
      ],
    });
  };
  return <ShipPrioritySelector value={current} onChange={handleChange} size={size} />;
}
