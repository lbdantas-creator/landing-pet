// CRM da dona + medição de acessos (migração 020).
//
// Duas superfícies, de propósito separadas:
// - criarRotasAnalytics: POST /api/analytics/evento, público com
//   origem conferida e rate-limit. Grava só visita anônima:
//   sessão aleatória do navegador, página sem query, origem
//   reduzida ao domínio e dispositivo aproximado. Sem IP bruto,
//   sem user-agent cru, sem CPF/e-mail/senha/fingerprint — campo
//   fora da lista é recusado com 400, não ignorado em silêncio.
// - criarRotasCrm: /api/admin/crm/*, SOMENTE papel dono
//   (funcionário, veterinário e cliente recebem 403 do
//   exigirPapel; deslogado, 401). Resumo/funil, acessos, clientes
//   com busca/segmentos, detalhe com histórico, etiquetas, notas,
//   tarefas, etapa do funil, relatórios e preparação de campanha
//   só para quem deu opt-in no canal (migração 011) — preparar
//   NÃO envia nada; não existe rota de envio aqui.
//
// Contrato completo e retenção: backend/CRM.md.
// Toda mutação do CRM grava auditoria (audit_log, migração 015)
// com detalhes mínimos, nunca texto de nota/mensagem nem dado
// pessoal do cliente.

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { verificarOrigem } = require('../middleware/origem');
const { exigirPapel } = require('../middleware/papel');
const {
    textoObrigatorio,
    textoOpcional,
    idValido,
    corpoValido
} = require('../utils/validacao');
const {
    analisarPaginacao,
    montarPaginacao
} = require('../utils/paginacao');
const { registrarAuditoria } = require('../utils/auditoria');

const ETAPAS_FUNIL = [
    'novo', 'em_contato', 'interessado',
    'cliente', 'recorrente', 'inativo'
];

// Segmentos derivados (não são etiqueta nem etapa manual):
// - novos_30d: cadastro nos últimos 30 dias;
// - recorrentes: 2+ conclusões (pedido concluído + serviço
//   concluído, vida toda);
// - sem_compra: nenhuma conclusão ainda;
// - inativos_90d: cadastro há 90+ dias e nenhuma conclusão nos
//   últimos 90 dias;
// - alto_valor: R$ 500+ em conclusões (pedidos + serviços);
// - optin_*: interruptor de ofertas ligado (migração 011).
const SEGMENTOS = [
    'todos', 'novos_30d', 'recorrentes', 'sem_compra',
    'inativos_90d', 'alto_valor',
    'optin_email', 'optin_whatsapp', 'optin_qualquer'
];
const ALTO_VALOR_CENTAVOS = 50000;
const DISPOSITIVOS = ['celular', 'tablet', 'computador', 'desconhecido'];
const PRIORIDADES = ['baixa', 'media', 'alta'];
const CANAIS = ['email', 'whatsapp'];

const RE_SESSAO = /^[A-Za-z0-9_-]{16,64}$/;
const RE_PAGINA = /^\/[A-Za-z0-9/_.\-]{0,219}$/;
const RE_COR = /^#[0-9A-Fa-f]{6}$/;

function numero(valor) {
    const n = Number(valor);
    return Number.isFinite(n) ? n : 0;
}

// Taxa percentual com 1 casa; null quando não há base (estado
// vazio honesto: sem acesso medido não existe "0% de conversão").
function taxa(numerador, denominador) {
    if (!denominador) return null;
    return Math.round((numerador / denominador) * 1000) / 10;
}

// Reduz o referrer ao domínio. Aceita URL completa ou só o host;
// caminho/query/fragmento são descartados. Vazio/inválido = null
// (a rota grava 'direto'). Host precisa parecer domínio de verdade
// para não virar texto livre disfarçado.
function origemDoReferrer(referrer) {
    if (referrer === undefined || referrer === null ||
        referrer === '') {
        return { ok: true, valor: null };
    }
    if (typeof referrer !== 'string' || referrer.length > 500) {
        return { ok: false, valor: null };
    }
    let host = referrer.trim().toLowerCase();
    try {
        if (/^https?:\/\//.test(host)) {
            host = new URL(host).hostname;
        } else {
            host = host.split(/[/?#]/)[0].split('@').pop()
                .split(':')[0];
        }
    } catch {
        return { ok: false, valor: null };
    }
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
        .test(host) || host.length > 120) {
        return { ok: false, valor: null };
    }
    return { ok: true, valor: host };
}

// Dispositivo aproximado a partir do user-agent, só quando o
// front não manda o campo. O UA em si nunca é gravado.
function dispositivoDoUserAgent(ua) {
    const texto = String(ua || '');
    if (/iPad|Tablet/i.test(texto)) return 'tablet';
    if (/Mobi|Android|iPhone/i.test(texto)) return 'celular';
    if (texto) return 'computador';
    return 'desconhecido';
}

// Valida o corpo do evento de analytics. Devolve { erro } ou
// { valor: { sessao_id, evento, pagina, origem, dispositivo } }.
// Exportada para teste e para o cadastro reaproveitar o formato
// da sessão (routes/auth.js usa RE_SESSAO via sessaoAnalyticsValida).
function validarEventoAnalytics(corpo, userAgent) {
    if (!corpoValido(corpo)) {
        return { erro: 'Os dados enviados são inválidos.' };
    }
    const permitidos = [
        'sessao_id', 'evento', 'pagina', 'referrer', 'dispositivo'
    ];
    const desconhecidos = Object.keys(corpo)
        .filter(chave => !permitidos.includes(chave));
    if (desconhecidos.length > 0) {
        return {
            erro: 'Envie somente sessao_id, evento, pagina, ' +
                'referrer e dispositivo. Nenhum dado pessoal ' +
                'entra na medição de acessos.'
        };
    }
    if (typeof corpo.sessao_id !== 'string' ||
        !RE_SESSAO.test(corpo.sessao_id)) {
        return {
            erro: 'Informe sessao_id anônimo válido ' +
                '(16 a 64 caracteres seguros).'
        };
    }
    const evento = corpo.evento === undefined ? 'visita' : corpo.evento;
    if (evento !== 'visita') {
        return { erro: 'O único evento medido é visita.' };
    }
    if (typeof corpo.pagina !== 'string' ||
        !RE_PAGINA.test(corpo.pagina)) {
        return {
            erro: 'Informe pagina como caminho do site ' +
                '(ex.: /loja), sem query string.'
        };
    }
    const origem = origemDoReferrer(corpo.referrer);
    if (!origem.ok) {
        return { erro: 'Informe referrer válido ou omita o campo.' };
    }
    let dispositivo = corpo.dispositivo;
    if (dispositivo === undefined) {
        dispositivo = dispositivoDoUserAgent(userAgent);
    } else if (!DISPOSITIVOS.includes(dispositivo)) {
        return {
            erro: 'dispositivo deve ser celular, tablet, ' +
                'computador ou desconhecido.'
        };
    }
    return {
        valor: {
            sessao_id: corpo.sessao_id,
            evento,
            pagina: corpo.pagina,
            origem: origem.valor || 'direto',
            dispositivo
        }
    };
}

function sessaoAnalyticsValida(valor) {
    return typeof valor === 'string' && RE_SESSAO.test(valor);
}

function criarRotasAnalytics({ pool }) {
    const router = express.Router();

    // Visita é frequente por natureza (uma por página vista):
    // teto alto por IP, só para barrar inundação da tabela.
    // O IP é usado em memória pelo limitador e nunca gravado.
    const limitarEvento = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 300,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: {
            mensagem: 'Muitas medições em pouco tempo. ' +
                'Aguarde um pouco.'
        }
    });

    router.post('/evento', verificarOrigem, limitarEvento,
        async (req, res) => {
            const validado = validarEventoAnalytics(
                req.body, req.get('User-Agent')
            );
            if (validado.erro) {
                return res.status(400).json({
                    mensagem: validado.erro
                });
            }
            const v = validado.valor;
            try {
                await pool.query(
                    `INSERT INTO analytics_events
                        (sessao_id, evento, pagina, origem,
                         dispositivo)
                     VALUES ($1, $2, $3, $4, $5)`,
                    [v.sessao_id, v.evento, v.pagina, v.origem,
                        v.dispositivo]
                );
                return res.status(201).json({
                    mensagem: 'Visita registrada.',
                    registrado: true
                });
            } catch (erro) {
                // 42P01 = tabela ainda não existe (código antes
                // da migração 020): estado honesto, sem fingir
                // que mediu.
                if (erro.code === '42P01') {
                    return res.status(503).json({
                        mensagem: 'Medição de acessos ainda não ' +
                            'ativada.',
                        registrado: false
                    });
                }
                console.error(
                    'Erro ao registrar visita:', erro.message
                );
                return res.status(500).json({
                    mensagem: 'Não foi possível registrar a visita.',
                    registrado: false
                });
            }
        });

    return router;
}

// ---------- período (dias) ----------

// ?dias=1..366 (padrão 30). Devolve { dias, inicio, fim } com
// fim = agora (exclusivo nas consultas) ou { erro }.
function analisarDias(query) {
    const bruto = (query || {}).dias;
    if (bruto === undefined) {
        const fim = new Date();
        return {
            dias: 30,
            inicio: new Date(fim.getTime() - 30 * 86400000),
            fim
        };
    }
    if (typeof bruto !== 'string' || !/^\d+$/.test(bruto.trim())) {
        return { erro: 'Informe dias como número inteiro de 1 a 366.' };
    }
    const dias = Number(bruto.trim());
    if (dias < 1 || dias > 366) {
        return { erro: 'Informe dias como número inteiro de 1 a 366.' };
    }
    const fim = new Date();
    return { dias, inicio: new Date(fim.getTime() - dias * 86400000), fim };
}

function periodoJson(periodo) {
    return {
        dias: periodo.dias,
        de: periodo.inicio.toISOString(),
        ate: periodo.fim.toISOString()
    };
}

// Data-base do funil pedida pela proprietária: acessos,
// cadastros, agendamentos e pedidos concluídos anteriores a
// 22/12/2026 (meia-noite em Salvador) não entram na contagem
// do funil, mesmo em períodos longos. As demais áreas do CRM
// (clientes, acessos, relatórios de produtos/serviços) seguem
// o período escolhido, sem apagar histórico.
const FUNIL_CONTANDO_DESDE =
    new Date('2026-12-22T03:00:00.000Z');

function periodoFunil(periodo) {
    const inicio = periodo.inicio > FUNIL_CONTANDO_DESDE
        ? periodo.inicio : FUNIL_CONTANDO_DESDE;
    return {
        dias: periodo.dias,
        inicio: inicio < periodo.fim ? inicio : periodo.fim,
        fim: periodo.fim
    };
}

// Série por dia (fuso da loja) preenchendo dias sem movimento
// com zero — gráfico honesto, sem buraco disfarçado.
function seriePorDia(periodo, linhasPorFonte) {
    const porDia = new Map();
    const fontes = Object.keys(linhasPorFonte);
    for (const fonte of fontes) {
        for (const linha of linhasPorFonte[fonte]) {
            const dia = String(linha.dia).slice(0, 10);
            if (!porDia.has(dia)) porDia.set(dia, {});
            porDia.get(dia)[fonte] = numero(linha.total);
        }
    }
    const serie = [];
    const cursor = new Date(periodo.inicio);
    cursor.setUTCHours(0, 0, 0, 0);
    const fimDia = new Date(periodo.fim);
    fimDia.setUTCHours(0, 0, 0, 0);
    while (cursor <= fimDia && serie.length <= 367) {
        const dia = cursor.toISOString().slice(0, 10);
        const item = { dia };
        for (const fonte of fontes) {
            item[fonte] = (porDia.get(dia) || {})[fonte] || 0;
        }
        serie.push(item);
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return serie;
}

// Dia como texto AAAA-MM-DD (o pg devolveria DATE como objeto
// Date no fuso do servidor, que não é o da loja).
const DIA_SQL = coluna =>
    `to_char(${coluna} AT TIME ZONE 'America/Bahia', 'YYYY-MM-DD')`;

// ---------- base de clientes com agregados ----------

// CTE compartilhada pela lista, pelo detalhe e pela preparação
// de campanha: uma linha por cliente (papel cliente, não
// anonimizado) com etapa, etiquetas e agregados de vida toda.
// Valor = pedidos concluídos (total) + serviços concluídos
// (foto do preço do agendamento). Sem carimbo de conclusão no
// banco, "concluído no período" usa a data de criação — ver CRM.md.
const SQL_BASE_CLIENTES = `
    WITH base AS (
        SELECT
            c.id, c.full_name, c.email, c.whatsapp, c.ativo,
            c.ofertas_email, c.ofertas_whatsapp,
            c.preferencias_comunicacao_atualizadas_em,
            c.analytics_origem, c.created_at,
            COALESCE(cc.etapa, 'novo') AS etapa_funil,
            (SELECT COUNT(*)::int FROM pets p
              WHERE p.customer_id = c.id AND p.ativo = TRUE)
                AS total_pets,
            (SELECT COUNT(*)::int FROM orders o
              WHERE o.customer_id = c.id
                AND o.status = 'concluido')
                AS pedidos_concluidos,
            (SELECT COALESCE(SUM(o.total_centavos), 0)::int
               FROM orders o
              WHERE o.customer_id = c.id
                AND o.status = 'concluido')
                AS valor_pedidos_centavos,
            (SELECT MAX(o.created_at) FROM orders o
              WHERE o.customer_id = c.id
                AND o.status = 'concluido')
                AS ultima_compra_em,
            (SELECT COUNT(*)::int FROM appointments a
              WHERE a.customer_id = c.id
                AND a.status = 'concluido')
                AS agendamentos_concluidos,
            (SELECT COALESCE(SUM(COALESCE(
                        a.valor_servico_centavos,
                        a.valor_consulta_centavos, 0)), 0)::int
               FROM appointments a
              WHERE a.customer_id = c.id
                AND a.status = 'concluido')
                AS valor_servicos_centavos,
            (SELECT MAX(a.data_hora) FROM appointments a
              WHERE a.customer_id = c.id
                AND a.status = 'concluido')
                AS ultimo_agendamento_em,
            (SELECT COUNT(*)::int FROM crm_tarefas t
              WHERE t.customer_id = c.id AND t.status = 'aberta')
                AS tarefas_abertas,
            COALESCE((
                SELECT json_agg(json_build_object(
                           'id', e.id, 'nome', e.nome, 'cor', e.cor)
                       ORDER BY e.nome)
                  FROM crm_cliente_etiquetas ce
                  JOIN crm_etiquetas e ON e.id = ce.etiqueta_id
                 WHERE ce.customer_id = c.id
            ), '[]'::json) AS etiquetas
        FROM customers c
        LEFT JOIN crm_clientes cc ON cc.customer_id = c.id
        WHERE c.role = 'cliente' AND c.anonimizado_em IS NULL
    ),
    clientes_crm AS (
        SELECT *,
            valor_pedidos_centavos + valor_servicos_centavos
                AS valor_total_centavos,
            pedidos_concluidos + agendamentos_concluidos
                AS conclusoes
        FROM base
    )`;

// Condição de segmento sobre clientes_crm; $n é o parâmetro do
// segmento (texto ou null). 'todos'/null não filtra.
function condicaoSegmento(param) {
    return `(
        ${param}::text IS NULL OR ${param} = 'todos'
        OR (${param} = 'novos_30d'
            AND created_at >= NOW() - INTERVAL '30 days')
        OR (${param} = 'recorrentes' AND conclusoes >= 2)
        OR (${param} = 'sem_compra' AND conclusoes = 0)
        OR (${param} = 'inativos_90d'
            AND created_at < NOW() - INTERVAL '90 days'
            AND COALESCE(GREATEST(ultima_compra_em,
                                  ultimo_agendamento_em),
                         created_at)
                < NOW() - INTERVAL '90 days')
        OR (${param} = 'alto_valor'
            AND valor_total_centavos >= ${ALTO_VALOR_CENTAVOS})
        OR (${param} = 'optin_email' AND ofertas_email = TRUE)
        OR (${param} = 'optin_whatsapp'
            AND ofertas_whatsapp = TRUE)
        OR (${param} = 'optin_qualquer'
            AND (ofertas_email = TRUE
                 OR ofertas_whatsapp = TRUE))
    )`;
}

function formatarCliente(linha) {
    return {
        id: linha.id,
        nome: linha.full_name,
        email: linha.email,
        whatsapp: linha.whatsapp,
        ativo: linha.ativo !== false,
        cliente_desde: linha.created_at,
        ofertas_email: linha.ofertas_email === true,
        ofertas_whatsapp: linha.ofertas_whatsapp === true,
        etapa_funil: linha.etapa_funil || 'novo',
        etiquetas: linha.etiquetas || [],
        total_pets: numero(linha.total_pets),
        pedidos_concluidos: numero(linha.pedidos_concluidos),
        agendamentos_concluidos:
            numero(linha.agendamentos_concluidos),
        valor_pedidos_centavos: numero(linha.valor_pedidos_centavos),
        valor_servicos_centavos:
            numero(linha.valor_servicos_centavos),
        valor_total_centavos: numero(linha.valor_total_centavos),
        ultima_compra_em: linha.ultima_compra_em ?? null,
        ultimo_agendamento_em: linha.ultimo_agendamento_em ?? null,
        tarefas_abertas: numero(linha.tarefas_abertas),
        origem: linha.analytics_origem || 'desconhecida'
    };
}

function formatarEtiqueta(linha) {
    return {
        id: linha.id,
        nome: linha.nome,
        cor: linha.cor,
        total_clientes: numero(linha.total_clientes),
        criado_em: linha.created_at,
        atualizado_em: linha.updated_at
    };
}

function formatarNota(linha) {
    return {
        id: linha.id,
        cliente_id: linha.customer_id,
        texto: linha.texto,
        criado_em: linha.created_at,
        atualizado_em: linha.updated_at
    };
}

function formatarTarefa(linha) {
    return {
        id: linha.id,
        cliente_id: linha.customer_id ?? null,
        cliente_nome: linha.cliente_nome ?? null,
        titulo: linha.titulo,
        descricao: linha.descricao ?? null,
        prioridade: linha.prioridade,
        status: linha.status,
        vence_em: linha.vence_em ?? null,
        vencida: linha.status === 'aberta' && linha.vence_em
            ? new Date(linha.vence_em) < new Date()
            : false,
        concluida_em: linha.concluida_em ?? null,
        criado_em: linha.created_at,
        atualizado_em: linha.updated_at
    };
}

function formatarCampanha(linha) {
    return {
        id: linha.id,
        nome: linha.nome,
        canal: linha.canal,
        segmento: linha.segmento ?? null,
        etiqueta_id: linha.etiqueta_id ?? null,
        titulo: linha.titulo ?? null,
        mensagem: linha.mensagem ?? null,
        status: linha.status,
        total_destinatarios: numero(linha.total_destinatarios),
        criado_em: linha.created_at,
        // Preparar nunca envia: a tela precisa dizer isso.
        enviada: false
    };
}

// Recusa campo desconhecido (mesmo padrão das preferências de
// comunicação): corpo com campo a mais é erro, não surpresa.
function camposDesconhecidos(corpo, permitidos) {
    return Object.keys(corpo)
        .filter(chave => !permitidos.includes(chave));
}

function erro500(res, contexto, erro, mensagem) {
    console.error(`Erro ${contexto}:`, erro.message);
    if (erro.code === '42P01') {
        return res.status(503).json({
            mensagem: 'CRM ainda não ativado (migração 020 ' +
                'pendente).'
        });
    }
    return res.status(500).json({ mensagem });
}

function criarRotasCrm({ pool, exigirAutenticacao }) {
    const router = express.Router();

    // CRM é só da dona: funcionário, veterinário e cliente
    // recebem 403; deslogado, 401 no exigirAutenticacao.
    router.use(exigirAutenticacao, exigirPapel('dono'));

    async function auditar(req, acao, entidade, entidadeId, detalhes) {
        await registrarAuditoria(pool, {
            ator: req.cliente,
            acao,
            entidade,
            entidadeId: entidadeId ?? null,
            detalhes: detalhes || {}
        });
    }

    // Cliente existe (papel cliente, não anonimizado)?
    async function clienteExiste(id) {
        const r = await pool.query(
            `SELECT id FROM customers
              WHERE id = $1 AND role = 'cliente'
                AND anonimizado_em IS NULL`,
            [id]
        );
        return r.rows.length > 0;
    }

    // Números do funil no período. Contagens do período (não é
    // coorte: quem se cadastrou pode ter acessado antes do
    // período), por isso taxa pode passar de 100 — a tela mostra
    // a base junto. Ver CRM.md.
    async function montarFunil(periodoOriginal) {
        const periodo = periodoFunil(periodoOriginal);
        const params = [periodo.inicio, periodo.fim];
        const acessos = await pool.query(
            `SELECT COUNT(*)::int AS visitas,
                    COUNT(DISTINCT sessao_id)::int AS sessoes
               FROM analytics_events
              WHERE created_at >= $1 AND created_at < $2`,
            params
        );
        const cadastros = await pool.query(
            `SELECT COUNT(*)::int AS total FROM customers
              WHERE role = 'cliente'
                AND anonimizado_em IS NULL
                AND created_at >= $1 AND created_at < $2`,
            params
        );
        const agendamentos = await pool.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(DISTINCT customer_id)::int AS clientes,
                    COUNT(*) FILTER (WHERE status = 'concluido')::int
                        AS concluidos,
                    COALESCE(SUM(COALESCE(
                        valor_servico_centavos,
                        valor_consulta_centavos, 0))
                        FILTER (WHERE status = 'concluido'), 0)::int
                        AS valor_concluidos_centavos
               FROM appointments
              WHERE status <> 'cancelado'
                AND created_at >= $1 AND created_at < $2`,
            params
        );
        const pedidos = await pool.query(
            `SELECT COUNT(*)::int AS concluidos,
                    COUNT(DISTINCT customer_id)::int AS clientes,
                    COALESCE(SUM(total_centavos), 0)::int
                        AS valor_centavos
               FROM orders
              WHERE status = 'concluido'
                AND created_at >= $1 AND created_at < $2`,
            params
        );
        const a = acessos.rows[0] || {};
        const g = agendamentos.rows[0] || {};
        const p = pedidos.rows[0] || {};
        const sessoes = numero(a.sessoes);
        const totalCadastros = numero((cadastros.rows[0] || {}).total);
        const clientesAgendamento = numero(g.clientes);
        const clientesPedido = numero(p.clientes);
        return {
            contando_desde: FUNIL_CONTANDO_DESDE.toISOString(),
            periodo: periodoJson(periodo),
            acessos_sessoes: sessoes,
            visitas: numero(a.visitas),
            cadastros: totalCadastros,
            agendamentos: numero(g.total),
            clientes_com_agendamento: clientesAgendamento,
            agendamentos_concluidos: numero(g.concluidos),
            pedidos_concluidos: numero(p.concluidos),
            clientes_com_pedido_concluido: clientesPedido,
            taxas_percentual: {
                acesso_para_cadastro:
                    taxa(totalCadastros, sessoes),
                cadastro_para_agendamento:
                    taxa(clientesAgendamento, totalCadastros),
                agendamento_para_pedido_concluido:
                    taxa(clientesPedido, clientesAgendamento),
                acesso_para_pedido_concluido:
                    taxa(clientesPedido, sessoes)
            },
            receita: {
                pedidos_concluidos_centavos: numero(p.valor_centavos),
                servicos_concluidos_centavos:
                    numero(g.valor_concluidos_centavos),
                total_centavos: numero(p.valor_centavos) +
                    numero(g.valor_concluidos_centavos),
                ticket_medio_pedido_centavos:
                    numero(p.concluidos)
                        ? Math.round(numero(p.valor_centavos) /
                            numero(p.concluidos))
                        : null
            },
            sem_dados: sessoes === 0 && totalCadastros === 0 &&
                numero(g.total) === 0 && numero(p.concluidos) === 0
        };
    }

    // GET /resumo?dias=30
    router.get('/resumo', async (req, res) => {
        const periodo = analisarDias(req.query);
        if (periodo.erro) {
            return res.status(400).json({ mensagem: periodo.erro });
        }
        try {
            const funil = await montarFunil(periodo);
            const clientes = await pool.query(
                `${SQL_BASE_CLIENTES}
                 SELECT COUNT(*)::int AS total,
                        COUNT(*) FILTER (
                            WHERE created_at >= $1
                              AND created_at < $2)::int
                            AS novos_no_periodo,
                        COUNT(*) FILTER (
                            WHERE conclusoes >= 2)::int
                            AS recorrentes,
                        COUNT(*) FILTER (
                            WHERE ofertas_email = TRUE)::int
                            AS optin_email,
                        COUNT(*) FILTER (
                            WHERE ofertas_whatsapp = TRUE)::int
                            AS optin_whatsapp
                   FROM clientes_crm`,
                [periodo.inicio, periodo.fim]
            );
            const tarefas = await pool.query(
                `SELECT COUNT(*) FILTER (
                            WHERE status = 'aberta')::int AS abertas,
                        COUNT(*) FILTER (
                            WHERE status = 'aberta'
                              AND vence_em < NOW())::int AS vencidas
                   FROM crm_tarefas`
            );
            const campanhas = await pool.query(
                `SELECT COUNT(*)::int AS preparadas
                   FROM crm_campanhas WHERE status = 'preparada'`
            );
            const c = clientes.rows[0] || {};
            const t = tarefas.rows[0] || {};
            return res.status(200).json({
                periodo: periodoJson(periodo),
                funil,
                clientes: {
                    total: numero(c.total),
                    novos_no_periodo: numero(c.novos_no_periodo),
                    recorrentes: numero(c.recorrentes),
                    optin_email: numero(c.optin_email),
                    optin_whatsapp: numero(c.optin_whatsapp)
                },
                tarefas: {
                    abertas: numero(t.abertas),
                    vencidas: numero(t.vencidas)
                },
                campanhas: {
                    preparadas:
                        numero((campanhas.rows[0] || {}).preparadas)
                },
                sem_dados: funil.sem_dados &&
                    numero(c.total) === 0
            });
        } catch (erro) {
            return erro500(res, 'ao montar resumo do CRM', erro,
                'Não foi possível montar o resumo do CRM.');
        }
    });

    // GET /funil?dias=30 — funil + série por dia
    router.get('/funil', async (req, res) => {
        const periodo = analisarDias(req.query);
        if (periodo.erro) {
            return res.status(400).json({ mensagem: periodo.erro });
        }
        try {
            const funil = await montarFunil(periodo);
            const periodoDoFunil = periodoFunil(periodo);
            const params = [periodoDoFunil.inicio, periodoDoFunil.fim];
            const porDia = async (sql) =>
                (await pool.query(sql, params)).rows;
            const serie = seriePorDia(periodoDoFunil, {
                acessos: await porDia(
                    `SELECT ${DIA_SQL('created_at')} AS dia,
                            COUNT(DISTINCT sessao_id)::int AS total
                       FROM analytics_events
                      WHERE created_at >= $1 AND created_at < $2
                      GROUP BY dia`),
                cadastros: await porDia(
                    `SELECT ${DIA_SQL('created_at')} AS dia,
                            COUNT(*)::int AS total FROM customers
                      WHERE role = 'cliente'
                        AND anonimizado_em IS NULL
                        AND created_at >= $1 AND created_at < $2
                      GROUP BY dia`),
                agendamentos: await porDia(
                    `SELECT ${DIA_SQL('created_at')} AS dia,
                            COUNT(*)::int AS total
                       FROM appointments
                      WHERE status <> 'cancelado'
                        AND created_at >= $1 AND created_at < $2
                      GROUP BY dia`),
                pedidos_concluidos: await porDia(
                    `SELECT ${DIA_SQL('created_at')} AS dia,
                            COUNT(*)::int AS total FROM orders
                      WHERE status = 'concluido'
                        AND created_at >= $1 AND created_at < $2
                      GROUP BY dia`)
            });
            return res.status(200).json({
                periodo: periodoJson(periodoDoFunil),
                contando_desde: FUNIL_CONTANDO_DESDE.toISOString(),
                funil,
                por_dia: serie
            });
        } catch (erro) {
            return erro500(res, 'ao montar funil do CRM', erro,
                'Não foi possível montar o funil.');
        }
    });

    // GET /acessos?dias=30&pagina=1&por_pagina=50
    router.get('/acessos', async (req, res) => {
        const periodo = analisarDias(req.query);
        const paginacao = analisarPaginacao(req.query, {
            padrao: 50, maximo: 100
        });
        if (periodo.erro || paginacao.erro) {
            return res.status(400).json({
                mensagem: periodo.erro || paginacao.erro
            });
        }
        try {
            const params = [periodo.inicio, periodo.fim];
            const agregado = async (coluna) => (await pool.query(
                `SELECT ${coluna} AS chave,
                        COUNT(*)::int AS visitas,
                        COUNT(DISTINCT sessao_id)::int AS sessoes
                   FROM analytics_events
                  WHERE created_at >= $1 AND created_at < $2
                  GROUP BY ${coluna}
                  ORDER BY sessoes DESC, visitas DESC
                  LIMIT 50`,
                params
            )).rows.map(linha => ({
                [coluna === 'pagina' ? 'pagina'
                    : coluna === 'origem' ? 'origem' : 'dispositivo']:
                    linha.chave,
                visitas: numero(linha.visitas),
                sessoes: numero(linha.sessoes)
            }));
            const total = await pool.query(
                `SELECT COUNT(*)::int AS visitas,
                        COUNT(DISTINCT sessao_id)::int AS sessoes
                   FROM analytics_events
                  WHERE created_at >= $1 AND created_at < $2`,
                params
            );
            const recentes = await pool.query(
                `SELECT id, sessao_id, pagina, origem, dispositivo,
                        customer_id, created_at
                   FROM analytics_events
                  WHERE created_at >= $1 AND created_at < $2
                  ORDER BY created_at DESC, id DESC
                  LIMIT $3 OFFSET $4`,
                [...params, paginacao.limite, paginacao.deslocamento]
            );
            const t = total.rows[0] || {};
            return res.status(200).json({
                periodo: periodoJson(periodo),
                resumo: {
                    sessoes: numero(t.sessoes),
                    visitas: numero(t.visitas),
                    por_pagina: await agregado('pagina'),
                    por_origem: await agregado('origem'),
                    por_dispositivo: await agregado('dispositivo')
                },
                recentes: recentes.rows.map(linha => ({
                    id: linha.id,
                    // Sessão truncada: basta para agrupar a olho,
                    // sem expor o id inteiro da visita anônima.
                    sessao_ref: String(linha.sessao_id).slice(0, 8),
                    pagina: linha.pagina,
                    origem: linha.origem,
                    dispositivo: linha.dispositivo,
                    cliente_id: linha.customer_id ?? null,
                    criado_em: linha.created_at
                })),
                paginacao: montarPaginacao(
                    paginacao, numero(t.visitas)),
                sem_dados: numero(t.visitas) === 0
            });
        } catch (erro) {
            return erro500(res, 'ao listar acessos do CRM', erro,
                'Não foi possível listar os acessos.');
        }
    });

    // GET /clientes?busca=&segmento=&etiqueta_id=&etapa=
    //              &ordenar=valor|recente|nome&pagina=&por_pagina=
    router.get('/clientes', async (req, res) => {
        const paginacao = analisarPaginacao(req.query, {
            padrao: 50, maximo: 100
        });
        const segmento = req.query.segmento || null;
        const etapa = req.query.etapa || null;
        const ordenar = req.query.ordenar || 'valor';
        const etiquetaId = req.query.etiqueta_id === undefined
            ? null : idValido(req.query.etiqueta_id);
        let busca = null;
        if (req.query.busca !== undefined) {
            if (typeof req.query.busca !== 'string' ||
                req.query.busca.trim().length > 100) {
                return res.status(400).json({
                    mensagem: 'Informe busca com até 100 caracteres.'
                });
            }
            // Escapa curingas do ILIKE: buscar "%" é buscar "%".
            busca = req.query.busca.trim()
                .replace(/[\\%_]/g, '\\$&') || null;
        }
        if (paginacao.erro ||
            (segmento && !SEGMENTOS.includes(segmento)) ||
            (etapa && !ETAPAS_FUNIL.includes(etapa)) ||
            !['valor', 'recente', 'nome'].includes(ordenar) ||
            (req.query.etiqueta_id !== undefined && !etiquetaId)) {
            return res.status(400).json({
                mensagem: paginacao.erro ||
                    'Filtro inválido: confira segmento, etapa, ' +
                    'etiqueta_id e ordenar (valor, recente, nome).'
            });
        }
        try {
            const resultado = await pool.query(
                `${SQL_BASE_CLIENTES}
                 SELECT *, COUNT(*) OVER()::int AS total_filtrado
                   FROM clientes_crm
                  WHERE ($1::text IS NULL
                         OR full_name ILIKE '%' || $1 || '%'
                         OR email ILIKE '%' || $1 || '%'
                         OR whatsapp ILIKE '%' || $1 || '%')
                    AND ${condicaoSegmento('$2')}
                    AND ($3::bigint IS NULL OR EXISTS (
                            SELECT 1 FROM crm_cliente_etiquetas ce
                             WHERE ce.customer_id = clientes_crm.id
                               AND ce.etiqueta_id = $3))
                    AND ($4::text IS NULL OR etapa_funil = $4)
                  ORDER BY
                    (CASE WHEN $5 = 'valor'
                          THEN valor_total_centavos END)
                        DESC NULLS LAST,
                    (CASE WHEN $5 = 'recente'
                          THEN created_at END)
                        DESC NULLS LAST,
                    full_name ASC
                  LIMIT $6 OFFSET $7`,
                [busca, segmento, etiquetaId, etapa, ordenar,
                    paginacao.limite, paginacao.deslocamento]
            );
            const total = resultado.rows.length
                ? numero(resultado.rows[0].total_filtrado) : 0;
            return res.status(200).json({
                clientes: resultado.rows.map(formatarCliente),
                segmentos: SEGMENTOS,
                etapas: ETAPAS_FUNIL,
                paginacao: montarPaginacao(paginacao, total),
                sem_dados: total === 0
            });
        } catch (erro) {
            return erro500(res, 'ao listar clientes do CRM', erro,
                'Não foi possível listar os clientes do CRM.');
        }
    });

    // GET /clientes/:id — detalhe + histórico
    router.get('/clientes/:id', async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Cliente não encontrado.'
            });
        }
        try {
            const base = await pool.query(
                `${SQL_BASE_CLIENTES}
                 SELECT * FROM clientes_crm WHERE id = $1`,
                [id]
            );
            if (base.rows.length === 0) {
                return res.status(404).json({
                    mensagem: 'Cliente não encontrado.'
                });
            }
            const linha = base.rows[0];
            const pets = await pool.query(
                `SELECT id, nome, especie, raca, ativo, created_at
                   FROM pets WHERE customer_id = $1
                  ORDER BY ativo DESC, nome ASC`,
                [id]
            );
            const pedidos = await pool.query(
                `SELECT id, status, total_centavos, recebimento,
                        created_at
                   FROM orders WHERE customer_id = $1
                  ORDER BY created_at DESC, id DESC LIMIT 50`,
                [id]
            );
            const agendamentos = await pool.query(
                `SELECT a.id, a.servico, a.status, a.data_hora,
                        a.valor_servico_centavos,
                        a.valor_consulta_centavos,
                        p.nome AS pet_nome
                   FROM appointments a
                   JOIN pets p ON p.id = a.pet_id
                  WHERE a.customer_id = $1
                  ORDER BY a.data_hora DESC, a.id DESC LIMIT 50`,
                [id]
            );
            const notas = await pool.query(
                `SELECT id, customer_id, texto, created_at,
                        updated_at
                   FROM crm_notas WHERE customer_id = $1
                  ORDER BY created_at DESC, id DESC LIMIT 100`,
                [id]
            );
            const tarefas = await pool.query(
                `SELECT t.*, c.full_name AS cliente_nome
                   FROM crm_tarefas t
                   LEFT JOIN customers c ON c.id = t.customer_id
                  WHERE t.customer_id = $1
                  ORDER BY (t.status = 'aberta') DESC,
                           t.vence_em ASC NULLS LAST,
                           t.created_at DESC
                  LIMIT 100`,
                [id]
            );
            const pontos = await pool.query(
                `SELECT COALESCE(SUM(pontos), 0)::int AS saldo
                   FROM pontos_movimentos WHERE customer_id = $1`,
                [id]
            );
            const conclusoes = numero(linha.pedidos_concluidos) +
                numero(linha.agendamentos_concluidos);
            return res.status(200).json({
                cliente: formatarCliente(linha),
                resumo: {
                    valor_total_centavos:
                        numero(linha.valor_total_centavos),
                    conclusoes,
                    ticket_medio_centavos: conclusoes
                        ? Math.round(
                            numero(linha.valor_total_centavos) /
                            conclusoes)
                        : null,
                    pontos_creditados:
                        numero((pontos.rows[0] || {}).saldo)
                },
                pets: pets.rows,
                historico: {
                    pedidos: pedidos.rows.map(p => ({
                        id: p.id,
                        status: p.status,
                        total_centavos: numero(p.total_centavos),
                        recebimento: p.recebimento,
                        criado_em: p.created_at
                    })),
                    agendamentos: agendamentos.rows.map(a => ({
                        id: a.id,
                        servico: a.servico,
                        status: a.status,
                        data_hora: a.data_hora,
                        pet_nome: a.pet_nome,
                        valor_centavos:
                            a.valor_servico_centavos ??
                            a.valor_consulta_centavos ?? null
                    }))
                },
                notas: notas.rows.map(formatarNota),
                tarefas: tarefas.rows.map(formatarTarefa)
            });
        } catch (erro) {
            return erro500(res, 'ao detalhar cliente do CRM', erro,
                'Não foi possível carregar o cliente.');
        }
    });

    // PATCH /clientes/:id/etapa { etapa }
    router.patch('/clientes/:id/etapa', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id || !corpoValido(req.body) ||
                camposDesconhecidos(req.body, ['etapa']).length > 0 ||
                !ETAPAS_FUNIL.includes(req.body.etapa)) {
                return res.status(400).json({
                    mensagem: 'Informe etapa válida: ' +
                        ETAPAS_FUNIL.join(', ') + '.'
                });
            }
            try {
                if (!(await clienteExiste(id))) {
                    return res.status(404).json({
                        mensagem: 'Cliente não encontrado.'
                    });
                }
                const anterior = await pool.query(
                    `SELECT etapa FROM crm_clientes
                      WHERE customer_id = $1`,
                    [id]
                );
                const etapaAnterior = anterior.rows.length
                    ? anterior.rows[0].etapa : 'novo';
                await pool.query(
                    `INSERT INTO crm_clientes
                        (customer_id, etapa, atualizado_por)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (customer_id) DO UPDATE
                        SET etapa = EXCLUDED.etapa,
                            atualizado_por = EXCLUDED.atualizado_por,
                            updated_at = NOW()`,
                    [id, req.body.etapa, req.cliente.id]
                );
                await auditar(req, 'crm_etapa_alterada',
                    'crm_cliente', id, {
                        de: etapaAnterior, para: req.body.etapa
                    });
                return res.status(200).json({
                    mensagem: 'Etapa do cliente atualizada.',
                    cliente_id: id,
                    etapa_funil: req.body.etapa
                });
            } catch (erro) {
                return erro500(res, 'ao mudar etapa do CRM', erro,
                    'Não foi possível atualizar a etapa.');
            }
        });

    // GET /relatorios?dias=30
    router.get('/relatorios', async (req, res) => {
        const periodo = analisarDias(req.query);
        if (periodo.erro) {
            return res.status(400).json({ mensagem: periodo.erro });
        }
        try {
            const params = [periodo.inicio, periodo.fim];
            const topClientes = await pool.query(
                `${SQL_BASE_CLIENTES}
                 SELECT id, full_name, valor_total_centavos,
                        conclusoes
                   FROM clientes_crm
                  WHERE conclusoes > 0
                  ORDER BY valor_total_centavos DESC, full_name ASC
                  LIMIT 10`
            );
            const frequencia = await pool.query(
                `${SQL_BASE_CLIENTES}
                 SELECT
                    COUNT(*) FILTER (WHERE conclusoes = 0)::int
                        AS sem_conclusao,
                    COUNT(*) FILTER (WHERE conclusoes = 1)::int
                        AS uma,
                    COUNT(*) FILTER (
                        WHERE conclusoes BETWEEN 2 AND 3)::int
                        AS duas_tres,
                    COUNT(*) FILTER (WHERE conclusoes >= 4)::int
                        AS quatro_mais
                   FROM clientes_crm`
            );
            const servicos = await pool.query(
                `SELECT servico,
                        COUNT(*)::int AS concluidos,
                        COALESCE(SUM(COALESCE(
                            valor_servico_centavos,
                            valor_consulta_centavos, 0)), 0)::int
                            AS valor_centavos
                   FROM appointments
                  WHERE status = 'concluido'
                    AND created_at >= $1 AND created_at < $2
                  GROUP BY servico
                  ORDER BY concluidos DESC, valor_centavos DESC
                  LIMIT 20`,
                params
            );
            const produtos = await pool.query(
                `SELECT oi.nome AS produto,
                        SUM(oi.quantidade)::int AS quantidade,
                        SUM(oi.quantidade *
                            oi.preco_unitario_centavos)::int
                            AS valor_centavos
                   FROM order_items oi
                   JOIN orders o ON o.id = oi.order_id
                  WHERE o.status = 'concluido'
                    AND o.created_at >= $1 AND o.created_at < $2
                  GROUP BY oi.nome
                  ORDER BY quantidade DESC, valor_centavos DESC
                  LIMIT 20`,
                params
            );
            const pontos = await pool.query(
                `SELECT COALESCE(SUM(pontos) FILTER (
                            WHERE pontos > 0), 0)::int AS emitidos
                   FROM pontos_movimentos
                  WHERE created_at >= $1 AND created_at < $2`,
                params
            );
            const funil = await montarFunil(periodo);
            const origem = await pool.query(
                `SELECT origem,
                        COUNT(DISTINCT sessao_id)::int AS sessoes,
                        COUNT(DISTINCT customer_id)::int
                            AS cadastros_vinculados
                   FROM analytics_events
                  WHERE created_at >= $1 AND created_at < $2
                  GROUP BY origem
                  ORDER BY sessoes DESC
                  LIMIT 20`,
                params
            );
            const receitaDia = await pool.query(
                `SELECT ${DIA_SQL('created_at')} AS dia,
                        COALESCE(SUM(total_centavos), 0)::int
                            AS total
                   FROM orders
                  WHERE status = 'concluido'
                    AND created_at >= $1 AND created_at < $2
                  GROUP BY dia`,
                params
            );
            const f = frequencia.rows[0] || {};
            return res.status(200).json({
                periodo: periodoJson(periodo),
                valor: {
                    top_clientes: topClientes.rows.map(l => ({
                        id: l.id,
                        nome: l.full_name,
                        valor_total_centavos:
                            numero(l.valor_total_centavos),
                        conclusoes: numero(l.conclusoes)
                    })),
                    receita_pedidos_por_dia: seriePorDia(periodo, {
                        valor_centavos: receitaDia.rows
                    })
                },
                frequencia: {
                    sem_conclusao: numero(f.sem_conclusao),
                    uma_conclusao: numero(f.uma),
                    duas_tres_conclusoes: numero(f.duas_tres),
                    quatro_ou_mais: numero(f.quatro_mais)
                },
                // Nome sempre explícito: a tela mostra o nome do
                // produto/serviço, nunca id ou categoria.
                servicos_top: servicos.rows.map(l => ({
                    nome: l.servico,
                    servico: l.servico,
                    quantidade: numero(l.concluidos),
                    concluidos: numero(l.concluidos),
                    receita_centavos: numero(l.valor_centavos),
                    valor_centavos: numero(l.valor_centavos)
                })),
                produtos_top: produtos.rows.map(l => ({
                    nome: l.produto,
                    produto: l.produto,
                    quantidade: numero(l.quantidade),
                    receita_centavos: numero(l.valor_centavos),
                    valor_centavos: numero(l.valor_centavos)
                })),
                receita: funil.receita,
                clientes_recorrentes:
                    numero(f.duas_tres) + numero(f.quatro_mais),
                pontos_emitidos:
                    numero((pontos.rows[0] || {}).emitidos),
                origem: origem.rows.map(l => ({
                    origem: l.origem,
                    sessoes: numero(l.sessoes),
                    cadastros_vinculados:
                        numero(l.cadastros_vinculados)
                })),
                sem_dados: topClientes.rows.length === 0 &&
                    servicos.rows.length === 0 &&
                    produtos.rows.length === 0 &&
                    origem.rows.length === 0
            });
        } catch (erro) {
            return erro500(res, 'ao montar relatórios do CRM', erro,
                'Não foi possível montar os relatórios.');
        }
    });

    // ---------- etiquetas ----------
    const SQL_ETIQUETAS = `
        SELECT e.id, e.nome, e.cor, e.created_at, e.updated_at,
               COUNT(ce.customer_id)::int AS total_clientes
          FROM crm_etiquetas e
          LEFT JOIN crm_cliente_etiquetas ce
            ON ce.etiqueta_id = e.id`;

    router.get('/etiquetas', async (req, res) => {
        try {
            const r = await pool.query(
                `${SQL_ETIQUETAS}
                  GROUP BY e.id ORDER BY e.nome ASC`
            );
            return res.status(200).json({
                etiquetas: r.rows.map(formatarEtiqueta)
            });
        } catch (erro) {
            return erro500(res, 'ao listar etiquetas do CRM', erro,
                'Não foi possível listar as etiquetas.');
        }
    });

    function validarEtiqueta(corpo, parcial) {
        if (!corpoValido(corpo) ||
            camposDesconhecidos(corpo, ['nome', 'cor']).length > 0) {
            return { erro: 'Envie somente nome e/ou cor.' };
        }
        const valor = {};
        if (!parcial || corpo.nome !== undefined) {
            const nome = textoObrigatorio(corpo.nome, 60);
            if (!nome) {
                return {
                    erro: 'Informe o nome da etiqueta ' +
                        '(até 60 caracteres).'
                };
            }
            valor.nome = nome;
        }
        if (corpo.cor !== undefined) {
            if (typeof corpo.cor !== 'string' ||
                !RE_COR.test(corpo.cor)) {
                return {
                    erro: 'Informe cor no formato #RRGGBB.'
                };
            }
            valor.cor = corpo.cor.toLowerCase();
        }
        if (parcial && Object.keys(valor).length === 0) {
            return { erro: 'Informe nome e/ou cor para alterar.' };
        }
        return { valor };
    }

    router.post('/etiquetas', verificarOrigem, async (req, res) => {
        const validado = validarEtiqueta(req.body, false);
        if (validado.erro) {
            return res.status(400).json({ mensagem: validado.erro });
        }
        try {
            const r = await pool.query(
                `INSERT INTO crm_etiquetas (nome, cor, created_by)
                 VALUES ($1, COALESCE($2, '#3f7d4e'), $3)
                 RETURNING id, nome, cor, created_at, updated_at,
                           0 AS total_clientes`,
                [validado.valor.nome, validado.valor.cor || null,
                    req.cliente.id]
            );
            await auditar(req, 'crm_etiqueta_criada',
                'crm_etiqueta', r.rows[0].id, { campos: ['nome'] });
            return res.status(201).json({
                mensagem: 'Etiqueta criada.',
                etiqueta: formatarEtiqueta(r.rows[0])
            });
        } catch (erro) {
            if (erro.code === '23505') {
                return res.status(409).json({
                    mensagem: 'Já existe uma etiqueta com esse nome.'
                });
            }
            return erro500(res, 'ao criar etiqueta do CRM', erro,
                'Não foi possível criar a etiqueta.');
        }
    });

    router.patch('/etiquetas/:id', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            const validado = validarEtiqueta(req.body, true);
            if (!id || validado.erro) {
                return res.status(400).json({
                    mensagem: validado.erro || 'Etiqueta inválida.'
                });
            }
            try {
                const atual = await pool.query(
                    `SELECT id, nome, cor FROM crm_etiquetas
                      WHERE id = $1`,
                    [id]
                );
                if (atual.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Etiqueta não encontrada.'
                    });
                }
                const nome = validado.valor.nome ??
                    atual.rows[0].nome;
                const cor = validado.valor.cor ?? atual.rows[0].cor;
                const r = await pool.query(
                    `UPDATE crm_etiquetas
                        SET nome = $2, cor = $3, updated_at = NOW()
                      WHERE id = $1
                      RETURNING id, nome, cor, created_at,
                                updated_at`,
                    [id, nome, cor]
                );
                await auditar(req, 'crm_etiqueta_editada',
                    'crm_etiqueta', id, {
                        campos: Object.keys(validado.valor)
                    });
                return res.status(200).json({
                    mensagem: 'Etiqueta atualizada.',
                    etiqueta: formatarEtiqueta(r.rows[0])
                });
            } catch (erro) {
                if (erro.code === '23505') {
                    return res.status(409).json({
                        mensagem: 'Já existe uma etiqueta ' +
                            'com esse nome.'
                    });
                }
                return erro500(res, 'ao editar etiqueta do CRM',
                    erro, 'Não foi possível editar a etiqueta.');
            }
        });

    router.delete('/etiquetas/:id', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Etiqueta não encontrada.'
                });
            }
            try {
                const r = await pool.query(
                    `DELETE FROM crm_etiquetas WHERE id = $1
                      RETURNING id`,
                    [id]
                );
                if (r.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Etiqueta não encontrada.'
                    });
                }
                await auditar(req, 'crm_etiqueta_excluida',
                    'crm_etiqueta', id, {});
                return res.status(200).json({
                    mensagem: 'Etiqueta excluída. Os clientes ' +
                        'continuam cadastrados, só sem ela.'
                });
            } catch (erro) {
                return erro500(res, 'ao excluir etiqueta do CRM',
                    erro, 'Não foi possível excluir a etiqueta.');
            }
        });

    router.post('/clientes/:id/etiquetas', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            const etiquetaId = corpoValido(req.body) &&
                camposDesconhecidos(req.body, ['etiqueta_id'])
                    .length === 0
                ? idValido(req.body.etiqueta_id) : null;
            if (!id || !etiquetaId) {
                return res.status(400).json({
                    mensagem: 'Informe etiqueta_id válido.'
                });
            }
            try {
                if (!(await clienteExiste(id))) {
                    return res.status(404).json({
                        mensagem: 'Cliente não encontrado.'
                    });
                }
                const etiqueta = await pool.query(
                    `SELECT id FROM crm_etiquetas WHERE id = $1`,
                    [etiquetaId]
                );
                if (etiqueta.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Etiqueta não encontrada.'
                    });
                }
                await pool.query(
                    `INSERT INTO crm_cliente_etiquetas
                        (customer_id, etiqueta_id, created_by)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (customer_id, etiqueta_id)
                     DO NOTHING`,
                    [id, etiquetaId, req.cliente.id]
                );
                await auditar(req, 'crm_etiqueta_aplicada',
                    'crm_cliente', id, { etiqueta_id: etiquetaId });
                return res.status(200).json({
                    mensagem: 'Etiqueta aplicada ao cliente.',
                    cliente_id: id,
                    etiqueta_id: etiquetaId
                });
            } catch (erro) {
                return erro500(res, 'ao aplicar etiqueta do CRM',
                    erro, 'Não foi possível aplicar a etiqueta.');
            }
        });

    router.delete('/clientes/:id/etiquetas/:etiquetaId',
        verificarOrigem, async (req, res) => {
            const id = idValido(req.params.id);
            const etiquetaId = idValido(req.params.etiquetaId);
            if (!id || !etiquetaId) {
                return res.status(404).json({
                    mensagem: 'Etiqueta do cliente não encontrada.'
                });
            }
            try {
                const r = await pool.query(
                    `DELETE FROM crm_cliente_etiquetas
                      WHERE customer_id = $1 AND etiqueta_id = $2
                      RETURNING customer_id`,
                    [id, etiquetaId]
                );
                if (r.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Este cliente não tem ' +
                            'esta etiqueta.'
                    });
                }
                await auditar(req, 'crm_etiqueta_removida',
                    'crm_cliente', id, { etiqueta_id: etiquetaId });
                return res.status(200).json({
                    mensagem: 'Etiqueta removida do cliente.',
                    cliente_id: id,
                    etiqueta_id: etiquetaId
                });
            } catch (erro) {
                return erro500(res, 'ao remover etiqueta do CRM',
                    erro, 'Não foi possível remover a etiqueta.');
            }
        });

    // ---------- notas ----------
    router.get('/clientes/:id/notas', async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Cliente não encontrado.'
            });
        }
        try {
            if (!(await clienteExiste(id))) {
                return res.status(404).json({
                    mensagem: 'Cliente não encontrado.'
                });
            }
            const r = await pool.query(
                `SELECT id, customer_id, texto, created_at,
                        updated_at
                   FROM crm_notas WHERE customer_id = $1
                  ORDER BY created_at DESC, id DESC LIMIT 100`,
                [id]
            );
            return res.status(200).json({
                notas: r.rows.map(formatarNota)
            });
        } catch (erro) {
            return erro500(res, 'ao listar notas do CRM', erro,
                'Não foi possível listar as notas.');
        }
    });

    function validarNota(corpo) {
        if (!corpoValido(corpo) ||
            camposDesconhecidos(corpo, ['texto']).length > 0) {
            return { erro: 'Envie somente texto.' };
        }
        const texto = textoObrigatorio(corpo.texto, 2000);
        if (!texto) {
            return {
                erro: 'Informe o texto da nota ' +
                    '(até 2000 caracteres).'
            };
        }
        return { valor: { texto } };
    }

    router.post('/clientes/:id/notas', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            const validado = validarNota(req.body);
            if (!id || validado.erro) {
                return res.status(400).json({
                    mensagem: validado.erro || 'Cliente inválido.'
                });
            }
            try {
                if (!(await clienteExiste(id))) {
                    return res.status(404).json({
                        mensagem: 'Cliente não encontrado.'
                    });
                }
                const r = await pool.query(
                    `INSERT INTO crm_notas
                        (customer_id, texto, autor_id)
                     VALUES ($1, $2, $3)
                     RETURNING id, customer_id, texto,
                               created_at, updated_at`,
                    [id, validado.valor.texto, req.cliente.id]
                );
                // Auditoria sem o texto da nota.
                await auditar(req, 'crm_nota_criada',
                    'crm_cliente', id, { nota_id: r.rows[0].id });
                return res.status(201).json({
                    mensagem: 'Nota salva.',
                    nota: formatarNota(r.rows[0])
                });
            } catch (erro) {
                return erro500(res, 'ao criar nota do CRM', erro,
                    'Não foi possível salvar a nota.');
            }
        });

    router.patch('/notas/:id', verificarOrigem, async (req, res) => {
        const id = idValido(req.params.id);
        const validado = validarNota(req.body);
        if (!id || validado.erro) {
            return res.status(400).json({
                mensagem: validado.erro || 'Nota inválida.'
            });
        }
        try {
            const r = await pool.query(
                `UPDATE crm_notas
                    SET texto = $2, updated_at = NOW()
                  WHERE id = $1
                  RETURNING id, customer_id, texto,
                            created_at, updated_at`,
                [id, validado.valor.texto]
            );
            if (r.rows.length === 0) {
                return res.status(404).json({
                    mensagem: 'Nota não encontrada.'
                });
            }
            await auditar(req, 'crm_nota_editada', 'crm_cliente',
                r.rows[0].customer_id, { nota_id: id });
            return res.status(200).json({
                mensagem: 'Nota atualizada.',
                nota: formatarNota(r.rows[0])
            });
        } catch (erro) {
            return erro500(res, 'ao editar nota do CRM', erro,
                'Não foi possível editar a nota.');
        }
    });

    router.delete('/notas/:id', verificarOrigem, async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Nota não encontrada.'
            });
        }
        try {
            const r = await pool.query(
                `DELETE FROM crm_notas WHERE id = $1
                  RETURNING id, customer_id`,
                [id]
            );
            if (r.rows.length === 0) {
                return res.status(404).json({
                    mensagem: 'Nota não encontrada.'
                });
            }
            await auditar(req, 'crm_nota_excluida', 'crm_cliente',
                r.rows[0].customer_id, { nota_id: id });
            return res.status(200).json({
                mensagem: 'Nota excluída.'
            });
        } catch (erro) {
            return erro500(res, 'ao excluir nota do CRM', erro,
                'Não foi possível excluir a nota.');
        }
    });

    // ---------- tarefas ----------
    // vence_em: AAAA-MM-DD (vale o fim do dia em Salvador,
    // UTC-3 fixo) ou datetime ISO completo; null limpa.
    function validarVenceEm(valor) {
        if (valor === undefined) return { ok: true, presente: false };
        if (valor === null || valor === '') {
            return { ok: true, presente: true, valor: null };
        }
        if (typeof valor !== 'string' || valor.length > 40) {
            return { ok: false };
        }
        const texto = valor.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
            const data = new Date(`${texto}T23:59:59-03:00`);
            if (Number.isNaN(data.getTime()) ||
                data.toISOString().slice(0, 10) <
                    texto) {
                return { ok: false };
            }
            return { ok: true, presente: true, valor: data };
        }
        const data = new Date(texto);
        if (Number.isNaN(data.getTime()) ||
            !/^\d{4}-\d{2}-\d{2}T/.test(texto)) {
            return { ok: false };
        }
        return { ok: true, presente: true, valor: data };
    }

    const CAMPOS_TAREFA = [
        'titulo', 'descricao', 'cliente_id', 'vence_em',
        'prioridade', 'status'
    ];

    function validarTarefa(corpo, parcial) {
        if (!corpoValido(corpo) ||
            camposDesconhecidos(corpo, CAMPOS_TAREFA).length > 0) {
            return {
                erro: 'Envie somente titulo, descricao, ' +
                    'cliente_id, vence_em, prioridade e status.'
            };
        }
        const valor = {};
        if (!parcial || corpo.titulo !== undefined) {
            const titulo = textoObrigatorio(corpo.titulo, 160);
            if (!titulo) {
                return {
                    erro: 'Informe o título da tarefa ' +
                        '(até 160 caracteres).'
                };
            }
            valor.titulo = titulo;
        }
        if (corpo.descricao !== undefined) {
            const descricao = textoOpcional(corpo.descricao, 1000);
            if (!descricao.ok) {
                return {
                    erro: 'Informe a descrição com até ' +
                        '1000 caracteres.'
                };
            }
            valor.descricao = descricao.valor;
        }
        if (corpo.cliente_id !== undefined) {
            if (corpo.cliente_id === null) {
                valor.cliente_id = null;
            } else {
                const clienteId = idValido(corpo.cliente_id);
                if (!clienteId) {
                    return { erro: 'Informe cliente_id válido.' };
                }
                valor.cliente_id = clienteId;
            }
        }
        const vence = validarVenceEm(corpo.vence_em);
        if (!vence.ok) {
            return {
                erro: 'Informe vence_em como AAAA-MM-DD ou ' +
                    'data/hora ISO, ou null.'
            };
        }
        if (vence.presente) valor.vence_em = vence.valor;
        if (corpo.prioridade !== undefined) {
            if (!PRIORIDADES.includes(corpo.prioridade)) {
                return {
                    erro: 'prioridade deve ser baixa, media ' +
                        'ou alta.'
                };
            }
            valor.prioridade = corpo.prioridade;
        }
        if (corpo.status !== undefined) {
            if (!['aberta', 'concluida'].includes(corpo.status)) {
                return {
                    erro: 'status deve ser aberta ou concluida.'
                };
            }
            valor.status = corpo.status;
        }
        if (parcial && Object.keys(valor).length === 0) {
            return { erro: 'Informe ao menos um campo da tarefa.' };
        }
        return { valor };
    }

    const SQL_TAREFA = `
        SELECT t.*, c.full_name AS cliente_nome
          FROM crm_tarefas t
          LEFT JOIN customers c ON c.id = t.customer_id`;

    router.get('/tarefas', async (req, res) => {
        const status = req.query.status || 'aberta';
        const clienteId = req.query.cliente_id === undefined
            ? null : idValido(req.query.cliente_id);
        const paginacao = analisarPaginacao(req.query, {
            padrao: 50, maximo: 100
        });
        if (!['aberta', 'concluida', 'todas'].includes(status) ||
            (req.query.cliente_id !== undefined && !clienteId) ||
            paginacao.erro) {
            return res.status(400).json({
                mensagem: paginacao.erro ||
                    'Filtro inválido: status é aberta, ' +
                    'concluida ou todas.'
            });
        }
        try {
            const r = await pool.query(
                `${SQL_TAREFA}
                  WHERE ($1::text = 'todas' OR t.status = $1)
                    AND ($2::bigint IS NULL
                         OR t.customer_id = $2)
                  ORDER BY (t.status = 'aberta') DESC,
                           t.vence_em ASC NULLS LAST,
                           t.created_at DESC, t.id DESC
                  LIMIT $3 OFFSET $4`,
                [status, clienteId, paginacao.limite,
                    paginacao.deslocamento]
            );
            const total = await pool.query(
                `SELECT COUNT(*)::int AS total FROM crm_tarefas t
                  WHERE ($1::text = 'todas' OR t.status = $1)
                    AND ($2::bigint IS NULL
                         OR t.customer_id = $2)`,
                [status, clienteId]
            );
            return res.status(200).json({
                tarefas: r.rows.map(formatarTarefa),
                paginacao: montarPaginacao(paginacao,
                    numero((total.rows[0] || {}).total))
            });
        } catch (erro) {
            return erro500(res, 'ao listar tarefas do CRM', erro,
                'Não foi possível listar as tarefas.');
        }
    });

    async function criarTarefa(req, res, clienteIdDaRota) {
        const corpo = { ...(req.body || {}) };
        if (clienteIdDaRota) corpo.cliente_id = clienteIdDaRota;
        const validado = validarTarefa(corpo, false);
        if (validado.erro) {
            return res.status(400).json({ mensagem: validado.erro });
        }
        const v = validado.valor;
        try {
            if (v.cliente_id &&
                !(await clienteExiste(v.cliente_id))) {
                return res.status(404).json({
                    mensagem: 'Cliente não encontrado.'
                });
            }
            const status = v.status || 'aberta';
            const r = await pool.query(
                `INSERT INTO crm_tarefas
                    (customer_id, titulo, descricao, prioridade,
                     status, vence_em, concluida_em, autor_id)
                 VALUES ($1, $2, $3, $4, $5, $6,
                         CASE WHEN $5 = 'concluida'
                              THEN NOW() END, $7)
                 RETURNING *`,
                [v.cliente_id ?? null, v.titulo,
                    v.descricao ?? null, v.prioridade || 'media',
                    status, v.vence_em ?? null, req.cliente.id]
            );
            await auditar(req, 'crm_tarefa_criada', 'crm_tarefa',
                r.rows[0].id, {
                    cliente_id: v.cliente_id ?? null,
                    prioridade: v.prioridade || 'media'
                });
            return res.status(201).json({
                mensagem: 'Tarefa criada.',
                tarefa: formatarTarefa(r.rows[0])
            });
        } catch (erro) {
            return erro500(res, 'ao criar tarefa do CRM', erro,
                'Não foi possível criar a tarefa.');
        }
    }

    router.post('/tarefas', verificarOrigem,
        (req, res) => criarTarefa(req, res, null));
    router.post('/clientes/:id/tarefas', verificarOrigem,
        (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Cliente não encontrado.'
                });
            }
            return criarTarefa(req, res, id);
        });

    router.patch('/tarefas/:id', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            const validado = validarTarefa(req.body, true);
            if (!id || validado.erro) {
                return res.status(400).json({
                    mensagem: validado.erro || 'Tarefa inválida.'
                });
            }
            const v = validado.valor;
            try {
                const atual = await pool.query(
                    `SELECT * FROM crm_tarefas WHERE id = $1`,
                    [id]
                );
                if (atual.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Tarefa não encontrada.'
                    });
                }
                const a = atual.rows[0];
                const clienteId = v.cliente_id !== undefined
                    ? v.cliente_id : a.customer_id;
                if (clienteId &&
                    !(await clienteExiste(clienteId))) {
                    return res.status(404).json({
                        mensagem: 'Cliente não encontrado.'
                    });
                }
                const status = v.status ?? a.status;
                const r = await pool.query(
                    `UPDATE crm_tarefas
                        SET customer_id = $2, titulo = $3,
                            descricao = $4, prioridade = $5,
                            status = $6, vence_em = $7,
                            concluida_em = CASE
                                WHEN $6 = 'concluida'
                                     AND status <> 'concluida'
                                    THEN NOW()
                                WHEN $6 = 'aberta' THEN NULL
                                ELSE concluida_em END,
                            updated_at = NOW()
                      WHERE id = $1
                      RETURNING *`,
                    [id, clienteId ?? null,
                        v.titulo ?? a.titulo,
                        v.descricao !== undefined
                            ? v.descricao : a.descricao,
                        v.prioridade ?? a.prioridade,
                        status,
                        v.vence_em !== undefined
                            ? v.vence_em : a.vence_em]
                );
                await auditar(req, 'crm_tarefa_editada',
                    'crm_tarefa', id, {
                        campos: Object.keys(v),
                        status
                    });
                return res.status(200).json({
                    mensagem: 'Tarefa atualizada.',
                    tarefa: formatarTarefa(r.rows[0])
                });
            } catch (erro) {
                return erro500(res, 'ao editar tarefa do CRM',
                    erro, 'Não foi possível editar a tarefa.');
            }
        });

    router.delete('/tarefas/:id', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Tarefa não encontrada.'
                });
            }
            try {
                const r = await pool.query(
                    `DELETE FROM crm_tarefas WHERE id = $1
                      RETURNING id`,
                    [id]
                );
                if (r.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Tarefa não encontrada.'
                    });
                }
                await auditar(req, 'crm_tarefa_excluida',
                    'crm_tarefa', id, {});
                return res.status(200).json({
                    mensagem: 'Tarefa excluída.'
                });
            } catch (erro) {
                return erro500(res, 'ao excluir tarefa do CRM',
                    erro, 'Não foi possível excluir a tarefa.');
            }
        });

    // ---------- campanhas (só preparar, nunca enviar) ----------
    router.get('/campanhas', async (req, res) => {
        try {
            const r = await pool.query(
                `SELECT * FROM crm_campanhas
                  ORDER BY created_at DESC, id DESC LIMIT 100`
            );
            return res.status(200).json({
                campanhas: r.rows.map(formatarCampanha),
                aviso: 'Campanha preparada não é enviada ' +
                    'automaticamente.'
            });
        } catch (erro) {
            return erro500(res, 'ao listar campanhas do CRM', erro,
                'Não foi possível listar as campanhas.');
        }
    });

    router.get('/campanhas/:id', async (req, res) => {
        const id = idValido(req.params.id);
        if (!id) {
            return res.status(404).json({
                mensagem: 'Campanha não encontrada.'
            });
        }
        try {
            const campanha = await pool.query(
                `SELECT * FROM crm_campanhas WHERE id = $1`,
                [id]
            );
            if (campanha.rows.length === 0) {
                return res.status(404).json({
                    mensagem: 'Campanha não encontrada.'
                });
            }
            const destinatarios = await pool.query(
                `SELECT d.customer_id, d.canal, d.optin_em,
                        c.full_name, c.email, c.whatsapp,
                        c.ofertas_email, c.ofertas_whatsapp
                   FROM crm_campanha_destinatarios d
                   JOIN customers c ON c.id = d.customer_id
                  WHERE d.campanha_id = $1
                  ORDER BY c.full_name ASC LIMIT 1000`,
                [id]
            );
            const canal = campanha.rows[0].canal;
            return res.status(200).json({
                campanha: formatarCampanha(campanha.rows[0]),
                destinatarios: destinatarios.rows.map(d => ({
                    cliente_id: d.customer_id,
                    nome: d.full_name,
                    email: d.email,
                    whatsapp: d.whatsapp,
                    optin_em: d.optin_em ?? null,
                    // Opt-in pode ter sido desligado depois da
                    // preparação: a tela mostra o estado atual.
                    optin_atual: canal === 'email'
                        ? d.ofertas_email === true
                        : d.ofertas_whatsapp === true
                })),
                aviso: 'Nenhuma mensagem foi enviada. Confira ' +
                    'o opt-in atual antes de qualquer envio.'
            });
        } catch (erro) {
            return erro500(res, 'ao detalhar campanha do CRM',
                erro, 'Não foi possível carregar a campanha.');
        }
    });

    // POST /campanhas/preparar
    // { nome, canal, segmento?, etiqueta_id?, cliente_ids?,
    //   titulo?, mensagem? }
    // Destinatário = cliente ativo, não anonimizado, que bate o
    // filtro E ligou o opt-in do canal. Quem bate o filtro sem
    // opt-in é contado em excluidos_sem_optin e NÃO entra.
    router.post('/campanhas/preparar', verificarOrigem,
        async (req, res) => {
            const corpo = req.body;
            const permitidos = [
                'nome', 'canal', 'segmento', 'etiqueta_id',
                'cliente_ids', 'titulo', 'mensagem'
            ];
            if (!corpoValido(corpo) ||
                camposDesconhecidos(corpo, permitidos).length > 0) {
                return res.status(400).json({
                    mensagem: 'Envie somente nome, canal, ' +
                        'segmento, etiqueta_id, cliente_ids, ' +
                        'titulo e mensagem.'
                });
            }
            const nome = textoObrigatorio(corpo.nome, 120);
            const titulo = textoOpcional(corpo.titulo, 160);
            const mensagem = textoOpcional(corpo.mensagem, 2000);
            const segmento = corpo.segmento ?? null;
            const etiquetaId = corpo.etiqueta_id === undefined ||
                corpo.etiqueta_id === null
                ? null : idValido(corpo.etiqueta_id);
            let clienteIds = null;
            if (corpo.cliente_ids !== undefined) {
                if (!Array.isArray(corpo.cliente_ids) ||
                    corpo.cliente_ids.length === 0 ||
                    corpo.cliente_ids.length > 500 ||
                    corpo.cliente_ids.some(
                        item => !idValido(item))) {
                    return res.status(400).json({
                        mensagem: 'Informe cliente_ids como ' +
                            'lista de até 500 ids válidos.'
                    });
                }
                clienteIds = [...new Set(
                    corpo.cliente_ids.map(item => idValido(item)))];
            }
            if (!nome || !CANAIS.includes(corpo.canal) ||
                !titulo.ok || !mensagem.ok ||
                (segmento && !SEGMENTOS.includes(segmento)) ||
                (corpo.etiqueta_id != null && !etiquetaId) ||
                (clienteIds && (segmento || etiquetaId))) {
                return res.status(400).json({
                    mensagem: 'Informe nome e canal (email ou ' +
                        'whatsapp) válidos; cliente_ids não ' +
                        'combina com segmento/etiqueta_id.'
                });
            }
            const canal = corpo.canal;
            const colunaOptin = canal === 'email'
                ? 'ofertas_email' : 'ofertas_whatsapp';
            let client;
            let transacao = false;
            try {
                const candidatos = await pool.query(
                    `${SQL_BASE_CLIENTES}
                     SELECT id, ${colunaOptin} AS optin,
                            preferencias_comunicacao_atualizadas_em
                                AS optin_em
                       FROM clientes_crm
                      WHERE ativo = TRUE
                        AND ${condicaoSegmento('$1')}
                        AND ($2::bigint IS NULL OR EXISTS (
                                SELECT 1
                                  FROM crm_cliente_etiquetas ce
                                 WHERE ce.customer_id =
                                       clientes_crm.id
                                   AND ce.etiqueta_id = $2))
                        AND ($3::bigint[] IS NULL
                             OR id = ANY($3))`,
                    [segmento, etiquetaId, clienteIds]
                );
                const destinatarios = candidatos.rows
                    .filter(linha => linha.optin === true);
                const excluidos = candidatos.rows.length -
                    destinatarios.length;

                client = await pool.connect();
                await client.query('BEGIN');
                transacao = true;
                const campanha = await client.query(
                    `INSERT INTO crm_campanhas
                        (nome, canal, segmento, etiqueta_id,
                         titulo, mensagem, status,
                         total_destinatarios, created_by)
                     VALUES ($1, $2, $3, $4, $5, $6, 'preparada',
                             $7, $8)
                     RETURNING *`,
                    [nome, canal, segmento, etiquetaId,
                        titulo.valor, mensagem.valor,
                        destinatarios.length, req.cliente.id]
                );
                const campanhaId = campanha.rows[0].id;
                for (const destinatario of destinatarios) {
                    await client.query(
                        `INSERT INTO crm_campanha_destinatarios
                            (campanha_id, customer_id, canal,
                             optin_em)
                         VALUES ($1, $2, $3, $4)
                         ON CONFLICT (campanha_id, customer_id)
                         DO NOTHING`,
                        [campanhaId, destinatario.id, canal,
                            destinatario.optin_em ?? null]
                    );
                }
                await client.query('COMMIT');
                transacao = false;

                await auditar(req, 'crm_campanha_preparada',
                    'crm_campanha', campanhaId, {
                        canal,
                        segmento: segmento || 'todos',
                        total_destinatarios: destinatarios.length,
                        excluidos_sem_optin: excluidos
                    });
                return res.status(201).json({
                    mensagem: 'Campanha preparada. Nenhuma ' +
                        'mensagem foi enviada.',
                    campanha: formatarCampanha(campanha.rows[0]),
                    total_destinatarios: destinatarios.length,
                    excluidos_sem_optin: excluidos,
                    enviada: false
                });
            } catch (erro) {
                if (client && transacao) {
                    try {
                        await client.query('ROLLBACK');
                    } catch { /* mantém o erro original */ }
                }
                return erro500(res, 'ao preparar campanha do CRM',
                    erro, 'Não foi possível preparar a campanha.');
            } finally {
                if (client) client.release();
            }
        });

    router.delete('/campanhas/:id', verificarOrigem,
        async (req, res) => {
            const id = idValido(req.params.id);
            if (!id) {
                return res.status(404).json({
                    mensagem: 'Campanha não encontrada.'
                });
            }
            try {
                const r = await pool.query(
                    `DELETE FROM crm_campanhas
                      WHERE id = $1 AND status = 'preparada'
                      RETURNING id`,
                    [id]
                );
                if (r.rows.length === 0) {
                    return res.status(404).json({
                        mensagem: 'Campanha preparada não ' +
                            'encontrada.'
                    });
                }
                await auditar(req, 'crm_campanha_excluida',
                    'crm_campanha', id, {});
                return res.status(200).json({
                    mensagem: 'Campanha preparada excluída. ' +
                        'Nada tinha sido enviado.'
                });
            } catch (erro) {
                return erro500(res, 'ao excluir campanha do CRM',
                    erro, 'Não foi possível excluir a campanha.');
            }
        });

    return router;
}

module.exports = {
    criarRotasAnalytics,
    criarRotasCrm,
    validarEventoAnalytics,
    sessaoAnalyticsValida,
    origemDoReferrer,
    ETAPAS_FUNIL,
    SEGMENTOS
};
