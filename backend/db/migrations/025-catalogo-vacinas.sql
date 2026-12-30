-- Catálogo de vacinas disponíveis na loja, com preço de mercado
-- de referência (a proprietária edita na Central).
CREATE TABLE IF NOT EXISTS catalogo_vacinas (
    id BIGSERIAL PRIMARY KEY,
    nome TEXT NOT NULL,
    especie TEXT NOT NULL CHECK (especie IN ('caes','gatos','caes_e_gatos')),
    protege_contra TEXT,
    preco_centavos INTEGER NOT NULL DEFAULT 0,
    reforco TEXT,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    ordem INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
