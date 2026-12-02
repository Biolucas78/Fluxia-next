// Consulta de CNPJ na base pública da Receita (publica.cnpj.ws — gratuita, ~3 consultas/min)
// Compartilhado entre a página Clientes e o cadastro de cliente novo na entrada de pedidos.

export async function fetchCnpj(cnpjRaw: string): Promise<any> {
  const cnpj = (cnpjRaw || '').replace(/\D/g, '');
  if (cnpj.length !== 14) throw new Error('CNPJ deve ter 14 dígitos.');
  const res = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`);
  if (!res.ok) {
    if (res.status === 404) throw new Error('CNPJ não encontrado na base pública.');
    if (res.status === 429) throw new Error('Limite de consultas atingido. Aguarde um momento.');
    throw new Error('Erro ao consultar CNPJ (status ' + res.status + ').');
  }
  return res.json();
}

// IE da consulta de CNPJ (publica.cnpj.ws): a ativa do estado da empresa; senão, qualquer ativa
export function pickInscricaoEstadual(est: any): string {
  const ies: any[] = est?.inscricoes_estaduais || [];
  const ativas = ies.filter(i => i.ativo !== false);
  const doEstado = ativas.find(i => i.estado?.sigla === est?.estado?.sigla);
  return (doEstado || ativas[0])?.inscricao_estadual || '';
}

// Regime pela consulta de CNPJ: MEI > Simples Nacional > Regime Normal.
// Só referência: a API do Bling não grava o regime do contato (testado em 2026-11 — aceita o PUT e ignora
// `codigoRegimeTributario` e `regimeTributario`), então ele precisa ser marcado na tela do Bling.
export function regimeFromCNPJ(data: any): string {
  if (data?.simples?.mei === 'Sim') return 'MEI';
  if (data?.simples?.simples === 'Sim') return 'Simples Nacional';
  return data?.simples ? 'Regime Normal' : '';
}

/** Converte a resposta da Receita no formato do formulário de cliente (mesmo de Clientes) */
export function cnpjToCustomer(data: any, cnpjRaw: string) {
  const est = data?.estabelecimento || {};
  const telefone = est.ddd1 && est.telefone1 ? `(${est.ddd1}) ${est.telefone1}` : '';
  return {
    nome: data?.razao_social || '',
    // Nome fantasia vem no estabelecimento, não no topo da resposta
    fantasia: est.nome_fantasia || data?.nome_fantasia || '',
    tipo: 'J',
    numeroDocumento: (cnpjRaw || '').replace(/\D/g, ''),
    email: est.email || '',
    celular: telefone,
    ie: pickInscricaoEstadual(est),
    isentoIE: false,
    // Maioria dos clientes CNPJ é contribuinte de ICMS
    contribuinte: '1',
    regimeReceita: regimeFromCNPJ(data),
    situacaoCadastral: est.situacao_cadastral || '',
    endereco: {
      geral: {
        cep: (est.cep || '').replace(/\D/g, ''),
        uf: est.estado?.sigla || '',
        municipio: est.cidade?.nome || '',
        bairro: est.bairro || '',
        // Só a rua — número e complemento vão nos campos próprios (senão o Bling repete o número)
        endereco: [est.tipo_logradouro, est.logradouro].filter(Boolean).join(' '),
        numero: est.numero || '',
        complemento: est.complemento || '',
      },
    },
  };
}

/**
 * Campos que a nota fiscal precisa e estão faltando no cadastro.
 * Vazio = pode cadastrar no Bling.
 */
export function missingFiscalFields(c: any): string[] {
  const missing: string[] = [];
  const digits = (s: any) => String(s || '').replace(/\D/g, '');
  const doc = digits(c?.numeroDocumento);
  const g = c?.endereco?.geral || {};
  if (!(c?.nome || '').trim()) missing.push(c?.tipo === 'J' ? 'razão social' : 'nome');
  if (c?.tipo === 'J' ? doc.length !== 14 : doc.length !== 11) missing.push(c?.tipo === 'J' ? 'CNPJ' : 'CPF');
  if (digits(g.cep).length !== 8) missing.push('CEP');
  if (!(g.endereco || '').trim()) missing.push('rua');
  if (!(g.numero || '').trim()) missing.push('número');
  if (!(g.bairro || '').trim()) missing.push('bairro');
  if (!(g.municipio || '').trim()) missing.push('cidade');
  if ((g.uf || '').trim().length !== 2) missing.push('UF');
  if (String(c?.contribuinte) === '1' && !c?.isentoIE && !(c?.ie || '').trim()) missing.push('inscrição estadual (contribuinte de ICMS)');
  return missing;
}
