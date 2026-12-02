import { getDoc, setDoc, doc } from 'firebase/firestore';
import { getFirebaseInstances } from '@/lib/firebase';

export async function getValidBlingToken() {
  const { db } = getFirebaseInstances();
  const docSnap = await getDoc(doc(db, 'bling_config', 'tokens'));
  
  if (!docSnap.exists()) {
    return null;
  }

  let tokens = docSnap.data();
  const now = Date.now();
  
  // Check if token is expired or about to expire (within 1 minute)
  if (tokens.expires_at && now >= tokens.expires_at - 60000) {
    console.log('Token is expired or expiring soon, attempting refresh...');
    const refreshResponse = await fetch('/api/bling/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: tokens.refresh_token })
    });
    
    if (refreshResponse.ok) {
      const newTokens = await refreshResponse.json();
      tokens = {
        access_token: newTokens.access_token,
        refresh_token: newTokens.refresh_token,
        expires_at: Date.now() + (newTokens.expires_in * 1000),
        updated_at: Date.now()
      };
      await setDoc(doc(db, 'bling_config', 'tokens'), tokens);
      console.log('Token refreshed and saved to Firestore.');
    } else {
      console.error('Failed to refresh token:', await refreshResponse.text());
      return null;
    }
  }

  return tokens.access_token;
}

/**
 * Cria um contato novo no Bling e grava o cadastro COMPLETO em bling_customers — mesmas regras do
 * "Salvar" da página Clientes: IE só vai quando é contribuinte; o POST devolve só o ID, então busca
 * o contato completo (GET) e grava ele (nunca um cadastro só com o ID).
 * Devolve o ID criado ou lança erro com a mensagem do Bling.
 */
export async function createBlingCustomer(customer: any, token: string): Promise<string> {
  const { db } = getFirebaseInstances();
  const contribuinte = parseInt(customer.contribuinte) || 9;
  const payload = {
    nome: customer.nome,
    fantasia: customer.fantasia,
    tipo: customer.tipo,
    situacao: 'A',
    numeroDocumento: String(customer.numeroDocumento || '').replace(/\D/g, ''),
    ie: contribuinte === 9 ? '' : (customer.isentoIE ? 'ISENTO' : customer.ie),
    indicadorIe: contribuinte,
    // Celular fica no nível principal do contato no Bling (dentro de `telefones` o Bling ignora)
    celular: customer.celular,
    email: customer.email,
    endereco: { geral: customer.endereco?.geral || {} },
  };

  const response = await fetch('/api/bling/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.data?.id) {
    throw new Error(result.error || 'Erro ao cadastrar cliente no Bling');
  }

  const savedId = String(result.data.id);
  let fullData: any = null;
  for (let attempt = 0; attempt < 2 && !fullData; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1500));
    const detailRes = await fetch(`/api/bling/customers/${savedId}`, { headers: { 'Authorization': `Bearer ${token}` } });
    const detail = await detailRes.json().catch(() => ({}));
    if (detailRes.ok && detail.data?.id) fullData = detail.data;
  }
  await setDoc(doc(db, 'bling_customers', savedId), {
    ...(fullData || { ...payload, id: Number(savedId) || savedId }),
    updatedAt: Date.now(),
  }, { merge: true });
  return savedId;
}

// Campos que só o Fluxia guarda em bling_customers (a sincronização do Bling não os traz)
const FLUXIA_ONLY_FIELDS = ['participaRecorrencia', 'mostrarNoMapa', 'contatoNome', 'tagsRecorrencia', 'observacaoRecorrencia', 'coordenadas'];

// Quando o PUT no Bling descobre que o contato verdadeiro tem outro ID (o salvo no Fluxia estava
// desatualizado), grava o cadastro completo no doc certo levando os campos do Fluxia que ainda
// faltarem lá (`overrides` sempre vence), e marca o doc antigo com `substituidoPor` para não ser mais usado.
export async function relinkBlingCustomer(oldId: string, resolvedId: string, blingData: any, oldData: any, overrides: Record<string, any> = {}) {
  const { db } = getFirebaseInstances();
  const resolvedSnap = await getDoc(doc(db, 'bling_customers', resolvedId));
  const resolvedData = resolvedSnap.exists() ? resolvedSnap.data() : {};
  const fluxiaFields: Record<string, any> = {};
  FLUXIA_ONLY_FIELDS.forEach(k => {
    if (oldData?.[k] !== undefined && oldData[k] !== null && resolvedData[k] === undefined) fluxiaFields[k] = oldData[k];
  });
  await setDoc(doc(db, 'bling_customers', resolvedId), { ...blingData, ...fluxiaFields, ...overrides, updatedAt: Date.now() }, { merge: true });
  await setDoc(doc(db, 'bling_customers', oldId), { substituidoPor: resolvedId }, { merge: true });
}
