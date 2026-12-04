// Importa o Express
const express = require('express');

// Importa o CORS
const cors = require('cors');

// Cria a aplicação
const app = express();

// Permite a comunicação entre o site e a API
app.use(cors());

// Define a porta do servidor
const PORT = 3000;

// Permite receber dados em formato JSON
app.use(express.json());

// Rota inicial
app.get('/', (req, res) => {
    res.send('API da Dengo de Pata funcionando!');
});

// Rota para receber os dados da newsletter
app.post('/api/newsletter', (req, res) => {
    const { nome, email, whatsapp, preferencia } = req.body;

    console.log('Novo cadastro recebido:');
    console.log({ nome, email, whatsapp, preferencia });

    res.status(200).json({
        mensagem: 'Cadastro recebido com sucesso!'
    });
});

// Inicia o servidor
app.listen(PORT, () => {
    console.log(`Servidor rodando em http://localhost:${PORT}`);
});