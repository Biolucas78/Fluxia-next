'use client';

import React from 'react';

// Cores por café dos minicards do Dashboard (Demanda, Separadas, Na Prateleira, Estoque)
export const getCoffeeCardStyle = (name: string) => {
  const n = name.toLowerCase();
  if (n.includes('drip')) return 'bg-green-50 dark:bg-green-900/10 border-green-200 dark:border-green-900/30';
  if (n.includes('catuai') || n.includes('catuaí')) return 'bg-rose-100 dark:bg-rose-900/20 border-rose-300 dark:border-rose-900/40';
  if (n.includes('bourbom') || n.includes('bourbon')) return 'bg-yellow-100 dark:bg-yellow-900/20 border-yellow-300 dark:border-yellow-900/40';
  if (n.includes('gourmet')) return 'bg-stone-200 dark:bg-stone-900/30 border-stone-300 dark:border-stone-700';
  if (n.includes('clara')) return 'bg-fuchsia-50 dark:bg-fuchsia-900/10 border-fuchsia-300 dark:border-fuchsia-900/40';
  if (n.includes('intensa')) return 'bg-slate-100 dark:bg-slate-800/50 border-slate-300 dark:border-slate-700';
  if (n.includes('yellow')) return 'bg-blue-50 dark:bg-blue-900/10 border-blue-200 dark:border-blue-900/30';
  return 'bg-slate-50 dark:bg-slate-800/50 border-slate-100 dark:border-slate-700';
};

export const getCoffeeQtyColor = (name: string) => {
  const n = name.toLowerCase();
  if (n.includes('drip')) return 'text-green-600 dark:text-green-400';
  if (n.includes('catuai') || n.includes('catuaí')) return 'text-rose-700 dark:text-rose-400';
  if (n.includes('bourbom') || n.includes('bourbon')) return 'text-yellow-600 dark:text-yellow-500';
  if (n.includes('gourmet')) return 'text-stone-600 dark:text-stone-400';
  if (n.includes('clara')) return 'text-fuchsia-600 dark:text-fuchsia-400';
  if (n.includes('intensa')) return 'text-slate-500 dark:text-slate-400';
  if (n.includes('yellow')) return 'text-blue-500 dark:text-blue-400';
  return 'text-slate-700 dark:text-white';
};

// "Catuaí 250g (Moido) · Personalizado" → partes para o minicard
export function splitDisplayName(displayName: string) {
  const personalizado = displayName.includes(' · Personalizado');
  const baseName = displayName.replace(' · Personalizado', '');
  const grind = baseName.includes('(') ? baseName.match(/\(([^)]+)\)/)?.[1] || '' : '';
  const cleanName = baseName.replace(/\s*\([^)]*\)/, '').trim();
  const weightMatch = cleanName.match(/(\d+g|\d+kg)/i);
  const weight = weightMatch ? weightMatch[0] : '';
  const coffeeName = cleanName.replace(weight, '').trim() || cleanName;
  return { coffeeName, weight, grind, personalizado };
}

interface Props {
  displayName: string;
  qty: number;
  onClick?: () => void;
  selected?: boolean;
  title?: string;
  grindClass?: string;
  badge?: React.ReactNode;
}

export default function ShelfMiniCard({ displayName, qty, onClick, selected, title, grindClass = 'text-primary', badge }: Props) {
  const { coffeeName, weight, grind, personalizado } = splitDisplayName(displayName);
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex flex-col items-center justify-center px-1 py-2 rounded-xl border text-center min-h-[80px] transition-all hover:scale-105 hover:shadow-md active:scale-95 cursor-pointer relative group/shelf ${getCoffeeCardStyle(coffeeName)} ${selected ? 'ring-2 ring-primary ring-offset-1 dark:ring-offset-slate-900' : ''}`}
    >
      <span className={`text-lg font-black leading-none ${getCoffeeQtyColor(coffeeName)}`}>{qty}</span>
      <span className="text-[7px] font-black text-slate-400 uppercase tracking-widest mb-1">un</span>
      <span className="text-[10px] font-black text-slate-900 dark:text-white leading-tight">{coffeeName} {weight}</span>
      {grind && <span className={`text-[9px] font-bold uppercase ${grindClass}`}>{grind}</span>}
      {personalizado && <span className="text-[8px] font-bold text-amber-500 uppercase tracking-wide">Pers.</span>}
      {badge}
    </button>
  );
}
