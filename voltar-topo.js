/* Botão flutuante de voltar ao topo, acima do WhatsApp.
   Só aparece a partir da segunda seção da página, como a
   Ellen pediu. Arquivo próprio para não depender do script
   principal da loja. */
(function ligarVoltarAoTopo() {
    // O botão fica depois deste script no HTML; espera a página
    // montar para encontrar o botão.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', ligarVoltarAoTopo);
        return;
    }
    const botao = document.querySelector('.voltar_topo_flutuante');
    if (!botao) return;

    const segundaSecao = document.getElementById('sobre');

    function atualizar() {
        let mostrar;
        if (segundaSecao) {
            mostrar = segundaSecao.getBoundingClientRect().top <
                window.innerHeight;
        } else {
            mostrar = (window.scrollY || 0) > window.innerHeight;
        }
        botao.classList.toggle('visivel', mostrar);
    }

    window.addEventListener('scroll', atualizar, { passive: true });
    document.addEventListener('scroll', atualizar, { passive: true });
    window.addEventListener('resize', atualizar);
    if ('IntersectionObserver' in window && segundaSecao) {
        new IntersectionObserver(atualizar).observe(segundaSecao);
    }
    // Conferência periódica: garante que o botão acompanha a
    // rolagem mesmo quando o navegador não avisa o evento.
    setInterval(atualizar, 400);
    atualizar();

    botao.addEventListener('click', () => {
        const reduzirMovimento = window.matchMedia(
            '(prefers-reduced-motion: reduce)').matches;
        const comportamento = reduzirMovimento ? 'auto' : 'smooth';
        const topo = document.getElementById('inicio') || document.body;

        if (topo && topo.scrollIntoView) {
            topo.scrollIntoView({ behavior: comportamento, block: 'start' });
        }
        window.scrollTo({ top: 0, left: 0, behavior: comportamento });
    });
})();
