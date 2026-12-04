'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { Order, DashboardStats, UserProfile, UserRole, UserPermissions, Lead, CRMStats, AuthorizedEmail, AnalyticsStats, LeadHistory } from './types';
import { calculateWeightInKg } from './parser';
import { normalizeOrderUpdate, jumpNeeds, captureSurplus, isProductionStatus, ShelfSurplus, ShelfPlan } from './production';
import { requestShelfDecision } from './shelf-decision';
import { db, auth } from './firebase';
import { collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, query, setDoc, getDoc, orderBy, where, getDocFromServer, writeBatch, WriteBatch } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const sanitizeForFirestore = (obj: any): any => {
  if (obj === undefined) return undefined;
  if (obj === null) return null;
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(sanitizeForFirestore).filter(item => item !== undefined);
  }
  const sanitized: any = {};
  let hasValue = false;
  Object.keys(obj).forEach(key => {
    const value = obj[key];
    const sanitizedValue = sanitizeForFirestore(value);
    if (sanitizedValue !== undefined) {
      sanitized[key] = sanitizedValue;
      hasValue = true;
    }
  });
  return hasValue ? sanitized : {};
};

export function useInventory() {
  const [stocks, setStocks] = useState<Record<string, number>>({});
  
  useEffect(() => {
    const isDev = process.env.NODE_ENV === 'development' || window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'inventory_dev' : 'inventory_prod';
    const unsub = onSnapshot(doc(db, 'settings', docId), (docSnap) => {
      if (docSnap.exists()) {
        setStocks(docSnap.data().stocks || {});
      } else {
        setStocks({});
      }
    });
    return unsub;
  }, []);

  const updateStock = async (type: string, value: number) => {
    const isDev = process.env.NODE_ENV === 'development' || window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'inventory_dev' : 'inventory_prod';
    const ref = doc(db, 'settings', docId);
    await setDoc(ref, { stocks: { [type]: value } }, { merge: true });
  };

  return { stocks, updateStock };
}

export interface RecurrenceMessages {
  b2b_1: string;
  b2b_2: string;
  b2b_3: string;
  pf_1: string;
  pf_2: string;
  pf_3: string;
}

export const defaultRecurrenceMessages: RecurrenceMessages = {
  b2b_1: `Bom dia {Nome}. Tudo bem? Precisa de reposição do Café Fazenda Itaoca essa semana? Tem torra fresquinha saindo hoje. Obrigado e boa semana.`,
  b2b_2: `Olá {Nome}, como estão as vendas? Passando para avisar que temos nova fornada de torra essa semana. Vamos agendar uma reposição?`,
  b2b_3: `Oi {Nome}, tudo certo? O estoque de Itaoca aguentou bem? Qualquer necessidade de reposição estamos à disposição!`,
  pf_1: `Bom dia {Nome}. Tudo bem? Seu estoque de cafés especiais já está acabando? Tem torra fresquinha saindo da Fazenda Itaoca hoje. Obrigado e boa semana.`,
  pf_2: `Olá {Nome}, tudo bem? Passando para lembrar que temos torra fresca saindo do forno! Quer garantir seu café para a semana?`,
  pf_3: `Oi {Nome}, como vai? Precisando renovar o estoque de cafés para casa? Pode contar com a gente!`
};

export function useRecurrenceMessages() {
  const [messages, setMessages] = useState<RecurrenceMessages>(defaultRecurrenceMessages);

  useEffect(() => {
    const isDev = window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'recurrence_messages_dev' : 'recurrence_messages_prod';
    const unsub = onSnapshot(doc(db, 'settings', docId), (docSnap) => {
      if (docSnap.exists() && docSnap.data().messages) {
        setMessages({ ...defaultRecurrenceMessages, ...docSnap.data().messages });
      } else {
        setMessages(defaultRecurrenceMessages);
      }
    });
    return unsub;
  }, []);

  const updateMessages = async (newMessages: RecurrenceMessages) => {
    const isDev = window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'recurrence_messages_dev' : 'recurrence_messages_prod';
    const ref = doc(db, 'settings', docId);
    await setDoc(ref, { messages: newMessages }, { merge: true });
  };

  return { messages, updateMessages };
}

// Momento em que a fila da Recorrência foi reorganizada pela última vez (botão "Atualizar").
// Clientes "movidos para o fim" antes desse momento (ou antes do início do dia) voltam à posição normal.
export function useRecurrenceQueueReset() {
  const [resetAt, setResetAt] = useState<string | null>(null);

  useEffect(() => {
    const isDev = window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'recurrence_queue_dev' : 'recurrence_queue_prod';
    const unsub = onSnapshot(doc(db, 'settings', docId), (docSnap) => {
      setResetAt(docSnap.exists() ? (docSnap.data().resetAt || null) : null);
    });
    return unsub;
  }, []);

  const resetQueue = async () => {
    const isDev = window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    const docId = isDev ? 'recurrence_queue_dev' : 'recurrence_queue_prod';
    await setDoc(doc(db, 'settings', docId), { resetAt: new Date().toISOString() }, { merge: true });
  };

  return { resetAt, resetQueue };
}

// Sobra da prateleira: embalagens prontas que não pertencem a nenhum pedido (ver lib/production.ts).
// Estoque: pacotes com zíper (café que sobrou da torra), sem pedido — contam como separadas.
export type ShelfKind = 'prateleira' | 'estoque';
const shelfSurplusDocId = (kind: ShelfKind) => {
  const base = kind === 'estoque' ? 'estoque_pacotes' : 'shelf_surplus';
  if (typeof window === 'undefined') return `${base}_prod`;
  const isDev = process.env.NODE_ENV === 'development' || window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
  return isDev ? `${base}_dev` : `${base}_prod`;
};

export function useShelfSurplus(kind: ShelfKind = 'prateleira') {
  const [surplus, setSurplus] = useState<ShelfSurplus>({});
  const surplusRef = useRef<ShelfSurplus>({});

  useEffect(() => {
    let unsubDoc: (() => void) | undefined;
    const unsubAuth = onAuthStateChanged(auth, (user) => {
      unsubDoc?.();
      unsubDoc = undefined;
      if (!user) return;
      unsubDoc = onSnapshot(doc(db, 'settings', shelfSurplusDocId(kind)), (snap) => {
        const items = (snap.exists() ? snap.data().items : null) || {};
        surplusRef.current = items;
        setSurplus(items);
      }, (error) => console.warn(`[${kind}]`, error));
    });
    return () => { unsubDoc?.(); unsubAuth(); };
  }, [kind]);

  const docRef = () => doc(db, 'settings', shelfSurplusDocId(kind));
  const payload = (items: ShelfSurplus) => sanitizeForFirestore({ items, updatedAt: new Date().toISOString() });

  const saveSurplus = async (items: ShelfSurplus) => {
    surplusRef.current = items;
    setSurplus(items);
    await setDoc(docRef(), payload(items));
  };

  // Coloca a gravação num lote junto com os pedidos (ou grava tudo, ou nada).
  // Devolve a função que desfaz a mudança na tela se o lote falhar.
  const stageSurplus = (batch: WriteBatch, items: ShelfSurplus) => {
    const before = surplusRef.current;
    surplusRef.current = items;
    setSurplus(items);
    batch.set(docRef(), payload(items));
    return () => {
      surplusRef.current = before;
      setSurplus(before);
    };
  };

  return { surplus, surplusRef, saveSurplus, stageSurplus };
}

export function useOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  // Gravações ainda não refletidas pelo listener — evita que duas gravações seguidas
  // (ex: mover vários pedidos de uma vez) calculem a prateleira com dados velhos.
  const pendingRef = useRef<Map<string, Order>>(new Map());
  // Lista sempre atual — handleUpdateOrder pode esperar a janela de confirmação.
  const ordersRef = useRef<Order[]>(orders);
  ordersRef.current = orders;
  const { surplusRef, stageSurplus } = useShelfSurplus();
  const { surplusRef: stockRef, stageSurplus: stageStock } = useShelfSurplus('estoque');

  // Campos de produção gravados nos pedidos afetados por outro (retirada, captura, Gestão)
  const productionFields = (o: Order) => sanitizeForFirestore({
    status: o.status,
    products: o.products,
    statusHistory: o.statusHistory || [],
    shelfRemovals: o.shelfRemovals || [],
  });

  // Grava pedidos + sobra da prateleira + Estoque num lote só: ou grava tudo, ou nada.
  // Antes eram gravações separadas — se a da prateleira falhasse, os pedidos já tinham mudado
  // e a contagem ficava desencontrada.
  const commitProductionBatch = async (
    writes: { id: string; data: Record<string, any> }[],
    free: { surplus?: ShelfSurplus; stock?: ShelfSurplus },
    pending: Order[],
  ) => {
    const collectionName = getCollectionName();
    const batch = writeBatch(db);
    writes.forEach(w => batch.update(doc(db, collectionName, w.id), w.data));
    const rollbacks: (() => void)[] = [];
    if (free.surplus) rollbacks.push(stageSurplus(batch, free.surplus));
    if (free.stock) rollbacks.push(stageStock(batch, free.stock));
    pending.forEach(o => pendingRef.current.set(o.id, o));
    try {
      await batch.commit();
    } catch (e) {
      rollbacks.forEach(undo => undo());
      pending.forEach(o => pendingRef.current.delete(o.id));
      throw e;
    }
  };

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setUserId(user ? user.uid : null);
    });
    return () => unsubscribeAuth();
  }, []);

  useEffect(() => {
    if (!userId) {
      const timer = setTimeout(() => {
        setOrders([]);
        setIsLoaded(true);
      }, 0);
      return () => clearTimeout(timer);
    }
    
    const isDevelopment = () => {
      if (typeof window === 'undefined') return false;
      return process.env.NODE_ENV === 'development' || 
             window.location.hostname.includes('ais-dev') || 
             window.location.hostname.includes('localhost');
    };

    const collectionName = isDevelopment() ? 'orders_dev' : 'orders';

    const migrateData = async () => {
      const saved = localStorage.getItem('coffee_crm_orders');
      if (saved) {
        try {
          const loadedOrders: Order[] = JSON.parse(saved);
          if (loadedOrders.length > 0) {
            for (const order of loadedOrders) {
              const sanitizedOrder = sanitizeForFirestore(order);
              await setDoc(doc(db, collectionName, order.id), sanitizedOrder);
            }
            localStorage.removeItem('coffee_crm_orders');
          }
        } catch (e) {
          console.error("Failed to migrate data", e);
        }
      }
    };

    let isMounted = true;
    let unsubscribeOrders: (() => void) | undefined;

    const setupListener = async () => {
      await migrateData();
      if (!isMounted) return;
      const q = query(collection(db, collectionName));
      let isInitialLoad = true;
      unsubscribeOrders = onSnapshot(q, (snapshot) => {
        if (!isMounted) return;
        if (isInitialLoad) {
          // Carga inicial: mapeia todos os documentos de uma vez
          isInitialLoad = false;
          setOrders(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Order)));
        } else {
          // Atualizações incrementais: só modifica os pedidos que mudaram.
          // Pedidos sem alteração mantêm a mesma referência de objeto,
          // permitindo que React.memo nos cards evite re-renders desnecessários.
          setOrders(prev => {
            let next = prev;
            snapshot.docChanges().forEach(change => {
              pendingRef.current.delete(change.doc.id);
              const updated = { ...change.doc.data(), id: change.doc.id } as Order;
              if (change.type === 'added') {
                if (!next.find(o => o.id === change.doc.id)) {
                  next = [...next, updated];
                }
              } else if (change.type === 'modified') {
                const idx = next.findIndex(o => o.id === change.doc.id);
                if (idx >= 0) {
                  next = [...next.slice(0, idx), updated, ...next.slice(idx + 1)];
                }
              } else if (change.type === 'removed') {
                next = next.filter(o => o.id !== change.doc.id);
              }
            });
            return next;
          });
        }
        setIsLoaded(true);
      }, (error) => {
        if (!isMounted) return;
        console.error(`Failed to fetch orders from Firestore (${collectionName})`, error);
        setIsLoaded(true);
      });
    };

    setupListener();

    return () => {
      isMounted = false;
      if (unsubscribeOrders) unsubscribeOrders();
    };
  }, [userId]);

  const getCollectionName = () => {
    if (typeof window === 'undefined') return 'orders';
    const isDev = process.env.NODE_ENV === 'development' || window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    return isDev ? 'orders_dev' : 'orders';
  };

  const handleOrderCreated = async (order: Order) => {
    try {
      const sanitizedOrder = sanitizeForFirestore(order);
      const collectionName = getCollectionName();
      await setDoc(doc(db, collectionName, order.id), sanitizedOrder);

      // Pedido novo pega o que tiver na sobra da prateleira (prontas) e no Estoque (separadas),
      // por prioridade, como tudo.
      const hasFree = Object.keys(surplusRef.current).length > 0 || Object.keys(stockRef.current).length > 0;
      if (isProductionStatus(order.status) && !order.archived && !order.isDeleted && hasFree) {
        try {
          const current = [
            ...ordersRef.current.map(o => pendingRef.current.get(o.id) ?? o).filter(o => o.id !== order.id),
            order,
          ];
          const cap = captureSurplus(current, surplusRef.current, new Date().toISOString(), stockRef.current);
          if (cap.used.length > 0 || cap.usedStock.length > 0) {
            await commitProductionBatch(
              cap.updates.map(o => ({ id: o.id, data: productionFields(o) })),
              {
                surplus: cap.used.length > 0 ? cap.surplusAfter : undefined,
                stock: cap.usedStock.length > 0 ? cap.stockAfter : undefined,
              },
              cap.updates,
            );
            const parts = [
              ...(cap.used.length ? [`da sobra da prateleira: ${cap.used.map(u => `${u.qty}× ${u.display}`).join(', ')}`] : []),
              ...(cap.usedStock.length ? [`do Estoque: ${cap.usedStock.map(u => `${u.qty}× ${u.display}`).join(', ')}`] : []),
            ];
            const names = [...new Set(cap.allocations.map(a => a.name))];
            toast(`Pegou ${parts.join(' · ')} → ${names.join(', ')}`, { duration: 7000 });
          }
        } catch (e) {
          console.warn('[sobra da prateleira] Não foi possível aplicar ao pedido novo:', e);
        }
      }

      // Salvar/atualizar cliente no banco e propagar para outros pedidos
      if (order.clientName && typeof window !== 'undefined') {
        try {
          const clientData = {
            nome: order.clientName,
            fantasia: order.tradeName || '',
            celular: order.phone || '',
            email: order.email || '',
            numeroDocumento: order.cnpj || order.cpf || '',
            addressDetails: order.addressDetails,
          };
          await fetch('/api/clientes/atualizar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientData, orderId: order.id, propagate: false }),
          });
        } catch (e) {
          console.warn('[clientes] Nao foi possivel salvar cliente:', e);
        }
      }
    } catch (e) {
      console.error("Failed to save to Firestore", e);
    }
  };

  // Devolve false se o usuário cancelou (janela "De onde vieram as embalagens?").
  const handleUpdateOrder = async (updatedOrder: Order): Promise<boolean> => {
    try {
      const snapshot = () => ordersRef.current.map(o => pendingRef.current.get(o.id) ?? o);
      let current = snapshot();
      let prev = current.find(o => o.id === updatedOrder.id);

      // Pulou de Pedidos/Emb. Separadas pra Caixa Montada/Enviado/Entregue sem ter tudo pronto
      // e tem algo na prateleira: pergunta o que saiu de lá antes de mexer em outros pedidos.
      let shelfPlan: ShelfPlan | undefined;
      const needs = jumpNeeds(prev, updatedOrder, current, surplusRef.current);
      if (prev && needs.some(n => n.available > 0)) {
        const plan = await requestShelfDecision({ prev, incoming: updatedOrder, orders: current, surplus: surplusRef.current, needs });
        if (!plan) {
          toast('Mudança de coluna cancelada.');
          return false;
        }
        shelfPlan = plan;
        current = snapshot();
        prev = current.find(o => o.id === updatedOrder.id);
      }

      const { primary, others, notice, surplusAfter } = normalizeOrderUpdate(
        prev, updatedOrder, current, new Date().toISOString(), { surplus: surplusRef.current, shelfPlan },
      );

      const { id, ...updateData } = sanitizeForFirestore(primary);
      // Pedidos afetados por retirada da prateleira: grava só os campos de produção
      await commitProductionBatch(
        [{ id, data: updateData }, ...others.map(o => ({ id: o.id, data: productionFields(o) }))],
        { surplus: surplusAfter },
        [...(prev ? [{ ...prev, ...primary }] : []), ...others],
      );
      if (notice) toast(notice, { duration: 9000 });
      return true;
    } catch (e) {
      console.error("Failed to update in Firestore", e);
      toast.error('Não foi possível gravar a alteração — nada foi mudado. Tente de novo.');
      return false;
    }
  };

  // Operações do Dashboard (separar, produzir, retirar, Gestão da prateleira/Estoque, Retornar):
  // vários pedidos + sobra/Estoque gravados num lote só. Cada pedido passa pela mesma regra de
  // handleUpdateOrder (normalizeOrderUpdate), em sequência, como antes.
  const applyProductionUpdates = async (
    updates: Order[],
    free: { surplus?: ShelfSurplus; stock?: ShelfSurplus } = {},
  ): Promise<boolean> => {
    // Alguma mudança pula para Caixa Montada ou além: precisa da janela da prateleira → caminho antigo
    if (updates.some(u => u.status && !isProductionStatus(u.status))) {
      for (const u of updates) {
        if (!(await handleUpdateOrder(u))) return false;
      }
      if (free.surplus || free.stock) {
        try {
          await commitProductionBatch([], free, []);
        } catch (e) {
          console.error('Failed to save shelf', e);
          toast.error('Não foi possível gravar a prateleira/Estoque. Tente de novo.');
          return false;
        }
      }
      return true;
    }
    try {
      const now = new Date().toISOString();
      let current = ordersRef.current.map(o => pendingRef.current.get(o.id) ?? o);
      let surplus = surplusRef.current;
      const writes = new Map<string, { id: string; data: Record<string, any> }>();
      const pending = new Map<string, Order>();
      const notices: string[] = [];
      for (const incoming of updates) {
        const prev = current.find(o => o.id === incoming.id);
        const res = normalizeOrderUpdate(prev, incoming, current, now, { surplus });
        const { id, ...data } = sanitizeForFirestore(res.primary);
        writes.set(id, { id, data });
        const merged = prev ? { ...prev, ...res.primary } : res.primary;
        pending.set(id, merged);
        res.others.forEach(o => {
          if (!writes.has(o.id)) writes.set(o.id, { id: o.id, data: productionFields(o) });
          else writes.set(o.id, { id: o.id, data: { ...writes.get(o.id)!.data, ...productionFields(o) } });
          pending.set(o.id, o);
        });
        if (res.surplusAfter) surplus = res.surplusAfter;
        if (res.notice) notices.push(res.notice);
        const changed = new Map(pending);
        current = current.map(o => changed.get(o.id) ?? o);
      }
      const surplusChanged = surplus !== surplusRef.current;
      await commitProductionBatch(
        [...writes.values()],
        { surplus: free.surplus ?? (surplusChanged ? surplus : undefined), stock: free.stock },
        [...pending.values()],
      );
      notices.forEach(n => toast(n, { duration: 9000 }));
      return true;
    } catch (e) {
      console.error('Failed to apply production updates', e);
      toast.error('Não foi possível gravar — nada foi mudado. Tente de novo.');
      return false;
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    try {
      const orderRef = doc(db, getCollectionName(), orderId);
      await updateDoc(orderRef, {
        isDeleted: true,
        deletedAt: new Date().toISOString()
      });
    } catch (e) {
      console.error("Failed to move to trash", e);
    }
  };

  const handleArchiveOrder = async (orderId: string) => {
    try {
      const orderRef = doc(db, getCollectionName(), orderId);
      await updateDoc(orderRef, { archived: true, archivedAt: new Date().toISOString() });
    } catch (e) {
      console.error("Failed to archive in Firestore", e);
    }
  };

  const handleRestoreOrder = async (orderId: string) => {
    try {
      const orderRef = doc(db, getCollectionName(), orderId);
      await updateDoc(orderRef, { archived: false, archivedAt: null });
    } catch (e) {
      console.error("Failed to restore in Firestore", e);
    }
  };

  const handleRestoreFromTrashOrder = async (orderId: string) => {
    try {
      const orderRef = doc(db, getCollectionName(), orderId);
      await updateDoc(orderRef, { isDeleted: false, deletedAt: null });
    } catch (e) {
      console.error("Failed to restore from trash", e);
    }
  };

  const handlePermanentDeleteOrder = async (orderId: string) => {
    try {
      await deleteDoc(doc(db, getCollectionName(), orderId));
    } catch (e) {
      console.error("Failed to permanent delete", e);
    }
  };

  const activeOrders = useMemo(() => orders.filter(o => !o.archived && !o.isDeleted), [orders]);
  const archivedOrders = useMemo(() => orders.filter(o => o.archived && !o.isDeleted), [orders]);
  const deletedOrders = useMemo(() => orders.filter(o => o.isDeleted), [orders]);

  const stats = useMemo<DashboardStats>(() => {
    const producedOrders = orders.filter(o =>
      !o.isDeleted &&
      ['embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'].includes(o.status)
    );
    const totalKg = producedOrders.reduce((acc, order) => {
      return acc + order.products.reduce((pAcc, p) => pAcc + calculateWeightInKg(p.weight, p.quantity), 0);
    }, 0);
    const totalUnits = producedOrders.reduce((acc, order) => {
      return acc + order.products.reduce((pAcc, p) => pAcc + p.quantity, 0);
    }, 0);
    const totalClients = new Set(orders.filter(o => !o.isDeleted).map(o => o.clientName)).size;
    return { totalKg, totalUnits, totalClients };
  }, [orders]);

  const syncFromDev = async () => {
    try {
      const { getDocs, collection } = await import('firebase/firestore');
      const devSnapshot = await getDocs(collection(db, 'orders_dev'));
      const devOrders = devSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Order));
      if (devOrders.length === 0) {
        return { success: false, message: 'Nenhum pedido encontrado na coleção de desenvolvimento.' };
      }
      let migratedCount = 0;
      for (const order of devOrders) {
        const sanitizedOrder = sanitizeForFirestore(order);
        await setDoc(doc(db, 'orders', order.id), sanitizedOrder);
        migratedCount++;
      }
      return { success: true, message: `${migratedCount} pedidos migrados com sucesso!` };
    } catch (e) {
      console.error('Erro na migração:', e);
      return { success: false, message: 'Erro ao migrar dados.' };
    }
  };

  return {
    orders,
    archivedOrders,
    deletedOrders,
    allOrders: orders.filter(o => !o.isDeleted),
    activeOrders,
    setOrders,
    handleOrderCreated,
    handleUpdateOrder,
    applyProductionUpdates,
    handleDeleteOrder,
    handleArchiveOrder,
    handleRestoreOrder,
    handleRestoreFromTrashOrder,
    handlePermanentDeleteOrder,
    syncFromDev,
    stats,
    isLoaded,
    collectionName: getCollectionName()
  };
}

import { UserProvider, useUserContext } from '@/components/UserProvider';

export function useUser() {
  return useUserContext();
}

export function useAuthorizedEmails() {
  const [emails, setEmails] = useState<AuthorizedEmail[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const q = query(collection(db, 'authorized_emails'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const loaded = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id
      } as AuthorizedEmail));
      setEmails(loaded);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const addAuthorizedEmail = async (email: string, role: UserRole) => {
    const id = Math.random().toString(36).substr(2, 9);
    await setDoc(doc(db, 'authorized_emails', id), {
      id, email, role, createdAt: new Date().toISOString()
    });
  };

  const removeAuthorizedEmail = async (id: string) => {
    await deleteDoc(doc(db, 'authorized_emails', id));
  };

  const updateAuthorizedRole = async (id: string, role: UserRole) => {
    await updateDoc(doc(db, 'authorized_emails', id), { role });
  };

  const updateAuthorizedPermissions = async (id: string, permissions: Partial<UserPermissions>) => {
    await updateDoc(doc(db, 'authorized_emails', id), { permissions });
  };

  return { emails, loading, addAuthorizedEmail, removeAuthorizedEmail, updateAuthorizedRole, updateAuthorizedPermissions };
}

export function useAnalytics(startDate?: string, endDate?: string) {
  const [analytics, setAnalytics] = useState<AnalyticsStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchAnalytics() {
      if (!startDate || !endDate) return;
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(`/api/analytics?startDate=${startDate}&endDate=${endDate}`);
        const data = await response.json();
        if (data.error) {
          setError(data.error);
        } else {
          setAnalytics(data);
        }
      } catch (err) {
        setError('Failed to fetch analytics');
      } finally {
        setLoading(false);
      }
    }
    fetchAnalytics();
  }, [startDate, endDate]);

  return { analytics, loading, error };
}

export function useLeads(dateRange?: { start: Date; end: Date }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const { userProfile, loading: userLoading, effectiveRole } = useUser();
  const { allOrders } = useOrders();

  useEffect(() => {
    if (userLoading) return;
    if (!userProfile) {
      setTimeout(() => {
        setLeads([]);
        setIsLoaded(true);
      }, 0);
      return;
    }

    const isDev = () => {
      if (typeof window === 'undefined') return false;
      return window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    };

    const collectionName = isDev() ? 'leads_dev' : 'leads';
    
    let q;
    if (effectiveRole === 'gestor_trafego') {
      q = query(collection(db, collectionName), where('origem', '==', 'landing_page'));
    } else {
      q = query(collection(db, collectionName));
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const allLeads = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id
      } as Lead)).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setLeads(allLeads);
      setIsLoaded(true);
    }, (error) => {
      console.error(`[useLeads Error] Collection: ${collectionName}`, error);
      handleFirestoreError(error, OperationType.GET, collectionName);
    });

    return () => unsubscribe();
  }, [userProfile, userLoading, effectiveRole]);

  const getCollectionName = () => {
    if (typeof window === 'undefined') return 'leads';
    const isDev = window.location.hostname.includes('ais-dev') || window.location.hostname.includes('localhost');
    return isDev ? 'leads_dev' : 'leads';
  };

  const handleCreateLead = async (leadData: Partial<Lead>) => {
    const collectionName = getCollectionName();
    try {
      const now = new Date().toISOString();
      const id = Math.random().toString(36).substr(2, 9);
      const newLead = {
        ...leadData,
        id,
        createdAt: now,
        updatedAt: now,
        history: [{ status: leadData.status || '1_mensagem', timestamp: now, note: 'Lead criado' }]
      };
      await setDoc(doc(db, collectionName, id), sanitizeForFirestore(newLead));
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, collectionName);
    }
  };

  const handleUpdateLead = async (leadId: string, updates: Partial<Lead>) => {
    try {
      const leadRef = doc(db, getCollectionName(), leadId);
      const now = new Date().toISOString();
      const currentLead = leads.find(l => l.id === leadId);
      const updatePayload: any = { ...updates, updatedAt: now };

      if (updates.status && currentLead && updates.status !== currentLead.status) {
        const historyItem: LeadHistory = {
          status: updates.status,
          timestamp: now,
          note: `Status alterado de ${currentLead.status.replace(/_/g, ' ')} para ${updates.status.replace(/_/g, ' ')}`
        };
        updatePayload.history = [...(currentLead.history || []), historyItem];
      }

      await updateDoc(leadRef, sanitizeForFirestore(updatePayload));
    } catch (e) {
      console.error("Failed to update lead", e);
    }
  };

  const stats = useMemo<CRMStats>(() => {
    const activeLeads = leads.filter(l => !l.isDeleted);
    const filteredLeads = dateRange
      ? activeLeads.filter(l => {
          const d = new Date(l.createdAt);
          return d >= dateRange.start && d <= dateRange.end;
        })
      : activeLeads;

    const prevLeads = dateRange
      ? leads.filter(l => {
          const d = new Date(l.createdAt);
          const diff = dateRange.end.getTime() - dateRange.start.getTime();
          const prevStart = new Date(dateRange.start.getTime() - diff - 86400000);
          const prevEnd = new Date(dateRange.start.getTime() - 86400000);
          return d >= prevStart && d <= prevEnd;
        })
      : [];

    const filteredOrders = dateRange
      ? allOrders.filter(o => {
          const d = new Date(o.createdAt);
          return d >= dateRange.start && d <= dateRange.end;
        })
      : allOrders;

    const prevOrders = dateRange
      ? allOrders.filter(o => {
          const d = new Date(o.createdAt);
          const diff = dateRange.end.getTime() - dateRange.start.getTime();
          const prevStart = new Date(dateRange.start.getTime() - diff - 86400000);
          const prevEnd = new Date(dateRange.start.getTime() - 86400000);
          return d >= prevStart && d <= prevEnd;
        })
      : [];

    const leadsByStatus: Record<string, number> = {};
    const leadsByOrigin: Record<string, number> = {};
    
    filteredLeads.forEach(lead => {
      leadsByStatus[lead.status] = (leadsByStatus[lead.status] || 0) + 1;
      leadsByOrigin[lead.origem] = (leadsByOrigin[lead.origem] || 0) + 1;
    });

    const totalLeads = filteredLeads.length;
    const closedWon = leadsByStatus['fez_pedido'] || 0;
    const conversionRate = totalLeads > 0 ? (closedWon / totalLeads) * 100 : 0;
    const totalSalesValue = filteredOrders.reduce((acc, o) => acc + (o.invoiceValue || 0), 0);
    const prevSalesValue = prevOrders.reduce((acc, o) => acc + (o.invoiceValue || 0), 0);
    const totalOrdersCount = filteredOrders.length;
    const prevOrdersCount = prevOrders.length;
    const formSubmissions = filteredLeads.filter(l => l.origem === 'landing_page').length;

    const comparison = dateRange ? {
      leadsChange: prevLeads.length > 0 ? ((totalLeads - prevLeads.length) / prevLeads.length) * 100 : 0,
      salesValueChange: prevSalesValue > 0 ? ((totalSalesValue - prevSalesValue) / prevSalesValue) * 100 : 0,
      ordersCountChange: prevOrdersCount > 0 ? ((totalOrdersCount - prevOrdersCount) / prevOrdersCount) * 100 : 0,
    } : undefined;

    return { totalLeads, leadsByStatus, leadsByOrigin, conversionRate, totalSalesValue, totalOrdersCount, formSubmissions, comparison };
  }, [leads, allOrders, dateRange]);

  const handleDeleteLead = async (leadId: string) => {
    try {
      const leadRef = doc(db, getCollectionName(), leadId);
      await updateDoc(leadRef, { isDeleted: true, deletedAt: new Date().toISOString() });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, getCollectionName());
    }
  };

  const handleRestoreFromTrashLead = async (leadId: string) => {
    try {
      const leadRef = doc(db, getCollectionName(), leadId);
      await updateDoc(leadRef, { isDeleted: false, deletedAt: null });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, getCollectionName());
    }
  };

  const handlePermanentDeleteLead = async (leadId: string) => {
    try {
      await deleteDoc(doc(db, getCollectionName(), leadId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, getCollectionName());
    }
  };

  const activeLeads = leads.filter(l => !l.isDeleted);
  const deletedLeads = leads.filter(l => l.isDeleted);

  return {
    leads: activeLeads,
    deletedLeads,
    stats,
    isLoaded,
    handleCreateLead,
    handleUpdateLead,
    handleDeleteLead,
    handleRestoreFromTrashLead,
    handlePermanentDeleteLead
  };
}
// ── Hook: dados do cliente em tempo real ─────────────────────────────────────
export function useClientData(order: { clientId?: string; cnpj?: string; cpf?: string; clientName?: string }) {
  const [clientData, setClientData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const docId = (order as any).clientId;
    const docClean = (order.cnpj || order.cpf || '').replace(/\D/g, '');
    const nome = order.clientName || '';

    if (!docId && !docClean && !nome) return;

    setIsLoading(true);
    let unsubscribe: (() => void) | null = null;

    const setupListener = async () => {
      try {
        const { collection, query, where, onSnapshot, doc, limit } = await import('firebase/firestore');

        if (docId) {
          // Listener direto pelo clientId
          const ref = doc(db, 'bling_customers', docId);
          unsubscribe = onSnapshot(ref, (snap) => {
            if (snap.exists()) setClientData(snap.data());
            setIsLoading(false);
          });
        } else if (docClean) {
          // Listener por CNPJ/CPF
          const q = query(collection(db, 'bling_customers'), where('numeroDocumento', '==', docClean), limit(1));
          unsubscribe = onSnapshot(q, (snap) => {
            if (!snap.empty) setClientData(snap.docs[0].data());
            setIsLoading(false);
          });
        } else if (nome) {
          // Listener por nome exato
          const q = query(collection(db, 'bling_customers'), where('nome', '==', nome), limit(1));
          unsubscribe = onSnapshot(q, (snap) => {
            if (!snap.empty) setClientData(snap.docs[0].data());
            setIsLoading(false);
          });
        }
      } catch (e) {
        console.warn('[useClientData] Erro ao configurar listener:', e);
        setIsLoading(false);
      }
    };

    setupListener();
    return () => { if (unsubscribe) unsubscribe(); };
  }, [(order as any).clientId, order.cnpj, order.cpf, order.clientName]);

  return { clientData, isLoading };
}
