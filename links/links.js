(function () {
  var botao = document.getElementById('compartilhar');
  var aviso = document.getElementById('aviso');
  if (!botao) return;
  function mostrar(texto) {
    if (!aviso) return;
    aviso.textContent = texto;
    window.setTimeout(function () { aviso.textContent = ''; }, 3500);
  }
  botao.addEventListener('click', async function () {
    var dados = { title: 'Dengo de Pata', text: 'Links da Dengo de Pata: agendamento, lojinha, Clube e WhatsApp.', url: window.location.href };
    if (navigator.share) {
      try { await navigator.share(dados); } catch (erro) { if (erro && erro.name !== 'AbortError') mostrar('Não foi possível compartilhar agora.'); }
      return;
    }
    try {
      await navigator.clipboard.writeText(dados.url);
      mostrar('Link copiado.');
    } catch (erro) {
      var campo = document.createElement('textarea');
      campo.value = dados.url;
      campo.setAttribute('readonly', '');
      campo.style.position = 'fixed';
      campo.style.opacity = '0';
      document.body.appendChild(campo);
      campo.select();
      var copiou = document.execCommand && document.execCommand('copy');
      campo.remove();
      mostrar(copiou ? 'Link copiado.' : 'Copie o endereço da barra do navegador para compartilhar.');
    }
  });
})();
