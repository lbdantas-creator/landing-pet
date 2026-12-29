-- Foto do produto hospedada no próprio banco (data URL), sem depender
-- de loja externa que bloqueia a exibição.
ALTER TABLE products ALTER COLUMN imagem_url TYPE TEXT;
