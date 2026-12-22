# CRM da dona + medição de acessos (migração 020)

Backend em `routes/crm.js`, montado em `app.js`:

- `POST /api/analytics/evento` — público (origem conferida +
  rate-limit de 300/15 min por IP, IP só em memória).
- `/api/admin/crm/*` — **somente papel `dono`**. Funcionário,
  veterinário e cliente recebem `403`; deslogado, `401`.
  Mutações exigem `Origin` autorizada (mesmo `verificarOrigem`
  do resto da API) e gravam auditoria em `audit_log` com
  detalhes mínimos (nunca texto de nota/mensagem nem dado
  pessoal do cliente).

## Ordem de publicação

1. Aplicar `db/migrations/020-crm-analytics.sql` no Neon
   (idempotente; **não aplicar sem aprovação da dona**).
2. Publicar o backend. Antes da migração, analytics responde
   `503` honesto e o CRM responde `503`; o cadastro público
   **não quebra** (vínculo de sessão é melhor-esforço com
   savepoint em `routes/auth.js`).

## Analytics (visita anônima)

`POST /api/analytics/evento`

```json
{
  "sessao_id": "id-aleatorio-do-navegador-123",
  "evento": "visita",
  "pagina": "/loja",
  "referrer": "https://www.google.com/search?q=...",
  "dispositivo": "celular"
}
```

- `sessao_id`: obrigatório, `^[A-Za-z0-9_-]{16,64}$`. Gerar no
  front (ex.: `crypto.randomUUID()` sem hífens ou com) e guardar
  em `sessionStorage`/`localStorage`. Não é cookie de login.
- `evento`: opcional, único valor aceito `visita`.
- `pagina`: obrigatório, só caminho (`/`, `/loja`), **sem query
  string** — query pode carregar token/e-mail.
- `referrer`: opcional; o servidor reduz ao domínio
  (`www.google.com`). Ausente/vazio grava origem `direto`.
- `dispositivo`: opcional, `celular|tablet|computador|
  desconhecido`; ausente, o servidor aproxima pelo user-agent
  **sem gravá-lo**.
- Qualquer outro campo (nome, e-mail, CPF, senha…) → `400`.
  Não gravamos IP, user-agent cru nem fingerprint.
- Resposta `201 { mensagem, registrado: true }`.

### Vínculo com o cadastro

O front pode mandar `sessao_analytics_id` (mesmo formato) no
corpo do `POST /api/auth/register`. Se válido, as visitas
daquela sessão passam a apontar para a conta nova
(`analytics_events.customer_id`) e a origem da primeira visita
fica em `customers.analytics_origem`. Sessão inválida,
inexistente ou já vinculada a outra conta é ignorada sem
quebrar o cadastro. Quem nunca se cadastra continua anônimo.

## CRM — leitura

Período: `?dias=1..366` (padrão 30), janela móvel terminando
agora. Paginação: `pagina`/`por_pagina` (padrão 50, teto 100),
resposta com objeto `paginacao` (padrão da casa).

| Rota | Resposta |
|---|---|
| `GET /api/admin/crm/resumo?dias=` | `periodo`, `funil`, `clientes {total, novos_no_periodo, recorrentes, optin_email, optin_whatsapp}`, `tarefas {abertas, vencidas}`, `campanhas {preparadas}`, `sem_dados` |
| `GET /api/admin/crm/funil?dias=` | `periodo`, `funil`, `por_dia[]` (dia no fuso America/Bahia, dias sem movimento vêm com zero) |
| `GET /api/admin/crm/acessos?dias=&pagina=&por_pagina=` | `resumo {sessoes, visitas, por_pagina[], por_origem[], por_dispositivo[]}`, `recentes[]` (sessão truncada em `sessao_ref`), `paginacao`, `sem_dados` |
| `GET /api/admin/crm/clientes?busca=&segmento=&etiqueta_id=&etapa=&ordenar=valor\|recente\|nome&pagina=&por_pagina=` | `clientes[]`, `segmentos`, `etapas`, `paginacao`, `sem_dados` |
| `GET /api/admin/crm/clientes/:id` | `cliente`, `resumo {valor_total_centavos, conclusoes, ticket_medio_centavos, pontos_creditados}`, `pets[]`, `historico {pedidos[], agendamentos[]}` (últimos 50), `notas[]`, `tarefas[]` |
| `GET /api/admin/crm/relatorios?dias=` | `valor {top_clientes[], receita_pedidos_por_dia[]}`, `frequencia`, `servicos_top[]` e `produtos_top[]` (cada item com `nome` do serviço/produto, `quantidade` e `receita_centavos`, ordenados do maior para o menor), `receita`, `clientes_recorrentes`, `pontos_emitidos`, `origem[]`, `sem_dados` |

`funil`: `acessos_sessoes`, `visitas`, `cadastros`,
`agendamentos` (criados no período, sem cancelados),
`clientes_com_agendamento`, `agendamentos_concluidos`,
`pedidos_concluidos`, `clientes_com_pedido_concluido`,
`taxas_percentual {acesso_para_cadastro,
cadastro_para_agendamento, agendamento_para_pedido_concluido,
acesso_para_pedido_concluido}` (percentual com 1 casa; `null`
quando a base é zero — sem acesso medido não existe "0%"),
`receita {pedidos_concluidos_centavos,
servicos_concluidos_centavos, total_centavos,
ticket_medio_pedido_centavos}` e `sem_dados`.

**Data-base do funil:** a pedido da proprietária, o funil
conta somente a partir de **22/12/2026** (meia-noite em
Salvador, `2026-12-22T03:00:00.000Z`, campo
`contando_desde`). Acessos, cadastros, agendamentos e pedidos
concluídos anteriores não entram no funil nem na série por
dia dele, mesmo em períodos de 90/365 dias; o período do
funil é limitado a essa data. Clientes, acessos e relatórios
de produtos/serviços seguem o período escolhido.

**Leitura honesta do funil:** são contagens do período, não
coorte — quem se cadastrou no período pode ter acessado antes
dele (ou antes de a medição existir), então uma taxa pode
passar de 100%. A tela deve mostrar os números absolutos junto
das taxas. Sem carimbo de conclusão em `orders`/`appointments`,
"concluído no período" usa a data de criação do pedido/
agendamento com status atual `concluido`.

Cliente da lista/detalhe: `id, nome, email, whatsapp, ativo,
cliente_desde, ofertas_email, ofertas_whatsapp, etapa_funil,
etiquetas[{id, nome, cor}], total_pets, pedidos_concluidos,
agendamentos_concluidos, valor_pedidos_centavos,
valor_servicos_centavos, valor_total_centavos,
ultima_compra_em, ultimo_agendamento_em, tarefas_abertas,
origem` (`desconhecida` quando o cadastro não veio de sessão
medida). Valor = pedidos concluídos + serviços concluídos
(foto do preço do agendamento), vida toda. Ids de etiqueta
dentro de `etiquetas[]` podem vir como número (JSON do banco);
tratar como id, sem comparar tipo.

Segmentos (`segmento=`): `todos`, `novos_30d` (cadastro ≤30d),
`recorrentes` (2+ conclusões), `sem_compra` (nenhuma
conclusão), `inativos_90d` (cadastro há 90+d e nenhuma
conclusão há 90+d), `alto_valor` (R$ 500+ em conclusões),
`optin_email`, `optin_whatsapp`, `optin_qualquer`.
Etapas manuais (`etapa=`): `novo`, `em_contato`, `interessado`,
`cliente`, `recorrente`, `inativo` (sem registro = `novo`).

## CRM — escrita

Corpo com campo desconhecido → `400` (padrão da casa).

| Rota | Corpo / efeito |
|---|---|
| `PATCH /api/admin/crm/clientes/:id/etapa` | `{etapa}` |
| `GET/POST /api/admin/crm/etiquetas` | POST `{nome, cor? #RRGGBB}`; nome duplicado (sem diferenciar caixa) → `409` |
| `PATCH/DELETE /api/admin/crm/etiquetas/:id` | excluir etiqueta não exclui cliente |
| `POST /api/admin/crm/clientes/:id/etiquetas` | `{etiqueta_id}` (repetir é ok) |
| `DELETE /api/admin/crm/clientes/:id/etiquetas/:etiquetaId` | `404` se o cliente não tinha a etiqueta |
| `GET/POST /api/admin/crm/clientes/:id/notas` | POST `{texto}` até 2000 chars |
| `PATCH/DELETE /api/admin/crm/notas/:id` | `{texto}` |
| `GET /api/admin/crm/tarefas?status=aberta\|concluida\|todas&cliente_id=` | padrão `aberta` |
| `POST /api/admin/crm/tarefas` ou `POST /api/admin/crm/clientes/:id/tarefas` | `{titulo, descricao?, cliente_id?, vence_em? (AAAA-MM-DD ou ISO; data vale fim do dia em Salvador), prioridade? baixa\|media\|alta, status?}` |
| `PATCH/DELETE /api/admin/crm/tarefas/:id` | concluir carimba `concluida_em`; reabrir limpa |
| `GET /api/admin/crm/campanhas` / `GET /api/admin/crm/campanhas/:id` | detalhe traz `destinatarios[]` com `optin_atual` |
| `POST /api/admin/crm/campanhas/preparar` | ver abaixo |
| `DELETE /api/admin/crm/campanhas/:id` | só campanha `preparada` |

### Campanha: só preparar, nunca enviar

`POST /api/admin/crm/campanhas/preparar`

```json
{
  "nome": "Banho de janeiro",
  "canal": "email",
  "segmento": "recorrentes",
  "titulo": "Oi!",
  "mensagem": "Tem banho com desconto."
}
```

Filtro: `segmento` e/ou `etiqueta_id`, **ou** `cliente_ids`
(até 500; não combina com os outros). Sem filtro = todos.
Destinatário é só quem está ativo, não anonimizado, bate o
filtro **e ligou o opt-in do canal** (`ofertas_email`/
`ofertas_whatsapp`, migração 011). Quem bate o filtro sem
opt-in volta contado em `excluidos_sem_optin` e não entra.
Resposta `201 {campanha, total_destinatarios,
excluidos_sem_optin, enviada: false}`.

**Não existe rota de envio** (`POST .../campanhas/:id/enviar`
responde 404) e a tabela não tem estado "enviada". A lista de
destinatários é uma foto da preparação: quem desligar o opt-in
depois continua nela — o detalhe mostra `optin_atual` para
conferir antes de qualquer envio futuro, que será outra
entrega, com aprovação própria.

## Retenção e privacidade

- `analytics_events`: **180 dias**. Depois, apagar (manual ou
  agendado, com aprovação da dona — SQL comentado no fim da
  migração 020). Não há expurgo automático nesta entrega.
- Notas, tarefas, etiquetas, etapas e campanhas preparadas são
  registro do negócio: ficam até a dona apagar pela API.
- Anonimizar a conta (migração 015) **não** apaga notas/tarefas
  do cliente automaticamente, e o cliente anonimizado some das
  listas do CRM — nota antiga pode ficar órfã de tela. Tratar
  numa entrega futura se a dona quiser expurgo junto.
- Auditoria (`audit_log`) registra ação/entidade/ids e
  contagens, sem texto de nota/mensagem e sem dado pessoal.
- A página de privacidade do site precisa mencionar a medição
  de acessos anônima quando isto for ao ar (texto é da dona).
