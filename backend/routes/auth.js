// Importa as ferramentas necessárias
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../database');
const { rateLimit } = require('express-rate-limit');

// Cria um conjunto de rotas para autenticação
const router = express.Router();
// Limita tentativas de cadastro para evitar abusos
const limitarCadastro = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
        mensagem: 'Muitas tentativas de cadastro. Aguarde uma hora.'
    }
});

// Limita tentativas de login para proteger as contas
const limitarLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
        mensagem: 'Muitas tentativas de login. Aguarde 15 minutos.'
    }
});

// Verifica a origem das requisições que alteram dados.
function verificarOrigem(req, res, next) {
    // Lista os endereços autorizados a acessar as rotas protegidas.
    const origensPermitidas = [
        'https://landing-pet-kappa.vercel.app',
        'https://lbdantas-creator.github.io',
        'http://127.0.0.1:5500',
        'http://localhost:5500'
    ];

    // Identifica de onde veio a requisição.
    const origem = req.get('Origin');

    // Bloqueia qualquer origem que não esteja na lista.
    if (!origensPermitidas.includes(origem)) {
        return res.status(403).json({
            mensagem: 'Origem da requisição não autorizada.'
        });
    }

    // Permite que a requisição continue.
    next();
}

// Define a duração da sessão: 7 dias
const DURACAO_SESSAO = 7 * 24 * 60 * 60 * 1000;

// Nome do cookie de autenticação
const NOME_COOKIE = 'dengo_session';
const EM_PRODUCAO = process.env.NODE_ENV === 'production';

const configuracaoCookie = {
    httpOnly: true,
    secure: EM_PRODUCAO,
    sameSite: EM_PRODUCAO ? 'none' : 'lax',
    path: '/',
    maxAge: DURACAO_SESSAO
};

// Configura o cookie de autenticação
// Lê o cookie enviado pelo navegador
function obterToken(req) {
    const cookies = req.headers.cookie || '';

    const cookie = cookies
        .split(';')
        .map(item => item.trim())
        .find(item => item.startsWith(`${NOME_COOKIE}=`));

    return cookie ? cookie.substring(NOME_COOKIE.length + 1) : null;
}

// Gera o hash do token antes de armazená-lo no banco
function gerarHashToken(token) {
    return crypto
        .createHash('sha256')
        .update(token)
        .digest('hex');
}

// Cria uma sessão para o cliente dentro da transação
async function criarSessao(clienteId, client = pool) {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = gerarHashToken(token);
    const expiracao = new Date(Date.now() + DURACAO_SESSAO);

    await client.query(
        `INSERT INTO customer_sessions
            (customer_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [clienteId, tokenHash, expiracao]
    );

    return token;
}

// Middleware que verifica se o cliente está autenticado
async function exigirAutenticacao(req, res, next) {
    try {
        const token = obterToken(req);

        if (!token) {
            return res.status(401).json({
                mensagem: 'Faça login para continuar.'
            });
        }

        const tokenHash = gerarHashToken(token);

        const resultado = await pool.query(
            `SELECT
                customers.id,
                customers.full_name,
                customers.email,
                customers.whatsapp
             FROM customer_sessions
             INNER JOIN customers
                ON customers.id = customer_sessions.customer_id
             WHERE customer_sessions.token_hash = $1
               AND customer_sessions.expires_at > NOW()`,
            [tokenHash]
        );

        if (resultado.rows.length === 0) {
            return res.status(401).json({
                mensagem: 'Sua sessão expirou. Faça login novamente.'
            });
        }

        req.cliente = resultado.rows[0];

        next();

    } catch (erro) {
        console.error('Erro ao verificar autenticação:', erro.message);

        return res.status(500).json({
            mensagem: 'Não foi possível verificar sua sessão.'
        });
    }
}

// CADASTRO DE CLIENTE
// Verifica se o CPF possui 11 números e dígitos verificadores válidos.
function cpfValido(cpf) {

    // Remove qualquer caractere que não seja número.
    const numeros = cpf.replace(/\D/g, '');

    // Rejeita CPFs com tamanho incorreto ou todos os números iguais.
    if (!/^\d{11}$/.test(numeros) || /^(\d)\1{10}$/.test(numeros)) {
        return false;
    }

    // Calcula o primeiro dígito verificador.
    let soma = 0;

    for (let i = 0; i < 9; i++) {
        soma += Number(numeros[i]) * (10 - i);
    }

    let primeiroDigito = (soma * 10) % 11;

    if (primeiroDigito === 10) {
        primeiroDigito = 0;
    }

    if (primeiroDigito !== Number(numeros[9])) {
        return false;
    }

    // Calcula o segundo dígito verificador.
    soma = 0;

    for (let i = 0; i < 10; i++) {
        soma += Number(numeros[i]) * (11 - i);
    }

    let segundoDigito = (soma * 10) % 11;

    if (segundoDigito === 10) {
        segundoDigito = 0;
    }

    return segundoDigito === Number(numeros[10]);
}
router.post('/register', verificarOrigem, limitarCadastro, async (req, res) => {
    let client;
    let transacaoIniciada = false;

    try {
        // Recebe os dados enviados pelo formulário de cadastro.
        const { nome, cpf, email, whatsapp, senha } = req.body;

        if (
            typeof nome !== 'string' ||
            typeof cpf !== 'string' ||
            typeof email !== 'string' ||
            typeof whatsapp !== 'string' ||
            typeof senha !== 'string'
        ) {
            return res.status(400).json({
                mensagem: 'Preencha todos os campos corretamente.'
            });
        }

        // Limpa e padroniza os dados recebidos do formulário.
        const nomeLimpo = nome.trim();
        const cpfLimpo = cpf.replace(/\D/g, '');
        const emailLimpo = email.trim().toLowerCase();
        const whatsappLimpo = whatsapp.trim();

        if (
            !nomeLimpo ||
            !cpfLimpo ||
            !cpfValido(cpfLimpo) ||
            nomeLimpo.length > 100 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLimpo) ||
            emailLimpo.length > 254 ||
            whatsappLimpo.length < 8 ||
            whatsappLimpo.length > 30 ||
            senha.length < 8 ||
            senha.length > 72
        ) {
            return res.status(400).json({
                mensagem: 'Confira os dados e a senha informados.'
            });
        }

        const senhaHash = await bcrypt.hash(senha, 12);

        // Reserva uma conexão exclusiva para a transação
        client = await pool.connect();

        // Inicia a transação no banco de dados
        await client.query('BEGIN');
        transacaoIniciada = true;

        // Cadastra o cliente, incluindo seu CPF.
        const resultado = await client.query(
            `INSERT INTO customers
                (full_name, cpf, email, password_hash, whatsapp)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, full_name, email, whatsapp`,
            [nomeLimpo, cpfLimpo, emailLimpo, senhaHash, whatsappLimpo]
        );

        const cliente = resultado.rows[0];

        // Cria a sessão usando a mesma conexão
        const token = await criarSessao(cliente.id, client);

        // Confirma as duas operações no banco
        await client.query('COMMIT');
        transacaoIniciada = false;

        // Só envia o cookie depois que a transação for confirmada
        res.cookie(NOME_COOKIE, token, configuracaoCookie);

        return res.status(201).json({
            mensagem: 'Cadastro realizado com sucesso!',
            cliente
        });

    } catch (erro) {
        // Desfaz o cadastro e a sessão se alguma etapa falhar
        if (client && transacaoIniciada) {
            try {
                await client.query('ROLLBACK');
            } catch (erroRollback) {
                console.error('Erro ao desfazer cadastro:', erroRollback.message);
            }
        }

        // Identifica se o cadastro foi impedido por um dado duplicado.
        if (erro.code === '23505') {

            // Informa quando o CPF já pertence a outra conta.
            if (erro.constraint === 'customers_cpf_unique') {
                return res.status(409).json({
                    mensagem: 'Este CPF já possui uma conta.'
                });
            }

            // Informa quando o e-mail já está cadastrado.
            return res.status(409).json({
                mensagem: 'Este e-mail já possui uma conta.'
            });
        }

        console.error('Erro no cadastro:', erro.message);

        return res.status(500).json({
            mensagem: 'Não foi possível realizar o cadastro.'
        });

    } finally {
        // Devolve a conexão ao conjunto de conexões disponíveis
        if (client) {
            client.release();
        }
    }
});

// LOGIN DO CLIENTE
router.post('/login', verificarOrigem, limitarLogin, async (req, res) => {
    try {
        const { email, senha } = req.body;

        if (
            typeof email !== 'string' ||
            typeof senha !== 'string' ||
            email.length > 254 ||
            senha.length > 72
        ) {
            return res.status(400).json({
                mensagem: 'Informe um e-mail e uma senha válidos.'
            });
        }

        const emailLimpo = email.trim().toLowerCase();

        const resultado = await pool.query(
            `SELECT id, full_name, email, whatsapp, password_hash
             FROM customers
             WHERE LOWER(email) = $1`,
            [emailLimpo]
        );

        if (resultado.rows.length === 0) {
            return res.status(401).json({
                mensagem: 'E-mail ou senha incorretos.'
            });
        }

        const cliente = resultado.rows[0];

        const senhaCorreta = await bcrypt.compare(
            senha,
            cliente.password_hash
        );

        if (!senhaCorreta) {
            return res.status(401).json({
                mensagem: 'E-mail ou senha incorretos.'
            });
        }

        const token = await criarSessao(cliente.id);
        res.cookie(NOME_COOKIE, token, configuracaoCookie);

        delete cliente.password_hash;

        return res.status(200).json({
            mensagem: 'Login realizado com sucesso!',
            cliente
        });

    } catch (erro) {
        console.error('Erro no login:', erro.message);

        return res.status(500).json({
            mensagem: 'Não foi possível realizar o login.'
        });
    }
});

// CONSULTA DA CONTA AUTENTICADA
router.get('/me', exigirAutenticacao, async (req, res) => {
    return res.status(200).json({
        cliente: req.cliente
    });
});

// ENCERRAMENTO DA SESSÃO
router.post('/logout', verificarOrigem, async (req, res) => {
    try {
        const token = obterToken(req);

        // Remove a sessão do cliente no banco de dados
        if (token) {
            const tokenHash = gerarHashToken(token);

            await pool.query(
                `DELETE FROM customer_sessions
                 WHERE token_hash = $1`,
                [tokenHash]
            );
        }

        // Remove o cookie de autenticação do navegador
        res.clearCookie(NOME_COOKIE, {
            httpOnly: true,
            secure: EM_PRODUCAO,
            sameSite: EM_PRODUCAO ? 'none' : 'lax',
            path: '/'
        });

        return res.status(200).json({
            mensagem: 'Logout realizado com sucesso!'
        });

    } catch (erro) {
        console.error('Erro no logout:', erro.message);

        return res.status(500).json({
            mensagem: 'Não foi possível encerrar a sessão.'
        });
    }
});

// Disponibiliza as rotas e o middleware para o servidor principal
module.exports = {
    router,
    exigirAutenticacao
};
