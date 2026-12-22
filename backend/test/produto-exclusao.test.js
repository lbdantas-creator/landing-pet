// Exclusão lógica de produto: só a proprietária exclui, o produto
// some das listas e o histórico (linha no banco) fica.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { criarApp } = require('../app');
const { PoolFake } = require('./pool-fake');

const ORIGEM = 'https://landing-pet-kappa.vercel.app';
const SENHA = 'senha-segura';

async function iniciarApi(t) {
    const pool = new PoolFake();
    const servidor = criarApp({ pool }).listen(0);
    t.after(() => new Promise(resolve => servidor.close(resolve)));
    return { base: `http://127.0.0.1:${servidor.address().port}`, pool };
}

function requisicao(base, metodo, caminho, { corpo, cookie } = {}) {
    return fetch(`${base}${caminho}`, {
        method: metodo,
        headers: {
            'Content-Type': 'application/json',
            Origin: ORIGEM,
            ...(cookie ? { Cookie: cookie } : {})
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
}

function semearConta(pool, { nome, email, role }) {
    pool.clientes.push({
        id: pool.novoId('clientes'),
        full_name: nome,
        cpf: null,
        email,
        password_hash: bcrypt.hashSync(SENHA, 4),
        whatsapp: '71999999999',
        role,
        ativo: true,
        created_at: new Date()
    });
}

async function login(base, email) {
    const resposta = await requisicao(base, 'POST', '/api/auth/login', {
        corpo: { email, senha: SENHA }
    });
    assert.equal(resposta.status, 200);
    return resposta.headers.get('set-cookie').split(';')[0];
}

test('só a proprietária exclui produto, com exclusão lógica', async (t) => {
    const { base, pool } = await iniciarApi(t);
    semearConta(pool, { nome: 'Dona', email: 'dona@exemplo.com', role: 'dono' });
    semearConta(pool, {
        nome: 'Equipe', email: 'equipe@exemplo.com', role: 'funcionario'
    });
    const cookieDona = await login(base, 'dona@exemplo.com');
    const cookieEquipe = await login(base, 'equipe@exemplo.com');

    const criacao = await requisicao(base, 'POST', '/api/produtos', {
        corpo: {
            nome: 'Ração de teste',
            categoria: 'Alimentação',
            preco_centavos: 5000,
            estoque: 3,
            publicado: true
        },
        cookie: cookieDona
    });
    assert.equal(criacao.status, 201);
    const produto = (await criacao.json()).produto;

    const tentativaEquipe = await requisicao(
        base, 'DELETE', `/api/produtos/${produto.id}`,
        { cookie: cookieEquipe });
    assert.equal(tentativaEquipe.status, 403);

    const exclusao = await requisicao(
        base, 'DELETE', `/api/produtos/${produto.id}`,
        { cookie: cookieDona });
    assert.equal(exclusao.status, 200);

    // Some da vitrine pública e da lista da equipe...
    const vitrine = await (await requisicao(
        base, 'GET', '/api/produtos')).json();
    assert.equal(vitrine.produtos.length, 0);
    const equipe = await (await requisicao(
        base, 'GET', '/api/produtos', { cookie: cookieDona })).json();
    assert.equal(equipe.produtos.length, 0);

    // ...mas a linha continua no banco para o histórico.
    assert.equal(pool.produtos.length, 1);
    assert.ok(pool.produtos[0].excluido_em);
    assert.equal(pool.produtos[0].publicado, false);

    // Excluir de novo ou editar o excluído: não encontrado.
    const deNovo = await requisicao(
        base, 'DELETE', `/api/produtos/${produto.id}`,
        { cookie: cookieDona });
    assert.equal(deNovo.status, 404);
    const edicao = await requisicao(
        base, 'PATCH', `/api/produtos/${produto.id}`,
        { corpo: { estoque: 1 }, cookie: cookieDona });
    assert.equal(edicao.status, 404);
});
