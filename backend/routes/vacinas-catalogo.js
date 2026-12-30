// Catálogo de vacinas disponíveis na loja (migração 025).
// Público lê as ativas; só a proprietária cadastra/edita/exclui.
const express = require('express');
const { verificarOrigem } = require('../middleware/origem');
const { exigirPapel, PAPEIS_EQUIPE } = require('../middleware/papel');

const COLUNAS = `id, nome, especie, protege_contra,
    preco_centavos, reforco, ativo, ordem`;

function validar(corpo) {
    const nome = String(corpo.nome || '').trim();
    const especie = corpo.especie;
    const preco = Number(corpo.preco_centavos);
    if (!nome || nome.length > 120) return null;
    if (!['caes', 'gatos', 'caes_e_gatos'].includes(especie)) return null;
    if (!Number.isInteger(preco) || preco < 0) return null;
    return {
        nome, especie, preco,
        protege: String(corpo.protege_contra || '').trim().slice(0, 300) || null,
        reforco: String(corpo.reforco || '').trim().slice(0, 120) || null,
        ativo: corpo.ativo !== false
    };
}

function criarRotasVacinasCatalogo({ pool }) {
    const router = express.Router();
    router.get('/', async (req, res) => {
        try {
            const r = await pool.query(
                `SELECT ${COLUNAS} FROM catalogo_vacinas
                 WHERE ativo = TRUE ORDER BY ordem, id`);
            return res.json({ vacinas: r.rows });
        } catch (erro) {
            return res.status(500).json({ mensagem: 'Não foi possível carregar as vacinas.' });
        }
    });
    return router;
}

function criarRotasAdminVacinasCatalogo({ pool, exigirAutenticacao }) {
    const router = express.Router();
    const equipe = exigirPapel(...PAPEIS_EQUIPE);
    const dono = exigirPapel('dono');

    router.get('/', exigirAutenticacao, equipe, async (req, res) => {
        const r = await pool.query(
            `SELECT ${COLUNAS} FROM catalogo_vacinas ORDER BY ordem, id`);
        return res.json({ vacinas: r.rows });
    });

    router.post('/', verificarOrigem, exigirAutenticacao, dono, async (req, res) => {
        const dados = validar(req.body || {});
        if (!dados) return res.status(400).json({ mensagem: 'Confira nome, tipo de pet e preço.' });
        const r = await pool.query(
            `INSERT INTO catalogo_vacinas
             (nome, especie, protege_contra, preco_centavos, reforco, ativo, ordem)
             VALUES ($1,$2,$3,$4,$5,$6,
               COALESCE((SELECT MAX(ordem) + 1 FROM catalogo_vacinas), 1))
             RETURNING ${COLUNAS}`,
            [dados.nome, dados.especie, dados.protege, dados.preco, dados.reforco, dados.ativo]);
        return res.status(201).json({ vacina: r.rows[0] });
    });

    router.patch('/:id', verificarOrigem, exigirAutenticacao, dono, async (req, res) => {
        const dados = validar(req.body || {});
        if (!dados) return res.status(400).json({ mensagem: 'Confira nome, tipo de pet e preço.' });
        const r = await pool.query(
            `UPDATE catalogo_vacinas SET nome=$1, especie=$2,
             protege_contra=$3, preco_centavos=$4, reforco=$5,
             ativo=$6, updated_at=NOW() WHERE id=$7
             RETURNING ${COLUNAS}`,
            [dados.nome, dados.especie, dados.protege, dados.preco,
             dados.reforco, dados.ativo, req.params.id]);
        if (!r.rows.length) return res.status(404).json({ mensagem: 'Vacina não encontrada.' });
        return res.json({ vacina: r.rows[0] });
    });

    router.delete('/:id', verificarOrigem, exigirAutenticacao, dono, async (req, res) => {
        const r = await pool.query(
            'DELETE FROM catalogo_vacinas WHERE id=$1 RETURNING id', [req.params.id]);
        if (!r.rows.length) return res.status(404).json({ mensagem: 'Vacina não encontrada.' });
        return res.json({ mensagem: 'Vacina excluída.' });
    });

    return router;
}

module.exports = { criarRotasVacinasCatalogo, criarRotasAdminVacinasCatalogo };
