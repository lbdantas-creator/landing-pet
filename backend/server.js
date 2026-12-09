
// Importa o Express, ferramenta que facilita a criação do servidor e das rotas da nossa API
const express = require('express');

// Importa o CORS, que permite que o site e o backend se comuniquem mesmo em endereços diferentes
const cors = require('cors');

// Importa o Helmet, que adiciona cabeçalhos HTTP para melhorar a segurança do servidor
const helmet = require('helmet');

// Importa o limitador de requisições, que ajuda a reduzir tentativas excessivas de cadastro
const { rateLimit } = require('express-rate-limit');

// Importa a conexão com o PostgreSQL
const pool = require('./database');
const { router: authRouter } = require('./routes/auth');

// Cria o servidor da nossa aplicação
const app = express();

// Informa ao Express que a aplicação está atrás de um proxy, como o do Render
app.set('trust proxy', 1);

// Desativa a identificação da tecnologia utilizada pelo servidor
app.disable('x-powered-by');

// Adiciona cabeçalhos HTTP de segurança
app.use(helmet());

// Permite solicitações do site oficial e dos endereços locais de desenvolvimento.
app.use(cors({
    origin: [
        'https://landing-pet-kappa.vercel.app',
        'https://lbdantas-creator.github.io',
        'http://127.0.0.1:5500',
        'http://localhost:5500'
    ],
    credentials: true
}));
// Informa em qual porta o servidor ficará disponível
const PORT = process.env.PORT || 3000;

// Limita o tamanho dos dados JSON recebidos pelo servidor
app.use(express.json({ limit: '10kb' }));

// Conecta as rotas de cadastro, login e sessão dos clientes
app.use('/api/auth', authRouter);

// Cria um limitador para evitar excesso de tentativas de cadastro na newsletter
const limitarNewsletter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
        mensagem: 'Muitas tentativas de cadastro. Aguarde 15 minutos e tente novamente.'
    }
});

// Cria o endereço inicial da API, usado para verificar se o servidor está funcionando
app.get('/', (req, res) => {
    res.send('API da Dengo de Pata funcionando!');
});

// Cria um endereço para receber os dados preenchidos no formulário da newsletter
app.post('/api/newsletter', limitarNewsletter, async (req, res) => {

    // Verifica se os dados recebidos são um objeto válido
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({
            mensagem: 'Os dados enviados são inválidos.'
        });
    }

    // Separa os dados enviados pelo formulário
    const { nome, email, whatsapp, preferencia } = req.body;

    // Verifica se o nome e o e-mail foram preenchidos como textos
    if (typeof nome !== 'string' || typeof email !== 'string') {
        return res.status(400).json({
            mensagem: 'Nome e e-mail são obrigatórios e devem ser textos.'
        });
    }

    // Remove espaços desnecessários no início e no final dos dados
    const nomeLimpo = nome.trim();
    const emailLimpo = email.trim().toLowerCase();

    // Verifica se o nome e o e-mail não estão vazios
    if (!nomeLimpo || !emailLimpo) {
        return res.status(400).json({
            mensagem: 'Nome e e-mail são obrigatórios.'
        });
    }

    // Verifica o tamanho máximo permitido para o nome e o e-mail
    if (nomeLimpo.length > 100 || emailLimpo.length > 254) {
        return res.status(400).json({
            mensagem: 'O nome ou o e-mail ultrapassou o tamanho permitido.'
        });
    }

    // Verifica se o endereço de e-mail possui um formato válido
    const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLimpo);

    if (!emailValido) {
        return res.status(400).json({
            mensagem: 'Informe um endereço de e-mail válido.'
        });
    }

    // Verifica se o WhatsApp foi enviado como texto e respeita o tamanho permitido
    if (whatsapp !== undefined && whatsapp !== null &&
        (typeof whatsapp !== 'string' || whatsapp.trim().length > 30)) {
        return res.status(400).json({
            mensagem: 'O WhatsApp informado é inválido.'
        });
    }

    // Verifica se a preferência foi enviada como texto e respeita o tamanho permitido
    if (preferencia !== undefined && preferencia !== null &&
        (typeof preferencia !== 'string' || preferencia.trim().length > 50)) {
        return res.status(400).json({
            mensagem: 'A preferência informada é inválida.'
        });
    }

    try {
        // Envia os dados validados para a tabela newsletter no PostgreSQL
        await pool.query(
            `INSERT INTO newsletter (nome, email, whatsapp, preferencia)
             VALUES ($1, $2, $3, $4)`,
            [
                nomeLimpo,
                emailLimpo,
                typeof whatsapp === 'string' ? whatsapp.trim() : null,
                typeof preferencia === 'string' ? preferencia.trim() : null
            ]
        );

        // Informa ao site que o cadastro foi salvo com sucesso
        return res.status(201).json({
            mensagem: 'Cadastro realizado com sucesso!'
        });

    } catch (erro) {

        // Verifica se o erro aconteceu porque o e-mail já está cadastrado
        if (erro.code === '23505') {
            return res.status(409).json({
                mensagem: 'Este e-mail já está cadastrado na newsletter.'
            });
        }

        // Mostra o motivo do erro no terminal do servidor
        console.error('Erro ao salvar cadastro:', erro.message);

        // Informa ao site que ocorreu um erro no servidor
        return res.status(500).json({
            mensagem: 'Não foi possível realizar o cadastro. Tente novamente.'
        });
    }
});

// Inicia o servidor e permite que ele receba solicitações
app.listen(PORT, () => {
    console.log(`Servidor rodando na porta ${PORT}`);
});
