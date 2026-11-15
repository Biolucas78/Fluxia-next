'use client';

import React, { useState, useEffect } from 'react';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import Login from '@/components/Login';
import { getValidBlingToken, relinkBlingCustomer } from '@/lib/bling-client';
import { 
  User, 
  Search, 
  Plus, 
  MapPin, 
  Phone, 
  Mail, 
  Loader2, 
  X,
  CheckCircle2,
  ExternalLink,
  Trash2,
  Save,
  Database
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { db, auth } from '@/lib/firebase';
import { collection, query, onSnapshot, orderBy, limit, doc, deleteDoc, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { toast } from 'react-hot-toast';

import MapWrapper from '@/components/MapWrapper';

const initialCustomerState = {
  id: '',
  nome: '',
  fantasia: '',
  tipo: 'F',
  numeroDocumento: '',
  regimeReceita: '',
  contribuinte: '9',
  ie: '',
  isentoIE: false,
  celular: '',
  email: '',
  mostrarNoMapa: true,
  participaRecorrencia: true,
  endereco: {
    geral: {
      cep: '',
      uf: '',
      municipio: '',
      bairro: '',
      endereco: '',
      numero: '',
      complemento: ''
    }
  }
};

// IE da consulta de CNPJ (publica.cnpj.ws): a ativa do estado da empresa; senão, qualquer ativa
function pickInscricaoEstadual(est: any): string {
  const ies: any[] = est?.inscricoes_estaduais || [];
  const ativas = ies.filter(i => i.ativo !== false);
  const doEstado = ativas.find(i => i.estado?.sigla === est?.estado?.sigla);
  return (doEstado || ativas[0])?.inscricao_estadual || '';
}

// Regime pela consulta de CNPJ: MEI > Simples Nacional > Regime Normal.
// Só referência: a API do Bling não grava o regime do contato (testado em 2026-11 — aceita o PUT e ignora
// `codigoRegimeTributario` e `regimeTributario`), então ele precisa ser marcado na tela do Bling.
function regimeFromCNPJ(data: any): string {
  if (data?.simples?.mei === 'Sim') return 'MEI';
  if (data?.simples?.simples === 'Sim') return 'Simples Nacional';
  return data?.simples ? 'Regime Normal' : '';
}

/**
 * Remove acentos de uma string
 */
function removeAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export default function ClientesPage() {
  const [customers, setCustomers] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showCNPJPanel, setShowCNPJPanel] = useState(false);
  const [cnpjInput, setCnpjInput] = useState('');
  const [isFetchingCNPJ, setIsFetchingCNPJ] = useState(false);
  const [cnpjResult, setCnpjResult] = useState<any>(null);
  const [cnpjError, setCnpjError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmittingLocal, setIsSubmittingLocal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [selectedCustomers, setSelectedCustomers] = useState<string[]>([]);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [currentCustomer, setCurrentCustomer] = useState(initialCustomerState);

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsubscribeAuth();
  }, []);

  useEffect(() => {
    if (!user) return;

    // Order alphabetically by nome
    const q = query(collection(db, 'bling_customers'), orderBy('nome', 'asc'), limit(1000));
    
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const docs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setCustomers(docs);
      setIsLoading(false);
    }, (error) => {
      console.error('Error fetching customers:', error);
      toast.error('Erro ao carregar clientes.');
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, [user]);

  if (authLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-100 dark:bg-slate-950">
        <Loader2 className="animate-spin size-8 text-primary" />
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  const filteredCustomers = customers.filter(c => {
    if (c.substituidoPor) return false;
    const search = removeAccents(searchTerm.toLowerCase());
    return (
      removeAccents((c.nome || '').toLowerCase()).includes(search) ||
      removeAccents((c.fantasia || '').toLowerCase()).includes(search) ||
      (c.numeroDocumento || '').toLowerCase().includes(search)
    );
  });

  const handleOpenModal = (customer?: any) => {
    if (customer) {
      setCurrentCustomer({
        id: customer.id ? String(customer.id) : '',
        nome: customer.nome || '',
        fantasia: customer.fantasia || '',
        tipo: customer.tipo || 'F',
        numeroDocumento: customer.numeroDocumento || '',
        regimeReceita: customer.regimeReceita || '',
        contribuinte: String(customer.indicadorIe || customer.contribuinte || '9'),
        ie: customer.ie || '',
        isentoIE: customer.ie === 'ISENTO',
        celular: customer.telefones?.celular || customer.celular || '',
        email: customer.email || '',
        mostrarNoMapa: customer.mostrarNoMapa !== false,
        participaRecorrencia: customer.participaRecorrencia !== false,
        endereco: {
          geral: {
            cep: customer.endereco?.geral?.cep || customer.endereco?.cep || '',
            uf: customer.endereco?.geral?.uf || customer.endereco?.uf || '',
            municipio: customer.endereco?.geral?.municipio || customer.endereco?.municipio || '',
            bairro: customer.endereco?.geral?.bairro || customer.endereco?.bairro || '',
            endereco: customer.endereco?.geral?.endereco || customer.endereco?.endereco || '',
            numero: customer.endereco?.geral?.numero || customer.endereco?.numero || '',
            complemento: customer.endereco?.geral?.complemento || customer.endereco?.complemento || ''
          }
        }
      });
    } else {
      setCurrentCustomer(initialCustomerState);
    }
    setShowDeleteConfirm(false);
    setIsModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCustomer.nome) {
      toast.error('O nome é obrigatório.');
      return;
    }

    setIsSubmitting(true);
    try {
      const token = await getValidBlingToken();
      if (!token) {
        toast.error('Você precisa conectar o Bling primeiro!');
        setIsSubmitting(false);
        return;
      }

      const payload = {
        nome: currentCustomer.nome,
        fantasia: currentCustomer.fantasia,
        tipo: currentCustomer.tipo,
        situacao: 'A',
        numeroDocumento: currentCustomer.numeroDocumento,
        ie: parseInt(currentCustomer.contribuinte) === 9 ? '' : (currentCustomer.isentoIE ? 'ISENTO' : currentCustomer.ie),
        indicadorIe: parseInt(currentCustomer.contribuinte),
        // Celular fica no nível principal do contato no Bling (dentro de `telefones` o Bling ignora)
        celular: currentCustomer.celular,
        // O modal não edita o telefone fixo; reenvia o atual pra edição não apagá-lo no Bling
        telefone: customers.find(c => String(c.id) === currentCustomer.id)?.telefone || '',
        email: currentCustomer.email,
        endereco: {
          geral: currentCustomer.endereco.geral
        },
      };

      const isEditing = !!currentCustomer.id;
      const url = isEditing ? `/api/bling/customers/${currentCustomer.id}` : '/api/bling/customers';
      const method = isEditing ? 'PUT' : 'POST';

      const response = await fetch(url, {
        method,
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Erro ao salvar cliente no Bling');
      }

      // O ID salvo estava desatualizado e o Bling atualizou o contato verdadeiro: corrige o vínculo no Fluxia
      if (isEditing && result.resolvedId && result.resolvedId !== currentCustomer.id) {
        const oldData = customers.find(c => String(c.id) === currentCustomer.id);
        await relinkBlingCustomer(currentCustomer.id, result.resolvedId, result.data, oldData);
      }

      // Sincroniza na hora só este cliente: ao criar, o Bling devolve apenas o ID, então busca o cadastro
      // completo e grava no Fluxia (dispensa "sincronizar os últimos" antes de lançar o pedido)
      const savedId = String(result.resolvedId || result.data?.id || currentCustomer.id || '');
      if (savedId) {
        let fullData: any = null;
        for (let attempt = 0; attempt < 2 && !fullData; attempt++) {
          if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 1500));
          const detailRes = await fetch(`/api/bling/customers/${savedId}`, { headers: { 'Authorization': `Bearer ${token}` } });
          const detail = await detailRes.json().catch(() => ({}));
          if (detailRes.ok && detail.data?.id) fullData = detail.data;
        }
        await setDoc(doc(db, 'bling_customers', savedId), {
          // Se a busca falhar, grava pelo menos o que foi enviado (nunca um cadastro só com o ID)
          ...(fullData || { ...payload, id: Number(savedId) || savedId }),
          mostrarNoMapa: currentCustomer.mostrarNoMapa,
          participaRecorrencia: currentCustomer.participaRecorrencia,
          updatedAt: Date.now()
        }, { merge: true });
        if (!fullData) toast('Salvo no Bling. Não consegui buscar o cadastro completo — os dados enviados foram gravados no Fluxia.', { icon: '⚠️' });
      }

      toast.success(`Cliente ${isEditing ? 'atualizado' : 'criado'} no Bling e sincronizado no Fluxia!`);
      setIsModalOpen(false);
    } catch (error: any) {
      console.error('Error saving customer:', error);
      toast.error(`Erro: ${error.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };
  const handleSaveLocalMerge = async () => {
    if (!currentCustomer.nome) return;
    const res = await fetch("/api/clientes/atualizar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: currentCustomer.id || undefined,
        clientData: {
          nome: currentCustomer.nome,
          fantasia: currentCustomer.fantasia,
          tipo: currentCustomer.tipo,
          numeroDocumento: currentCustomer.numeroDocumento,
          celular: currentCustomer.celular,
          email: currentCustomer.email,
          ie: currentCustomer.isentoIE ? "ISENTO" : currentCustomer.ie,
          endereco: currentCustomer.endereco,
          mostrarNoMapa: currentCustomer.mostrarNoMapa,
          participaRecorrencia: currentCustomer.participaRecorrencia,
        },
        propagate: true,
      })
    });
    const data = await res.json();
    if (data.propagated > 0) toast.success(data.propagated + " pedido(s) atualizado(s).");
  };


  const handleSaveMostrarNoMapa = async (valor: boolean) => {
    if (!currentCustomer.id) return;
    const idStr = String(currentCustomer.id);
    try {
      await setDoc(doc(db, "bling_customers", idStr), { mostrarNoMapa: valor }, { merge: true });
      toast.success(valor ? "Cliente adicionado ao mapa!" : "Cliente removido do mapa!");
    } catch (e: any) {
      toast.error("Erro ao salvar: " + e.message);
    }
  };
  const handleSaveParticipaRecorrencia = async (valor: boolean) => {
    if (!currentCustomer.id) return;
    const idStr = String(currentCustomer.id);
    try {
      await setDoc(doc(db, "bling_customers", idStr), { participaRecorrencia: valor }, { merge: true });
      toast.success(valor ? "Cliente adicionado à recorrência!" : "Cliente removido da recorrência!");
    } catch (e: any) {
      toast.error("Erro ao salvar: " + e.message);
    }
  };
  const handleSaveToLocalDb = async () => {
    if (!currentCustomer.nome) {
      toast.error('O nome e obrigatorio.');
      return;
    }
    setIsSubmittingLocal(true);
    try {
      await handleSaveLocalMerge();
      toast.success('Cliente salvo no banco com merge inteligente!');
      setIsModalOpen(false);
    } catch (error: any) {
      toast.error('Erro ao salvar: ' + error.message);
    } finally {
      setIsSubmittingLocal(false);
    }
  };

  const handleCepBlur = async () => {
    const cep = currentCustomer.endereco.geral.cep.replace(/\D/g, '');
    if (cep.length !== 8) return;

    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const data = await response.json();

      if (data.erro) {
        toast.error('CEP não encontrado.');
        return;
      }

      setCurrentCustomer({
        ...currentCustomer,
        endereco: {
          geral: {
            ...currentCustomer.endereco.geral,
            municipio: data.localidade,
            uf: data.uf,
            bairro: data.bairro,
            endereco: data.logradouro,
            complemento: data.complemento || currentCustomer.endereco.geral.complemento
          }
        }
      });
      toast.success('Endereço preenchido!');
    } catch (error) {
      console.error('Erro ao buscar CEP:', error);
    }
  };

  const handleDeleteCustomer = async (idToDelete?: string) => {
    const id = idToDelete || currentCustomer.id;
    if (!id) return;
    
    setIsDeleting(true);
    try {
      const token = await getValidBlingToken();
      let blingDeleted = false;
      let blingError = '';

      if (token) {
        try {
          const response = await fetch(`/api/bling/customers/${id}`, {
            method: 'DELETE',
            headers: {
              'Authorization': `Bearer ${token}`
            }
          });

          if (response.ok) {
            blingDeleted = true;
          } else {
            const text = await response.text();
            try {
              const json = JSON.parse(text);
              blingError = json.error || text;
            } catch {
              blingError = text;
            }
          }
        } catch (e: any) {
          blingError = e.message;
        }
      }

      // Remove localmente
      await deleteDoc(doc(db, 'bling_customers', String(id)));

      if (blingDeleted) {
        toast.success('Cliente excluído com sucesso!');
      } else {
        toast.success('Cliente excluído localmente.');
        if (blingError && blingError.includes('insufficient_scope')) {
          toast.error('O Bling bloqueou a exclusão (falta de permissão no token).');
        } else if (blingError) {
          toast.error('Não foi possível excluir no Bling, apenas localmente.');
        }
      }
      
      setIsModalOpen(false);
      setSelectedCustomers(prev => prev.filter(cId => cId !== id));
    } catch (error: any) {
      console.error('Error deleting customer:', error);
      toast.error(`Erro ao excluir localmente: ${error.message}`);
    } finally {
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedCustomers.length === 0) return;
    
    setIsDeleting(true);
    let successCount = 0;
    
    toast.loading(`Excluindo ${selectedCustomers.length} clientes localmente...`, { id: 'bulk-delete' });

    try {
      for (const id of selectedCustomers) {
        await deleteDoc(doc(db, 'bling_customers', String(id)));
        successCount++;
      }
      toast.success(`${successCount} clientes excluídos localmente com sucesso!`, { id: 'bulk-delete' });
      setSelectedCustomers([]);
      setShowBulkDeleteConfirm(false);
    } catch (error: any) {
      console.error('Error in bulk delete:', error);
      toast.error(`Erro ao excluir: ${error.message}`, { id: 'bulk-delete' });
    } finally {
      setIsDeleting(false);
    }
  };

  const formatCNPJ = (v: string) => {
    const d = v.replace(/\D/g, '').slice(0, 14);
    return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
            .replace(/(\d{2})(\d{3})(\d{3})(\d{4})/, '$1.$2.$3/$4')
            .replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2.$3')
            .replace(/(\d{2})(\d{3})/, '$1.$2');
  };

  const handleConsultarCNPJ = async (cnpjRaw?: string) => {
    const cnpj = (cnpjRaw || cnpjInput).replace(/\D/g, '');
    if (cnpj.length !== 14) { setCnpjError('CNPJ deve ter 14 dígitos.'); return; }
    setIsFetchingCNPJ(true); setCnpjResult(null); setCnpjError('');
    try {
      const res = await fetch(`https://publica.cnpj.ws/cnpj/${cnpj}`);
      if (!res.ok) {
        if (res.status === 404) throw new Error('CNPJ não encontrado na base pública.');
        if (res.status === 429) throw new Error('Limite de consultas atingido. Aguarde um momento.');
        throw new Error('Erro ao consultar CNPJ (status ' + res.status + ').');
      }
      const data = await res.json();
      setCnpjResult(data);
    } catch (e: any) {
      setCnpjError(e.message || 'Erro ao consultar CNPJ.');
    } finally {
      setIsFetchingCNPJ(false);
    }
  };

  const handleUsarDadosCNPJ = () => {
    if (!cnpjResult) return;
    const est = cnpjResult.estabelecimento || {};
    const telefone = est.ddd1 && est.telefone1 ? `(${est.ddd1}) ${est.telefone1}` : '';
    const cep = (est.cep || '').replace(/\D/g, '');
    handleOpenModal({
      nome: cnpjResult.razao_social || '',
      // Nome fantasia vem no estabelecimento, não no topo da resposta
      fantasia: est.nome_fantasia || cnpjResult.nome_fantasia || '',
      tipo: 'J',
      numeroDocumento: cnpjInput.replace(/\D/g, ''),
      email: est.email || '',
      celular: telefone,
      ie: pickInscricaoEstadual(est),
      isentoIE: false,
      // Maioria dos clientes CNPJ é contribuinte de ICMS
      contribuinte: '1',
      regimeReceita: regimeFromCNPJ(cnpjResult),
      endereco: {
        geral: {
          cep, uf: est.estado?.sigla || '',
          municipio: est.cidade?.nome || '',
          bairro: est.bairro || '',
          // Só a rua — número e complemento vão nos campos próprios (senão o Bling repete o número)
          endereco: [est.tipo_logradouro, est.logradouro].filter(Boolean).join(' '),
          numero: est.numero || '',
          complemento: est.complemento || '',
        }
      }
    });
    setShowCNPJPanel(false);
  };

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 dark:bg-slate-950">
      <Sidebar />
      
      <main className="flex-1 flex flex-col overflow-hidden">
        <Header title="Cadastro de Clientes (Bling)" />
        
        <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col p-8">
          <div className="max-w-7xl mx-auto w-full flex flex-col space-y-6">
            
            {/* Action Bar */}
            <div className="flex flex-col md:flex-row gap-4 justify-between items-center">
              <div className="relative flex-1 w-full">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 size-5 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="Pesquisar por nome, fantasia ou documento..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-12 pr-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all outline-none shadow-sm"
                />
              </div>
              
              <div className="flex items-center gap-2 w-full md:w-auto">
                {selectedCustomers.length > 0 && (
                  !showBulkDeleteConfirm ? (
                    <button 
                      onClick={() => setShowBulkDeleteConfirm(true)}
                      className="px-4 py-3 bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-400 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-red-100 dark:hover:bg-red-900/40 transition-all"
                    >
                      <Trash2 className="size-5" />
                      Excluir ({selectedCustomers.length})
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 bg-red-50 dark:bg-red-900/20 px-4 py-2 rounded-2xl">
                      <span className="text-xs font-bold text-red-600 dark:text-red-400">Confirmar?</span>
                      <button 
                        onClick={handleBulkDelete}
                        disabled={isDeleting}
                        className="px-3 py-1.5 bg-red-500 text-white rounded-xl font-bold text-xs hover:bg-red-600 transition-colors flex items-center gap-1 disabled:opacity-50"
                      >
                        {isDeleting ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
                        Sim
                      </button>
                      <button 
                        onClick={() => setShowBulkDeleteConfirm(false)}
                        disabled={isDeleting}
                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  )
                )}

                <button
                  onClick={() => { setShowCNPJPanel(v => !v); setCnpjResult(null); setCnpjError(''); }}
                  className={`w-full md:w-auto px-6 py-3 rounded-2xl font-bold flex items-center justify-center gap-2 transition-all border ${showCNPJPanel ? 'bg-primary text-white border-primary shadow-lg shadow-primary/20' : 'bg-white dark:bg-slate-800 text-primary border-primary/30 hover:border-primary hover:bg-primary/5'}`}
                >
                  <Database className="size-5" />
                  Consultar CNPJ
                </button>
                <button 
                  onClick={() => handleOpenModal()}
                  className="w-full md:w-auto px-6 py-3 bg-primary text-white rounded-2xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all"
                >
                  <Plus className="size-5" />
                  Incluir Cadastro
                </button>
              </div>
            </div>

            {/* Painel Consulta CNPJ */}
            {showCNPJPanel && (
              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
                <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-primary/10 rounded-xl"><Database className="size-4 text-primary" /></div>
                    <div>
                      <h3 className="text-sm font-black text-slate-900 dark:text-white">Consultar CNPJ</h3>
                      <p className="text-[10px] text-slate-400">Receita Federal via publica.cnpj.ws</p>
                    </div>
                  </div>
                  <button onClick={() => setShowCNPJPanel(false)} className="p-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors">
                    <X className="size-4 text-slate-400" />
                  </button>
                </div>
                <div className="p-5 space-y-4">
                  {/* Campo de entrada */}
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                      <input
                        type="text"
                        placeholder="00.000.000/0000-00"
                        value={cnpjInput}
                        onChange={e => setCnpjInput(formatCNPJ(e.target.value))}
                        onKeyDown={e => e.key === 'Enter' && handleConsultarCNPJ()}
                        className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold outline-none focus:border-primary transition-all"
                      />
                    </div>
                    <button
                      onClick={() => handleConsultarCNPJ()}
                      disabled={isFetchingCNPJ || cnpjInput.replace(/\D/g,'').length !== 14}
                      className="px-5 py-2.5 bg-primary text-white rounded-xl text-sm font-black hover:bg-primary/90 transition-all disabled:opacity-40 flex items-center gap-2"
                    >
                      {isFetchingCNPJ ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
                      {isFetchingCNPJ ? 'Consultando...' : 'Consultar'}
                    </button>
                  </div>

                  {/* Erro */}
                  {cnpjError && (
                    <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl text-xs font-bold text-red-600 dark:text-red-400">
                      {cnpjError}
                    </div>
                  )}

                  {/* Resultado */}
                  {cnpjResult && (
                    <div className="space-y-4">
                      {/* Header do resultado */}
                      <div className="flex items-start justify-between gap-4 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl">
                        <div className="min-w-0">
                          <p className="text-base font-black text-slate-900 dark:text-white truncate">{cnpjResult.razao_social}</p>
                          {cnpjResult.nome_fantasia && <p className="text-xs text-slate-500 truncate">{cnpjResult.nome_fantasia}</p>}
                          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                            <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${cnpjResult.estabelecimento?.situacao_cadastral === 'ATIVA' ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400' : 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400'}`}>
                              {cnpjResult.estabelecimento?.situacao_cadastral || 'Situação desconhecida'}
                            </span>
                            {cnpjResult.estabelecimento?.atividade_principal?.descricao && (
                              <span className="text-[10px] text-slate-500 truncate max-w-xs">{cnpjResult.estabelecimento.atividade_principal.descricao}</span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={handleUsarDadosCNPJ}
                          className="shrink-0 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl flex items-center gap-1.5 transition-all shadow-lg shadow-emerald-500/20"
                        >
                          <Plus className="size-3.5" /> Cadastrar Cliente
                        </button>
                      </div>

                      {/* Grid de dados */}
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        {[
                          { label: 'CNPJ', value: cnpjInput },
                          { label: 'Abertura', value: cnpjResult.estabelecimento?.data_inicio_atividade ? new Date(cnpjResult.estabelecimento.data_inicio_atividade + 'T12:00:00').toLocaleDateString('pt-BR') : '' },
                          { label: 'Natureza Jurídica', value: cnpjResult.natureza_juridica?.descricao },
                          { label: 'Porte', value: cnpjResult.porte?.descricao },
                          { label: 'Capital Social', value: cnpjResult.capital_social ? new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'}).format(Number(cnpjResult.capital_social)) : '' },
                          { label: 'Email', value: cnpjResult.estabelecimento?.email },
                          { label: 'Telefone', value: cnpjResult.estabelecimento?.ddd1 && cnpjResult.estabelecimento?.telefone1 ? `(${cnpjResult.estabelecimento.ddd1}) ${cnpjResult.estabelecimento.telefone1}` : '' },
                          { label: 'CEP', value: cnpjResult.estabelecimento?.cep },
                          { label: 'Endereço', value: cnpjResult.estabelecimento?.logradouro ? `${cnpjResult.estabelecimento.logradouro}, ${cnpjResult.estabelecimento.numero || 'S/N'}` : '' },
                          { label: 'Bairro', value: cnpjResult.estabelecimento?.bairro },
                          { label: 'Cidade/UF', value: cnpjResult.estabelecimento?.cidade?.nome && cnpjResult.estabelecimento?.estado?.sigla ? `${cnpjResult.estabelecimento.cidade.nome}/${cnpjResult.estabelecimento.estado.sigla}` : '' },
                          { label: 'Insc. Estadual', value: pickInscricaoEstadual(cnpjResult.estabelecimento) || 'Nenhuma ativa' },
                          { label: 'Regime Tributário', value: regimeFromCNPJ(cnpjResult) },
                        ].filter(i => i.value).map(item => (
                          <div key={item.label} className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">{item.label}</p>
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-200 break-words">{item.value}</p>
                          </div>
                        ))}
                      </div>

                      {/* CNAEs secundários */}
                      {cnpjResult.estabelecimento?.atividades_secundarias?.length > 0 && (
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">CNAEs Secundários</p>
                          <div className="flex flex-wrap gap-1.5">
                            {cnpjResult.estabelecimento.atividades_secundarias.slice(0, 5).map((a: any, i: number) => (
                              <span key={i} className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-1 rounded-lg font-medium">{a.descricao}</span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* QSA — Quadro societário */}
                      {cnpjResult.socios?.length > 0 && (
                        <div>
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">Quadro Societário</p>
                          <div className="space-y-1.5">
                            {cnpjResult.socios.map((s: any, i: number) => (
                              <div key={i} className="flex items-center justify-between p-2.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                                <div>
                                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">{s.nome}</p>
                                  <p className="text-[10px] text-slate-400">{s.qualificacao_socio?.descricao}</p>
                                </div>
                                {s.data_entrada && <p className="text-[10px] text-slate-400">{new Date(s.data_entrada + 'T12:00:00').toLocaleDateString('pt-BR')}</p>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Customers List */}
            <div className="h-[600px] shrink-0 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xl flex flex-col">
              <div className="overflow-auto custom-scrollbar flex-1">
                <table className="w-full text-left border-collapse relative">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-slate-50/90 dark:bg-slate-800/90 backdrop-blur-md border-b border-slate-100 dark:border-slate-800">
                      <th className="px-6 py-4 w-12">
                        <input 
                          type="checkbox" 
                          checked={filteredCustomers.length > 0 && selectedCustomers.length === filteredCustomers.length}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedCustomers(filteredCustomers.map(c => c.id));
                            } else {
                              setSelectedCustomers([]);
                            }
                          }}
                          className="rounded text-primary focus:ring-primary"
                        />
                      </th>
                      <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Cliente</th>
                      <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Documento</th>
                      <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Contato</th>
                      <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Localização</th>
                      <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-slate-800/50">
                    {isLoading ? (
                      <tr>
                        <td colSpan={6} className="px-6 py-20 text-center">
                          <Loader2 className="size-8 animate-spin text-primary mx-auto mb-4" />
                          <p className="text-slate-500 text-sm">Carregando clientes...</p>
                        </td>
                      </tr>
                    ) : filteredCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-6 py-20 text-center">
                          <User className="size-12 text-slate-200 dark:text-slate-800 mx-auto mb-4" />
                          <p className="text-slate-500 text-sm">Nenhum cliente encontrado.</p>
                        </td>
                      </tr>
                    ) : (
                      filteredCustomers.map((customer) => (
                        <tr 
                          key={customer.id} 
                          onClick={() => handleOpenModal(customer)}
                          className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors group cursor-pointer"
                        >
                          <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                            <input 
                              type="checkbox" 
                              checked={selectedCustomers.includes(customer.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedCustomers(prev => [...prev, customer.id]);
                                } else {
                                  setSelectedCustomers(prev => prev.filter(id => id !== customer.id));
                                }
                              }}
                              className="rounded text-primary focus:ring-primary"
                            />
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex flex-col">
                              <span className="font-bold text-slate-900 dark:text-white text-sm">
                                {customer.nome}
                              </span>
                              {customer.fantasia && customer.fantasia !== customer.nome && (
                                <span className="text-[10px] text-slate-400 italic">
                                  Fantasia: {customer.fantasia}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2">
                              <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter ${
                                customer.tipo === 'J' 
                                  ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400' 
                                  : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                              }`}>
                                {customer.tipo === 'J' ? 'CNPJ' : 'CPF'}
                              </span>
                              <span className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                                {customer.numeroDocumento || '---'}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="space-y-1">
                              {customer.celular && (
                                <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                                  <Phone className="size-3 text-slate-400" />
                                  {customer.celular}
                                </div>
                              )}
                              {customer.email && (
                                <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                                  <Mail className="size-3 text-slate-400" />
                                  {customer.email}
                                </div>
                              )}
                              {!customer.celular && !customer.email && (
                                <span className="text-xs text-slate-400 italic">Sem contato</span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                              <MapPin className="size-3 text-slate-400" />
                              {customer.endereco?.geral?.municipio || customer.endereco?.municipio ? (
                                `${customer.endereco?.geral?.municipio || customer.endereco?.municipio} - ${customer.endereco?.geral?.uf || customer.endereco?.uf}`
                              ) : (
                                <span className="text-slate-400 italic">Não informado</span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <a 
                              href={`https://www.bling.com.br/contatos.php#edit/${customer.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-primary transition-all inline-block"
                              title="Ver no Bling"
                            >
                              <ExternalLink className="size-4" />
                            </a>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Map Section */}
            <MapWrapper customers={customers} />
          </div>
        </div>

        {/* Customer Modal */}
        <AnimatePresence>
          {isModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
              <motion.div 
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh]"
              >
                <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/50">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-primary/10 rounded-xl">
                      <User className="size-5 text-primary" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                        {currentCustomer.id ? 'Detalhes do Cliente' : 'Incluir Novo Cadastro'}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {currentCustomer.id ? `ID Bling: ${currentCustomer.id}` : 'Os dados serão enviados diretamente para o Bling'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {currentCustomer.id && (
                      <a 
                        href={`https://www.bling.com.br/contatos.php#edit/${currentCustomer.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors text-slate-500 hover:text-primary"
                        title="Abrir no Bling"
                      >
                        <ExternalLink className="size-5" />
                      </a>
                    )}
                    <button onClick={() => setIsModalOpen(false)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors">
                      <X className="size-5 text-slate-500" />
                    </button>
                  </div>
                </div>

                <form id="customer-form" onSubmit={handleSaveCustomer} className="flex-1 overflow-y-auto p-8 space-y-8 custom-scrollbar">
                  {/* Basic Info */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800 pb-2">1. Informações Básicas</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Nome / Razão Social *</label>
                        <input 
                          type="text" 
                          required
                          value={currentCustomer.nome}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, nome: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Nome Fantasia</label>
                        <input 
                          type="text" 
                          value={currentCustomer.fantasia}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, fantasia: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Tipo de Pessoa</label>
                        <div className="flex gap-2">
                          <button 
                            type="button"
                            onClick={() => setCurrentCustomer({...currentCustomer, tipo: 'F', ...(currentCustomer.id ? {} : { contribuinte: '9' })})}
                            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all border ${currentCustomer.tipo === 'F' ? 'bg-primary border-primary text-white shadow-md shadow-primary/20' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'}`}
                          >
                            Física
                          </button>
                          <button 
                            type="button"
                            onClick={() => setCurrentCustomer({...currentCustomer, tipo: 'J', isentoIE: false, ...(currentCustomer.id ? {} : { contribuinte: '1' })})}
                            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all border ${currentCustomer.tipo === 'J' ? 'bg-primary border-primary text-white shadow-md shadow-primary/20' : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'}`}
                          >
                            Jurídica
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                          {currentCustomer.tipo === 'J' ? 'CNPJ' : 'CPF'}
                        </label>
                        <input 
                          type="text" 
                          value={currentCustomer.numeroDocumento}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, numeroDocumento: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Inscrição Estadual (IE)</label>
                        <div className="flex gap-2 items-center">
                          <input 
                            type="text" 
                            value={currentCustomer.isentoIE ? 'ISENTO' : currentCustomer.ie}
                            disabled={currentCustomer.isentoIE}
                            onChange={(e) => setCurrentCustomer({...currentCustomer, ie: e.target.value})}
                            className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all disabled:opacity-50"
                          />
                          {currentCustomer.tipo === 'F' && (
                            <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-400 cursor-pointer whitespace-nowrap">
                              <input 
                                type="checkbox" 
                                checked={currentCustomer.isentoIE}
                                onChange={(e) => setCurrentCustomer({
                                  ...currentCustomer, 
                                  isentoIE: e.target.checked,
                                  ie: e.target.checked ? 'ISENTO' : ''
                                })}
                                className="rounded text-primary focus:ring-primary"
                              />
                              Isento
                            </label>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Regime Tributário (Receita)</label>
                        <div className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm text-slate-700 dark:text-slate-200">
                          {currentCustomer.regimeReceita || <span className="text-slate-400">Use &quot;Consultar CNPJ&quot; para ver</span>}
                        </div>
                        <p className="text-[11px] text-slate-500">O Bling não aceita o regime pela API — marque no cadastro do Bling depois de salvar.</p>
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Contribuinte</label>
                        <select 
                          value={currentCustomer.contribuinte}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, contribuinte: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        >
                          <option value="1">1 - Contribuinte de ICMS</option>
                          <option value="2">2 - Contribuinte isento de cadastro</option>
                          <option value="9">9 - Não contribuinte</option>
                        </select>
                        {currentCustomer.contribuinte === '1' && !currentCustomer.ie.trim() && (
                          <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                            Contribuinte de ICMS precisa da Inscrição Estadual — preencha a IE ou mude para &quot;9 - Não contribuinte&quot;.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Contact Info */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800 pb-2">2. Contato</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Celular</label>
                        <input 
                          type="text" 
                          value={currentCustomer.celular}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, celular: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">E-mail para envio da Nota Fiscal</label>
                        <input 
                          type="email" 
                          value={currentCustomer.email}
                          onChange={(e) => setCurrentCustomer({...currentCustomer, email: e.target.value})}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Address Info */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800 pb-2">3. Endereço</h4>
                    
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">CEP</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.cep}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, cep: e.target.value} }
                          })}
                          onBlur={handleCepBlur}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Cidade</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.municipio}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, municipio: e.target.value} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">UF</label>
                        <input 
                          type="text" 
                          maxLength={2}
                          value={currentCustomer.endereco.geral.uf}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, uf: e.target.value.toUpperCase()} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all placeholder:text-slate-400"
                          placeholder="EX: MG"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Bairro</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.bairro}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, bairro: e.target.value} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Endereço (Logradouro)</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.endereco}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, endereco: e.target.value} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Número</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.numero}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, numero: e.target.value} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Complemento</label>
                        <input 
                          type="text" 
                          value={currentCustomer.endereco.geral.complemento}
                          onChange={(e) => setCurrentCustomer({
                            ...currentCustomer, 
                            endereco: { geral: {...currentCustomer.endereco.geral, complemento: e.target.value} }
                          })}
                          className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl py-2.5 px-4 text-sm focus:ring-primary focus:border-primary outline-none transition-all"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Configurações do Mapa */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800 pb-2">4. Mapa de Revendedores</h4>
                    <div className="flex items-center gap-3">
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input 
                          type="checkbox" 
                          className="sr-only peer"
                          checked={currentCustomer.mostrarNoMapa}
                          onChange={(e) => { const v = e.target.checked; setCurrentCustomer({...currentCustomer, mostrarNoMapa: v}); handleSaveMostrarNoMapa(v); }}
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 dark:peer-focus:ring-primary/80 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-slate-600 peer-checked:bg-primary"></div>
                        <span className="ml-3 text-sm font-bold text-slate-700 dark:text-slate-300">
                          Mostrar no mapa público de revendedores
                        </span>
                      </label>
                    </div>
                    <p className="text-xs text-slate-500">
                      Se desmarcado, este cliente não aparecerá no mapa do seu site Wix, mesmo que seja um CNPJ.
                    </p>
                  </div>

                  {/* Configurações da Recorrência */}
                  <div className="space-y-4">
                    <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-100 dark:border-slate-800 pb-2">5. Recorrência</h4>
                    <div className="flex items-center gap-3">
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={currentCustomer.participaRecorrencia}
                          onChange={(e) => { const v = e.target.checked; setCurrentCustomer({...currentCustomer, participaRecorrencia: v}); handleSaveParticipaRecorrencia(v); }}
                        />
                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 dark:peer-focus:ring-primary/80 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-slate-600 peer-checked:bg-primary"></div>
                        <span className="ml-3 text-sm font-bold text-slate-700 dark:text-slate-300">
                          Participa da Recorrência
                        </span>
                      </label>
                    </div>
                    <p className="text-xs text-slate-500">
                      Se desmarcado, este cliente não aparece na fila de recorrência, mesmo que faça pedidos novos. Clientes com origem Amazon, Wix ou Mercado Livre começam desmarcados automaticamente, mas você pode ligar aqui se quiser incluir algum deles.
                    </p>
                  </div>
                </form>

                <div className="p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex justify-between items-center">
                  <div>
                    {currentCustomer.id && (
                      !showDeleteConfirm ? (
                        <button 
                          type="button"
                          onClick={() => setShowDeleteConfirm(true)}
                          className="px-4 py-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl font-bold text-sm transition-colors flex items-center gap-2"
                        >
                          <Trash2 className="size-4" />
                          Excluir Cliente
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-500">Tem certeza?</span>
                          <button 
                            type="button"
                            onClick={() => handleDeleteCustomer()}
                            disabled={isDeleting}
                            className="px-3 py-1.5 bg-red-500 text-white rounded-lg font-bold text-xs hover:bg-red-600 transition-colors flex items-center gap-1 disabled:opacity-50"
                          >
                            {isDeleting ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
                            Sim, excluir
                          </button>
                          <button 
                            type="button"
                            onClick={() => setShowDeleteConfirm(false)}
                            disabled={isDeleting}
                            className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg font-bold text-xs hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
                          >
                            Cancelar
                          </button>
                        </div>
                      )
                    )}
                  </div>
                  
                  <div className="flex gap-3">
                    <button 
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="px-6 py-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 font-bold rounded-2xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-all"
                    >
                      Cancelar
                    </button>
                    <button 
                      type="button"
                      onClick={handleSaveToLocalDb}
                      disabled={isSubmittingLocal || isSubmitting}
                      className="px-6 py-3 border border-primary/20 text-primary font-bold rounded-2xl hover:bg-primary/5 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isSubmittingLocal ? <Loader2 className="size-5 animate-spin" /> : <Database className="size-5" />}
                      Salvar no Banco
                    </button>
                    <button 
                      type="submit"
                      form="customer-form"
                      disabled={isSubmitting || isSubmittingLocal}
                      className="px-6 py-3 bg-primary text-white font-bold rounded-2xl shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="size-5 animate-spin" /> : <Save className="size-5" />}
                      Salvar no Bling
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
