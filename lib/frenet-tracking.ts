// Rastreio de envios emitidos pela Frenet (Correios, JadLog, Loggi, Optimus, J&T...).
//
// Como funciona (testado direto nas APIs em 2026-12-16):
// 1. API whitelabel `GET /shipments/{shipmentId}` NÃO tem eventos de rastreio, mas devolve o
//    código ATUAL da etiqueta (`volumes[].labelId`), a transportadora (`quotation.carrierCode`),
//    o serviço (`quotation.shippingServiceCode`), o status do envio e a `trackingUrl`. Importante
//    porque na emissão a JadLog às vezes ainda não tem código — aí o pedido ficou com o
//    ShipmentId da Frenet no lugar do código de rastreio.
// 2. API legada `POST api.frenet.com.br/tracking/trackinginfo` (TrackingNumber + ShippingServiceCode):
//    traz eventos dos Correios, mas para JadLog volta `TrackingEvents: []` (mesmo com o serviço certo).
// 3. Página pública `https://rastreio.frenet.com.br/{carrierCode}/{código}`: mostra o histórico
//    completo de qualquer transportadora (HTML renderizado no servidor, blocos `tracking-item`).
//    É o recurso usado quando a API legada não traz eventos.

const FRENET_WL_URL = (process.env.FRENET_ORDERS_URL || 'https://whitelabel.apifrenet.com.br/v1').replace(/\/$/, '');
const TRACKING_PAGE_ORIGIN = 'https://rastreio.frenet.com.br';

export type FrenetTrackingEvent = { status: string; message: string; date: string | null; location: string };
export type FrenetTrackingResult = {
  status: string;
  message: string;
  history: FrenetTrackingEvent[];
  delivered: boolean;
  deliveryDate: string | null;
  trackingUrl: string | null;
  trackingCode?: string | null;
};

const pick = (o: any, a: string, b: string) => (o?.[a] ?? o?.[b]);

// "16/12/2026 11:17" ou "04/11/2026 14:36:25" → ISO (horário de Brasília)
export function frenetDateToISO(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh = '00', mi = '00', ss = '00'] = m;
  const d = new Date(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}-03:00`);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function isDeliveredText(s: string | null | undefined): boolean {
  const t = String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!/ENTREGUE|DELIVERED/.test(t)) return false;
  // "NÃO ENTREGUE", "AGUARDANDO SER ENTREGUE", "SAIU PARA SER ENTREGUE" não são entrega
  return !/NAO (FOI )?ENTREGUE|SER ENTREGUE|PARA ENTREGA/.test(t);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

const cleanText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Lê os eventos da página pública de rastreio da Frenet (mais recente primeiro, como na página). */
export function parseFrenetTrackingPage(html: string): FrenetTrackingEvent[] {
  const events: FrenetTrackingEvent[] = [];
  const blocks = html.split(/<div class="tracking-item">/).slice(1);
  for (const block of blocks) {
    const title = block.match(/<div class="title">([\s\S]*?)<\/div>/)?.[1];
    const details = block.match(/<div class="details">([\s\S]*?)<\/div>/)?.[1];
    if (!title) continue;
    const status = cleanText(title);
    const det = details ? cleanText(details) : '';
    // details = "04/11/2026 14:36:25 - CO SANTO ANGELO 02" (local opcional)
    const dm = det.match(/^(\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)\s*(?:-\s*(.*))?$/);
    if (!status) continue;
    events.push({
      status,
      message: status,
      date: dm ? frenetDateToISO(dm[1]) : null,
      location: (dm ? dm[2] : det) || '',
    });
  }
  return events;
}

type FrenetShipmentInfo = {
  code: string | null;
  carrierCode: string | null;
  serviceCode: string | null;
  status: number | null;
  trackingUrl: string | null;
};

/** Dados atuais do envio na API whitelabel (código da etiqueta, transportadora, serviço, status). */
export async function getFrenetShipment(shipmentId: string): Promise<FrenetShipmentInfo | null> {
  const token = process.env.FRENET_TOKEN;
  const partner = process.env.FRENET_PARTNER_TOKEN;
  if (!token || !partner || !/^\d+$/.test(String(shipmentId || ''))) return null;
  try {
    const res = await fetch(`${FRENET_WL_URL}/shipments/${shipmentId}`, {
      headers: { token, 'x-partner-token': partner, Accept: 'application/json' },
    });
    if (!res.ok) {
      console.warn(`Frenet GET /shipments/${shipmentId}: HTTP ${res.status}`);
      return null;
    }
    const s = await res.json();
    const q = pick(s, 'quotation', 'Quotation') || {};
    const vols: any[] = pick(s, 'volumes', 'Volumes') || [];
    const labelId = vols.map(v => pick(v, 'labelId', 'LabelId')).find(Boolean) || null;
    const trackingUrl = pick(s, 'trackingUrl', 'TrackingUrl') || null;
    return {
      code: labelId ? String(labelId) : (trackingUrl ? String(trackingUrl).split('/').filter(Boolean).pop() || null : null),
      carrierCode: pick(q, 'carrierCode', 'CarrierCode') || (trackingUrl ? String(trackingUrl).split('/').filter(Boolean).slice(-2, -1)[0] : null) || null,
      serviceCode: pick(q, 'shippingServiceCode', 'ShippingServiceCode') != null ? String(pick(q, 'shippingServiceCode', 'ShippingServiceCode')) : null,
      status: pick(s, 'shipmentStatus', 'ShipmentStatus') ?? null,
      trackingUrl,
    };
  } catch (e) {
    console.warn('Frenet GET /shipments erro:', e);
    return null;
  }
}

async function trackFrenetLegacy(code: string, serviceCode: string) {
  const token = process.env.FRENET_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch('https://api.frenet.com.br/tracking/trackinginfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', token },
      body: JSON.stringify({ TrackingNumber: code, ShippingServiceCode: serviceCode }),
    });
    if (!res.ok) {
      console.warn(`Frenet trackinginfo: HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    if (data?.ErrorMessage) console.warn('Frenet trackinginfo:', data.ErrorMessage);
    const events: FrenetTrackingEvent[] = (data?.TrackingEvents || []).map((e: any) => ({
      status: e.EventDescription || 'Em trânsito',
      message: e.EventDescription || 'Em trânsito',
      date: frenetDateToISO(e.EventDateTime),
      location: e.EventLocation || '',
    }));
    return { events, trackingUrl: (data?.TrackingUrl as string) || null };
  } catch (e) {
    console.warn('Frenet trackinginfo erro:', e);
    return null;
  }
}

async function trackFrenetPage(url: string): Promise<FrenetTrackingEvent[]> {
  // Só a página oficial da Frenet (a URL vem da API deles, mas não seguimos outro domínio)
  let parsed: URL;
  try { parsed = new URL(url); } catch { return []; }
  if (parsed.origin !== TRACKING_PAGE_ORIGIN && parsed.origin !== 'http://rastreio.frenet.com.br') return [];
  try {
    const res = await fetch(`${TRACKING_PAGE_ORIGIN}${parsed.pathname}`, {
      headers: { Accept: 'text/html' },
      redirect: 'follow',
    });
    if (!res.ok) {
      console.warn(`Frenet página de rastreio: HTTP ${res.status}`);
      return [];
    }
    return parseFrenetTrackingPage(await res.text());
  } catch (e) {
    console.warn('Frenet página de rastreio erro:', e);
    return [];
  }
}

function buildResult(events: FrenetTrackingEvent[], trackingUrl: string | null, trackingCode: string | null): FrenetTrackingResult {
  const last = events[0];
  const delivered = isDeliveredText(last?.status);
  return {
    status: last?.status || 'Em trânsito',
    message: last?.message || 'Em trânsito',
    history: events,
    delivered,
    deliveryDate: delivered ? last?.date || null : null,
    trackingUrl,
    trackingCode,
  };
}

/**
 * Rastreia um envio da Frenet. `trackingNumber` é o que está no pedido (pode ser o código da
 * transportadora OU, em emissões da JadLog sem código na hora, o ShipmentId da Frenet).
 */
export async function trackFrenet(
  trackingNumber: string,
  serviceCode?: string | null,
  shipmentId?: string | null,
): Promise<FrenetTrackingResult | null> {
  // 1. Dados atuais do envio (código pode ter mudado / sido criado depois da emissão)
  const sid = shipmentId || (/^\d+$/.test(trackingNumber) ? trackingNumber : null);
  const info = sid ? await getFrenetShipment(sid) : null;

  if (info?.status === 7) {
    return { ...buildResult([], info.trackingUrl, info.code), status: 'Envio cancelado na Frenet', message: 'Envio cancelado na Frenet' };
  }

  // Se o pedido guardou o ShipmentId no lugar do código, usa o código real da etiqueta.
  // (Código da JadLog também é só número — por isso, sem dados da Frenet, usa o do pedido.)
  const code = info?.code || trackingNumber || null;
  if (!code) {
    console.warn(`Frenet: envio ${sid || trackingNumber} ainda sem código de rastreio (status ${info?.status ?? '?'})`);
    return null;
  }
  const svc = serviceCode || info?.serviceCode || null;
  let trackingUrl = info?.trackingUrl || null;

  // 2. API legada (traz eventos dos Correios)
  if (svc) {
    const legacy = await trackFrenetLegacy(code, svc);
    if (legacy?.trackingUrl && !trackingUrl) trackingUrl = legacy.trackingUrl;
    if (legacy?.events.length) return buildResult(legacy.events, trackingUrl, code);
  }

  // 3. Página pública de rastreio (JadLog, Loggi, Optimus...)
  if (!trackingUrl && info?.carrierCode) trackingUrl = `${TRACKING_PAGE_ORIGIN}/${info.carrierCode}/${code}`;
  if (!trackingUrl && /^[A-Z]{2}\d{9}[A-Z]{2}$/i.test(code)) trackingUrl = `${TRACKING_PAGE_ORIGIN}/COR/${code}`;
  if (trackingUrl) {
    const events = await trackFrenetPage(trackingUrl);
    if (events.length) return buildResult(events, trackingUrl, code);
  }

  console.warn(`Frenet: nenhum evento para ${code} (serviço ${svc || '?'}, url ${trackingUrl || '-'})`);
  return null;
}
