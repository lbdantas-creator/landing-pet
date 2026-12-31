/* ==========================================================
   DENGO DE PATA — TRACKER LEVE DE ACESSOS (páginas públicas)

   Conta visitas anônimas para o CRM da proprietária:
     POST /api/analytics/evento
       { sessao_id, pagina, referrer, dispositivo, evento }

   Privacidade:
   - sessao_id é um código aleatório guardado só na aba
     (sessionStorage); não identifica a pessoa.
   - pagina vai sem query string (links de redefinição de
     senha e afins nunca vazam para a contagem).
   - referrer vai só com origem + caminho, sem query.
   - Nenhum nome, e-mail, CPF ou dado de formulário é enviado.
   - Respeita o "Do Not Track" do navegador.
   - Não roda nas áreas internas (dono/funcionário/veterinário),
     mesmo se o script for incluído lá por engano.

   A contagem começa a partir da publicação: visitas anteriores
   não existem e o CRM mostra isso com honestidade.

   Uso no cadastro (script.js): window.DengoAnalytics.sessaoId()
   devolve o código da sessão para ligar visita -> cadastro.
   ========================================================== */

(function () {
    'use strict';

    var CHAVE_SESSAO = 'dengo_analytics_sessao';

    // Áreas internas nunca são contadas como acesso público.
    if (/\/(dono|funcionario|veterinario)\//.test(window.location.pathname)) {
        return;
    }

    // Mesmo padrão de endereço da API do restante do site.
    var API_BASE_URL =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
            ? 'http://localhost:3000'
            : window.location.hostname.endsWith('.github.io')
                ? 'https://petshop.verticecorptech.com.br'
                : '';

    function gerarId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        // Reserva para navegadores antigos: aleatório o bastante
        // para uma sessão anônima (não é credencial).
        return 'sessao-' + Date.now().toString(36) + '-' +
            Math.random().toString(36).slice(2, 12) +
            Math.random().toString(36).slice(2, 12);
    }

    var sessaoId = null;
    try {
        sessaoId = window.sessionStorage.getItem(CHAVE_SESSAO);
        if (!sessaoId) {
            sessaoId = gerarId();
            window.sessionStorage.setItem(CHAVE_SESSAO, sessaoId);
        }
    } catch (erro) {
        // sessionStorage bloqueado (modo privado antigo etc.):
        // usa um código só desta página, sem quebrar nada.
        sessaoId = gerarId();
    }

    function dispositivo() {
        var largura = Math.min(
            window.innerWidth || 0,
            (window.screen && window.screen.width) || 0) || window.innerWidth || 0;
        var agente = navigator.userAgent || '';
        if (/tablet|ipad/i.test(agente) || (largura >= 700 && largura <= 1024 &&
                /mobile|android/i.test(agente))) {
            return 'tablet';
        }
        if (/mobile|iphone|android/i.test(agente) || largura < 700) {
            return 'celular';
        }
        return 'computador';
    }

    function referrerLimpo() {
        if (!document.referrer) return '';
        try {
            var url = new URL(document.referrer);
            // Só origem + caminho: a query pode carregar dados
            // de quem indicou (busca, campanha com e-mail etc.).
            return url.origin + url.pathname;
        } catch (erro) {
            return '';
        }
    }

    var jaRegistrouVisita = false;

    function registrar(evento) {
        var nomeEvento = evento || 'visita';
        if (nomeEvento === 'visita') {
            if (jaRegistrouVisita) return;
            jaRegistrouVisita = true;
        }
        if (navigator.doNotTrack === '1' ||
                window.doNotTrack === '1') {
            return;
        }
        var corpo = JSON.stringify({
            sessao_id: sessaoId,
            // Sem query string de propósito (tokens em links).
            pagina: window.location.pathname || '/',
            referrer: referrerLimpo(),
            dispositivo: dispositivo(),
            evento: nomeEvento
        });
        try {
            fetch(API_BASE_URL + '/api/analytics/evento', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // Anônimo: sem cookie de sessão na contagem.
                credentials: 'omit',
                keepalive: true,
                body: corpo
            }).catch(function () {
                // Contagem nunca quebra a navegação do cliente.
            });
        } catch (erro) {
            // Idem: falha silenciosa.
        }
    }

    window.DengoAnalytics = {
        sessaoId: function () { return sessaoId; },
        registrar: registrar
    };

    registrar('visita');
})();
