// Disponibilidade alterada pelo próprio veterinário: grade
// semanal, datas específicas e modalidade, com bloqueio quando
// a mudança deixaria consulta futura fora da disponibilidade.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { criarApp } = require('../app');
const { PoolFake } = require('./pool-fake');

const ORIGEM = 'https://landing-pet-kappa.vercel.app';
const SENHA = 'senha-segura';

async function iniciarApi(t, pool) {
    const servidor = criarApp({ pool }).listen(0);
    t.after(() => new Promise(resolve => servidor.close(resolve)));
    return `http://127.0.0.1:${servidor.address().port}`;
}
function requisicao(base, metodo, caminho, { corpo, cookie } = {}) {
    return fetch(base + caminho, {
        method: metodo,
        headers: {
            'Content-Type': 'application/json', Origin: ORIGEM,
            ...(cookie ? { Cookie: cookie } : {})
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
}
const get = (base, caminho, cookie) =>
    requisicao(base, 'GET', caminho, { cookie });
const post = (base, caminho, corpo, cookie) =>
    requisicao(base, 'POST', caminho, { corpo, cookie });
const patch = (base, caminho, corpo, cookie) =>
    requisicao(base, 'PATCH', caminho, { corpo, cookie });

function semearConta(pool, { nome, email, role = 'cliente', vetId = null }) {
    const conta = {
        id: pool.novoId('clientes'), full_name: nome, cpf: null,
        cpf_hash: null, cpf_ultimos_digitos: null, email,
        password_hash: bcrypt.hashSync(SENHA, 4),
        whatsapp: '71999998888', role, veterinarian_id: vetId,
        ativo: true, email_verificado_em: new Date(),
        anonimizado_em: null, created_at: new Date()
    };
    pool.clientes.push(conta);
    return conta;
}
function cookiePara(pool, conta) {
    const token = crypto.randomBytes(32).toString('hex');
    pool.sessoes.push({
        customer_id: conta.id,
        token_hash: crypto.createHash('sha256').update(token).digest('hex'),
        expires_at: new Date(Date.now() + 7 * 86400000)
    });
    return `dengo_session=${token}`;
}
function semearVet(pool, dados = {}) {
    const vet = {
        id: pool.novoId('veterinarios'), nome: 'Dra. Marina Alves',
        especialidade: 'Clínica geral', valor_consulta_centavos: 12000,
        ativo: true, ordem: 0, modalidade: 'ambos', horarios: {},
        disponibilidade_datas: {}, whatsapp: '71988887777',
        crmv: null, link_teleconsulta_padrao: null,
        created_at: new Date(), updated_at: new Date(), ...dados
    };
    pool.veterinarios.push(vet);
    return vet;
}
function proximaData(diaSemanaAlvo, hora = 10) {
    for (let dias = 3; dias < 40; dias++) {
        const candidato = new Date(Date.now() + dias * 86400000);
        const partes = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Bahia', year: 'numeric',
            month: '2-digit', day: '2-digit', weekday: 'short'
        }).formatToParts(candidato);
        const v = Object.fromEntries(partes.map(p => [p.type, p.value]));
        const diasSemana = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        if (diasSemana[v.weekday] === diaSemanaAlvo) {
            const data = `${v.year}-${v.month}-${v.day}`;
            return { data, dataHora: `${data}T${String(hora).padStart(2, '0')}:00:00` };
        }
    }
    throw new Error('data não encontrada');
}
async function montar(t) {
    const pool = new PoolFake();
    const dona = semearConta(pool, { nome: 'Dona', email: 'dona@exemplo.com', role: 'dono' });
    const func = semearConta(pool, { nome: 'Funcionária', email: 'func@exemplo.com', role: 'funcionario' });
    const tutora = semearConta(pool, { nome: 'Ana Tutora', email: 'ana@exemplo.com' });
    const marina = semearVet(pool);
    const contaMarina = semearConta(pool, {
        nome: marina.nome, email: 'marina@exemplo.com',
        role: 'veterinario', vetId: marina.id
    });
    const carlos = semearVet(pool, { nome: 'Dr. Carlos Lima' });
    const contaCarlos = semearConta(pool, {
        nome: carlos.nome, email: 'carlos@exemplo.com',
        role: 'veterinario', vetId: carlos.id
    });
    const pet = {
        id: pool.novoId('pets'), customer_id: tutora.id, nome: 'Thor',
        especie: 'Cachorro', raca: 'Vira-lata', sexo: 'Macho',
        peso_kg: 12, ativo: true, created_at: new Date()
    };
    pool.pets.push(pet);
    const base = await iniciarApi(t, pool);
    return {
        base, pool, marina, carlos, pet,
        cookieDona: cookiePara(pool, dona),
        cookieFunc: cookiePara(pool, func),
        cookieTutora: cookiePara(pool, tutora),
        cookieMarina: cookiePara(pool, contaMarina),
        cookieCarlos: cookiePara(pool, contaCarlos)
    };
}

test('veterinário altera só a própria disponibilidade e modalidade', async (t) => {
    const c = await montar(t);
    const segunda = proximaData(1, 10);
    const resposta = await patch(
        c.base, '/api/veterinario/disponibilidade', {
            modalidade: 'teleconsulta',
            horarios: { 1: [9, 8, 8], 3: [14] },
            disponibilidade_datas: {
                [segunda.data]: { horarios: [10], modalidade: 'ambos' }
            },
            justificativa: 'Curso de atualização nas próximas semanas.'
        }, c.cookieMarina);
    assert.equal(resposta.status, 200);
    const corpo = await resposta.json();
    assert.equal(corpo.disponibilidade.modalidade, 'teleconsulta');
    assert.deepEqual(corpo.disponibilidade.horarios, { 1: [8, 9], 3: [14] });
    assert.deepEqual(
        corpo.disponibilidade.disponibilidade_datas[segunda.data],
        { horarios: [10], modalidade: 'ambos' });
    assert.equal(corpo.notificacao_proprietaria, true);
    assert.equal(c.pool.disponibilidadeAlteracoes.length, 1);
    assert.equal(c.pool.disponibilidadeAlteracoes[0].justificativa,
        'Curso de atualização nas próximas semanas.');
    const alertasDona = await (await get(
        c.base, '/api/admin/alertas', c.cookieDona)).json();
    const notificacao = alertasDona.alertas.find(alerta =>
        alerta.tipo === 'veterinario_disponibilidade_alterada');
    assert.ok(notificacao);
    assert.equal(notificacao.destinatario_tipo, 'dono');
    assert.match(notificacao.mensagem, /Dra\. Marina Alves/);
    assert.match(notificacao.mensagem, /O que mudou:/);
    assert.match(notificacao.mensagem,
        /Justificativa: Curso de atualização/);
    assert.ok(notificacao.created_at);
    const alertasFunc = await (await get(
        c.base, '/api/admin/alertas', c.cookieFunc)).json();
    assert.ok(!alertasFunc.alertas.some(alerta =>
        alerta.tipo === 'veterinario_disponibilidade_alterada'));
    assert.equal(c.carlos.modalidade, 'ambos');
    assert.deepEqual(c.carlos.horarios, {});

    // Outro veterinário, funcionária, cliente e deslogado não alteram.
    for (const [cookie, esperado] of [
        [c.cookieFunc, 403], [c.cookieTutora, 403], [null, 401]
    ]) {
        const tentativa = await patch(
            c.base, '/api/veterinario/disponibilidade',
            { modalidade: 'presencial',
              justificativa: 'Tentativa sem permissão.' }, cookie);
        assert.equal(tentativa.status, esperado);
    }
    // Carlos só altera a si mesmo, mesmo tentando mandar id alheio.
    const idAlheio = await patch(
        c.base, '/api/veterinario/disponibilidade',
        { veterinario_id: c.marina.id, modalidade: 'presencial',
          justificativa: 'Tentativa com id de outra veterinária.' },
        c.cookieCarlos);
    assert.equal(idAlheio.status, 400);
    assert.equal(c.marina.modalidade, 'teleconsulta');

    // Proprietária continua gerenciando pela rota administrativa.
    const daDona = await patch(
        c.base, `/api/admin/veterinarios/${c.marina.id}`,
        { modalidade: 'ambos' }, c.cookieDona);
    assert.equal(daDona.status, 200);
    assert.equal((await daDona.json()).veterinario.modalidade, 'ambos');
});

test('agendamento respeita data específica e modalidade do dia', async (t) => {
    const c = await montar(t);
    const segunda = proximaData(1, 10);
    await patch(c.base, '/api/veterinario/disponibilidade', {
        modalidade: 'presencial',
        horarios: { 1: [8, 9] },
        disponibilidade_datas: {
            [segunda.data]: { horarios: [10], modalidade: 'teleconsulta' }
        },
        justificativa: 'Plantão externo neste dia.'
    }, c.cookieMarina);

    const disp = await (await get(c.base,
        '/api/agendamentos/disponibilidade?servico=' +
        encodeURIComponent('Consulta veterinária') +
        `&data=${segunda.data}&veterinario_id=${c.marina.id}`)).json();
    assert.equal(disp.modalidade, 'teleconsulta');
    assert.deepEqual(disp.horarios.map(h => h.horario), ['10:00']);

    const presencial = await post(c.base, '/api/agendamentos', {
        pet_id: c.pet.id, servico: 'Consulta veterinária',
        data_hora: segunda.dataHora, veterinario_id: c.marina.id,
        modalidade_consulta: 'presencial'
    }, c.cookieTutora);
    assert.equal(presencial.status, 400);

    const tele = await post(c.base, '/api/agendamentos', {
        pet_id: c.pet.id, servico: 'Consulta veterinária',
        data_hora: segunda.dataHora, veterinario_id: c.marina.id,
        modalidade_consulta: 'teleconsulta'
    }, c.cookieTutora);
    assert.equal(tele.status, 201);
});

test('mudança que conflita com consulta futura é bloqueada sem cancelar', async (t) => {
    const c = await montar(t);
    const segunda = proximaData(1, 10);
    const agendamento = await post(c.base, '/api/agendamentos', {
        pet_id: c.pet.id, servico: 'Consulta veterinária',
        data_hora: segunda.dataHora, veterinario_id: c.marina.id,
        modalidade_consulta: 'presencial'
    }, c.cookieTutora);
    assert.equal(agendamento.status, 201);

    const conflito = await patch(
        c.base, '/api/veterinario/disponibilidade',
        { modalidade: 'teleconsulta', horarios: { 1: [8] },
          justificativa: 'Mudança de agenda pessoal.' },
        c.cookieMarina);
    assert.equal(conflito.status, 409);
    const corpo = await conflito.json();
    assert.match(corpo.mensagem, /Nada foi alterado nem cancelado/);
    assert.equal(corpo.conflitos.length, 1);
    assert.equal(c.marina.modalidade, 'ambos');
    assert.equal(c.pool.agendamentos[0].status, 'aguardando_confirmacao');

    // Mantendo dia, horário e modalidade da consulta, salva.
    const ok = await patch(
        c.base, '/api/veterinario/disponibilidade',
        { modalidade: 'presencial', horarios: { 1: [10] },
          justificativa: 'Manter só o horário da consulta marcada.' },
        c.cookieMarina);
    assert.equal(ok.status, 200);
});

test('datas e horários inválidos recebem 400', async (t) => {
    const c = await montar(t);
    const domingo = proximaData(0, 10);
    for (const corpo of [
        { modalidade: 'online' },
        { horarios: { 0: [8] } },
        { horarios: { 1: [18] } },
        { disponibilidade_datas: { '2020-01-06': { horarios: [] } } },
        { disponibilidade_datas: { [domingo.data]: { horarios: [8] } } },
        { disponibilidade_datas: { 'data-ruim': { horarios: [8] } } }
    ]) {
        const resposta = await patch(
            c.base, '/api/veterinario/disponibilidade',
            { justificativa: 'Teste de validação.', ...corpo },
            c.cookieMarina);
        assert.equal(resposta.status, 400, JSON.stringify(corpo));
    }
});

test('justificativa é obrigatória para alterar disponibilidade', async (t) => {
    const c = await montar(t);
    const semJustificativa = await patch(
        c.base, '/api/veterinario/disponibilidade',
        { modalidade: 'presencial' }, c.cookieMarina);
    assert.equal(semJustificativa.status, 400);
    assert.match((await semJustificativa.json()).mensagem, /justificativa/i);
    assert.equal(c.pool.disponibilidadeAlteracoes.length, 0);
    assert.equal(c.pool.alertasInternos.length, 0);
});

test('migração 021 e schema trazem disponibilidade por datas', () => {
    const migracao = fs.readFileSync(path.join(
        __dirname, '..', 'db', 'migrations',
        '021-veterinario-disponibilidade-datas.sql'), 'utf8');
    const schema = fs.readFileSync(path.join(
        __dirname, '..', 'db', 'schema.sql'), 'utf8');
    assert.match(migracao, /ADD COLUMN IF NOT EXISTS disponibilidade_datas JSONB/);
    assert.match(schema, /disponibilidade_datas\s+JSONB NOT NULL DEFAULT '\{\}'/);
    assert.match(migracao, /veterinario_disponibilidade_alteracoes/);
    assert.match(schema, /justificativa\s+TEXT NOT NULL/);
});
