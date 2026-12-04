'use client';

import React, { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import type { ProductMapping } from '@/lib/product-matching';
import { X, MessageSquare, Loader2, CheckCircle2, AlertCircle, Database, PenLine, RotateCcw, Plus, Trash2, FlaskConical, UserPlus } from 'lucide-react';
import { motion } from 'motion/react';
import { parseOrderWithGemini } from '@/lib/gemini';
import { Order, OrderStatus } from '@/lib/types';
import { getValidBlingToken, createBlingCustomer } from '@/lib/bling-client';
import { missingFiscalFields } from '@/lib/cnpj';
import { toast } from 'react-hot-toast';
import CustomerSearchForm from './CustomerSearchForm';
import QuickProductPicker, { buildSampleKit, type DraftProduct } from './QuickProductPicker';
import { ShipPrioritySelector } from './ShipPriority';
import { shipByForChoice } from '@/lib/production';

// Garante que grindType sempre use a forma canônica, independente do que a IA retornar
function normalizeGrindType(raw: string | undefined): 'moído' | 'grãos' | 'N/A' {
  const g = (raw || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  if (g.includes('moido') || g.includes('moida') || g.includes('moldo')) return 'moído';
  if (g.includes('grao') || g.includes('graos')) return 'grãos';
  if (g === 'n/a' || g === '') return 'N/A';
  return 'N/A';
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDateISO = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function getSafeDate(dateString: string | undefined | null): string {
  if (!dateString) return new Date().toISOString();
  // Data do seletor (AAAA-MM-DD): hoje = agora; outro dia = meio-dia no horário local
  // (antes virava meia-noite UTC, que no Brasil cai na noite do dia anterior)
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    if (dateString === localDateISO()) return new Date().toISOString();
    const local = new Date(`${dateString}T12:00:00`);
    if (!isNaN(local.getTime())) return local.toISOString();
  }
  const d = new Date(dateString);
  if (isNaN(d.getTime())) {
    // If invalid, try to parse DD/MM/YYYY or just return today
    const parts = dateString.split('/');
    if (parts.length === 3) {
      const parsed = new Date(`${parts[2]}-${parts[1]}-${parts[0]}T12:00:00Z`);
      if (!isNaN(parsed.getTime())) return parsed.toISOString();
    }
    return new Date().toISOString();
  }
  return d.toISOString();
}

const PAYMENT_CONDITIONS = ['A vista', '15 dias', '21 dias', '30 dias', '2x'] as const;
type PaymentCondition = typeof PAYMENT_CONDITIONS[number];
function normalizePayment(raw: any): PaymentCondition {
  return (PAYMENT_CONDITIONS as readonly string[]).includes(raw) ? raw : 'A vista';
}

const onlyDigits = (s: any) => String(s || '').replace(/\D/g, '');
const normName = (s: any) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// Cliente escolhido no formulário ainda não existe na base (vai ser criado)
const isNewCustomer = (cd: any) => !!cd && (!cd.id || cd.id === 'new' || (typeof cd.id === 'string' && cd.id.startsWith('local_')));

// Último pedido (que não seja amostra) do cliente escolhido: por documento, ID do cadastro ou nome/fantasia idêntico
function findLastOrder(cd: any, orders: Order[]): Order | null {
  if (!cd) return null;
  const docNum = onlyDigits(cd.numeroDocumento);
  const names = [normName(cd.nome), normName(cd.fantasia)].filter(n => n.length >= 4);
  if (!docNum && names.length === 0) return null;
  const matches = orders.filter(o => {
    if (o.isSample || !o.products?.length) return false;
    if (docNum && (onlyDigits(o.cnpj) === docNum || onlyDigits(o.cpf) === docNum)) return true;
    if (cd.id && !isNewCustomer(cd) && (o as any).clientId === cd.id) return true;
    return names.some(n => n === normName(o.clientName) || n === normName(o.tradeName));
  });
  if (matches.length === 0) return null;
  return matches.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
}

const formatShortDate = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
};

function emptyManualOrder() {
  return {
    clientName: '',
    products: [] as DraftProduct[],
    isSample: false,
    origin: 'whatsapp',
    paymentCondition: 'A vista',
    observations: '',
    orderDate: '',
    customerData: null,
    manual: true,
  };
}

interface WhatsAppImportModalProps {
  onOrdersImported: (orders: Order[]) => void;
  onClose: () => void;
  existingOrders?: Order[];
  /** Todos os pedidos (inclusive arquivados) — usado no "Repetir último pedido" */
  allOrders?: Order[];
  /** Abre direto no preenchimento manual, sem IA */
  startManual?: boolean;
}

export default function WhatsAppImportModal({ onOrdersImported, onClose, existingOrders = [], allOrders, startManual = false }: WhatsAppImportModalProps) {
  const [text, setText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [parsedOrders, setParsedOrders] = useState<any[] | null>(startManual ? [emptyManualOrder()] : null);
  const [error, setError] = useState<string | null>(null);
  const [isSavingCustomers, setIsSavingCustomers] = useState(false);
  const [showText, setShowText] = useState(true);
  // Mapeamentos Fluxia→Bling, para o seletor avisar item sem produto no Bling
  const [productMappings, setProductMappings] = useState<ProductMapping[]>([]);
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'product_mapping'),
      snap => setProductMappings(snap.docs.map(d => d.data() as ProductMapping)),
      err => console.warn('[product_mapping] sem acesso:', err.message));
    return () => unsub();
  }, []);

  const ordersForHistory = allOrders || existingOrders;
  const isManual = !!parsedOrders?.length && parsedOrders.every(o => o.manual);

  const updateOrder = (idx: number, patch: any) => {
    setParsedOrders(prev => {
      if (!prev) return prev;
      const updated = [...prev];
      updated[idx] = { ...updated[idx], ...patch };
      return updated;
    });
  };

  const handleParse = async () => {
    if (!text.trim()) return;

    setIsParsing(true);
    setError(null);

    try {
      const result = await parseOrderWithGemini(text);
      if (result && result.orders && result.orders.length > 0) {
        const ordersWithDbState = result.orders.map((order: any) => ({
          ...order,
          paymentCondition: normalizePayment(order.paymentCondition),
          products: (order.products || []).map((p: any) => ({
            quantity: Number(p.quantity) || 1,
            name: p.name || '',
            weight: p.weight || '',
            grindType: normalizeGrindType(p.grindType),
            productionNotes: p.productionNotes || '',
          })),
          customerData: null // Will be filled by CustomerSearchForm
        }));
        setParsedOrders(ordersWithDbState);
      } else {
        setError('Não foi possível identificar pedidos no texto fornecido.');
      }
    } catch (e: any) {
      console.error(e);
      setError(e.message || 'Ocorreu um erro ao processar o texto. Tente novamente.');
    } finally {
      setIsParsing(false);
    }
  };

  const startManualEntry = () => {
    setError(null);
    setShowText(true);
    setParsedOrders([emptyManualOrder()]);
  };

  const handleConfirm = async () => {
    if (!parsedOrders) return;

    // Validação antes de criar qualquer coisa
    for (let i = 0; i < parsedOrders.length; i++) {
      const po = parsedOrders[i];
      const label = parsedOrders.length > 1 ? ` (pedido ${i + 1})` : '';
      if (!(po.customerData?.nome || po.clientName || '').trim()) {
        toast.error(`Escolha ou preencha o cliente${label}.`);
        return;
      }
      if (!po.products?.length) {
        toast.error(`Adicione pelo menos um produto${label}.`);
        return;
      }
      // Cadastro novo no Bling só completo (dados da NF) — senão vira retrabalho depois
      if (isNewCustomer(po.customerData) && po.saveToDb === true) {
        const missing = missingFiscalFields(po.customerData);
        if (missing.length > 0) {
          toast.error(`Cadastro do cliente incompleto${label}: falta ${missing.join(', ')}. Complete ou desmarque "Cadastrar no Bling".`, { duration: 7000 });
          return;
        }
      }
    }

    setIsSavingCustomers(true);
    try {
      // Só cadastra no Bling se o usuário marcar a caixa (cadastro incompleto gera retrabalho na NF)
      const shouldSave = (po: any) => isNewCustomer(po.customerData) && po.saveToDb === true;
      const token = parsedOrders.some(shouldSave) ? await getValidBlingToken() : null;

      // Save new customers to DB if requested
      const updatedParsedOrders = [...parsedOrders];

      for (let i = 0; i < updatedParsedOrders.length; i++) {
        const po = updatedParsedOrders[i];
        const cd = po.customerData;

        if (cd && shouldSave(po)) {
          try {
            if (!token) {
              toast.error(`Bling não conectado — ${cd.nome} não foi cadastrado no Bling (o pedido será criado mesmo assim).`, { duration: 7000 });
              continue;
            }

            // Mesma rotina do "Salvar" da página Clientes (IE conforme contribuinte + cadastro completo do Bling)
            const newId = await createBlingCustomer(cd, token);
            updatedParsedOrders[i] = { ...po, customerData: { ...cd, id: newId } };
            toast.success(
              cd.regimeReceita
                ? `${cd.nome} cadastrado no Bling. Marque o regime (${cd.regimeReceita}) na tela do Bling.`
                : `${cd.nome} cadastrado no Bling.`,
              { duration: 6000 }
            );
          } catch (err: any) {
            console.error(`Erro ao salvar cliente ${cd.nome}:`, err);
            toast.error(`Não foi possível cadastrar ${cd.nome} no Bling (${err?.message || 'erro'}) — o pedido será criado mesmo assim.`, { duration: 7000 });
          }
        }
      }

      const newOrders: Order[] = updatedParsedOrders.map(po => {
        const cd = po.customerData;
        return {
          id: Math.random().toString(36).substr(2, 9),
          clientName: cd?.nome || po.clientName,
          tradeName: cd?.fantasia || '',
          cnpj: cd?.tipo === 'J' ? cd.numeroDocumento : '',
          cpf: cd?.tipo === 'F' ? cd.numeroDocumento : '',
          phone: cd?.celular || po.phone || '',
          email: cd?.email || po.email || '',
          address: cd?.endereco?.geral?.endereco || po.address || '',
          number: cd?.endereco?.geral?.numero || po.number || '',
          complement: cd?.endereco?.geral?.complemento || po.complement || '',
          addressDetails: {
            street: cd?.endereco?.geral?.endereco || po.addressDetails?.street || po.address || '',
            number: cd?.endereco?.geral?.numero || po.number || po.addressDetails?.number || '',
            complement: cd?.endereco?.geral?.complemento || po.complement || po.addressDetails?.complement || '',
            district: cd?.endereco?.geral?.bairro || po.addressDetails?.district || '',
            city: cd?.endereco?.geral?.municipio || po.addressDetails?.city || '',
            state: cd?.endereco?.geral?.uf || po.addressDetails?.state || '',
            zip: cd?.endereco?.geral?.cep || po.cep || po.addressDetails?.zip || '',
            warning: po.addressDetails?.warning || null
          },
          isSample: po.isSample || false,
          origin: po.origin || 'whatsapp',
          paymentCondition: normalizePayment(po.paymentCondition),
          observations: po.observations || '',
          status: 'pedidos' as OrderStatus,
          hasInvoice: false,
          hasBoleto: false,
          hasOrderDocument: false,
          createdAt: getSafeDate(po.orderDate),
          ...(po.shipChoice ? shipByForChoice(po.shipChoice, getSafeDate(po.orderDate)) : {}),
          statusHistory: [{
            status: 'pedidos' as OrderStatus,
            timestamp: getSafeDate(po.orderDate)
          }],
          whatsappText: text,
          products: po.products.map((p: DraftProduct) => ({
            id: Math.random().toString(36).substr(2, 9),
            quantity: Number(p.quantity) || 1,
            name: p.name,
            weight: p.weight,
            grindType: normalizeGrindType(p.grindType),
            productionNotes: p.productionNotes || '',
            checked: false
          }))
        };
      });

      onOrdersImported(newOrders);
      onClose();
    } catch (err) {
      console.error("Erro ao confirmar pedidos:", err);
      toast.error("Erro ao processar pedidos. Verifique o console.");
    } finally {
      setIsSavingCustomers(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-white dark:bg-slate-900 w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className={`size-10 rounded-2xl flex items-center justify-center ${isManual ? 'bg-primary/10' : 'bg-emerald-100 dark:bg-emerald-900/30'}`}>
              {isManual ? <PenLine className="size-5 text-primary" /> : <MessageSquare className="size-5 text-emerald-600" />}
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">{isManual ? 'Pedido Manual' : 'Importar do WhatsApp'}</h2>
              <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">
                {isManual ? 'Sem IA — escolha o cliente e os produtos' : 'Cole as mensagens do grupo abaixo'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors">
            <X className="size-5 text-slate-400" />
          </button>
        </div>

        {existingOrders.length > 0 && (
          <div className="px-6 py-3 bg-primary/5 border-b border-primary/10 flex items-center gap-3">
            <div className="size-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
              <CheckCircle2 className="size-4 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-black text-primary uppercase tracking-widest leading-none mb-1">Último Pedido Importado</p>
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300 truncate">
                {(() => {
                  const lastOrder = [...existingOrders].sort((a, b) =>
                    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
                  )[0];
                  return `${lastOrder.tradeName || lastOrder.clientName} • ${new Date(lastOrder.createdAt).toLocaleString('pt-BR')}`;
                })()}
              </p>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
          {!parsedOrders ? (
            <div className="space-y-4">
              <div className="bg-emerald-50 dark:bg-emerald-900/10 p-4 rounded-2xl border border-emerald-100 dark:border-emerald-900/30">
                <p className="text-sm text-emerald-700 dark:text-emerald-400 font-medium">
                  Copie as mensagens de pedidos do seu WhatsApp e cole no campo abaixo. A IA irá identificar automaticamente os clientes, produtos e quantidades.
                </p>
              </div>

              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ex:
João Silva: 10 pacotes Bourbon moído
Maria Oliveira: 5 pacotes Catuaí em grãos 500g"
                className="w-full h-64 p-4 bg-slate-50 dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-700 rounded-2xl text-sm focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all resize-none"
              />

              {error && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-red-500 bg-red-50 dark:bg-red-900/20 p-3 rounded-xl border border-red-100 dark:border-red-900/30">
                  <div className="flex items-center gap-2 flex-1">
                    <AlertCircle className="size-4 shrink-0" />
                    <p className="text-xs font-bold">{error}</p>
                  </div>
                  <button
                    onClick={startManualEntry}
                    className="shrink-0 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-slate-700 dark:text-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 hover:border-primary hover:text-primary transition-all"
                  >
                    <PenLine className="size-3.5" /> Preencher manualmente
                  </button>
                </div>
              )}

              {!error && (
                <button
                  onClick={startManualEntry}
                  className="text-xs font-bold text-slate-500 hover:text-primary flex items-center gap-1.5 transition-colors"
                >
                  <PenLine className="size-3.5" /> Ou preencher manualmente, sem IA
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-widest">
                  {isManual ? `Pedidos (${parsedOrders.length})` : `Pedidos Identificados (${parsedOrders.length})`}
                </h3>
                <button
                  onClick={() => setParsedOrders(null)}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  {isManual ? 'Voltar para colar texto' : 'Limpar e colar novamente'}
                </button>
              </div>

              {/* Texto colado, para consultar enquanto preenche à mão */}
              {isManual && text.trim() && (
                <div className="bg-emerald-50/60 dark:bg-emerald-900/10 border border-emerald-100 dark:border-emerald-900/30 rounded-2xl">
                  <button
                    onClick={() => setShowText(v => !v)}
                    className="w-full px-4 py-2 flex items-center justify-between text-[10px] font-black text-emerald-700 dark:text-emerald-400 uppercase tracking-widest"
                  >
                    <span className="flex items-center gap-1.5"><MessageSquare className="size-3.5" /> Mensagem colada</span>
                    <span>{showText ? 'ocultar' : 'mostrar'}</span>
                  </button>
                  {showText && (
                    <pre className="px-4 pb-3 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans max-h-40 overflow-y-auto custom-scrollbar">{text}</pre>
                  )}
                </div>
              )}

              <div className="space-y-3">
                {parsedOrders.map((order, idx) => {
                  const cd = order.customerData;
                  const lastOrder = findLastOrder(cd, ordersForHistory);
                  const newCustomer = isNewCustomer(cd) && !!(cd?.nome || '').trim();
                  const saveChecked = order.saveToDb === true;
                  return (
                  <div key={idx} className="bg-slate-50 dark:bg-slate-800 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {cd?.fantasia || cd?.nome || order.clientName || `Pedido ${idx + 1}`}
                        </span>
                        {order.manual ? (
                          <span className="px-2 py-0.5 bg-primary/10 text-primary text-[10px] font-bold rounded-full flex items-center gap-1 shrink-0">
                            <PenLine className="size-3" /> Manual
                          </span>
                        ) : order.foundInDb ? (
                          <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold rounded-full flex items-center gap-1 shrink-0">
                            <Database className="size-3" />
                            Na Base
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 text-[10px] font-bold rounded-full shrink-0">
                            Não Cadastrado
                          </span>
                        )}
                        {order.isSample && (
                          <span className="px-2 py-0.5 bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400 text-[10px] font-bold rounded-full shrink-0">
                            Amostra
                          </span>
                        )}
                      </div>
                      {parsedOrders.length > 1 && (
                        <button
                          onClick={() => setParsedOrders(prev => prev ? prev.filter((_, i) => i !== idx) : prev)}
                          className="p-1.5 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0"
                          title="Descartar este pedido"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>

                    {/* 1. Cliente */}
                    <div className="space-y-2">
                      <CustomerSearchForm
                        initialData={order}
                        autoFocus={!!order.manual && idx === parsedOrders.length - 1}
                        autoLookupCnpj={newCustomer && saveChecked}
                        onConfirm={(customerData) => updateOrder(idx, { customerData })}
                      />
                      {newCustomer && (
                        <div className="space-y-1.5 px-1">
                          <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={saveChecked}
                              onChange={(e) => updateOrder(idx, { saveToDb: e.target.checked })}
                              className="rounded text-primary focus:ring-primary size-3.5"
                            />
                            <UserPlus className="size-3.5 text-blue-500" />
                            Cadastrar este cliente novo no Bling ao criar o pedido
                          </label>
                          {saveChecked && (() => {
                            const missing = missingFiscalFields(cd);
                            return missing.length > 0 ? (
                              <p className="flex items-start gap-1.5 text-[11px] font-bold text-red-500">
                                <AlertCircle className="size-3.5 shrink-0 mt-px" />
                                Falta para a nota fiscal: {missing.join(', ')}.
                                {cd?.tipo === 'J' ? ' Com o CNPJ preenchido, a consulta à Receita completa o cadastro.' : ' CPF não tem consulta pública — preencha à mão.'}
                              </p>
                            ) : (
                              <p className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="size-3.5" /> Cadastro completo para a nota fiscal.
                              </p>
                            );
                          })()}
                        </div>
                      )}
                    </div>

                    {/* 2. Produtos */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Produtos</h4>
                        {lastOrder && (
                          <button
                            onClick={() => updateOrder(idx, {
                              products: lastOrder.products.map(p => {
                                // Pedidos antigos tinham "personalizado" na observação: passa para o nome (produto próprio)
                                const notes = p.productionNotes || '';
                                const persInNotes = /personaliz/i.test(notes) && !/personaliz/i.test(p.name || '');
                                return {
                                  quantity: Number(p.quantity) || 1,
                                  name: persInNotes ? `${(p.name || '').trim()} personalizado` : p.name,
                                  weight: p.weight,
                                  grindType: normalizeGrindType(p.grindType),
                                  productionNotes: persInNotes
                                    ? notes.replace(/\s*personalizad[oa]s?\s*/gi, ' ').replace(/^[\s,;.-]+|[\s,;.-]+$/g, '').trim()
                                    : notes,
                                };
                              }),
                              isSample: false,
                            })}
                            className="flex items-center gap-1.5 text-[11px] font-bold text-primary bg-primary/10 hover:bg-primary/20 px-2.5 py-1 rounded-lg transition-all"
                            title={lastOrder.products.map(p => `${p.quantity}x ${p.name} ${p.weight} ${p.grindType || ''}`).join('\n')}
                          >
                            <RotateCcw className="size-3" />
                            Repetir último pedido ({formatShortDate(lastOrder.createdAt)} · {lastOrder.products.length} {lastOrder.products.length === 1 ? 'item' : 'itens'})
                          </button>
                        )}
                      </div>
                      <QuickProductPicker
                        mappings={productMappings}
                        products={order.products || []}
                        onChange={(products) => updateOrder(idx, { products })}
                        onSampleKit={(grind) => updateOrder(idx, { products: buildSampleKit(grind), isSample: true })}
                      />
                    </div>

                    {/* 3. Detalhes */}
                    <div className="space-y-3 pt-3 border-t border-slate-200/70 dark:border-slate-700">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-500 w-20">Pagamento:</span>
                        {PAYMENT_CONDITIONS.map(c => (
                          <button
                            key={c}
                            onClick={() => updateOrder(idx, { paymentCondition: c })}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                              normalizePayment(order.paymentCondition) === c
                                ? 'bg-primary border-primary text-white'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-500 hover:border-primary/50'
                            }`}
                          >
                            {c === 'A vista' ? 'À vista' : c}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-500 w-20">Envio:</span>
                        <ShipPrioritySelector
                          value={order.shipChoice || null}
                          onChange={(choice) => updateOrder(idx, { shipChoice: choice })}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-500 w-20">Data:</span>
                          <input
                            type="date"
                            value={/^\d{4}-\d{2}-\d{2}$/.test(order.orderDate || '') ? order.orderDate : localDateISO()}
                            onChange={(e) => updateOrder(idx, { orderDate: e.target.value })}
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-primary"
                          />
                        </div>
                        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!order.isSample}
                            onChange={(e) => updateOrder(idx, { isSample: e.target.checked })}
                            className="rounded text-purple-600 focus:ring-purple-500 size-3.5"
                          />
                          <FlaskConical className="size-3.5 text-purple-500" /> É amostra
                        </label>
                      </div>
                      <textarea
                        value={order.observations || ''}
                        onChange={(e) => updateOrder(idx, { observations: e.target.value })}
                        placeholder="Observações do pedido (opcional)"
                        rows={2}
                        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-primary resize-none"
                      />
                    </div>

                    {order.addressDetails?.warning && (
                      <div className="p-2 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded text-[10px] text-yellow-800 dark:text-yellow-300 flex items-start gap-1">
                        <AlertCircle className="size-3 shrink-0 mt-0.5" />
                        <span>{order.addressDetails.warning}</span>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>

              <button
                onClick={() => setParsedOrders(prev => [...(prev || []), emptyManualOrder()])}
                className="w-full border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl py-3 text-xs font-bold text-slate-500 hover:text-primary hover:border-primary/50 flex items-center justify-center gap-1.5 transition-all"
              >
                <Plus className="size-4" /> Adicionar outro pedido manual
              </button>
            </div>
          )}
        </div>

        <div className="p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 px-6 py-3 rounded-2xl text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all"
          >
            Cancelar
          </button>
          {!parsedOrders ? (
            <button
              onClick={handleParse}
              disabled={isParsing || !text.trim()}
              className="flex-[2] bg-primary hover:bg-primary/90 disabled:bg-slate-300 text-white px-6 py-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-all shadow-lg shadow-primary/20"
            >
              {isParsing ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Analisando...
                </>
              ) : (
                <>
                  Analisar Texto
                </>
              )}
            </button>
          ) : (
            <button
              onClick={handleConfirm}
              disabled={isSavingCustomers}
              className="flex-[2] bg-emerald-500 hover:bg-emerald-600 text-white px-6 py-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50"
            >
              {isSavingCustomers ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                <>
                  {parsedOrders.length > 1 ? `Confirmar e Criar ${parsedOrders.length} Pedidos` : 'Confirmar e Criar Pedido'}
                </>
              )}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
