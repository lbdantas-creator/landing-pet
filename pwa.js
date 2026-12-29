// Registra o aplicativo instalável e mostra o botão Instalar
// quando o navegador permite (Chrome/Edge no PC e no celular).
(function () {
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
        });
    }

    let convite = null;

    window.addEventListener('beforeinstallprompt', evento => {
        evento.preventDefault();
        convite = evento;

        if (document.getElementById('botao-instalar-app')) {
            return;
        }

        const botao = document.createElement('button');
        botao.id = 'botao-instalar-app';
        botao.type = 'button';
        botao.textContent = 'Instalar app';
        botao.style.cssText = [
            'position:fixed', 'left:16px', 'bottom:16px', 'z-index:999',
            'background:#344a35', 'color:#fff', 'border:0',
            'border-radius:999px', 'padding:12px 20px',
            'font:600 15px inherit', 'cursor:pointer',
            'box-shadow:0 8px 24px rgba(0,0,0,.25)'
        ].join(';');

        botao.addEventListener('click', async () => {
            if (!convite) return;
            convite.prompt();
            await convite.userChoice;
            convite = null;
            botao.remove();
        });

        document.body.appendChild(botao);
    });

    window.addEventListener('appinstalled', () => {
        const botao = document.getElementById('botao-instalar-app');
        if (botao) botao.remove();
    });
})();
