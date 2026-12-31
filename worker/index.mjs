// Entrada do Cloudflare Worker da Dengo de Pata (só a API).
// Reaproveita o Express inteiro (backend/app.js) via adaptador;
// o banco continua o mesmo Neon, pelo driver serverless (Pool
// compatível com o pg, inclusive connect()/transações).
import { Pool } from '@neondatabase/serverless';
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
    pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 5,
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 10000
    });
    pool.on('error', erro =>
        console.error('Erro no pool Neon:', erro.message));
    app = criarApp({ pool });
    assinaturaEnv = assinatura;
    // Migração de CPFs antigos: idempotente, em segundo plano.
    migrarCpfsAntigos(pool).catch(() => {});
    return app;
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
            return await despachar(preparar(env), request);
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
