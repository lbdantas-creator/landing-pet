-- Disponibilidade por datas específicas do veterinário.
-- Formato: {"2026-12-24":{"horarios":[8,9],"modalidade":"teleconsulta"}}
-- horarios [] significa não atender naquela data. A exceção
-- prevalece sobre a grade semanal (horarios) e a modalidade
-- geral somente naquele dia. Aplicar antes de publicar o código
-- que lê esta coluna.
ALTER TABLE veterinarians
    ADD COLUMN IF NOT EXISTS disponibilidade_datas JSONB NOT NULL DEFAULT '{}';

ALTER TABLE veterinarians
    DROP CONSTRAINT IF EXISTS veterinarians_disponibilidade_datas_check;
ALTER TABLE veterinarians
    ADD CONSTRAINT veterinarians_disponibilidade_datas_check
    CHECK (jsonb_typeof(disponibilidade_datas) = 'object');

-- Histórico e justificativa de cada alteração feita pelo próprio
-- veterinário. A notificação interna da proprietária é gravada em
-- alertas_internos, vinculada ao veterinário.
CREATE TABLE IF NOT EXISTS veterinario_disponibilidade_alteracoes (
    id              BIGSERIAL PRIMARY KEY,
    veterinario_id  BIGINT NOT NULL
        REFERENCES veterinarians (id) ON DELETE CASCADE,
    alterado_por    BIGINT
        REFERENCES customers (id) ON DELETE SET NULL,
    justificativa   TEXT NOT NULL
        CHECK (char_length(btrim(justificativa)) BETWEEN 5 AND 500),
    antes           JSONB NOT NULL DEFAULT '{}',
    depois          JSONB NOT NULL DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS veterinario_disponibilidade_alteracoes_idx
    ON veterinario_disponibilidade_alteracoes
        (veterinario_id, created_at DESC, id DESC);

-- Alertas para a proprietária podem apontar o veterinário da
-- alteração; alertas do próprio veterinário continuam exigindo o
-- vínculo, e alertas da equipe continuam sem vínculo específico.
DO $$
DECLARE
    restricao RECORD;
BEGIN
    FOR restricao IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'alertas_internos'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%destinatario_tipo%'
          AND pg_get_constraintdef(oid) LIKE '%veterinario_id%'
    LOOP
        EXECUTE format(
            'ALTER TABLE alertas_internos DROP CONSTRAINT %I',
            restricao.conname
        );
    END LOOP;
END $$;

ALTER TABLE alertas_internos
    DROP CONSTRAINT IF EXISTS alertas_internos_destinatario_veterinario_check;
ALTER TABLE alertas_internos
    ADD CONSTRAINT alertas_internos_destinatario_veterinario_check
    CHECK (
        (destinatario_tipo = 'veterinario'
            AND veterinario_id IS NOT NULL)
        OR destinatario_tipo = 'dono'
        OR (destinatario_tipo = 'equipe'
            AND veterinario_id IS NULL)
    );
