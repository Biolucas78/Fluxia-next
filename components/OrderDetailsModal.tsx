'use client';

import React, { useState, useMemo } from 'react';
import { productLineParts } from '@/lib/product-display';
import Image from 'next/image';
import { toast } from 'react-hot-toast';
import { Order, OrderStatus } from '@/lib/types';
import { useClientData, useUser } from '@/lib/hooks';
import { ShipPriorityToggle } from './ShipPriority';
import ItemProgress from './ItemProgress';
import DraftInput from './DraftInput';
import { lineShort } from '@/lib/production';
import { 
  X, 
  MapPin,
  MessageSquare,
  Hash, 
  CheckCircle2, 
  Truck, 
  Package, 
  FileText, 
  Receipt,
  History,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Calendar,
  User,
  Building2,
  Box,
  MoreVertical,
  Trash2,
  Edit2,
  Check,
  RotateCcw,
  Plus,
  Calculator,
  Loader2,
  Printer,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  AlertCircle,
  FastForward,
  MessageCircle,
  Landmark
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ProductItem, ShippingOption } from '@/lib/types';
import { getValidBlingToken } from '@/lib/bling-client';
import ShippingQuoteModal from './ShippingQuoteModal';
import LabelGenerationModal from './LabelGenerationModal';
import ShippingDataReviewModal from './ShippingDataReviewModal';

interface OrderDetailsModalProps {
  order: Order;
  onClose: () => void;
  onUpdateOrder: (order: Order) => void;
  onArchiveOrder: (orderId: string) => void;
  hasNextOrder?: boolean;
  onAdvanceAndNext?: (order: Order) => void;
  onNextOrder?: () => void;
}

const COLUMNS: { id: OrderStatus; title: string; color: string; textColor: string }[] = [
  { id: 'pedidos', title: 'Pedidos', color: 'bg-rose-500', textColor: 'text-white' },
  { id: 'embalagens_separadas', title: 'Emb. Separadas', color: 'bg-slate-500', textColor: 'text-white' },
  { id: 'embalagens_prontas', title: 'Emb. Prontas', color: 'bg-blue-500', textColor: 'text-white' },
  { id: 'caixa_montada', title: 'Caixa Montada', color: 'bg-indigo-500', textColor: 'text-white' },
  { id: 'enviado', title: 'Enviado', color: 'bg-violet-500', textColor: 'text-white' },
  { id: 'entregue', title: 'Entregue', color: 'bg-emerald-500', textColor: 'text-white' },
];

const CARRIERS = ['Correio', 'Braspress', 'MelhorEnvio', 'Lalamove', 'Total Express'];

const STATUS_INSTRUCTIONS: Record<OrderStatus, string> = {
  pedidos: 'Separar as embalagens para produção',
  embalagens_separadas: 'Produzir as embalagens separadas',
  embalagens_prontas: 'Montar as caixas com produtos, nota fiscal, boleto e etiqueta de envio',
  caixa_montada: 'Enviar ou entregar ao cliente',
  enviado: 'Monitorar a entrega',
  entregue: 'Fluxo finalizado',
};

export default function OrderDetailsModal({ order, onClose, onUpdateOrder, onArchiveOrder, hasNextOrder, onAdvanceAndNext, onNextOrder }: OrderDetailsModalProps) {
  const { userProfile } = useUser();
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<ProductItem>>({});
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [editedAddress, setEditedAddress] = useState(order.address || '');
  const [editedAddressDetails, setEditedAddressDetails] = useState(order.addressDetails || {
    street: '',
    number: '',
    complement: '',
    district: '',
    city: '',
    state: '',
    zip: ''
  });
  const [isEditingCustomer, setIsEditingCustomer] = useState(false);
  const [editedCustomer, setEditedCustomer] = useState({
    clientName: order.clientName,
    tradeName: order.tradeName || '',
    cnpj: order.cnpj || '',
    cpf: order.cpf || '',
    phone: order.phone || ''
  });
  const [editedObservations, setEditedObservations] = useState(order.observations || '');

  // Listener em tempo real do cliente no banco
  const { clientData: liveClientData } = useClientData({
    clientId: (order as any).clientId,
    cnpj: order.cnpj,
    cpf: order.cpf,
    clientName: order.clientName,
  });

  // Atualizar campos do cliente quando banco for atualizado
  React.useEffect(() => {
    if (!liveClientData || isEditingCustomer) return;
    const phone = liveClientData.celular || liveClientData.telefone || '';
    const tradeName = liveClientData.fantasia || '';
    // Atualizar editedCustomer com dados mais recentes do banco
    setEditedCustomer(prev => ({
      ...prev,
      phone: phone || prev.phone,
      tradeName: tradeName || prev.tradeName,
      cnpj: liveClientData.tipo === 'J' ? (liveClientData.numeroDocumento || prev.cnpj) : prev.cnpj,
      cpf: liveClientData.tipo === 'F' ? (liveClientData.numeroDocumento || prev.cpf) : prev.cpf,
    }));
    // Atualizar endereco se disponivel
    if (liveClientData.endereco?.geral && !isEditingCustomer) {
      const g = liveClientData.endereco.geral;
      setEditedAddressDetails(prev => ({
        street: g.endereco || prev.street,
        number: g.numero || prev.number,
        complement: g.complemento || prev.complement,
        district: g.bairro || prev.district,
        city: g.municipio || prev.city,
        state: g.uf || prev.state,
        zip: g.cep || prev.zip,
      }));
    }
  }, [liveClientData, isEditingCustomer]);
  const [paymentCondition, setPaymentCondition] = useState(order.paymentCondition || 'A vista');
  const [originType, setOriginType] = useState(order.originType || 'CRV');
  const [isSyncingTracking, setIsSyncingTracking] = useState(false);
  const [showWhatsAppMenu, setShowWhatsAppMenu] = useState(false);
  const [withInsurance, setWithInsurance] = useState(true);
  const [isQuoting, setIsQuoting] = useState(false);
  const [isGeneratingLabel, setIsGeneratingLabel] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [isLabelModalOpen, setIsLabelModalOpen] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState<ShippingOption | null>(order.selectedShippingOption || null);
  const [isSearchingBling, setIsSearchingBling] = useState(false);
  const [isCreatingBlingOrder, setIsCreatingBlingOrder] = useState(false);
  const [isCheckingInvoice, setIsCheckingInvoice] = useState(false);
  const [pendingInvoice, setPendingInvoice] = useState<{invoiceId?: string; invoiceKey?: string; invoiceNumber?: string; invoiceValue?: number; clientNameMatch?: string; pedidoVendaNumero?: number | null} | null>(null);
  const [nfList, setNfList] = useState<any[]>([]);
  const [isEditingInvoiceManually, setIsEditingInvoiceManually] = useState(false);
  const [manualInvoiceKey, setManualInvoiceKey] = useState(order.invoiceKey || '');
  const [manualInvoiceNumber, setManualInvoiceNumber] = useState(order.invoiceNumber || '');
  const [manualInvoiceValue, setManualInvoiceValue] = useState<number | ''>(order.invoiceValue || '');
  const [isFetchingBoleto, setIsFetchingBoleto] = useState(false);
  const [pendingBoleto, setPendingBoleto] = useState<any>(null);
  const [boletosList, setBoletosList] = useState<any[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<string>(order.paymentMethod || '');
  const [paymentConfirmDate, setPaymentConfirmDate] = useState<string>(order.paymentDate || new Date().toISOString().split('T')[0]);
  const [noInvoiceValue, setNoInvoiceValue] = useState<string>(order.noInvoiceValue ? String(order.noInvoiceValue) : '');
  const [noInvoiceDueDate, setNoInvoiceDueDate] = useState<string>(order.noInvoiceDueDate || '');
  const [invoicePaymentDueDate, setInvoicePaymentDueDate] = useState<string>(order.paymentDueDate || '');
  const [isFetchingBlingOrder, setIsFetchingBlingOrder] = useState(false);
  const [pendingBlingOrder, setPendingBlingOrder] = useState<any>(null);
  const [blingOrdersList, setBlingOrdersList] = useState<any[]>([]);
  const [boletoData, setBoletoData] = useState<{nossoNumero: string; seuNumero: string; valor: number; dataEmissao: string; dataVencimento: string; situacao: string} | null>(null);
  const [blingSearchResults, setBlingSearchResults] = useState<any[]>([]);
  const [showBoletoModal, setShowBoletoModal] = useState(false);
  const [isEmittingBoleto, setIsEmittingBoleto] = useState(false);
  const [isLoadingDanfe, setIsLoadingDanfe] = useState(false);
  const [printingBoletoNossoNumero, setPrintingBoletoNossoNumero] = useState<string | null>(null);
  const [boletoForm, setBoletoForm] = useState<{
    valor: string;
    dataVencimento: string;
    parcelas: { valor: string; dataVencimento: string }[];
    isParceled: boolean;
    dataEmissao: string;
  }>({
    valor: '',
    dataVencimento: '',
    parcelas: [],
    isParceled: false,
    dataEmissao: new Date().toISOString().split('T')[0],
  });
  const [showBlingResults, setShowBlingResults] = useState(false);
  const [isEditingDate, setIsEditingDate] = useState(false);
  const [editedDate, setEditedDate] = useState(order.createdAt ? new Date(order.createdAt).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);

  const handleSaveDate = () => {
    if (!editedDate) return;
    
    // Create a new date string based on the selected date (YYYY-MM-DD)
    // We'll preserve the current time if possible, or just set it to noon to avoid timezone issues
    const newDate = new Date(`${editedDate}T12:00:00Z`).toISOString();
    
    // Format the old date for the history log
    const oldDateStr = new Date(order.createdAt).toLocaleDateString('pt-BR');
    const newDateStr = new Date(newDate).toLocaleDateString('pt-BR');
    
    const historyEntry = `Data do pedido alterada de ${oldDateStr} para ${newDateStr}`;
    
    onUpdateOrder({
      ...order,
      createdAt: newDate,
      observations: order.observations ? `${order.observations}\n[Histórico] ${historyEntry}` : `[Histórico] ${historyEntry}`
    });
    
    setIsEditingDate(false);
    toast.success('Data do pedido atualizada!');
  };

  const handleSearchBling = async () => {
    if (!editedCustomer.clientName) return;
    setIsSearchingBling(true);
    try {
      // 1. Buscar primeiro no banco local (bling_customers)
      const { collection: col, query: q, where, getDocs, orderBy: ob } = await import('firebase/firestore');
      const { db: firebaseDb } = await import('@/lib/firebase');
      const nome = editedCustomer.clientName.toLowerCase().trim();
      const snap = await getDocs(q(col(firebaseDb, 'bling_customers'), ob('nome', 'asc')));
      const localResults = snap.docs
        .map(d => d.data())
        .filter((d: any) => d.nome && d.nome.toLowerCase().includes(nome))
        .slice(0, 10);

      if (localResults.length > 0) {
        setBlingSearchResults(localResults);
        setShowBlingResults(true);
        toast(`${localResults.length} cliente(s) encontrado(s) no banco local.`, { icon: '🗄️' });
        setIsSearchingBling(false);
        return;
      }

      // 2. Fallback: buscar no Bling
      console.log('[Bling] Nao encontrado no banco local, buscando no Bling...');
      const { searchBlingCustomers } = await import('@/lib/bling-search');
      const data = await searchBlingCustomers(editedCustomer.clientName);
      if (data && data.length > 0) {
        setBlingSearchResults(data);
        setShowBlingResults(true);
        toast(`${data.length} cliente(s) encontrado(s) no Bling.`, { icon: '🔗' });
      } else {
        toast.error('Nenhum cliente encontrado no banco ou no Bling.');
      }
    } catch (error: any) {
      console.error('[Buscar cliente] Erro:', error);
      toast.error('Erro ao buscar cliente: ' + error.message);
    } finally {
      setIsSearchingBling(false);
    }
  };

  const handleSelectBlingCustomer = (blingCustomer: any) => {
    const addressDetails = {
      street: blingCustomer.endereco?.geral?.endereco || blingCustomer.endereco?.endereco || '',
      number: blingCustomer.endereco?.geral?.numero || blingCustomer.endereco?.numero || '',
      complement: blingCustomer.endereco?.geral?.complemento || blingCustomer.endereco?.complemento || '',
      district: blingCustomer.endereco?.geral?.bairro || blingCustomer.endereco?.bairro || '',
      city: blingCustomer.endereco?.geral?.municipio || blingCustomer.endereco?.municipio || '',
      state: blingCustomer.endereco?.geral?.uf || blingCustomer.endereco?.uf || '',
      zip: blingCustomer.endereco?.geral?.cep || blingCustomer.endereco?.cep || '',
    };
    setEditedCustomer({
      clientName: blingCustomer.nome || '',
      tradeName: blingCustomer.fantasia || '',
      cnpj: blingCustomer.tipo === 'J' ? (blingCustomer.numeroDocumento || '') : '',
      cpf: blingCustomer.tipo === 'F' ? (blingCustomer.numeroDocumento || '') : '',
      phone: blingCustomer.celular || blingCustomer.telefone || ''
    });
    if (addressDetails.street || addressDetails.city) {
      setEditedAddressDetails(addressDetails);
    }
    setShowBlingResults(false);
    // Salvar no banco local se veio do Bling (nao tem fluxiaUpdatedAt)
    if (!blingCustomer.fluxiaUpdatedAt) {
      fetch('/api/clientes/atualizar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientData: {
            nome: blingCustomer.nome,
            fantasia: blingCustomer.fantasia,
            numeroDocumento: blingCustomer.numeroDocumento,
            tipo: blingCustomer.tipo,
            celular: blingCustomer.celular,
            email: blingCustomer.email,
            endereco: blingCustomer.endereco,
          },
          orderId: order.id,
          propagate: false,
        }),
      }).catch(() => {});
    }
  };
  
  const handleEmitirBoleto = async () => {
    if (isEmittingBoleto) return;
    setIsEmittingBoleto(true);
    try {
      const addr = order.addressDetails || { street: '', number: '', complement: '', district: '', city: '', state: '', zip: '' };
      const parcelas = boletoForm.isParceled && boletoForm.parcelas.length > 0
        ? boletoForm.parcelas
        : null;
      const body = {
        cpfCnpj: order.cnpj || order.cpf || '',
        nomePagador: order.clientName,
        cep: addr.zip || '',
        logradouro: addr.street || '',
        numero: addr.number || 'S/N',
        bairro: addr.district || '',
        cidade: addr.city || '',
        uf: addr.state || '',
        email: '',
        valor: boletoForm.isParceled ? undefined : parseFloat(boletoForm.valor),
        dataVencimento: boletoForm.isParceled ? undefined : boletoForm.dataVencimento,
        seuNumero: order.invoiceNumber || order.id,
        dataEmissao: boletoForm.dataEmissao,
        parcelas: parcelas,
        dataPedido: new Date().toLocaleDateString('pt-BR'),
        numeroNF: order.invoiceNumber || '',
      };
      const res = await fetch('/api/sicoob/boleto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!data.ok) {
        const det = data.detalhes ? JSON.stringify(data.detalhes) : ''; toast.error('Erro boleto: ' + (data.error || '') + ' ' + det, { duration: 8000 });
        return;
      }
      const nossoNumeros = data.boletos
        .map((b: any) => b.nossoNumero)
        .filter(Boolean);

      // Download dos PDFs — escalonado para o navegador não bloquear múltiplos downloads simultâneos
      data.boletos.forEach((b: any, i: number) => {
        if (b.pdfBoleto) {
          setTimeout(() => {
            const link = document.createElement('a');
            link.href = 'data:application/pdf;base64,' + b.pdfBoleto;
            const nomeArquivo = order.clientName.replace(/[^a-zA-Z0-9]/g, '_')
              + (order.invoiceNumber ? '_NF' + order.invoiceNumber : '')
              + (data.boletos.length > 1 ? '_parcela' + (i + 1) : '')
              + '.pdf';
            link.download = nomeArquivo;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
          }, i * 800);
        }
      });

      onUpdateOrder({
        ...order,
        boletoNossoNumero: nossoNumeros.join(','),
        statusHistory: [
          ...(order.statusHistory || []),
          { action: 'Boleto emitido no Sicoob', details: 'NossoNumero: ' + nossoNumeros.join(','), timestamp: new Date().toISOString() }
        ]
      });
      toast.success('Boleto emitido com sucesso!');
      setShowBoletoModal(false);
    } catch (e: any) {
      toast.error('Erro ao emitir boleto: ' + e.message);
    } finally {
      setIsEmittingBoleto(false);
    }
  };

  const handlePrintDanfe = async () => {
    if (isLoadingDanfe) return;
    if (!order.invoiceKey && !order.invoiceNumber) {
      toast.error('Pedido sem chave ou número de NF-e para buscar o DANFE.');
      return;
    }
    setIsLoadingDanfe(true);
    try {
      const params = new URLSearchParams();
      if (order.invoiceKey) params.set('invoiceKey', order.invoiceKey);
      if (order.invoiceNumber) params.set('invoiceNumber', String(order.invoiceNumber));
      const res = await fetch(`/api/bling/nfe-danfe?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.pdfBase64) {
        toast.error(data.error || 'Não foi possível buscar o DANFE no Bling.');
        return;
      }
      const byteChars = atob(data.pdfBase64);
      const byteNumbers = new Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
      const blob = new Blob([new Uint8Array(byteNumbers)], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, '_blank');
    } catch (e: any) {
      toast.error('Erro ao buscar DANFE: ' + e.message);
    } finally {
      setIsLoadingDanfe(false);
    }
  };

  const handlePrintBoleto = async (nossoNumero: string) => {
    if (!nossoNumero || printingBoletoNossoNumero) return;
    setPrintingBoletoNossoNumero(nossoNumero);
    try {
      const res = await fetch(`/api/sicoob/boleto-pdf?nossoNumero=${encodeURIComponent(nossoNumero)}`);
      const data = await res.json();
      if (!data.ok) {
        toast.error(data.error || 'Não foi possível buscar o boleto no Sicoob.');
        return;
      }
      const link = document.createElement('a');
      link.href = 'data:application/pdf;base64,' + data.pdfBoleto;
      link.download = `boleto-${nossoNumero}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (e: any) {
      toast.error('Erro ao buscar boleto: ' + e.message);
    } finally {
      setPrintingBoletoNossoNumero(null);
    }
  };

  const handleCreateBlingOrder = async () => {
    if (isCreatingBlingOrder) return;
    setIsCreatingBlingOrder(true);
    
    try {
      console.log('[Bling] Iniciando criação de pedido para:', order.clientName);
      
      // Get valid token from client side (which has Firebase Auth context)
      const token = await getValidBlingToken();
      if (!token) {
        throw new Error('Bling não autenticado. Por favor, conecte o Bling nas Configurações.');
      }

      const response = await fetch('/api/bling/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(order)
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        console.error('[Bling] Erro retornado pela API:', data);
        const errorMessage = data.error || 'Erro ao criar pedido no Bling';
        const details = data.details ? `\nDetalhes: ${JSON.stringify(data.details)}` : '';
        throw new Error(`${errorMessage}${details}`);
      }
      
      toast.success('Pedido criado no Bling com sucesso!');
      
      // Update order with blingOrderId if returned
      const updatedOrder = { 
        ...order, 
        hasOrderDocument: true,
        statusHistory: [
          ...(order.statusHistory || []),
          { 
            action: 'Pedido enviado para o Bling',
            details: data.blingOrderId ? `ID no Bling: ${data.blingOrderId}` : undefined,
            timestamp: new Date().toISOString() 
          }
        ]
      };
      if (data.blingOrderId) {
        updatedOrder.blingOrderId = data.blingOrderId;
      }
      onUpdateOrder(updatedOrder);
    } catch (error: any) {
      console.error('[Bling] Erro ao criar pedido:', error);
      toast.error(`Erro ao criar pedido no Bling: ${error.message}`, {
        duration: 8000 // Show for longer to allow reading details
      });
    } finally {
      setIsCreatingBlingOrder(false);
    }
  };

  const handleCheckInvoice = async () => {
    if (isCheckingInvoice) return;

    setIsCheckingInvoice(true);
    try {
      const response = await fetch('/api/bling/get-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          blingOrderId: order.blingOrderId,
          clientName: order.clientName,
          document: order.cnpj || order.cpf,
          orderId: order.id
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Erro ao buscar nota fiscal.');
      }

      const data = await response.json();
      if (data.found && data.lista && data.lista.length > 0) {
        setPendingInvoice(null);
        setNfList(data.lista);
        toast(`${data.lista.length} NF(s) encontrada(s). Escolha a correta abaixo.`, { icon: '🔍' });
      } else {
        toast(data.message || 'Nenhuma nota fiscal encontrada para este cliente.');
      }
    } catch (error: any) {
      console.error('Erro ao buscar nota fiscal:', error);
      toast.error(error.message || 'Erro ao buscar nota fiscal');
    } finally {
      setIsCheckingInvoice(false);
    }
  };

  const handleSyncTracking = async () => {
    if (!order.trackingNumber && !order.shipmentId) return;
    setIsSyncingTracking(true);
    try {
      const response = await fetch('/api/shipping/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackingNumber: order.trackingNumber,
          shipmentId: order.shipmentId,
          shippingProvider: order.shippingProvider,
          carrier: order.carrier,
          frenetServiceCode: order.frenetServiceCode
        })
      });

      const toastWithLink = (msg: string, link: string) => {
        const siteLabel = link.includes('totalconecta') ? 'TotalConecta'
          : link.includes('melhorrastreio') ? 'Melhor Rastreio'
          : link.includes('superfrete') ? 'Superfrete'
          : 'Site da transportadora';
        toast.error(
          <div className="flex flex-col gap-2">
            <p>{msg}</p>
            <a href={link} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline font-bold hover:text-blue-800">
              Rastrear no {siteLabel} →
            </a>
          </div>,
          { duration: 6000 }
        );
      };

      if (response.ok) {
        const data = await response.json();

        if (data.error) {
          if (data.directLink) {
            toastWithLink(data.error, data.directLink);
          } else {
            toast.error(data.error);
          }
          return;
        }

        const updatedOrder = {
          ...order,
          trackingStatus: data.status,
          trackingHistory: data.history,
          deliveryDate: data.deliveryDate,
          lastTrackingUpdate: new Date().toISOString(),
          // Frenet: pedido que guardou o ShipmentId no lugar do código passa a ter o código real
          ...(data.trackingCode && data.trackingCode !== order.trackingNumber ? { trackingNumber: data.trackingCode } : {})
        };

        // Auto move to delivered if status is delivered
        if (data.delivered && order.status !== 'entregue') {
          updatedOrder.status = 'entregue';
          updatedOrder.statusHistory = [
            ...(order.statusHistory || []),
            { status: 'entregue', timestamp: data.deliveryDate || new Date().toISOString() }
          ];
        }

        onUpdateOrder(updatedOrder);
        toast.success('Rastreio sincronizado com sucesso!');
      } else {
        const data = await response.json();
        if (data.directLink) {
          toastWithLink(data.error || 'Rastreio não disponível no sistema automático.', data.directLink);
        } else {
          toast.error(data.error || 'Rastreio não encontrado ou indisponível no momento.');
        }
      }
    } catch (error) {
      console.error('Error syncing tracking:', error);
      toast.error('Erro de conexão ao sincronizar rastreio.');
    } finally {
      setIsSyncingTracking(false);
    }
  };

  React.useEffect(() => {
    setEditedAddress(order.address || '');
    setEditedObservations(order.observations || '');
    setManualInvoiceKey(order.invoiceKey || '');
    setManualInvoiceNumber(order.invoiceNumber || '');
    setInvoicePaymentDueDate(order.paymentDueDate || '');

    // Auto-check invoice when entering "embalagens_prontas"
    if (order.status === 'embalagens_prontas' && order.blingOrderId && !order.hasInvoice && !order.hasOrderDocument) {
      handleCheckInvoice();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.address, order.observations, order.status, order.paymentDueDate]);

  const totalWeightG = useMemo(() => {
    return order.products.reduce((acc, p) => {
      const w = parseFloat(p.weight) || 0;
      if (p.weight.toLowerCase().includes('kg')) return acc + w * 1000 * p.quantity;
      return acc + w * p.quantity;
    }, 0);
  }, [order.products]);

  const suggestedBox = useMemo(() => {
    const totalUnits = order.products.reduce((acc, p) => {
      const name = p.name.toLowerCase();
      const weight = p.weight.toLowerCase();
      
      let units = 1; // Default 250g
      if (weight.includes('120g')) units = 0.5;
      else if (weight.includes('500g')) units = 1.5;
      else if (weight.includes('1kg') || weight.includes('1000g')) units = 3.5;
      else if (name.includes('drip')) units = 0.6;
      
      return acc + (units * p.quantity);
    }, 0);

    // Boxes provided by user (H x W x L)
    const boxes = [
      { h: 11, w: 16, l: 25, cap: 3 },
      { h: 12, w: 21, l: 28, cap: 8 },
      { h: 13, w: 22, l: 28, cap: 10 },
      { h: 16, w: 26, l: 30, cap: 12 },
      { h: 23, w: 28, l: 35, cap: 20 },
      { h: 21, w: 26, l: 40, cap: 24 },
      { h: 23, w: 23, l: 50, cap: 35 },
      { h: 31, w: 31, l: 42, cap: 40 },
      { h: 30, w: 40, l: 50, cap: 55 },
    ].sort((a, b) => a.cap - b.cap);

    return boxes.find(b => b.cap >= totalUnits) || boxes[boxes.length - 1];
  }, [order.products]);

  const getCarrierColor = (carrier: string) => {
    const c = carrier.toLowerCase();
    if (c.includes('correio')) return 'bg-yellow-100 text-yellow-700 border-yellow-200';
    if (c.includes('total')) return 'bg-red-100 text-red-700 border-red-200';
    if (c.includes('braspress')) return 'bg-emerald-100 text-emerald-700 border-emerald-200';
    if (c.includes('melhorenvio') || c.includes('melhor envio')) return 'bg-blue-100 text-blue-700 border-blue-200';
    if (c.includes('lalamove')) return 'bg-orange-100 text-orange-700 border-orange-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
  };

  const getTrackingLink = (carrier: string | undefined, trackingNumber: string | undefined) => {
    if (!trackingNumber) return '#';
    const c = (carrier || '').toLowerCase();
    if (c.includes('melhor') || c.includes('envio')) {
      return `https://melhorrastreio.com.br/rastreio/${trackingNumber}`;
    }
    if (c.includes('total')) {
      return `https://totalconecta.totalexpress.com.br/rastreamento`;
    }
    return `https://www.siterastreio.com.br/${trackingNumber}`;
  };

  // Meus dois WhatsApps para envio
  const MY_WHATSAPP = {
    pessoal: '5531987988629',
    business: '5511915889584',
  };

  const getWhatsAppTrackingLink = (carrier: string | undefined, trackingNumber: string | undefined, clientPhone: string | undefined, tipo: 'pessoal' | 'business') => {
    if (!trackingNumber || !clientPhone) return null;
    const cleanPhone = clientPhone.replace(/\D/g, '');
    if (!cleanPhone) return null;
    const c = (carrier || '').toLowerCase();
    let msg = '';
    if (c.includes('melhor') || c.includes('envio')) {
      msg = `https://melhorrastreio.com.br/rastreio/${trackingNumber}`;
    } else if (c.includes('total')) {
      msg = `https://totalconecta.totalexpress.com.br/rastreamento\nCódigo: ${trackingNumber}`;
    } else {
      msg = `https://www.siterastreio.com.br/${trackingNumber}`;
    }
    const encoded = encodeURIComponent(msg);
    if (tipo === 'business') {
      return `intent://send?phone=55${cleanPhone}&text=${encoded}#Intent;package=com.whatsapp.w4b;scheme=whatsapp;end`;
    }
    return `https://wa.me/55${cleanPhone}?text=${encoded}`;
  };

  const toggleAllProducts = () => {
    const isAllChecked = order.products.length > 0 && order.products.every(p => p.checked);
    const updatedProducts = order.products.map(p => ({ ...p, checked: !isAllChecked }));
    onUpdateOrder({ 
      ...order, 
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        {
          action: isAllChecked ? 'Desmarcou todos os produtos' : 'Marcou todos os produtos',
          timestamp: new Date().toISOString(),
          ...(userProfile ? { userId: userProfile.uid, userName: userProfile.email } : {})
        }
      ]
    });
  };

  const toggleProduct = (productId: string) => {
    const updatedProducts = order.products.map(p => 
      p.id === productId ? { ...p, checked: !p.checked } : p
    );
    const toggledProduct = updatedProducts.find(p => p.id === productId);
    onUpdateOrder({ 
      ...order, 
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        {
          action: `${toggledProduct?.checked ? 'Marcou' : 'Desmarcou'} o produto: ${toggledProduct?.name}`,
          timestamp: new Date().toISOString(),
          ...(userProfile ? { userId: userProfile.uid, userName: userProfile.email } : {})
        }
      ]
    });
  };

  const handleDeleteProduct = (productId: string) => {
    const productToDelete = order.products.find(p => p.id === productId);
    const updatedProducts = order.products.filter(p => p.id !== productId);
    onUpdateOrder({ 
      ...order, 
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        { 
          action: `Removeu o produto: ${productToDelete?.name}`,
          timestamp: new Date().toISOString() 
        }
      ]
    });
    setActiveMenuId(null);
  };

  const handleStartEdit = (product: ProductItem) => {
    setEditingProductId(product.id);
    setEditForm({ ...product });
    setActiveMenuId(null);
  };

  const handleSaveEdit = () => {
    if (!editingProductId) return;
    const updatedProducts = order.products.map(p => 
      p.id === editingProductId ? { ...p, ...editForm } as ProductItem : p
    );
    onUpdateOrder({ 
      ...order, 
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        { 
          action: `Editou o produto: ${editForm.name || 'Desconhecido'}`,
          timestamp: new Date().toISOString() 
        }
      ]
    });
    setEditingProductId(null);
    setEditForm({});
  };

  const handleCancelEdit = () => {
    setEditingProductId(null);
    setEditForm({});
  };

  const handleAddProduct = () => {
    const newProduct: ProductItem = {
      id: Math.random().toString(36).substr(2, 9),
      quantity: 1,
      name: 'Novo Produto',
      weight: '250g',
      grindType: 'grãos',
      checked: false,
    };
    const updatedProducts = [...order.products, newProduct];
    onUpdateOrder({ 
      ...order, 
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        { 
          action: `Adicionou um novo produto`,
          timestamp: new Date().toISOString() 
        }
      ]
    });
    
    // Start editing the new product immediately
    setEditingProductId(newProduct.id);
    setEditForm({ ...newProduct });
  };

  const currentIndex = COLUMNS.findIndex(c => c.id === order.status);
  const nextPhase = currentIndex < COLUMNS.length - 1 ? COLUMNS[currentIndex + 1] : null;
  const prevPhase = currentIndex > 0 ? COLUMNS[currentIndex - 1] : null;

  const isReadyToMove = useMemo(() => {
    const productsReady = order.products.every(p => p.checked);
    
    // Requirements per stage
    if (order.status === 'embalagens_prontas') {
      return productsReady && (order.hasInvoice || order.hasBoleto || order.hasOrderDocument);
    }
    if (order.status === 'caixa_montada') {
      return productsReady;
    }
    if (order.status === 'enviado' || order.status === 'entregue') {
      return true;
    }
    
    return productsReady;
  }, [order]);

  const handleStatusChange = (newStatus: OrderStatus, callback?: (updatedOrder: Order) => void) => {
    let updatedProducts = order.products;
    
    const newIndex = COLUMNS.findIndex(c => c.id === newStatus);
    const isMovingForward = newIndex > currentIndex;
    
    if (isMovingForward) {
      // Reset checks when moving to these specific phases as requested
      if (newStatus === 'embalagens_separadas' || newStatus === 'embalagens_prontas') {
        updatedProducts = order.products.map((p: any) => ({ ...p, checked: false }));
      }
      // Note: When moving to 'caixa_montada', products remain checked
    } else {
      // Reset checks when moving backward for re-validation safety
      updatedProducts = order.products.map((p: any) => ({ ...p, checked: false }));
    }

    const updatedOrder = {
      ...order,
      status: newStatus,
      products: updatedProducts,
      statusHistory: [
        ...(order.statusHistory || []),
        { status: newStatus, timestamp: new Date().toISOString() }
      ]
    };

    if (callback) {
      callback(updatedOrder);
    } else {
      onUpdateOrder(updatedOrder);
    }
    setIsDropdownOpen(false);
  };

  const handleAdvance = () => {
    if (nextPhase && isReadyToMove) {
      handleStatusChange(nextPhase.id);
    }
  };

  const handleAdvanceAndNext = () => {
    if (nextPhase && isReadyToMove && onAdvanceAndNext) {
      handleStatusChange(nextPhase.id, onAdvanceAndNext);
    }
  };

  const handleBack = () => {
    if (prevPhase) {
      handleStatusChange(prevPhase.id);
    } else {
      onClose();
    }
  };

  const handleSetInsurance = (value: boolean) => {
    if (value === withInsurance) return;
    setWithInsurance(value);
    handleFetchQuotes(undefined, value);
  };

  const handleFetchQuotes = async (updatedOrder?: Order, insuranceOverride?: boolean) => {
    setIsQuoting(true);
    setQuoteError(null);
    setIsQuoteModalOpen(true);
    setIsReviewModalOpen(false);

    const targetOrder = updatedOrder || order;
    const useInsurance = insuranceOverride ?? withInsurance;
    const effectiveInsurance = useInsurance ? (targetOrder.insuranceValue || targetOrder.invoiceValue || '0') : '0';

    try {
      let destinationCep = '';
      if (targetOrder.addressDetails?.zip) {
        destinationCep = targetOrder.addressDetails.zip.toString().replace(/\D/g, '');
      } else {
        const cepMatch = targetOrder.address?.match(/\d{5}-?\d{3}/);
        if (cepMatch) {
          destinationCep = cepMatch[0].replace(/\D/g, '');
        }
      }

      if (!destinationCep) {
        throw new Error('CEP não encontrado no endereço.');
      }

      const totalWeightG = targetOrder.boxWeight
        ? targetOrder.boxWeight
        : targetOrder.products.reduce((acc, p) => {
            const w = parseFloat(p.weight) || 0;
            if (p.weight.toLowerCase().includes('kg')) return acc + w * 1000 * p.quantity;
            return acc + w * p.quantity;
          }, 0);

      const quoteBody = JSON.stringify({
        destinationCep,
        weight: totalWeightG,
        boxDimensions: targetOrder.boxDimensions,
        originType: originType,
        insuranceValue: effectiveInsurance
      });

      // Buscar cotacoes em paralelo (transportadoras + TEX + Frenet)
      const [response, texResponse, frenetResponse] = await Promise.all([
        fetch('/api/shipping/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            destinationCep,
            weight: totalWeightG,
            products: targetOrder.products,
            boxDimensions: targetOrder.boxDimensions,
            originType: originType,
            insuranceValue: effectiveInsurance
          })
        }),
        fetch('/api/shipping/quote-tex', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: quoteBody
        }),
        fetch('/api/shipping/quote-frenet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: quoteBody
        })
      ]);
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Erro ao buscar cotacao.');
      }
      const quotes: ShippingOption[] = await response.json();
      if (texResponse.ok) {
        try {
          const texQuotes = await texResponse.json();
          if (Array.isArray(texQuotes)) {
            texQuotes.forEach((q: any) => quotes.push({
              id: q.id,
              provider: 'Total Express',
              name: q.name,
              price: q.price,
              currency: 'BRL',
              deliveryTime: q.deliveryTime,
              delivery_time: q.delivery_time,
              error: null,
              company: q.company || { name: 'Total Express', picture: '/images/total-express-logo.svg' },
            } as any));
          }
        } catch (_) {}
      }
      if (frenetResponse.ok) {
        try {
          const frenetQuotes = await frenetResponse.json();
          if (Array.isArray(frenetQuotes)) {
            frenetQuotes.forEach((q: any) => quotes.push({
              id: q.id,
              provider: 'Frenet',
              name: q.name,
              price: q.price,
              currency: 'BRL',
              deliveryTime: q.deliveryTime,
              delivery_time: q.delivery_time,
              error: null,
              company: q.company || { name: q.frenetCarrier || 'Frenet', picture: '/images/frenet-logo.svg' },
              frenetSessionId: q.frenetSessionId,
              frenetServiceCode: q.frenetServiceCode,
              frenetCarrierCode: q.frenetCarrierCode,
              frenetCarrier: q.frenetCarrier,
              frenetServiceName: q.frenetServiceName,
              frenetShippingPrice: q.frenetShippingPrice,
            } as any));
          }
        } catch (_) {}
      }
      quotes.sort((a, b) => (a.price || 0) - (b.price || 0));
      onUpdateOrder({ ...targetOrder, shippingQuote: quotes });
    } catch (err: any) {
      setQuoteError(err.message);
    } finally {
      setIsQuoting(false);
    }
  };

  const handleConfirmCarrierData = (updatedOrder: Order) => {
    onUpdateOrder(updatedOrder);
    handleFetchQuotes(updatedOrder);
  };

  const handleSelectQuote = (quote: ShippingOption) => {
    if (quote.error) return;
    onUpdateOrder({ 
      ...order, 
      carrier: quote.provider ? `${quote.provider} - ${quote.name}` : quote.company.name,
      selectedShippingOption: quote
    });
    setSelectedQuote(quote);
  };

  const handleGenerateLabel = async (overrides: Record<string, any> = {}) => {
    if (!order.selectedShippingOption) return;

    // Mescla os dados atuais do modal (sempre têm precedência sobre o order salvo)
    const finalOrder = {
      ...order,
      ...overrides,
      originType: originType,
      addressDetails: {
        ...order.addressDetails,
        ...(overrides.street || overrides.number || overrides.zip ? {
          street: overrides.street,
          number: overrides.number,
          complement: overrides.complement,
          district: overrides.district,
          city: overrides.city,
          state: overrides.state,
          zip: overrides.zip,
        } : {}),
      },
    };

    setIsGeneratingLabel(true);
    setQuoteError(null);
    try {
      const response = await fetch('/api/shipping/label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: finalOrder, selectedOption: order.selectedShippingOption, withInsurance })
      });
      
      const data = await response.json();
      if (data.success) {
        onUpdateOrder({ 
          ...order, 
          trackingNumber: data.trackingNumber,
          shipmentId: data.shipmentId,
          shippingProvider: data.shippingProvider,
          labelUrl: data.labelUrl || order.labelUrl,
          carrier: data.provider === 'Manual' ? order.carrier : data.provider,
          frenetServiceCode: data.frenetServiceCode || order.frenetServiceCode,
          statusHistory: [
            ...(order.statusHistory || []),
            { 
              action: data.inCart ? 'Etiqueta enviada para o carrinho' : 'Etiqueta gerada com sucesso',
              details: `Transportadora: ${data.provider === 'Manual' ? order.carrier : data.provider}${data.trackingNumber ? ` - Rastreio: ${data.trackingNumber}` : ''}`,
              timestamp: new Date().toISOString() 
            }
          ]
        });
        
        setIsLabelModalOpen(false);

        if (data.inCart) {
          toast.success(data.message || 'Emissão enviada para o carrinho da transportadora para finalizar pagamento.', { duration: 6000 });
        } else if (data.labelUrl) {
          // dceUrl (Correios/ME) e declarationUrl (Frenet) são o mesmo tipo de documento —
          // a declaração de conteúdo gerada automaticamente quando o pedido não tem NF-e.
          // Na Frenet, quando dá pra baixar o PDF combinado, a declaração já vem dentro do
          // próprio labelUrl (não abre em janela separada) — por isso o flag separado.
          const declarationDocUrl = data.dceUrl || data.declarationUrl;
          const hasDeclaration = !!declarationDocUrl || !!data.labelIncludesDeclaration;
          console.log('[DEBUG label response]', JSON.stringify({labelUrl: data.labelUrl, declarationDocUrl, idReciboDce: data.idReciboDce}));
          toast.success('Etiqueta gerada!' + (hasDeclaration ? ' DC-e gerada!' : ' (sem DC-e)'), {duration: 8000});
          window.open(data.labelUrl, '_blank');
          if (declarationDocUrl) setTimeout(() => window.open(declarationDocUrl, '_blank'), 800);
        } else {
          toast.success('Ação realizada com sucesso!');
        }
      } else {
        const errMsg = data.error || 'Erro ao gerar etiqueta'; setQuoteError(errMsg); toast.error(errMsg, { duration: 8000 });
      }
    } catch (e) {
      setQuoteError('Erro de conexão ao gerar etiqueta'); toast.error('Erro de conexão ao gerar etiqueta', { duration: 8000 });
    } finally {
      setIsGeneratingLabel(false);
    }
  };

  const BoletoModal = showBoletoModal ? (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="bg-white dark:bg-slate-900 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden"
      >
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-2xl bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center">
              <Landmark className="size-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white">Emitir Boleto</h2>
              <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">Sicoob Credivar</p>
            </div>
          </div>
          <button onClick={() => setShowBoletoModal(false)} className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors">
            <X className="size-5 text-slate-400" />
          </button>
        </div>
        <div className="p-5 space-y-4 overflow-y-auto max-h-[70vh]">
          {/* Cliente */}
          <div className="bg-slate-50 dark:bg-slate-800/50 rounded-2xl p-3 space-y-1">
            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Pagador</p>
            <p className="text-sm font-bold text-slate-900 dark:text-white">{order.clientName}</p>
            <p className="text-xs text-slate-500">{order.cnpj || order.cpf || 'Sem documento'}</p>
            {order.addressDetails?.city && (
              <p className="text-xs text-slate-500">{order.addressDetails.city} - {order.addressDetails.state}</p>
            )}
          </div>
          {/* NF */}
          {order.invoiceNumber && (
            <div className="bg-slate-50 dark:bg-slate-800/50 rounded-2xl p-3 space-y-1">
              <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Nota Fiscal</p>
              <p className="text-sm font-bold text-slate-900 dark:text-white">NF-e {order.invoiceNumber}</p>
            </div>
          )}
          {/* Parcelado? */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setBoletoForm(f => ({ ...f, isParceled: false, parcelas: [] }))}
              className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${!boletoForm.isParceled ? 'bg-primary text-white border-primary' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
            >
              A Vista
            </button>
            <button
              onClick={() => {
                const venc1 = new Date(); venc1.setDate(venc1.getDate() + 30);
                const venc2 = new Date(); venc2.setDate(venc2.getDate() + 60);
                const metade = boletoForm.valor ? (parseFloat(boletoForm.valor) / 2).toFixed(2) : '';
                setBoletoForm(f => ({
                  ...f,
                  isParceled: true,
                  parcelas: [
                    { valor: metade, dataVencimento: venc1.toISOString().split('T')[0] },
                    { valor: metade, dataVencimento: venc2.toISOString().split('T')[0] },
                  ]
                }));
              }}
              className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${boletoForm.isParceled ? 'bg-primary text-white border-primary' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
            >
              Parcelado
            </button>
          </div>
          {/* A Vista */}
          {!boletoForm.isParceled && (
            <div className="space-y-3">
              <div>
                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Data de Emissão</label>
                <input
                  type="date"
                  value={boletoForm.dataEmissao}
                  onChange={e => setBoletoForm(f => ({ ...f, dataEmissao: e.target.value }))}
                  className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:border-primary"
                />
              </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Valor (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  value={boletoForm.valor}
                  onChange={e => setBoletoForm(f => ({ ...f, valor: e.target.value }))}
                  className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:border-primary"
                  placeholder="0.00"
                />
              </div>
              <div>
                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Vencimento</label>
                <input
                  type="date"
                  value={boletoForm.dataVencimento}
                  onChange={e => setBoletoForm(f => ({ ...f, dataVencimento: e.target.value }))}
                  className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:border-primary"
                />
              </div>
            </div>
            </div>
          )}
          {/* Parcelado */}
          {boletoForm.isParceled && (
            <div className="space-y-3">
              {boletoForm.parcelas.map((p, i) => (
                <div key={i} className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl p-3">
                  <div>
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Parcela {i + 1} — Valor</label>
                    <input
                      type="number"
                      step="0.01"
                      value={p.valor}
                      onChange={e => {
                        const novas = [...boletoForm.parcelas];
                        novas[i] = { ...novas[i], valor: e.target.value };
                        setBoletoForm(f => ({ ...f, parcelas: novas }));
                      }}
                      className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:border-primary"
                      placeholder="0.00"
                    />
                  </div>
                  <div>
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1">Vencimento</label>
                    <input
                      type="date"
                      value={p.dataVencimento}
                      onChange={e => {
                        const novas = [...boletoForm.parcelas];
                        novas[i] = { ...novas[i], dataVencimento: e.target.value };
                        setBoletoForm(f => ({ ...f, parcelas: novas }));
                      }}
                      className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold outline-none focus:border-primary"
                    />
                  </div>
                </div>
              ))}
              <button
                onClick={() => {
                  const ultima = boletoForm.parcelas[boletoForm.parcelas.length - 1];
                  const novaData = ultima ? new Date(ultima.dataVencimento) : new Date();
                  novaData.setDate(novaData.getDate() + 30);
                  setBoletoForm(f => ({ ...f, parcelas: [...f.parcelas, { valor: '', dataVencimento: novaData.toISOString().split('T')[0] }] }));
                }}
                className="w-full py-2 border border-dashed border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold text-slate-500 hover:border-primary hover:text-primary transition-all"
              >
                + Adicionar parcela
              </button>
            </div>
          )}
        </div>
        <div className="p-5 border-t border-slate-100 dark:border-slate-800 flex gap-3">
          <button
            onClick={() => setShowBoletoModal(false)}
            className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleEmitirBoleto}
            disabled={isEmittingBoleto}
            className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isEmittingBoleto ? <Loader2 className="size-4 animate-spin" /> : <Landmark className="size-4" />}
            {isEmittingBoleto ? 'Emitindo...' : 'Emitir Boleto'}
          </button>
        </div>
      </motion.div>
    </div>
  ) : null;

  return (
    <>
    {BoletoModal}
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
    >
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className={`bg-white dark:bg-slate-900 w-full max-w-5xl max-h-[90vh] rounded-3xl shadow-2xl overflow-hidden flex flex-col border transition-all ${
          order.status === 'entregue' 
            ? 'border-emerald-200 dark:border-emerald-900/50 shadow-[0_0_30px_rgba(16,185,129,0.15)]' 
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        {/* Header */}
        <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900 sticky top-0 z-50">
          <div className="flex-1 flex items-center gap-6">
            <button 
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleBack();
              }}
              className="group p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-2 text-xs font-bold shrink-0"
            >
              <ChevronLeft className="size-5 transition-transform group-hover:-translate-x-1" />
              {order.status === 'pedidos' ? 'Fechar' : 'Voltar'}
            </button>

            <div className="h-10 w-px bg-slate-100 dark:bg-slate-800 shrink-0" />

            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-1">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  {order.tradeName || order.clientName}
                  {order.isSample && (
                    <span className="bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-tighter border border-amber-200 dark:border-amber-800/50">
                      Amostra
                    </span>
                  )}
                </h2>
                <div className={`${COLUMNS.find(c => c.id === order.status)?.color || 'bg-primary'} text-white px-4 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-2 shadow-lg shadow-primary/20 border border-white/10`}>
                  <div className="size-1.5 rounded-full bg-white animate-pulse" />
                  {COLUMNS.find(c => c.id === order.status)?.title}
                </div>
                {!['enviado', 'entregue'].includes(order.status) && (
                  <ShipPriorityToggle order={order} onUpdateOrder={onUpdateOrder} size="md" />
                )}
              </div>
              <div className="flex items-center gap-3">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em]">
                  Pedido #{order.id.toUpperCase()}
                </p>
                <div className="h-3 w-px bg-slate-200 dark:bg-slate-700" />
                <p className="text-[10px] font-bold text-primary uppercase tracking-wider">
                  {STATUS_INSTRUCTIONS[order.status]}
                </p>
                <div className="h-3 w-px bg-slate-200 dark:bg-slate-700" />
                
                {isEditingDate ? (
                  <div className="flex items-center gap-2">
                    <input 
                      type="date" 
                      value={editedDate}
                      onChange={(e) => setEditedDate(e.target.value)}
                      className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300 outline-none focus:ring-1 focus:ring-primary"
                    />
                    <button 
                      onClick={handleSaveDate}
                      className="text-emerald-500 hover:text-emerald-600 transition-colors"
                    >
                      <CheckCircle2 className="size-3" />
                    </button>
                    <button 
                      onClick={() => {
                        setIsEditingDate(false);
                        setEditedDate(order.createdAt ? new Date(order.createdAt).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
                      }}
                      className="text-slate-400 hover:text-slate-600 transition-colors"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 group/date cursor-pointer" onClick={() => setIsEditingDate(true)}>
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      {new Date(order.createdAt).toLocaleDateString('pt-BR')}
                    </p>
                    <Edit2 className="size-3 text-slate-300 group-hover/date:text-primary transition-colors" />
                  </div>
                )}
              </div>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors shrink-0"
          >
            <X className="size-6 text-slate-400" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Left Column: Info & Address */}
            <div className="space-y-6">
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <User className="size-4" /> Dados do Cliente
                  </h3>
                  {!isEditingCustomer ? (
                    <button 
                      onClick={() => {
                        setEditedCustomer({
                          clientName: order.clientName,
                          tradeName: order.tradeName || '',
                          cnpj: order.cnpj || '',
                          cpf: order.cpf || '',
                          phone: order.phone || ''
                        });
                        setEditedAddressDetails(order.addressDetails || {
                          street: '', number: '', complement: '', district: '', city: '', state: '', zip: ''
                        });
                        setIsEditingCustomer(true);
                      }}
                      className="text-[10px] font-bold text-primary hover:underline flex items-center gap-1"
                    >
                      <Edit2 className="size-3" /> Editar
                    </button>
                  ) : (
                    <div className="flex gap-2">
                      <button 
                        onClick={() => setIsEditingCustomer(false)}
                        className="text-[10px] font-bold text-slate-400 hover:text-slate-600"
                      >
                        Cancelar
                      </button>
                      <button 
                        onClick={async () => {
                          // 1. Atualizar o pedido atual
                          onUpdateOrder({ 
                            ...order, 
                            clientName: editedCustomer.clientName,
                            tradeName: editedCustomer.tradeName,
                            cnpj: editedCustomer.cnpj,
                            cpf: editedCustomer.cpf,
                            phone: editedCustomer.phone,
                            address: editedAddressDetails.street ? `${editedAddressDetails.street}, ${editedAddressDetails.number} - ${editedAddressDetails.city}/${editedAddressDetails.state}` : order.address,
                            addressDetails: editedAddressDetails,
                            statusHistory: [
                              ...(order.statusHistory || []),
                              { action: 'Dados do cliente atualizados manualmente', timestamp: new Date().toISOString() }
                            ]
                          });
                          setIsEditingCustomer(false);
                          // 2. Salvar no banco de clientes e propagar para outros pedidos
                          try {
                            const res = await fetch('/api/clientes/atualizar', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                clientData: {
                                  nome: editedCustomer.clientName,
                                  fantasia: editedCustomer.tradeName,
                                  celular: editedCustomer.phone,
                                  cnpj: editedCustomer.cnpj,
                                  cpf: editedCustomer.cpf,
                                  addressDetails: editedAddressDetails,
                                },
                                orderId: order.id,
                                propagate: true,
                              }),
                            });
                            const data = await res.json();
                            if (data.ok) {
                              toast.success(`Salvo! ${data.propagated > 0 ? data.propagated + ' pedido(s) atualizado(s).' : ''}`);
                            }
                          } catch (e) {
                            console.warn('[clientes] Erro ao propagar:', e);
                          }
                        }}
                        className="text-[10px] font-bold text-emerald-500 hover:text-emerald-600"
                      >
                        Salvar
                      </button>
                    </div>
                  )}
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-2">
                  {liveClientData && (
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                      <span className="text-[9px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">Dados do banco — ao vivo</span>
                    </div>
                  )}
                  {isEditingCustomer ? (
                    <div className="space-y-3">
                      <div>
                        <div className="flex justify-between items-center mb-1">
                          <label className="text-[10px] font-bold text-slate-400 uppercase block">
                            Nome <span className="text-red-500">*</span>
                          </label>
                          <button 
                            onClick={handleSearchBling}
                            disabled={isSearchingBling || !editedCustomer.clientName}
                            className="text-[10px] font-bold text-primary hover:text-primary/80 flex items-center gap-1 disabled:opacity-50"
                          >
                            {isSearchingBling ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                            BUSCAR CLIENTE
                          </button>
                        </div>
                        <DraftInput delay={250}
                          type="text" 
                          value={editedCustomer.clientName} 
                          onCommit={v => setEditedCustomer(prev => ({ ...prev, clientName: v }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                          Nome Fantasia
                        </label>
                        <DraftInput delay={250}
                          type="text" 
                          value={editedCustomer.tradeName} 
                          onCommit={v => setEditedCustomer(prev => ({ ...prev, tradeName: v }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                            CNPJ <span className="text-red-500">*</span>
                          </label>
                          <DraftInput delay={250}
                            type="text" 
                            value={editedCustomer.cnpj} 
                            onCommit={v => setEditedCustomer(prev => ({ ...prev, cnpj: v }))}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                            CPF <span className="text-red-500">*</span>
                          </label>
                          <DraftInput delay={250}
                            type="text" 
                            value={editedCustomer.cpf} 
                            onCommit={v => setEditedCustomer(prev => ({ ...prev, cpf: v }))}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                          Telefone <span className="text-red-500">*</span>
                        </label>
                        <DraftInput delay={250}
                          type="text" 
                          value={editedCustomer.phone} 
                          onCommit={v => setEditedCustomer(prev => ({ ...prev, phone: v }))}
                          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                        />
                      </div>
                      <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
                        <label className="text-[10px] font-bold text-slate-400 uppercase block mb-2">Endereço</label>
                        <div className="space-y-2">
                          <DraftInput delay={250} type="text" placeholder="Rua" value={editedAddressDetails.street}
                            onCommit={v => setEditedAddressDetails(prev => ({ ...prev, street: v }))}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <DraftInput delay={250} type="text" placeholder="Número" value={editedAddressDetails.number}
                              onCommit={v => setEditedAddressDetails(prev => ({ ...prev, number: v }))}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                            />
                            <DraftInput delay={250} type="text" placeholder="Complemento" value={editedAddressDetails.complement}
                              onCommit={v => setEditedAddressDetails(prev => ({ ...prev, complement: v }))}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                            />
                          </div>
                          <DraftInput delay={250} type="text" placeholder="Bairro" value={editedAddressDetails.district}
                            onCommit={v => setEditedAddressDetails(prev => ({ ...prev, district: v }))}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                          />
                          <div className="grid grid-cols-3 gap-2">
                            <DraftInput delay={250} type="text" placeholder="Cidade" value={editedAddressDetails.city}
                              onCommit={v => setEditedAddressDetails(prev => ({ ...prev, city: v }))}
                              className="col-span-2 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                            />
                            <DraftInput delay={250} type="text" placeholder="UF" value={editedAddressDetails.state}
                              onCommit={v => setEditedAddressDetails(prev => ({ ...prev, state: v }))}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                            />
                          </div>
                          <DraftInput delay={250} type="text" placeholder="CEP" value={editedAddressDetails.zip}
                            onCommit={v => setEditedAddressDetails(prev => ({ ...prev, zip: v }))}
                            className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-500 font-medium">Nome:</span>
                        <span className="text-slate-900 dark:text-white font-bold">{order.clientName}</span>
                      </div>
                      {order.tradeName && (
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500 font-medium">Fantasia:</span>
                          <span className="text-slate-900 dark:text-white font-bold">{order.tradeName}</span>
                        </div>
                      )}
                      {(order.cnpj || order.cpf) && (
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500 font-medium">{order.cnpj ? 'CNPJ' : 'CPF'}:</span>
                          <span className="text-slate-900 dark:text-white font-bold">{order.cnpj || order.cpf}</span>
                        </div>
                      )}
                      {order.phone && (
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500 font-medium">Telefone:</span>
                          <span className="text-slate-900 dark:text-white font-bold">{order.phone}</span>
                        </div>
                      )}
                      {order.addressDetails?.street && (
                        <div className="text-sm pt-1 border-t border-slate-100 dark:border-slate-700">
                          <span className="text-slate-500 font-medium block mb-1">Endereço:</span>
                          <span className="text-slate-900 dark:text-white font-bold text-xs">
                            {order.addressDetails.street}{order.addressDetails.number ? `, ${order.addressDetails.number}` : ''}
                            {order.addressDetails.complement ? ` - ${order.addressDetails.complement}` : ''}<br/>
                            {order.addressDetails.district && `${order.addressDetails.district} · `}
                            {order.addressDetails.city}/{order.addressDetails.state}
                            {order.addressDetails.zip && ` · CEP ${order.addressDetails.zip}`}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>

              <section>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <MessageSquare className="size-4" /> Texto Original do Pedido
                  </h3>
                  {!isEditingAddress ? (
                    <button
                      onClick={() => { setEditedAddress(order.whatsappText || ''); setIsEditingAddress(true); }}
                      className="text-[10px] font-bold text-primary hover:underline flex items-center gap-1"
                    >
                      <Edit2 className="size-3" /> Editar
                    </button>
                  ) : (
                    <div className="flex gap-2">
                      <button onClick={() => setIsEditingAddress(false)} className="text-[10px] font-bold text-slate-400 hover:text-slate-600">Cancelar</button>
                      <button
                        onClick={() => {
                          onUpdateOrder({ ...order, whatsappText: editedAddress });
                          setIsEditingAddress(false);
                        }}
                        className="text-[10px] font-bold text-emerald-500 hover:text-emerald-600"
                      >Salvar</button>
                    </div>
                  )}
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700/50">
                  {isEditingAddress ? (
                    <DraftInput
                      multiline
                      delay={250}
                      value={editedAddress}
                      onCommit={v => setEditedAddress(v)}
                      placeholder="Cole aqui o texto original do pedido do WhatsApp..."
                      className="w-full h-40 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-700 dark:text-slate-300 outline-none resize-none focus:border-primary"
                    />
                  ) : (
                    <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {order.whatsappText || <span className="text-slate-400 italic">Nenhum texto de pedido registrado.</span>}
                    </p>
                  )}
                </div>
              </section>

              <section>
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Receipt className="size-4" /> Condições de Pagamento
                  </h3>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {(['A vista', '15 dias', '21 dias', '30 dias', '2x'] as const).map((condition) => (
                    <button
                      key={condition}
                      onClick={() => {
                        setPaymentCondition(condition);
                        onUpdateOrder({
                          ...order,
                          paymentCondition: condition,
                          statusHistory: [
                            ...(order.statusHistory || []),
                            { action: `Modificou a condição de pagamento para: ${condition}`, timestamp: new Date().toISOString() }
                          ]
                        });
                      }}
                      className={`px-2 py-2 rounded-xl text-[10px] font-bold border transition-all ${
                        paymentCondition === condition
                          ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-primary/50'
                      }`}
                    >
                      {condition}
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <MapPin className="size-4" /> Origem do Pedido
                  </h3>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {(['whatsapp', 'Wix', 'Amazon', 'Meli', 'CRM', 'Whatsapp PF'] as const).map((originOption) => (
                    <button
                      key={originOption}
                      onClick={() => {
                        onUpdateOrder({
                          ...order,
                          origin: originOption,
                          statusHistory: [
                            ...(order.statusHistory || []),
                            { action: `Modificou a origem para: ${originOption}`, timestamp: new Date().toISOString() }
                          ]
                        });
                      }}
                      className={`px-2 py-2 rounded-xl text-[10px] font-bold border transition-all ${
                        (order.origin || 'whatsapp') === originOption
                          ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-primary/50'
                      }`}
                    >
                      {originOption}
                    </button>
                  ))}
                </div>

                {/* Tag Amostra */}
                <div className="flex items-center gap-2 mt-1">
                  <button
                    onClick={() => onUpdateOrder({
                      ...order,
                      isSample: !order.isSample,
                      statusHistory: [...(order.statusHistory || []), {
                        action: (order.isSample ? 'Desmarcou' : 'Marcou') + ' tag Amostra',
                        timestamp: new Date().toISOString()
                      }]
                    })}
                    className={[
                      'px-3 py-2 rounded-xl text-[10px] font-bold border transition-all',
                      order.isSample
                        ? 'bg-violet-600 text-white border-violet-600 shadow-lg shadow-violet-200 dark:shadow-violet-900/30'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-violet-400 hover:text-violet-600'
                    ].join(' ')}
                  >
                    🎁 Amostra
                  </button>
                  {order.isSample && (
                    <span className="text-[10px] text-violet-500 font-bold">
                      Este pedido não aparece no Financeiro
                    </span>
                  )}
                </div>
              </section>

              <section className="space-y-6">
                  <div>
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                      <FileText className="size-4" /> Documentação
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-2">
                        <label className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${order.hasInvoice ? 'bg-emerald-50 border-emerald-200 dark:bg-emerald-900/20 dark:border-emerald-800' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                          <input 
                            type="checkbox"
                            checked={order.hasInvoice}
                            onChange={() => onUpdateOrder({
                              ...order,
                              hasInvoice: !order.hasInvoice,
                              statusHistory: [
                                ...(order.statusHistory || []),
                                {
                                  action: `${!order.hasInvoice ? 'Marcou' : 'Desmarcou'} Nota Fiscal`,
                                  timestamp: new Date().toISOString()
                                }
                              ]
                            })}
                            className="rounded border-slate-300 text-primary focus:ring-primary size-4"
                          />
                          <span className={`text-sm font-medium ${order.hasInvoice ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>Nota Fiscal</span>
                        </label>
                        {/* Botão Buscar NF — sempre visível */}
                        <div className="flex items-center gap-2 px-3">
                          <button
                            onClick={handleCheckInvoice}
                            disabled={isCheckingInvoice}
                            className="text-[10px] font-bold text-primary hover:text-primary/80 flex items-center gap-1"
                          >
                            {isCheckingInvoice ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                            Buscar Nota Fiscal no Bling
                          </button>
                          {(order as any).invoiceLinked && (
                            <button
                              onClick={() => {
                                onUpdateOrder({
                                  ...order,
                                  hasInvoice: false,
                                  invoiceLinked: false,
                                  invoiceKey: '',
                                  invoiceNumber: '',
                                  invoiceValue: undefined,
                                  statusHistory: [...(order.statusHistory || []), { action: 'Nota Fiscal desvinculada manualmente', timestamp: new Date().toISOString() }]
                                } as any);
                                setManualInvoiceKey('');
                                setManualInvoiceNumber('');
                                setManualInvoiceValue('');
                                setPendingInvoice(null);
                              }}
                              className="text-[10px] font-bold text-red-500 hover:text-red-700 flex items-center gap-1"
                            >
                              <X className="size-3" /> Desvincular
                            </button>
                          )}
                        </div>
                        {/* Card de confirmação da NF selecionada */}
                        {pendingInvoice && (
                          <div className="mx-3 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl space-y-2">
                            <p className="text-[9px] font-bold text-amber-700 dark:text-amber-400 uppercase">Confirmar vinculação da NF?</p>
                            <div className="grid grid-cols-2 gap-2">
                              <div><p className="text-[9px] text-slate-400 uppercase">Número</p><p className="text-xs font-bold text-slate-900 dark:text-white font-mono select-all">{pendingInvoice.invoiceNumber}</p></div>
                              <div><p className="text-[9px] text-slate-400 uppercase">Valor</p><p className="text-xs font-bold text-slate-900 dark:text-white">{pendingInvoice.invoiceValue ? new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(pendingInvoice.invoiceValue) : '-'}</p></div>
                              <div className="col-span-2"><p className="text-[9px] text-slate-400 uppercase">Cliente</p><p className="text-xs text-slate-600 dark:text-slate-400 select-all">{pendingInvoice.clientNameMatch || '-'}</p></div>
                              {pendingInvoice.invoiceKey && (<div className="col-span-2"><p className="text-[9px] text-slate-400 uppercase">Chave NF-e</p><p className="text-[9px] text-slate-600 dark:text-slate-400 font-mono break-all select-all">{pendingInvoice.invoiceKey}</p></div>)}
                            </div>
                            <div className="flex gap-2 pt-1">
                              <button onClick={async () => {
                                // Verificar se NF já está vinculada a outro pedido
                                try {
                                  const lockRes = await fetch('/api/check-lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'nf', value: pendingInvoice.invoiceNumber, orderId: order.id }) });
                                  const lockData = await lockRes.json();
                                  if (lockData.locked) {
                                    toast.error(`NF ${pendingInvoice.invoiceNumber} já está vinculada ao pedido de ${lockData.lockedBy?.clientName || 'outro cliente'}.`);
                                    return;
                                  }
                                } catch (e: any) { toast.error('Erro ao verificar lock: ' + e.message); return; }
                                // Buscar data de vencimento do pedido Bling vinculado
                                let nfDueDate = '';
                                if ((order as any).blingOrderId) {
                                  try {
                                    const detRes = await fetch(`/api/bling/get-order-details?id=${(order as any).blingOrderId}`);
                                    if (detRes.ok) {
                                      const det = await detRes.json();
                                      const parcelas: any[] = det.parcelas || [];
                                      if (parcelas.length > 0) {
                                        const ultima = parcelas[parcelas.length - 1];
                                        if (ultima.dataVencimento && ultima.dataVencimento !== '0000-00-00') nfDueDate = ultima.dataVencimento;
                                      }
                                    }
                                  } catch {}
                                }
                                onUpdateOrder({ ...order, hasInvoice: true, invoiceLinked: true, invoiceKey: pendingInvoice.invoiceKey||'', invoiceNumber: pendingInvoice.invoiceNumber||'', invoiceValue: pendingInvoice.invoiceValue, ...(pendingInvoice.pedidoVendaNumero ? { blingOrderNumero: pendingInvoice.pedidoVendaNumero } : {}), ...(nfDueDate ? { paymentDueDate: nfDueDate } : {}), statusHistory: [...(order.statusHistory||[]), { action: 'Nota Fiscal vinculada e confirmada', details: `NF: ${pendingInvoice.invoiceNumber} | Valor: ${pendingInvoice.invoiceValue}`, timestamp: new Date().toISOString() }] });
                                setManualInvoiceKey(pendingInvoice.invoiceKey||''); setManualInvoiceNumber(pendingInvoice.invoiceNumber||''); setManualInvoiceValue(pendingInvoice.invoiceValue||'');
                                if (nfDueDate) setInvoicePaymentDueDate(nfDueDate);
                                setPendingInvoice(null); setNfList([]);
                                toast.success('Nota Fiscal vinculada com sucesso!');
                              }} className="flex-1 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                                <CheckCircle2 className="size-3" /> Confirmar
                              </button>
                              <button onClick={() => { setPendingInvoice(null); }} className="flex-1 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                                <X className="size-3" /> Cancelar
                              </button>
                            </div>
                          </div>
                        )}
                        {/* Lista de NFs para escolha manual */}
                        {nfList.length > 0 && !pendingInvoice && (
                          <div className="mx-3 mt-2 space-y-2">
                            <p className="text-[9px] font-bold text-slate-500 uppercase">Escolha a nota fiscal correta:</p>
                            <div className="space-y-1 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                              {nfList.map((nf: any, i: number) => (
                                <button key={i} onClick={() => { setPendingInvoice({ invoiceId: nf.id, invoiceKey: nf.chaveAcesso, invoiceNumber: String(nf.numero), invoiceValue: nf.valor, clientNameMatch: nf.cliente, pedidoVendaNumero: nf.pedidoVendaNumero ?? null }); setNfList([]); }}
                                  className="w-full text-left p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary hover:bg-primary/5 transition-all">
                                  <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-slate-900 dark:text-white">NF {nf.numero}</span>
                                    <span className="text-xs font-bold text-primary">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(nf.valor||0)}</span>
                                  </div>
                                  <div className="flex gap-3 mt-0.5">
                                    <span className="text-[9px] text-slate-400">Emissão: {(nf.dataEmissao||'').split('-').reverse().join('/')}</span>
                                    <span className="text-[9px] text-slate-400 truncate">{nf.cliente}</span>
                                  </div>
                                </button>
                              ))}
                            </div>
                            <button onClick={() => setNfList([])} className="text-[9px] text-slate-400 hover:text-slate-600 flex items-center gap-1">
                              <X className="size-3" /> Fechar lista
                            </button>
                          </div>
                        )}
                        {order.hasInvoice && (
                          <div className="px-3 space-y-2">
                            <div className="flex justify-between items-center">
                              <p className="text-[9px] text-slate-400 font-bold uppercase">Dados da NF-e</p>
                              <div className="flex items-center gap-2">
                              {!isEditingInvoiceManually && (order.invoiceKey || order.invoiceNumber) && (
                                <button
                                  onClick={handlePrintDanfe}
                                  disabled={isLoadingDanfe}
                                  className="flex items-center gap-1 text-[9px] font-bold text-primary hover:underline disabled:opacity-50"
                                  title="Buscar e imprimir o DANFE no Bling"
                                >
                                  {isLoadingDanfe ? <Loader2 className="size-3 animate-spin" /> : <Printer className="size-3" />}
                                  Imprimir DANFE
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  if (isEditingInvoiceManually) {
                                    onUpdateOrder({
                                      ...order,
                                      invoiceKey: manualInvoiceKey,
                                      invoiceNumber: manualInvoiceNumber,
                                      invoiceValue: manualInvoiceValue === '' ? undefined : Number(manualInvoiceValue),
                                      statusHistory: [
                                        ...(order.statusHistory || []),
                                        { 
                                          action: 'Dados da Nota Fiscal atualizados manualmente',
                                          details: `NF: ${manualInvoiceNumber || 'N/A'}, Valor: R$ ${manualInvoiceValue || '0.00'}`,
                                          timestamp: new Date().toISOString() 
                                        }
                                      ]
                                    });
                                  }
                                  setIsEditingInvoiceManually(!isEditingInvoiceManually);
                                }}
                                className="text-[9px] font-bold text-primary hover:underline"
                              >
                                {isEditingInvoiceManually ? 'Salvar' : 'Editar Manual'}
                              </button>
                              </div>
                            </div>

                            {isEditingInvoiceManually ? (
                              <div className="space-y-2">
                                <div>
                                  <label className="text-[8px] text-slate-400 uppercase">Chave de Acesso</label>
                                  <input 
                                    type="text"
                                    value={manualInvoiceKey}
                                    onChange={(e) => setManualInvoiceKey(e.target.value)}
                                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[10px] outline-none focus:border-primary"
                                    placeholder="44 dígitos"
                                  />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="text-[8px] text-slate-400 uppercase">Número da Nota</label>
                                    <input 
                                      type="text"
                                      value={manualInvoiceNumber}
                                      onChange={(e) => setManualInvoiceNumber(e.target.value)}
                                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[10px] outline-none focus:border-primary"
                                      placeholder="Ex: 1234"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[8px] text-slate-400 uppercase">Valor da Nota (R$)</label>
                                    <input 
                                      type="number"
                                      step="0.01"
                                      value={manualInvoiceValue}
                                      onChange={(e) => setManualInvoiceValue(e.target.value ? Number(e.target.value) : '')}
                                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-[10px] outline-none focus:border-primary"
                                      placeholder="Ex: 150.00"
                                    />
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div>
                                  <p className="text-[9px] text-slate-400 font-bold uppercase">Chave NF-e</p>
                                  <p className="text-[10px] text-slate-600 dark:text-slate-400 font-mono break-all">{order.invoiceKey || 'Não informada'}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  {order.invoiceNumber && (
                                    <div>
                                      <p className="text-[9px] text-slate-400 font-bold uppercase">Número</p>
                                      <p className="text-[10px] text-slate-600 dark:text-slate-400 font-mono">{order.invoiceNumber}</p>
                                    </div>
                                  )}
                                  {order.invoiceValue && (
                                    <div>
                                      <p className="text-[9px] text-slate-400 font-bold uppercase">Valor</p>
                                      <p className="text-[10px] text-slate-600 dark:text-slate-400 font-mono">
                                        {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(order.invoiceValue)}
                                      </p>
                                    </div>
                                  )}
                                </div>
                                {!(order as any).boletoLinked && (
                                  <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-700">
                                    <div className="flex items-center justify-between">
                                      <label className="text-[9px] text-slate-400 uppercase font-bold">Vencimento do Pagamento</label>
                                      {(order as any).blingOrderId && (
                                        <button onClick={async () => {
                                          try {
                                            const detRes = await fetch(`/api/bling/get-order-details?id=${(order as any).blingOrderId}`);
                                            if (!detRes.ok) { toast.error('Erro ao buscar pedido no Bling.'); return; }
                                            const det = await detRes.json();
                                            const parcelas: any[] = det.parcelas || [];
                                            if (parcelas.length > 0) {
                                              const ultima = parcelas[parcelas.length - 1];
                                              if (ultima.dataVencimento && ultima.dataVencimento !== '0000-00-00') {
                                                setInvoicePaymentDueDate(ultima.dataVencimento);
                                                onUpdateOrder({ ...order, paymentDueDate: ultima.dataVencimento, statusHistory: [...(order.statusHistory||[]), { action: `Vencimento buscado do Bling: ${ultima.dataVencimento}`, timestamp: new Date().toISOString() }] });
                                                toast.success('Vencimento buscado do Bling!');
                                              } else { toast.error('Parcela sem data de vencimento válida.'); }
                                            } else { toast.error('Pedido Bling sem parcelas.'); }
                                          } catch (e: any) { toast.error('Erro: ' + e.message); }
                                        }} className="text-[9px] font-bold text-primary hover:text-primary/80 flex items-center gap-1">
                                          <RefreshCw className="size-2.5" /> Buscar do Bling
                                        </button>
                                      )}
                                    </div>
                                    <input
                                      type="date"
                                      value={invoicePaymentDueDate}
                                      onChange={(e) => {
                                        setInvoicePaymentDueDate(e.target.value);
                                        onUpdateOrder({ ...order, paymentDueDate: e.target.value, statusHistory: [...(order.statusHistory||[]), { action: `Data de vencimento definida: ${e.target.value.split('-').reverse().join('/')}`, timestamp: new Date().toISOString() }] });
                                      }}
                                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary"
                                    />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                        {!order.hasInvoice && ['pedidos', 'embalagens_separadas', 'embalagens_prontas', 'caixa_montada'].includes(order.status) && (
                          <p className="text-[9px] text-amber-600 dark:text-amber-400 px-3 italic flex items-center gap-1">
                            <AlertCircle className="size-3" /> NF-e não detectada.
                          </p>
                        )}
                        {/* Sem Nota Fiscal */}
                        <label className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${order.noInvoice ? 'bg-amber-50 border-amber-200 dark:bg-amber-900/20 dark:border-amber-800' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                          <input type="checkbox" checked={!!order.noInvoice} onChange={() => onUpdateOrder({ ...order, noInvoice: !order.noInvoice, statusHistory: [...(order.statusHistory||[]), { action: `${!order.noInvoice ? 'Marcou' : 'Desmarcou'} Sem Nota Fiscal`, timestamp: new Date().toISOString() }] })} className="rounded border-slate-300 text-amber-500 focus:ring-amber-500 size-4" />
                          <span className={`text-sm font-medium ${order.noInvoice ? 'text-amber-700 dark:text-amber-400' : 'text-slate-600 dark:text-slate-400'}`}>Sem Nota Fiscal</span>
                        </label>
                        {order.noInvoice && (
                          <div className="px-3 space-y-3">
                            {/* Valor e vencimento */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="text-[9px] text-slate-400 uppercase font-bold">Valor (R$)</label>
                                <input type="number" step="0.01" value={noInvoiceValue} onChange={(e) => setNoInvoiceValue(e.target.value)} onBlur={() => { if (noInvoiceValue) onUpdateOrder({ ...order, noInvoiceValue: Number(noInvoiceValue) }); }} placeholder="Ex: 150.00" className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary" />
                              </div>
                              <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                  <label className="text-[9px] text-slate-400 uppercase font-bold">Vencimento</label>
                                  {(order as any).noInvoiceBlingOrderId && (
                                    <button onClick={async () => {
                                      try {
                                        const detRes = await fetch(`/api/bling/get-order-details?id=${(order as any).noInvoiceBlingOrderId}`);
                                        if (!detRes.ok) { toast.error('Erro ao buscar pedido no Bling.'); return; }
                                        const det = await detRes.json();
                                        const parcelas: any[] = det.parcelas || [];
                                        if (parcelas.length > 0) {
                                          const ultima = parcelas[parcelas.length - 1];
                                          if (ultima.dataVencimento && ultima.dataVencimento !== '0000-00-00') {
                                            setNoInvoiceDueDate(ultima.dataVencimento);
                                            setInvoicePaymentDueDate(ultima.dataVencimento);
                                            onUpdateOrder({ ...order, noInvoiceDueDate: ultima.dataVencimento, paymentDueDate: ultima.dataVencimento, statusHistory: [...(order.statusHistory||[]), { action: `Vencimento buscado do Bling: ${ultima.dataVencimento}`, timestamp: new Date().toISOString() }] });
                                            toast.success('Vencimento buscado do Bling!');
                                          } else { toast.error('Parcela sem data de vencimento válida.'); }
                                        } else { toast.error('Pedido Bling sem parcelas.'); }
                                      } catch (e: any) { toast.error('Erro: ' + e.message); }
                                    }} className="text-[9px] font-bold text-primary hover:text-primary/80 flex items-center gap-1">
                                      <RefreshCw className="size-2.5" /> Buscar do Bling
                                    </button>
                                  )}
                                </div>
                                <input type="date" value={noInvoiceDueDate} onChange={(e) => { setNoInvoiceDueDate(e.target.value); setInvoicePaymentDueDate(e.target.value); onUpdateOrder({ ...order, noInvoiceDueDate: e.target.value, paymentDueDate: e.target.value, statusHistory: [...(order.statusHistory||[]), { action: `Data de vencimento definida manualmente: ${e.target.value.split('-').reverse().join('/')}`, timestamp: new Date().toISOString() }] }); }} className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs outline-none focus:border-primary" />
                              </div>
                            </div>
                            {/* Botão Buscar Pedido no Bling */}
                            <div className="flex items-center gap-2">
                              <button onClick={async () => {
                                if (!order.clientName) { toast.error('Pedido sem nome do cliente.'); return; }
                                setIsFetchingBlingOrder(true); setPendingBlingOrder(null); setBlingOrdersList([]);
                                try {
                                  const res = await fetch('/api/bling/get-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientName: order.clientName, document: order.cnpj || order.cpf, orderId: order.id }) });
                                  const data = await res.json();
                                  if (data.found && data.lista && data.lista.length > 0) {
                                    setBlingOrdersList(data.lista);
                                    toast(`${data.lista.length} pedido(s) encontrado(s). Escolha abaixo.`, { icon: '🔍' });
                                  } else { toast.error(data.message || 'Nenhum pedido encontrado no Bling.'); }
                                } catch (e: any) { toast.error('Erro: ' + e.message); }
                                finally { setIsFetchingBlingOrder(false); }
                              }} disabled={isFetchingBlingOrder} className="text-[10px] font-bold text-primary hover:text-primary/80 flex items-center gap-1">
                                {isFetchingBlingOrder ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                                Buscar Pedido no Bling
                              </button>
                              {order.noInvoiceLinked && (
                                <button onClick={() => { onUpdateOrder({ ...order, noInvoiceLinked: false, noInvoiceBlingOrderId: '', statusHistory: [...(order.statusHistory||[]), { action: 'Pedido Bling desvinculado (Sem NF)', timestamp: new Date().toISOString() }] }); setBlingOrdersList([]); setPendingBlingOrder(null); }} className="text-[10px] font-bold text-red-500 hover:text-red-700 flex items-center gap-1">
                                  <X className="size-3" /> Desvincular
                                </button>
                              )}
                            </div>

                            {/* Lista de pedidos para escolha */}
                            {blingOrdersList.length > 0 && (
                              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">{blingOrdersList.length} pedido(s) disponível(is) — escolha o correto:</p>
                                {blingOrdersList.map((p: any) => (
                                  <div key={p.id} className={`p-2.5 rounded-xl border cursor-pointer transition-all ${pendingBlingOrder?.id === p.id ? 'bg-amber-50 dark:bg-amber-900/20 border-amber-400' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-amber-300'}`}
                                    onClick={() => setPendingBlingOrder(p)}>
                                    <div className="flex items-center justify-between">
                                      <div>
                                        <p className="text-xs font-bold text-slate-900 dark:text-white">Pedido #{p.numero}</p>
                                        <p className="text-[10px] text-slate-400">{p.data ? p.data.split('-').reverse().join('/') : '—'}{p.situacao ? ` · ${p.situacao}` : ''}</p>
                                      </div>
                                      <p className="text-xs font-black text-primary">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(p.valor||0)}</p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Card confirmação do pedido selecionado */}
                            {pendingBlingOrder && (
                              <div className="p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl space-y-2">
                                <p className="text-[9px] font-bold text-amber-700 uppercase">Confirmar vinculação do Pedido #{pendingBlingOrder.numero}?</p>
                                <div className="grid grid-cols-2 gap-2">
                                  <div><p className="text-[9px] text-slate-400 uppercase">Número</p><p className="text-xs font-bold select-all">{pendingBlingOrder.numero}</p></div>
                                  <div><p className="text-[9px] text-slate-400 uppercase">Valor</p><p className="text-xs font-bold text-primary">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(pendingBlingOrder.valor||0)}</p></div>
                                  <div><p className="text-[9px] text-slate-400 uppercase">Data</p><p className="text-xs text-slate-600 dark:text-slate-400">{pendingBlingOrder.data ? pendingBlingOrder.data.split('-').reverse().join('/') : '—'}</p></div>
                                  <div><p className="text-[9px] text-slate-400 uppercase">Cliente</p><p className="text-xs text-slate-600 dark:text-slate-400 truncate">{pendingBlingOrder.cliente}</p></div>
                                </div>
                                <div className="flex gap-2">
                                  <button onClick={async () => {
                                    // Verificar lock antes de confirmar
                                    try {
                                      const lockRes = await fetch('/api/check-lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'order', value: String(pendingBlingOrder.id||''), orderId: order.id }) });
                                      const lockData = await lockRes.json();
                                      if (lockData.locked) { toast.error(`Este pedido já está vinculado ao card "${lockData.lockedBy}"`); return; }
                                    } catch (e: any) { toast.error('Erro ao verificar lock: ' + e.message); return; }
                                    // Buscar data de vencimento das parcelas no Bling
                                    let blingDueDate = '';
                                    try {
                                      const detRes = await fetch(`/api/bling/get-order-details?id=${pendingBlingOrder.id}`);
                                      if (detRes.ok) {
                                        const det = await detRes.json();
                                        const parcelas: any[] = det.parcelas || [];
                                        if (parcelas.length > 0) {
                                          const ultima = parcelas[parcelas.length - 1];
                                          if (ultima.dataVencimento && ultima.dataVencimento !== '0000-00-00') blingDueDate = ultima.dataVencimento;
                                        }
                                      }
                                    } catch {}
                                    onUpdateOrder({ ...order, noInvoiceLinked: true, noInvoiceBlingOrderId: String(pendingBlingOrder.id||''), noInvoiceValue: pendingBlingOrder.valor, blingOrderNumero: pendingBlingOrder.numero, ...(blingDueDate ? { noInvoiceDueDate: blingDueDate, paymentDueDate: blingDueDate } : {}), statusHistory: [...(order.statusHistory||[]), { action: 'Pedido Bling vinculado (Sem NF)', details: `Pedido: ${pendingBlingOrder.numero} | Valor: ${pendingBlingOrder.valor}`, timestamp: new Date().toISOString() }] });
                                    setNoInvoiceValue(String(pendingBlingOrder.valor||''));
                                    if (blingDueDate) { setNoInvoiceDueDate(blingDueDate); setInvoicePaymentDueDate(blingDueDate); }
                                    setPendingBlingOrder(null); setBlingOrdersList([]);
                                    toast.success('Pedido vinculado com sucesso!');
                                  }} className="flex-1 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                                    <CheckCircle2 className="size-3" /> Confirmar
                                  </button>
                                  <button onClick={() => { setPendingBlingOrder(null); setBlingOrdersList([]); }} className="flex-1 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-600 text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                                    <X className="size-3" /> Cancelar
                                  </button>
                                </div>
                              </div>
                            )}

                            {order.noInvoiceLinked && !blingOrdersList.length && (
                              <div className="flex items-center gap-2 p-2 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg">
                                <CheckCircle2 className="size-3 text-emerald-600" />
                                <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">Pedido Bling vinculado</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-1">
                      <label className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${order.hasBoleto ? 'bg-emerald-50 border-emerald-200 dark:bg-emerald-900/20 dark:border-emerald-800' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                        <input 
                          type="checkbox"
                          checked={order.hasBoleto}
                          onChange={() => onUpdateOrder({
                            ...order,
                            hasBoleto: !order.hasBoleto,
                            statusHistory: [
                              ...(order.statusHistory || []),
                              {
                                action: `${!order.hasBoleto ? 'Marcou' : 'Desmarcou'} Boleto`,
                                timestamp: new Date().toISOString()
                              }
                            ]
                          })}
                          className="rounded border-slate-300 text-primary focus:ring-primary size-4"
                        />
                        <span className={`text-sm font-medium ${order.hasBoleto ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>Boleto</span>
                      </label>
                      {/* Botão Buscar Boleto — sempre visível */}
                      <div className="flex items-center gap-2 px-3 mt-1">
                        <button
                          onClick={async () => {
                            const cpfCnpj = (order.cnpj || order.cpf || '').replace(/\D/g, '');
                            if (!cpfCnpj) { toast.error('Cliente sem CPF/CNPJ cadastrado'); return; }
                            setIsFetchingBoleto(true);
                            setPendingBoleto(null);
                            setBoletosList([]);
                            try {
                              const res = await fetch(`/api/sicoob/consultar?cpfCnpj=${cpfCnpj}`);
                              const data = await res.json();
                              if (!data.ok || !data.data) { toast.error('Nenhum boleto encontrado'); return; }
                              const boletos: any[] = data.data.resultado || data.data.items || (Array.isArray(data.data) ? data.data : []);
                              if (boletos.length === 0) { toast.error('Nenhum boleto encontrado para este cliente'); return; }
                              // Normalizar NF para match
                              const norm = (v: any) => String(v || '').trim().replace(/^0+/, '') || '0';
                              const nfNorm = norm(order.invoiceNumber);
                              // Match perfeito: seuNumero normalizado + valor igual — ignora Baixados
                              const perfectMatch = boletos.find((b: any) => {
                                const sit = (b.situacaoBoleto || '').toLowerCase();
                                if (sit === 'baixado' || sit === 'cancelado') return false;
                                const nfOk = nfNorm !== '0' && norm(b.seuNumero) === nfNorm;
                                const valOk = order.invoiceValue ? Math.abs((b.valor || 0) - order.invoiceValue) < 0.01 : true;
                                return nfOk && valOk;
                              });
                              const sorted = [...boletos].sort((a: any, b: any) =>
                                new Date(b.dataEmissao || 0).getTime() - new Date(a.dataEmissao || 0).getTime()
                              );
                              if (perfectMatch) {
                                setPendingBoleto(perfectMatch);
                                toast('Boleto encontrado! Confirme os dados para vincular.', { icon: '🔍' });
                              } else {
                                // Sem match perfeito (ou apenas baixados encontrados): mostrar lista completa
                                setBoletosList(sorted);
                                const temBaixado = boletos.some((b: any) => (b.situacaoBoleto || '').toLowerCase() === 'baixado');
                                toast(temBaixado ? 'Boleto original está Baixado. Escolha os novos boletos abaixo.' : 'Nenhum boleto com match exato. Escolha manualmente abaixo.', { icon: '⚠️' });
                              }
                            } catch (e: any) {
                              toast.error('Erro ao buscar boleto: ' + e.message);
                            } finally {
                              setIsFetchingBoleto(false);
                            }
                          }}
                          className="text-[10px] font-bold text-primary hover:text-primary/80 flex items-center gap-1"
                        >
                          {isFetchingBoleto ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
                          Buscar Boleto no Sicoob
                        </button>
                        {(order as any).boletoLinked && (() => {
                          const sitAtual = ((order as any).boletSituacao || '').toLowerCase();
                          const isBaixado = sitAtual === 'baixado' || sitAtual === 'cancelado';
                          return (
                            <>
                              {isBaixado && (
                                <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                                  ⚠ Boleto baixado — desvincule para vincular novos
                                </span>
                              )}
                              <button
                                onClick={() => {
                                  onUpdateOrder({
                                    ...order,
                                    hasBoleto: false,
                                    boletoLinked: false,
                                    boletoNossoNumero: '',
                                    boletos: [],
                                    paymentDueDate: '',
                                    paymentDate: '',
                                    boletSituacao: '',
                                    statusHistory: [...(order.statusHistory || []), { action: 'Boleto desvinculado manualmente', timestamp: new Date().toISOString() }]
                                  } as any);
                                  setBoletoData(null);
                                  setPendingBoleto(null);
                                  setBoletosList([]);
                                }}
                                className={`text-[10px] font-bold flex items-center gap-1 ${isBaixado ? 'text-red-600 hover:text-red-800' : 'text-red-500 hover:text-red-700'}`}
                              >
                                <X className="size-3" /> Desvincular
                              </button>
                            </>
                          );
                        })()}
                      </div>
                      {/* Card de confirmação de boleto com match perfeito */}
                      {pendingBoleto && (
                        <div className="mx-3 mt-2 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl space-y-2">
                          <p className="text-[9px] font-bold text-amber-700 dark:text-amber-400 uppercase">Confirmar vinculação do Boleto?</p>
                          <div className="grid grid-cols-2 gap-2">
                            <div><p className="text-[9px] text-slate-400 uppercase">NF / Seu Número</p><p className="text-xs font-bold text-slate-900 dark:text-white select-all">{pendingBoleto.seuNumero}</p></div>
                            <div><p className="text-[9px] text-slate-400 uppercase">Valor</p><p className="text-xs font-bold text-slate-900 dark:text-white">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(pendingBoleto.valor||0)}</p></div>
                            <div><p className="text-[9px] text-slate-400 uppercase">Emissão</p><p className="text-xs font-bold text-slate-900 dark:text-white">{(pendingBoleto.dataEmissao||'').split('-').reverse().join('/')}</p></div>
                            <div><p className="text-[9px] text-slate-400 uppercase">Vencimento</p><p className="text-xs font-bold text-slate-900 dark:text-white">{(pendingBoleto.dataVencimento||'').split('-').reverse().join('/')}</p></div>
                            <div className="col-span-2"><p className="text-[9px] text-slate-400 uppercase">NossoNumero</p><p className="text-xs text-slate-600 dark:text-slate-400 select-all">{pendingBoleto.nossoNumero}</p></div>
                          </div>
                          <div className="flex gap-2 pt-1">
                            <button onClick={async () => {
                              // Verificar se boleto já está vinculado a outro pedido
                              try {
                                const lockRes = await fetch('/api/check-lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'boleto', value: String(pendingBoleto.nossoNumero||''), orderId: order.id }) });
                                const lockData = await lockRes.json();
                                if (lockData.locked) {
                                  toast.error(`Boleto NF ${pendingBoleto.seuNumero} já está vinculado ao pedido de ${lockData.lockedBy?.clientName || 'outro cliente'}.`);
                                  return;
                                }
                              } catch (e: any) { toast.error('Erro ao verificar lock: ' + e.message); return; }
                              // Adicionar ao array de boletos (suporte a múltiplas parcelas)
              const novoBoleto = { nossoNumero: String(pendingBoleto.nossoNumero||''), seuNumero: String(pendingBoleto.seuNumero||''), valor: pendingBoleto.valor||0, dataEmissao: pendingBoleto.dataEmissao||'', dataVencimento: pendingBoleto.dataVencimento||'', situacao: pendingBoleto.situacaoBoleto||'' };
              const boletosAtuais = (order as any).boletos || [];
              // Não duplicar boleto já vinculado
              const boletosAtualizados = boletosAtuais.find((b: any) => b.nossoNumero === novoBoleto.nossoNumero) ? boletosAtuais : [...boletosAtuais, novoBoleto];
              // Usar paymentDueDate do boleto mais recente (maior vencimento)
              const maiorVencimento = boletosAtualizados.reduce((acc: string, b: any) => b.dataVencimento > acc ? b.dataVencimento : acc, '');
              onUpdateOrder({ ...order, hasBoleto: true, boletoLinked: true,
                boletoNossoNumero: String(pendingBoleto.nossoNumero||''),
                boletos: boletosAtualizados,
                boletSituacao: pendingBoleto.situacaoBoleto||'',
                paymentDueDate: maiorVencimento || pendingBoleto.dataVencimento||'',
                paymentDate: order.paymentDate || pendingBoleto.dataEmissao||'',
                // NÃO sobrescrever invoiceNumber e invoiceValue da NF
                statusHistory: [...(order.statusHistory||[]), { action: 'Boleto vinculado e confirmado', details: `NF: ${pendingBoleto.seuNumero} | NossoNumero: ${pendingBoleto.nossoNumero}`, timestamp: new Date().toISOString() }] } as any);
                              setBoletoData({ nossoNumero: String(pendingBoleto.nossoNumero||''), seuNumero: String(pendingBoleto.seuNumero||''), valor: pendingBoleto.valor||0, dataEmissao: pendingBoleto.dataEmissao||'', dataVencimento: pendingBoleto.dataVencimento||'', situacao: pendingBoleto.situacaoBoleto||'' });
                              setPendingBoleto(null); setBoletosList([]);
                              toast.success('Boleto vinculado com sucesso!');
                            }} className="flex-1 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                              <CheckCircle2 className="size-3" /> Confirmar
                            </button>
                            <button onClick={() => setPendingBoleto(null)} className="flex-1 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 text-[10px] font-bold rounded-lg flex items-center justify-center gap-1">
                              <X className="size-3" /> Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                      {/* Lista de boletos para escolha manual */}
                      {boletosList.length > 0 && !pendingBoleto && (
                        <div className="mx-3 mt-2 space-y-2">
                          <p className="text-[9px] font-bold text-slate-500 uppercase">Escolha o boleto correto:</p>
                          <div className="space-y-1 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                            {boletosList.map((b: any, i: number) => (
                              <button key={i} onClick={() => { setPendingBoleto(b); setBoletosList([]); }}
                                className="w-full text-left p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary hover:bg-primary/5 transition-all">
                                <div className="flex justify-between items-center">
                                  <span className="text-xs font-bold text-slate-900 dark:text-white">NF {b.seuNumero}</span>
                                  <span className="text-xs font-bold text-primary">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(b.valor||0)}</span>
                                </div>
                                <div className="flex gap-3 mt-0.5">
                                  <span className="text-[9px] text-slate-400">Emissão: {(b.dataEmissao||'').split('-').reverse().join('/')}</span>
                                  <span className="text-[9px] text-slate-400">Venc: {(b.dataVencimento||'').split('-').reverse().join('/')}</span>
                                </div>
                              </button>
                            ))}
                          </div>
                          <button onClick={() => setBoletosList([])} className="text-[9px] text-slate-400 hover:text-slate-600 flex items-center gap-1">
                            <X className="size-3" /> Fechar lista
                          </button>
                        </div>
                      )}
                                            {(order.hasBoleto && ((order as any).boletos?.length > 0 || boletoData || order.boletoNossoNumero || order.paymentDueDate)) && (
                        <div className="mt-2 space-y-2">
                          {(order as any).boletos?.length > 0 ? (
                            <>
                              <p className="text-[9px] text-slate-400 font-bold uppercase">
                                {(order as any).boletos.length === 1 ? 'Boleto Vinculado' : `Parcelas Vinculadas (${(order as any).boletos.length} parcelas)`}
                              </p>
                              <div className="space-y-1.5">
                                {(order as any).boletos.map((b: any, i: number) => {
                                  const sit = (b.situacao || '').toUpperCase();
                                  const isPago = sit === 'LIQUIDADO' || sit === 'PAGO';
                                  const cor = isPago ? 'text-emerald-600' : sit === 'VENCIDO' ? 'text-red-500' : 'text-amber-600';
                                  const label = isPago ? (b.paidManually ? 'Pago — PIX' : 'Pago') : sit === 'VENCIDO' ? 'Vencido' : (sit === 'EMABERTO' || sit === 'EM_ABERTO' || sit === 'ENTRADA NORMAL') ? 'A Receber' : b.situacao || '-';
                                  return (
                                    <div key={i} className="p-2.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-700">
                                      <div className="flex items-start gap-2">
                                        <div className="grid grid-cols-2 gap-x-4 gap-y-1 flex-1">
                                          <div><p className="text-[9px] text-slate-400 uppercase">NF / {(order as any).boletos.length > 1 ? `Parcela ${i+1}` : 'Seu Número'}</p><p className="text-xs font-bold text-slate-900 dark:text-white">{b.seuNumero}</p></div>
                                          <div><p className="text-[9px] text-slate-400 uppercase">Valor</p><p className="text-xs font-bold text-primary">{new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(b.valor||0)}</p></div>
                                          <div><p className="text-[9px] text-slate-400 uppercase">Emissão</p><p className="text-xs">{(b.dataEmissao||'').split('-').reverse().join('/')}</p></div>
                                          <div><p className="text-[9px] text-slate-400 uppercase">Vencimento</p><p className="text-xs">{(b.dataVencimento||'').split('-').reverse().join('/')}</p></div>
                                          {isPago ? (<>
                                            <div><p className="text-[9px] text-slate-400 uppercase">Situação</p><p className={cor + ' text-xs font-bold'}>{label}</p></div>
                                            <div><p className="text-[9px] text-slate-400 uppercase">Pago em</p><p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{(b.dataPagamento||b.paymentDate||'').substring(0,10).split('-').reverse().join('/')||'—'}</p></div>
                                          </>) : (
                                            <div className="col-span-2"><p className="text-[9px] text-slate-400 uppercase">Situação</p><p className={cor + ' text-xs font-bold'}>{label}</p></div>
                                          )}
                                        </div>
                                        <div className="flex flex-col gap-1 mt-1 shrink-0">
                                          <button
                                            onClick={async () => {
                                              try {
                                                const res = await fetch('/api/sicoob/atualizar-boleto', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ orderId: order.id, nossoNumero: b.nossoNumero }) });
                                                const data = await res.json();
                                                if (data.ok) toast.success(data.message || 'Atualizado!');
                                                else toast.error('Erro: ' + (data.error || 'Falha'));
                                              } catch (err: any) { toast.error('Erro: ' + err.message); }
                                            }}
                                            className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/20 text-blue-600 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-all"
                                            title="Atualizar situação no Sicoob"
                                          >
                                            <RefreshCw className="size-3" />
                                          </button>
                                          <button
                                            onClick={() => handlePrintBoleto(b.nossoNumero)}
                                            disabled={printingBoletoNossoNumero === b.nossoNumero}
                                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-all disabled:opacity-50"
                                            title="Imprimir 2ª via do boleto no Sicoob"
                                          >
                                            {printingBoletoNossoNumero === b.nossoNumero ? <Loader2 className="size-3 animate-spin" /> : <Printer className="size-3" />}
                                          </button>
                                          {(sit === 'BAIXADO' || sit === 'CANCELADO') && (
                                            <button
                                              onClick={() => {
                                                const boletosRestantes = (order as any).boletos.filter((_: any, j: number) => j !== i);
                                                const novoNossoNumero = boletosRestantes.map((bl: any) => bl.nossoNumero).filter(Boolean).join(',');
                                                const updates: any = {
                                                  boletos: boletosRestantes,
                                                  statusHistory: [...(order.statusHistory||[]), { action: `Parcela ${i+1} baixada/cancelada (NossoNum. ${b.nossoNumero}) removida`, timestamp: new Date().toISOString(), ...(userProfile ? { userId: userProfile.uid, userName: userProfile.email } : {}) }]
                                                };
                                                if (boletosRestantes.length === 0) {
                                                  updates.boletoLinked = false;
                                                  updates.boletoNossoNumero = '';
                                                  updates.hasBoleto = false;
                                                  updates.boletSituacao = '';
                                                } else {
                                                  updates.boletoNossoNumero = novoNossoNumero;
                                                }
                                                onUpdateOrder({ ...order, ...updates } as any);
                                                toast.success('Parcela baixada removida. Vincule os novos boletos.');
                                              }}
                                              className="p-1.5 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/40 transition-all"
                                              title="Remover parcela baixada/cancelada"
                                            >
                                              <Trash2 className="size-3" />
                                            </button>
                                          )}
                                          {b.paidManually ? (
                                            <button
                                              onClick={() => {
                                                const updatedBoletos = (order as any).boletos.map((bl: any, j: number) =>
                                                  j === i ? { ...bl, situacao: 'EM_ABERTO', paidManually: false } : bl
                                                );
                                                onUpdateOrder({ ...order, boletos: updatedBoletos, statusHistory: [...(order.statusHistory||[]), { action: `Baixa manual da Parcela ${i+1} (NF ${b.seuNumero}) desfeita`, timestamp: new Date().toISOString(), ...(userProfile ? { userId: userProfile.uid, userName: userProfile.email } : {}) }] } as any);
                                                toast.success('Baixa desfeita.');
                                              }}
                                              className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-600 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-all"
                                              title="Desfazer baixa manual"
                                            >
                                              <X className="size-3" />
                                            </button>
                                          ) : !isPago && (
                                            <button
                                              onClick={() => {
                                                const updatedBoletos = (order as any).boletos.map((bl: any, j: number) =>
                                                  j === i ? { ...bl, situacao: 'LIQUIDADO', paidManually: true } : bl
                                                );
                                                const allPaid = updatedBoletos.every((bl: any) => { const s = (bl.situacao||'').toLowerCase(); return s === 'liquidado' || s === 'pago'; });
                                                onUpdateOrder({ ...order, boletos: updatedBoletos, ...(allPaid ? { boletSituacao: 'LIQUIDADO', paymentStatus: 'pago' } : {}), statusHistory: [...(order.statusHistory||[]), { action: `Parcela ${i+1} (NF ${b.seuNumero}) baixada manualmente — PIX`, timestamp: new Date().toISOString(), ...(userProfile ? { userId: userProfile.uid, userName: userProfile.email } : {}) }] } as any);
                                                toast.success('Parcela marcada como paga!');
                                              }}
                                              className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-all"
                                              title="Dar baixa manual (PIX)"
                                            >
                                              <CheckCircle2 className="size-3" />
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                                {(() => {
                                  const bols = (order as any).boletos as any[];
                                  const paid = bols.filter((b: any) => { const s = (b.situacao||'').toLowerCase(); return s === 'liquidado' || s === 'pago'; });
                                  if (bols.length <= 1 || paid.length === 0 || paid.length === bols.length) return null;
                                  const outstanding = bols.filter((b: any) => { const s = (b.situacao||'').toLowerCase(); return s !== 'liquidado' && s !== 'pago'; }).reduce((acc: number, b: any) => acc + (b.valor||0), 0);
                                  return (
                                    <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 border-t border-dashed border-slate-200 dark:border-slate-700 pt-1.5">
                                      <span>{paid.length}/{bols.length} parcelas pagas</span>
                                      <span className="font-bold text-amber-600">Restante: {new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(outstanding)}</span>
                                    </div>
                                  );
                                })()}
                              </div>
                            </>
                          ) : (
                            <>
                              <p className="text-[9px] text-slate-400 font-bold uppercase">Dados do Boleto</p>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                                {(boletoData?.seuNumero || order.invoiceNumber) && (
                                  <div>
                                    <p className="text-[9px] text-slate-400 uppercase">NF / Seu Número</p>
                                    <p className="text-xs font-bold text-slate-900 dark:text-white">{boletoData?.seuNumero || order.invoiceNumber}</p>
                                  </div>
                                )}
                                {(boletoData?.valor || order.invoiceValue) && (
                                  <div>
                                    <p className="text-[9px] text-slate-400 uppercase">Valor</p>
                                    <p className="text-xs font-bold text-slate-900 dark:text-white">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(boletoData?.valor || order.invoiceValue || 0)}</p>
                                  </div>
                                )}
                                {(boletoData?.dataEmissao || order.paymentDate) && (
                                  <div>
                                    <p className="text-[9px] text-slate-400 uppercase">Emissão</p>
                                    <p className="text-xs font-bold text-slate-900 dark:text-white">{(boletoData?.dataEmissao || order.paymentDate || '').split('-').reverse().join('/')}</p>
                                  </div>
                                )}
                                {(boletoData?.dataVencimento || order.paymentDueDate) && (
                                  <div>
                                    <p className="text-[9px] text-slate-400 uppercase">Vencimento</p>
                                    <p className="text-xs font-bold text-slate-900 dark:text-white">{(boletoData?.dataVencimento || order.paymentDueDate || '').split('-').reverse().join('/')}</p>
                                  </div>
                                )}
                                {(boletoData?.situacao || (order as any).boletSituacao) && (() => {
                                  const sit = (boletoData?.situacao || (order as any).boletSituacao || '').toUpperCase();
                                  const isPagoSingle = sit === 'LIQUIDADO' || sit === 'PAGO';
                                  const color = isPagoSingle ? 'text-emerald-600' : sit === 'VENCIDO' ? 'text-red-500' : 'text-amber-600';
                                  const label = isPagoSingle ? 'Pago' : sit === 'VENCIDO' ? 'Vencido' : (sit === 'EMABERTO' || sit === 'EM_ABERTO' || sit === 'ENTRADA NORMAL') ? 'A Receber' : boletoData?.situacao || (order as any).boletSituacao || '';
                                  const datePagoStr = order.paymentDate ? order.paymentDate.substring(0, 10).split('-').reverse().join('/') : '';
                                  return isPagoSingle && datePagoStr ? (
                                    <>
                                      <div><p className="text-[9px] text-slate-400 uppercase">Situação</p><p className={color + ' text-xs font-bold'}>{label}</p></div>
                                      <div><p className="text-[9px] text-slate-400 uppercase">Pago em</p><p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{datePagoStr}</p></div>
                                    </>
                                  ) : (
                                    <div className="col-span-2"><p className="text-[9px] text-slate-400 uppercase">Situação</p><p className={color + ' text-xs font-bold'}>{label}</p></div>
                                  );
                                })()}
                              </div>
                            </>
                          )}
                          <div className="space-y-1 mt-1">
                            <p className="text-[9px] text-slate-400 font-bold uppercase text-center">Enviar cobrança via</p>
                            <div className="grid grid-cols-2 gap-2">
                              <a href={(() => { const p = order.phone?.replace(/\D/g, ''); return p ? `https://wa.me/55${p}?text=${encodeURIComponent('Pedido faturado em ' + (boletoData?.dataEmissao || order.paymentDate || '').split('-').reverse().join('/') + ', referente a nota fiscal ' + (boletoData?.seuNumero || order.invoiceNumber || '') + ', no valor de ' + new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(boletoData?.valor||order.invoiceValue||0) + ', vencido em ' + (boletoData?.dataVencimento||order.paymentDueDate||'').split('-').reverse().join('/') + '.')}` : '#'; })()}
                                target="_blank" rel="noopener noreferrer"
                                className="py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 transition-colors text-center">
                                <MessageSquare className="size-3" />
                                <span className="text-[10px]">Pessoal</span>
                                <span className="text-[9px] opacity-75">DDD 31</span>
                              </a>
                              <a href={(() => { const p = order.phone?.replace(/\D/g, ''); return p ? `intent://send?phone=55${p}&text=${encodeURIComponent('Pedido faturado em ' + (boletoData?.dataEmissao || order.paymentDate || '').split('-').reverse().join('/') + ', referente a nota fiscal ' + (boletoData?.seuNumero || order.invoiceNumber || '') + ', no valor de ' + new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(boletoData?.valor||order.invoiceValue||0) + ', vencido em ' + (boletoData?.dataVencimento||order.paymentDueDate||'').split('-').reverse().join('/') + '.')}#Intent;package=com.whatsapp.w4b;scheme=whatsapp;end` : '#'; })()}
                                target="_blank" rel="noopener noreferrer"
                                className="py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex flex-col items-center justify-center gap-0.5 transition-colors text-center">
                                <MessageSquare className="size-3" />
                                <span className="text-[10px]">Business</span>
                                <span className="text-[9px] opacity-75">DDD 11</span>
                              </a>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Pagamento */}
                      <div className="flex flex-col gap-2">
                        <label className={`flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${order.paymentLinked ? 'bg-emerald-50 border-emerald-200 dark:bg-emerald-900/20 dark:border-emerald-800' : 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
                          <input type="checkbox" checked={!!order.paymentLinked} onChange={() => onUpdateOrder({ ...order, paymentLinked: !order.paymentLinked, statusHistory: [...(order.statusHistory||[]), { action: `${!order.paymentLinked ? 'Marcou' : 'Desmarcou'} Pagamento`, timestamp: new Date().toISOString() }] })} className="rounded border-slate-300 text-primary focus:ring-primary size-4" />
                          <span className={`text-sm font-medium ${order.paymentLinked ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>Pagamento</span>
                        </label>
                        {order.paymentLinked && (
                          <div className="px-3 space-y-3">
                            {/* Forma de pagamento */}
                            <div className="space-y-1">
                              <label className="text-[9px] text-slate-400 uppercase font-bold">Forma de Pagamento</label>
                              <div className="grid grid-cols-3 gap-1">
                                {(['pix', 'deposito_amazon', 'deposito_meli', 'deposito_fazendinha', 'deposito_wix'] as const).map((m) => (
                                  <button key={m} onClick={() => { setPaymentMethod(m); onUpdateOrder({ ...order, paymentMethod: m, statusHistory: [...(order.statusHistory||[]), { action: `Definiu forma de pagamento: ${m}`, timestamp: new Date().toISOString() }] }); }}
                                    className={`py-1.5 rounded-lg text-[10px] font-bold border transition-all ${paymentMethod === m ? 'bg-primary text-white border-primary' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-primary'}`}>
                                    {m === 'pix' ? 'PIX' : m === 'deposito_amazon' ? 'Depósito Amazon' : m === 'deposito_meli' ? 'Depósito Meli' : m === 'deposito_fazendinha' ? 'Depósito Fazendinha' : 'Depósito Wix'}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {/* Valor e vencimento */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-1">
                                <label className="text-[9px] text-slate-400 uppercase font-bold">Valor (R$)</label>
                                <p className="text-sm font-bold text-slate-900 dark:text-white">{order.invoiceValue ? new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(order.invoiceValue) : '-'}</p>
                              </div>
                              <div className="space-y-1">
                                <label className="text-[9px] text-slate-400 uppercase font-bold">Vencimento</label>
                                <p className="text-sm font-bold text-slate-900 dark:text-white">{order.paymentDueDate ? order.paymentDueDate.split('-').reverse().join('/') : '-'}</p>
                              </div>
                            </div>
                            {/* Confirmar pagamento */}
                            {order.paymentStatus !== 'pago' && (
                              <div className="space-y-2">
                                <div className="space-y-1">
                                  <label className="text-[9px] text-slate-400 uppercase font-bold">Data do Pagamento</label>
                                  <input
                                    type="date"
                                    value={paymentConfirmDate}
                                    onChange={e => setPaymentConfirmDate(e.target.value)}
                                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs font-bold outline-none focus:border-primary"
                                  />
                                </div>
                                <button
                                  onClick={() => onUpdateOrder({
                                    ...order,
                                    paymentStatus: 'pago',
                                    paymentDate: paymentConfirmDate || new Date().toISOString().split('T')[0],
                                    paymentConfirmedManually: true,
                                    statusHistory: [...(order.statusHistory||[]), {
                                      action: `Pagamento confirmado via ${paymentMethod || order.paymentMethod || 'não informado'}`,
                                      details: `Data: ${(paymentConfirmDate || new Date().toISOString().split('T')[0]).split('-').reverse().join('/')}`,
                                      timestamp: new Date().toISOString()
                                    }]
                                  })}
                                  className="w-full py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all"
                                >
                                  <CheckCircle2 className="size-4" /> Confirmar Pagamento
                                </button>
                              </div>
                            )}
                            {order.paymentStatus === 'pago' && (
                              <div className="flex items-center justify-between gap-2 p-2 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg border border-emerald-200 dark:border-emerald-800">
                                <div className="flex items-center gap-2 min-w-0">
                                  <CheckCircle2 className="size-3 text-emerald-600 shrink-0" />
                                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 truncate">
                                    Confirmado — {order.paymentMethod === 'pix' ? 'PIX' : order.paymentMethod === 'deposito_amazon' ? 'Dep. Amazon' : order.paymentMethod === 'deposito_meli' ? 'Dep. Meli' : order.paymentMethod === 'deposito_fazendinha' ? 'Dep. Fazendinha' : order.paymentMethod === 'deposito_wix' ? 'Dep. Wix' : order.paymentMethod || '—'}
                                    {order.paymentDate ? ` · ${order.paymentDate.split('-').reverse().join('/')}` : ''}
                                  </span>
                                </div>
                                <button
                                  onClick={() => onUpdateOrder({
                                    ...order,
                                    paymentStatus: 'pendente' as any,
                                    paymentDate: '',
                                    paymentLinked: true,
                                    statusHistory: [...(order.statusHistory||[]), { action: 'Confirmação de pagamento cancelada', timestamp: new Date().toISOString() }]
                                  })}
                                  className="text-[9px] font-black text-red-500 hover:text-red-700 uppercase tracking-widest shrink-0 flex items-center gap-1 transition-colors"
                                  title="Cancelar confirmação — pedido voltará para A Receber ou Vencidos"
                                >
                                  <X className="size-3" /> Cancelar
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      </div>
                    </div>
                  </div>

                </section>

              {order.statusHistory && order.statusHistory.length > 0 && (
                <section className="space-y-4 pt-6 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <History className="size-4" /> Histórico do Pedido
                  </h3>
                  <div className="space-y-3 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
                    {order.statusHistory.map((entry, idx) => (
                      <div key={idx} className="flex items-start gap-3">
                        <div className="mt-1.5 size-1.5 rounded-full bg-primary shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                            {entry.action ? entry.action : (
                              <>Alterado para <span className="text-primary">{COLUMNS.find(c => c.id === entry.status)?.title || entry.status}</span></>
                            )}
                          </p>
                          {entry.details && (
                            <p className="text-[10px] text-slate-500 mt-0.5">{entry.details}</p>
                          )}
                          <p className="text-[9px] text-slate-400">
                            {new Date(entry.timestamp).toLocaleString('pt-BR')}
                            {entry.userName && <span className="ml-1 text-slate-400">· {entry.userName}</span>}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Right Column: Products Checklist */}
            <section>
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <Package className="size-4" /> Itens do Pedido
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleAllProducts}
                    className="text-[10px] font-bold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1.5 transition-colors"
                    title={order.products.length > 0 && order.products.every(p => p.checked) ? "Desmarcar todos os produtos" : "Marcar todos os produtos"}
                  >
                    <div className={`size-3.5 rounded-sm border flex items-center justify-center transition-colors ${
                      order.products.length > 0 && order.products.every(p => p.checked)
                        ? 'bg-primary border-primary text-white' 
                        : order.products.some(p => p.checked)
                          ? 'bg-primary border-primary text-white bg-opacity-70'
                          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                    }`}>
                      {order.products.length > 0 && order.products.every(p => p.checked) ? (
                        <Check className="size-2.5" />
                      ) : order.products.some(p => p.checked) ? (
                        <div className="size-1.5 bg-white rounded-sm" />
                      ) : null}
                    </div>
                    <span>{order.products.length > 0 && order.products.every(p => p.checked) ? 'Desmarcar Todos' : 'Marcar Todos'}</span>
                  </button>
                  <span className="text-[10px] font-bold bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded text-slate-500">
                    {order.products.filter(p => p.checked).length} / {order.products.length}
                  </span>
                </div>
              </div>
              <div className="space-y-3">
                {order.products.map((product) => (
                  <div key={product.id} className="relative group">
                    {editingProductId === product.id ? (
                      <div className="p-4 rounded-2xl border border-primary bg-primary/5 space-y-3">
                        <div className="grid grid-cols-4 gap-2">
                          <input 
                            type="number"
                            value={editForm.quantity ?? ''}
                            onChange={(e) => setEditForm({ ...editForm, quantity: parseInt(e.target.value) })}
                            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-sm font-bold"
                            placeholder="Qtd"
                          />
                          <input 
                            type="text"
                            value={editForm.name ?? ''}
                            onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                            className="col-span-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-sm"
                            placeholder="Nome"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input 
                            type="text"
                            value={editForm.weight ?? ''}
                            onChange={(e) => setEditForm({ ...editForm, weight: e.target.value })}
                            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-sm"
                            placeholder="Peso"
                          />
                          <select 
                            value={editForm.grindType ?? 'moído'}
                            onChange={(e) => setEditForm({ ...editForm, grindType: e.target.value as any })}
                            className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-sm"
                          >
                            <option value="moído">Moído</option>
                            <option value="grãos">Grãos</option>
                            <option value="N/A">N/A</option>
                          </select>
                        </div>
                        <input 
                          type="text"
                          value={editForm.productionNotes || ''}
                          onChange={(e) => setEditForm({ ...editForm, productionNotes: e.target.value })}
                          className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-sm italic"
                          placeholder="Notas de produção"
                        />
                        <div className="flex gap-2 justify-end">
                          <button onClick={handleCancelEdit} className="p-2 text-slate-400 hover:text-slate-600 transition-colors">
                            <RotateCcw className="size-4" />
                          </button>
                          <button onClick={handleSaveEdit} className="p-2 bg-primary text-white rounded-lg hover:bg-primary/90 transition-colors">
                            <Check className="size-4" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          className={`flex-1 min-w-0 flex items-center gap-4 p-4 rounded-2xl border transition-all cursor-pointer ${
                            lineShort(order, product) > 0
                              ? 'bg-red-50 border-red-300 dark:bg-red-900/20 dark:border-red-800'
                              : product.checked
                              ? 'bg-emerald-50/50 border-emerald-100 dark:bg-emerald-900/10 dark:border-emerald-900/30'
                              : 'bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800 hover:border-primary/30'
                          }`}
                        >
                          <div className="relative flex items-center justify-center">
                            <input 
                              type="checkbox"
                              checked={product.checked}
                              onChange={() => toggleProduct(product.id)}
                              disabled={['embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'].includes(order.status) && product.checked}
                              className={`rounded-lg border-slate-300 text-primary focus:ring-primary size-6 transition-all ${
                                ['embalagens_prontas', 'caixa_montada', 'enviado', 'entregue'].includes(order.status) && product.checked ? 'opacity-50 cursor-not-allowed' : ''
                              }`}
                            />
                            {product.checked && (
                              <motion.div 
                                initial={{ scale: 0 }}
                                animate={{ scale: 1 }}
                                className="absolute pointer-events-none"
                              >
                                <CheckCircle2 className="size-4 text-white" />
                              </motion.div>
                            )}
                          </div>
                          <div className="flex-1">
                            <p className={`text-sm font-bold transition-all ${product.checked ? 'text-slate-400 line-through' : 'text-slate-800 dark:text-slate-200'}`}>
                              {(() => {
                                // "10x Catuaí 250g moído personalizado" (lib/product-display.ts)
                                const line = productLineParts(product);
                                return (
                                  <>
                                    {product.quantity}x {line.text}
                                    {line.pers && <span className="ml-1 text-amber-600 dark:text-amber-400">personalizado</span>}
                                    {line.notes && (
                                      <span className="ml-2 text-xs text-primary italic font-normal">{line.notes}</span>
                                    )}
                                  </>
                                );
                              })()}
                            </p>
                          </div>
                        </label>

                        <ItemProgress
                          order={order}
                          product={product}
                          onUpdateOrder={onUpdateOrder}
                          userInfo={userProfile ? { userId: userProfile.uid, userName: userProfile.email || undefined } : undefined}
                        />

                        <div className="relative">
                          <button
                            onClick={() => setActiveMenuId(activeMenuId === product.id ? null : product.id)}
                            className="p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors"
                          >
                            <MoreVertical className="size-5" />
                          </button>
                          
                          <AnimatePresence>
                            {activeMenuId === product.id && (
                              <motion.div 
                                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                                animate={{ opacity: 1, scale: 1, y: 0 }}
                                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                                className="absolute right-0 top-full mt-1 w-32 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-100 dark:border-slate-700 overflow-hidden z-[70]"
                              >
                                <button 
                                  onClick={() => handleStartEdit(product)}
                                  className="w-full text-left px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2"
                                >
                                  <Edit2 className="size-3" /> Editar
                                </button>
                                <button 
                                  onClick={() => handleDeleteProduct(product.id)}
                                  className="w-full text-left px-4 py-2 text-xs font-bold text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-2"
                                >
                                  <Trash2 className="size-3" /> Excluir
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                
                <button 
                  onClick={handleAddProduct}
                  className="w-full mt-4 py-3 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl text-slate-400 hover:text-primary hover:border-primary/50 hover:bg-primary/5 transition-all flex items-center justify-center gap-2 text-sm font-bold"
                >
                  <Plus className="size-4" /> Adicionar Produto
                </button>

                {/* Observações do Pedido */}
                <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex justify-between items-center mb-3">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                      <FileText className="size-4" /> Observações do Pedido
                    </h3>
                    <button 
                      onClick={() => {
                        setEditedObservations('');
                        onUpdateOrder({ ...order, observations: '' });
                      }}
                      className="text-[10px] font-bold text-red-500 hover:text-red-600 flex items-center gap-1 transition-colors"
                    >
                      <Trash2 className="size-3" /> Limpar
                    </button>
                  </div>
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700/50 focus-within:border-primary/50 transition-all">
                    <DraftInput 
                      multiline
                      value={order.observations || ''}
                      onCommit={(v) => onUpdateOrder({ ...order, observations: v })}
                      placeholder="Adicione observações importantes sobre este pedido..."
                      className="w-full h-32 bg-transparent text-sm text-slate-700 dark:text-slate-300 leading-relaxed italic outline-none resize-none custom-scrollbar"
                    />
                  </div>
                </div>
              </div>
                <section className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-6 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-4">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                      <Package className="size-4" /> Dimensões da Caixa (cm)
                    </h3>
                    <div className="grid grid-cols-4 gap-4">
                      <div className="space-y-1">
                        <p className="text-[10px] text-slate-400 uppercase font-bold">Largura</p>
                        <DraftInput 
                          type="number"
                          value={order.boxDimensions?.width || suggestedBox.w}
                          onCommit={(v) => onUpdateOrder({ ...order, boxDimensions: { ... (order.boxDimensions || { width: suggestedBox.w, height: suggestedBox.h, length: suggestedBox.l }), width: parseInt(v) || 0 } })}
                          className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl py-2 px-3 outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] text-slate-400 uppercase font-bold">Altura</p>
                        <DraftInput 
                          type="number"
                          value={order.boxDimensions?.height || suggestedBox.h}
                          onCommit={(v) => onUpdateOrder({ ...order, boxDimensions: { ... (order.boxDimensions || { width: suggestedBox.w, height: suggestedBox.h, length: suggestedBox.l }), height: parseInt(v) || 0 } })}
                          className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl py-2 px-3 outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] text-slate-400 uppercase font-bold">Comprimento</p>
                        <DraftInput 
                          type="number"
                          value={order.boxDimensions?.length || suggestedBox.l}
                          onCommit={(v) => onUpdateOrder({ ...order, boxDimensions: { ... (order.boxDimensions || { width: suggestedBox.w, height: suggestedBox.h, length: suggestedBox.l }), length: parseInt(v) || 0 } })}
                          className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl py-2 px-3 outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] text-slate-400 uppercase font-bold">Peso (g)</p>
                        <DraftInput 
                          type="number"
                          value={order.boxWeight || totalWeightG}
                          onCommit={(v) => onUpdateOrder({ ...order, boxWeight: parseInt(v) || 0 })}
                          className="w-full text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl py-2 px-3 outline-none focus:ring-2 focus:ring-primary/20"
                        />
                      </div>
                    </div>
                  </div>
                </section>
                <section className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-6 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                        <Truck className="size-4" /> {order.status === 'entregue' ? 'Informações de Entrega' : 'Rastreamento em Tempo Real'}
                      </h3>
                      {order.status === 'enviado' && (
                        <button 
                          onClick={handleSyncTracking}
                          disabled={isSyncingTracking || !order.trackingNumber}
                          className="flex items-center gap-2 text-[10px] font-bold text-primary hover:text-primary/80 disabled:opacity-50"
                        >
                          <RefreshCw className={`size-3 ${isSyncingTracking ? 'animate-spin' : ''}`} />
                          Sincronizar Agora
                        </button>
                      )}
                    </div>

                    {order.status === 'entregue' && (
                      <div className="p-4 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800 rounded-xl flex items-center gap-3">
                        <div className="size-10 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                          <CheckCircle2 className="size-6" />
                        </div>
                        <div className="flex-1">
                          <p className="text-sm font-bold text-emerald-900 dark:text-emerald-400">Pedido Entregue</p>
                          {order.deliveryDate ? (
                            <p className="text-xs text-emerald-700 dark:text-emerald-500">
                              Entregue em: {new Date(order.deliveryDate).toLocaleString('pt-BR')}
                            </p>
                          ) : (
                            <p className="text-xs text-emerald-700 dark:text-emerald-500 italic">Data de entrega não registrada.</p>
                          )}
                        </div>
                        <div className="shrink-0 flex items-center gap-2">
                          <input 
                            type="date"
                            className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs rounded-lg px-2 py-1 outline-none focus:ring-1 focus:ring-emerald-500"
                            onChange={(e) => {
                              if (e.target.value) {
                                const [y,m,d] = e.target.value.split('-'); const newDate = new Date(parseInt(y), parseInt(m)-1, parseInt(d), 12, 0, 0).toISOString();
                                onUpdateOrder({
                                  ...order, 
                                  deliveryDate: newDate,
                                  statusHistory: [
                                    ...(order.statusHistory || []),
                                    {
                                      action: `Definiu data de entrega manualmente para ${new Date(newDate).toLocaleDateString('pt-BR')}`,
                                      timestamp: new Date().toISOString()
                                    }
                                  ]
                                });
                              }
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {!order.trackingNumber ? (
                      <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800 rounded-xl">
                        <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                          Código de rastreio não informado. Adicione o código para monitorar o envio.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-700">
                          <div>
                            <p className="text-[10px] text-slate-400 uppercase font-bold mb-1">Status Atual</p>
                            <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                              {order.trackingStatus || 'Aguardando sincronização...'}
                              {order.deliveryDate && <CheckCircle2 className="size-4 text-emerald-500" />}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-slate-400 uppercase font-bold mb-1">Código</p>
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-mono font-bold text-slate-900 dark:text-white">{order.trackingNumber}</p>
                              <a 
                                href={getTrackingLink(order.carrier, order.trackingNumber)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded text-primary"
                                title="Abrir rastreio"
                              >
                                <ExternalLink className="size-3" />
                              </a>
                              <div className="relative">
                                <button
                                  onClick={() => {
                                    if (!order.phone) {
                                      toast.error('Telefone do cliente não cadastrado. Edite o cliente e adicione o telefone.');
                                      return;
                                    }
                                    setShowWhatsAppMenu(prev => !prev);
                                  }}
                                  className="p-1 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded text-emerald-500"
                                  title="Enviar rastreio por WhatsApp"
                                >
                                  <MessageCircle className="size-3" />
                                </button>
                                {showWhatsAppMenu && order.phone && (
                                  <div className="absolute right-0 top-6 z-50 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-2 flex flex-col gap-1 min-w-[140px]">
                                    <p className="text-[9px] font-black text-slate-400 uppercase px-2 pb-1">Enviar de:</p>
                                    <a
                                      href={getWhatsAppTrackingLink(order.carrier, order.trackingNumber, order.phone, 'pessoal')!}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={() => setShowWhatsAppMenu(false)}
                                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 text-xs font-bold"
                                    >
                                      <MessageCircle className="size-3" /> Pessoal
                                    </a>
                                    <a
                                      href={getWhatsAppTrackingLink(order.carrier, order.trackingNumber, order.phone, 'business')!}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={() => setShowWhatsAppMenu(false)}
                                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-600 dark:text-blue-400 text-xs font-bold"
                                    >
                                      <MessageCircle className="size-3" /> Business
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        {order.trackingHistory && order.trackingHistory.length > 0 && (
                          <div className="space-y-3">
                            <p className="text-[10px] text-slate-400 uppercase font-bold">Histórico de Movimentação</p>
                            <div className="space-y-3 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                              {order.trackingHistory.map((step, idx) => (
                                <div key={idx} className="flex gap-3 relative">
                                  {idx !== order.trackingHistory!.length - 1 && (
                                    <div className="absolute left-[7px] top-4 bottom-0 w-px bg-slate-200 dark:bg-slate-700" />
                                  )}
                                  <div className={`size-4 rounded-full border-2 bg-white dark:bg-slate-900 z-10 shrink-0 mt-1 ${idx === 0 ? 'border-primary' : 'border-slate-300 dark:border-slate-600'}`} />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <p className={`text-xs font-bold ${idx === 0 ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}>
                                        {step.status}
                                      </p>
                                      <p className="text-[9px] text-slate-400 shrink-0">
                                        {(() => {
                                          const raw = step.date;
                                          if (!raw) return '—';
                                          const s = typeof raw === 'object' && (raw as any).date ? (raw as any).date : raw;
                                          const d = new Date(typeof s === 'string' ? s.replace(' ', 'T') : '');
                                          return isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                                        })()}
                                      </p>
                                    </div>
                                    <p className="text-[10px] text-slate-400 leading-tight mt-0.5">
                                      {step.message}
                                      {step.location && <span className="block italic opacity-80">{step.location}</span>}
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        
                        {order.lastTrackingUpdate && (
                          <p className="text-[9px] text-slate-400 italic text-center">
                            Última atualização: {new Date(order.lastTrackingUpdate).toLocaleString('pt-BR')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              <section className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-6 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-6">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                          <Truck className="size-4" /> Frete e Envio
                        </h3>
                        <button 
                          onClick={() => setIsReviewModalOpen(true)}
                          disabled={isQuoting}
                          className="px-6 py-3 bg-primary text-white text-sm font-bold rounded-xl hover:bg-primary/90 transition-all shadow-xl shadow-primary/30 flex items-center gap-2 disabled:opacity-50 transform hover:scale-[1.02] active:scale-[0.98]"
                        >
                          {isQuoting ? <Loader2 className="size-4 animate-spin" /> : <Calculator className="size-4" />}
                          {order.shippingQuote ? 'Recalcular Cotação' : 'Adicionar ao Carrinho'}
                        </button>
                      </div>

                      <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Remetente</label>
                            <select 
                              value={originType}
                              onChange={(e) => setOriginType(e.target.value as 'BH' | 'CRV')}
                              className="w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 rounded-xl py-3 px-4 focus:ring-primary focus:border-primary outline-none transition-all text-sm"
                            >
                              <option value="CRV">Remetente CRV</option>
                              <option value="BH">Remetente BH</option>
                            </select>
                          </div>
                          <div className="space-y-2">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Transportadora Preferencial</label>
                            <select 
                              value={order.carrier || ''}
                              onChange={(e) => onUpdateOrder({
                                ...order,
                                carrier: e.target.value,
                                statusHistory: [
                                  ...(order.statusHistory || []),
                                  {
                                    action: `Alterou transportadora preferencial para: ${e.target.value || 'Nenhuma'}`,
                                    timestamp: new Date().toISOString()
                                  }
                                ]
                              })}
                              className="w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 rounded-xl py-3 px-4 focus:ring-primary focus:border-primary outline-none transition-all text-sm"
                            >
                              <option value="">Selecionar Manualmente...</option>
                              {CARRIERS.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>


                    {quoteError && (
                      <p className="text-xs text-red-500 font-medium bg-red-50 dark:bg-red-900/20 p-3 rounded-xl border border-red-100 dark:border-red-800/50">
                        {quoteError}
                      </p>
                    )}
                  </div>
                </section>

              <section className="space-y-4">
                  <div className="bg-slate-50 dark:bg-slate-800/50 p-6 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-6">
                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                        <Truck className="size-4" /> Informações de Envio
                      </h3>
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Transportadora</label>
                          <select 
                            value={order.carrier || ''}
                            onChange={(e) => onUpdateOrder({
                              ...order,
                              carrier: e.target.value,
                              statusHistory: [
                                ...(order.statusHistory || []),
                                {
                                  action: `Alterou transportadora para: ${e.target.value || 'Nenhuma'}`,
                                  timestamp: new Date().toISOString()
                                }
                              ]
                            })}
                            className="w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 rounded-xl py-3 px-4 focus:ring-primary focus:border-primary outline-none transition-all text-sm"
                          >
                            <option value="">Selecionar Manualmente...</option>
                            {CARRIERS.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Código de Rastreio</label>
                          <div className="flex gap-2">
                            <DraftInput 
                              type="text"
                              value={order.trackingNumber || ''}
                              onCommit={(v) => onUpdateOrder({
                                ...order,
                                trackingNumber: v,
                                statusHistory: [
                                  ...(order.statusHistory || []),
                                  {
                                    action: `Alterou código de rastreio para: ${v || 'Vazio'}`,
                                    timestamp: new Date().toISOString()
                                  }
                                ]
                              })}
                              placeholder="Ex: BR123456789"
                              className="w-full bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 rounded-xl py-3 px-4 focus:ring-primary focus:border-primary outline-none transition-all text-sm"
                            />
                            {order.trackingNumber && (
                              <a 
                                href={getTrackingLink(order.carrier, order.trackingNumber)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center bg-primary text-white rounded-xl px-4 hover:bg-primary/90 transition-colors"
                                title="Rastrear no site da transportadora"
                              >
                                <ExternalLink className="size-5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

              {order.carrier && (
                <section className="space-y-4">
                  <div>
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                      <Truck className="size-4" /> Transportadora
                    </h3>
                    <span className={`text-[10px] font-bold px-3 py-1.5 rounded-lg uppercase tracking-wider border inline-block ${getCarrierColor(order.carrier)}`}>
                      {order.carrier}
                    </span>
                  </div>
                  {order.trackingNumber && (
                    <div>
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                        <Hash className="size-4" /> Código de Rastreio
                      </h3>
                      <div className="flex gap-2">
                        <p className="flex-1 text-sm font-mono text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-700/50 select-all">
                          {order.trackingNumber}
                        </p>
                        <a 
                          href={getTrackingLink(order.carrier, order.trackingNumber)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center bg-primary text-white rounded-xl px-4 hover:bg-primary/90 transition-colors"
                          title="Rastrear no site da transportadora"
                        >
                          <ExternalLink className="size-5" />
                        </a>
                      </div>
                    </div>
                  )}
                </section>
              )}

            </section>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-6 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-400 uppercase">Status Atual:</span>
            <span className={`${COLUMNS.find(c => c.id === order.status)?.color || 'bg-slate-200'} text-white px-3 py-1 rounded-full text-[10px] font-bold uppercase shadow-sm`}>
              {COLUMNS.find(c => c.id === order.status)?.title}
            </span>
          </div>

          <ShippingDataReviewModal
            key={`review-modal-${order.id}-${isReviewModalOpen}`}
            isOpen={isReviewModalOpen}
            onClose={() => setIsReviewModalOpen(false)}
            order={order}
            onConfirm={handleConfirmCarrierData}
          />

          <ShippingQuoteModal
            isOpen={isQuoteModalOpen}
            onClose={() => setIsQuoteModalOpen(false)}
            quotes={order.shippingQuote || []}
            onSelect={handleSelectQuote}
            isQuoting={isQuoting}
            selectedQuote={order.selectedShippingOption}
            onGenerateLabel={handleGenerateLabel}
            isGeneratingLabel={isGeneratingLabel}
            withInsurance={withInsurance}
            onSetInsurance={handleSetInsurance}
          />

          <LabelGenerationModal
            isOpen={isLabelModalOpen}
            onClose={() => setIsLabelModalOpen(false)}
            quote={selectedQuote}
            onGenerate={handleGenerateLabel}
            isGenerating={isGeneratingLabel}
            order={order}
            onUpdateOrder={onUpdateOrder}
          />

          <div className="flex gap-2 relative">
            <button
              onClick={handleCreateBlingOrder}
              disabled={isCreatingBlingOrder || !!order.blingOrderId}
              className={`px-6 py-3 border rounded-xl text-sm font-bold transition-all flex items-center gap-2 shadow-sm ${
                order.blingOrderId 
                  ? 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400 cursor-not-allowed hidden md:flex'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {isCreatingBlingOrder ? <Loader2 className="size-4 animate-spin" /> : order.blingOrderId ? <CheckCircle2 className="size-4 text-emerald-500" /> : <RefreshCw className="size-4" />}
              {order.blingOrderId ? 'Enviado pro Bling' : 'Enviar para o Bling'}
            </button>

            <button
              onClick={() => {
                const venc = new Date();
                venc.setDate(venc.getDate() + 30);
                setBoletoForm({
                  valor: order.invoiceValue ? String(order.invoiceValue) : '',
                  dataVencimento: venc.toISOString().split('T')[0],
                  parcelas: [],
                  isParceled: false,
                  dataEmissao: new Date().toISOString().split('T')[0],
                });
                setShowBoletoModal(true);
              }}
              className="px-6 py-3 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-all flex items-center gap-2 shadow-sm"
            >
              <Landmark className="size-4" />
              Emitir Boleto
            </button>

            {hasNextOrder && onNextOrder && (
              <button
                onClick={onNextOrder}
                className="px-6 py-3 rounded-xl text-sm font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 transition-all flex items-center gap-2 shadow-sm border border-slate-200 dark:border-slate-700"
                title="Ir para o próximo pedido sem alterar a fase deste"
              >
                Pular para o Próximo
                <FastForward className="size-4" />
              </button>
            )}

            {nextPhase && (
              <button
                onClick={handleAdvanceAndNext}
                disabled={!isReadyToMove}
                className={`px-6 py-3 rounded-xl text-sm font-bold text-white transition-all flex items-center gap-2 shadow-lg ${
                  !isReadyToMove 
                    ? 'bg-slate-400 cursor-not-allowed shadow-none' 
                    : 'bg-primary hover:bg-primary/90 shadow-primary/20'
                }`}
              >
                {hasNextOrder ? 'Avançar e Próximo' : 'Avançar e Fechar'}
                <ChevronRight className="size-4" />
              </button>
            )}
            <div className="flex rounded-xl overflow-hidden shadow-lg shadow-primary/20">
              <button 
                onClick={() => {
                  if (order.status === 'entregue') {
                    onArchiveOrder(order.id);
                    onClose();
                  } else {
                    setIsDropdownOpen(!isDropdownOpen);
                  }
                }}
                className={`px-6 py-3 text-sm font-bold text-white transition-all flex items-center gap-2 ${
                  !isReadyToMove && order.status !== 'entregue'
                    ? 'bg-slate-400 cursor-not-allowed' 
                    : order.status === 'entregue'
                      ? 'bg-emerald-500 hover:bg-emerald-600'
                      : 'bg-primary hover:bg-primary/90'
                }`}
              >
                {order.status === 'entregue' ? 'Finalizado' : `Avançar para: ${nextPhase?.title || '...'}`}
                <ChevronDown className={`size-4 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              
              {nextPhase && (
                <button 
                  onClick={handleAdvance}
                  disabled={!isReadyToMove}
                  title={`Ir para ${nextPhase.title}`}
                  className={`px-6 py-3 border-l border-white/20 transition-all ${
                    !isReadyToMove 
                      ? 'bg-slate-400 cursor-not-allowed' 
                      : 'bg-primary hover:bg-primary/90'
                  }`}
                >
                  <ChevronRight className="size-6 text-white" />
                </button>
              )}
            </div>

            <AnimatePresence>
              {isDropdownOpen && (
                <motion.div 
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: -8, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  className="absolute bottom-full right-0 mb-2 w-56 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-100 dark:border-slate-700 overflow-hidden z-[60]"
                >
                  <div className="p-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase p-2 tracking-widest">Mudar para fase:</p>
                    {COLUMNS.map((col) => (
                      <button
                        key={col.id}
                        onClick={() => handleStatusChange(col.id)}
                        className={`w-full text-left px-4 py-2.5 rounded-xl text-xs font-bold transition-colors flex items-center justify-between group ${
                          order.status === col.id 
                            ? 'bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-white' 
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <div className={`size-2 rounded-full ${col.color}`} />
                          {col.title}
                        </div>
                        {order.status === col.id && <CheckCircle2 className="size-3 text-emerald-500" />}
                        {nextPhase?.id === col.id && <ChevronRight className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />}
                      </button>
                    ))}
                    <div className="h-px bg-slate-100 dark:bg-slate-700 my-2" />
                    <button
                      onClick={() => {
                        toast((t) => (
                          <div className="flex flex-col gap-3">
                            <p className="text-sm font-medium">Deseja arquivar este pedido?</p>
                            <div className="flex gap-2 justify-end">
                              <button 
                                onClick={() => toast.dismiss(t.id)}
                                className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200"
                              >
                                Cancelar
                              </button>
                              <button 
                                onClick={() => {
                                  toast.dismiss(t.id);
                                  onArchiveOrder(order.id);
                                  onClose();
                                }}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-amber-500 rounded-md hover:bg-amber-600"
                              >
                                Arquivar
                              </button>
                            </div>
                          </div>
                        ), { duration: Infinity });
                      }}
                      className="w-full text-left px-4 py-2.5 rounded-xl text-xs font-bold text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20 transition-colors flex items-center gap-2"
                    >
                      <Package className="size-3" /> Arquivar Pedido
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>

      {/* Bling Search Results Modal */}
      <AnimatePresence>
        {showBlingResults && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800"
            >
              <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/50">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Clientes no Bling</h3>
                  <p className="text-xs text-slate-500">Selecione o cliente para preencher os dados</p>
                </div>
                <button onClick={() => setShowBlingResults(false)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors">
                  <X className="size-5 text-slate-500" />
                </button>
              </div>
              
              <div className="max-h-[400px] overflow-y-auto p-2 custom-scrollbar">
                {blingSearchResults.map((customer) => (
                  <button
                    key={customer.id}
                    onClick={() => handleSelectBlingCustomer(customer)}
                    className="w-full p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800 rounded-2xl transition-all border border-transparent hover:border-slate-200 dark:hover:border-slate-700 group"
                  >
                    <div className="flex items-start gap-3">
                      <div className="p-2 bg-primary/10 rounded-xl group-hover:bg-primary/20 transition-colors">
                        <User className="size-5 text-primary" />
                      </div>
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white group-hover:text-primary transition-colors">
                          {customer.fantasia && customer.fantasia !== customer.nome ? (
                            <>
                              <span className="text-primary">{customer.fantasia}</span>
                              <span className="text-xs text-slate-400 font-normal ml-2">({customer.nome})</span>
                            </>
                          ) : (
                            customer.nome
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1 mt-1">
                          {customer.numeroDocumento && (
                            <span className="flex items-center gap-1">
                              <Hash className="size-3" /> {customer.numeroDocumento}
                            </span>
                          )}
                          {(customer.celular || customer.telefone) && (
                            <span className="flex items-center gap-1">
                              <User className="size-3" /> {customer.celular || customer.telefone}
                            </span>
                          )}
                        </div>
                        {customer.endereco && (
                          <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-1">
                            <MapPin className="size-3" />
                            {customer.endereco.municipio} - {customer.endereco.uf}
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
              
              <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800">
                <button 
                  onClick={() => setShowBlingResults(false)}
                  className="w-full py-3 text-sm font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
    </>
  );
}
