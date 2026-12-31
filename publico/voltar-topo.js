/* Botão flutuante de voltar ao topo, sempre visível acima do
   WhatsApp, como a Ellen pediu. Arquivo próprio para não
   depender do script principal da loja. */
(function ligarVoltarAoTopo() {
    const botao = document.querySelector('.voltar_topo_flutuante');
    if (!botao) return;

    botao.classList.add('visivel');

    botao.addEventListener('click', () => {
        const reduzirMovimento = window.matchMedia(
            '(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({
            top: 0,
            behavior: reduzirMovimento ? 'auto' : 'smooth'
        });
    });
})();
