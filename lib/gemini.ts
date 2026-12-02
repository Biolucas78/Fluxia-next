import { GoogleGenAI, Type, ThinkingLevel, type GenerateContentParameters, type GenerateContentResponse } from "@google/genai";
import { enrichOrderDataAsync, loadCustomersForMatching } from "./customerService";
import { cleanPhone } from "./parser";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Modelos em ordem de preferência (plano gratuito). Medido em 2026-12 com o prompt real de pedidos:
// 3.5-flash-lite ~1,5s, 3.1-flash-lite ~5s, 3.5-flash ~6s (pensando pouco) — o 3.5-flash com
// "pensamento" padrão levava ~8s e era o mais congestionado ("modelo sobrecarregado").
// Cada modelo tem fila própria no Google: se um estiver ocupado, passa na hora para o próximo.
const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];
// Modelos "lite" já respondem sem pensar; o flash normal pensa ~900 tokens se não for limitado.
const LOW_THINKING_MODELS = new Set(['gemini-3.5-flash']);
const CALL_TIMEOUT_MS = 25000;

export const GEMINI_BUSY_MESSAGE =
  'A IA do Google está sobrecarregada agora (plano gratuito). Tente de novo em alguns segundos ou use o preenchimento manual.';

// Erros que valem tentar em outro modelo: ocupado, limite, fora do ar, tempo esgotado ou modelo descontinuado.
function isRetryableGeminiError(e: any): boolean {
  const msg = `${e?.status || ''} ${e?.message || ''} ${e?.name || ''}`.toLowerCase();
  // ("rate limit" por extenso: "rate" sozinho casaria com "generateContent", presente em toda mensagem de erro)
  return ['429', '500', '503', '504', '404', 'quota', 'rate limit', 'rate_limit', 'overload', 'unavailable', 'congestion',
    'resource_exhausted', 'deadline', 'timeout', 'timed out', 'abort', 'not found', 'no longer available', 'internal',
    'fetch failed', 'network'].some(k => msg.includes(k));
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  for (let round = 0; round < 2; round++) {
    for (const model of GEMINI_MODELS) {
      try {
        const t = Date.now();
        const response = await ai.models.generateContent({
          ...params,
          model,
          config: {
            ...params.config,
            ...(LOW_THINKING_MODELS.has(model) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            httpOptions: { timeout: CALL_TIMEOUT_MS },
          },
        });
        console.log(`[Gemini] ${model} respondeu em ${((Date.now() - t) / 1000).toFixed(1)}s`);
        return response;
      } catch (e: any) {
        if (!isRetryableGeminiError(e)) throw e;
        console.warn(`[Gemini] ${model} indisponível (${(e?.message || '').slice(0, 120)}), tentando o próximo...`);
      }
    }
    // Todos ocupados: espera um pouco e faz mais uma rodada
    if (round === 0) await sleep(3000);
  }
  throw new Error(GEMINI_BUSY_MESSAGE);
}

export async function parseOrderWithGemini(text: string) {
  const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  console.log("Using API Key (first 4 chars):", apiKey ? apiKey.substring(0, 4) : "None");
  if (!apiKey) {
    throw new Error("Chave de API do Gemini não configurada.");
  }
  const ai = new GoogleGenAI({ apiKey: apiKey as string });
  
  // Limit input text to 15,000 characters for batch processing
  const sanitizedText = text.trim().slice(0, 15000);
  
  if (!sanitizedText) return null;

  // Baixa a lista de clientes enquanto a IA trabalha (uma vez só, não uma vez por pedido)
  const customersPromise = loadCustomersForMatching();

  try {
    const model = generateWithFallback(ai, {
      contents: `Analise o seguinte texto contendo um ou mais pedidos de café e extraia as informações estruturadas em uma lista de pedidos.
    
    REGRAS DE INTERPRETAÇÃO (CRÍTICO):
    1. MÚLTIPLOS PEDIDOS: O texto pode conter vários pedidos de clientes diferentes. Identifique cada um separadamente.
    2. AMOSTRAS (GATILHO "AMOSTRA"):
       - Se a palavra "amostra" (ou "amostras") estiver presente, marque o pedido como "isSample": true.
       - Extraia: "Nome da Empresa", "Nome do responsável", "CNPJ", "Endereço com CEP".
       - Formate o "clientName" como: "(Empresa) - (Responsável)".
       - Identifique se a amostra é "moído" ou "grãos".
       - PROIBIDO: Não repita o nome da empresa ou do responsável no campo "address".
       - Se for amostra, gere AUTOMATICAMENTE estes 6 produtos com a moagem identificada:
         * 1x Catuaí 250g
         * 1x Bourbon 40g
         * 1x Torra Clara 40g
         * 1x Torra Intensa 40g
         * 1x Yellow 40g
         * 1x Gourmet 40g
    3. CAMPO ENDEREÇO (CATCH-ALL):
       - O campo "address" deve conter APENAS informações que não foram mapeadas para "clientName", "cnpj" ou "products".
       - PROIBIDO: Não repita o nome do cliente ou o CNPJ dentro do campo "address".
       - Se o texto NÃO contiver informações de endereço (como rua, CEP, cidade, ponto de referência), deixe o campo "address" como uma string vazia "".
       - Use este campo para: CEP, logradouro, bairro, cidade, pontos de referência, horários de entrega, telefones extras ou observações que sobraram do texto.
       - REGRA: Se após identificar cliente, cnpj e produtos não sobrar nenhuma informação relevante no texto, "address" deve ser "".
    4. PEDIDOS NORMAIS:
       - Para cada item, identifique (Quantidade), (Tipo/Variedade), (Peso), (Moagem) e (Notas Adicionais).
       - Se não mencionado, assuma "250g".
       - DripCoffee em CAIXA (padrão quando não diz "unidade"/"un"/"avulso"): nome = "DripCoffee Cx", peso = "Cx", moagem = "N/A". Caixa nunca é personalizada.
       - DripCoffee em UNIDADES avulsas: nome = "DripCoffee" (Catuaí) ou "DripCoffee Bourbon" / "DripCoffee Gourmet" / "DripCoffee Yellow" conforme o café citado; peso = "Un", moagem = "N/A". Se for personalizado, aplique a regra 7b (ex: "DripCoffee Bourbon personalizado").
    5. MAPEAMENTO DE TIPOS:
       - "Torra media" ou "Torra média" -> "Catuaí".
       - "Bourbon" ou "Bourbon" -> "Bourbon".
       - "Torra intensa" -> "Torra Intensa".
    6. MOAGEM (CRÍTICO): O campo "grindType" deve conter EXATAMENTE uma das três strings abaixo — sem variações, sem acentuação diferente, sem maiúsculas:
       - "moído"  → para qualquer variante: moido, Moído, Moido, moido, moldo, etc.
       - "grãos"  → para qualquer variante: grao, Grão, Graos, Grãos, graos, grão, etc.
       - "N/A"    → quando não se aplica (ex: DripCoffee)
       NUNCA retorne: "Grãos", "Moído", "grao", "graos", "moido" ou qualquer outra forma.
    7. NOME DO PRODUTO: Não inclua a palavra "Café".
    7b. PRODUTO PERSONALIZADO (CRÍTICO): Quando o produto for descrito como "personalizado" (ex: "Catuaí personalizado", "250g personalizado", "café personalizado"), a palavra "personalizado" deve ser adicionada ao final do campo "name" — NUNCA em "productionNotes". Ex: name = "Catuaí personalizado", weight = "250g", grindType = "grãos". O campo "productionNotes" deve ser usado APENAS para notas que não sejam "personalizado" (ex: data de entrega especial, observação de embalagem).
    8. TELEFONE: O campo "phone" deve conter APENAS o número de telefone. Se o texto for longo e não parecer um telefone, deixe vazio ou extraia apenas os dígitos do telefone. Se não houver telefone, retorne "" (vazio) — nunca "whatsapp", "null", "N/A" ou texto inventado.
    9. FLEXIBILIDADE (CRÍTICO): Se o formato da mensagem for incomum ou bagunçado, use o contexto para identificar o que é o nome do cliente, o que é o endereço e o que são os produtos. Priorize a extração correta dos produtos mesmo que o endereço esteja incompleto ou misturado. Se houver dúvidas sobre o que é o nome do cliente, use a primeira linha ou a identificação mais clara de pessoa/empresa.
    10. CONDIÇÃO DE PAGAMENTO: Identifique a condição de pagamento se mencionada (ex: "A vista", "15 dias", "21 dias", "30 dias", "2x"). Se não mencionada, use "A vista".
    11. ORIGEM DO PEDIDO: Identifique a origem do pedido se mencionada. As origens possíveis são: 'whatsapp', 'Wix', 'Amazon', 'Meli', 'CRM'. Se não for mencionada, assuma 'whatsapp'.
    12. DATA DO PEDIDO: Identifique a data do pedido se mencionada no texto (ex: "ontem", "dia 15", "15/04"). Se não houver menção, deixe vazio. O formato ideal é YYYY-MM-DD, mas pode extrair como string livre se não for possível converter.
    
    Texto do pedido:
    ${sanitizedText}
    
    Retorne APENAS um objeto JSON válido com uma lista de pedidos, sem explicações adicionais:
    {
      "orders": [
        {
          "clientName": "Nome do Cliente",
          "cnpj": "CNPJ (se houver)",
          "cpf": "CPF (se houver)",
          "phone": "Telefone (se houver)",
          "address": "Endereço (se houver, sem o nome do cliente e sem o CNPJ/CPF)",
          "cep": "CEP (se houver, apenas números)",
          "number": "Número da residência (se houver)",
          "complement": "Complemento (se houver)",
          "paymentCondition": "Condição de pagamento (A vista, 15 dias, 21 dias, 30 dias, 2x)",
          "observations": "Observações gerais do pedido",
          "isSample": true/false,
          "origin": "whatsapp, Wix, Amazon, Meli, ou CRM",
          "orderDate": "Data do pedido (YYYY-MM-DD ou texto livre)",
          "products": [
            {
              "quantity": 10,
              "name": "Bourbon",
              "weight": "250g",
              "grindType": "grãos",
              "productionNotes": "Notas"
            }
          ]
        }
      ]
    }`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            orders: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  clientName: { type: Type.STRING },
                  cnpj: { type: Type.STRING },
                  cpf: { type: Type.STRING },
                  phone: { type: Type.STRING },
                  address: { type: Type.STRING },
                  cep: { type: Type.STRING },
                  number: { type: Type.STRING },
                  complement: { type: Type.STRING },
                  paymentCondition: { 
                    type: Type.STRING,
                    description: "Condição de pagamento: A vista, 15 dias, 21 dias, 30 dias, 2x"
                  },
                  observations: { type: Type.STRING },
                  isSample: { type: Type.BOOLEAN },
                  origin: {
                    type: Type.STRING,
                    description: "Origem do pedido: whatsapp, Wix, Amazon, Meli, ou CRM"
                  },
                  orderDate: {
                    type: Type.STRING,
                    description: "Data do pedido (YYYY-MM-DD ou texto livre)"
                  },
                  products: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        quantity: { type: Type.NUMBER },
                        name: { type: Type.STRING },
                        weight: { type: Type.STRING },
                        grindType: { type: Type.STRING, enum: ['moído', 'grãos', 'N/A'] },
                        productionNotes: { type: Type.STRING }
                      },
                      required: ["quantity", "name", "weight", "grindType"]
                    }
                  }
                },
                required: ["clientName", "products"]
              }
            }
          },
          required: ["orders"]
        }
      }
    });

    const response = await model;
    console.log("Gemini response text:", response.text);
    let rawText = response.text || '';
    
    // Handle potential markdown wrapping
    rawText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    
    if (!rawText) {
      console.error("Gemini returned empty response");
      throw new Error("A IA não retornou nenhum conteúdo.");
    }
    
    let parsed;
    try {
      parsed = JSON.parse(rawText);
      console.log("Parsed JSON:", parsed);
    } catch (e) {
      console.error("Failed to parse JSON:", rawText);
      throw new Error("Falha ao processar a resposta da IA. O formato não é um JSON válido.");
    }
    
    // Enriquece pedidos sequencialmente (evita burst de chamadas simultâneas à API)
    if (parsed.orders) {
      const customers = await customersPromise;
      const enrichedOrders = [];
      for (let i = 0; i < parsed.orders.length; i++) {
        const order = parsed.orders[i];
        const sanitized = {
          ...order,
          phone: cleanPhone(order.phone).slice(0, 50)
        };

        // Enrich with customer database and ViaCEP if fields are missing
        let enriched = await enrichOrderDataAsync(sanitized, customers);

        // A leitura principal já traz número, complemento, CEP e documento. Só chama a IA de novo
        // quando há endereço mas faltou o número (antes chamava sempre, porque todo cliente tem
        // CPF *ou* CNPJ e a regra exigia os dois — dobrava o tempo e as chances de "ocupado").
        if (enriched.address && !enriched.number) {
          const viaCepStreet = enriched.addressDetails?.street;
          const extracted = await parseAddressWithGemini(enriched.address, viaCepStreet);

          if (extracted) {
            enriched = {
              ...enriched,
              number: enriched.number || extracted.number || '',
              complement: enriched.complement || extracted.complement || '',
              cpf: enriched.cpf || extracted.cpf || '',
              cnpj: enriched.cnpj || extracted.cnpj || '',
              phone: enriched.phone || extracted.phone || '',
              cep: enriched.cep || extracted.cep || ''
            };

            if (enriched.addressDetails) {
              enriched.addressDetails.number = enriched.number;
              enriched.addressDetails.complement = enriched.complement;
            }
          }
        }

        enrichedOrders.push(enriched);
      }
      parsed.orders = enrichedOrders;
    }
    
    return parsed;
  } catch (e: any) {
    console.error("Erro ao parsear JSON do Gemini:", e);
    throw new Error(e.message || "Erro desconhecido ao processar pedidos.");
  }
}

export async function parseAddressWithGemini(addressString: string, viaCepStreet?: string) {
  if (!addressString) return null;

  const apiKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Chave de API do Gemini não configurada.");
  }
  const ai = new GoogleGenAI({ apiKey: apiKey as string });

  const contextPrompt = viaCepStreet 
    ? `\n\nCONTEXTO: Sabemos que a rua (obtida via CEP) é "${viaCepStreet}". Use isso para ajudar a identificar qual é o número e o complemento no texto abaixo.`
    : '';

  try {
    const response = await generateWithFallback(ai, {
      contents: `Analise o seguinte endereço e extraia as informações estruturadas. Procure também por CPF ou CNPJ se estiverem presentes no texto do endereço.${contextPrompt}
      
      TEXTO: "${addressString}"
      
      REGRAS:
      1. TELEFONE: Extraia apenas o número de telefone. Se houver muito texto, ignore o que não for telefone. Se não houver telefone, retorne "" (vazio) — nunca invente um texto.
      2. CPF/CNPJ: Remova formatação se possível, mas mantenha os dígitos.
      3. NÚMERO E COMPLEMENTO: Se o contexto da rua for fornecido, procure o número e complemento que vêm logo após ou perto do nome da rua.
      
      Retorne um objeto JSON:
      {
        "number": "...",
        "complement": "...",
        "phone": "...",
        "cnpj": "...",
        "cpf": "...",
        "cep": "..."
      }`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            number: { type: Type.STRING },
            complement: { type: Type.STRING },
            phone: { type: Type.STRING },
            cnpj: { type: Type.STRING },
            cpf: { type: Type.STRING },
            cep: { type: Type.STRING }
          },
          required: ["number", "complement", "phone", "cnpj", "cpf", "cep"]
        }
      }
    });

    let rawText = response.text || '{}';
    rawText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(rawText);
    parsed.phone = cleanPhone(parsed.phone).slice(0, 50);
    return parsed;
  } catch (e) {
    console.error("Erro ao parsear endereço com Gemini:", e);
    return null;
  }
}