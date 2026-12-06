// Importa a conexão configurada com o banco de dados
const pool = require('./database');

// Tenta acessar o banco de dados para verificar se a conexão funciona
async function testarConexao() {
    try {
        // Envia uma consulta simples ao PostgreSQL
        const resultado = await pool.query('SELECT NOW()');

        // Exibe uma mensagem de sucesso no terminal
        console.log('Conexão com o banco de dados realizada com sucesso!');

        // Mostra a data e o horário informados pelo banco de dados
        console.log('Horário do banco:', resultado.rows[0].now);

    } catch (erro) {
        // Exibe o erro caso não consiga acessar o banco de dados
        console.error('Erro ao conectar com o banco de dados:', erro.message);

    } finally {
        // Encerra a conexão após o teste
        await pool.end();
    }
}

// Executa o teste de conexão
testarConexao();