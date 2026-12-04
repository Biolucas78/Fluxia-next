// Ponte entre handleUpdateOrder (lib/hooks.ts) e a janela "De onde vieram as embalagens?"
// (components/ShelfDecisionHost.tsx, montada no layout). Quando um pedido pula de Pedidos/Emb.
// Separadas direto pra Caixa Montada/Enviado/Entregue, a gravação espera a resposta do usuário.

import { Order } from './types';
import { JumpNeed, ShelfPlan, ShelfSurplus, defaultShelfPlan } from './production';

export interface ShelfDecisionRequest {
  prev: Order;
  incoming: Order;
  orders: Order[];
  surplus: ShelfSurplus;
  needs: JumpNeed[];
}

interface Pending extends ShelfDecisionRequest {
  resolve: (plan: ShelfPlan | null) => void;
}

const queue: Pending[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

export function requestShelfDecision(req: ShelfDecisionRequest): Promise<ShelfPlan | null> {
  // Sem a janela montada (não deveria acontecer): segue o padrão "da prateleira".
  if (listeners.size === 0) return Promise.resolve(defaultShelfPlan(req.needs));
  return new Promise(resolve => {
    queue.push({ ...req, resolve });
    notify();
  });
}

export function subscribeShelfDecisions(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const currentShelfDecision = (): ShelfDecisionRequest | null => queue[0] ?? null;

export function resolveShelfDecision(plan: ShelfPlan | null) {
  const item = queue.shift();
  item?.resolve(plan);
  notify();
}
