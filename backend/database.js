
// ==========================================================
// 1. CARREGAMENTO DAS CONFIGURAÇÕES DE ACESSO
// ==========================================================

// Importa o módulo "path", que permite trabalhar com caminhos de arquivos
const path = require('path');

// Importa a biblioteca dotenv, responsável por ler arquivos de configuração
// e disponibilizar suas informações através de process.env.

// Primeiro, procura o arquivo .env.local na pasta principal do projeto.
// Esse arquivo contém a URL de conexão com o banco de dados hospedado no Neon.
require('dotenv').config({
    path: path.resolve(__dirname, '../.env.local')
});

// Depois, carrega o arquivo .env que fica dentro da pasta backend.
// Ele contém as informações necessárias para acessar o PostgreSQL instalado
// no computador, como endereço, porta, nome do banco, usuário e senha.
//
// O segundo dotenv não substitui variáveis que já foram carregadas.
// Assim, se DATABASE_URL já existir, ela será preservada.
require('dotenv').config();


// ==========================================================
// 2. IMPORTAÇÃO DA FERRAMENTA DE CONEXÃO COM O POSTGRESQL
// ==========================================================

// Importa a classe Pool da biblioteca pg.
//
// A biblioteca "pg" permite que o Node.js converse com bancos PostgreSQL.
//
// O Pool gerencia um conjunto de conexões com o banco de dados.
// Isso evita que seja necessário abrir uma nova conexão manualmente
// toda vez que a aplicação precisar consultar ou salvar informações.
const { Pool } = require('pg');


// ==========================================================
// 3. ESCOLHA DO BANCO DE DADOS
// ==========================================================

// Verifica se existe uma variável chamada DATABASE_URL.
//
// Quando essa variável existe, significa que temos disponível
// o endereço de conexão com o banco de dados hospedado no Neon.
//
// Quando ela não existe, o sistema utiliza as configurações DB_*
// do arquivo .env, permitindo continuar usando o PostgreSQL local.
const pool = process.env.DATABASE_URL

    // CONEXÃO COM O BANCO DE DADOS HOSPEDADO NO NEON
    ? new Pool({

        // Informa ao PostgreSQL o endereço completo de conexão
        // disponibilizado pelo Neon.
        connectionString: process.env.DATABASE_URL,

        // O Neon exige uma conexão protegida por SSL.
        // O SSL criptografa os dados transmitidos entre o backend
        // e o banco de dados, protegendo informações durante o envio.
        ssl: {
            // Exige que o certificado apresentado pelo servidor
            // seja validado. Isso ajuda a impedir conexões com
            // servidores que não possam comprovar sua identidade.
            rejectUnauthorized: true
        }
    })

    // CONEXÃO COM O POSTGRESQL INSTALADO NO COMPUTADOR
    : new Pool({

        // Endereço do computador onde o PostgreSQL está funcionando.
        host: process.env.DB_HOST,

        // Porta utilizada pelo PostgreSQL para receber conexões.
        port: process.env.DB_PORT,

        // Nome do banco de dados que será acessado.
        database: process.env.DB_NAME,

        // Nome do usuário autorizado a acessar o banco de dados.
        user: process.env.DB_USER,

        // Senha do usuário autorizado a acessar o banco de dados.
        password: process.env.DB_PASSWORD
    });


// ==========================================================
// 4. DISPONIBILIZAÇÃO DA CONEXÃO PARA O RESTANTE DO BACKEND
// ==========================================================

// Exporta o conjunto de conexões para que outros arquivos
// possam utilizar o banco de dados.
//
// Por exemplo, o arquivo server.js importa este pool para executar
// comandos SQL, como INSERT, SELECT, UPDATE e DELETE.
//
// Dessa forma, a configuração da conexão fica centralizada
// neste arquivo, evitando repetir essas informações em várias partes.
module.exports = pool;
