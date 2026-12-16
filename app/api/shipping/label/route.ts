import { NextResponse } from 'next/server';
import { getCorreiosToken } from '@/lib/correios';
import { getTotalExpressAuthHeader, TOTAL_EXPRESS_URL, TOTAL_EXPRESS_SENDER_ID, TOTAL_EXPRESS_SERVICE_TYPE } from '@/lib/totalexpress';
import { generateTexLabelPdf } from '@/lib/tex-label';
import { texLabelCache } from '@/lib/texLabelCache';
import { frenetLabelCache } from '@/lib/frenetLabelCache';
import { buildShipmentItems, type ShipmentItemsResult } from '@/lib/shipment-items';

const CORREIOS_USER = process.env.CORREIOS_USER;
const CORREIOS_TOKEN = process.env.CORREIOS_ACCESS_CODE;
const CORREIOS_CARD = process.env.CORREIOS_POSTAGE_CARD;
const CORREIOS_CONTRACT = process.env.CORREIOS_CONTRACT;

// Map global para armazenar base64 da DACE temporariamente
import { daceCache } from '@/lib/daceCache';

import { serveCachedLabel } from '@/lib/labelCacheResponse';

// Emissão roda em Washington (iad1), não em São Paulo (gru1) — ver "functions" no vercel.json
// (o `preferredRegion` do Next é ignorado quando o vercel.json define regions).
// A Akamai da Total Express devolve 403 "Access Denied" para chamadas vindas de gru1
// (confirmado em 2026-12-15).

// Download dos PDFs que a emissão guarda em memória (TEX, Frenet, DACE). Tem que ser
// AQUI, na mesma função do POST: no Vercel cada rota com config própria vira uma função
// separada, e /label/download não enxerga esta memória ("Etiqueta TEX não encontrada").
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  return serveCachedLabel(searchParams)
    ?? NextResponse.json({ error: 'Tipo de etiqueta inválido.' }, { status: 400 });
}

const TEX_SERVICE_CODE: Record<number, string> = { 1: 'EXP', 2: 'ESP', 3: 'STD', 4: 'SXP', 5: 'PRM' };

async function generateTotalExpressLabel(order: any, origin: any, destCpfCnpj: string, destCep: string, totalWeightKg: number) {
  const originCnpj = (origin.company_document || '').replace(/\D/g, '');
  if (!TOTAL_EXPRESS_SENDER_ID || !originCnpj) {
    throw new Error('TOTAL_EXPRESS_SENDER_ID ou CNPJ do remetente não configurado');
  }

  const authHeader = getTotalExpressAuthHeader();

  // Detecta se há NF vinculada (chave NFe tem 44 dígitos)
  const temNF = !!(order.invoiceKey && order.invoiceKey.replace(/\D/g, '').length === 44);
  const nfeKey = temNF ? order.invoiceKey.replace(/\D/g, '') : '';
  const totalValue = Math.max(1, parseFloat(order.invoiceValue || order.insuranceValue || '0') || 1);

  // CFOP: 5101 para destino MG (intraestadual), 6101 para demais estados
  const destState = (order.addressDetails?.state || '').trim().toUpperCase().replace(/[^A-Z]/g, '') || 'SP';
  const cfop = destState === 'MG' ? '5101' : '6101';

  let docFiscal: any;
  if (temNF) {
    // Extrai série, número e data de emissão diretamente da chave NFe (44 dígitos)
    // Layout: cUF(2)+AAMM(4)+CNPJ(14)+mod(2)+serie(3)+nNF(9)+tpEmis(1)+cNF(8)+cDV(1)
    const nfeSerie = parseInt(nfeKey.substring(22, 25), 10) || 1;
    const nfeNumero = parseInt(order.invoiceNumber || nfeKey.substring(25, 34), 10);
    const emitYear = '20' + nfeKey.substring(2, 4);
    const emitMonth = nfeKey.substring(4, 6);
    const nfeData = `${emitYear}-${emitMonth}-15`;

    docFiscal = {
      nfe: [{
        nfeNumero,
        nfeSerie,
        nfeData,
        nfeCfop: parseInt(cfop, 10),
        nfeValTotal: totalValue,
        nfeValProd: totalValue,
        nfeChave: nfeKey
      }]
    };
  } else {
    // DC-e gerado a partir dos produtos
    const products = (order.products || []).filter((p: any) => p.name);
    const valPorProd = (totalValue / (products.length || 1));
    const now = new Date();
    const dceData = now.toISOString().substring(0, 19); // "aaaa-mm-ddThh:mm:ss"
    const dceNumero = String(Date.now()).slice(-9);

    docFiscal = {
      dce: [{
        dceNumero,
        dceSerie: '1',
        dceData,
        dceValTotal: totalValue.toFixed(2),
        dceProdutos: products.map((p: any) => ({
          dceValProd: valPorProd.toFixed(2),
          dceProd: (p.name || 'Produto').substring(0, 50),
          dceQuant: String(p.quantity || 1),
          dceNcm: '09011100' // NCM café
        }))
      }]
    };
  }

  const addrParts = order.address ? order.address.split(',') : [];
  const safeStr = (v: any, fallback: string, max: number) =>
    (typeof v === 'string' && v.trim() ? v.trim() : fallback).substring(0, max);
  const phone = (order.phone || '').replace(/\D/g, '');

  const payload = {
    remetenteId: parseInt(TOTAL_EXPRESS_SENDER_ID, 10),
    cnpj: originCnpj,
    encomendas: [{
      servicoTipo: TOTAL_EXPRESS_SERVICE_TYPE,
      entregaTipo: 0,
      peso: parseFloat(totalWeightKg.toFixed(2)),
      volumes: 1,
      condFrete: 'CIF',
      pedido: (order.invoiceNumber || order.id).substring(0, 60),
      natureza: (order.products?.[0]?.name || 'Café').substring(0, 60),
      icmsIsencao: 0,
      destinatario: {
        nome: order.clientName.substring(0, 60),
        cpfCnpj: destCpfCnpj,
        endereco: {
          logradouro: safeStr(order.addressDetails?.street || addrParts[0], 'Rua nao informada', 150),
          numero: safeStr(order.addressDetails?.number || addrParts[1], 'SN', 30),
          complemento: safeStr(order.addressDetails?.complement || addrParts[2], '', 100),
          bairro: safeStr(order.addressDetails?.district || addrParts[3], 'Centro', 100),
          cidade: safeStr(order.addressDetails?.city || addrParts[4], 'Cidade', 80),
          estado: safeStr(order.addressDetails?.state || '', 'SP', 2).replace(/[^A-Za-z]/g, '').toUpperCase() || 'SP',
          pais: 'Brasil',
          cep: destCep
        },
        ...(order.email ? { email: order.email.substring(0, 80) } : {}),
        ...(phone.length >= 10 ? { telefone1: parseInt(phone, 10) } : {})
      },
      docFiscal
    }]
  };

  console.log('Total Express SmartLabel payload:', JSON.stringify(payload, null, 2));

  const response = await fetch(`${TOTAL_EXPRESS_URL}/ics-edi-lv/v1/coleta/smartlabel/registrar`, {
    method: 'POST',
    headers: {
      'Authorization': authHeader,
      'Content-Type': 'application/json',
      'Accept': '*/*',
      'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
    },
    body: JSON.stringify(payload)
  });

  // A API fica atrás da Akamai: bloqueio/instabilidade volta uma página HTML ("<HTML><HEAD>..."),
  // não JSON. Lê como texto para mostrar o motivo em vez de "Unexpected token '<'".
  const rawText = await response.text();
  let data: any;
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    console.error(`Total Express SmartLabel respondeu sem JSON (HTTP ${response.status}):`, rawText.substring(0, 1500));
    const title = rawText.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    const ref = rawText.match(/Reference\s*#?\s*([0-9a-f.]+)/i)?.[1];
    throw new Error(
      `A Total Express respondeu com uma página de erro (HTTP ${response.status}` +
      `${title ? ` — ${title}` : ''}${ref ? `, ref. ${ref}` : ''}) em vez dos dados da etiqueta. ` +
      'Confira no painel da Total Express se a etiqueta não foi criada antes de tentar de novo.'
    );
  }
  console.log('Total Express SmartLabel resposta:', JSON.stringify(data, null, 2));

  if (!response.ok && response.status !== 206) {
    const errMsg =
      data?.retorno?.erros?.[0]?.erro ||
      data?.message ||
      data?.error ||
      'Erro ao registrar etiqueta Total Express';
    throw new Error(errMsg);
  }

  const encomendas = data.retorno?.encomendas || data.retorno?.sucesso || [];
  if (!encomendas.length) throw new Error('Sem retorno de AWB da Total Express');

  const firstVolume = encomendas[0]?.volumes?.[0];
  const awb = firstVolume?.awb;
  const rota = firstVolume?.rota;
  if (!awb) throw new Error('AWB não retornada pela Total Express');

  return { awb, rota, docFiscalType: temNF ? 'nfe' : 'dce' };
}

async function generateCorreiosLabel(order: any, selectedOption: any, token: string, origin: any, destCpfCnpj: string, destCep: string, totalWeightKg: number, shipment: ShipmentItemsResult) {
  // 1. Extrair e formatar o código do serviço (ex: "03220")
  const serviceCode = selectedOption.id.toString().replace(/\D/g, '').padStart(5, '0');
  
  // 2. Calcular volumes
  const volumes = [{
    peso: totalWeightKg,
    altura: Math.max(2, order.boxDimensions?.height || 10),
    largura: Math.max(11, order.boxDimensions?.width || 10),
    comprimento: Math.max(16, order.boxDimensions?.length || 10)
  }];

  // 3. Formatar endereço do destinatário
  const addrParts = order.address ? order.address.split(',') : [];
  const safeStr = (v: any, fallback: string, max: number) => (typeof v === 'string' && v.trim() ? v.trim() : fallback).substring(0, max);
  const parsedAddress = {
    logradouro: safeStr(order.addressDetails?.street || addrParts[0], 'Rua Nao Informada', 50),
    numero: safeStr(order.addressDetails?.number || addrParts[1], 'SN', 6),
    complemento: safeStr(order.addressDetails?.complement || addrParts[2], '', 30),
    bairro: safeStr(order.addressDetails?.district || addrParts[3], 'Centro', 30),
    cidade: safeStr(order.addressDetails?.city || addrParts[4], 'Nao Informada', 30),
    uf: safeStr(order.addressDetails?.state || addrParts[5], 'MG', 2).replace(/[^A-Za-z]/g, '').toUpperCase() || 'MG',
    cep: destCep.replace(/\D/g, '')
  };
  const temNF = !!(order.invoiceKey && order.invoiceKey.length > 10);

  // `valor` é o valor UNITÁRIO do item (schema oficial: "Valor Unitário do Item") — os
  // Correios multiplicam pela quantidade na DACE.
  const declaracaoConteudo = shipment.items.map(item => ({
    descricao: item.name.substring(0, 60),
    quantidade: item.quantity,
    valor: Math.max(0.01, item.unitValue)
  }));

  if (declaracaoConteudo.length === 0) {
    throw new Error('Declaração de conteúdo obrigatória para os Correios');
  }

  // 5. Construção do Request Body Definitivo para a API dos Correios
  const originPhone = origin.phone?.replace(/\D/g, '') || '';
  const destPhone = order.phone?.replace(/\D/g, '') || '';
  
  const originPhoneData: any = {};
  if (originPhone.length === 11) {
    originPhoneData.dddCelular = originPhone.substring(0, 2);
    originPhoneData.celular = originPhone.substring(2, 11);
  } else if (originPhone.length === 10) {
    originPhoneData.dddTelefone = originPhone.substring(0, 2);
    originPhoneData.telefone = originPhone.substring(2, 10);
  }

  const destPhoneData: any = {};
  if (destPhone.length === 11) {
    destPhoneData.dddCelular = destPhone.substring(0, 2);
    destPhoneData.celular = destPhone.substring(2, 11);
  } else if (destPhone.length === 10) {
    destPhoneData.dddTelefone = destPhone.substring(0, 2);
    destPhoneData.telefone = destPhone.substring(2, 10);
  }

  const requestBody: any = {
    idCorreios: CORREIOS_USER?.replace(/\D/g, ''),
    numeroCartaoPostagem: CORREIOS_CARD?.replace(/\D/g, ''),
    codigoServico: serviceCode,
    modalidadePagamento: 2, // 2 = A faturar (integer)
    remetente: {
      nome: (origin.name || 'Remetente Padrão').substring(0, 50),
      email: (origin.email || 'remetente@email.com').substring(0, 50),
      cpfCnpj: origin.document?.replace(/\D/g, '') || origin.company_document?.replace(/\D/g, '') || '00000000000000',
      ...originPhoneData,
      endereco: {
        logradouro: (origin.address || 'Endereço Padrão').substring(0, 50),
        numero: (origin.number || 'S/N').substring(0, 6),
        complemento: (origin.complement || '').substring(0, 30),
        bairro: (origin.district || 'Centro').substring(0, 30),
        cidade: (origin.city || 'Belo Horizonte').substring(0, 30),
        uf: (origin.state_abbr || 'MG').substring(0, 2),
        cep: (origin.zip || origin.postal_code || '30000000').replace(/\D/g, '')
      }
    },
    destinatario: {
      nome: order.clientName.substring(0, 50),
      email: (order.email || 'cliente@email.com').substring(0, 50),
      cpfCnpj: destCpfCnpj,
      ...destPhoneData,
      endereco: parsedAddress
    },
    pesoInformado: Math.round(totalWeightKg * 1000).toString(), // Peso em gramas
    codigoFormatoObjetoInformado: "2", // 2 = Caixa/Pacote
    comprimentoInformado: Math.round(volumes[0].comprimento).toString(),
    larguraInformada: Math.round(volumes[0].largura).toString(),
    alturaInformada: Math.round(volumes[0].altura).toString(),
    diametroInformado: "",
    itensDeclaracaoConteudo: declaracaoConteudo.map((item: any) => ({
      conteudo: item.descricao,
      quantidade: String(item.quantidade || 1),
      valor: item.valor.toFixed(2)
    })),
    ...(temNF ? {
      chaveNFe: order.invoiceKey,
      numeroNotaFiscal: order.invoiceNumber || '',
    } : {}),
    cienteObjetoNaoProibido: 1
  };

  // Adicionar valor declarado se presente
  const insuranceValue = parseFloat(order.insuranceValue || '0');
  if (insuranceValue > 0) {
    // O código do serviço adicional de Valor Declarado muda de acordo com o serviço principal
    const vdCode = serviceCode === '03298' ? '064' : '019'; // 064 para PAC, 019 para SEDEX
    requestBody.listaServicoAdicional = [
      {
        codigoServicoAdicional: vdCode,
        valorDeclarado: insuranceValue.toFixed(2)
      }
    ];
  }

  const response = await fetch('https://api.correios.com.br/prepostagem/v1/prepostagens', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
    },
    body: JSON.stringify(requestBody)
  });

  const responseText = await response.text();
  let data;
  try {
    data = JSON.parse(responseText);
  } catch {
    console.error('Resposta não JSON dos Correios:', responseText);
    throw new Error('Resposta inválida dos Correios ao criar pré-postagem');
  }

  console.log('Resposta da criação da pré-postagem:', JSON.stringify(data, null, 2));

  if (!response.ok) {
    console.error('Erro Correios Pre-postagem:', data);
    let errorMessage = data.msg || data.mensagem || data.causa;
    if (!errorMessage && data.msgs && Array.isArray(data.msgs) && data.msgs.length > 0) {
      errorMessage = data.msgs[0];
    }
    throw new Error(errorMessage || 'Erro ao gerar etiqueta Correios');
  }

  // Extrair o ID da pré-postagem
  const prePostageId = data.id || data.idPrePostagem;
  if (!prePostageId) {
    console.error('Resposta dos Correios sem ID:', data);
    throw new Error('ID da pré-postagem não retornado pelos Correios');
  }

  // AGUARDAR PROCESSAMENTO (Polling)
  // Toda pré-postagem nasce como PENDENTE e leva alguns segundos para ser validada internamente
  console.log(`Aguardando processamento da pré-postagem ${prePostageId}...`);
  let statusReady = false;
  for (let i = 0; i < 5; i++) {
    const statusResponse = await fetch(
      `https://api.correios.com.br/prepostagem/v2/prepostagens?id=${encodeURIComponent(prePostageId)}`,
      {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
          'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
        }
      }
    );

    if (statusResponse.ok) {
      const statusData = await statusResponse.json();
      const statusItem = statusData.itens?.[0];
      const desc = statusItem?.descStatusAtual || '';
      console.log(`Status atual da pré-postagem ${prePostageId}: ${desc}`);
      if (desc && desc.toUpperCase() !== 'PENDENTE') {
        statusReady = true;
        break;
      }
    } else {
      const errorText = await statusResponse.text();
      console.warn(`Tentativa ${i + 1}: Erro ao consultar status:`, errorText);
    }
    
    // Esperar 2 segundos antes da próxima tentativa
    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  if (!statusReady) {
    console.warn(`A pré-postagem ${prePostageId} ainda está PENDENTE, mas tentaremos gerar o rótulo mesmo assim.`);
  }

  // Solicitar a geração do rótulo (etiqueta) de forma assíncrona
  const labelRequest = {
    idCorreios: CORREIOS_USER?.replace(/\D/g, ''),
    numeroCartaoPostagem: CORREIOS_CARD?.replace(/\D/g, ''),
    idsPrePostagem: [prePostageId],
    tipoRotulo: "P",
    formatoRotulo: "ET",
    layoutImpressao: "LINEAR_100_150"
  };

  const labelResponse = await fetch('https://api.correios.com.br/prepostagem/v1/prepostagens/rotulo/assincrono/pdf', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
    },
    body: JSON.stringify(labelRequest)
  });

  if (labelResponse.ok) {
    const labelResult = await labelResponse.json();
    data.idRecibo = labelResult.idRecibo;
    console.log(`Etiqueta Correios solicitada com sucesso. Recibo: ${data.idRecibo}`);
  } else {
    const errorText = await labelResponse.text();
    console.error('Erro ao solicitar rótulo Correios:', errorText);
    // Não lançamos erro aqui para permitir que o usuário tente baixar o PDF depois se a pré-postagem foi criada
  }

  // Gerar DC-e se nao tiver NF vinculada
  console.log("[DC-e] invoiceKey:", JSON.stringify(order.invoiceKey), "temNF:", temNF, "invoiceLinked:", order.invoiceLinked);
  if (!temNF) {
    console.log('Sem NF - gerando DACE (Declaracao de Conteudo Eletronica)...');
    try {
      const daceResponse = await fetch('https://api.correios.com.br/prepostagem/v1/prepostagens/dce/dace/impressao', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
        },
        body: JSON.stringify({
          idsPrePostagens: [prePostageId],
          tipoDace: "R"
        })
      });
      if (daceResponse.ok) {
        const daceResult = await daceResponse.json();
        const base64Dace = daceResult.dados;
        if (base64Dace) {
          daceCache.set(prePostageId, base64Dace);
          setTimeout(() => daceCache.delete(prePostageId), 10 * 60 * 1000);
          data.dceUrl = `/api/shipping/label?tipo=dce&token=${encodeURIComponent(prePostageId)}`;
          console.log('DACE gerada com sucesso. dceUrl:', data.dceUrl);
        } else {
          console.warn('DACE retornou sem dados base64:', JSON.stringify(daceResult));
        }
      } else {
        const daceError = await daceResponse.text();
        console.error('Erro DACE:', daceError);
      }
    } catch (daceErr) {
      console.error('Erro ao gerar DACE:', daceErr);
    }
  }
  return data;
}
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const rawOrder = body.order;
    const selectedOption = body.selectedOption;
    const withInsurance: boolean = body.withInsurance !== false;
    // Se sem seguro, zera insuranceValue para que todas as transportadoras omitam o seguro
    const order = withInsurance ? rawOrder : { ...rawOrder, insuranceValue: '0' };

    const destCpfCnpj = (order.cnpj || order.cpf || '').replace(/\D/g, '');
    if (!destCpfCnpj || (destCpfCnpj.length !== 11 && destCpfCnpj.length !== 14)) {
      return NextResponse.json({ error: 'O cliente precisa ter um CPF ou CNPJ válido (11 ou 14 dígitos) cadastrado para emitir a etiqueta.' }, { status: 400 });
    }

    const destCep = (order.addressDetails?.zip || (order.address ? order.address.match(/\d{5}-?\d{3}/)?.[0] : '') || '').replace(/\D/g, '');
    if (!destCep || destCep.length !== 8) {
      return NextResponse.json({ error: 'O cliente precisa ter um CEP válido (8 dígitos) cadastrado para emitir a etiqueta.' }, { status: 400 });
    }

    // Calcular peso total
    const parseWeightToGrams = (raw: any): number => {
      if (!raw) return 0;
      const str = raw.toString().trim().toLowerCase();
      const val = parseFloat(str.replace(/[^0-9.]/g, ''));
      if (isNaN(val)) return 0;
      return str.includes('kg') ? val * 1000 : val;
    };
    const boxWeightG = order.boxWeight
      ? parseWeightToGrams(order.boxWeight)
      : order.products.reduce((acc: number, p: any) => acc + parseWeightToGrams(p.weight) * (p.quantity || 1), 0);
    const totalWeightKg = Math.max(0.01, Math.min(999, boxWeightG / 1000));

    // Lógica para definir a origem (remetente)
    const isMelhorEnvio = selectedOption.provider === 'Melhor Envio';
    const selectedOriginType: string = order.originType || 'CRV';
    let origin: any = {};
    let isOriginPJ = false;
    let originCnpj = '';
    let originCpf = '';
    try {
        origin = JSON.parse(selectedOriginType === 'BH'
            ? process.env.ORIGIN_BH_JSON || '{}'
            : process.env.ORIGIN_CRV_JSON || '{}');

        // Detect PF vs PJ by digit count (14 = CNPJ, 11 = CPF).
        // Handles cases where CNPJ is stored in the "document" field (common misconfiguration).
        const jsonCompanyDoc = (origin.company_document || '').replace(/\D/g, '');
        const jsonDoc = (origin.document || '').replace(/\D/g, '');
        const envCnpj = (process.env.ORIGIN_DOCUMENT || '').replace(/\D/g, '');

        originCnpj = jsonCompanyDoc.length === 14 ? jsonCompanyDoc
                   : jsonDoc.length === 14 ? jsonDoc
                   : envCnpj;
        originCpf = jsonDoc.length === 11 ? jsonDoc
                  : (process.env.ORIGIN_CPF || '').replace(/\D/g, '');
        isOriginPJ = originCnpj.length === 14;

        origin.country_id = 'BR';
        // PJ: leave document empty so Correios falls through to company_document via ||
        // PF: set document to CPF
        origin.document = isOriginPJ ? '' : originCpf;
        origin.company_document = originCnpj;

        // Fallbacks for required fields
        origin.name = origin.name || 'Remetente Padrão';
        origin.phone = origin.phone || '11999999999';
        origin.email = origin.email || 'contato@remetente.com';
        origin.address = origin.address || 'Rua Padrão';
        origin.number = origin.number || 'S/N';
        origin.district = origin.district || 'Centro';
        origin.city = origin.city || 'São Paulo';
        origin.state_abbr = origin.state_abbr || 'SP';
        origin.postal_code = origin.postal_code || process.env.ORIGIN_CEP || '01001000';
    } catch (e) {
        console.error('Erro ao processar JSON de origem:', e);
        return NextResponse.json({ error: 'Erro na configuração do endereço de origem.' }, { status: 500 });
    }

    if (selectedOption.provider === 'Demo (Melhor Envio)') {
      return NextResponse.json({ 
          success: true, 
          labelUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
          trackingNumber: 'BR123456789BR'
      });
    }

    // Itens da declaração/pedido (NF do Bling quando houver; senão produtos do Fluxia com
    // preço unitário = total ÷ quantidade). Usa o valor REAL da mercadoria (rawOrder), que
    // independe de o usuário ter escolhido emitir com ou sem seguro.
    const goodsValue = parseFloat(String(rawOrder.invoiceValue || rawOrder.insuranceValue || '0')) || 0;
    const shipment: ShipmentItemsResult | null = selectedOption.provider === 'Total Express'
      ? null
      : await buildShipmentItems(order, goodsValue);
    if (shipment) {
      console.log(`Itens do envio (fonte: ${shipment.source === 'nf' ? 'NF Bling' : 'pedido Fluxia'}):`, JSON.stringify(shipment.items));
    }

    if (selectedOption.provider === 'Correios') {
      const token = await getCorreiosToken();
      const labelData = await generateCorreiosLabel(order, selectedOption, token, origin, destCpfCnpj, destCep, totalWeightKg, shipment!);
      
      // Construir a URL para download da etiqueta através do nosso proxy
      const labelUrl = labelData.idRecibo ? `/api/shipping/label/download?idRecibo=${labelData.idRecibo}` : null;

      return NextResponse.json({ 
          success: true, 
          labelUrl: labelUrl,
          dceUrl: labelData.dceUrl || null,
          trackingNumber: labelData.codigoObjeto,
          idRecibo: labelData.idRecibo
      });
    }

    if (selectedOption.provider === 'Superfrete') {
      const sfToken = process.env.SUPERFRETE_TOKEN;
      if (!sfToken) return NextResponse.json({ error: 'Token Superfrete não configurado.' }, { status: 500 });

      const SF_URL = (process.env.SUPERFRETE_URL || 'https://api.superfrete.com/api/v0').replace(/\/$/, '');

      const sfHeaders = {
        'Authorization': `Bearer ${sfToken.trim()}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'FluxiaCRM/1.0 (biolucas@gmail.com)'
      };

      // Extrair service ID do id (ex: "sf-1" → 1)
      const sfServiceId = parseInt(selectedOption.id.toString().replace(/\D/g, ''), 10);

      const sfCartPayload: any = {
        service: sfServiceId,
        platform: 'Fluxia',
        from: {
          name: origin.name || 'Cafe Fazenda Itaoca',
          phone: (origin.phone || '3530000000').replace(/\D/g, ''),
          email: origin.email || 'contato@itaoca.com.br',
          document: (process.env.ORIGIN_DOCUMENT || origin.company_document || '').replace(/\D/g, ''),
          address: origin.address || 'Rua Padrão',
          number: origin.number || '',
          complement: origin.complement || '',
          district: origin.district || 'NA',
          city: origin.city || 'Varginha',
          state_abbr: (origin.state_abbr || 'MG').toUpperCase(),
          postal_code: (origin.postal_code || origin.zip || '37100000').replace(/\D/g, '')
        },
        to: {
          name: order.clientName,
          phone: (order.phone || '').replace(/\D/g, '') || undefined,
          email: order.email || undefined,
          document: destCpfCnpj,
          address: order.addressDetails?.street || (order.address ? order.address.split(',')[0] : 'Rua Padrão'),
          number: order.addressDetails?.number || (order.address ? order.address.split(',')[1]?.trim() : '') || '',
          complement: order.addressDetails?.complement || '',
          district: order.addressDetails?.district || 'NA',
          city: order.addressDetails?.city || 'São Paulo',
          state_abbr: (order.addressDetails?.state || 'SP').trim().substring(0, 2).toUpperCase(),
          postal_code: destCep
        },
        products: shipment!.items.map(item => ({
          name: item.name.substring(0, 50),
          quantity: item.quantity,
          unitary_value: Math.max(0.01, item.unitValue)
        })),
        volumes: {
          height: Math.max(4, order.boxDimensions?.height || 10),
          width: Math.max(16, order.boxDimensions?.width || 16),
          length: Math.max(24, order.boxDimensions?.length || 24),
          weight: Math.max(0.3, totalWeightKg)
        },
        options: {
          insurance_value: parseFloat(order.insuranceValue || '0') || null,
          receipt: false,
          own_hand: false,
          non_commercial: !order.invoiceKey,
          ...(order.invoiceKey ? { invoice: { key: order.invoiceKey, number: order.invoiceNumber || '' } } : {})
        }
      };

      // 1. Enviar para o carrinho Superfrete (POST /cart)
      const sfCartRes = await fetch(`${SF_URL}/cart`, {
        method: 'POST',
        headers: sfHeaders,
        body: JSON.stringify(sfCartPayload)
      });

      if (!sfCartRes.ok) {
        const err = await sfCartRes.text();
        console.error('Superfrete /cart error:', sfCartRes.status, err);
        return NextResponse.json({ error: `Erro ao criar pedido no Superfrete: ${err.substring(0, 300)}` }, { status: 500 });
      }

      const sfCart = await sfCartRes.json();
      const sfOrderId = sfCart.id;

      if (!sfOrderId) {
        console.error('Superfrete /cart sem ID:', JSON.stringify(sfCart));
        return NextResponse.json({ error: 'Superfrete não retornou ID do pedido.' }, { status: 500 });
      }

      // 2. Checkout — debita saldo da conta Superfrete e gera tracking
      const sfCheckoutRes = await fetch(`${SF_URL}/checkout`, {
        method: 'POST',
        headers: sfHeaders,
        body: JSON.stringify({ orders: [String(sfOrderId)] })
      });

      if (!sfCheckoutRes.ok) {
        const err = await sfCheckoutRes.text();
        console.error('Superfrete /checkout error:', sfCheckoutRes.status, err);
        return NextResponse.json({ error: `Erro no checkout Superfrete (verifique saldo na conta): ${err.substring(0, 300)}` }, { status: 500 });
      }

      const sfCheckout = await sfCheckoutRes.json();
      const checkoutOrder = sfCheckout.purchase?.orders?.[0];
      const trackingNumber = checkoutOrder?.tracking || null;

      // 3. Obter URL da etiqueta (POST /tag/print)
      const sfPrintRes = await fetch(`${SF_URL}/tag/print`, {
        method: 'POST',
        headers: sfHeaders,
        body: JSON.stringify({ orders: [String(sfOrderId)] })
      });

      if (!sfPrintRes.ok) {
        const err = await sfPrintRes.text();
        console.error('Superfrete /tag/print error:', sfPrintRes.status, err);
        return NextResponse.json({
          success: true,
          trackingNumber,
          shipmentId: String(sfOrderId),
          shippingProvider: 'superfrete',
          message: 'Etiqueta paga mas o link de impressão falhou. Acesse o painel da SuperFrete.'
        });
      }

      const sfPrint = await sfPrintRes.json();
      const labelUrl = sfPrint.url || null;

      return NextResponse.json({
        success: true,
        labelUrl,
        trackingNumber,
        shipmentId: String(sfOrderId),
        shippingProvider: 'superfrete'
      });
    }

    if (selectedOption.provider === 'Total Express') {
      const texData = await generateTotalExpressLabel(order, origin, destCpfCnpj, destCep, totalWeightKg);

      let labelUrl: string | null = null;
      try {
        const serviceCode = TEX_SERVICE_CODE[TOTAL_EXPRESS_SERVICE_TYPE] || 'EXP';
        const { todayShipDate } = await import('@/lib/tex-label');
        const pdfBuffer = await generateTexLabelPdf({
          awb:                 texData.awb,
          rota:                texData.rota,
          serviceCode,
          orderNumber:         order.invoiceNumber || order.id,
          destCep,
          // Sender
          senderName:          origin.name         || 'Cafe Fazenda Itaoca',
          senderStreet:        [origin.address || '', origin.number || ''].filter(Boolean).join(', '),
          senderDistrict:      origin.district     || '',
          senderCity:          origin.city         || '',
          senderState:         origin.state_abbr   || 'MG',
          senderCep:           (origin.postal_code || origin.zip || '').replace(/\D/g, ''),
          senderCnpj:          (origin.company_document || '').replace(/\D/g, ''),
          // Recipient
          recipientName:       order.clientName,
          recipientStreet:     order.addressDetails?.street      || '',
          recipientNumber:     order.addressDetails?.number      || '',
          recipientComplement: order.addressDetails?.complement  || '',
          recipientDistrict:   order.addressDetails?.district    || '',
          recipientCity:       order.addressDetails?.city        || '',
          recipientState:      order.addressDetails?.state       || '',
          // Info table
          volumes:             1,
          weightKg:            totalWeightKg,
          shipDate:            todayShipDate(),
        });
        texLabelCache.set(texData.awb, pdfBuffer);
        setTimeout(() => texLabelCache.delete(texData.awb), 30 * 60 * 1000);
        labelUrl = `/api/shipping/label?tipo=tex&token=${encodeURIComponent(texData.awb)}`;
      } catch (pdfErr) {
        console.error('Erro ao gerar PDF etiqueta TEX:', pdfErr);
      }

      return NextResponse.json({
        success: true,
        labelUrl,
        trackingNumber: texData.awb,
        rota: texData.rota,
        shippingProvider: 'totalexpress',
        docFiscalType: texData.docFiscalType
      });
    }

    if (selectedOption.provider === 'Frenet') {
      const frenetToken = process.env.FRENET_TOKEN;
      const frenetPartnerToken = process.env.FRENET_PARTNER_TOKEN;
      const frenetOrdersUrl = (process.env.FRENET_ORDERS_URL || 'https://whitelabel.apifrenet.com.br/v1').replace(/\/$/, '');

      if (!frenetToken || !frenetPartnerToken) {
        return NextResponse.json({ error: 'Credenciais Frenet não configuradas.' }, { status: 500 });
      }

      const addrParts = order.address ? order.address.split(',') : [];
      const safeStr = (v: any, fallback: string, max: number) =>
        (typeof v === 'string' && v.trim() ? v.trim() : fallback).substring(0, max);

      // orderValue = valor declarado pro seguro (zera quando o usuário emite sem seguro).
      // Os itens e o Order.Value usam o valor real da mercadoria (shipment).
      const orderValue = Math.max(1, parseFloat(order.insuranceValue || '0') || 1);
      const frenetShipment = shipment!;

      // Pós-cotação: a cotação exibida pro usuário (ShippingQuoteModal) vem da API legada
      // (api.frenet.com.br), mas a emissão via Whitelabel exige um SessionId gerado por ESTA
      // API (pós-cotação), feita agora, na hora de gerar a etiqueta — reaproveitar o SessionId
      // da cotação legada não é válido aqui.
      const senderZip = (origin.postal_code || origin.zip || '').replace(/\D/g, '');
      const quoteRes = await fetch(`${frenetOrdersUrl}/quotes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'token': frenetToken,
          'x-partner-token': frenetPartnerToken
        },
        body: JSON.stringify({
          SenderZipCode: senderZip,
          RecipientZipCode: destCep,
          RecipientCountry: 'BR',
          ShipmentItemValue: orderValue,
          Volumes: [{
            Weight: totalWeightKg,
            Length: Math.max(16, order.boxDimensions?.length || 15),
            Height: Math.max(2, order.boxDimensions?.height || 10),
            Width: Math.max(11, order.boxDimensions?.width || 15)
          }]
        })
      });
      // IMPORTANTE: a API da Frenet aceita requisições em PascalCase (como a documentação
      // mostra), mas RESPONDE em camelCase (confirmado empiricamente — a doc está errada
      // nisso). Esse helper lê um campo tentando as duas variações, pra não depender de
      // qual delas a Frenet decidir usar.
      const pick = (obj: any, ...keys: string[]) => {
        for (const k of keys) {
          if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
        }
        return undefined;
      };

      const quoteText = await quoteRes.text();
      let quoteData: any;
      try {
        quoteData = JSON.parse(quoteText);
      } catch {
        throw new Error('Resposta inválida da Frenet na pós-cotação.');
      }
      if (!quoteRes.ok) {
        const qMsg = pick(quoteData, 'message', 'Message') || pick(pick(quoteData, 'details', 'Details')?.[0], 'message', 'Message') || `Frenet HTTP ${quoteRes.status}`;
        throw new Error(`Falha na pós-cotação Frenet: ${qMsg}`);
      }
      // O CarrierCode da cotação legada (exibida na tela) às vezes vem como o nome da
      // transportadora em vez do código curto, então pode não bater exatamente com o da
      // pós-cotação (whitelabel). Tenta por Carrier+Serviço primeiro, depois só por
      // Serviço (mais específico/estável entre os dois sistemas), só então usa o primeiro.
      const quotations: any[] = pick(quoteData, 'quotations', 'Quotations') || [];
      const matchByCarrierAndService = (q: any) =>
        pick(q, 'carrierCode', 'CarrierCode') === selectedOption.frenetCarrierCode &&
        String(pick(q, 'shippingServiceCode', 'ShippingServiceCode')) === String(selectedOption.frenetServiceCode);
      const matchedQuote =
        quotations.find(matchByCarrierAndService) ||
        quotations.find((q: any) => String(pick(q, 'shippingServiceCode', 'ShippingServiceCode')) === String(selectedOption.frenetServiceCode)) ||
        quotations[0];
      const sessionId = pick(quoteData, 'sessionId', 'SessionId');
      if (!matchedQuote || !sessionId) {
        console.error('Frenet pós-cotação sem resultado utilizável. Payload enviado:', JSON.stringify({
          SenderZipCode: senderZip, RecipientZipCode: destCep, RecipientCountry: 'BR', ShipmentItemValue: orderValue
        }));
        console.error('Frenet pós-cotação resposta completa:', quoteText.substring(0, 1000));
        const debugMsg = pick(quoteData, 'message', 'Message') || pick(pick(quoteData, 'details', 'Details')?.[0], 'message', 'Message') || `Quotations vazio (${quotations.length}), SessionId: ${sessionId ? 'presente' : 'ausente'}`;
        throw new Error(`Frenet não retornou cotação válida para gerar a etiqueta. Detalhe: ${debugMsg}`);
      }
      if (matchedQuote !== quotations.find(matchByCarrierAndService)) {
        console.warn('Frenet: pós-cotação não encontrou exatamente o mesmo serviço selecionado na tela, usando aproximação:', {
          selecionado: { carrier: selectedOption.frenetCarrierCode, servico: selectedOption.frenetServiceCode },
          usado: { carrier: pick(matchedQuote, 'carrierCode', 'CarrierCode'), servico: pick(matchedQuote, 'shippingServiceCode', 'ShippingServiceCode') }
        });
      }

      const oneclickPayload = [{
        Order: {
          Id: (order.invoiceNumber || order.id || String(Date.now())).substring(0, 50),
          // Obrigatório pro oneclick apesar de a doc OpenAPI mostrar como opcional —
          // confirmado pelo suporte Frenet (sem isso, o pedido é recusado antes de criar).
          Created: new Date().toISOString(),
          Value: frenetShipment.totalValue,
          // Price é o valor UNITÁRIO (o painel da Frenet multiplica pela quantidade). Peso
          // unitário vai junto — sem ele, ao editar o pedido no painel a Frenet recalculava
          // peso/altura da caixa com números estranhos.
          Items: frenetShipment.items.map(item => ({
            ProductName: item.name.substring(0, 50),
            ...(item.sku ? { SKU: item.sku } : {}),
            Quantity: item.quantity,
            Price: Math.max(0.01, item.unitValue),
            ...(item.unitWeightKg > 0 ? { Weight: item.unitWeightKg } : {})
          })),
          To: {
            Name: order.clientName,
            Email: order.email || '',
            Document: destCpfCnpj,
            Phone: (order.phone || '').replace(/\D/g, ''),
            Address: {
              ZipCode: destCep,
              Street: safeStr(order.addressDetails?.street || addrParts[0], 'Rua nao informada', 100),
              AddressNumber: safeStr(order.addressDetails?.number || addrParts[1], 'SN', 20),
              AddressComplement: safeStr(order.addressDetails?.complement || addrParts[2], '', 50),
              AddressQuarter: safeStr(order.addressDetails?.district || addrParts[3], 'Centro', 50),
              City: safeStr(order.addressDetails?.city || addrParts[4], 'Cidade', 50),
              AddressState: safeStr(order.addressDetails?.state || '', 'SP', 2).replace(/[^A-Za-z]/g, '').toUpperCase() || 'SP'
            }
          },
          From: {
            Name: origin.name || 'Cafe Fazenda Itaoca',
            Email: origin.email || 'contato@cafefazendaitaoca.com.br',
            Document: (origin.company_document || origin.document || '').replace(/\D/g, ''),
            Phone: (origin.phone || '').replace(/\D/g, ''),
            Address: {
              ZipCode: (origin.postal_code || origin.zip || '').replace(/\D/g, ''),
              Street: origin.address || 'Rua Padrao',
              AddressNumber: origin.number || 'SN',
              AddressComplement: origin.complement || '',
              AddressQuarter: origin.district || 'Centro',
              City: origin.city || 'Conceicao do Rio Verde',
              AddressState: (origin.state_abbr || 'MG').toUpperCase()
            }
          },
          ...(frenetShipment.invoice?.key.length === 44 ? {
            Invoice: {
              Key: frenetShipment.invoice.key,
              Number: frenetShipment.invoice.number,
              ...(frenetShipment.invoice.series ? { Series: frenetShipment.invoice.series } : {}),
              Value: frenetShipment.invoice.value
            }
          } : order.invoiceKey && order.invoiceKey.replace(/\D/g, '').length === 44 ? {
            Invoice: { Key: order.invoiceKey.replace(/\D/g, '') }
          } : {})
        },
        // Apesar do nome no plural, o schema da Frenet (Shipment.Volumes) é um objeto ÚNICO
        // ($ref: Volume), não uma lista — confirmado pelo erro de deserialização da API.
        Volumes: {
          Weight: totalWeightKg,
          Length: Math.max(16, order.boxDimensions?.length || 15),
          Height: Math.max(2, order.boxDimensions?.height || 10),
          Width: Math.max(11, order.boxDimensions?.width || 15),
          DeclaredValue: orderValue
        },
        Quotation: {
          ShippingServiceCode: pick(matchedQuote, 'shippingServiceCode', 'ShippingServiceCode'),
          ShippingServiceName: pick(matchedQuote, 'shippingServiceName', 'ShippingServiceName'),
          Carrier: pick(matchedQuote, 'carrier', 'Carrier'),
          CarrierCode: pick(matchedQuote, 'carrierCode', 'CarrierCode'),
          ShippingPrice: pick(matchedQuote, 'shippingPrice', 'ShippingPrice'),
          DeliveryTime: pick(matchedQuote, 'deliveryTime', 'DeliveryTime') || 0,
          // Ecoa de volta o mesmo objeto Services que a pós-cotação retornou pra essa opção —
          // sem isso a emissão pode rejeitar com erro genérico (2999).
          Services: (() => {
            const svc = pick(matchedQuote, 'services', 'Services') || {};
            return {
              DeclaredValue: pick(svc, 'declaredValue', 'DeclaredValue') ?? false,
              ReceiptNotification: pick(svc, 'receiptNotification', 'ReceiptNotification') ?? false,
              OwnHand: pick(svc, 'ownHand', 'OwnHand') ?? false
            };
          })(),
          SessionId: sessionId
        }
      }];

      console.log('Frenet oneclick payload:', JSON.stringify(oneclickPayload, null, 2));

      const frenetRes = await fetch(`${frenetOrdersUrl}/orders/oneclick`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'token': frenetToken,
          'x-partner-token': frenetPartnerToken,
          // Header opcional da Frenet pra formato da etiqueta — sem ele, sai em A4.
          'x-printing-format': 'A6'
        },
        body: JSON.stringify(oneclickPayload)
      });

      const frenetText = await frenetRes.text();
      console.log('Frenet oneclick response:', frenetText.substring(0, 600));

      let frenetData: any;
      try {
        frenetData = JSON.parse(frenetText);
      } catch {
        throw new Error('Resposta inválida da Frenet ao gerar etiqueta.');
      }

      // Fallback de saldo insuficiente: tenta criar o pedido SEM pagar (POST /orders, sem
      // oneclick) — fica pendente na Frenet, equivalente ao "carrinho" do Melhor Envio. O
      // pagamento e a impressão da etiqueta precisam ser finalizados no painel da Frenet.
      const tryCreatePendingFrenetOrder = async (transactionUrl: string | null) => {
        try {
          const pendingRes = await fetch(`${frenetOrdersUrl}/orders`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'token': frenetToken,
              'x-partner-token': frenetPartnerToken,
              'x-printing-format': 'A6'
            },
            body: JSON.stringify(oneclickPayload)
          });
          const pendingText = await pendingRes.text();
          const pendingData = JSON.parse(pendingText);
          const pendingItem = pick(pendingData, 'items', 'Items')?.[0];
          const pendingErrors = pendingItem ? pick(pendingItem, 'errors', 'Errors') : null;
          if (!pendingRes.ok || !pendingItem || (pendingErrors && pendingErrors.length > 0)) {
            console.warn('Frenet: fallback /orders (pendente) também falhou:', pendingText.substring(0, 400));
            return null;
          }
          const pendingShipmentId = pick(pendingItem, 'shipmentId', 'ShipmentId');
          return NextResponse.json({
            success: true,
            inCart: true,
            message: 'Sem saldo na carteira Frenet — pedido criado, mas é necessário pagar e imprimir a etiqueta no painel da Frenet (painel.frenet.com.br).',
            shipmentId: String(pendingShipmentId || ''),
            trackingNumber: String(pendingShipmentId || ''),
            shippingProvider: 'frenet',
            frenetServiceCode: pick(matchedQuote, 'shippingServiceCode', 'ShippingServiceCode') || null,
            transactionUrl
          });
        } catch (e) {
          console.warn('Frenet: erro no fallback /orders (pendente):', e);
          return null;
        }
      };

      if (!frenetRes.ok) {
        const detail = pick(frenetData, 'details', 'Details')?.[0];
        if (pick(detail, 'code', 'Code') === 3000) {
          const transactionUrl = pick(frenetData, 'transactionUrl', 'TransactionUrl') || null;
          const pendingResponse = await tryCreatePendingFrenetOrder(transactionUrl);
          if (pendingResponse) return pendingResponse;
          return NextResponse.json({
            error: 'Saldo insuficiente na carteira Frenet.',
            transactionUrl
          }, { status: 402 });
        }
        const errMsg = pick(frenetData, 'message', 'Message') || pick(detail, 'message', 'Message') || `Frenet HTTP ${frenetRes.status}`;
        throw new Error(errMsg);
      }

      // statusBatch 2 = saldo insuficiente, retorna transactionUrl para recarregar
      const statusBatch = pick(frenetData, 'statusBatch', 'StatusBatch');
      if (statusBatch === 2) {
        const items0 = pick(frenetData, 'items', 'Items')?.[0];
        const transactionUrl = pick(frenetData, 'transactionUrl', 'TransactionUrl') || pick(items0, 'transactionUrl', 'TransactionUrl') || null;
        const pendingResponse = await tryCreatePendingFrenetOrder(transactionUrl);
        if (pendingResponse) return pendingResponse;
        return NextResponse.json({
          error: 'Saldo insuficiente na carteira Frenet.',
          transactionUrl
        }, { status: 402 });
      }

      const item = pick(frenetData, 'items', 'Items')?.[0];
      if (!item) throw new Error('Frenet não retornou dados do envio.');

      // Mesmo com HTTP 200, o item individual pode ter falhado (ex: statusBatch "Erro"/
      // "ParcialmenteProcessado") — sem checar isso, retornaríamos "sucesso" com tudo null.
      const itemErrors = pick(item, 'errors', 'Errors');
      if (itemErrors && itemErrors.length > 0) {
        const errDetail = itemErrors.map((e: any) => `[${pick(e, 'code', 'Code')}] ${pick(e, 'message', 'Message')}`).join('; ');
        throw new Error(`Frenet não conseguiu processar o envio: ${errDetail}`);
      }

      const labelUrl = pick(item, 'labelUrl', 'LabelUrl') || null;
      const trackingUrl = pick(item, 'trackingUrl', 'TrackingUrl') || null;
      const declarationUrl = pick(item, 'declarationUrl', 'DeclarationUrl') || null;
      const shipmentIdValue = pick(item, 'shipmentId', 'ShipmentId');

      // O rastreio (app/api/shipping/track) precisa do código real da transportadora
      // (ex: PY943133131BR), não do ShipmentId interno da Frenet. Esse código vem embutido
      // no final da TrackingUrl (ex: http://rastreio.../COR/PY943133131BR).
      const trackingCodeFromUrl = trackingUrl
        ? String(trackingUrl).split('/').filter(Boolean).pop()
        : null;

      // LabelUrl/DeclarationUrl da Frenet são páginas HTML de "preview de impressão", não um
      // PDF — por isso abre no navegador em vez de baixar. Pra baixar um PDF de verdade (igual
      // Correios/TEX), buscamos o PDF já combinado (etiqueta + declaração) via
      // /shipments/batch/label/generate e servimos pelo nosso proxy local.
      let finalLabelUrl = labelUrl;
      let finalDeclarationUrl = declarationUrl;
      let labelIncludesDeclaration = false;
      try {
        const batchRes = await fetch(`${frenetOrdersUrl}/shipments/batch/label/generate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'token': frenetToken,
            'x-partner-token': frenetPartnerToken,
            'x-printing-format': 'A6'
          },
          body: JSON.stringify([Number(shipmentIdValue)])
        });
        const batchText = await batchRes.text();
        const batchData = JSON.parse(batchText);
        const documentBase64 = pick(batchData, 'document', 'Document');
        if (batchRes.ok && documentBase64) {
          const pdfBuffer = Buffer.from(documentBase64, 'base64');
          const cacheKey = String(shipmentIdValue);
          frenetLabelCache.set(cacheKey, pdfBuffer);
          setTimeout(() => frenetLabelCache.delete(cacheKey), 30 * 60 * 1000);
          finalLabelUrl = `/api/shipping/label?tipo=frenet&token=${encodeURIComponent(cacheKey)}`;
          // O PDF combinado já inclui a declaração (quando existe) — evita abrir uma segunda janela.
          if (declarationUrl) {
            labelIncludesDeclaration = true;
            finalDeclarationUrl = null;
          }
        } else {
          console.warn('Frenet: não gerou PDF combinado via batch/label/generate, usando LabelUrl da Frenet (abre no navegador):', batchText.substring(0, 300));
        }
      } catch (pdfErr) {
        console.warn('Frenet: erro ao buscar PDF combinado via batch/label/generate:', pdfErr);
      }

      return NextResponse.json({
        success: true,
        labelUrl: finalLabelUrl,
        trackingUrl,
        declarationUrl: finalDeclarationUrl,
        labelIncludesDeclaration,
        shipmentId: String(shipmentIdValue || ''),
        trackingNumber: trackingCodeFromUrl || String(shipmentIdValue || ''),
        shippingProvider: 'frenet',
        // Rastreio da Frenet (/tracking/trackinginfo) exige o ShippingServiceCode junto do
        // TrackingNumber — sem ele, transportadoras como JadLog não são encontradas.
        frenetServiceCode: pick(matchedQuote, 'shippingServiceCode', 'ShippingServiceCode') || null
      });
    }

    // Lógica existente para Melhor Envio
    const token = process.env.MELHOR_ENVIO_TOKEN;
    if (!token) return NextResponse.json({ error: 'Token Melhor Envio não configurado.' }, { status: 500 });

    const MELHOR_ENVIO_URL = (process.env.MELHOR_ENVIO_URL || 'https://sandbox.melhorenvio.com.br')
      .replace(/\/$/, '');

    // 1. Add to cart
    let serviceId = selectedOption.id.toString();
    const match = serviceId.match(/\d+/);
    if (match) {
        serviceId = match[0];
    }
    
    const isNonCommercial = !order.invoiceKey;
    const orderValue = parseFloat(rawOrder.insuranceValue || rawOrder.invoiceValue || '1') || 1;
    const insuranceTotal = withInsurance ? Math.max(1, orderValue) : 0;

    // Service IDs suportados pelo Pegaki (pontos multi-carrier: Loggi, Buslog, J&T, etc.)
    const PEGAKI_SERVICE_IDS = new Set([1, 2, 12, 17, 22, 27, 31, 33]);
    // Service IDs exclusivos do Jadlog (.Package e .Com) — requerem agência Jadlog parceira
    const JADLOG_SERVICE_IDS = new Set([3, 4]);
    // Service IDs exclusivos do Loggi Ponto (drop-off na agência Loggi, não Pegaki)
    const LOGGI_PONTO_SERVICE_IDS = new Set([32, 34]);
    const meServiceId = parseInt(serviceId, 10);

    const cartPayload = {
      service: meServiceId,
      agency: (() => {
        if (!isMelhorEnvio) return selectedOption.agency?.id;

        if (PEGAKI_SERVICE_IDS.has(meServiceId)) {
          // Ponto Pegaki multi-carrier (Reobot 38686 para BH)
          const envId = selectedOriginType === 'BH'
            ? process.env.MELHOR_ENVIO_AGENCY_BH_ID
            : process.env.MELHOR_ENVIO_AGENCY_CRV_ID;
          return envId ? parseInt(envId) : selectedOption.agency?.id;
        }

        if (JADLOG_SERVICE_IDS.has(meServiceId)) {
          // Agência Jadlog exclusiva (Reobot parceiro Jadlog 33729 para BH)
          const envId = selectedOriginType === 'BH'
            ? process.env.MELHOR_ENVIO_JADLOG_AGENCY_BH_ID
            : process.env.MELHOR_ENVIO_JADLOG_AGENCY_CRV_ID;
          return envId ? parseInt(envId) : selectedOption.agency?.id;
        }

        if (LOGGI_PONTO_SERVICE_IDS.has(meServiceId)) {
          // Agência Loggi Ponto exclusiva (Buritis Cartuchos 31220 para BH)
          const envId = selectedOriginType === 'BH'
            ? process.env.MELHOR_ENVIO_LOGGI_PONTO_AGENCY_BH_ID
            : process.env.MELHOR_ENVIO_LOGGI_PONTO_AGENCY_CRV_ID;
          return envId ? parseInt(envId) : selectedOption.agency?.id;
        }

        return selectedOption.agency?.id;
      })(),
      from: {
        ...origin,
        document: isOriginPJ ? undefined : (originCpf || undefined),
        company_document: isOriginPJ ? (originCnpj || undefined) : undefined,
        state_register: isNonCommercial ? 'ISENTO' : '',
      },
      to: {
        name: order.clientName,
        phone: order.phone?.replace(/\D/g, '') || '00000000000',
        email: order.email || 'cliente@exemplo.com',
        document: destCpfCnpj.length === 11 ? destCpfCnpj : undefined,
        company_document: destCpfCnpj.length === 14 ? destCpfCnpj : undefined,
        state_register: isNonCommercial ? 'ISENTO' : '',
        address: order.addressDetails?.street || (order.address ? order.address.split(',')[0] : 'Rua Padrão'),
        number: order.addressDetails?.number || (order.address ? order.address.split(',')[1] : 'S/N'),
        complement: order.addressDetails?.complement || '',
        district: order.addressDetails?.district || (order.address ? order.address.split(',')[3] : 'Centro'),
        city: order.addressDetails?.city || (order.address ? order.address.split(',')[4] : 'São Paulo'),
        state_abbr: (order.addressDetails?.state || (order.address ? order.address.split(',')[5] : 'SP') || 'SP').trim().substring(0, 2),
        postal_code: destCep,
        country_id: 'BR'
      },
      // unitary_value é por unidade — o Melhor Envio multiplica pela quantidade na declaração.
      products: shipment!.items.map(item => ({
        name: item.name.substring(0, 50),
        quantity: String(item.quantity),
        unitary_value: Math.max(0.01, item.unitValue).toFixed(2),
      })),
      volumes: [{
          height: Math.max(2, order.boxDimensions?.height || 10),
          width: Math.max(11, order.boxDimensions?.width || 10),
          length: Math.max(16, order.boxDimensions?.length || 10),
          weight: totalWeightKg
      }],
      options: {
          insurance_value: insuranceTotal,
          receipt: false,
          own_hand: false,
          reverse: false,
          non_commercial: isNonCommercial,
          invoice: order.invoiceKey ? { key: order.invoiceKey } : undefined,
      }
    };

    const cartResponse = await fetch(`${MELHOR_ENVIO_URL}/api/v2/me/cart`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token.trim()}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
      },
      body: JSON.stringify(cartPayload)
    });

    if (!cartResponse.ok) {
        const errorData = await cartResponse.text();
        console.error('ME /cart error:', cartResponse.status, errorData);
        return NextResponse.json({ error: `Erro ao adicionar ao carrinho: ${errorData.substring(0, 300)}` }, { status: 500 });
    }

    const cartData = JSON.parse(await cartResponse.text());
    const cartId = cartData.id;

    // 2. Checkout
    const checkoutResponse = await fetch(`${MELHOR_ENVIO_URL}/api/v2/me/shipment/checkout`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
      },
      body: JSON.stringify({ orders: [cartId] })
    });

    if (!checkoutResponse.ok) {
        const errorData = await checkoutResponse.text();
        console.warn('Erro no checkout mas carrinho foi preenchido:', checkoutResponse.status, errorData);
        // Retorna sucesso com inCart = true em vez de erro
        return NextResponse.json({ 
            success: true, 
            inCart: true,
            shipmentId: cartId,
            shippingProvider: 'melhorenvio',
            message: 'A etiqueta foi gerada e enviada para o seu carrinho no Melhor Envio. Você precisa acessar o Melhor Envio para realizar o pagamento.'
        });
    }

    // 3. Generate label (required before print)
    const generateResponse = await fetch(`${MELHOR_ENVIO_URL}/api/v2/me/shipment/generate`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
      },
      body: JSON.stringify({ orders: [cartId] })
    });

    if (!generateResponse.ok) {
        const errorData = await generateResponse.text();
        console.warn('ME /generate error:', generateResponse.status, errorData);
        return NextResponse.json({
            success: true,
            inCart: true,
            shipmentId: cartId,
            shippingProvider: 'melhorenvio',
            message: 'Pagamento processado, mas a geração da etiqueta falhou. Acesse o Melhor Envio para gerá-la manualmente.'
        });
    }

    // 3b. Fetch tracking number and DACE URL — both assigned after generate
    let meTrackingNumber: string | null = null;
    let meDaceUrl: string | null = null;
    try {
        const orderRes = await fetch(`${MELHOR_ENVIO_URL}/api/v2/me/orders/${cartId}`, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Accept': 'application/json',
                'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
            }
        });
        if (orderRes.ok) {
            const orderData = await orderRes.json();
            meTrackingNumber = orderData.tracking || null;
        }
    } catch (e) {
        console.warn('ME: falha ao buscar tracking após generate:', e);
    }

    if (isNonCommercial) {
        try {
            const daceRes = await fetch(
                `${MELHOR_ENVIO_URL}/api/v2/me/imprimir/dace/pdf/${cartId}`,
                {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Accept': 'application/json',
                        'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
                    }
                }
            );
            if (daceRes.ok) {
                const daceData = await daceRes.json();
                meDaceUrl = daceData.pdf || daceData.url || null;
                console.log('ME DACE URL obtida:', meDaceUrl);
            } else {
                console.warn('ME: DACE não disponível ainda:', daceRes.status);
            }
        } catch (e) {
            console.warn('ME: falha ao buscar DACE:', e);
        }
    }

    // 4. Print label
    const printResponse = await fetch(`${MELHOR_ENVIO_URL}/api/v2/me/shipment/print`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'CoffeeCRM (biolucas@gmail.com)'
      },
      body: JSON.stringify({ mode: 'public', orders: [cartId] })
    });

    if (!printResponse.ok) {
        const errorData = await printResponse.text();
        console.warn('ME /print error:', printResponse.status, errorData);
        return NextResponse.json({
            success: true,
            inCart: true,
            trackingNumber: meTrackingNumber,
            dceUrl: meDaceUrl,
            shipmentId: cartId,
            shippingProvider: 'melhorenvio',
            message: 'Etiqueta gerada e paga, mas a impressão falhou. Acesse o Melhor Envio para imprimir.'
        });
    }

    const printData = JSON.parse(await printResponse.text());

    return NextResponse.json({
        success: true,
        labelUrl: printData.url,
        trackingNumber: meTrackingNumber,
        dceUrl: meDaceUrl,
        shipmentId: cartId,
        shippingProvider: 'melhorenvio'
    });
  } catch (error: any) {
    console.error('Erro na emissão de etiqueta:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}