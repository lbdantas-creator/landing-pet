/* Botão flutuante de voltar ao topo: só aparece depois de rolar
   um bom pedaço da página. Arquivo próprio para não depender do
   script principal da loja. */
(function ligarVoltarAoTopo() {
    const botao = document.querySelector('.voltar_topo_flutuante');
    if (!botao) return;

    function atualizar() {
        const rolou = window.scrollY ||
            document.documentElement.scrollTop || 0;
        botao.classList.toggle('visivel', rolou > 600);
    }

    window.addEventListener('scroll', atualizar, { passive: true });
    document.addEventListener('scroll', atualizar, { passive: true });
    atualizar();

    botao.addEventListener('click', () => {
        const reduzirMovimento = window.matchMedia(
            '(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({
            top: 0,
            behavior: reduzirMovimento ? 'auto' : 'smooth'
        });
    });
})();
