import { NextResponse } from 'next/server';

const FRENET_TOKEN = process.env.FRENET_TOKEN;
const FRENET_PARTNER_TOKEN = process.env.FRENET_PARTNER_TOKEN;
const FRENET_LEGACY_URL = 'https://api.frenet.com.br';
const FRENET_WHITELABEL_URL = (process.env.FRENET_ORDERS_URL || 'https://whitelabel.apifrenet.com.br/v1').replace(/\/$/, '');

// Cache por 5 min
const cache = new Map<string, { data: any; expiresAt: number }>();

// Cotação exibida na tela. Usa a MESMA API da emissão (whitelabel POST /v1/quotes), então o
// preço mostrado é o cobrado — e o mesmo do painel da Frenet. A API legada
// (api.frenet.com.br/shipping/quote) é a cotação de "loja virtual": soma um acréscimo fixo
// configurado na conta (R$ 3,00 em 2026-12) e cobra seguro sobre o valor declarado, ficando
// sempre mais cara que o preço real. Ela só é usada como reserva se a whitelabel falhar.

const pick = (obj: any, ...keys: string[]) => {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
};

// "SEDEX" → "Sedex", "Frenet Jadlog.Package" → "Jadlog Package" (mesmo formato da API legada,
// porque o nome compõe Order.carrier, ex: "Frenet - Correios - Sedex")
function friendlyServiceName(name: string): string {
  const clean = String(name || '').replace(/^Frenet\s+/i, '').replace(/\./g, ' ').trim();
  return clean === 'SEDEX' ? 'Sedex' : clean;
}

type QuoteInput = { originCep: string; destCep: string; weightKg: number; height: number; width: number; length: number; invoiceValue: number };

async function quoteWhitelabel(q: QuoteInput) {
  if (!FRENET_TOKEN || !FRENET_PARTNER_TOKEN) return null;
  try {
    const response = await fetch(`${FRENET_WHITELABEL_URL}/quotes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'token': FRENET_TOKEN,
        'x-partner-token': FRENET_PARTNER_TOKEN
      },
      body: JSON.stringify({
        SenderZipCode: q.originCep,
        RecipientZipCode: q.destCep,
        RecipientCountry: 'BR',
        ShipmentItemValue: q.invoiceValue,
        Volumes: [{ Weight: q.weightKg, Length: q.length, Height: q.height, Width: q.width }]
      })
    });
    const text = await response.text();
    if (!response.ok) {
      console.warn(`Frenet whitelabel quote HTTP ${response.status}:`, text.substring(0, 300));
      return null;
    }
    const data = JSON.parse(text);
    const quotations: any[] = pick(data, 'quotations', 'Quotations') || [];
    const valid = quotations.filter(s => !pick(s, 'error', 'Error') && parseFloat(pick(s, 'shippingPrice', 'ShippingPrice')) > 0);
    if (!valid.length) return null;

    return valid.map((s: any) => {
      const carrier = pick(s, 'carrier', 'Carrier') || 'Frenet';
      const carrierCode = pick(s, 'carrierCode', 'CarrierCode') || carrier;
      const serviceCode = String(pick(s, 'shippingServiceCode', 'ShippingServiceCode'));
      const serviceName = friendlyServiceName(pick(s, 'shippingServiceName', 'ShippingServiceName') || serviceCode);
      const price = parseFloat(pick(s, 'shippingPrice', 'ShippingPrice'));
      const days = parseInt(pick(s, 'deliveryTime', 'DeliveryTime'), 10) || 0;
      return {
        id: `frenet-${carrier}-${serviceCode}`.toLowerCase().replace(/[\s/]/g, '-'),
        provider: 'Frenet',
        name: `${carrier} - ${serviceName}`,
        price,
        currency: 'BRL',
        deliveryTime: days > 0 ? `${days} dias úteis` : 'Consulte prazo',
        delivery_time: days,
        company: { name: carrier, picture: '/images/frenet-logo.svg' },
        frenetServiceCode: serviceCode,
        frenetCarrierCode: carrierCode,
        frenetCarrier: carrier,
        frenetServiceName: serviceName,
        frenetShippingPrice: price
      };
    });
  } catch (e) {
    console.warn('Frenet whitelabel quote error:', e);
    return null;
  }
}

async function quoteLegacy(q: QuoteInput) {
  const payload = {
    SellerCEP: q.originCep,
    RecipientCEP: q.destCep,
    ShipmentInvoiceValue: q.invoiceValue,
    ShippingItemArray: [{ Weight: q.weightKg, Length: q.length, Height: q.height, Width: q.width, Quantity: 1 }]
  };
  const response = await fetch(`${FRENET_LEGACY_URL}/shipping/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'token': FRENET_TOKEN! },
    body: JSON.stringify(payload)
  });
  const responseText = await response.text();
  console.log('Frenet Legacy Quote:', responseText.substring(0, 600));
  if (!response.ok) return { error: `Frenet: HTTP ${response.status}`, status: 502 };

  let data: any;
  try {
    data = JSON.parse(responseText);
  } catch {
    return { error: 'Resposta inválida da Frenet.', status: 502 };
  }

  // Frenet tem um typo no campo: "ShippingSevicesArray" em vez de "ShippingServicesArray"
  const services: any[] = data.ShippingSevicesArray || data.ShippingServicesArray || [];
  const valid = services.filter((s: any) => !s.Error && parseFloat(s.ShippingPrice) > 0);
  if (!valid.length) {
    return { error: services[0]?.Msg || 'Nenhuma opção disponível para este CEP.', status: 404 };
  }

  return {
    result: valid.map((s: any) => ({
      id: `frenet-${s.Carrier}-${s.ServiceCode}`.toLowerCase().replace(/[\s/]/g, '-'),
      provider: 'Frenet',
      name: `${s.Carrier} - ${s.ServiceDescription || s.ServiceCode}`,
      price: parseFloat(s.ShippingPrice),
      currency: 'BRL',
      deliveryTime: parseInt(s.DeliveryTime, 10) > 0 ? `${s.DeliveryTime} dias úteis` : 'Consulte prazo',
      delivery_time: parseInt(s.DeliveryTime, 10) || 0,
      company: { name: s.Carrier, picture: '/images/frenet-logo.svg' },
      frenetServiceCode: s.ServiceCode,
      frenetCarrierCode: s.CarrierCode || s.Carrier,
      frenetCarrier: s.Carrier,
      frenetServiceName: s.ServiceDescription || s.ServiceCode,
      frenetShippingPrice: parseFloat(s.ShippingPrice)
    }))
  };
}

export async function POST(req: Request) {
  try {
    const { destinationCep, weight, boxDimensions, originType, insuranceValue } = await req.json();

    if (!FRENET_TOKEN) {
      return NextResponse.json({ error: 'Token Frenet não configurado.' }, { status: 500 });
    }

    if (!destinationCep || !weight) {
      return NextResponse.json({ error: 'CEP e peso são obrigatórios.' }, { status: 400 });
    }

    let originCep = '';
    try {
      const originJson = JSON.parse(
        originType === 'BH' ? (process.env.ORIGIN_BH_JSON || '{}') : (process.env.ORIGIN_CRV_JSON || '{}')
      );
      originCep = (originJson.postal_code || originJson.zip || '').replace(/\D/g, '');
    } catch (e) {
      console.error('Frenet: erro ao parsear JSON de origem', e);
    }

    if (!originCep) {
      return NextResponse.json({ error: 'CEP de origem não configurado.' }, { status: 400 });
    }

    // Mesmas regras de medida mínima usadas na emissão (app/api/shipping/label, bloco Frenet)
    const q: QuoteInput = {
      originCep,
      destCep: destinationCep.replace(/\D/g, ''),
      weightKg: Math.max(0.1, weight / 1000),
      invoiceValue: Math.max(0, parseFloat(insuranceValue || '0')),
      height: Math.max(2, boxDimensions?.height || 10),
      width: Math.max(11, boxDimensions?.width || 15),
      length: Math.max(16, boxDimensions?.length || 15),
    };

    const cacheKey = `${q.originCep}-${q.destCep}-${q.weightKg.toFixed(3)}-${q.height}-${q.width}-${q.length}-${q.invoiceValue.toFixed(2)}`;
    const now = Date.now();
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return NextResponse.json(cached.data);
    }

    let result: any[] | null = await quoteWhitelabel(q);
    if (!result) {
      console.warn('Frenet: cotação whitelabel indisponível, usando API legada (preço pode vir mais alto).');
      const legacy = await quoteLegacy(q);
      if (!legacy.result) {
        return NextResponse.json({ error: legacy.error }, { status: legacy.status });
      }
      result = legacy.result;
    }

    cache.set(cacheKey, { data: result, expiresAt: now + 5 * 60 * 1000 });
    return NextResponse.json(result);

  } catch (e: any) {
    console.error('Frenet quote error:', e);
    return NextResponse.json({ error: e.message || 'Erro interno.' }, { status: 500 });
  }
}
