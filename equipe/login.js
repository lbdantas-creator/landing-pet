// Entrada da equipe: proprietária, funcionário e veterinário.
// Cliente não entra por aqui — o servidor recusa e manda para o
// Clube Dengo. Depois de entrar, cada papel vai para a sua área.
(function () {
    const API = window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
        ? 'http://localhost:3000'
        : window.location.hostname.endsWith('.github.io')
            ? 'https://petshop.verticecorptech.com.br'
            : '';

    const AREAS = {
        dono: '../dono/dono.html',
        funcionario: '../funcionario/funcionario.html',
        veterinario: '../veterinario/veterinario.html'
    };

    const formulario = document.getElementById('formulario-equipe');
    const campoEmail = document.getElementById('email');
    const campoSenha = document.getElementById('senha');
    const botao = document.getElementById('botao-entrar');
    const mensagem = document.getElementById('mensagem');

    function mostrar(texto, sucesso) {
        mensagem.textContent = texto || '';
        mensagem.classList.toggle('sucesso', Boolean(sucesso));
    }

    async function sessaoAtual() {
        try {
            const resposta = await fetch(API + '/api/auth/me', {
                credentials: 'include'
            });
            if (!resposta.ok) return null;
            const dados = await resposta.json().catch(() => ({}));
            return dados.cliente || null;
        } catch (erro) {
            return null;
        }
    }

    // Já logado como equipe? Vai direto para a área.
    sessaoAtual().then(conta => {
        if (conta && AREAS[conta.role]) {
            window.location.replace(AREAS[conta.role]);
        }
    });

    formulario.addEventListener('submit', async evento => {
        evento.preventDefault();
        mostrar('');

        const email = campoEmail.value.trim();
        const senha = campoSenha.value;
        if (!email || !senha) {
            mostrar('Informe seu e-mail e sua senha para entrar.');
            return;
        }

        botao.disabled = true;
        botao.textContent = 'Entrando…';

        try {
            const enviarLogin = () => fetch(API + '/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ email, senha, area: 'equipe' })
            });
            let resposta = await enviarLogin();
            let resultado = await resposta.json().catch(() => ({}));

            // Falha do servidor no primeiro clique: repete
            // sozinho uma vez antes de mostrar erro.
            if (!resposta.ok &&
                (resposta.status >= 500 || !resultado.mensagem)) {
                await new Promise(resolver =>
                    setTimeout(resolver, 1200));
                resposta = await enviarLogin();
                resultado = await resposta.json().catch(() => ({}));
            }

            if (!resposta.ok) {
                mostrar(resultado.mensagem ||
                    'Não foi possível entrar. Confira e-mail e senha.');
                return;
            }

            // Confirma que o navegador guardou a sessão antes de
            // redirecionar; a primeira conferência pode vir antes
            // de a sessão assentar, então tenta mais uma vez.
            let conta = await sessaoAtual();
            if (!conta) {
                await new Promise(resolver =>
                    setTimeout(resolver, 800));
                conta = await sessaoAtual();
            }
            if (!conta) {
                mostrar('Seu login foi aceito, mas o navegador ' +
                    'não guardou a sessão. Permita os cookies ' +
                    'deste site e entre novamente.');
                return;
            }

            const papel = conta.role ||
                (resultado.cliente || {}).role;
            if (!AREAS[papel]) {
                mostrar('Esta entrada é só para a equipe da loja. ' +
                    'Clientes entram pelo Clube Dengo.');
                return;
            }

            mostrar('Login realizado! Abrindo sua área…', true);
            window.location.href = AREAS[papel];
        } catch (erro) {
            mostrar('Não foi possível conectar ao servidor. ' +
                'Tente novamente em instantes.');
        } finally {
            botao.disabled = false;
            botao.textContent = 'Entrar';
        }
    });

    document.getElementById('esqueci-senha')
        .addEventListener('click', async () => {
            const email = campoEmail.value.trim();
            if (!email) {
                mostrar('Digite seu e-mail acima e toque em ' +
                    '“Esqueci minha senha” de novo.');
                campoEmail.focus();
                return;
            }
            mostrar('Enviando…', true);
            try {
                const resposta = await fetch(
                    API + '/api/auth/esqueci-senha', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        credentials: 'include',
                        body: JSON.stringify({ email })
                    });
                const resultado =
                    await resposta.json().catch(() => ({}));
                mostrar(resultado.mensagem ||
                    'Se este e-mail estiver cadastrado, você ' +
                    'receberá um link para redefinir a senha.',
                    resposta.ok);
            } catch (erro) {
                mostrar('Não foi possível conectar ao servidor. ' +
                    'Tente novamente em instantes.');
            }
        });
})();
