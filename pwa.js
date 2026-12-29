// Aplicativo instalável para todos: cliente, proprietária,
// funcionário e veterinário. Botão "Baixar app" sempre visível;
// quando o navegador oferece instalação direta, usa; senão,
// mostra o passo a passo do aparelho.
(function () {
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
        });
    }

    const jaInstalado = window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;

    // O botão mora só nas áreas logadas: proprietária,
    // funcionário, veterinário e Clube do cliente.
    const areaLogada = /^\/(dono|funcionario|veterinario|clube-dengo)\//.test(
        window.location.pathname);

    if (jaInstalado || !areaLogada) {
        return;
    }

    let convite = null;

    window.addEventListener('beforeinstallprompt', evento => {
        evento.preventDefault();
        convite = evento;
    });

    function instrucoes() {
        const agente = navigator.userAgent;
        if (/iPhone|iPad|iPod/.test(agente)) {
            return 'No iPhone/iPad: toque em Compartilhar e depois em ' +
                '"Adicionar à Tela de Início". O ícone da Dengo de Pata ' +
                'fica na sua tela, como um aplicativo.';
        }
        if (/Android/.test(agente)) {
            return 'No Android: toque no menu do navegador (três pontos) ' +
                'e depois em "Instalar aplicativo" ou "Adicionar à tela inicial".';
        }
        return 'No computador: clique no ícone de instalar na barra de ' +
            'endereço do Chrome ou Edge, ou no menu do navegador em ' +
            '"Instalar Dengo de Pata". O ícone fica na área de trabalho.';
    }

    function mostrarBotao() {
        if (document.getElementById('botao-instalar-app')) {
            return;
        }

        const botao = document.createElement('button');
        botao.id = 'botao-instalar-app';
        botao.type = 'button';
        botao.textContent = 'Baixar app';
        botao.className = 'botao secundario';

        botao.addEventListener('click', async () => {
            if (convite) {
                convite.prompt();
                const escolha = await convite.userChoice;
                convite = null;
                if (escolha.outcome === 'accepted') {
                    botao.remove();
                }
                return;
            }
            window.alert(instrucoes());
        });

        const sair = document.getElementById('botao-sair');
        if (sair && sair.parentElement) {
            sair.parentElement.insertBefore(botao, sair);
            return;
        }
        const cabecalhoClube = document.querySelector(
            '.clube-cabecalho-acoes, .cabecalho-acoes, header');
        if (cabecalhoClube) {
            cabecalhoClube.appendChild(botao);
            return;
        }
        document.body.appendChild(botao);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mostrarBotao);
    } else {
        mostrarBotao();
    }

    window.addEventListener('appinstalled', () => {
        const botao = document.getElementById('botao-instalar-app');
        if (botao) botao.remove();
    });
})();
