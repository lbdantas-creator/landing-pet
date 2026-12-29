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
        botao.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" stroke-width="2.2" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/>' +
            '<path d="M4 21h16"/></svg> Baixar app';
        botao.style.cssText = [
            'display:inline-flex', 'align-items:center', 'gap:7px',
            'height:44px', 'padding:0 20px', 'box-sizing:border-box', 'border-radius:999px',
            'border:1.5px solid #b77d5b', 'background:#b77d5b',
            'color:#fff', 'font:600 14px inherit',
            'cursor:pointer', 'white-space:nowrap',
            'transition:background .15s ease, color .15s ease'
        ].join(';');
        botao.addEventListener('mouseenter', () => {
            botao.style.background = '#9c6647';
            botao.style.color = '#fff';
        });
        botao.addEventListener('mouseleave', () => {
            botao.style.background = '#b77d5b';
            botao.style.color = '#fff';
        });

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

        const acoesTopo = document.querySelector('.acoes-topo');
        if (acoesTopo) {
            acoesTopo.insertBefore(botao, acoesTopo.firstChild);
            return;
        }
        const premium = document.getElementById('premiumButton');
        if (premium && premium.parentElement) {
            premium.parentElement.insertBefore(botao, premium);
            return;
        }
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
