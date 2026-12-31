// Entrada do aplicativo: só login. Depois de entrar, cada perfil
// vai direto para a sua área, sem passar pela vitrine do site.
(function () {
    const AREAS = {
        dono: '/dono/dono.html',
        funcionario: '/funcionario/funcionario.html',
        veterinario: '/veterinario/veterinario.html'
    };

    function irParaArea(papel) {
        window.location.replace(AREAS[papel] || '/clube-dengo/clube-dengo.html');
    }

    // Já logado? Abre direto na área.
    fetch('/api/auth/me', { credentials: 'include' })
        .then(resposta => resposta.ok ? resposta.json() : null)
        .then(dados => {
            const conta = dados && (dados.cliente || dados.conta || dados);
            if (conta && conta.role) {
                irParaArea(conta.role);
            }
        })
        .catch(() => {});

    const formulario = document.getElementById('formulario-entrar');
    const erro = document.getElementById('erro');
    const botao = document.getElementById('botao-entrar');

    formulario.addEventListener('submit', async evento => {
        evento.preventDefault();
        erro.textContent = '';
        botao.disabled = true;
        botao.textContent = 'Entrando…';

        try {
            const resposta = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    email: document.getElementById('email').value.trim(),
                    senha: document.getElementById('senha').value
                })
            });
            const resultado = await resposta.json().catch(() => ({}));

            if (!resposta.ok) {
                erro.textContent = resultado.mensagem ||
                    'Não foi possível entrar. Confira e-mail e senha.';
                return;
            }

            const conta = resultado.cliente || resultado.conta || {};
            irParaArea(conta.role || 'cliente');
        } catch (falha) {
            erro.textContent = 'Sem conexão com a loja agora. Tente de novo.';
        } finally {
            botao.disabled = false;
            botao.textContent = 'Entrar';
        }
    });
})();
