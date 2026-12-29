-- Painel do veterinário: vacinas com vencimento e confirmação de retornos.
CREATE TABLE IF NOT EXISTS vacinas (
    id              BIGSERIAL PRIMARY KEY,
    pet_id          BIGINT NOT NULL REFERENCES pets (id) ON DELETE CASCADE,
    veterinario_id  BIGINT REFERENCES veterinarians (id) ON DELETE SET NULL,
    nome            VARCHAR(120) NOT NULL,
    aplicada_em     DATE,
    vence_em        DATE NOT NULL,
    lembrete_enviado_em TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS vacinas_vence_idx ON vacinas (vence_em);
CREATE INDEX IF NOT EXISTS vacinas_pet_idx ON vacinas (pet_id, vence_em);

ALTER TABLE prontuarios
    ADD COLUMN IF NOT EXISTS retorno_confirmado_em TIMESTAMPTZ;
