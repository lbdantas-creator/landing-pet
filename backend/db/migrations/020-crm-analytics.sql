-- Migração 020: CRM da dona + medição de acessos (analytics).
--
-- O que nasce aqui:
-- - analytics_events: visita anônima ao site (sessão aleatória do
--   navegador, página sem query string, origem reduzida ao domínio,
--   dispositivo aproximado). NÃO guarda IP, user-agent cru, CPF,
--   e-mail nem qualquer fingerprint. customer_id só é preenchido
--   quando a própria pessoa se cadastra na mesma sessão
--   (sessao_analytics_id no POST /api/auth/register) — é o vínculo
--   que permite à dona ver "veio de onde" sem rastrear quem não
--   se cadastrou.
-- - customers.analytics_sessao_id / analytics_origem: foto da
--   origem no cadastro (mesmo vínculo, leitura rápida no CRM).
-- - crm_etiquetas + crm_cliente_etiquetas: etiquetas livres da dona.
-- - crm_notas: anotações internas sobre o cliente (só a dona lê).
-- - crm_tarefas: follow-ups da dona, com ou sem cliente ligado.
-- - crm_clientes: etapa manual do funil de relacionamento por
--   cliente (novo/em_contato/interessado/cliente/recorrente/
--   inativo). Sem linha = etapa "novo".
-- - crm_campanhas + crm_campanha_destinatarios: campanha apenas
--   PREPARADA (lista de destinatários que deram opt-in no canal,
--   migração 011). Não existe estado "enviada" nem envio
--   automático nesta migração: preparar não manda mensagem.
--
-- Retenção (documentada em backend/CRM.md): analytics_events por
-- 180 dias; depois disso a dona pode apagar com o DELETE comentado
-- no fim deste arquivo. Notas/tarefas/etiquetas/campanhas são
-- registro do negócio e ficam até a dona apagar; anonimizar a
-- conta (migração 015) não apaga nota/tarefa automaticamente —
-- ver risco no CRM.md.
--
-- Idempotente: pode rodar mais de uma vez sem erro.
-- Ordem segura: aplicar ANTES de publicar o código novo (as rotas
-- /api/analytics e /api/admin/crm consultam estas tabelas). O
-- cadastro público NÃO quebra sem esta migração: o vínculo de
-- sessão é melhor-esforço com savepoint (routes/auth.js).
-- Não aplicar sem aprovação da dona.

CREATE TABLE IF NOT EXISTS analytics_events (
    id          BIGSERIAL PRIMARY KEY,
    -- Id aleatório gerado no navegador (16-64 chars seguros).
    -- Não é cookie de login nem identifica a pessoa.
    sessao_id   VARCHAR(64) NOT NULL
        CONSTRAINT analytics_sessao_check
        CHECK (sessao_id ~ '^[A-Za-z0-9_-]{16,64}$'),
    evento      VARCHAR(30) NOT NULL DEFAULT 'visita'
        CONSTRAINT analytics_evento_check
        CHECK (evento IN ('visita')),
    -- Só o caminho (ex.: /loja), sem query string: query pode
    -- carregar token/e-mail e não entra na medição.
    pagina      VARCHAR(220) NOT NULL
        CONSTRAINT analytics_pagina_check
        CHECK (pagina ~ '^/[A-Za-z0-9/_.\-]{0,219}$'),
    -- Domínio de origem (ex.: www.google.com) ou 'direto'.
    -- Caminho e query do referrer são descartados na API.
    origem      VARCHAR(120) NOT NULL DEFAULT 'direto',
    dispositivo VARCHAR(20) NOT NULL DEFAULT 'desconhecido'
        CONSTRAINT analytics_dispositivo_check
        CHECK (dispositivo IN (
            'celular', 'tablet', 'computador', 'desconhecido'
        )),
    -- Preenchido só no cadastro feito na mesma sessão.
    customer_id BIGINT
        REFERENCES customers (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS analytics_events_created_idx
    ON analytics_events (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS analytics_events_sessao_idx
    ON analytics_events (sessao_id, created_at);
CREATE INDEX IF NOT EXISTS analytics_events_pagina_idx
    ON analytics_events (pagina, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_events_customer_idx
    ON analytics_events (customer_id)
    WHERE customer_id IS NOT NULL;

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS analytics_sessao_id VARCHAR(64),
    ADD COLUMN IF NOT EXISTS analytics_origem VARCHAR(120);

CREATE INDEX IF NOT EXISTS customers_analytics_sessao_idx
    ON customers (analytics_sessao_id)
    WHERE analytics_sessao_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS crm_etiquetas (
    id         BIGSERIAL PRIMARY KEY,
    nome       VARCHAR(60) NOT NULL,
    cor        VARCHAR(7) NOT NULL DEFAULT '#3f7d4e'
        CONSTRAINT crm_etiquetas_cor_check
        CHECK (cor ~ '^#[0-9A-Fa-f]{6}$'),
    created_by BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- "VIP" e "vip" são a mesma etiqueta.
CREATE UNIQUE INDEX IF NOT EXISTS crm_etiquetas_nome_unique
    ON crm_etiquetas (LOWER(nome));

CREATE TABLE IF NOT EXISTS crm_cliente_etiquetas (
    customer_id BIGINT NOT NULL
        REFERENCES customers (id) ON DELETE CASCADE,
    etiqueta_id BIGINT NOT NULL
        REFERENCES crm_etiquetas (id) ON DELETE CASCADE,
    created_by  BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (customer_id, etiqueta_id)
);

CREATE INDEX IF NOT EXISTS crm_cliente_etiquetas_etiqueta_idx
    ON crm_cliente_etiquetas (etiqueta_id);

CREATE TABLE IF NOT EXISTS crm_notas (
    id          BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL
        REFERENCES customers (id) ON DELETE CASCADE,
    texto       VARCHAR(2000) NOT NULL,
    autor_id    BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS crm_notas_customer_idx
    ON crm_notas (customer_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS crm_tarefas (
    id           BIGSERIAL PRIMARY KEY,
    customer_id  BIGINT
        REFERENCES customers (id) ON DELETE CASCADE,
    titulo       VARCHAR(160) NOT NULL,
    descricao    VARCHAR(1000),
    prioridade   VARCHAR(10) NOT NULL DEFAULT 'media'
        CONSTRAINT crm_tarefas_prioridade_check
        CHECK (prioridade IN ('baixa', 'media', 'alta')),
    status       VARCHAR(10) NOT NULL DEFAULT 'aberta'
        CONSTRAINT crm_tarefas_status_check
        CHECK (status IN ('aberta', 'concluida')),
    vence_em     TIMESTAMPTZ,
    concluida_em TIMESTAMPTZ,
    autor_id     BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS crm_tarefas_status_vence_idx
    ON crm_tarefas (status, vence_em);
CREATE INDEX IF NOT EXISTS crm_tarefas_customer_idx
    ON crm_tarefas (customer_id, status);

CREATE TABLE IF NOT EXISTS crm_clientes (
    customer_id    BIGINT PRIMARY KEY
        REFERENCES customers (id) ON DELETE CASCADE,
    etapa          VARCHAR(30) NOT NULL DEFAULT 'novo'
        CONSTRAINT crm_clientes_etapa_check
        CHECK (etapa IN (
            'novo', 'em_contato', 'interessado',
            'cliente', 'recorrente', 'inativo'
        )),
    atualizado_por BIGINT
        REFERENCES customers (id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS crm_clientes_etapa_idx
    ON crm_clientes (etapa);

CREATE TABLE IF NOT EXISTS crm_campanhas (
    id                  BIGSERIAL PRIMARY KEY,
    nome                VARCHAR(120) NOT NULL,
    canal               VARCHAR(10) NOT NULL
        CONSTRAINT crm_campanhas_canal_check
        CHECK (canal IN ('email', 'whatsapp')),
    -- Filtro usado na preparação (foto do critério, não regra viva).
    segmento            VARCHAR(40),
    etiqueta_id         BIGINT
        REFERENCES crm_etiquetas (id) ON DELETE SET NULL,
    titulo              VARCHAR(160),
    mensagem            VARCHAR(2000),
    -- Só 'preparada' (e 'cancelada' se um dia houver tela disso):
    -- esta migração não cria caminho de envio.
    status              VARCHAR(20) NOT NULL DEFAULT 'preparada'
        CONSTRAINT crm_campanhas_status_check
        CHECK (status IN ('preparada', 'cancelada')),
    total_destinatarios INTEGER NOT NULL DEFAULT 0
        CHECK (total_destinatarios >= 0),
    created_by          BIGINT
        REFERENCES customers (id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crm_campanha_destinatarios (
    campanha_id BIGINT NOT NULL
        REFERENCES crm_campanhas (id) ON DELETE CASCADE,
    customer_id BIGINT NOT NULL
        REFERENCES customers (id) ON DELETE CASCADE,
    canal       VARCHAR(10) NOT NULL
        CONSTRAINT crm_destinatarios_canal_check
        CHECK (canal IN ('email', 'whatsapp')),
    -- Quando o cliente ligou o opt-in (foto na preparação;
    -- NULL = ligou antes de existir carimbo). Quem desligar
    -- depois continua na lista preparada: conferir de novo
    -- antes de qualquer envio futuro, fora desta migração.
    optin_em    TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (campanha_id, customer_id)
);

-- Retenção de analytics (rodar manualmente/agendado, com
-- aprovação da dona — NÃO faz parte da aplicação da migração):
-- DELETE FROM analytics_events
--  WHERE created_at < NOW() - INTERVAL '180 days';
