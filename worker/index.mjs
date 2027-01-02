// Entrada do Cloudflare Worker da Dengo de Pata (só a API).
// Reaproveita o Express inteiro (backend/app.js) via adaptador;
// o banco continua o mesmo Neon, pelo driver serverless (Pool
// compatível com o pg, inclusive connect()/transações).
import { Pool, neon } from '@neondatabase/serverless';
import adaptador from './adaptador.js';
import appBackend from '../backend/app.js';
import configuracaoProducao from '../backend/utils/configuracao-producao.js';
import whatsappUtil from '../backend/utils/whatsapp.js';
import migrarCpfs from '../backend/utils/migrar-cpfs.js';
const { despachar } = adaptador;
// O backend é carregado só depois de copiar env -> process.env,
// porque backend/config.js lê APP_URL/origens na importação.
let backend = null;
function carregarBackend() {
    if (!backend) {
        backend = {
            criarApp: appBackend.criarApp,
            validarConfiguracaoProducao:
                configuracaoProducao.validarConfiguracaoProducao,
            processarWhatsapp: whatsappUtil.processarWhatsapp,
            migrarCpfsAntigos: migrarCpfs.migrarCpfsAntigos
        };
    }
    return backend;
}

let app = null;
let pool = null;
let assinaturaEnv = '';

function preparar(env) {
    // Segredos/variáveis do Worker viram process.env, que é onde
    // o backend já lê tudo (config, e-mail, WhatsApp, frete).
    for (const [nome, valor] of Object.entries(env)) {
        if (typeof valor === 'string') process.env[nome] = valor;
    }
    const assinatura = process.env.DATABASE_URL || '';
    if (app && assinatura === assinaturaEnv) return app;

    // Mesma conferência fail-closed do server.js: sem DATABASE_URL
    // com SSL, CPF_HMAC_KEY e APP_URL https, não sobe degradado.
    const { criarApp, validarConfiguracaoProducao,
        migrarCpfsAntigos } = carregarBackend();
    const conferencia = validarConfiguracaoProducao();
    conferencia.avisos.forEach(a => console.warn(a));
    if (conferencia.erros.length) {
        throw new Error('Configuração de produção inválida: ' +
            conferencia.erros.join('; '));
    }
    const poolTransacoes = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
    });
    poolTransacoes.on('error', erro =>
        console.error('Erro no pool Neon:', erro.message));
    /* Consulta comum vai pelo caminho HTTP do Neon, bem mais
       rápido que abrir conexão WebSocket a cada visita.
       Transação (pool.connect) continua no Pool. */
    const sqlHttp = neon(process.env.DATABASE_URL,
        { fullResults: true });
    const converterParametro = valor => {
        if (Array.isArray(valor)) {
            return '{' + valor.map(item =>
                '"' + String(item).replace(/["\\]/g, '\\$&') + '"'
            ).join(',') + '}';
        }
        if (valor instanceof Date) return valor.toISOString();
        return valor;
    };
    pool = {
        query: (texto, parametros) => sqlHttp.query(
            texto, (parametros || []).map(converterParametro)),
        connect: () => poolTransacoes.connect(),
        on: () => {},
        end: () => poolTransacoes.end()
    };
    app = criarApp({ pool });
    assinaturaEnv = assinatura;
    // Migração de CPFs antigos: idempotente, em segundo plano.
    migrarCpfsAntigos(pool).catch(() => {});
    return app;
}


// Listas públicas (serviços, veterinários, produtos e
// identidade) mudam pouco e são as mais pedidas: ficam
// guardadas por 60 segundos no Worker. Se o banco falhar
// numa renovação, a cópia guardada responde em vez de erro.
const ROTAS_PUBLICAS_CACHE = new Set([
    '/api/servicos',
    '/api/veterinarios',
    '/api/produtos',
    '/api/loja/identidade'
]);
const cachePublico = new Map();

async function despacharComCache(app, request, url) {
    if (request.method !== 'GET' ||
        !ROTAS_PUBLICAS_CACHE.has(url.pathname)) {
        return despachar(app, request);
    }
    const guardado = cachePublico.get(url.pathname);
    if (guardado && guardado.expira > Date.now()) {
        return new Response(guardado.corpo, {
            status: 200, headers: guardado.headers
        });
    }
    try {
        const resposta = await despachar(app, request);
        if (resposta.status === 200) {
            const corpo = await resposta.arrayBuffer();
            const headers = new Headers(resposta.headers);
            headers.set('Cache-Control', 'public, max-age=60');
            headers.delete('set-cookie');
            cachePublico.set(url.pathname, {
                corpo, headers,
                expira: Date.now() + 60000
            });
            return new Response(corpo, { status: 200, headers });
        }
        if (resposta.status >= 500 && guardado) {
            return new Response(guardado.corpo, {
                status: 200, headers: guardado.headers
            });
        }
        return resposta;
    } catch (erro) {
        if (guardado) {
            return new Response(guardado.corpo, {
                status: 200, headers: guardado.headers
            });
        }
        throw erro;
    }
}

export default {
    async fetch(request, env) {
        try {
            const url = new URL(request.url);
            if (url.pathname.startsWith('/img/') ||
                url.pathname.startsWith('/videos/')) {
                return fetch('https://landing-pet-kappa.vercel.app' +
                    url.pathname);
            }
            return await despacharComCache(preparar(env), request, url);
        } catch (erro) {
            console.error('Erro no Worker:', erro.message);
            return new Response(JSON.stringify({
                mensagem: 'Ocorreu um erro no servidor. ' +
                    'Tente novamente.'
            }), { status: 500,
                headers: { 'Content-Type': 'application/json' } });
        }
    },
    // Substitui o setInterval do server.js (Worker não tem
    // processo contínuo): Cron Trigger a cada minuto processa a
    // fila do WhatsApp, igual ao scheduler atual.
    async scheduled(evento, env, ctx) {
        preparar(env);
        ctx.waitUntil(carregarBackend().processarWhatsapp(pool, {})
            .catch(erro => console.error(
                'Erro no cron WhatsApp:', erro.message)));
    }
};
