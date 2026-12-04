export type UserRole = 'admin' | 'user' | 'gestor_trafego' | 'gestor_vendas' | 'operador';

export interface UserPermissions {
  crm_read: boolean;
  crm_edit: boolean;
  crm_create: boolean;
  crm_delete: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  role: UserRole;
  permissions?: UserPermissions;
}

export type LeadOrigin = 'landing_page' | 'munddi' | 'manual';
export type LeadTemperature = 'gelado' | 'morno' | 'quente';

export interface LeadHistory {
  id?: string;
  status: string;
  timestamp: string;
  note?: string;
}

export interface Lead {
  id: string;
  nome: string;
  companyName?: string;
  responsibleName?: string;
  cnpj?: string;
  address?: string;
  addressDetails?: {
    street: string;
    number: string;
    complement: string;
    district: string;
    city: string;
    state: string;
    zip: string;
  };
  whatsapp?: string;
  email?: string;
  finalidade?: 'consumo' | 'revenda';
  origem: LeadOrigin;
  utm?: {
    source?: string;
    medium?: string;
    campaign?: string;
    term?: string;
    content?: string;
  };
  status: string;
  temperature?: LeadTemperature;
  notas?: string;
  sampleType?: 'em grãos' | 'moído' | 'amostra mista';
  sampleSentAt?: string;
  shippingDate?: string;
  trackingStatus?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
  lastContactAt?: string;
  history: LeadHistory[];
  activeActions?: string[];
}

export interface CRMStats {
  totalLeads: number;
  leadsByStatus: Record<string, number>;
  leadsByOrigin: Record<string, number>;
  conversionRate: number;
  totalSalesValue: number;
  totalOrdersCount: number;
  formSubmissions: number;
  comparison?: {
    leadsChange: number;
    salesValueChange: number;
    ordersCountChange: number;
  };
}

export interface AnalyticsStats {
  sessions: number;
  sessionsChange: number;
  newVisitors: number;
  returningVisitors: number;
  newVisitorsPercent: number;
  returningVisitorsPercent: number;
  sessionsByDevice: {
    mobile: number;
    desktop: number;
    tablet: number;
  };
  sessionsByChannel: {
    organic: number;
    direct: number;
    other: number;
  };
  dailySessions: {
    date: string;
    sessions: number;
  }[];
}

export type OrderStatus = 'pedidos' | 'embalagens_separadas' | 'embalagens_prontas' | 'caixa_montada' | 'enviado' | 'entregue';

export type OrderOrigin = 'whatsapp' | 'Wix' | 'Amazon' | 'Meli' | 'CRM' | 'Whatsapp PF';

export interface ProductItem {
  id: string;
  quantity: number;
  name: string;
  weight: string;
  grindType: 'moído' | 'grãos' | 'N/A';
  productionNotes?: string;
  // Em Pedidos/Emb. Separadas, `checked` é derivado destes contadores (ver lib/production.ts).
  // Em Emb. Prontas, `checked` = "já colocado na caixa".
  checked: boolean;
  separatedQty?: number;
  producedQty?: number;
  // Embalagens que este item perdeu (retirada da prateleira / ajuste de contagem) e ainda não
  // foram repostas — o item fica vermelho até completar de novo.
  shortQty?: number;
  // Unidades cujo café veio do Estoque (pacotes com zíper guardados da torra) — já têm café,
  // então não entram no Planejamento de Torra. Sempre ≤ separatedQty + producedQty.
  stockQty?: number;
  blingSku?: string;
  blingId?: number;
}

export interface Order {
  id: string;
  clientName: string;
  contactName?: string;
  tradeName?: string;
  cnpj?: string;
  cpf?: string;
  phone?: string;
  email?: string;
  address?: string;
  number?: string;
  complement?: string;
  addressDetails?: {
    street: string;
    number: string;
    complement: string;
    district: string;
    city: string;
    state: string;
    zip: string;
    warning?: string;
  };
  products: ProductItem[];
  status: OrderStatus;
  carrier?: string;
  shippingProvider?: 'melhorenvio' | 'correios' | 'superfrete';
  shipmentId?: string;
  frenetServiceCode?: string; // necessário pro rastreio da Frenet (ex: JadLog) — ver trackFrenet() em app/api/shipping/track/route.ts
  labelUrl?: string;
  trackingNumber?: string;
  blingOrderId?: number;
  blingOrderNumero?: number;
  hasInvoice: boolean;
  invoiceLinked?: boolean;
  boletoLinked?: boolean;
  boletSituacao?: string;
  hasBoleto: boolean;
  hasOrderDocument: boolean;
  createdAt: string;
  archived?: boolean;
  archivedAt?: string;
  isSample?: boolean;
  origin?: OrderOrigin;
  originType?: 'BH' | 'CRV';
  shippingQuote?: ShippingOption[];
  selectedShippingOption?: ShippingOption;
  boxDimensions?: {
    width: number;
    height: number;
    length: number;
  };
  boxWeight?: number;
  observations?: string;
  whatsappText?: string;
  paymentCondition?: 'A vista' | '15 dias' | '21 dias' | '30 dias' | '2x';
  insuranceValue?: string;
  invoiceKey?: string;
  invoiceNumber?: string;
  boletoNossoNumero?: string;
  boletos?: { nossoNumero: string; seuNumero: string; valor: number; dataEmissao: string; dataVencimento: string; situacao: string; }[];
  invoiceValue?: number;
  paymentMethod?: 'boleto' | 'pix' | 'deposito_amazon' | 'deposito_meli' | 'deposito_fazendinha' | 'deposito_wix' | 'transferencia' | 'dinheiro' | 'cartao';
  noInvoice?: boolean;
  noInvoiceLinked?: boolean;
  noInvoiceValue?: number;
  noInvoiceDueDate?: string;
  noInvoiceBlingOrderId?: string;
  paymentLinked?: boolean;
  paymentConfirmedManually?: boolean;
  paymentStatus?: 'pendente' | 'pago' | 'vencido';
  paymentDate?: string;
  paymentDueDate?: string;
  productDescription?: string;
  trackingStatus?: string;
  tags?: string[];
  trackingHistory?: {
    status: string;
    message: string;
    date: string;
    location?: string;
  }[];
  deliveryDate?: string;
  lastTrackingUpdate?: string;
  statusHistory?: {
    status?: OrderStatus;
    action?: string;
    details?: string;
    timestamp: string;
    userId?: string;
    userName?: string;
  }[];
  lastRecurrenceContact?: string;
  lastRecurrenceApproach?: string;
  recurrenceApproachChannel?: 'pessoal' | 'business';
  recurrenceRemoved?: boolean;
  shelfRemovals?: Array<{
    productName: string;
    weight: string;
    grindType?: string;
    qty: number;
    timestamp: string;
  }>;
  isDeleted?: boolean;
  deletedAt?: string;
  // Data-limite de envio (YYYY-MM-DD) — exibida como "Enviar hoje"/"Enviar amanhã"
  shipBy?: string | null;
  // 'dia' = Enviar hoje/amanhã; 'semana' = Esta semana/Próxima semana (shipBy = domingo da semana)
  shipByMode?: 'dia' | 'semana' | null;
}

export interface ShippingOption {
  id: string | number;
  provider?: string;
  name: string;
  price: number;
  currency: string;
  delivery_time: number;
  company: {
    id: number;
    name: string;
    picture: string;
  };
  error?: string;
}

export interface AuthorizedEmail {
  id: string;
  email: string;
  role: UserRole;
  permissions?: UserPermissions;
  createdAt: string;
}

export interface DashboardStats {
  totalKg: number;
  totalUnits: number;
  totalClients: number;
}