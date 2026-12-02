'use client';

import { Search, Bell, Plus, MessageSquare, LogOut, User, Menu, X, PenLine } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { auth } from '@/lib/firebase';
import { signOut } from 'firebase/auth';
import { useUser } from '@/lib/hooks';

interface HeaderProps {
  title: string;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onImportWhatsApp?: () => void;
  onNewOrder?: () => void;
  newOrderLabel?: string;
  /** Pedido manual (sem IA) — na Produção, ao lado do WhatsApp */
  onManualOrder?: () => void;
  children?: React.ReactNode;
}

export default function Header({ title, searchQuery, onSearchChange, onImportWhatsApp, onNewOrder, newOrderLabel = 'Novo Pedido', onManualOrder, children }: HeaderProps) {
  const { userProfile } = useUser();

  const handleLogout = () => {
    signOut(auth);
  };
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (mobileSearchOpen && mobileInputRef.current) {
      mobileInputRef.current.focus();
    }
  }, [mobileSearchOpen]);

  return (
    <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between px-4 md:px-8 shrink-0 relative">
      <div className="flex items-center gap-3 md:gap-6">
        <button 
          onClick={() => window.dispatchEvent(new CustomEvent('toggleSidebar'))}
          className="md:hidden p-2 -ml-2 text-slate-500 hover:text-slate-800 dark:hover:text-white"
        >
          <Menu className="size-6" />
        </button>
        <div className="flex items-center gap-4">
          <h2 className="text-base md:text-lg font-bold text-slate-900 dark:text-white truncate max-w-[150px] sm:max-w-none">{title}</h2>
          <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-emerald-50 dark:bg-emerald-900/20 rounded-full">
            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Live Updates</span>
          </div>
        </div>
        {children}
      </div>

      <div className="flex items-center gap-2 md:gap-4">
        {onSearchChange && (
          <>
            {/* Desktop */}
            <div className="relative hidden md:block">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar pedidos..."
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="pl-10 pr-4 py-2 bg-slate-100 dark:bg-slate-800 border-none rounded-xl text-sm focus:ring-2 focus:ring-primary w-64 transition-all"
              />
            </div>
            {/* Mobile: botao lupa */}
            {!mobileSearchOpen && (
              <button
                onClick={() => setMobileSearchOpen(true)}
                className="md:hidden p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-primary transition-all"
              >
                <Search className="size-5" />
              </button>
            )}
          </>
        )}
        
        <div className="flex items-center gap-2">
          {onImportWhatsApp && (
            <button 
              onClick={onImportWhatsApp}
              className="bg-emerald-500 hover:bg-emerald-600 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all shadow-lg shadow-emerald-500/20"
            >
              <MessageSquare className="size-4" /> WhatsApp
            </button>
          )}

          {onManualOrder && (
            <button
              onClick={onManualOrder}
              title="Pedido manual (sem IA)"
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary hover:text-primary px-3 md:px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all"
            >
              <PenLine className="size-4" /> <span className="hidden sm:inline">Manual</span>
            </button>
          )}

          {onNewOrder && (
            <button 
              onClick={onNewOrder}
              className="bg-primary hover:bg-primary/90 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all shadow-lg shadow-primary/20"
            >
              <Plus className="size-4" /> {newOrderLabel}
            </button>
          )}
        </div>

        <div className="h-8 w-px bg-slate-200 dark:bg-slate-800 mx-2"></div>

        <div className="flex items-center gap-3">
          <div className="hidden lg:block text-right">
            <p className="text-xs font-bold text-slate-900 dark:text-white">{userProfile?.email}</p>
            <p className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">{userProfile?.role.replace('_', ' ')}</p>
          </div>
          <button 
            onClick={handleLogout}
            className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition-all"
            title="Sair"
          >
            <LogOut className="size-5" />
          </button>
        </div>
      </div>
      {/* Campo expandido mobile */}
      {onSearchChange && mobileSearchOpen && (
        <div className="md:hidden absolute top-16 left-0 right-0 z-50 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center gap-2 shadow-lg">
          <Search className="size-4 text-slate-400 shrink-0" />
          <input
            ref={mobileInputRef}
            type="text"
            placeholder="Buscar pedidos..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white outline-none placeholder:text-slate-400"
          />
          <button
            onClick={() => { setMobileSearchOpen(false); onSearchChange(''); }}
            className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
    </header>
  );
}
