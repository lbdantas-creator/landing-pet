/* ==========================================================
   DENGO DE PATA — CRM DA PROPRIETÁRIA (Central, seção 10)

   Só existe na página da proprietária (dono/dono.html); a
   página do funcionário nem recebe botão/seção. Mesmo assim
   este script confere o papel em /api/auth/me antes de
   buscar qualquer dado, e quem protege de verdade é o
   backend, bloqueando /api/admin/crm/* para quem não é dono.

   Contrato consumido (documentado em README-CRM-FRONTEND.md):
     GET    /api/admin/crm/resumo?dias=30
     GET    /api/admin/crm/acessos?dias=30
     GET    /api/admin/crm/clientes?busca=&segmento=&etiqueta=&funil=&pagina=
     GET    /api/admin/crm/clientes/:id
     POST   /api/admin/crm/clientes/:id/etiquetas        { nome }
     DELETE /api/admin/crm/clientes/:id/etiquetas/:nome
     POST   /api/admin/crm/clientes/:id/notas            { texto }
     DELETE /api/admin/crm/clientes/:id/notas/:notaId
     POST   /api/admin/crm/clientes/:id/tarefas          { titulo, vencimento }
     PATCH  /api/admin/crm/clientes/:id/tarefas/:tarefaId { concluida }
     PATCH  /api/admin/crm/clientes/:id/funil            { etapa }
     GET    /api/admin/crm/campanhas
     POST   /api/admin/crm/campanhas  { nome, canal, segmento, mensagem }
     PATCH  /api/admin/crm/campanhas/:id { status }  (rascunho|preparada)
     DELETE /api/admin/crm/campanhas/:id
     GET    /api/admin/crm/relatorios?dias=30

   Campanhas aqui só são preparadas (rascunho/preparada):
   nenhum envio automático acontece por esta tela enquanto
   as integrações de e-mail/WhatsApp oficial não estiverem
   ligadas e aprovadas.

   A contagem de acessos começa a partir da publicação do
   tracker (loja/analytics.js); o estado vazio diz isso.
   ========================================================== */

(function () {
    'use strict';

    var raiz = document.getElementById('crm-raiz');
    var secao = document.querySelector('[data-secao="crm"]');
    var botaoMenu = document.querySelector('[data-secao-alvo="crm"]');

    // Fora da página da proprietária, o CRM não existe.
    if (!raiz || !secao || document.body.dataset.area !== 'dono') {
        if (secao) secao.remove();
        if (botaoMenu) botaoMenu.remove();
        return;
    }

    var API_BASE_URL =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
            ? 'http://localhost:3000'
            : window.location.hostname.endsWith('.github.io')
                ? 'https://petshop.verticecorptech.com.br'
                : '';

    var estado = {
        autorizado: null,      // null = ainda conferindo o papel
        carregado: false,
        dias: 30,
        aba: 'visao',
        resumo: null,
        acessos: null,
        clientes: [],
        clientesCarregados: false,
        filtrosCompletos: false,
        totalClientes: 0,
        paginaClientes: 1,
        filtros: { busca: '', segmento: 'todos', etiqueta: '', funil: '' },
        segmentosServidor: [],
        etiquetasServidor: [],
        clienteAberto: null,   // detalhe completo do cliente
        campanhas: null,
        relatorios: null,
        funilSerie: [],
        erroRelatorios: ''
    };

    var SEGMENTOS = [
        ['todos', 'Todos os clientes'],
        ['novos_30d', 'Novos nos últimos 30 dias'],
        ['recorrentes', 'Recorrentes'],
        ['sem_compra', 'Ainda não compraram'],
        ['inativos_90d', 'Inativos há 90 dias ou mais'],
        ['alto_valor', 'Alto valor'],
        ['optin_whatsapp', 'Autorizaram ofertas no WhatsApp'],
        ['optin_email', 'Autorizaram ofertas por e-mail'],
        ['optin_qualquer', 'Autorizaram receber ofertas']
    ];

    var ETAPAS_FUNIL = [
        ['novo', 'Novo'], ['em_contato', 'Em contato'],
        ['interessado', 'Interessado'], ['cliente', 'Cliente'],
        ['recorrente', 'Recorrente'], ['inativo', 'Inativo']
    ];

    // ---------- Utilidades ----------

    function el(tag, classe, texto) {
        var elemento = document.createElement(tag);
        if (classe) elemento.className = classe;
        if (texto !== undefined && texto !== null) {
            elemento.textContent = String(texto);
        }
        return elemento;
    }

    var ICONES = {
        visao: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
        conversao: '<path d="M4 5h16l-6 7v5l-4 2v-7Z"/>',
        acessos: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="3"/>',
        clientes: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5"/><path d="M16 5.5a3.5 3.5 0 0 1 0 5.6"/><path d="M18.5 15.4c1.6.7 2.5 2.2 2.5 4.6"/>',
        campanhas: '<path d="m3 11 14-5v12L3 13v-2Z"/><path d="M7 13v5a2 2 0 0 0 4 0v-3.5"/><path d="M20 9a4 4 0 0 1 0 6"/>',
        relatorios: '<path d="M6 3h9l4 4v14H6Z"/><path d="M15 3v4h4"/><path d="M9 17v-4"/><path d="M12.5 17V9.5"/><path d="M16 17v-2.5"/>',
        atualizar: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3v5h-5"/>'
    };

    function icone(nome) {
        var span = el('span');
        span.setAttribute('aria-hidden', 'true');
        span.innerHTML = '<svg class="icone-svg" viewBox="0 0 24 24" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round" focusable="false">' +
            (ICONES[nome] || '') + '</svg>';
        return span.firstChild;
    }

    var etiquetasPorNome = {};
    function normalizarCliente(c) {
        if (!c) return c;
        (c.etiquetas || []).forEach(function (e) {
            if (e && e.nome) etiquetasPorNome[e.nome] = e.id;
        });
        return Object.assign({}, c, {
            plano: c.plano || 'Grátis', pontos: c.pontos_creditados || 0,
            criado_em: c.cliente_desde, total_compras: c.pedidos_concluidos || 0,
            total_agendamentos: c.agendamentos_concluidos || 0,
            valor_total_compras: (c.valor_total_centavos || 0) / 100,
            funil_etapa: c.etapa_funil || 'novo',
            etiquetas: (c.etiquetas || []).map(function (e) { return e.nome || e; }),
            opt_in: { email: !!c.ofertas_email, whatsapp: !!c.ofertas_whatsapp }
        });
    }
    function normalizarResposta(caminho, r) {
        if (!r || typeof r !== 'object') return r;
        if (caminho.indexOf('/resumo') >= 0 && r.funil) {
            r.acessos = { total: r.funil.visitas || 0, unicos: r.funil.acessos_sessoes || 0 };
            r.funil = Object.assign({}, r.funil, { acessos: r.funil.acessos_sessoes || 0,
                compras: r.funil.pedidos_concluidos || 0 });
            r.receita = ((r.funil.receita || {}).total_centavos || 0) / 100;
            r.clientes = Object.assign({}, r.clientes, { novos: (r.clientes || {}).novos_no_periodo || 0 });
            r.tarefas_pendentes = (r.tarefas || {}).abertas || 0;
            r.tarefas_vencidas = (r.tarefas || {}).vencidas || 0;
            r.campanhas_preparadas = (r.campanhas || {}).preparadas || 0;
        }
        if (caminho.indexOf('/acessos') >= 0 && r.resumo) {
            var a = r.resumo;
            return { total: a.visitas || 0, unicos: a.sessoes || 0,
                por_dia: (r.por_dia || []).map(function (d) { return { dia: d.dia, total: d.visitas || d.total || 0, unicos: d.sessoes }; }),
                paginas: (a.por_pagina || []).map(function (x) { return { pagina: x.pagina, total: x.visitas || x.total || 0, unicos: x.sessoes || 0 }; }),
                origens: (a.por_origem || []).map(function (x) { return { origem: x.origem, total: x.visitas || x.total || 0, unicos: x.sessoes || 0 }; }),
                dispositivos: (a.por_dispositivo || []).map(function (x) { return { dispositivo: x.dispositivo, total: x.visitas || x.total || 0, unicos: x.sessoes || 0 }; }),
                recentes: (r.recentes || []).map(function (x) { return Object.assign({}, x, { criado_em: x.criado_em || x.quando }); }) };
        }
        if (Array.isArray(r.clientes)) {
            r.clientes = r.clientes.map(normalizarCliente);
            r.total = (r.paginacao || {}).total || r.clientes.length;
            r.segmentos = []; r.etiquetas = Object.keys(etiquetasPorNome).map(function (nome) { return { nome: nome }; });
        }
        if (r.cliente && caminho.indexOf('/clientes/') >= 0) {
            r.cliente = normalizarCliente(Object.assign({}, r.cliente,
                { pontos_creditados: (r.resumo || {}).pontos_creditados }));
            r.etiquetas = r.cliente.etiquetas;
            var hist = [];
            ((r.historico || {}).pedidos || []).forEach(function (x) { hist.push({ tipo: 'compra', titulo: 'Pedido ' + (x.id || ''), descricao: x.status || '', valor: (x.total_centavos || x.valor_centavos || 0) / 100, criado_em: x.criado_em }); });
            ((r.historico || {}).agendamentos || []).forEach(function (x) { hist.push({ tipo: 'agendamento', titulo: x.servico_nome || x.servico || 'Agendamento', descricao: x.status || '', valor: (x.preco_centavos || 0) / 100, criado_em: x.inicio_em || x.criado_em }); });
            r.historico = hist;
            r.tarefas = (r.tarefas || []).map(function (t) { return Object.assign({}, t, { vencimento: t.vence_em, concluida: t.status === 'concluida' }); });
        }
        if (Array.isArray(r.campanhas)) r.campanhas = r.campanhas.map(function (c) {
            return Object.assign({}, c, { publico_estimado: c.total_destinatarios || 0 });
        });
        if (caminho.indexOf('/relatorios') >= 0 && r.valor) {
            var receitaRel = r.receita || {};
            r.receita = (receitaRel.total_centavos || 0) / 100;
            r.receita_pedidos = (receitaRel.pedidos_concluidos_centavos || 0) / 100;
            r.receita_servicos = (receitaRel.servicos_concluidos_centavos || 0) / 100;
            r.ticket_medio = receitaRel.ticket_medio_pedido_centavos == null
                ? null : receitaRel.ticket_medio_pedido_centavos / 100;
            r.top_servicos = (r.servicos_top || []).map(function (x) {
                return { nome: x.nome || x.servico || 'Serviço sem nome',
                    total: x.quantidade != null ? x.quantidade : (x.concluidos || x.total || 0),
                    receita: (x.receita_centavos != null ? x.receita_centavos : (x.valor_centavos || 0)) / 100 };
            });
            r.top_produtos = (r.produtos_top || []).map(function (x) {
                return { nome: x.nome || x.produto || 'Produto sem nome',
                    total: x.quantidade != null ? x.quantidade : (x.total || 0),
                    receita: (x.receita_centavos != null ? x.receita_centavos : (x.valor_centavos || 0)) / 100 };
            });
            r.origens_conversao = (r.origem || []).map(function (x) {
                return { origem: x.origem, acessos: x.sessoes || 0,
                    cadastros: x.cadastros_vinculados || x.cadastros || 0 };
            });
        }
        return r;
    }
    async function chamarApi(caminho, opcoes) {
        opcoes = Object.assign({}, opcoes || {});
        var corpo = null;
        try { corpo = opcoes.body ? JSON.parse(opcoes.body) : null; } catch (e) {}
        caminho = caminho.replace('etiqueta=', 'etiqueta_id=').replace('funil=', 'etapa=');
        var m;
        if ((m = caminho.match(/^(\/api\/admin\/crm\/clientes\/[^/]+)\/funil$/))) caminho = m[1] + '/etapa';
        if ((m = caminho.match(/^\/api\/admin\/crm\/clientes\/[^/]+\/tarefas\/([^/]+)$/)) && opcoes.method === 'PATCH') {
            caminho = '/api/admin/crm/tarefas/' + m[1];
            opcoes.body = JSON.stringify({ status: corpo && corpo.concluida ? 'concluida' : 'aberta' });
        }
        if (corpo && corpo.vencimento !== undefined) { corpo.vence_em = corpo.vencimento; delete corpo.vencimento; opcoes.body = JSON.stringify(corpo); }
        if (caminho === '/api/admin/crm/campanhas' && opcoes.method === 'POST') {
            caminho = '/api/admin/crm/campanhas/preparar';
            if (corpo) { delete corpo.status; if (corpo.segmento === 'todos_opt_in' || corpo.segmento === 'todos') delete corpo.segmento; opcoes.body = JSON.stringify(corpo); }
        }
        if (/\/campanhas\/[^/]+$/.test(caminho) && opcoes.method === 'PATCH') return {};
        if ((m = caminho.match(/^(\/api\/admin\/crm\/clientes\/[^/]+)\/etiquetas$/)) && opcoes.method === 'POST' && corpo && corpo.nome) {
            var criada = await chamarApi('/api/admin/crm/etiquetas', { method: 'POST', body: JSON.stringify({ nome: corpo.nome }) }).catch(function () { return null; });
            var etiqueta = criada && (criada.etiqueta || criada);
            var idEtiqueta = etiqueta && etiqueta.id || etiquetasPorNome[corpo.nome];
            if (!idEtiqueta) throw new Error('Não foi possível criar a etiqueta.');
            etiquetasPorNome[corpo.nome] = idEtiqueta;
            opcoes.body = JSON.stringify({ etiqueta_id: idEtiqueta });
        }
        if ((m = caminho.match(/^(\/api\/admin\/crm\/clientes\/[^/]+\/etiquetas)\/(.+)$/)) && opcoes.method === 'DELETE') {
            var nomeEtiqueta = decodeURIComponent(m[2]);
            caminho = m[1] + '/' + encodeURIComponent(etiquetasPorNome[nomeEtiqueta] || nomeEtiqueta);
        }
        var metodoCrm = ((opcoes && opcoes.method) || 'GET')
            .toUpperCase();
        var tentativasCrm = metodoCrm === 'GET' ? 3 : 1;
        var resposta = null;
        var ultimoErroCrm = null;
        for (var tentativaCrm = 1;
            tentativaCrm <= tentativasCrm; tentativaCrm++) {
            try {
                resposta = await fetch(API_BASE_URL + caminho, {
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    ...opcoes
                });
                if (resposta.status < 500 ||
                    tentativaCrm === tentativasCrm) break;
            } catch (erroCrm) {
                ultimoErroCrm = erroCrm;
                if (tentativaCrm === tentativasCrm) throw erroCrm;
            }
            await new Promise(function (r) {
                setTimeout(r, 1200);
            });
        }
        if (!resposta) throw ultimoErroCrm;
        var resultado = null;
        try { resultado = await resposta.json(); } catch (erro) { resultado = null; }
        if (!resposta.ok) {
            var falha = new Error((resultado && (resultado.mensagem || resultado.erro)) ||
                'Não foi possível concluir a operação. Tente novamente.');
            falha.status = resposta.status;
            throw falha;
        }
        return normalizarResposta(caminho, resultado || {});
    }

    function numero(valor) {
        var n = Number(valor);
        return Number.isFinite(n) ? n : 0;
    }

    function formatarNumero(valor) {
        return numero(valor).toLocaleString('pt-BR');
    }

    function formatarMoeda(valor) {
        return numero(valor).toLocaleString('pt-BR', {
            style: 'currency', currency: 'BRL'
        });
    }

    function formatarData(valor) {
        if (!valor) return '—';
        var data = new Date(valor);
        if (Number.isNaN(data.getTime())) return String(valor);
        return data.toLocaleDateString('pt-BR');
    }

    function formatarDataHora(valor) {
        if (!valor) return '—';
        var data = new Date(valor);
        if (Number.isNaN(data.getTime())) return String(valor);
        return data.toLocaleString('pt-BR', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
    }

    function taxa(parte, total) {
        if (!numero(total)) return '—';
        return (numero(parte) / numero(total) * 100)
            .toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
    }

    function rotuloDe(lista, chave) {
        for (var i = 0; i < lista.length; i++) {
            if (lista[i][0] === chave) return lista[i][1];
        }
        return chave || '—';
    }

    function estadoVazio(texto) {
        return el('p', 'estado', texto);
    }

    function cartao(titulo, descricao) {
        var caixa = el('section', 'cartao');
        caixa.appendChild(el('h3', null, titulo));
        if (descricao) caixa.appendChild(el('p', null, descricao));
        return caixa;
    }

    // Lista de barras horizontais: [{ rotulo, valor, detalhe }]
    function barras(itens, vazioTexto) {
        if (!itens.length) return estadoVazio(vazioTexto);
        var maior = Math.max.apply(null, itens.map(function (i) {
            return numero(i.valor);
        }).concat([1]));
        var caixa = el('div', 'crm-barras');
        itens.forEach(function (item) {
            var linha = el('div', 'crm-barra-linha');
            linha.appendChild(el('span', 'crm-barra-rotulo', item.rotulo));
            var trilho = el('div', 'crm-barra-trilho');
            var preenche = el('div', 'crm-barra-preenche');
            preenche.style.width =
                Math.max(2, numero(item.valor) / maior * 100) + '%';
            trilho.appendChild(preenche);
            linha.appendChild(trilho);
            linha.appendChild(el('span', 'crm-barra-valor',
                formatarNumero(item.valor) +
                (item.detalhe ? ' · ' + item.detalhe : '')));
            caixa.appendChild(linha);
        });
        return caixa;
    }

    function avisoAcessosNovos() {
        var aviso = el('p', 'crm-aviso');
        var forte = el('strong', null, 'Contagem nova: ');
        aviso.appendChild(forte);
        aviso.appendChild(document.createTextNode(
            'os acessos passam a ser contados a partir da publicação ' +
            'desta atualização. Visitas anteriores não foram registradas, ' +
            'então os primeiros dias mostram só o que acontecer daqui ' +
            'para frente.'));
        return aviso;
    }


    // Nome compreensível de cada página, sem perder o caminho
    // real: "/" sozinho não diz onde a pessoa visitou.
    function nomePagina(caminhoBruto) {
        var caminho = String(caminhoBruto || '/').split('?')[0];
        try { caminho = decodeURIComponent(caminho); } catch (e) {}
        if (caminho.length > 1) caminho = caminho.replace(/\/+$/, '');
        var nomes = {
            '/': 'Página principal',
            '/index.html': 'Página principal',
            '/clube-dengo': 'Clube Dengo (área do cliente)',
            '/clube-dengo/clube-dengo.html':
                'Clube Dengo (área do cliente)',
            '/dono': 'Central da proprietária',
            '/dono/dono.html': 'Central da proprietária',
            '/funcionario': 'Área do funcionário',
            '/funcionario/funcionario.html': 'Área do funcionário',
            '/veterinario': 'Área do veterinário',
            '/veterinario/veterinario.html': 'Área do veterinário',
            '/privacidade.html': 'Política de privacidade',
            '/termos.html': 'Termos de uso'
        };
        if (nomes[caminho]) return nomes[caminho];
        if (caminho.indexOf('/clube-dengo/') === 0) {
            return 'Clube Dengo (área do cliente)';
        }
        if (caminho.indexOf('/dono/') === 0) {
            return 'Central da proprietária';
        }
        if (caminho.indexOf('/funcionario/') === 0) {
            return 'Área do funcionário';
        }
        if (caminho.indexOf('/veterinario/') === 0) {
            return 'Área do veterinário';
        }
        var ultimo = caminho.split('/').filter(Boolean).pop() || '';
        ultimo = ultimo.replace(/\.html$/, '').replace(/[-_]+/g, ' ');
        if (!ultimo) return 'Página principal';
        return ultimo.charAt(0).toUpperCase() + ultimo.slice(1);
    }

    function rotuloPagina(caminhoBruto) {
        var caminho = String(caminhoBruto || '/').split('?')[0];
        return nomePagina(caminho) + ' (' + caminho + ')';
    }

    function textoPeriodo() {
        var periodo = (estado.resumo || {}).periodo || {};
        if (periodo.de && periodo.ate) {
            return 'Período analisado: ' + formatarData(periodo.de) +
                ' a ' + formatarData(periodo.ate) + ' (últimos ' +
                estado.dias + ' dias). Funil contando a partir de ' +
                '22/12/2026.';
        }
        return 'Período analisado: últimos ' + estado.dias +
            ' dias. Funil contando a partir de 22/12/2026.';
    }

    function introducao(titulo, texto) {
        var caixa = el('section', 'crm-intro');
        caixa.appendChild(el('h3', null, titulo));
        caixa.appendChild(el('p', null, texto));
        caixa.appendChild(el('p', 'crm-periodo', textoPeriodo()));
        return caixa;
    }

    function ranking(itens, unidade, vazioTexto) {
        if (!itens.length) return estadoVazio(vazioTexto);
        var maior = Math.max.apply(null, itens.map(function (i) {
            return numero(i.total);
        }).concat([1]));
        var lista = el('ol', 'crm-ranking');
        itens.forEach(function (item, indice) {
            var linha = el('li', 'crm-ranking-item');
            linha.appendChild(el('span', 'crm-ranking-posicao',
                String(indice + 1)));
            var textos = el('div', 'crm-ranking-textos');
            textos.appendChild(el('strong', null, item.nome));
            textos.appendChild(el('small', null,
                formatarNumero(item.total) + ' ' + unidade +
                ' · ' + formatarMoeda(item.receita) + ' em vendas'));
            var trilho = el('div', 'crm-barra-trilho');
            var preenche = el('div', 'crm-barra-preenche');
            preenche.style.width =
                Math.max(2, numero(item.total) / maior * 100) + '%';
            trilho.appendChild(preenche);
            textos.appendChild(trilho);
            linha.appendChild(textos);
            lista.appendChild(linha);
        });
        return lista;
    }

    // ---------- Casca da seção ----------

    var ABAS = [
        ['visao', 'Visão geral'],
        ['acessos', 'Acessos'],
        ['conversao', 'Conversão'],
        ['clientes', 'Clientes'],
        ['campanhas', 'Campanhas'],
        ['relatorios', 'Relatórios']
    ];

    function montarCasca() {
        raiz.replaceChildren();

        var topo = el('div', 'crm-topo');
        var textos = el('div');
        textos.appendChild(el('h2', null, 'CRM e acessos'));
        textos.appendChild(el('p', null,
            'Acompanhe visitas, cadastros, agendamentos, compras e o ' +
            'relacionamento com cada cliente. Área só da proprietária.'));
        topo.appendChild(textos);

        var acoes = el('div', 'crm-acoes');
        var rotuloPeriodo = el('label', null, 'Período');
        var seletor = el('select');
        seletor.id = 'crm-periodo';
        [[7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'],
         [90, 'Últimos 90 dias'], [365, 'Últimos 12 meses']]
            .forEach(function (opcao) {
                var item = el('option', null, opcao[1]);
                item.value = String(opcao[0]);
                if (opcao[0] === estado.dias) item.selected = true;
                seletor.appendChild(item);
            });
        seletor.addEventListener('change', function () {
            estado.dias = Number(seletor.value) || 30;
            estado.relatorios = null;
            carregarTudo();
        });
        rotuloPeriodo.appendChild(seletor);
        acoes.appendChild(rotuloPeriodo);

        var atualizar = el('button', 'botao secundario crm-atualizar');
        atualizar.type = 'button';
        atualizar.appendChild(icone('atualizar'));
        atualizar.appendChild(document.createTextNode(' Atualizar'));
        atualizar.addEventListener('click', function () {
            estado.relatorios = null;
            carregarTudo();
            if (estado.aba === 'clientes') carregarClientes();
            if (estado.aba === 'campanhas') carregarCampanhas();
        });
        acoes.appendChild(atualizar);
        topo.appendChild(acoes);
        raiz.appendChild(topo);

        var abas = el('div', 'crm-abas');
        abas.setAttribute('role', 'group');
        abas.setAttribute('aria-label', 'Áreas do CRM');
        ABAS.forEach(function (aba) {
            var botao = el('button');
            botao.type = 'button';
            botao.dataset.crmAba = aba[0];
            botao.setAttribute('aria-pressed',
                String(estado.aba === aba[0]));
            botao.appendChild(icone(aba[0]));
            botao.appendChild(document.createTextNode(aba[1]));
            botao.addEventListener('click', function () {
                estado.aba = aba[0];
                abas.querySelectorAll('button').forEach(function (b) {
                    b.setAttribute('aria-pressed',
                        String(b.dataset.crmAba === estado.aba));
                });
                renderizarAba();
            });
            abas.appendChild(botao);
        });
        raiz.appendChild(abas);

        var conteudo = el('div');
        conteudo.id = 'crm-conteudo';
        raiz.appendChild(conteudo);
    }

    function conteudo() {
        return document.getElementById('crm-conteudo');
    }

    function mostrarErro(erro) {
        var caixa = conteudo();
        if (!caixa) return;
        caixa.replaceChildren();
        var cartaoErro = cartao('Não foi possível carregar o CRM');
        cartaoErro.appendChild(estadoVazio(
            erro && erro.status === 403
                ? 'Sua conta não tem acesso ao CRM. Esta área é só da proprietária.'
                : (erro && erro.message) ||
                  'Tente atualizar em alguns instantes.'));
        caixa.appendChild(cartaoErro);
    }

    // ---------- Visão geral e funil ----------

    function dadosFunil() {
        var resumo = estado.resumo || {};
        var funil = resumo.funil || {};
        var acessos = estado.acessos || {};
        return {
            acessos: numero(funil.acessos != null ? funil.acessos
                : (resumo.acessos && resumo.acessos.total) != null
                    ? resumo.acessos.total : acessos.total),
            cadastros: numero(funil.cadastros),
            agendamentos: numero(funil.agendamentos),
            compras: numero(funil.compras)
        };
    }

    function renderizarVisao(caixa) {
        var resumo = estado.resumo || {};
        var acessosResumo = resumo.acessos || {};
        var clientesResumo = resumo.clientes || {};
        var funil = dadosFunil();

        caixa.appendChild(introducao('Resumo da loja',
            'Os números principais do período. Acesso é uma visita ao site; visitante único é uma sessão diferente; cadastro é uma conta criada.'));
        if (!funil.acessos) caixa.appendChild(avisoAcessosNovos());

        var indicadores = el('div', 'indicadores');
        [
            ['Visitas ao site', formatarNumero(
                acessosResumo.total != null ? acessosResumo.total
                    : funil.acessos), 'Total de páginas públicas abertas'],
            ['Visitantes únicos', formatarNumero(
                acessosResumo.unicos != null ? acessosResumo.unicos
                    : (estado.acessos || {}).unicos),
                'Sessões diferentes no período'],
            ['Cadastros novos', formatarNumero(funil.cadastros),
                'Contas criadas no funil, contando a partir de 22/12/2026'],
            ['Clientes na base', formatarNumero(clientesResumo.total),
                'Total de clientes cadastrados'],
            ['Agendamentos', formatarNumero(funil.agendamentos),
                'Serviços marcados no período'],
            ['Pedidos concluídos', formatarNumero(funil.compras),
                resumo.receita != null
                    ? formatarMoeda(resumo.receita) + ' em pedidos e serviços concluídos'
                    : 'Pedidos concluídos no período']
        ].forEach(function (item) {
            var artigo = el('article');
            artigo.appendChild(el('span', null, item[0]));
            artigo.appendChild(el('strong', null, item[1]));
            artigo.appendChild(el('small', null, item[2]));
            indicadores.appendChild(artigo);
        });
        caixa.appendChild(indicadores);

        var visitasPagina = numero(acessosResumo.total != null
            ? acessosResumo.total : funil.acessos);
        var taxaConversao = visitasPagina
            ? (funil.cadastros / visitasPagina * 100) : 0;
        var cartaoDesempenho = cartao('Desempenho comercial',
            'Conversão de leads nos últimos ' + estado.dias + ' dias.');
        var cabecalhoDesempenho = el('div', 'crm-desempenho-topo');
        var blocoTaxa = el('div');
        blocoTaxa.appendChild(el('span', null, 'Taxa de conversão'));
        blocoTaxa.appendChild(el('strong', 'crm-desempenho-taxa',
            taxaConversao.toFixed(1).replace('.', ',') + '%'));
        cabecalhoDesempenho.appendChild(blocoTaxa);
        cabecalhoDesempenho.appendChild(el('span', null,
            'Últimos ' + estado.dias + ' dias'));
        cartaoDesempenho.appendChild(cabecalhoDesempenho);
        var gradeDesempenho = el('div', 'crm-desempenho-grade');
        [
            ['Visitas à página', visitasPagina],
            ['Cadastros enviados', funil.cadastros],
            ['Agendamentos', funil.agendamentos],
            ['Pedidos concluídos', funil.compras]
        ].forEach(function (item) {
            var bloco = el('div');
            bloco.appendChild(el('span', null, item[0]));
            bloco.appendChild(el('strong', null, formatarNumero(item[1])));
            gradeDesempenho.appendChild(bloco);
        });
        cartaoDesempenho.appendChild(gradeDesempenho);
        var rodapeDesempenho = el('div', 'crm-desempenho-rodape');
        rodapeDesempenho.appendChild(el('span', null,
            'Visitas convertidas em cadastros'));
        rodapeDesempenho.appendChild(el('strong', null,
            taxaConversao.toFixed(1).replace('.', ',') + '%'));
        cartaoDesempenho.appendChild(rodapeDesempenho);
        var trilhoDesempenho = el('div', 'crm-barra-trilho');
        var preencheDesempenho = el('div', 'crm-barra-preenche');
        preencheDesempenho.style.width =
            Math.min(100, Math.max(2, taxaConversao)) + '%';
        trilhoDesempenho.appendChild(preencheDesempenho);
        cartaoDesempenho.appendChild(trilhoDesempenho);
        caixa.appendChild(cartaoDesempenho);

        var cartaoFinanceiro = cartao('Controle financeiro',
            'Pedidos e serviços concluídos no período.');
        var gradeFinanceiro = el('div', 'crm-desempenho-grade');
        [
            ['Pedidos concluídos', formatarNumero(funil.compras)],
            ['Agendamentos', formatarNumero(funil.agendamentos)],
            ['Lucro do período', resumo.receita != null
                ? formatarMoeda(resumo.receita) : 'R$ 0,00']
        ].forEach(function (item) {
            var bloco = el('div');
            bloco.appendChild(el('span', null, item[0]));
            bloco.appendChild(el('strong', null, item[1]));
            gradeFinanceiro.appendChild(bloco);
        });
        cartaoFinanceiro.appendChild(gradeFinanceiro);
        caixa.appendChild(cartaoFinanceiro);

        var grade = el('div', 'crm-grade');

        var cartaoFunil = cartao('Funil de conversão',
            'Do primeiro acesso até a compra, contando a partir de ' +
            '22/12/2026 dentro dos últimos ' + estado.dias +
            ' dias. A taxa ao lado compara com a etapa anterior.');
        var etapas = [
            ['Acessos', funil.acessos, null],
            ['Cadastros', funil.cadastros, funil.acessos],
            ['Agendamentos', funil.agendamentos, funil.cadastros],
            ['Compras', funil.compras, funil.agendamentos]
        ];
        var maior = Math.max(funil.acessos, 1);
        var listaFunil = el('div', 'crm-funil');
        etapas.forEach(function (etapa) {
            var linha = el('div', 'crm-funil-etapa');
            linha.appendChild(el('span', 'crm-barra-rotulo', etapa[0]));
            var trilho = el('div', 'crm-barra-trilho');
            var preenche = el('div', 'crm-barra-preenche');
            preenche.style.width =
                Math.max(2, etapa[1] / maior * 100) + '%';
            trilho.appendChild(preenche);
            linha.appendChild(trilho);
            var valor = el('span', 'crm-barra-valor',
                formatarNumero(etapa[1]));
            if (etapa[2] != null) {
                valor.appendChild(el('span', 'crm-funil-taxa',
                    '  (' + taxa(etapa[1], etapa[2]) + ' da etapa anterior)'));
            }
            linha.appendChild(valor);
            listaFunil.appendChild(linha);
        });
        cartaoFunil.appendChild(listaFunil);
        if (funil.acessos) {
            cartaoFunil.appendChild(el('p', null,
                'Conversão geral: ' + taxa(funil.compras, funil.acessos) +
                ' dos acessos viraram compra e ' +
                taxa(funil.cadastros, funil.acessos) + ' viraram cadastro.'));
        }
        grade.appendChild(cartaoFunil);

        var cartaoCuidado = cartao('Para cuidar hoje',
            'Pendências de relacionamento registradas no CRM.');
        var pendencias = [
            ['Tarefas pendentes', resumo.tarefas_pendentes],
            ['Tarefas vencidas', resumo.tarefas_vencidas],
            ['Clientes sem compra', clientesResumo.sem_compra],
            ['Clientes inativos', clientesResumo.inativos],
            ['Campanhas preparadas', resumo.campanhas_preparadas]
        ].filter(function (item) { return item[1] != null; });
        if (pendencias.length) {
            cartaoCuidado.appendChild(barras(pendencias.map(function (item) {
                return { rotulo: item[0], valor: item[1] };
            }), 'Nada pendente por aqui.'));
        } else {
            cartaoCuidado.appendChild(estadoVazio(
                'Assim que houver tarefas e campanhas, os números aparecem aqui.'));
        }
        grade.appendChild(cartaoCuidado);
        caixa.appendChild(grade);
    }


    // ---------- Conversão ----------

    function renderizarConversao(caixa) {
        var funil = dadosFunil();
        caixa.appendChild(introducao('Da visita à compra',
            'Veja quantas pessoas avançaram em cada etapa. A porcentagem compara uma etapa com a anterior; por exemplo, cadastro dividido pelas visitas.'));
        if (!funil.acessos) caixa.appendChild(avisoAcessosNovos());
        var grade = el('div', 'crm-grade');
        var cartaoFunil = cartao('Etapas do caminho do cliente',
            'Funil contando a partir de 22/12/2026, dentro do período escolhido: acessos, cadastros, agendamentos e pedidos anteriores a essa data não entram. Quem comprou pode ter visitado o site antes, por isso uma taxa pode passar de 100% no começo.');
        var etapas = [
            ['1. Visitaram o site', funil.acessos, null, 'sessões registradas'],
            ['2. Criaram cadastro', funil.cadastros, funil.acessos, 'contas novas'],
            ['3. Fizeram agendamento', funil.agendamentos, funil.cadastros, 'serviços marcados, sem cancelados'],
            ['4. Concluíram um pedido', funil.compras, funil.agendamentos, 'pedidos concluídos']
        ];
        var maior = Math.max(funil.acessos, funil.cadastros, funil.agendamentos, funil.compras, 1);
        var lista = el('div', 'crm-funil');
        etapas.forEach(function (etapa) {
            var linha = el('div', 'crm-funil-etapa');
            linha.appendChild(el('span', 'crm-barra-rotulo', etapa[0]));
            var trilho = el('div', 'crm-barra-trilho');
            var preenche = el('div', 'crm-barra-preenche');
            preenche.style.width = Math.max(2, etapa[1] / maior * 100) + '%';
            trilho.appendChild(preenche); linha.appendChild(trilho);
            var valor = el('span', 'crm-barra-valor', formatarNumero(etapa[1]));
            valor.appendChild(el('span', 'crm-funil-taxa', etapa[2] == null
                ? '  ' + etapa[3]
                : '  (' + taxa(etapa[1], etapa[2]) + ' da etapa anterior)'));
            linha.appendChild(valor); lista.appendChild(linha);
        });
        cartaoFunil.appendChild(lista);
        cartaoFunil.appendChild(el('p', null, funil.acessos
            ? 'Leitura rápida: de cada 100 visitas, cerca de ' +
              taxa(funil.cadastros, funil.acessos) + ' viraram cadastro e ' +
              taxa(funil.compras, funil.acessos) + ' viraram pedido concluído.'
            : 'Assim que as visitas forem registradas, esta leitura aparece aqui.'));
        grade.appendChild(cartaoFunil);
        var porDia = cartao('Movimento por dia',
            'Visitas, cadastros, agendamentos e pedidos concluídos em cada dia.');
        porDia.appendChild(barras((estado.funilSerie || []).map(function (d) {
            return { rotulo: formatarData(d.dia), valor: d.acessos || 0,
                detalhe: formatarNumero(d.cadastros || 0) + ' cadastro(s), ' +
                    formatarNumero(d.agendamentos || 0) + ' agendamento(s), ' +
                    formatarNumero(d.pedidos_concluidos || 0) + ' pedido(s)' };
        }), 'Nenhum movimento registrado neste período ainda.'));
        grade.appendChild(porDia);
        caixa.appendChild(grade);
    }

    // ---------- Acessos ----------

    function renderizarAcessos(caixa) {
        var acessos = estado.acessos || {};
        var total = numero(acessos.total);
        caixa.appendChild(introducao('Quem visitou o site',
            'Visita é cada página aberta. Visitante único é uma sessão diferente, mesmo que a pessoa abra várias páginas. A contagem é anônima e não mostra nome de quem só visitou.'));
        if (!total) caixa.appendChild(avisoAcessosNovos());

        var indicadores = el('div', 'indicadores');
        [
            ['Acessos totais', formatarNumero(total),
                'Nos últimos ' + estado.dias + ' dias'],
            ['Visitantes únicos', formatarNumero(acessos.unicos),
                'Sessões diferentes'],
            ['Acessos por dia', formatarNumero(
                estado.dias ? Math.round(total / estado.dias) : 0),
                'Média do período'],
            ['Páginas visitadas', formatarNumero(
                (acessos.paginas || []).length), 'Endereços diferentes']
        ].forEach(function (item) {
            var artigo = el('article');
            artigo.appendChild(el('span', null, item[0]));
            artigo.appendChild(el('strong', null, item[1]));
            artigo.appendChild(el('small', null, item[2]));
            indicadores.appendChild(artigo);
        });
        caixa.appendChild(indicadores);

        var grade = el('div', 'crm-grade');

        var porDia = cartao('Visitas por dia', 'Quantidade de sessões em cada dia do período.');
        porDia.appendChild(barras(((acessos.por_dia && acessos.por_dia.length ? acessos.por_dia : estado.funilSerie) || []).map(function (dia) {
            return {
                rotulo: formatarData(dia.dia || dia.data),
                valor: dia.total != null ? dia.total : (dia.acessos || 0),
                detalhe: dia.cadastros != null ? formatarNumero(dia.cadastros) + ' cadastro(s)' : (dia.unicos != null ? formatarNumero(dia.unicos) + ' visitante(s)' : '')
            };
        }), 'Nenhum acesso registrado neste período ainda.'));
        grade.appendChild(porDia);

        var paginas = cartao('Páginas mais visitadas',
            'Onde as pessoas visitaram, com o nome da página e o caminho dela. A contagem mostra visitas e visitantes.');
        paginas.appendChild(barras((acessos.paginas || []).map(function (p) {
            return { rotulo: rotuloPagina(p.pagina || p.nome || '/'),
                valor: p.total,
                detalhe: p.unicos ? formatarNumero(p.unicos) + ' visitante(s)' : '' };
        }), 'Nenhuma página registrada neste período ainda.'));
        grade.appendChild(paginas);

        var origens = cartao('De onde vieram',
            'De qual site ou aplicativo a pessoa veio. Direto significa que ela digitou o endereço ou o navegador não informou a origem.');
        origens.appendChild(barras((acessos.origens || []).map(function (o) {
            return {
                rotulo: o.origem || o.nome || 'Direto / sem origem',
                valor: o.total,
                detalhe: o.unicos ? formatarNumero(o.unicos) + ' visitante(s)' : ''
            };
        }), 'Nenhuma origem registrada neste período ainda.'));
        grade.appendChild(origens);

        var dispositivos = cartao('Aparelho usado na visita', 'Ajuda a saber se o site precisa funcionar melhor no celular ou no computador.');
        var nomesDispositivo = {
            movel: 'Celular', tablet: 'Tablet', desktop: 'Computador'
        };
        dispositivos.appendChild(barras(
            (acessos.dispositivos || []).map(function (d) {
                return {
                    rotulo: nomesDispositivo[d.dispositivo] ||
                        d.dispositivo || d.nome || 'Outro',
                    valor: d.total,
                    detalhe: taxa(d.total, total)
                };
            }), 'Nenhum dispositivo registrado neste período ainda.'));
        grade.appendChild(dispositivos);

        var recentes = cartao('Últimas visitas registradas', 'As visitas mais recentes, sem identificar quem apenas navegou.');
        recentes.classList.add('crm-inteiro');
        var listaRecentes = acessos.recentes || [];
        if (!listaRecentes.length) {
            recentes.appendChild(estadoVazio(
                'Nenhum acesso recente para mostrar. A lista começa ' +
                'a encher a partir da publicação desta atualização.'));
        } else {
            var caixaTabela = el('div', 'crm-tabela-caixa');
            var tabela = el('table', 'crm-tabela');
            var cabeca = el('thead');
            var linhaCabeca = el('tr');
            ['Quando', 'Página', 'Origem', 'Dispositivo'].forEach(function (t) {
                linhaCabeca.appendChild(el('th', null, t));
            });
            cabeca.appendChild(linhaCabeca);
            tabela.appendChild(cabeca);
            var corpo = el('tbody');
            listaRecentes.forEach(function (acesso) {
                var linha = el('tr');
                linha.appendChild(el('td', null,
                    formatarDataHora(acesso.criado_em || acesso.quando)));
                linha.appendChild(el('td', null, rotuloPagina(acesso.pagina || '/')));
                linha.appendChild(el('td', null,
                    acesso.origem || acesso.referrer || 'Direto'));
                linha.appendChild(el('td', null,
                    nomesDispositivo[acesso.dispositivo] ||
                    acesso.dispositivo || '—'));
                corpo.appendChild(linha);
            });
            tabela.appendChild(corpo);
            caixaTabela.appendChild(tabela);
            recentes.appendChild(caixaTabela);
        }
        grade.appendChild(recentes);
        caixa.appendChild(grade);
    }

    // ---------- Clientes ----------

    function segmentosDisponiveis() {
        var vistos = {};
        var lista = [];
        SEGMENTOS.concat(estado.segmentosServidor.map(function (s) {
            return [s.chave || s.valor || s.nome,
                (s.rotulo || s.nome || s.chave) +
                (s.total != null ? ' (' + formatarNumero(s.total) + ')' : '')];
        })).forEach(function (item) {
            if (item[0] && !vistos[item[0]]) {
                vistos[item[0]] = true;
                lista.push(item);
            }
        });
        return lista;
    }

    function seloOptIn(valor, rotulo) {
        var selo = el('span', valor ? 'crm-selo-ok' : 'crm-selo-nao',
            rotulo + ': ' + (valor ? 'sim' : 'não'));
        return selo;
    }

    function renderizarClientes(caixa) {
        caixa.appendChild(introducao('Relacionamento com clientes',
            'Encontre um cliente, veja compras, agendamentos, pets e pontos, organize etiquetas e tarefas e acompanhe em que etapa do atendimento ele está.'));
        var cartaoClientes = cartao('Clientes e relacionamento',
            'Busque, filtre por segmento, etiqueta ou etapa de ' +
            'atendimento e toque em um cliente para ver o histórico, ' +
            'notas e tarefas.');

        var filtros = el('div', 'crm-filtros');

        var rotuloBusca = el('label', null, 'Buscar por nome, e-mail ou WhatsApp');
        var busca = el('input');
        busca.type = 'search';
        busca.placeholder = 'Ex.: Maria, maria@… ou 99999';
        busca.value = estado.filtros.busca;
        rotuloBusca.appendChild(busca);
        filtros.appendChild(rotuloBusca);

        var rotuloSegmento = el('label', null, 'Segmento');
        var segmento = el('select');
        segmentosDisponiveis().forEach(function (item) {
            var opcao = el('option', null, item[1]);
            opcao.value = item[0];
            if (item[0] === estado.filtros.segmento) opcao.selected = true;
            segmento.appendChild(opcao);
        });
        rotuloSegmento.appendChild(segmento);
        filtros.appendChild(rotuloSegmento);

        var rotuloEtiqueta = el('label', null, 'Etiqueta');
        var etiqueta = el('select');
        var opcaoTodas = el('option', null, 'Todas as etiquetas');
        opcaoTodas.value = '';
        etiqueta.appendChild(opcaoTodas);
        estado.etiquetasServidor.forEach(function (item) {
            var nome = typeof item === 'string' ? item : item.nome;
            if (!nome) return;
            var opcao = el('option', null, nome +
                (item.total != null
                    ? ' (' + formatarNumero(item.total) + ')' : ''));
            opcao.value = nome;
            if (nome === estado.filtros.etiqueta) opcao.selected = true;
            etiqueta.appendChild(opcao);
        });
        rotuloEtiqueta.appendChild(etiqueta);
        filtros.appendChild(rotuloEtiqueta);

        var rotuloFunil = el('label', null, 'Etapa de atendimento');
        var funil = el('select');
        var opcaoEtapas = el('option', null, 'Todas as etapas');
        opcaoEtapas.value = '';
        funil.appendChild(opcaoEtapas);
        ETAPAS_FUNIL.forEach(function (item) {
            var opcao = el('option', null, item[1]);
            opcao.value = item[0];
            if (item[0] === estado.filtros.funil) opcao.selected = true;
            funil.appendChild(opcao);
        });
        rotuloFunil.appendChild(funil);
        filtros.appendChild(rotuloFunil);
        cartaoClientes.appendChild(filtros);

        var aplicar = function () {
            estado.filtros = {
                busca: busca.value.trim(),
                segmento: segmento.value,
                etiqueta: etiqueta.value,
                funil: funil.value
            };
            estado.paginaClientes = 1;
            carregarClientes();
        };
        var temporizadorBusca = null;
        busca.addEventListener('input', function () {
            window.clearTimeout(temporizadorBusca);
            temporizadorBusca = window.setTimeout(aplicar, 450);
        });
        [segmento, etiqueta, funil].forEach(function (campo) {
            campo.addEventListener('change', aplicar);
        });

        var listaCaixa = el('div');
        listaCaixa.id = 'crm-lista-clientes';
        cartaoClientes.appendChild(listaCaixa);
        caixa.appendChild(cartaoClientes);

        var detalhe = el('div');
        detalhe.id = 'crm-detalhe-cliente';
        caixa.appendChild(detalhe);

        desenharListaClientes();
        if (estado.clienteAberto) desenharDetalheCliente();
    }

    function desenharListaClientes() {
        var listaCaixa = document.getElementById('crm-lista-clientes');
        if (!listaCaixa) return;
        listaCaixa.replaceChildren();

        if (!estado.clientes.length) {
            listaCaixa.appendChild(estadoVazio(
                'Nenhum cliente encontrado. Limpe a busca ou escolha outro segmento, etiqueta ou etapa.'));
            return;
        }

        listaCaixa.appendChild(el('p', null,
            formatarNumero(estado.totalClientes || estado.clientes.length) +
            ' cliente(s) neste recorte.'));

        var caixaTabela = el('div', 'crm-tabela-caixa');
        var tabela = el('table', 'crm-tabela');
        var cabeca = el('thead');
        var linhaCabeca = el('tr');
        ['Cliente', 'Plano e pontos', 'Compras e agendamentos',
         'Etapa', 'Etiquetas', 'Última atividade'].forEach(function (t) {
            linhaCabeca.appendChild(el('th', null, t));
        });
        cabeca.appendChild(linhaCabeca);
        tabela.appendChild(cabeca);

        var corpo = el('tbody');
        estado.clientes.forEach(function (cliente) {
            var linha = el('tr');
            linha.tabIndex = 0;
            linha.setAttribute('aria-label',
                'Abrir detalhe de ' + (cliente.nome || 'cliente'));

            var celulaNome = el('td');
            celulaNome.appendChild(el('strong', null,
                cliente.nome || cliente.full_name || 'Sem nome'));
            celulaNome.appendChild(el('span', 'crm-sub',
                [cliente.email, cliente.whatsapp]
                    .filter(Boolean).join(' · ')));
            var optIn = cliente.opt_in || {};
            var linhaOptIn = el('span', 'crm-sub');
            linhaOptIn.appendChild(seloOptIn(
                optIn.whatsapp != null ? optIn.whatsapp
                    : cliente.opt_in_whatsapp, 'WhatsApp'));
            linhaOptIn.appendChild(document.createTextNode(' · '));
            linhaOptIn.appendChild(seloOptIn(
                optIn.email != null ? optIn.email
                    : cliente.opt_in_email, 'E-mail'));
            celulaNome.appendChild(linhaOptIn);
            linha.appendChild(celulaNome);

            linha.appendChild(el('td', null,
                (cliente.plano || 'Grátis') +
                (cliente.pontos != null
                    ? ' · ' + formatarNumero(cliente.pontos) + ' pontos'
                    : '') +
                (cliente.status ? ' · ' + cliente.status : '')));
            linha.appendChild(el('td', null,
                formatarNumero(cliente.total_compras) + ' compra(s) · ' +
                formatarNumero(cliente.total_agendamentos) +
                ' agendamento(s)' +
                (cliente.valor_total_compras != null
                    ? ' · ' + formatarMoeda(cliente.valor_total_compras)
                    : '')));
            linha.appendChild(el('td', null,
                rotuloDe(ETAPAS_FUNIL,
                    cliente.funil_etapa || cliente.etapa_funil || 'novo')));

            var celulaEtiquetas = el('td');
            var etiquetas = el('div', 'crm-etiquetas');
            (cliente.etiquetas || []).forEach(function (item) {
                etiquetas.appendChild(el('span', 'crm-etiqueta',
                    typeof item === 'string' ? item : item.nome));
            });
            if (!etiquetas.children.length) {
                etiquetas.appendChild(el('span', 'crm-selo-nao', '—'));
            }
            celulaEtiquetas.appendChild(etiquetas);
            linha.appendChild(celulaEtiquetas);

            linha.appendChild(el('td', null,
                formatarData(cliente.ultima_atividade ||
                    cliente.ultimo_acesso || cliente.criado_em)));

            var abrir = function () { abrirCliente(cliente.id); };
            linha.addEventListener('click', abrir);
            linha.addEventListener('keydown', function (evento) {
                if (evento.key === 'Enter' || evento.key === ' ') {
                    evento.preventDefault();
                    abrir();
                }
            });
            corpo.appendChild(linha);
        });
        tabela.appendChild(corpo);
        caixaTabela.appendChild(tabela);
        listaCaixa.appendChild(caixaTabela);

        var paginacao = el('div', 'crm-paginacao');
        var anterior = el('button', 'botao secundario', 'Anterior');
        anterior.type = 'button';
        anterior.disabled = estado.paginaClientes <= 1;
        anterior.addEventListener('click', function () {
            estado.paginaClientes -= 1;
            carregarClientes();
        });
        var proxima = el('button', 'botao secundario', 'Próxima');
        proxima.type = 'button';
        proxima.disabled = estado.clientes.length < 20 ||
            estado.paginaClientes * 20 >=
                numero(estado.totalClientes || estado.clientes.length);
        proxima.addEventListener('click', function () {
            estado.paginaClientes += 1;
            carregarClientes();
        });
        paginacao.appendChild(anterior);
        paginacao.appendChild(el('span', null,
            'Página ' + estado.paginaClientes));
        paginacao.appendChild(proxima);
        listaCaixa.appendChild(paginacao);
    }

    async function carregarClientes() {
        var listaCaixa = document.getElementById('crm-lista-clientes');
        if (listaCaixa) {
            listaCaixa.replaceChildren(
                estadoVazio('Carregando clientes…'));
        }
        var parametros = new URLSearchParams();
        if (estado.filtros.busca) {
            parametros.set('busca', estado.filtros.busca);
        }
        if (estado.filtros.segmento &&
                estado.filtros.segmento !== 'todos') {
            parametros.set('segmento', estado.filtros.segmento);
        }
        if (estado.filtros.etiqueta) {
            parametros.set('etiqueta', estado.filtros.etiqueta);
        }
        if (estado.filtros.funil) {
            parametros.set('funil', estado.filtros.funil);
        }
        parametros.set('pagina', String(estado.paginaClientes));
        try {
            var resultado = await chamarApi(
                '/api/admin/crm/clientes?' + parametros.toString(),
                { method: 'GET' });
            estado.clientesCarregados = true;
            estado.clientes = resultado.clientes || resultado.itens || [];
            estado.totalClientes = numero(
                resultado.total != null ? resultado.total
                    : estado.clientes.length);
            if (Array.isArray(resultado.segmentos)) {
                estado.segmentosServidor = resultado.segmentos;
            }
            if (Array.isArray(resultado.etiquetas)) {
                estado.etiquetasServidor = resultado.etiquetas;
            }
            // Na primeira carga os filtros ganham segmentos e
            // etiquetas do servidor: redesenha a aba uma vez,
            // mantendo o que já estava escolhido. Depois, só a
            // lista muda (sem roubar o foco da busca).
            if (estado.aba === 'clientes' && !estado.filtrosCompletos &&
                    (estado.segmentosServidor.length ||
                     estado.etiquetasServidor.length)) {
                estado.filtrosCompletos = true;
                renderizarAba();
            } else {
                desenharListaClientes();
            }
        } catch (erro) {
            if (listaCaixa) {
                listaCaixa.replaceChildren(estadoVazio(
                    'Não foi possível carregar os clientes: ' +
                    erro.message));
            }
        }
    }

    async function abrirCliente(id) {
        if (id == null) return;
        var detalhe = document.getElementById('crm-detalhe-cliente');
        if (detalhe) {
            detalhe.replaceChildren(estadoVazio('Carregando cliente…'));
        }
        try {
            estado.clienteAberto = await chamarApi(
                '/api/admin/crm/clientes/' + encodeURIComponent(id),
                { method: 'GET' });
            desenharDetalheCliente();
            var caixaDetalhe =
                document.getElementById('crm-detalhe-cliente');
            if (caixaDetalhe) {
                caixaDetalhe.scrollIntoView({
                    behavior: 'smooth', block: 'start'
                });
            }
        } catch (erro) {
            if (detalhe) {
                detalhe.replaceChildren(estadoVazio(
                    'Não foi possível abrir o cliente: ' + erro.message));
            }
        }
    }

    function retornoForm(formulario, texto, tipo) {
        var retorno = formulario.querySelector('.crm-retorno');
        if (!retorno) {
            retorno = el('p', 'crm-retorno');
            retorno.setAttribute('aria-live', 'polite');
            formulario.appendChild(retorno);
        }
        retorno.textContent = texto || '';
        retorno.className = 'crm-retorno' + (tipo ? ' ' + tipo : '');
    }

    function desenharDetalheCliente() {
        var detalhe = document.getElementById('crm-detalhe-cliente');
        var dados = estado.clienteAberto;
        if (!detalhe || !dados) return;
        var cliente = dados.cliente || dados;
        var id = cliente.id;
        detalhe.replaceChildren();

        var caixa = cartao(
            cliente.nome || cliente.full_name || 'Cliente',
            [cliente.email, cliente.whatsapp,
             'Cliente desde ' + formatarData(cliente.criado_em),
             'Plano ' + (cliente.plano || 'Grátis'),
             cliente.pontos != null
                 ? formatarNumero(cliente.pontos) + ' pontos' : '']
                .filter(Boolean).join(' · '));
        caixa.classList.add('crm-detalhe');

        var fechar = el('button', 'botao secundario', 'Fechar detalhe');
        fechar.type = 'button';
        fechar.addEventListener('click', function () {
            estado.clienteAberto = null;
            detalhe.replaceChildren();
        });
        caixa.appendChild(fechar);

        // Etapa do funil de atendimento
        var formFunil = el('form', 'crm-form');
        var linhaFunil = el('div', 'crm-linha');
        var rotuloEtapa = el('label', null, 'Etapa de atendimento');
        var seletorEtapa = el('select');
        ETAPAS_FUNIL.forEach(function (item) {
            var opcao = el('option', null, item[1]);
            opcao.value = item[0];
            if (item[0] === (cliente.funil_etapa ||
                    cliente.etapa_funil || 'novo')) {
                opcao.selected = true;
            }
            seletorEtapa.appendChild(opcao);
        });
        rotuloEtapa.appendChild(seletorEtapa);
        linhaFunil.appendChild(rotuloEtapa);
        var salvarEtapa = el('button', 'botao', 'Salvar etapa');
        salvarEtapa.type = 'submit';
        linhaFunil.appendChild(salvarEtapa);
        formFunil.appendChild(linhaFunil);
        formFunil.addEventListener('submit', async function (evento) {
            evento.preventDefault();
            try {
                await chamarApi('/api/admin/crm/clientes/' +
                    encodeURIComponent(id) + '/funil', {
                    method: 'PATCH',
                    body: JSON.stringify({ etapa: seletorEtapa.value })
                });
                cliente.funil_etapa = seletorEtapa.value;
                retornoForm(formFunil, 'Etapa atualizada.', 'ok');
                carregarClientes();
            } catch (erro) {
                retornoForm(formFunil, erro.message, 'erro');
            }
        });
        caixa.appendChild(formFunil);

        // Etiquetas
        caixa.appendChild(el('h4', null, 'Etiquetas'));
        var etiquetas = el('div', 'crm-etiquetas');
        (dados.etiquetas || cliente.etiquetas || [])
            .forEach(function (item) {
                var nome = typeof item === 'string' ? item : item.nome;
                if (!nome) return;
                var chip = el('span', 'crm-etiqueta', nome);
                var remover = el('button', null, '×');
                remover.type = 'button';
                remover.setAttribute('aria-label',
                    'Remover etiqueta ' + nome);
                remover.addEventListener('click', async function () {
                    try {
                        await chamarApi('/api/admin/crm/clientes/' +
                            encodeURIComponent(id) + '/etiquetas/' +
                            encodeURIComponent(nome),
                            { method: 'DELETE' });
                        abrirCliente(id);
                        carregarClientes();
                    } catch (erro) {
                        window.alert(erro.message);
                    }
                });
                chip.appendChild(remover);
                etiquetas.appendChild(chip);
            });
        if (!etiquetas.children.length) {
            etiquetas.appendChild(el('span', 'crm-selo-nao',
                'Nenhuma etiqueta ainda.'));
        }
        caixa.appendChild(etiquetas);

        var formEtiqueta = el('form', 'crm-form');
        var linhaEtiqueta = el('div', 'crm-linha');
        var rotuloEtiqueta = el('label', null, 'Nova etiqueta');
        var campoEtiqueta = el('input');
        campoEtiqueta.maxLength = 60;
        campoEtiqueta.placeholder = 'Ex.: aniversário em maio, pet idoso';
        rotuloEtiqueta.appendChild(campoEtiqueta);
        linhaEtiqueta.appendChild(rotuloEtiqueta);
        var adicionarEtiqueta = el('button', 'botao secundario',
            'Adicionar etiqueta');
        adicionarEtiqueta.type = 'submit';
        linhaEtiqueta.appendChild(adicionarEtiqueta);
        formEtiqueta.appendChild(linhaEtiqueta);
        formEtiqueta.addEventListener('submit', async function (evento) {
            evento.preventDefault();
            var nome = campoEtiqueta.value.trim();
            if (!nome) return;
            try {
                await chamarApi('/api/admin/crm/clientes/' +
                    encodeURIComponent(id) + '/etiquetas', {
                    method: 'POST',
                    body: JSON.stringify({ nome: nome })
                });
                abrirCliente(id);
                carregarClientes();
            } catch (erro) {
                retornoForm(formEtiqueta, erro.message, 'erro');
            }
        });
        caixa.appendChild(formEtiqueta);

        var grade = el('div', 'crm-detalhe-grade');

        // Histórico (compras, agendamentos, pontos, acessos ligados)
        var historico = el('div');
        historico.appendChild(el('h4', null, 'Histórico'));
        var pets = dados.pets || cliente.pets || [];
        if (pets.length) {
            historico.appendChild(el('p', null, 'Pets: ' + pets.map(
                function (pet) {
                    return pet.nome + (pet.especie
                        ? ' (' + pet.especie + ')' : '');
                }).join(', ')));
        }
        var eventos = dados.historico || dados.eventos || [];
        if (!eventos.length) {
            historico.appendChild(estadoVazio(
                'Nenhum histórico registrado ainda.'));
        } else {
            var linhaTempo = el('div', 'crm-linha-tempo');
            eventos.forEach(function (evento) {
                var item = el('div', 'crm-evento');
                item.appendChild(el('strong', null,
                    evento.titulo || evento.tipo || 'Registro'));
                item.appendChild(el('small', null,
                    formatarDataHora(evento.criado_em || evento.quando) +
                    (evento.valor != null
                        ? ' · ' + formatarMoeda(evento.valor) : '')));
                if (evento.descricao) {
                    item.appendChild(el('p', null, evento.descricao));
                }
                linhaTempo.appendChild(item);
            });
            historico.appendChild(linhaTempo);
        }
        grade.appendChild(historico);

        // Notas e tarefas
        var cuidado = el('div');
        cuidado.appendChild(el('h4', null, 'Notas internas'));
        var notas = dados.notas || [];
        if (!notas.length) {
            cuidado.appendChild(estadoVazio('Nenhuma nota ainda.'));
        } else {
            notas.forEach(function (nota) {
                var item = el('div', 'crm-evento');
                item.appendChild(el('small', null,
                    formatarDataHora(nota.criado_em) +
                    (nota.autor ? ' · ' + nota.autor : '')));
                item.appendChild(el('p', null, nota.texto || ''));
                if (nota.id != null) {
                    var excluirNota = el('button', 'botao secundario',
                        'Excluir nota');
                    excluirNota.type = 'button';
                    excluirNota.addEventListener('click', async function () {
                        try {
                            await chamarApi('/api/admin/crm/clientes/' +
                                encodeURIComponent(id) + '/notas/' +
                                encodeURIComponent(nota.id),
                                { method: 'DELETE' });
                            abrirCliente(id);
                        } catch (erro) {
                            window.alert(erro.message);
                        }
                    });
                    item.appendChild(excluirNota);
                }
                cuidado.appendChild(item);
            });
        }

        var formNota = el('form', 'crm-form');
        var rotuloNota = el('label', null, 'Nova nota (só a loja vê)');
        var campoNota = el('textarea');
        campoNota.rows = 3;
        campoNota.maxLength = 2000;
        campoNota.placeholder =
            'Ex.: prefere banho no sábado de manhã; pet tem alergia a…';
        rotuloNota.appendChild(campoNota);
        formNota.appendChild(rotuloNota);
        var salvarNota = el('button', 'botao secundario', 'Salvar nota');
        salvarNota.type = 'submit';
        formNota.appendChild(salvarNota);
        formNota.addEventListener('submit', async function (evento) {
            evento.preventDefault();
            var texto = campoNota.value.trim();
            if (!texto) return;
            try {
                await chamarApi('/api/admin/crm/clientes/' +
                    encodeURIComponent(id) + '/notas', {
                    method: 'POST',
                    body: JSON.stringify({ texto: texto })
                });
                abrirCliente(id);
            } catch (erro) {
                retornoForm(formNota, erro.message, 'erro');
            }
        });
        cuidado.appendChild(formNota);

        cuidado.appendChild(el('h4', null, 'Tarefas de acompanhamento'));
        var tarefas = dados.tarefas || [];
        if (!tarefas.length) {
            cuidado.appendChild(estadoVazio('Nenhuma tarefa ainda.'));
        } else {
            tarefas.forEach(function (tarefa) {
                var linha = el('div', 'crm-tarefa');
                var marcar = el('input');
                marcar.type = 'checkbox';
                marcar.checked = Boolean(tarefa.concluida);
                marcar.setAttribute('aria-label',
                    'Marcar tarefa como concluída: ' + tarefa.titulo);
                marcar.addEventListener('change', async function () {
                    try {
                        await chamarApi('/api/admin/crm/clientes/' +
                            encodeURIComponent(id) + '/tarefas/' +
                            encodeURIComponent(tarefa.id), {
                            method: 'PATCH',
                            body: JSON.stringify({
                                concluida: marcar.checked
                            })
                        });
                        abrirCliente(id);
                    } catch (erro) {
                        marcar.checked = !marcar.checked;
                        window.alert(erro.message);
                    }
                });
                linha.appendChild(marcar);
                var textos = el('div');
                textos.appendChild(el('span',
                    tarefa.concluida ? 'crm-feita' : null,
                    tarefa.titulo || 'Tarefa'));
                if (tarefa.vencimento) {
                    textos.appendChild(el('small', null,
                        'Vence em ' + formatarData(tarefa.vencimento)));
                }
                if (tarefa.descricao) {
                    textos.appendChild(el('small', null,
                        tarefa.descricao));
                }
                linha.appendChild(textos);
                cuidado.appendChild(linha);
            });
        }

        var formTarefa = el('form', 'crm-form');
        var linhaTarefa = el('div', 'crm-linha');
        var rotuloTarefa = el('label', null, 'Nova tarefa');
        var campoTarefa = el('input');
        campoTarefa.maxLength = 160;
        campoTarefa.placeholder = 'Ex.: ligar para confirmar o retorno';
        rotuloTarefa.appendChild(campoTarefa);
        linhaTarefa.appendChild(rotuloTarefa);
        var rotuloVencimento = el('label', null, 'Vencimento');
        var campoVencimento = el('input');
        campoVencimento.type = 'date';
        rotuloVencimento.appendChild(campoVencimento);
        linhaTarefa.appendChild(rotuloVencimento);
        var salvarTarefa = el('button', 'botao secundario',
            'Adicionar tarefa');
        salvarTarefa.type = 'submit';
        linhaTarefa.appendChild(salvarTarefa);
        formTarefa.appendChild(linhaTarefa);
        formTarefa.addEventListener('submit', async function (evento) {
            evento.preventDefault();
            var titulo = campoTarefa.value.trim();
            if (!titulo) return;
            try {
                await chamarApi('/api/admin/crm/clientes/' +
                    encodeURIComponent(id) + '/tarefas', {
                    method: 'POST',
                    body: JSON.stringify({
                        titulo: titulo,
                        vencimento: campoVencimento.value || null
                    })
                });
                abrirCliente(id);
            } catch (erro) {
                retornoForm(formTarefa, erro.message, 'erro');
            }
        });
        cuidado.appendChild(formTarefa);
        grade.appendChild(cuidado);

        caixa.appendChild(grade);
        detalhe.appendChild(caixa);
    }

    // ---------- Campanhas (preparar, sem envio automático) ----------

    function renderizarCampanhas(caixa) {
        caixa.appendChild(introducao('Campanhas para clientes',
            'Prepare uma mensagem para um grupo de clientes. Só entra quem autorizou receber ofertas no canal escolhido.'));
        var aviso = el('p', 'crm-aviso');
        aviso.appendChild(el('strong', null, 'Sem envio automático: '));
        aviso.appendChild(document.createTextNode(
            'aqui você prepara a campanha e escolhe quem pode receber ' +
            '(só clientes que autorizaram receber ofertas nesse canal). O disparo ' +
            'depende das integrações pendentes — domínio de e-mail ' +
            'verificado e WhatsApp oficial configurado — e só acontece ' +
            'depois da sua aprovação, fora desta tela.'));
        caixa.appendChild(aviso);

        var grade = el('div', 'crm-grade');

        var nova = cartao('Preparar campanha',
            'Fica salva como rascunho ou preparada. Nada é enviado agora.');
        var formulario = el('form', 'crm-form');

        var rotuloNome = el('label', null, 'Nome da campanha');
        var campoNome = el('input');
        campoNome.maxLength = 120;
        campoNome.required = true;
        campoNome.placeholder = 'Ex.: Banho com hidratação em janeiro';
        rotuloNome.appendChild(campoNome);
        formulario.appendChild(rotuloNome);

        var linha = el('div', 'crm-linha');
        var rotuloCanal = el('label', null, 'Canal');
        var campoCanal = el('select');
        [['whatsapp', 'WhatsApp (só quem autorizou)'],
         ['email', 'E-mail (só quem autorizou)']].forEach(function (item) {
            var opcao = el('option', null, item[1]);
            opcao.value = item[0];
            campoCanal.appendChild(opcao);
        });
        rotuloCanal.appendChild(campoCanal);
        linha.appendChild(rotuloCanal);

        var rotuloSegmento = el('label', null, 'Quem pode receber');
        var campoSegmento = el('select');
        segmentosDisponiveis()
            .filter(function (item) { return item[0] !== 'todos'; })
            .concat([['todos_opt_in', 'Todos que autorizaram nesse canal']])
            .forEach(function (item) {
                var opcao = el('option', null, item[1]);
                opcao.value = item[0];
                campoSegmento.appendChild(opcao);
            });
        campoSegmento.value = 'todos_opt_in';
        rotuloSegmento.appendChild(campoSegmento);
        linha.appendChild(rotuloSegmento);
        formulario.appendChild(linha);

        var rotuloMensagem = el('label', null, 'Mensagem');
        var campoMensagem = el('textarea');
        campoMensagem.rows = 5;
        campoMensagem.maxLength = 2000;
        campoMensagem.required = true;
        campoMensagem.placeholder =
            'Escreva como falaria com a cliente. Use {nome} para o ' +
            'primeiro nome e {pet} para o nome do pet, se o sistema ' +
            'substituir na hora do envio aprovado.';
        rotuloMensagem.appendChild(campoMensagem);
        formulario.appendChild(rotuloMensagem);

        var salvar = el('button', 'botao', 'Salvar como rascunho');
        salvar.type = 'submit';
        formulario.appendChild(salvar);
        formulario.addEventListener('submit', async function (evento) {
            evento.preventDefault();
            salvar.disabled = true;
            try {
                await chamarApi('/api/admin/crm/campanhas', {
                    method: 'POST',
                    body: JSON.stringify({
                        nome: campoNome.value.trim(),
                        canal: campoCanal.value,
                        segmento: campoSegmento.value,
                        mensagem: campoMensagem.value.trim(),
                        status: 'rascunho'
                    })
                });
                retornoForm(formulario,
                    'Campanha salva como rascunho. Nada foi enviado.',
                    'ok');
                formulario.reset();
                campoSegmento.value = 'todos_opt_in';
                carregarCampanhas();
            } catch (erro) {
                retornoForm(formulario, erro.message, 'erro');
            } finally {
                salvar.disabled = false;
            }
        });
        nova.appendChild(formulario);
        grade.appendChild(nova);

        var lista = cartao('Campanhas preparadas');
        var listaCaixa = el('div', 'lista');
        listaCaixa.id = 'crm-lista-campanhas';
        lista.appendChild(listaCaixa);
        grade.appendChild(lista);
        caixa.appendChild(grade);

        desenharCampanhas();
    }

    function desenharCampanhas() {
        var listaCaixa = document.getElementById('crm-lista-campanhas');
        if (!listaCaixa) return;
        listaCaixa.replaceChildren();
        if (estado.campanhas === null) {
            listaCaixa.appendChild(estadoVazio('Carregando campanhas…'));
            return;
        }
        if (!estado.campanhas.length) {
            listaCaixa.appendChild(estadoVazio(
                'Nenhuma campanha preparada ainda. Preencha o formulário ao lado para guardar a primeira.'));
            return;
        }
        var nomesCanal = { whatsapp: 'WhatsApp', email: 'E-mail' };
        var nomesStatus = {
            rascunho: 'Rascunho',
            preparada: 'Preparada (aguardando integração e aprovação)',
            enviada: 'Enviada'
        };
        estado.campanhas.forEach(function (campanha) {
            var caixa = el('article', 'crm-campanha');
            caixa.appendChild(el('h4', null, campanha.nome || 'Campanha'));
            caixa.appendChild(el('p', null,
                (nomesCanal[campanha.canal] || campanha.canal || '') +
                ' · ' + rotuloDe(segmentosDisponiveis()
                    .concat([['todos_opt_in', 'Todos que autorizaram nesse canal']]),
                    campanha.segmento) +
                ' · ' + (nomesStatus[campanha.status] ||
                    campanha.status || 'Rascunho') +
                (campanha.publico_estimado != null
                    ? ' · pessoas que podem receber: ' +
                      formatarNumero(campanha.publico_estimado)
                    : '') +
                ' · criada em ' + formatarData(campanha.criado_em)));
            if (campanha.mensagem) {
                caixa.appendChild(el('p', null, campanha.mensagem));
            }

            var acoes = el('div', 'crm-acoes');
            if (campanha.status !== 'enviada') {
                var alternar = el('button', 'botao secundario',
                    campanha.status === 'preparada'
                        ? 'Voltar para rascunho'
                        : 'Marcar como preparada');
                alternar.type = 'button';
                alternar.addEventListener('click', async function () {
                    try {
                        await chamarApi('/api/admin/crm/campanhas/' +
                            encodeURIComponent(campanha.id), {
                            method: 'PATCH',
                            body: JSON.stringify({
                                status: campanha.status === 'preparada'
                                    ? 'rascunho' : 'preparada'
                            })
                        });
                        carregarCampanhas();
                    } catch (erro) {
                        window.alert(erro.message);
                    }
                });
                acoes.appendChild(alternar);

                var excluir = el('button', 'botao secundario', 'Excluir');
                excluir.type = 'button';
                excluir.addEventListener('click', async function () {
                    if (!window.confirm(
                            'Excluir a campanha "' +
                            (campanha.nome || '') + '"?')) return;
                    try {
                        await chamarApi('/api/admin/crm/campanhas/' +
                            encodeURIComponent(campanha.id),
                            { method: 'DELETE' });
                        carregarCampanhas();
                    } catch (erro) {
                        window.alert(erro.message);
                    }
                });
                acoes.appendChild(excluir);
            }
            caixa.appendChild(acoes);
            listaCaixa.appendChild(caixa);
        });
    }

    async function carregarCampanhas() {
        try {
            var resultado = await chamarApi('/api/admin/crm/campanhas',
                { method: 'GET' });
            estado.campanhas = resultado.campanhas || resultado.itens || [];
        } catch (erro) {
            estado.campanhas = [];
            var listaCaixa = document.getElementById('crm-lista-campanhas');
            if (listaCaixa) {
                listaCaixa.replaceChildren(estadoVazio(
                    'Não foi possível carregar as campanhas: ' +
                    erro.message));
                return;
            }
        }
        desenharCampanhas();
    }

    // ---------- Relatórios ----------

    function baixarCsv(nomeArquivo, linhas) {
        var csv = linhas.map(function (linha) {
            return linha.map(function (celula) {
                return '"' + String(celula == null ? '' : celula)
                    .replace(/"/g, '""') + '"';
            }).join(';');
        }).join('\r\n');
        var blob = new Blob(['\ufeff' + csv],
            { type: 'text/csv;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var link = el('a');
        link.href = url;
        link.download = nomeArquivo;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    function renderizarRelatorios(caixa) {
        var relatorios = estado.relatorios || {};
        var resumo = estado.resumo || {};
        var funil = dadosFunil();

        if (estado.erroRelatorios) {
            var aviso = el('p', 'crm-aviso');
            aviso.appendChild(el('strong', null, 'Relatório detalhado: '));
            aviso.appendChild(document.createTextNode(
                estado.erroRelatorios +
                ' Os números abaixo vêm do resumo e dos acessos, e a ' +
                'exportação continua funcionando.'));
            caixa.appendChild(aviso);
        }
        caixa.appendChild(introducao('Resultados da loja',
            'Valores de pedidos e serviços concluídos, produtos e serviços que mais venderam e de onde vieram os cadastros. Confira o período acima antes de comparar.'));
        if (!funil.acessos) caixa.appendChild(avisoAcessosNovos());

        var indicadores = el('div', 'indicadores');
        [
            ['Valor vendido no período', formatarMoeda(
                relatorios.receita != null ? relatorios.receita
                    : resumo.receita), 'Pedidos e serviços concluídos'],
            ['Valor médio por pedido', formatarMoeda(
                relatorios.ticket_medio != null ? relatorios.ticket_medio
                    : (funil.compras && resumo.receita
                        ? numero(resumo.receita) / funil.compras : 0)),
                'Total dos pedidos dividido pelos pedidos concluídos'],
            ['Visitas que viraram cadastro',
                taxa(funil.cadastros, funil.acessos),
                'Nos últimos ' + estado.dias + ' dias'],
            ['Visitas que viraram pedido',
                taxa(funil.compras, funil.acessos),
                'Nos últimos ' + estado.dias + ' dias'],
            ['Clientes recorrentes', formatarNumero(
                relatorios.clientes_recorrentes),
                'Clientes com duas ou mais compras/serviços concluídos'],
            ['Pontos do Clube', formatarNumero(
                relatorios.pontos_emitidos != null
                    ? relatorios.pontos_emitidos
                    : resumo.pontos_emitidos), 'Pontos entregues no período']
        ].forEach(function (item) {
            var artigo = el('article');
            artigo.appendChild(el('span', null, item[0]));
            artigo.appendChild(el('strong', null, item[1]));
            artigo.appendChild(el('small', null, item[2]));
            indicadores.appendChild(artigo);
        });
        caixa.appendChild(indicadores);

        var grade = el('div', 'crm-grade');

        var origensConversao = cartao('De onde vieram os cadastros',
            'Mostra a origem da visita de quem se cadastrou na mesma sessão. Quem já era cliente não entra nesta ligação.');
        origensConversao.appendChild(barras(
            (relatorios.origens_conversao || []).map(function (o) {
                return {
                    rotulo: o.origem || o.nome || 'Direto',
                    valor: o.cadastros != null ? o.cadastros : o.total,
                    detalhe: o.acessos != null ? formatarNumero(o.acessos) + ' visita(s)' : ''
                };
            }), 'Ainda não há cadastro ligado a uma visita neste período. Isso aparece quando a pessoa visita e se cadastra na mesma sessão.'));
        grade.appendChild(origensConversao);

        var servicos = cartao('Serviços mais vendidos',
            'Nome do serviço, quantidade concluída e valor vendido no período, do maior para o menor.');
        servicos.appendChild(ranking(relatorios.top_servicos || [],
            'atendimento(s) concluído(s)',
            'Nenhum serviço concluído neste período ainda. Quando um atendimento for concluído, o nome dele aparece aqui.'));
        grade.appendChild(servicos);

        var produtos = cartao('Produtos mais vendidos',
            'Nome do produto, quantidade vendida e valor vendido no período, do maior para o menor. Só entram pedidos concluídos.');
        produtos.appendChild(ranking(relatorios.top_produtos || [],
            'unidade(s) vendida(s)',
            'Nenhum produto vendido em pedido concluído neste período ainda. Quando um pedido for concluído, o nome do produto aparece aqui.'));
        grade.appendChild(produtos);

        var melhoresClientes = cartao('Clientes que mais compraram',
            'Valor total de pedidos e serviços concluídos de cada cliente.');
        melhoresClientes.appendChild(barras(
            (((relatorios.valor || {}).top_clientes) || []).map(function (c) {
                return { rotulo: c.nome || 'Cliente sem nome',
                    valor: (c.valor_total_centavos || 0) / 100,
                    detalhe: formatarNumero(c.conclusoes || 0) + ' compra(s)/serviço(s)' };
            }), 'Ainda não há cliente com compra ou serviço concluído para mostrar.'));
        grade.appendChild(melhoresClientes);

        var frequencia = relatorios.frequencia || {};
        var retorno = cartao('Quantas vezes os clientes voltaram',
            'Conta compras e serviços concluídos de cada cliente cadastrado.');
        retorno.appendChild(barras([
            { rotulo: 'Ainda não concluíram nada', valor: frequencia.sem_conclusao || 0 },
            { rotulo: 'Concluíram 1 vez', valor: frequencia.uma_conclusao || 0 },
            { rotulo: 'Concluíram 2 ou 3 vezes', valor: frequencia.duas_tres_conclusoes || 0 },
            { rotulo: 'Concluíram 4 vezes ou mais', valor: frequencia.quatro_ou_mais || 0 }
        ], 'Ainda não há clientes para medir o retorno.'));
        grade.appendChild(retorno);

        var exportar = cartao('Exportar',
            'Baixe os números em planilha (CSV) para guardar ou conferir.');
        var acoes = el('div', 'crm-acoes');

        var csvAcessos = el('button', 'botao secundario',
            'Acessos por dia (CSV)');
        csvAcessos.type = 'button';
        csvAcessos.addEventListener('click', function () {
            var linhas = [['dia', 'acessos', 'visitantes_unicos']];
            ((estado.acessos || {}).por_dia || []).forEach(function (dia) {
                linhas.push([dia.dia || dia.data || '', dia.total || 0,
                    dia.unicos || 0]);
            });
            baixarCsv('dengo-acessos-' + estado.dias + 'dias.csv', linhas);
        });
        acoes.appendChild(csvAcessos);

        var csvFunil = el('button', 'botao secundario', 'Funil (CSV)');
        csvFunil.type = 'button';
        csvFunil.addEventListener('click', function () {
            baixarCsv('dengo-funil-' + estado.dias + 'dias.csv', [
                ['periodo_dias', 'funil_contando_a_partir_de',
                 'acessos', 'cadastros', 'agendamentos',
                 'compras', 'taxa_cadastro', 'taxa_compra'],
                [estado.dias, '22/12/2026', funil.acessos, funil.cadastros,
                 funil.agendamentos, funil.compras,
                 taxa(funil.cadastros, funil.acessos),
                 taxa(funil.compras, funil.acessos)]
            ]);
        });
        acoes.appendChild(csvFunil);

        var csvRanking = el('button', 'botao secundario',
            'Produtos e serviços mais vendidos (CSV)');
        csvRanking.type = 'button';
        csvRanking.addEventListener('click', function () {
            var linhas = [['tipo', 'posicao', 'nome', 'quantidade', 'valor_vendido']];
            (relatorios.top_produtos || []).forEach(function (item, i) {
                linhas.push(['produto', i + 1, item.nome, item.total, item.receita]);
            });
            (relatorios.top_servicos || []).forEach(function (item, i) {
                linhas.push(['servico', i + 1, item.nome, item.total, item.receita]);
            });
            baixarCsv('dengo-mais-vendidos-' + estado.dias + 'dias.csv', linhas);
        });
        acoes.appendChild(csvRanking);

        var csvClientes = el('button', 'botao secundario',
            'Clientes do recorte atual (CSV)');
        csvClientes.type = 'button';
        csvClientes.addEventListener('click', function () {
            var linhas = [['nome', 'email', 'whatsapp', 'plano', 'pontos',
                'compras', 'agendamentos', 'etapa', 'etiquetas',
                'ultima_atividade']];
            estado.clientes.forEach(function (cliente) {
                linhas.push([
                    cliente.nome || cliente.full_name || '',
                    cliente.email || '', cliente.whatsapp || '',
                    cliente.plano || '', cliente.pontos || 0,
                    cliente.total_compras || 0,
                    cliente.total_agendamentos || 0,
                    cliente.funil_etapa || '',
                    (cliente.etiquetas || []).map(function (item) {
                        return typeof item === 'string' ? item : item.nome;
                    }).join(', '),
                    cliente.ultima_atividade || cliente.criado_em || ''
                ]);
            });
            baixarCsv('dengo-clientes.csv', linhas);
        });
        acoes.appendChild(csvClientes);
        exportar.appendChild(acoes);
        exportar.appendChild(el('p', null,
            'O CSV de clientes usa o recorte carregado na aba Clientes ' +
            '(busca e filtros atuais, página atual).'));
        grade.appendChild(exportar);
        caixa.appendChild(grade);
    }

    async function carregarRelatorios() {
        try {
            estado.relatorios = await chamarApi(
                '/api/admin/crm/relatorios?dias=' + estado.dias,
                { method: 'GET' });
            estado.erroRelatorios = '';
        } catch (erro) {
            estado.relatorios = {};
            estado.erroRelatorios = erro.status === 404
                ? 'a rota de relatórios ainda não está no ar.'
                : 'não foi possível carregar (' + erro.message + ').';
        }
        if (estado.aba === 'relatorios') renderizarAba();
    }

    // ---------- Carregamento e início ----------

    function renderizarAba() {
        var caixa = conteudo();
        if (!caixa) return;
        caixa.replaceChildren();
        if (estado.aba === 'visao') renderizarVisao(caixa);
        else if (estado.aba === 'acessos') renderizarAcessos(caixa);
        else if (estado.aba === 'conversao') renderizarConversao(caixa);
        else if (estado.aba === 'clientes') {
            renderizarClientes(caixa);
            if (!estado.clientesCarregados) carregarClientes();
        } else if (estado.aba === 'campanhas') {
            renderizarCampanhas(caixa);
            if (estado.campanhas === null) carregarCampanhas();
        } else if (estado.aba === 'relatorios') {
            renderizarRelatorios(caixa);
            if (estado.relatorios === null) carregarRelatorios();
        }
    }

    async function carregarTudo() {
        var caixa = conteudo();
        if (caixa && !estado.carregado) {
            caixa.replaceChildren(estadoVazio('Carregando CRM…'));
        }
        try {
            var resultados = await Promise.all([
                chamarApi('/api/admin/crm/resumo?dias=' + estado.dias,
                    { method: 'GET' }),
                chamarApi('/api/admin/crm/acessos?dias=' + estado.dias,
                    { method: 'GET' }),
                chamarApi('/api/admin/crm/funil?dias=' + estado.dias,
                    { method: 'GET' }).catch(function () { return {}; })
            ]);
            estado.resumo = resultados[0];
            estado.acessos = resultados[1];
            estado.funilSerie = (resultados[2] || {}).por_dia || [];
            estado.carregado = true;
            renderizarAba();
        } catch (erro) {
            mostrarErro(erro);
        }
    }

    async function iniciar() {
        // Confere o papel real da sessão antes de qualquer dado
        // do CRM: funcionário (ou cliente) não vê a seção.
        try {
            var resultado = await chamarApi('/api/auth/me',
                { method: 'GET' });
            var usuario = resultado.cliente || resultado.usuario || {};
            estado.autorizado = usuario.role === 'dono';
        } catch (erro) {
            estado.autorizado = false;
        }
        if (!estado.autorizado) {
            secao.remove();
            if (botaoMenu) botaoMenu.remove();
            return;
        }
        montarCasca();
        carregarTudo();
    }

    // Só busca os dados quando a proprietária abre a seção,
    // para a Central não ficar mais lenta para todo mundo.
    var iniciado = false;
    function iniciarUmaVez() {
        if (iniciado) return;
        iniciado = true;
        iniciar();
    }
    if (botaoMenu) {
        botaoMenu.addEventListener('click', iniciarUmaVez);
    }
    // Se a seção já nascer visível (mudança futura de navegação),
    // inicia do mesmo jeito.
    if (!secao.hidden) iniciarUmaVez();
})();
