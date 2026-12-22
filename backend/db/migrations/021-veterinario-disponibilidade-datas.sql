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
