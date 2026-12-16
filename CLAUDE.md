# Fluxia — Contexto do Projeto para Claude Code

## Sobre o desenvolvedor
Lucas é o dono e operador do negócio (Café Fazenda Itaoca — torrefação de cafés especiais) e único desenvolvedor do Fluxia. Trabalha com IA conversacional para desenvolver, sem conhecimento prévio de programação. Explicações devem ser claras, sem jargões desnecessários.

## O App
**Fluxia** é um sistema de gestão empresarial para a Café Fazenda Itaoca. Está em produção em `https://fluxia-next.vercel.app`.

## Stack Tecnológica
- **Framework:** Next.js 15 (App Router)
- **Linguagem:** TypeScript
- **Estilo:** Tailwind CSS v4
- **Banco de dados:** Firebase Firestore (banco nomeado específico — ver `firebase-applet-config.json`)
- **Auth:** Firebase Authentication
- **Animações:** Framer Motion (`motion/react`)
- **Ícones:** Lucide React
- **Deploy:** Vercel (conectado ao GitHub)
- **Repositório:** `github.com/Biolucas78/Fluxia-next`

## Ambiente de Desenvolvimento
- **Editor:** VSCode com Claude Code
- **Fluxo:** VSCode → git push → Vercel (deploy automático)
- **Preview local:** `npm run dev`

## Arquitetura do Banco de Dados
O Firestore usa separação inteligente dev/prod pelo hostname:
- `localhost` → coleções `_dev` (ex: `orders_dev`)
- `vercel.app` → coleções de produção (ex: `orders`)

Sempre usar `adminDb` de `lib/firebase-admin.ts` nas rotas de API — nunca inicializar o Firebase Admin diretamente.

## Módulos do App

### Produção (Kanban)
- Fases: `pedidos → embalagens_separadas → embalagens_prontas → caixa_montada → enviado → entregue`
- Cards deletados vão para a Lixeira
- Cards arquivados continuam computando no dashboard

### Produção por item, prateleira e Estoque (2026-12)
Regras puras em `lib/production.ts` (testadas por simulação, sem tela); gravação em `useOrders` (`lib/hooks.ts`).
- **Contadores por item** (`ProductItem`): `separatedQty`, `producedQty` (pronta = selada e na prateleira), `shortQty` (desfalque: perdeu prontas que estavam no pedido), `stockQty` (unidades que vieram do Estoque, sempre ≤ sep+prod). A coluna Pedidos → Emb. Separadas → Emb. Prontas é **consequência** desses números (`computeAutoStatus`). Pedido antigo sem contadores: deduzidos de status+checked (`legacyCounts`). Toda gravação de pedido passa por `normalizeOrderUpdate` (só recalcula se mudou `products`/`status` em coluna de produção).
- **Prioridade de envio** (`shipBy`/`shipByMode`, `ShipPriority.tsx`): hoje/amanhã/semana/próxima semana; `compareOrderRank` decide quem recebe primeiro na separação/produção e quem perde por último numa retirada.
- **Chave do produto** `productKey()` = nome+peso+moagem normalizada+`_pers`; agrupa itens iguais entre pedidos.
- **Sobra da prateleira** (prontas sem pedido): `settings/shelf_surplus_{dev|prod}`. **Estoque** (pacotes com zíper de café que sobrou, contam como embalagem SEPARADA, sem pedido): `settings/estoque_pacotes_{dev|prod}`. Mesmo formato `ShelfSurplus` (`{[productKey]: {qty, name, weight, grindType, productionNotes?}}`), hook `useShelfSurplus(kind)`.
- **Nada é capturado sozinho (2026-12-06)**: pedido novo NÃO pega a sobra nem o Estoque (`captureSurplus` existe mas não é mais chamado), e "Colocar" na Gestão da prateleira/do Estoque só guarda (vira sobra / Estoque), sem entregar a pedidos. Motivo: dava confusão. O objetivo é não ter sobra — a sobra fica marcada na Na Prateleira (contorno + selo âmbar "N sobra").
- **Separar com sobra/Estoque** (`ProductionActionModal`, ação `separar`): se houver sobra e/ou Estoque do produto, a janela mostra cada um com "Usar"/"Não usar" (obrigatório escolher antes de confirmar). Ordem: sobra primeiro (vai como PRONTA), depois Estoque (vai como separada, soma `stockQty`), e o campo passa a ser "quantas você separou agora" = o que falta. `allocateSeparation(orders, key, qty, now, { surplus, stock, display })` faz tudo por prioridade e devolve `fromSurplus`/`fromStock`; a sobra só preenche o que falta (não troca separadas por prontas). Histórico guarda sobra/Estoque de antes → "Retornar" devolve.
- **Pulo de coluna** (Pedidos/Separadas → Caixa Montada ou além sem tudo pronto): `jumpNeeds` + janela `ShelfDecisionHost` (fila em `lib/shelf-decision.ts`) pergunta quanto saiu da prateleira antes de mexer em outros pedidos.
- **Retirar da prateleira** (`withdrawFromShelf`): tira da sobra primeiro, depois dos pedidos de menor prioridade (viram desfalque/vermelho e podem voltar de coluna); separadas podem ser "emprestadas" em cascata.
- **Gestão da prateleira / do Estoque** (`ShelfManagerModal`, botões no Dashboard): colocar/retirar qualquer produto com prévia. Prateleira: `adjustShelf` (colocar → tudo vira sobra; retirar → sobra primeiro, depois pedidos de menor prioridade). Estoque: `adjustStock` — colocar/retirar só mexe no Estoque livre, **nunca em pedido**.
- **Histórico/Retornar** (`/api/separation-history`, coleção `separation_history[_dev]`): guarda os pedidos afetados + sobra + Estoque de antes; "Retornar" restaura os três.
- **Planejamento de torra**: `roastUnits()` — unidades do Estoque não contam como café a torrar (o café já está no pacote). Campo "Em pacotes" no card = kg do Estoque livre (drip 0,1 kg/un), somado ao disponível.
- **Gravação em lote**: pedidos + sobra + Estoque vão num `writeBatch` só (`commitProductionBatch` em `useOrders`) — ou grava tudo, ou nada (antes, se a prateleira falhasse, os pedidos já tinham mudado). O Dashboard usa `applyProductionUpdates` (prop `onApplyProduction`); falha mostra aviso e a janela fica aberta.
- **Permissão**: as regras PUBLICADAS no banco `fluxia-prod` liberam leitura/escrita para qualquer usuário logado (confirmado no console em 2026-12). O `firestore.rules` do repositório é antigo (aponta pro banco do AI Studio via `firebase.json`) e **não** reflete o que vale — não usar como referência. Operador grava pedidos, prateleira e Estoque; a restrição dele (não criar/excluir pedidos e leads) é só na tela.

### Desempenho (Macs antigos da torrefação, 4 GB)
- Gravar um pedido redesenha a tela toda (todos os pedidos vêm por `onSnapshot` sem filtro). **Campo de texto que grava pedido usa `components/DraftInput.tsx`** (grava após 0,7 s sem digitar, ao sair, Enter, fechar ou ao apertar o mouse fora do campo — este último cobre o Safari, onde clicar num botão nem sempre tira o foco) — nunca `onChange={(e) => onUpdateOrder(...)}` direto. Campos de edição dentro do modal do pedido (cliente/endereço) usam `DraftInput delay={250}` para não redesenhar o modal (3.500+ linhas) a cada tecla.
- **Kanban**: cards (`SortableOrderCard`/`OrderCard`) são `React.memo`; as funções passadas a eles são estáveis (`useStableCallback` em `KanbanBoard`) e cada coluna reaproveita a mesma lista se os pedidos não mudaram (`ordersByColumn`). Não passar função criada na hora (`() => ...`) para card/coluna — anula a proteção e cada arraste redesenha todos os cards. Sem animação `layout`/`popLayout` nos cards (media todos a cada mudança; travava o Safari).
- **Sem desfoque**: `backdrop-blur` é anulado globalmente em `app/globals.css` (caro no Safari dos Macs antigos).
- Funções do Vercel em São Paulo (`vercel.json` → `regions: ["gru1"]`); antes rodavam em Washington (`iad1`). Região do banco Firestore `fluxia-prod` não confirmada.
- **Exceção — emissão de etiquetas em Washington**: `app/api/shipping/label/route.ts` roda em `iad1` (`functions` no `vercel.json`). A Akamai da Total Express (`apis.totalexpress.com.br`) devolve **403 Access Denied** (página HTML) para chamadas vindas de `gru1` — confirmado em 2026-12-15. O `export const preferredRegion` do Next é **ignorado** quando o `vercel.json` tem `regions` — usar `functions`. Cotação da TEX (`edi.totalexpress.com.br`) funciona de `gru1`.
- **PDFs em memória (TEX, Frenet, DACE) são baixados pelo GET da PRÓPRIA rota de emissão** (`/api/shipping/label?tipo=tex|frenet|dce&token=`, helper `serveCachedLabel` em `lib/labelCacheResponse.ts`). Rota com config própria no `vercel.json` vira uma função separada no Vercel, sem memória compartilhada — com o download em `/label/download` dava "Etiqueta TEX não encontrada ou expirada". `/label/download` continua para o rótulo dos Correios (`idRecibo`, busca na API, sem memória) e links antigos.
- Próximo passo possível: não baixar arquivados/entregues antigos na carga inicial (Dashboard e Recorrência usam histórico — precisa de plano).

### CRM Leads
- Funis separados por papel (admin, gestor_vendas, gestor_trafego)
- Webhook em `/api/leads/webhook` recebe leads do Make.com

### Dashboard
- Métricas: Kg produzidos, unidades, clientes, vendas
- Arquivados computam; Lixeira não computa

### Logística
- Cotação: Melhor Envio + Superfrete + Correios + Frenet
- Emissão de etiqueta: Melhor Envio ✅ | Correios ✅ | Superfrete ✅ | Frenet ✅ (ver seção "Frenet — particularidades da API" abaixo antes de mexer em qualquer coisa relacionada)
- DACE (Declaração de Conteúdo Eletrônica): gerada automaticamente pelo Correios quando não há NF vinculada
  - Endpoint: `POST /prepostagem/v1/prepostagens/dce/dace/impressao`
  - Retorna base64 em `dados`, armazenado em `daceCache` (Map global em `app/api/shipping/label/route.ts`)
  - Servido via `GET /api/shipping/label?tipo=dce&token={prePostageId}` (mesma função da emissão — ver "PDFs em memória" acima)
  - Frenet tem equivalente: campo `declarationUrl` na resposta de `/orders/oneclick` (gerado quando o pedido não tem `Invoice`/NF) — já tratado no front-end igual ao `dceUrl`

### Recorrência (2ª reforma, 2026-10-25)
Página `app/recorrencia/page.tsx`; regras puras em `lib/recurrence.ts` (`buildRecurrenceClients`, `sortRecurrenceQueue`, `fillMessage`); card em `components/RecurrenceCard.tsx`. Não existe entidade "Cliente" própria — agrupa pedidos de `orders` por CNPJ/CPF/telefone/nome normalizado (`getOrderIdentifier`), pegando o pedido mais recente (`latestOrder`). Dados exibidos vêm primeiro do cadastro em `bling_customers` (join via `findCustomerEntry()`: doc.id → documento → telefone → nome) e caem no pedido como fallback.
- **Entrada**: TODO cliente com pedido no Fluxia, em qualquer fase do Kanban (inclui arquivados). Pedidos na Lixeira não contam. Pedido não entregue mostra selo "Em andamento".
- **Só amostras** (`isSample`): amostra não conta como compra. Cliente que só recebeu amostra aparece com `sampleOnly` (selo roxo "Amostra", filtro Tag → "Amostra") e começa na aba Fora; "Recolocar" grava `participaRecorrencia: true` e ele entra na fila. Ao comprar, deixa de ser `sampleOnly` sozinho. Se a amostra cair no mesmo cadastro de um cliente que já comprou (identificadores diferentes, ex: nome x CNPJ), a ficha "só amostra" é descartada.
- **Telefone com texto**: a leitura de pedidos pela IA (`lib/gemini.ts`) às vezes gravava texto no lugar do telefone ("whatsapp", "null", `_phone_placeholder_...`). `cleanPhone()` (`lib/parser.ts`) só aceita valores com ≥ 8 dígitos — usado na IA (pedidos novos), em `getCustomerPhone`, no telefone do card e em `getOrderIdentifier` (antes, pedido sem CNPJ/CPF com telefone-texto ficava sem identificador e sumia da Recorrência). Pedidos antigos com texto continuam gravados assim; só a exibição/agrupamento ignora.
- **Tempo real**: pedidos (`useOrders`) e `bling_customers` (onSnapshot na própria página) — cliente/pedido novo aparece sozinho.
- **Abas**: Todos · CNPJ (padrão) · CPF · Belo Horizonte · Fora da recorrência. As quatro primeiras só mostram quem participa. Filtros combináveis: Estado, Cidade, Mês do último pedido, Período, Tag, Origem e placar por cor.
- **Ordem**: por `latestOrder.createdAt`, botão Antigo (padrão)/Recente. Quem foi "movido para o fim" fica no final até o fim do dia OU até o próximo "Atualizar" — `Order.lastRecurrenceContact` > `max(início do dia, settings/recurrence_queue_{dev|prod}.resetAt)`. Pedido novo também anula o "fim da fila".
- **Cores** (dias desde a criação do último pedido): verde < 20, amarelo 20–30, vermelho > 30.
- **Participação** (fonte única): `bling_customers.participaRecorrencia`. Sem flag explícita: respeita o legado `Order.recurrenceRemoved` e depois o padrão por origem — Amazon/Meli/Mercado Livre começam fora; Wix começa DENTRO. "Remover" manda pra aba Fora; de lá "Recolocar" grava `true`. Toggle equivalente em Clientes.
- **Campos do cliente em `bling_customers`** (exclusivos do Fluxia, sobrevivem à sync do Bling porque ela usa merge): `contatoNome` (dono/comprador, usado no `{Nome}`), `tagsRecorrencia` (`Revendedor` | `Consumidor final`, lista em `RECURRENCE_TAGS`), `observacaoRecorrencia`. Cliente sem doc ganha um doc mínimo com id = identifier ao ser editado/removido.
- **Edição no card**: grava em `bling_customers` e, se o doc é um contato do Bling (`data.id === doc.id`) e mudou razão/fantasia/telefone/cidade/UF, envia PUT ao Bling — senão a próxima sincronização do Bling desfaria a correção. A Recorrência chama `PUT /api/bling/customers/[id]?create=false`: **nunca cria contato no Bling** — se não achar o contato (nem pelo documento), devolve 404 `notFound` e a edição fica só no Fluxia. A página de Clientes continua usando o fallback que cria (POST).
- **ID do Bling desatualizado** (vale pra Recorrência e Clientes): alguns docs de `bling_customers` apontam pra um contato apagado/duplicado no Bling, e o PUT volta 404 ou 400 "CNPJ já cadastrado no contato X". `PUT /api/bling/customers/[id]` então procura o contato verdadeiro (por `numeroDocumento`, depois pelo nome citado no erro, conferindo o documento), atualiza ele e devolve `resolvedId` + cadastro completo. O front chama `relinkBlingCustomer()` (`lib/bling-client.ts`): grava no doc certo levando os campos exclusivos do Fluxia e marca o doc antigo com `substituidoPor` (não apaga — pedidos podem ter `clientId` apontando pra ele). Recorrência e Clientes ignoram docs com `substituidoPor`.
- **Abordagem**: clicar em Pessoal/Business (ou compartilhar com anexo) grava no `latestOrder` `lastRecurrenceApproach`, `recurrenceApproachChannel` e `lastRecurrenceContact` (move pro fim do dia). Card mostra "Abordado há X dias" e o modal avisa se < `APPROACH_COOLDOWN_DAYS` (15). O botão do último canal usado fica destacado.
- **Anexo**: wa.me só aceita texto. PDF/PNG/JPG vai pela Web Share API (`navigator.share({ files, text })`, só Android/Chrome); o texto também é copiado pra área de transferência. O arquivo fica selecionado entre clientes.
- **Botão Atualizar**: grava `resetAt` (reorganiza a fila) e completa campos VAZIOS do cadastro (celular, cidade/UF, contatoNome, fantasia) com dados dos pedidos — nunca sobrescreve. Complemento desativado em localhost porque `bling_customers` é compartilhado entre dev e prod.
- **Variáveis das frases**: `{Nome}` (primeiro nome do contato) e `{Produto}` (até 2 produtos de maior quantidade do último pedido).
- **Ciclo de compra**: média de dias entre compras (pedidos com < 3 dias de diferença contam como uma compra); card avisa "passou do ciclo".
- **Link "Último pedido"**: abre `/producao?pedido={id}` em nova aba; `KanbanBoard` recebe `initialOpenOrder` (buscado em `allOrders`, então funciona com arquivados).

## Integrações Ativas
- **Bling ERP** — sincronização de pedidos e clientes
- **Melhor Envio** — cotação e etiquetas (BH como origem)
- **Superfrete** — cotação e etiquetas (CRV como origem)
- **Correios** — cotação e etiquetas (CRV como origem)
- **Frenet** — cotação (API legada) ✅ | emissão (API whitelabel/parceiro) ✅ funcionando em produção — ver seção "Frenet — particularidades da API" abaixo antes de mexer em qualquer coisa relacionada
- **Sicoob** — emissão de boletos, consulta e sincronização via webhook
- **Make.com** — automação de leads via webhook
- **Google Analytics (GA4)** — analytics
- **Gemini AI** — funcionalidades de IA no app

## Variáveis de Ambiente (no Vercel)
Principais:
- `MELHOR_ENVIO_TOKEN`, `MELHOR_ENVIO_URL`
- `SUPERFRETE_TOKEN`, `SUPERFRETE_URL`
- `CORREIOS_USER`, `CORREIOS_ACCESS_CODE`, `CORREIOS_CONTRACT`, `CORREIOS_POSTAGE_CARD`
- `ORIGIN_BH_JSON`, `ORIGIN_CRV_JSON` — endereços dos dois remetentes
- `FIREBASE_SERVICE_ACCOUNT_KEY` — Firebase Admin
- `BLING_CLIENT_ID`, `BLING_CLIENT_SECRET`
- `NEXT_PUBLIC_GEMINI_API_KEY`
- `SICOOB_CERT_PFX_BASE64`, `SICOOB_CERT_PASSWORD`, `SICOOB_CLIENT_ID`
- `SICOOB_NUMERO_CLIENTE`, `SICOOB_NUMERO_CONTA`, `SICOOB_NUMERO_CONTRATO`
- `FRENET_TOKEN` (cotação legada + token do cliente na API whitelabel), `FRENET_PARTNER_TOKEN` (parceiro, obtido com parceiros@frenet.com.br), `FRENET_ORDERS_URL` (default `https://whitelabel.apifrenet.com.br/v1`)

## Estrutura de Arquivos Importantes
```
Fluxia-next/
├── app/
│   ├── page.tsx                         # Dashboard principal
│   ├── financeiro/page.tsx              # Página financeiro
│   ├── logistica/page.tsx               # Página logística
│   ├── recorrencia/page.tsx             # Página recorrência
│   └── api/
│       ├── shipping/
│       │   ├── label/route.ts           # Emissão etiquetas (Correios, Superfrete, ME, Frenet)
│       │   ├── label/download/route.ts  # Download etiqueta/DACE
│       │   ├── quote/route.ts           # Cotação fretes (ME, Superfrete, Correios)
│       │   ├── quote-frenet/route.ts    # Cotação Frenet (whitelabel /v1/quotes; legada como reserva)
│       │   └── track/route.ts           # Rastreamento (inclui Frenet, pull-based)
│       ├── bling/                       # Integração Bling ERP
│       ├── sicoob/                      # Integração Sicoob banco
│       └── leads/webhook/               # Webhook Make.com
├── components/
│   ├── Dashboard.tsx                    # Dashboard com demanda de embalagens
│   ├── KanbanBoard.tsx                  # Kanban de produção
│   ├── OrderDetailsModal.tsx            # Modal principal de pedidos
│   ├── OrderCard.tsx                    # Card do kanban
│   └── ShippingQuoteModal.tsx           # Modal de cotação de frete
├── lib/
│   ├── firebase-admin.ts                # Firebase Admin (usa banco nomeado)
│   ├── parser.ts                        # Funções de parsing
│   ├── hooks.ts                         # Hooks (useOrders, useUser)
│   ├── types.ts                         # Tipos TypeScript
│   ├── correios.ts                      # Token e helpers Correios
│   └── sicoob.ts                        # Funções Sicoob
└── public/images/
```

## Lógicas Importantes

### `isPaid()` — verificação de pagamento
1. Checa `paymentConfirmedManually` primeiro
2. Depois `boletSituacao` para pedidos com boleto vinculado
3. Por último `paymentStatus` para os demais

### `isExcluded()` — exclusão do Financeiro
- Filtra pedidos com `isSample: true`

### Rota de merge de clientes (`/api/clientes/atualizar`)
- Dados do Fluxia têm prioridade
- Nunca sobrescreve campos existentes
- Propaga mudanças a todos os pedidos do mesmo cliente
- Usa `clientId` direto para evitar duplicatas

### Demanda de embalagens (Dashboard)
- Usa `normalizeGrindForKey()` para normalizar `grindType` antes de agrupar e comparar
- Variações como "moído", "Moido", "moido" são normalizadas para "Moido"
- "Graos", "grãos", "graos" → "Graos"

### Cadastro de clientes no Bling (API v3 de contatos, 2026-11)
Testado direto na API — a IA do Bling chegou a indicar campos que não funcionam:
- **`POST /contatos` devolve só `{ data: { id } }`**. Gravar isso em `bling_customers` gera cadastro sem nome (era o "conflito" de salvar no Bling e ter que sincronizar os 10 últimos). Clientes (`handleSaveCustomer`) agora faz `GET /contatos/{id}` logo depois de salvar e grava o cadastro completo; `WhatsAppImportModal` grava `{...payload, ...result.data}`.
- **`celular`/`telefone` são campos do nível principal** do contato. `telefones: { celular }` é ignorado.
- **PUT substitui o contato inteiro** — campo não enviado pode ser apagado (por isso Clientes reenvia o `telefone` fixo atual).
- **Regime tributário do cliente NÃO é gravável nem legível pela API**: PUT com `codigoRegimeTributario` (topo ou em `dadosAdicionais`) ou `regimeTributario` volta 204 e é ignorado; o GET nunca traz o campo. O regime é só exibido como referência (vindo da Receita) e precisa ser marcado na tela do Bling.
- **Consulta de CNPJ** (`publica.cnpj.ws`, em `app/clientes/page.tsx`): nome fantasia fica em `estabelecimento.nome_fantasia` (não no topo); IE = a ativa do estado da empresa (`pickInscricaoEstadual`); regime via `simples.mei`/`simples.simples` (`regimeFromCNPJ`); `endereco` recebe só tipo+logradouro (número/complemento nos campos próprios, senão o Bling repete o número). Contribuinte vem "1 - Contribuinte de ICMS" (com aviso se faltar IE) — com `indicadorIe` 9 a IE não é enviada.

### Reimpressão de DANFE e boleto (2026-11)
- **DANFE do Bling**: `GET /nfe/documento/{chaveAcesso}?formato=pdf` (não `/nfe/{id}/documento`, que nem existe). O PDF vem **comprimido em gzip, em base64**, dentro de `data[0].conteudo` — precisa `zlib.gunzipSync()` antes de usar, senão o arquivo não abre. Implementado em `app/api/bling/nfe-danfe/route.ts`; usa `order.invoiceKey` (chaveAcesso) direto — se só tiver `invoiceNumber`, busca a chave antes via `GET /nfe?numero=`. Retorna `pdfBase64` já descomprimido (nunca um link — diferente da Frenet/Correios).
- **2ª via de boleto do Sicoob**: `GET /cobranca-bancaria/v3/boletos/segunda-via?numeroCliente=&codigoModalidade=1&numeroContaCorrente=&nossoNumero=&gerarPdf=true`, retorna `resultado.pdfBoleto` em base64 — **confirmado funcionando em produção**. Implementado em `app/api/sicoob/boleto-pdf/route.ts`.
- **Botões no modal do pedido** (`OrderDetailsModal`): "Imprimir DANFE" no card de NF-e (abre blob URL) e um ícone de impressora em cada parcela de boleto vinculado (baixa o PDF).
- **Fluxo "Cobrar" no Financeiro** (`app/financeiro/page.tsx`, dentro de `OrderCard`): painel expansível com 2 passos — 1) mensagem de cobrança num só envio ao WhatsApp (saudação + linha de dados + aviso do PIX no final, sem a chave), 2) compartilhar DANFE+boleto via `navigator.share` (só Android/Chrome, mesma limitação do anexo da Recorrência; fora disso baixa os PDFs pra anexar manual). **Sem chave PIX automática** — não existe API pra gerar o cartão de cobrança PIX nativo do WhatsApp (clipe > PIX, valor em destaque), então o usuário anexa a chave com o valor manualmente depois de enviar NF+boleto.

### Frenet — particularidades da API (descobertas na integração, 2026-10)
A documentação oficial (docs.frenet.com.br) está **errada ou desatualizada** em vários pontos — confirmado testando a API diretamente. Antes de mexer em `app/api/shipping/label/route.ts` (bloco `selectedOption.provider === 'Frenet'`) ou `app/api/shipping/quote-frenet/route.ts`, leia isto:

1. **Dois sistemas de cotação, podem divergir**: desde 2026-12 a tela de cotação (`quote-frenet/route.ts`) usa a **mesma API whitelabel da emissão** (`POST /v1/quotes`) — a legada (`api.frenet.com.br/shipping/quote`) fica só como reserva se a whitelabel falhar. Motivo: a legada é a cotação de "loja virtual" e soma um acréscimo fixo da conta (R$ 3,00) + seguro sobre o valor declarado, então a tela mostrava preço mais caro que o cobrado/painel (ex: Sedex R$ 49,21 na tela x R$ 38,01 real). A emissão precisa de uma **pós-cotação separada** (`POST /v1/quotes` na API whitelabel, com `token`+`x-partner-token`) feita na hora de emitir — o `SessionId` da cotação legada NÃO é válido pra emissão. **As transportadoras disponíveis podem ser diferentes entre os dois sistemas, e variam pela origem**: CEP de origem CRV (37430-000) só oferece Correios+Jadlog; BH (30575-110) oferece Optimus/J&T/Loggi/Total Express+Jadlog (sem Correios). Confirmado testando ambas origens direto na API.
2. **Domínio mudou**: a doc e o código antigo usavam `whitelabel.frenet.com.br` — o domínio real de produção é **`whitelabel.apifrenet.com.br`** (confirmado pelo suporte Frenet). Não existe mais ambiente de homologação, só produção.
3. **API responde em camelCase, aceita request em PascalCase**: toda resposta JSON da Frenet (whitelabel) vem em camelCase (`sessionId`, `quotations`, `shippingServiceCode`...), mas a doc OpenAPI mostra PascalCase (`SessionId`, `Quotations`...) e a API aceita o request nesse formato (deserialização case-insensitive do lado deles). O código usa um helper `pick(obj, 'camelCase', 'PascalCase')` pra ler respostas sem depender de qual formato vier.
4. **`Order.Volumes` é objeto único, não array** — apesar do nome no plural e de alguns exemplos sugerirem lista, o schema real (`ShipmentBase.Volumes: $ref Volume`) é um único objeto. Enviar como array causa erro de deserialização .NET (`"The JSON value could not be converted to ...Models.Volume"`). Já corrigido no código.
5. **Dois tokens**: `FRENET_TOKEN` (token do cliente, da conta normal) + `FRENET_PARTNER_TOKEN` (token de parceiro, só obtido contatando `parceiros@frenet.com.br`, com processo de homologação/apresentação). Sem os dois, `/orders/oneclick` falha com 401/credenciais.
6. **Endpoint de emissão**: `POST /orders/oneclick` (existe um equivalente `POST /shipments/oneclick` com schema idêntico — não está claro qual é "oficial", usamos `/orders/oneclick` e o suporte confirmou que está certo).
7. **Saldo insuficiente**: `/orders/oneclick` retorna erro com `Code: 3000` ou `StatusBatch: 2`, incluindo `TransactionUrl` pra recarregar. O código já tem fallback: tenta `POST /orders` (sem oneclick, não paga) pra pelo menos criar o pedido pendente — equivalente ao "carrinho" do Melhor Envio, mas a finalização (pagamento + impressão) só pode ser feita no painel da Frenet, não há confirmação de endpoint pra pagar de volta via API nesse caso específico. **Existe `POST /shipments/checkout`** (array de ShipmentIds) que parece servir pra isso — ainda não implementado/testado.
8. **Rastreio (reescrito em 2026-12-16, `lib/frenet-tracking.ts`)** — sistema "pull" (botão Atualizar), sem webhook. Pedido com `shippingProvider === 'frenet'` vai primeiro para `trackFrenet(trackingNumber, frenetServiceCode, shipmentId)` (antes dos Correios/SiteRastreio, mesmo com código dos Correios). Passos:
   1. `GET /v1/shipments/{shipmentId}` (whitelabel) — **não tem eventos**, mas dá o código ATUAL da etiqueta (`volumes[].labelId`), `quotation.carrierCode` (COR, JAD...), `shippingServiceCode`, `shipmentStatus` (1 Criado · 2 PendentePagamento · 3 FalhaPagamento · 4 SucessoPagamento · 5 Postado · 6 CancelamentoAgendado · 7 Cancelado) e `trackingUrl`. Resolve pedidos em que a emissão guardou o `ShipmentId` no lugar do código (JadLog sem código na hora) — a resposta do rastreio traz `trackingCode` e as telas corrigem o `trackingNumber` do pedido.
   2. API legada `api.frenet.com.br/tracking/trackinginfo` (`TrackingNumber` + `ShippingServiceCode`) — **só traz eventos dos Correios**; JadLog volta `TrackingEvents: []` mesmo com o serviço certo (`F_3`). Sem serviço: erro "ShippingServiceCode ou CarrierCode informado não foram encontrados".
   3. Página pública `https://rastreio.frenet.com.br/{carrierCode}/{código}` — HTML do servidor com o histórico completo de qualquer transportadora (blocos `<div class="tracking-item">` → `title` = status, `details` = "dd/mm/aaaa hh:mm:ss - local"). Lida por `parseFrenetTrackingPage`. Datas em horário de Brasília (-03:00).
   A API whitelabel não tem endpoint de rastreio (lista completa em `/swagger-original.json`). `GET /v1/shipments?page=&per_page=` lista os envios (útil pra diagnóstico, só leitura).
9. **`Order.Created` é obrigatório** (ISO 8601, ex: `new Date().toISOString()`), apesar de a doc OpenAPI mostrar como campo opcional. Sem ele, o oneclick recusa o pedido ANTES de validar o resto, retornando só o erro genérico `código 2999 "Erro ao processar o envio"` com um trace ID opaco — foi preciso o suporte Frenet olhar os logs internos pra identificar isso (não dava pra descobrir só pela doc). Já corrigido no código — se o 2999 voltar a aparecer, não é mais esse campo (já investigar outra causa).
10. **Diagnóstico direto**: dá pra testar chamadas de **cotação** (`/v1/quotes`, `/v1/carriers/services`) direto via `node -e` usando as credenciais de `.env.local` sem custo. **NUNCA testar `/orders/oneclick` fora do fluxo real do app** — é uma transação real que paga de verdade e consome o saldo/limite de etiquetas.
11. **Formato da etiqueta (A4/A6)**: não é campo do corpo da requisição — é o header opcional `x-printing-format` em `/orders/oneclick` (e também em `/orders`, `/shipments/oneclick`, `GET /shipments/{id}/label`, `/shipments/batch/label/generate`). Sem o header, a Frenet gera em A4. Código envia `'x-printing-format': 'A6'` em todas essas chamadas. **Confirmado pelo usuário em produção — funciona.**
12. **`LabelUrl`/`DeclarationUrl` da resposta do oneclick são páginas HTML de "preview de impressão" (`PrintPreviewCart/Label?...`), não um PDF** — por isso abrem no navegador exigindo Ctrl+P, diferente de Correios/TEX (cujo link já é um PDF com `Content-Disposition: attachment`). Pra baixar um PDF de verdade, o código faz uma chamada extra depois do oneclick: `POST /shipments/batch/label/generate` (body `[ShipmentId]`, mesmos headers + `x-printing-format`) retorna um PDF já combinado (etiqueta + declaração) em base64 no campo `Document`. Esse PDF é cacheado em memória (`lib/frenetLabelCache.ts`, TTL 30 min, mesmo padrão de `texLabelCache`/`daceCache`) e servido via `/api/shipping/label?tipo=frenet&token={shipmentId}` com `Content-Disposition: attachment`. Se essa chamada extra falhar, cai no fallback do `LabelUrl`/`DeclarationUrl` originais (abre no navegador, como antes).
13. **Rastreio da Frenet exige `ShippingServiceCode` junto do `TrackingNumber`** (schema `TrackingRequest` de `/tracking/trackinginfo`) — o código só enviava o `TrackingNumber`. A Frenet parece inferir a transportadora pelo formato do código quando possível (funciona pra Correios), mas não pra JadLog (e provavelmente outras não-Correios), então o rastreio falhava silenciosamente sem esse campo. Corrigido: o `ShippingServiceCode` usado na pós-cotação é devolvido na emissão (`frenetServiceCode` na resposta de `/api/shipping/label`), salvo no pedido (`Order.frenetServiceCode`) e reenviado em toda sincronização de rastreio (`OrderDetailsModal`, `KanbanBoard`, `app/logistica/page.tsx` → `/api/shipping/track`). Pedidos sem `frenetServiceCode` salvo agora rastreiam também: o serviço e a transportadora vêm do `GET /shipments/{shipmentId}` (item 8).

### Itens/declaração de conteúdo nas etiquetas (2026-12)
`lib/shipment-items.ts` → `buildShipmentItems(order, goodsValue)` monta a lista de produtos usada por **Frenet, Correios, Melhor Envio e Superfrete** (Total Express ainda usa a lógica antiga própria).
- **Preço é UNITÁRIO em todas**: Frenet `Items[].Price`, ME/Superfrete `unitary_value`, Correios `itensDeclaracaoConteudo.valor` (schema oficial em `api.correios.com.br/prepostagem/v3/api-docs`: "Valor Unitário do Item"). Antes o código mandava `total ÷ nº de linhas` como unitário e a transportadora multiplicava pela quantidade (40 pacotes de R$ 1.120 viravam R$ 44.800 no painel da Frenet).
- **Com NF** (`invoiceNumber`/`invoiceKey`): lê a nota no Bling (`GET /nfe?numero=` → `GET /nfe/{id}`) e usa descrição, SKU, quantidade, `valor` unitário e `pesoBruto` de cada item (peso 0 no Bling → tira da descrição, ex: "500G"). Frenet também recebe `Invoice { Key, Number, Series, Value }` e `Weight` por item (sem peso por item, o painel recalculava altura/peso da caixa errado ao editar).
- **Sem NF ou Bling falhou**: produtos do Fluxia com preço unitário = valor total ÷ quantidade total de pacotes (soma bate com o total, diferença de centavos por arredondamento).
- `goodsValue` = `invoiceValue || insuranceValue` do pedido original — valor real da mercadoria, mesmo quando a etiqueta é emitida sem seguro.

### Entrada de pedidos — WhatsApp (IA) e Manual (2026-12)
Botões "WhatsApp" e "Manual" na Produção abrem o mesmo `components/WhatsAppImportModal.tsx` (prop `startManual`). Tela de revisão por pedido: cliente (`CustomerSearchForm`) → produtos (`components/QuickProductPicker.tsx`: botões de produto/peso/moagem/qtd, "Personalizado" vai no nome, kit de amostra) → pagamento, data, amostra, observações. Botão "Repetir último pedido" (`findLastOrder`: documento → `clientId` → nome/fantasia idêntico, ignora amostras, busca em `allOrders`). Cliente novo só é criado no Bling se a caixa "Cadastrar no Bling" for marcada (vem desmarcada). Marcada com CNPJ → `CustomerSearchForm` consulta a Receita sozinho (`lib/cnpj.ts`, o mesmo buscador da página Clientes): razão social, IE, contribuinte e regime vêm da Receita; fantasia/e-mail/telefone/endereço só preenchem o que está vazio (o endereço do pedido pode ser o de entrega — se a Receita tiver outro, aparece "Usar o da Receita"). `missingFiscalFields()` bloqueia o cadastro sem os dados da NF (doc, CEP, rua, número, bairro, cidade, UF, IE se contribuinte). Cria com `createBlingCustomer()` (`lib/bling-client.ts`, mesma regra do Salvar de Clientes + GET do cadastro completo). Regime não é gravável pela API → toast lembra de marcar no Bling.
- **IA (`lib/gemini.ts`)**: plano gratuito do Gemini. `generateWithFallback` tenta `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3.5-flash` (este com `thinkingLevel: LOW`), timeout de 25 s por chamada; se todos estiverem ocupados, espera 3 s e faz mais uma rodada, depois mostra `GEMINI_BUSY_MESSAGE` com botão "Preencher manualmente". Medido: lite ~1,5–2,5 s x 3.5-flash com pensamento padrão ~8 s. A 2ª chamada (`parseAddressWithGemini`) só roda se faltar o número do endereço.
- **Assinaturas Claude Pro/Max e Google AI Pro não dão acesso à API** — não servem para o Fluxia. Usar IA paga = cobrança de API à parte.
- **Casamento com a base** (`enrichOrderDataAsync`, `lib/customerService.ts`): lista de clientes baixada uma vez por análise (`loadCustomersForMatching`, ignora `substituidoPor`). Nomes com < 4 letras são ignorados — antes `"qualquer".includes("")` fazia todo cliente desconhecido "casar" com o 1º cadastro sem fantasia (CLIENTES LOJA VIRTUAL).
- `paymentCondition` e `observations` lidos pela IA agora são gravados no pedido (antes eram descartados).

### Produtos, personalizados e envio ao Bling (2026-12)
- **Formato do item**: Quantidade, tipo, gramatura, moagem e "personalizado" no fim — "10x Catuaí 250g moído", "12x Yellow 250g grãos personalizado". Exibição em `lib/product-display.ts` (card do Kanban e modal). Tipo de embalagem (stand up, 4 soldas, kraft, branca…) fica na observação do item.
- **Personalizado = produto próprio** (embalagem do cliente, preço diferente). Gravado no nome ("Catuaí personalizado"); pedidos antigos têm a palavra só na observação — `isPersonalizado()` aceita os dois.
- **Pedido → Bling** (`app/api/bling/create-order`): `findProductMapping()` (`lib/product-matching.ts`) casa tipo + peso + moagem + personalizado em `product_mapping`. Sem produto exato **o pedido não é criado** (422 com a lista do que falta) — antes uma busca "só pelo nome" mandava produto/peso/preço errado (106 de 148 itens personalizados). O seletor rápido mostra "sem produto no Bling" com a mesma regra.
- **SKU (código no Bling)**: tipo + gramatura + moagem + "P" se personalizado. Ex.: `102501` = Catuaí (10) 250g (250) grãos (1); `102502P` = Catuaí 250g moído personalizado. Tipos: 10 Catuaí Vermelho Torra Média · 11 Bourbon · 12 Torra Clara · 13 Torra Intensa · 14 Gourmet · 15 Yellow. Gramatura: 040, 120, 250, 500, 100 (1kg), 010 (drip unidade). Moagem: 1 grãos, 2 moído. 40g tem um código só por café (sem separar moagem).
- **Editar produto pela API do Bling** (`PUT /produtos/{id}`): substitui o cadastro inteiro e **apaga as fotos hospedadas no Bling** (`midia.imagens.internas` é ignorado no PUT). Sempre: GET completo → mudar só o campo → reenviar as fotos em `midia.imagens.imagensURL: [{ link }]` (o Bling reimporta) → GET e comparar (composição, tributação, GTIN, pesos, fotos). Em 2026-12 os códigos do Yellow foram trocados de 14 para 15 (152501, 152502, 150402, 151001, 151201P, 151202P), os do Gourmet personalizado de CGP* para o padrão (140402P, 142502P, 145002P) e o Gourmet 5kg de 155000 para `145000`; `product_mapping`/`catalogo_produtos` atualizados.
- **Linha de produtos (Bling, 2026-12)**: nossa embalagem — 40g, 120g (Catuaí/Bourbon), 250g (exceto Gourmet), 500g só Gourmet, 1kg todos, 5kg Gourmet, drip caixa (Catuaí) e drip unidade (Catuaí, Bourbon). Personalizados — os 6 cafés em 40g (código único, sem moagem), 120g, 250g e 1kg grãos/moído; 500g Catuaí e Gourmet; drip **unidade** de Catuaí/Bourbon/Gourmet/Yellow (não existe caixa personalizada). Preço: personalizado 40g e 1kg = nossa marca; 120g/250g = nossa marca + R$ 2 (Gourmet 120g R$ 14, 250g R$ 21,30, 500g R$ 40).
- **CEST do café** (Convênio ICMS 142/18, Anexo XVII, item 96) — depende da moagem e do peso: **17.096.00** moído ≤ 2 kg · **17.096.01** moído > 2 kg · **17.096.02** grão ≤ 2 kg · **17.096.03** grão > 2 kg · **17.096.04** moído em cápsulas. Drip = moído. Minis 20g/40g têm código único e usam 17.096.00 (85% das vendas são moído; código termina em 2). Gourmet 500g grãos e moído têm o mesmo GTIN de propósito (só existe embalagem impressa de moído; grãos leva etiqueta). Revisado em 2026-12: 90 cafés com CEST certo.
- **Composição (estoque no Bling, ainda não usado)**: nossa marca = embalagem da marca (250g) ou lisa + rótulo (120g/1kg; rótulos 1kg EMB010/011 Catuaí, EMB020/021 Bourbon, EMB025/026 Torra Clara, EMB027/028 Torra Intensa, EMB029/030 Yellow) + saca do café × kg; personalizado = embalagem lisa do peso + saca × kg (sem nosso rótulo; 500g só a saca). Torra Clara/Intensa usam a saca do Catuaí Vermelho (INS001); Yellow usa INS003.
- **Drip no Fluxia**: caixa = "DripCoffee Cx" / peso "Cx"; unidade = "DripCoffee" (Catuaí) ou "DripCoffee Bourbon|Gourmet|Yellow" / peso "Un". `dripInfo()` separa café e formato no casamento com o Bling.

### Tipos canônicos de produto (Dashboard)
Os 6 tipos canônicos para ranking de kg: `Catuaí`, `Torra Clara`, `Torra Intensa`, `Bourbon`, `Yellow`, `Gourmet`
- DripCoffee → Catuaí (100g)
- Gourmet Personalizado → Gourmet

## Campos Chave do tipo `Order` (lib/types.ts)
```typescript
boletoLinked?: boolean
invoiceLinked?: boolean
invoiceKey?: string
invoiceNumber?: string
noInvoiceLinked?: boolean
noInvoiceBlingOrderId?: string
blingOrderId?: number
blingOrderNumero?: number       // número sequencial do pedido no Bling (não o ID interno)
paymentConfirmedManually?: boolean
isSample?: boolean
trackingNumber?: string
shipmentId?: string
shippingProvider?: string       // 'melhorenvio' | 'correios' | 'superfrete' — tipo desatualizado, falta 'frenet'/'totalexpress' (não quebra pq é atribuído via `any`)
dceUrl?: string                 // Correios/ME — ver também `declarationUrl` da Frenet (mesmo propósito, campo diferente na resposta da API)
lastRecurrenceContact?: string  // ISO timestamp — "movido para o fim" da fila da Recorrência (vale até o fim do dia / próximo Atualizar)
lastRecurrenceApproach?: string // ISO timestamp da última abordagem via WhatsApp na Recorrência
recurrenceApproachChannel?: 'pessoal' | 'business'
recurrenceRemoved?: boolean     // legado — exclusão da recorrência agora é via bling_customers.participaRecorrencia
```

**Campos `participaRecorrencia`, `contatoNome`, `tagsRecorrencia`, `observacaoRecorrencia`** vivem na coleção **`bling_customers`**, não no `Order` — `participaRecorrencia` é a fonte única de verdade de quem participa da Recorrência (ver seção "Recorrência" acima e padrão `mostrarNoMapa`).

## Convenções do Projeto (AGENTS.md)
- Leads usam `notas` (português), não `notes`
- Orders usam `observations` para notas
- Sempre rodar `npx tsc --noEmit` antes de commitar
- Dark/light mode com prefixo `dark:` do Tailwind
- Tailwind v4: classes dinâmicas com template literals precisam de backtick + `${}`

## Como Trabalhamos
1. **Investigar antes de modificar** — sempre ler o código atual antes de propor mudanças
2. **Propor plano antes de implementar** — apresentar o que vai mudar e aguardar aprovação
3. **Nunca alterar o que está funcionando** sem necessidade
4. **Rodar `npx tsc --noEmit`** antes de qualquer commit
5. **Commits separados** para facilitar cópia:

```bash
git add .
git commit -m "feat/fix: descrição clara"
git push
```

## URLs Importantes
- **Produção:** `https://fluxia-next.vercel.app`
- **Preview local:** `npm run dev` → `http://localhost:3000`
- **Testar API:** `curl -X POST https://fluxia-next.vercel.app/api/rota -H "Content-Type: application/json" -d '{}'`

## Dicas de Debugging
- **Build falhou no Vercel:** `npx tsc --noEmit` localmente primeiro
- **Erro 405 em rota de API:** normal ao acessar via GET no navegador; usar curl com POST
- **Variáveis de ambiente:** só existem no Vercel, não localmente; testes de API externos via `https://fluxia-next.vercel.app/api/...`
