// Testes do CRM da dona + medição de acessos (migração 020):
// - analytics público: grava visita anônima, reduz referrer ao
//   domínio, recusa campo pessoal/desconhecido, página com query
//   e sessão inválida; origem não autorizada recebe 403;
// - CRM só da dona: funcionario/veterinario/cliente 403,
//   deslogado 401, em leitura e em escrita;
// - resumo/funil/acessos/clientes (busca, segmento, etiqueta,
//   etapa), detalhe com histórico, relatórios;
// - etiquetas, notas, tarefas e etapa: CRUD + auditoria sem
//   texto de nota;
// - campanha preparada só com opt-in do canal, contando quem
//   ficou de fora, sem nenhum envio (enviada: false).
//
// Banco falso próprio e pequeno: imita as consultas das rotas do
// CRM sobre dados semeados, no mesmo espírito do pool-fake.js
// (que continua cobrindo o resto da API). A autenticação é um
// dublê que lê o papel do cabeçalho x-papel-teste — quem decide
// 403 é o exigirPapel de verdade, dentro das rotas.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {
    criarRotasAnalytics,
    criarRotasCrm,
    validarEventoAnalytics
} = require('../routes/crm');

const ORIGEM = 'https://landing-pet-kappa.vercel.app';
const SESSAO = 'sessao-anonima-1234567890';

function clienteBase(extra) {
    return {
        id: '1', full_name: 'Ana Cliente',
        email: 'ana@exemplo.com', whatsapp: '71999990001',
        ativo: true, ofertas_email: true,
        ofertas_whatsapp: false,
        preferencias_comunicacao_atualizadas_em:
            new Date('2026-12-01T12:00:00Z'),
        analytics_origem: 'www.google.com',
        created_at: new Date(),
        etapa_funil: 'cliente', total_pets: 1,
        pedidos_concluidos: 2, valor_pedidos_centavos: 30000,
        ultima_compra_em: new Date(),
        agendamentos_concluidos: 1,
        valor_servicos_centavos: 8500,
        ultimo_agendamento_em: new Date(),
        tarefas_abertas: 0, etiquetas: [],
        valor_total_centavos: 38500, conclusoes: 3,
        ...extra
    };
}

class PoolCrmFake {
    constructor() {
        this.eventos = [];
        this.clientes = [
            clienteBase({}),
            clienteBase({
                id: '2', full_name: 'Bruno Sem Optin',
                email: 'bruno@exemplo.com',
                ofertas_email: false, ofertas_whatsapp: true,
                analytics_origem: null, etapa_funil: 'novo',
                pedidos_concluidos: 0, valor_pedidos_centavos: 0,
                ultima_compra_em: null,
                agendamentos_concluidos: 0,
                valor_servicos_centavos: 0,
                ultimo_agendamento_em: null,
                valor_total_centavos: 0, conclusoes: 0
            })
        ];
        this.etiquetas = [];
        this.clienteEtiquetas = [];
        this.notas = [];
        this.tarefas = [];
        this.campanhas = [];
        this.destinatarios = [];
        this.auditoria = [];
        this.proximoId = 100;
    }

    async connect() {
        return {
            query: (sql, params) => this.query(sql, params),
            release: () => {}
        };
    }

    async query(sql, params = []) {
        const q = sql.replace(/\s+/g, ' ').trim();
        const rows = r => ({ rows: r });

        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(q) ||
            q.startsWith('SAVEPOINT ') ||
            q.startsWith('RELEASE SAVEPOINT ') ||
            q.startsWith('ROLLBACK TO SAVEPOINT ')) {
            return rows([]);
        }
        if (q.startsWith('INSERT INTO audit_log')) {
            this.auditoria.push({
                actor_customer_id: params[0],
                actor_role: params[1], acao: params[2],
                entidade: params[3], entidade_id: params[4],
                detalhes: JSON.parse(params[5])
            });
            return rows([]);
        }
        if (q.startsWith('INSERT INTO analytics_events')) {
            const evento = {
                id: String(this.proximoId++),
                sessao_id: params[0], evento: params[1],
                pagina: params[2], origem: params[3],
                dispositivo: params[4], customer_id: null,
                created_at: new Date()
            };
            this.eventos.push(evento);
            return rows([]);
        }
        // ---- funil/resumo ----
        if (q.startsWith('SELECT COUNT(*)::int AS visitas') &&
            q.includes('FROM analytics_events')) {
            return rows([{
                visitas: this.eventos.length,
                sessoes: new Set(
                    this.eventos.map(e => e.sessao_id)).size
            }]);
        }
        if (q.startsWith(
            'SELECT COUNT(*)::int AS total FROM customers')) {
            return rows([{ total: 2 }]);
        }
        if (q.startsWith('SELECT COUNT(*)::int AS total,') &&
            q.includes('FROM appointments')) {
            return rows([{
                total: 3, clientes: 1, concluidos: 1,
                valor_concluidos_centavos: 8500
            }]);
        }
        if (q.startsWith('SELECT COUNT(*)::int AS concluidos,') &&
            q.includes('FROM orders')) {
            return rows([{
                concluidos: 2, clientes: 1, valor_centavos: 30000
            }]);
        }
        if (q.includes('novos_no_periodo')) {
            return rows([{
                total: this.clientes.length,
                novos_no_periodo: 2,
                recorrentes: 1,
                optin_email: 1,
                optin_whatsapp: 1
            }]);
        }
        if (q.includes('FROM crm_tarefas') &&
            q.includes('AS vencidas')) {
            const abertas = this.tarefas
                .filter(t => t.status === 'aberta');
            return rows([{
                abertas: abertas.length,
                vencidas: abertas.filter(t => t.vence_em &&
                    new Date(t.vence_em) < new Date()).length
            }]);
        }
        if (q.includes('FROM crm_campanhas') &&
            q.includes('AS preparadas')) {
            return rows([{
                preparadas: this.campanhas
                    .filter(c => c.status === 'preparada').length
            }]);
        }
        if (q.includes('GROUP BY dia')) {
            return rows([]);
        }
        // ---- acessos ----
        if (q.includes('FROM analytics_events') &&
            q.includes('GROUP BY pagina')) {
            return rows(this.agruparEventos('pagina'));
        }
        if (q.includes('FROM analytics_events') &&
            q.includes('GROUP BY origem') &&
            q.includes('cadastros_vinculados')) {
            return rows(this.agruparEventos('origem').map(l => ({
                origem: l.chave, sessoes: l.sessoes,
                cadastros_vinculados: 0
            })));
        }
        if (q.includes('FROM analytics_events') &&
            q.includes('GROUP BY origem')) {
            return rows(this.agruparEventos('origem'));
        }
        if (q.includes('FROM analytics_events') &&
            q.includes('GROUP BY dispositivo')) {
            return rows(this.agruparEventos('dispositivo'));
        }
        if (q.includes('FROM analytics_events') &&
            q.includes('ORDER BY created_at DESC')) {
            const [, , limite, deslocamento] = params;
            return rows([...this.eventos].reverse()
                .slice(deslocamento, deslocamento + limite));
        }
        // ---- clientes ----
        if (q.includes('total_filtrado')) {
            const [busca, segmento, etiquetaId, etapa, ordenar,
                limite, deslocamento] = params;
            let lista = this.clientes.filter(c => {
                if (busca && !(
                    c.full_name.toLowerCase()
                        .includes(busca.toLowerCase()) ||
                    c.email.includes(busca))) return false;
                if (segmento === 'optin_email' &&
                    !c.ofertas_email) return false;
                if (segmento === 'optin_whatsapp' &&
                    !c.ofertas_whatsapp) return false;
                if (segmento === 'recorrentes' &&
                    c.conclusoes < 2) return false;
                if (segmento === 'sem_compra' &&
                    c.conclusoes !== 0) return false;
                if (segmento === 'alto_valor' &&
                    c.valor_total_centavos < 50000) return false;
                if (etiquetaId && !this.clienteEtiquetas.some(
                    ce => ce.customer_id === c.id &&
                        String(ce.etiqueta_id) ===
                            String(etiquetaId))) return false;
                if (etapa && c.etapa_funil !== etapa) return false;
                return true;
            });
            if (ordenar === 'valor') {
                lista = lista.sort((a, b) =>
                    b.valor_total_centavos -
                    a.valor_total_centavos);
            }
            const total = lista.length;
            return rows(lista
                .slice(deslocamento, deslocamento + limite)
                .map(c => ({ ...c, total_filtrado: total })));
        }
        if (q.includes('FROM clientes_crm WHERE id = $1')) {
            const c = this.clientes.find(
                item => String(item.id) === String(params[0]));
            return rows(c ? [{ ...c }] : []);
        }
        if (q.startsWith('SELECT id FROM customers')) {
            const c = this.clientes.find(
                item => String(item.id) === String(params[0]));
            return rows(c ? [{ id: c.id }] : []);
        }
        if (q.startsWith('SELECT id, nome, especie')) {
            return rows([{
                id: '10', nome: 'Rex', especie: 'Cachorro',
                raca: null, ativo: true, created_at: new Date()
            }]);
        }
        if (q.startsWith('SELECT id, status, total_centavos')) {
            return rows([{
                id: '20', status: 'concluido',
                total_centavos: 15000, recebimento: 'retirada',
                created_at: new Date()
            }]);
        }
        if (q.startsWith('SELECT a.id, a.servico')) {
            return rows([{
                id: '30', servico: 'Banho', status: 'concluido',
                data_hora: new Date(),
                valor_servico_centavos: 8500,
                valor_consulta_centavos: null, pet_nome: 'Rex'
            }]);
        }
        if (q.startsWith('SELECT COALESCE(SUM(pontos)')) {
            return rows([{ saldo: 385, emitidos: 385 }]);
        }
        if (q.startsWith('SELECT etapa FROM crm_clientes')) {
            const c = this.clientes.find(
                item => String(item.id) === String(params[0]));
            return rows(c ? [{ etapa: c.etapa_funil }] : []);
        }
        if (q.startsWith('INSERT INTO crm_clientes')) {
            const c = this.clientes.find(
                item => String(item.id) === String(params[0]));
            if (c) c.etapa_funil = params[1];
            return rows([]);
        }
        // ---- relatórios ----
        if (q.includes('conclusoes > 0')) {
            return rows(this.clientes
                .filter(c => c.conclusoes > 0)
                .map(c => ({
                    id: c.id, full_name: c.full_name,
                    valor_total_centavos: c.valor_total_centavos,
                    conclusoes: c.conclusoes
                })));
        }
        if (q.includes('sem_conclusao')) {
            return rows([{
                sem_conclusao: 1, uma: 0,
                duas_tres: 1, quatro_mais: 0
            }]);
        }
        if (q.includes('GROUP BY servico')) {
            return rows([{
                servico: 'Banho', concluidos: 1,
                valor_centavos: 8500
            }]);
        }
        if (q.includes('FROM order_items')) {
            return rows([{
                produto: 'Ração', quantidade: 2,
                valor_centavos: 20000
            }]);
        }
        // ---- etiquetas ----
        if (q.includes('FROM crm_etiquetas e') &&
            q.includes('GROUP BY e.id')) {
            return rows(this.etiquetas.map(e => ({
                ...e,
                total_clientes: this.clienteEtiquetas.filter(
                    ce => String(ce.etiqueta_id) ===
                        String(e.id)).length
            })));
        }
        if (q.startsWith('INSERT INTO crm_etiquetas')) {
            if (this.etiquetas.some(e =>
                e.nome.toLowerCase() === params[0].toLowerCase())) {
                const erro = new Error('duplicate');
                erro.code = '23505';
                throw erro;
            }
            const etiqueta = {
                id: String(this.proximoId++), nome: params[0],
                cor: params[1] || '#3f7d4e',
                created_at: new Date(), updated_at: new Date(),
                total_clientes: 0
            };
            this.etiquetas.push(etiqueta);
            return rows([etiqueta]);
        }
        if (q.startsWith('SELECT id, nome, cor FROM crm_etiquetas')) {
            const e = this.etiquetas.find(
                item => String(item.id) === String(params[0]));
            return rows(e ? [e] : []);
        }
        if (q.startsWith('UPDATE crm_etiquetas')) {
            const e = this.etiquetas.find(
                item => String(item.id) === String(params[0]));
            if (!e) return rows([]);
            if (this.etiquetas.some(outra =>
                outra.id !== e.id &&
                outra.nome.toLowerCase() ===
                    params[1].toLowerCase())) {
                const erro = new Error('duplicate');
                erro.code = '23505';
                throw erro;
            }
            e.nome = params[1]; e.cor = params[2];
            e.updated_at = new Date();
            return rows([e]);
        }
        if (q.startsWith('DELETE FROM crm_etiquetas')) {
            const indice = this.etiquetas.findIndex(
                item => String(item.id) === String(params[0]));
            if (indice < 0) return rows([]);
            const [removida] = this.etiquetas.splice(indice, 1);
            this.clienteEtiquetas = this.clienteEtiquetas.filter(
                ce => String(ce.etiqueta_id) !== String(removida.id));
            return rows([{ id: removida.id }]);
        }
        if (q.startsWith('SELECT id FROM crm_etiquetas')) {
            const e = this.etiquetas.find(
                item => String(item.id) === String(params[0]));
            return rows(e ? [{ id: e.id }] : []);
        }
        if (q.startsWith('INSERT INTO crm_cliente_etiquetas')) {
            if (!this.clienteEtiquetas.some(ce =>
                String(ce.customer_id) === String(params[0]) &&
                String(ce.etiqueta_id) === String(params[1]))) {
                this.clienteEtiquetas.push({
                    customer_id: String(params[0]),
                    etiqueta_id: String(params[1])
                });
            }
            return rows([]);
        }
        if (q.startsWith('DELETE FROM crm_cliente_etiquetas')) {
            const antes = this.clienteEtiquetas.length;
            this.clienteEtiquetas = this.clienteEtiquetas.filter(
                ce => !(String(ce.customer_id) ===
                        String(params[0]) &&
                    String(ce.etiqueta_id) === String(params[1])));
            return rows(this.clienteEtiquetas.length < antes
                ? [{ customer_id: params[0] }] : []);
        }
        // ---- notas ----
        if (q.startsWith('SELECT id, customer_id, texto') &&
            q.includes('FROM crm_notas')) {
            return rows(this.notas.filter(
                n => String(n.customer_id) === String(params[0])));
        }
        if (q.startsWith('INSERT INTO crm_notas')) {
            const nota = {
                id: String(this.proximoId++),
                customer_id: String(params[0]), texto: params[1],
                created_at: new Date(), updated_at: new Date()
            };
            this.notas.push(nota);
            return rows([nota]);
        }
        if (q.startsWith('UPDATE crm_notas')) {
            const n = this.notas.find(
                item => String(item.id) === String(params[0]));
            if (!n) return rows([]);
            n.texto = params[1]; n.updated_at = new Date();
            return rows([n]);
        }
        if (q.startsWith('DELETE FROM crm_notas')) {
            const indice = this.notas.findIndex(
                item => String(item.id) === String(params[0]));
            if (indice < 0) return rows([]);
            const [removida] = this.notas.splice(indice, 1);
            return rows([{
                id: removida.id, customer_id: removida.customer_id
            }]);
        }
        // ---- tarefas ----
        if (q.includes('FROM crm_tarefas t') &&
            q.includes('cliente_nome') &&
            q.includes('t.customer_id = $1')) {
            return rows(this.tarefas
                .filter(t => String(t.customer_id) ===
                    String(params[0]))
                .map(t => this.comNomeCliente(t)));
        }
        if (q.includes('FROM crm_tarefas t') &&
            q.includes('cliente_nome')) {
            const [status, clienteId, limite, deslocamento] =
                params;
            const lista = this.tarefas.filter(t =>
                (status === 'todas' || t.status === status) &&
                (!clienteId ||
                    String(t.customer_id) === String(clienteId)));
            return rows(lista
                .slice(deslocamento, deslocamento + limite)
                .map(t => this.comNomeCliente(t)));
        }
        if (q.includes('COUNT(*)::int AS total FROM crm_tarefas')) {
            const [status, clienteId] = params;
            return rows([{ total: this.tarefas.filter(t =>
                (status === 'todas' || t.status === status) &&
                (!clienteId ||
                    String(t.customer_id) ===
                        String(clienteId))).length }]);
        }
        if (q.startsWith('INSERT INTO crm_tarefas')) {
            const tarefa = {
                id: String(this.proximoId++),
                customer_id: params[0] ? String(params[0]) : null,
                titulo: params[1], descricao: params[2],
                prioridade: params[3], status: params[4],
                vence_em: params[5],
                concluida_em: params[4] === 'concluida'
                    ? new Date() : null,
                created_at: new Date(), updated_at: new Date()
            };
            this.tarefas.push(tarefa);
            return rows([tarefa]);
        }
        if (q.startsWith('SELECT * FROM crm_tarefas')) {
            const t = this.tarefas.find(
                item => String(item.id) === String(params[0]));
            return rows(t ? [{ ...t }] : []);
        }
        if (q.startsWith('UPDATE crm_tarefas')) {
            const t = this.tarefas.find(
                item => String(item.id) === String(params[0]));
            if (!t) return rows([]);
            const statusAnterior = t.status;
            t.customer_id = params[1] ? String(params[1]) : null;
            t.titulo = params[2]; t.descricao = params[3];
            t.prioridade = params[4]; t.status = params[5];
            t.vence_em = params[6];
            if (t.status === 'concluida' &&
                statusAnterior !== 'concluida') {
                t.concluida_em = new Date();
            }
            if (t.status === 'aberta') t.concluida_em = null;
            t.updated_at = new Date();
            return rows([t]);
        }
        if (q.startsWith('DELETE FROM crm_tarefas')) {
            const indice = this.tarefas.findIndex(
                item => String(item.id) === String(params[0]));
            if (indice < 0) return rows([]);
            const [removida] = this.tarefas.splice(indice, 1);
            return rows([{ id: removida.id }]);
        }
        // ---- campanhas ----
        if (q.includes('AS optin') &&
            q.includes('FROM clientes_crm')) {
            const [segmento, etiquetaId, clienteIds] = params;
            const canalWhatsapp = q.includes(
                'ofertas_whatsapp AS optin');
            return rows(this.clientes.filter(c => {
                if (!c.ativo) return false;
                if (segmento === 'optin_email' &&
                    !c.ofertas_email) return false;
                if (segmento === 'recorrentes' &&
                    c.conclusoes < 2) return false;
                if (etiquetaId && !this.clienteEtiquetas.some(
                    ce => ce.customer_id === c.id &&
                        String(ce.etiqueta_id) ===
                            String(etiquetaId))) return false;
                if (clienteIds && !clienteIds.some(
                    id => String(id) === String(c.id))) return false;
                return true;
            }).map(c => ({
                id: c.id,
                optin: canalWhatsapp
                    ? c.ofertas_whatsapp : c.ofertas_email,
                optin_em:
                    c.preferencias_comunicacao_atualizadas_em
            })));
        }
        if (q.startsWith('INSERT INTO crm_campanhas')) {
            const campanha = {
                id: String(this.proximoId++), nome: params[0],
                canal: params[1], segmento: params[2],
                etiqueta_id: params[3], titulo: params[4],
                mensagem: params[5], status: 'preparada',
                total_destinatarios: params[6],
                created_at: new Date()
            };
            this.campanhas.push(campanha);
            return rows([campanha]);
        }
        if (q.startsWith(
            'INSERT INTO crm_campanha_destinatarios')) {
            this.destinatarios.push({
                campanha_id: String(params[0]),
                customer_id: String(params[1]),
                canal: params[2], optin_em: params[3]
            });
            return rows([]);
        }
        if (q.startsWith('SELECT * FROM crm_campanhas') &&
            q.includes('ORDER BY')) {
            return rows([...this.campanhas].reverse());
        }
        if (q.startsWith('SELECT * FROM crm_campanhas')) {
            const c = this.campanhas.find(
                item => String(item.id) === String(params[0]));
            return rows(c ? [c] : []);
        }
        if (q.includes('FROM crm_campanha_destinatarios')) {
            return rows(this.destinatarios
                .filter(d => String(d.campanha_id) ===
                    String(params[0]))
                .map(d => {
                    const c = this.clientes.find(
                        item => String(item.id) ===
                            String(d.customer_id));
                    return {
                        ...d, full_name: c.full_name,
                        email: c.email, whatsapp: c.whatsapp,
                        ofertas_email: c.ofertas_email,
                        ofertas_whatsapp: c.ofertas_whatsapp
                    };
                }));
        }
        if (q.startsWith('DELETE FROM crm_campanhas')) {
            const indice = this.campanhas.findIndex(
                item => String(item.id) === String(params[0]) &&
                    item.status === 'preparada');
            if (indice < 0) return rows([]);
            const [removida] = this.campanhas.splice(indice, 1);
            return rows([{ id: removida.id }]);
        }
        throw new Error(`Consulta não prevista no fake do CRM: ${q}`);
    }

    comNomeCliente(tarefa) {
        const c = this.clientes.find(
            item => String(item.id) === String(tarefa.customer_id));
        return { ...tarefa, cliente_nome: c ? c.full_name : null };
    }

    agruparEventos(campo) {
        const mapa = new Map();
        for (const e of this.eventos) {
            const atual = mapa.get(e[campo]) ||
                { chave: e[campo], visitas: 0, sessoesSet: new Set() };
            atual.visitas += 1;
            atual.sessoesSet.add(e.sessao_id);
            mapa.set(e[campo], atual);
        }
        return [...mapa.values()].map(l => ({
            chave: l.chave, visitas: l.visitas,
            sessoes: l.sessoesSet.size
        }));
    }
}

async function montar(t) {
    const pool = new PoolCrmFake();
    const app = express();
    app.use(express.json({ limit: '10kb' }));
    app.use('/api/analytics', criarRotasAnalytics({ pool }));
    const exigirAutenticacao = (req, res, next) => {
        const papel = req.get('x-papel-teste');
        if (!papel) {
            return res.status(401).json({
                mensagem: 'Faça login para continuar.'
            });
        }
        req.cliente = { id: '99', role: papel };
        return next();
    };
    app.use('/api/admin/crm',
        criarRotasCrm({ pool, exigirAutenticacao }));
    const servidor = app.listen(0);
    t.after(() => new Promise(resolve => servidor.close(resolve)));
    return { pool, base: `http://127.0.0.1:${servidor.address().port}` };
}

function requisicao(base, metodo, caminho, { corpo, papel, origem } = {}) {
    return fetch(`${base}${caminho}`, {
        method: metodo,
        headers: {
            'Content-Type': 'application/json',
            Origin: origem || ORIGEM,
            ...(papel ? { 'x-papel-teste': papel } : {})
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo)
    });
}
const get = (base, caminho, papel = 'dono') =>
    requisicao(base, 'GET', caminho, { papel });
const post = (base, caminho, corpo, papel = 'dono') =>
    requisicao(base, 'POST', caminho, { corpo, papel });
const patch = (base, caminho, corpo, papel = 'dono') =>
    requisicao(base, 'PATCH', caminho, { corpo, papel });
const del = (base, caminho, papel = 'dono') =>
    requisicao(base, 'DELETE', caminho, { papel });

test('analytics grava visita anônima e reduz referrer ao domínio',
    async (t) => {
        const { pool, base } = await montar(t);
        const resposta = await requisicao(
            base, 'POST', '/api/analytics/evento', {
                corpo: {
                    sessao_id: SESSAO, evento: 'visita',
                    pagina: '/loja',
                    referrer: 'https://www.google.com/search?q=pet',
                    dispositivo: 'celular'
                }
            });
        assert.equal(resposta.status, 201);
        assert.equal(pool.eventos.length, 1);
        assert.equal(pool.eventos[0].origem, 'www.google.com');
        assert.equal(pool.eventos[0].customer_id, null);
        // Nada de IP/user-agent/dado pessoal gravado.
        assert.deepEqual(Object.keys(pool.eventos[0]).sort(), [
            'created_at', 'customer_id', 'dispositivo', 'evento',
            'id', 'origem', 'pagina', 'sessao_id'
        ]);
    });

test('analytics recusa dado pessoal, query na página e origem ruim',
    async (t) => {
        const { pool, base } = await montar(t);
        for (const corpo of [
            { sessao_id: SESSAO, pagina: '/', cpf: '123' },
            { sessao_id: SESSAO, pagina: '/', senha: 'x' },
            { sessao_id: SESSAO, pagina: '/loja?token=abc' },
            { sessao_id: 'curta', pagina: '/' },
            { sessao_id: SESSAO, pagina: '/', evento: 'clique' },
            { sessao_id: SESSAO, pagina: '/', dispositivo: 'tv' }
        ]) {
            const r = await requisicao(
                base, 'POST', '/api/analytics/evento', { corpo });
            assert.equal(r.status, 400, JSON.stringify(corpo));
        }
        const origemRuim = await requisicao(
            base, 'POST', '/api/analytics/evento', {
                corpo: { sessao_id: SESSAO, pagina: '/' },
                origem: 'https://site-malicioso.example'
            });
        assert.equal(origemRuim.status, 403);
        assert.equal(pool.eventos.length, 0);
        // Validação pura: referrer vazio vira direto.
        const direto = validarEventoAnalytics(
            { sessao_id: SESSAO, pagina: '/' }, '');
        assert.equal(direto.valor.origem, 'direto');
        assert.equal(direto.valor.dispositivo, 'desconhecido');
    });

test('CRM é só da dona: outros papéis 403, deslogado 401',
    async (t) => {
        const { base } = await montar(t);
        for (const papel of ['funcionario', 'veterinario', 'cliente']) {
            for (const caminho of [
                '/api/admin/crm/resumo', '/api/admin/crm/funil',
                '/api/admin/crm/acessos', '/api/admin/crm/clientes',
                '/api/admin/crm/clientes/1',
                '/api/admin/crm/relatorios',
                '/api/admin/crm/etiquetas',
                '/api/admin/crm/tarefas',
                '/api/admin/crm/campanhas'
            ]) {
                const r = await get(base, caminho, papel);
                assert.equal(r.status, 403, `${papel} ${caminho}`);
            }
            const escrita = await post(base,
                '/api/admin/crm/etiquetas', { nome: 'Vip' }, papel);
            assert.equal(escrita.status, 403, `${papel} escrita`);
            const campanha = await post(base,
                '/api/admin/crm/campanhas/preparar',
                { nome: 'X', canal: 'email' }, papel);
            assert.equal(campanha.status, 403, `${papel} campanha`);
        }
        const deslogado = await requisicao(
            base, 'GET', '/api/admin/crm/resumo', {});
        assert.equal(deslogado.status, 401);
    });

test('resumo, funil, acessos e relatórios com taxas e estado vazio',
    async (t) => {
        const { base } = await montar(t);
        await requisicao(base, 'POST', '/api/analytics/evento', {
            corpo: {
                sessao_id: SESSAO, pagina: '/',
                referrer: 'https://www.instagram.com/dengo',
                dispositivo: 'celular'
            }
        });
        await requisicao(base, 'POST', '/api/analytics/evento', {
            corpo: { sessao_id: SESSAO, pagina: '/loja' }
        });

        const resumo = await (await get(
            base, '/api/admin/crm/resumo?dias=30')).json();
        assert.equal(resumo.funil.acessos_sessoes, 1);
        assert.equal(resumo.funil.visitas, 2);
        assert.equal(resumo.funil.cadastros, 2);
        assert.equal(resumo.funil.pedidos_concluidos, 2);
        assert.equal(
            resumo.funil.receita.total_centavos, 38500);
        assert.equal(
            resumo.funil.receita.ticket_medio_pedido_centavos,
            15000);
        assert.equal(resumo.funil.contando_desde,
            '2026-12-22T03:00:00.000Z');
        assert.ok(resumo.funil.periodo.de >=
            '2026-12-22T03:00:00.000Z');
        assert.equal(resumo.clientes.optin_email, 1);
        assert.equal(resumo.sem_dados, false);

        const funil = await (await get(
            base, '/api/admin/crm/funil?dias=7')).json();
        assert.ok(Array.isArray(funil.por_dia));
        assert.equal(funil.contando_desde,
            '2026-12-22T03:00:00.000Z');
        assert.ok(funil.periodo.de >=
            '2026-12-22T03:00:00.000Z');
        assert.ok(funil.por_dia.every(d => d.dia >= '2026-12-22'));
        assert.equal(
            funil.funil.taxas_percentual.acesso_para_cadastro, 200);

        const acessos = await (await get(
            base, '/api/admin/crm/acessos?dias=30')).json();
        assert.equal(acessos.resumo.sessoes, 1);
        assert.equal(acessos.resumo.visitas, 2);
        assert.equal(acessos.recentes.length, 2);
        assert.equal(acessos.recentes[0].sessao_ref,
            SESSAO.slice(0, 8));
        assert.ok(acessos.resumo.por_origem
            .some(o => o.origem === 'www.instagram.com'));

        const relatorios = await (await get(
            base, '/api/admin/crm/relatorios?dias=30')).json();
        assert.equal(relatorios.valor.top_clientes[0].nome,
            'Ana Cliente');
        assert.equal(relatorios.frequencia.sem_conclusao, 1);
        assert.equal(relatorios.servicos_top[0].nome, 'Banho');
        assert.equal(relatorios.servicos_top[0].quantidade, 1);
        assert.equal(relatorios.produtos_top[0].nome, 'Ração');
        assert.equal(relatorios.produtos_top[0].produto, 'Ração');
        assert.equal(relatorios.produtos_top[0].quantidade, 2);
        assert.equal(relatorios.produtos_top[0].receita_centavos, 20000);
        assert.equal(relatorios.pontos_emitidos, 385);
        assert.equal(relatorios.clientes_recorrentes, 1);
        assert.equal(relatorios.sem_dados, false);

        const diasRuim = await get(
            base, '/api/admin/crm/resumo?dias=9999');
        assert.equal(diasRuim.status, 400);
    });

test('clientes: busca, segmento, detalhe e etapa do funil',
    async (t) => {
        const { pool, base } = await montar(t);
        const todos = await (await get(
            base, '/api/admin/crm/clientes')).json();
        assert.equal(todos.clientes.length, 2);
        assert.equal(todos.clientes[0].nome, 'Ana Cliente');
        assert.equal(todos.clientes[0].origem, 'www.google.com');
        assert.equal(todos.clientes[1].origem, 'desconhecida');

        const busca = await (await get(
            base, '/api/admin/crm/clientes?busca=bruno')).json();
        assert.equal(busca.clientes.length, 1);

        const optin = await (await get(base,
            '/api/admin/crm/clientes?segmento=optin_email')).json();
        assert.deepEqual(
            optin.clientes.map(c => c.nome), ['Ana Cliente']);

        const semCompra = await (await get(base,
            '/api/admin/crm/clientes?segmento=sem_compra')).json();
        assert.deepEqual(
            semCompra.clientes.map(c => c.nome),
            ['Bruno Sem Optin']);

        const segmentoRuim = await get(base,
            '/api/admin/crm/clientes?segmento=inventado');
        assert.equal(segmentoRuim.status, 400);

        const detalhe = await (await get(
            base, '/api/admin/crm/clientes/1')).json();
        assert.equal(detalhe.cliente.nome, 'Ana Cliente');
        assert.equal(detalhe.resumo.valor_total_centavos, 38500);
        assert.equal(detalhe.resumo.pontos_creditados, 385);
        assert.equal(detalhe.pets[0].nome, 'Rex');
        assert.equal(detalhe.historico.pedidos.length, 1);
        assert.equal(detalhe.historico.agendamentos[0].pet_nome,
            'Rex');

        const inexistente = await get(
            base, '/api/admin/crm/clientes/999');
        assert.equal(inexistente.status, 404);

        const etapa = await patch(base,
            '/api/admin/crm/clientes/2/etapa',
            { etapa: 'em_contato' });
        assert.equal(etapa.status, 200);
        assert.equal(pool.clientes[1].etapa_funil, 'em_contato');
        assert.ok(pool.auditoria.some(
            a => a.acao === 'crm_etapa_alterada' &&
                a.detalhes.para === 'em_contato'));

        const etapaRuim = await patch(base,
            '/api/admin/crm/clientes/2/etapa', { etapa: 'vip' });
        assert.equal(etapaRuim.status, 400);
    });

test('etiquetas e notas: CRUD, duplicidade e auditoria sem texto',
    async (t) => {
        const { pool, base } = await montar(t);
        const criada = await post(base, '/api/admin/crm/etiquetas',
            { nome: 'Vip', cor: '#AA5500' });
        assert.equal(criada.status, 201);
        const etiqueta = (await criada.json()).etiqueta;
        assert.equal(etiqueta.cor, '#aa5500');

        const duplicada = await post(base,
            '/api/admin/crm/etiquetas', { nome: 'vip' });
        assert.equal(duplicada.status, 409);

        const aplicar = await post(base,
            '/api/admin/crm/clientes/1/etiquetas',
            { etiqueta_id: etiqueta.id });
        assert.equal(aplicar.status, 200);
        const filtrados = await (await get(base,
            `/api/admin/crm/clientes?etiqueta_id=${etiqueta.id}`))
            .json();
        assert.deepEqual(
            filtrados.clientes.map(c => c.nome), ['Ana Cliente']);

        const remover = await del(base,
            `/api/admin/crm/clientes/1/etiquetas/${etiqueta.id}`);
        assert.equal(remover.status, 200);
        const removerDeNovo = await del(base,
            `/api/admin/crm/clientes/1/etiquetas/${etiqueta.id}`);
        assert.equal(removerDeNovo.status, 404);

        const nota = await post(base,
            '/api/admin/crm/clientes/1/notas',
            { texto: 'Prefere banho no sábado.' });
        assert.equal(nota.status, 201);
        const notaId = (await nota.json()).nota.id;
        const auditoriaNota = pool.auditoria.find(
            a => a.acao === 'crm_nota_criada');
        assert.ok(auditoriaNota);
        assert.equal(
            JSON.stringify(auditoriaNota).includes('sábado'),
            false);

        const editada = await patch(base,
            `/api/admin/crm/notas/${notaId}`,
            { texto: 'Prefere banho no domingo.' });
        assert.equal(editada.status, 200);
        const lista = await (await get(
            base, '/api/admin/crm/clientes/1/notas')).json();
        assert.equal(lista.notas[0].texto,
            'Prefere banho no domingo.');
        assert.equal((await del(base,
            `/api/admin/crm/notas/${notaId}`)).status, 200);
        assert.equal((await del(base,
            `/api/admin/crm/etiquetas/${etiqueta.id}`)).status, 200);
    });

test('tarefas: criar, vencer, concluir, reabrir e excluir',
    async (t) => {
        const { base } = await montar(t);
        const criada = await post(base,
            '/api/admin/crm/clientes/1/tarefas', {
                titulo: 'Ligar para a Ana',
                vence_em: '2020-01-01', prioridade: 'alta'
            });
        assert.equal(criada.status, 201);
        const tarefa = (await criada.json()).tarefa;
        assert.equal(tarefa.cliente_id, '1');
        assert.equal(tarefa.vencida, true);

        const abertas = await (await get(
            base, '/api/admin/crm/tarefas')).json();
        assert.equal(abertas.tarefas.length, 1);
        assert.equal(abertas.tarefas[0].cliente_nome,
            'Ana Cliente');

        const concluida = await patch(base,
            `/api/admin/crm/tarefas/${tarefa.id}`,
            { status: 'concluida' });
        const tarefaConcluida = (await concluida.json()).tarefa;
        assert.equal(tarefaConcluida.status, 'concluida');
        assert.ok(tarefaConcluida.concluida_em);
        assert.equal(tarefaConcluida.vencida, false);

        const reaberta = await patch(base,
            `/api/admin/crm/tarefas/${tarefa.id}`,
            { status: 'aberta', vence_em: null });
        const tarefaReaberta = (await reaberta.json()).tarefa;
        assert.equal(tarefaReaberta.concluida_em, null);
        assert.equal(tarefaReaberta.vence_em, null);

        const invalida = await post(base, '/api/admin/crm/tarefas',
            { titulo: 'X', prioridade: 'urgentissima' });
        assert.equal(invalida.status, 400);
        const clienteRuim = await post(base,
            '/api/admin/crm/tarefas',
            { titulo: 'X', cliente_id: 999 });
        assert.equal(clienteRuim.status, 404);

        assert.equal((await del(base,
            `/api/admin/crm/tarefas/${tarefa.id}`)).status, 200);
    });

test('campanha preparada só entra quem deu opt-in, sem enviar',
    async (t) => {
        const { pool, base } = await montar(t);
        // Ana: opt-in e-mail sim, WhatsApp não.
        // Bruno: opt-in e-mail não, WhatsApp sim.
        const email = await post(base,
            '/api/admin/crm/campanhas/preparar', {
                nome: 'Banho de janeiro', canal: 'email',
                titulo: 'Oi!', mensagem: 'Tem banho com desconto.'
            });
        assert.equal(email.status, 201);
        const corpoEmail = await email.json();
        assert.equal(corpoEmail.total_destinatarios, 1);
        assert.equal(corpoEmail.excluidos_sem_optin, 1);
        assert.equal(corpoEmail.enviada, false);
        assert.equal(corpoEmail.campanha.enviada, false);
        assert.deepEqual(
            pool.destinatarios.map(d => d.customer_id), ['1']);

        const whatsapp = await post(base,
            '/api/admin/crm/campanhas/preparar', {
                nome: 'Oi no WhatsApp', canal: 'whatsapp',
                cliente_ids: [1, 2]
            });
        const corpoWhatsapp = await whatsapp.json();
        assert.equal(corpoWhatsapp.total_destinatarios, 1);
        assert.equal(corpoWhatsapp.excluidos_sem_optin, 1);

        const detalhe = await (await get(base,
            `/api/admin/crm/campanhas/${corpoEmail.campanha.id}`))
            .json();
        assert.equal(detalhe.destinatarios.length, 1);
        assert.equal(detalhe.destinatarios[0].nome, 'Ana Cliente');
        assert.equal(detalhe.destinatarios[0].optin_atual, true);
        assert.match(detalhe.aviso, /Nenhuma mensagem foi enviada/);

        // Não existe rota de envio.
        const enviar = await post(base,
            `/api/admin/crm/campanhas/${corpoEmail.campanha.id}` +
            '/enviar', {});
        assert.equal(enviar.status, 404);

        assert.ok(pool.auditoria.some(
            a => a.acao === 'crm_campanha_preparada' &&
                a.detalhes.excluidos_sem_optin === 1));
        assert.equal((await del(base,
            `/api/admin/crm/campanhas/${corpoEmail.campanha.id}`))
            .status, 200);
    });
