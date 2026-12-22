-- Migração 019: exclusão lógica de produto.
--
-- products ganha excluido_em: produto excluído pela proprietária
-- some da Central, da vitrine/lojinha e de novos pedidos, mas a
-- linha continua no banco para o histórico de pedidos/itens e a
-- auditoria não quebrarem.
--
-- Idempotente: pode rodar mais de uma vez sem erro.
--
-- Ordem segura de publicação: aplicar esta migração ANTES de
-- publicar o código novo (a coluna é usada nas consultas).
-- Não aplicar sem aprovação da dona.

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS excluido_em TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS products_nao_excluidos_idx
    ON products (publicado, nome)
    WHERE excluido_em IS NULL;
