
// Importa o Express, ferramenta que facilita a criação do servidor e das rotas da nossa API
const express = require('express');

// Importa o CORS, que permite que o site e o backend se comuniquem mesmo estando em endereços diferentes
const cors = require('cors');

// Importa a conexão com o PostgreSQL, permitindo que o servidor consulte e salve informações no banco de dados
const pool = require('./database');

// Cria o servidor da nossa aplicação
const app = express();

// Permite que o site envie solicitações para o nosso servidor
app.use(cors({
    origin: 'https://landing-pet-kappa.vercel.app'
}));

// Informa em qual porta o servidor ficará disponível
const PORT = process.env.PORT || 3000;

// Permite que o servidor receba e entenda informações enviadas no formato JSON
app.use(express.json());

// Cria o endereço inicial da API, que pode ser acessado pelo navegador para verificar se o servidor está funcionando
app.get('/', (req, res) => {
    res.send('API da Dengo de Pata funcionando!');
});



// Cria um endereço para receber os dados preenchidos no formulário da newsletter
app.post('/api/newsletter', async (req, res) => {

    // Separa os dados enviados pelo formulário
    const { nome, email, whatsapp, preferencia } = req.body || {};

    // Verifica se o nome e o e-mail foram preenchidos
    if (!nome || !email) {
        return res.status(400).json({
            mensagem: 'Nome e e-mail são obrigatórios.'
        });
    }

    // Verifica se o nome e o e-mail foram enviados como textos
    if (typeof nome !== 'string' || typeof email !== 'string') {
        return res.status(400).json({
            mensagem: 'Nome e e-mail devem ser informados corretamente.'
        });
    }

    // Verifica se o endereço de e-mail possui um formato válido
    const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

    if (!emailValido) {
        return res.status(400).json({
            mensagem: 'Informe um endereço de e-mail válido.'
        });
    }

    try {
        // Envia os dados validados para a tabela newsletter no PostgreSQL
        await pool.query(
            `INSERT INTO newsletter (nome, email, whatsapp, preferencia)
             VALUES ($1, $2, $3, $4)`,
            [
                nome.trim(),
                email.trim(),
                typeof whatsapp === 'string' ? whatsapp.trim() : null,
                typeof preferencia === 'string' ? preferencia.trim() : null
            ]
        );

        // Informa ao site que o cadastro foi salvo com sucesso
        res.status(201).json({
            mensagem: 'Cadastro realizado com sucesso!'
        });

    
    } catch (erro) {

        // Verifica se o erro aconteceu porque o e-mail já está cadastrado
        if (erro.code === '23505') {
            return res.status(409).json({
                mensagem: 'Este e-mail já está cadastrado na newsletter.'
            });
        }

        // Mostra no terminal o motivo caso aconteça outro problema
        console.error('Erro ao salvar cadastro:', erro.message);

        // Informa ao site que ocorreu um erro no servidor
        res.status(500).json({
            mensagem: 'Não foi possível realizar o cadastro. Tente novamente.'
        });
    }

});



// Liga o servidor e permite que ele comece a receber solicitações pela porta definida
app.listen(PORT, () => {
    console.log(`Servidor rodando em http://localhost:${PORT}`);
});
