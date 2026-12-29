-- Responsabilidades por serviço, check-in e tarefas do dia.
CREATE TABLE IF NOT EXISTS servico_responsaveis (
    id              BIGSERIAL PRIMARY KEY,
    servico_nome    VARCHAR(80) NOT NULL,
    funcionario_id  BIGINT NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (servico_nome, funcionario_id)
);
CREATE INDEX IF NOT EXISTS servico_responsaveis_servico_idx
    ON servico_responsaveis (servico_nome);

ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS responsavel_id BIGINT
        REFERENCES customers (id) ON DELETE SET NULL;
ALTER TABLE appointments
    ADD COLUMN IF NOT EXISTS checkin_em TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS tarefas_dia (
    id              BIGSERIAL PRIMARY KEY,
    titulo          VARCHAR(160) NOT NULL,
    descricao       VARCHAR(500),
    responsavel_id  BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    data            DATE NOT NULL DEFAULT CURRENT_DATE,
    concluida_em    TIMESTAMPTZ,
    criada_por      BIGINT REFERENCES customers (id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tarefas_dia_data_idx
    ON tarefas_dia (data, responsavel_id);
