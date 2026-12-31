// Área do veterinário — Dengo de Pata.
// Contrato: /api/veterinario (só role veterinario vinculado).
// Prontuário em linha do tempo única:
//   GET /api/veterinario/pets/:petId/prontuario
//     -> { pet, itens: [{ id, tipo, data, titulo, resumo,
//          veterinario_nome, agendamento_id, atendimento_id,
//          receita_id, arquivo_id, retorno_recomendado,
//          liberado_tutor, observacao_interna, detalhes }] }
//   Sem esse endpoint (API antiga), a linha do tempo é
//   montada no navegador a partir da ficha existente
//   (consultas, prontuários, receitas e arquivos).
// Receita em arquivo:
//   POST /api/veterinario/pets/:petId/receitas-arquivo
//     { titulo, data, arquivo_nome, mime_tipo,
//       conteudo_base64 } (PDF/JPEG/PNG/WebP, até 5 MB)
// Formulários clínicos fechados por padrão: abrem só pelos
// botões Novo atendimento/Nova receita/Novo arquivo/Nova
// foto (ou Editar), cancelam sem salvar e fecham ao salvar.
// Dados da API sempre via textContent/createElement.
(function () {
    'use strict';
    const API_BASE_URL =
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
            ? 'http://localhost:3000'
            : window.location.hostname.endsWith('.github.io')
                ? 'https://petshop.verticecorptech.com.br'
                : '';

    let perfil = null;
    let emailAcesso = ''; // só em Meu perfil, nunca no menu lateral
    let pacientesCache = [];
    let fichaAtual = null; // { paciente, consultas, prontuarios, receitas, arquivos }
    let petFichaId = null;
    let linhaTempoAtual = [];
    let linhaTempoFallback = false;
    let modoReceita = 'estruturada'; // ou 'arquivo'
    let modoArquivo = 'arquivo'; // ou 'foto'

    const elementoMensagem = document.getElementById('mensagem');
    /* Mesmo padrão da Central: aviso temporário, fecha no
       botão, some sozinho e é limpo ao trocar de aba. */
    let temporizadorMensagem = null;
    function limparMensagem() {
        if (temporizadorMensagem !== null) {
            window.clearTimeout(temporizadorMensagem);
            temporizadorMensagem = null;
        }
        if (elementoMensagem) {
            elementoMensagem.hidden = true;
            elementoMensagem.replaceChildren();
        }
    }
    function mostrarMensagem(texto, tipo) {
        if (!elementoMensagem) return;
        if (temporizadorMensagem !== null) {
            window.clearTimeout(temporizadorMensagem);
            temporizadorMensagem = null;
        }
        if (!texto) { limparMensagem(); return; }
        const fechar = criar('button', 'mensagem-fechar');
        fechar.type = 'button';
        fechar.setAttribute('aria-label', 'Fechar aviso');
        fechar.innerHTML = '<svg class="icone-svg" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" stroke-width="2" ' +
            'stroke-linecap="round" aria-hidden="true" ' +
            'focusable="false"><path d="M6 6l12 12"/>' +
            '<path d="M18 6L6 18"/></svg>';
        fechar.addEventListener('click', limparMensagem);
        elementoMensagem.replaceChildren(
            criar('span', 'mensagem-texto', texto), fechar);
        elementoMensagem.className = 'mensagem' + (tipo ? ' ' + tipo : '');
        elementoMensagem.hidden = false;
        temporizadorMensagem = window.setTimeout(limparMensagem, 5500);
    }
    async function chamarApi(caminho, opcoes) {
        const metodo = ((opcoes && opcoes.method) || 'GET')
            .toUpperCase();
        let resposta = null;
        let ultimoErro = null;
        const tentativas = (metodo === 'GET' ||
            caminho === '/api/auth/logout') ? 3 : 1;
        for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
            try {
                resposta = await fetch(API_BASE_URL + caminho, {
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    ...(opcoes || {})
                });
                if (resposta.status < 500 ||
                    tentativa === tentativas) break;
            } catch (erro) {
                ultimoErro = erro;
                if (tentativa === tentativas) throw erro;
            }
            await new Promise(r => setTimeout(r, 1200));
        }
        if (!resposta) throw ultimoErro;
        const resultado = await resposta.json().catch(() => null);
        if (!resposta.ok) {
            const erro = new Error((resultado && resultado.mensagem) ||
                'Não foi possível concluir a operação. Tente novamente.');
            erro.status = resposta.status;
            throw erro;
        }
        return resultado || {};
    }
    function criar(tag, classe, texto) {
        const el = document.createElement(tag);
        if (classe) el.className = classe;
        if (texto !== undefined && texto !== null) el.textContent = texto;
        return el;
    }
    function estadoVazio(container, texto) {
        container.replaceChildren(criar('p', 'estado', texto));
    }
    function nomeExibicao(nome) {
        const minusculas = ['de', 'da', 'do', 'das', 'dos', 'e'];
        return String(nome || '').trim().split(/\s+/).filter(Boolean)
            .map((parte, i) => {
                const baixa = parte.toLocaleLowerCase('pt-BR');
                if (i > 0 && minusculas.includes(baixa)) return baixa;
                return baixa.charAt(0).toLocaleUpperCase('pt-BR') + baixa.slice(1);
            }).join(' ');
    }
    function formatarDataHora(valor) {
        if (!valor) return '';
        const data = new Date(valor);
        if (Number.isNaN(data.getTime())) return String(valor);
        return data.toLocaleString('pt-BR', {
            timeZone: 'America/Bahia', weekday: 'short', day: '2-digit',
            month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
        });
    }
    function formatarCentavos(centavos) {
        const valor = Number(centavos);
        if (!Number.isFinite(valor) || valor <= 0) return null;
        return (valor / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }
    function linkHttps(valor) {
        if (!valor || typeof valor !== 'string') return null;
        try {
            const url = new URL(valor.trim());
            return url.protocol === 'https:' ? url.href : null;
        } catch (erro) { return null; }
    }
    const ROTULOS_STATUS = {
        aguardando_confirmacao: 'Aguardando confirmação',
        confirmado: 'Confirmado', em_andamento: 'Em andamento',
        concluido: 'Concluído', cancelado: 'Cancelado', recusado: 'Recusado'
    };
    const ROTULOS_TIPO_LINHA_TEMPO = {
        agendamento: 'Consulta', consulta: 'Consulta',
        atendimento: 'Atendimento', prontuario: 'Atendimento',
        receita: 'Receita', receita_arquivo: 'Receita em arquivo',
        arquivo: 'Arquivo', foto: 'Foto', exame: 'Exame',
        retorno: 'Retorno', revisao: 'Revisão'
    };
    function rotuloTipoLinhaTempo(tipo) {
        return ROTULOS_TIPO_LINHA_TEMPO[tipo] ||
            String(tipo || 'Registro').replace(/_/g, ' ')
                .replace(/^./, letra => letra.toLocaleUpperCase('pt-BR'));
    }
    function dataLinhaTempo(valor) {
        if (!valor) return null;
        const texto = String(valor);
        const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
        const data = soData
            ? new Date(Number(soData[1]), Number(soData[2]) - 1,
                Number(soData[3]), 12)
            : new Date(texto);
        return Number.isNaN(data.getTime()) ? null : data;
    }
    function chaveDiaLinhaTempo(data) {
        return data.toLocaleDateString('en-CA', { timeZone: 'America/Bahia' });
    }
    function rotuloDiaLinhaTempo(data) {
        const rotulo = data.toLocaleDateString('pt-BR', {
            timeZone: 'America/Bahia', weekday: 'long',
            day: 'numeric', month: 'long', year: 'numeric'
        });
        return rotulo.charAt(0).toLocaleUpperCase('pt-BR') +
            rotulo.slice(1);
    }
    function horaLinhaTempo(valor) {
        if (!valor || /^\d{4}-\d{2}-\d{2}$/.test(String(valor))) return '';
        const data = dataLinhaTempo(valor);
        if (!data) return '';
        return data.toLocaleTimeString('pt-BR', {
            timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit'
        });
    }
    function formatarTamanhoArquivo(bytes) {
        const numero = Number(bytes);
        if (!Number.isFinite(numero) || numero < 0) return '';
        if (numero < 1024) return numero + ' bytes';
        if (numero < 1024 * 1024) return Math.round(numero / 1024) + ' KB';
        return (numero / (1024 * 1024))
            .toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';
    }
    function paginaDaArea(papel) {
        if (papel === 'dono') return '../dono/dono.html';
        if (papel === 'funcionario') return '../funcionario/funcionario.html';
        if (papel === 'veterinario') return 'veterinario.html';
        return '../clube-dengo/clube-dengo.html';
    }
    function avatarPet(pet) {
        const caixa = criar('span', 'avatar-pet');
        const foto = pet && pet.foto_url;
        if (typeof foto === 'string' &&
            (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(foto) ||
             /^https:\/\//.test(foto))) {
            const img = document.createElement('img');
            img.src = foto;
            img.alt = 'Foto de ' + ((pet && pet.nome) || 'pet');
            caixa.appendChild(img);
            return caixa;
        }
        const nome = String((pet && pet.nome) || 'Pet').trim();
        caixa.textContent = nome.slice(0, 2).toLocaleUpperCase('pt-BR');
        caixa.setAttribute('aria-hidden', 'true');
        return caixa;
    }
    async function baixarArquivo(caminho, nomeSugerido) {
        const resposta = await fetch(API_BASE_URL + caminho, { credentials: 'include' });
        if (!resposta.ok) {
            const corpo = await resposta.json().catch(() => null);
            throw new Error((corpo && corpo.mensagem) || 'Não foi possível baixar o arquivo agora.');
        }
        const blob = await resposta.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = nomeSugerido || 'arquivo-clinico';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    /* Assinatura do veterinário: só aparece quando a API
       informa a imagem (perfil, receita ou detalhes da linha
       do tempo). Sem imagem, a receita mostra a linha para
       assinar com nome/CRMV — nada é inventado. */
    function urlAssinaturaValida(valor) {
        if (typeof valor !== 'string') return null;
        const limpo = valor.trim();
        if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
            .test(limpo)) return limpo;
        if (limpo.startsWith('/api/')) return API_BASE_URL + limpo;
        try {
            const url = new URL(limpo);
            return url.protocol === 'https:' ? url.href : null;
        } catch (erro) { return null; }
    }
    function extrairAssinatura(fonte) {
        if (!fonte || typeof fonte !== 'object') return null;
        const candidatos = [
            fonte.assinatura_url, fonte.assinatura_imagem_url,
            fonte.assinatura,
            fonte.detalhes && fonte.detalhes.assinatura_url,
            fonte.detalhes && fonte.detalhes.assinatura_imagem_url,
            fonte.detalhes && fonte.detalhes.assinatura,
            fonte.veterinario && fonte.veterinario.assinatura_url,
            fonte.veterinario && fonte.veterinario.assinatura,
            fonte.detalhes && fonte.detalhes.veterinario &&
                fonte.detalhes.veterinario.assinatura_url,
            fonte.detalhes && fonte.detalhes.veterinario &&
                fonte.detalhes.veterinario.assinatura
        ];
        for (const candidato of candidatos) {
            if (candidato && typeof candidato === 'object') {
                const url = urlAssinaturaValida(
                    candidato.url || candidato.imagem_url ||
                    candidato.arquivo_url);
                if (url) return url;
            } else {
                const url = urlAssinaturaValida(candidato);
                if (url) return url;
            }
        }
        return null;
    }
    function dadosVeterinarioReceita(fonte) {
        const detalhes = (fonte && fonte.detalhes) || {};
        const vet = (fonte && fonte.veterinario) ||
            detalhes.veterinario || {};
        return {
            nome: (fonte && fonte.veterinario_nome) || vet.nome ||
                detalhes.veterinario_nome || '',
            especialidade: vet.especialidade ||
                detalhes.veterinario_especialidade ||
                detalhes.especialidade || '',
            crmv: vet.crmv || detalhes.veterinario_crmv ||
                detalhes.crmv || '',
            assinaturaUrl: extrairAssinatura(fonte)
        };
    }
    function montarBlocoAssinatura(dados) {
        const bloco = criar('div', 'bloco-assinatura');
        if (dados.assinaturaUrl) {
            const img = document.createElement('img');
            img.className = 'imagem-assinatura';
            img.alt = 'Assinatura de ' +
                (nomeExibicao(dados.nome) || 'veterinário');
            if (dados.assinaturaUrl.includes('/api/')) {
                img.crossOrigin = 'use-credentials';
            }
            img.src = dados.assinaturaUrl;
            bloco.appendChild(img);
        } else {
            bloco.appendChild(criar('div', 'linha-assinatura'));
        }
        const identificacao = [
            nomeExibicao(dados.nome),
            dados.especialidade,
            dados.crmv ? 'CRMV ' + dados.crmv : ''
        ].filter(Boolean).join(' · ');
        bloco.appendChild(criar('p', 'identificacao-assinatura',
            identificacao || 'Assinatura do veterinário'));
        return bloco;
    }
    function identidadeLojaImpressao() {
        const identidade = window.DengoIdentidade || {};
        const nome = identidade.nome || 'Dengo de Pata';
        const whatsapp = identidade.formatarWhatsapp
            ? identidade.formatarWhatsapp(
                identidade.whatsapp || '5574981119595')
            : '(74) 98111-9595';
        return { nome, whatsapp, logoUrl: identidade.logoUrl || null };
    }
    /* Receita impressa no padrão Dengo: cabeçalho com logo,
       paciente/tutor/veterinário, medicamentos organizados,
       orientações, assinatura e rodapé da loja. O CSS de
       impressão (@page) deixa a página limpa; o cabeçalho e
       o rodapé do navegador só somem por completo se a
       pessoa desmarcar essa opção na janela de impressão. */
    function imprimirReceita(receita, petNome, opcoes) {
        const area = document.getElementById('area-impressao');
        const loja = identidadeLojaImpressao();
        const dadosVet = {
            nome: (opcoes && opcoes.veterinarioNome) ||
                (perfil && perfil.nome) || '',
            especialidade: (opcoes && opcoes.especialidade) ||
                (perfil && perfil.especialidade) || '',
            crmv: (opcoes && opcoes.crmv) ||
                (perfil && perfil.crmv) || '',
            assinaturaUrl: (opcoes && opcoes.assinaturaUrl) ||
                extrairAssinatura(perfil) ||
                extrairAssinatura(receita)
        };
        const folha = criar('article', 'receita-impressa');
        const cabecalho = criar('header', 'receita-cabecalho');
        const logo = document.createElement('img');
        logo.className = 'receita-logo';
        logo.alt = 'Logo ' + loja.nome;
        logo.src = loja.logoUrl || '../img/logo.png';
        const cabecalhoTexto = criar('div', 'receita-cabecalho-texto');
        cabecalhoTexto.appendChild(criar('p', 'receita-loja', loja.nome));
        cabecalhoTexto.appendChild(criar('h1', null, 'Receita veterinária'));
        cabecalho.append(logo, cabecalhoTexto);
        folha.appendChild(cabecalho);

        const meta = criar('dl', 'receita-meta');
        const data = receita.created_at || receita.atualizado_em ||
            receita.data;
        [['Paciente', petNome ? nomeExibicao(petNome) : ''],
         ['Tutor', opcoes && opcoes.tutorNome
            ? nomeExibicao(opcoes.tutorNome) : ''],
         ['Veterinário', nomeExibicao(dadosVet.nome)],
         ['Especialidade', dadosVet.especialidade],
         ['CRMV', dadosVet.crmv],
         ['Data', data ? formatarDataHora(data) : '']]
            .forEach(([rotulo, valor]) => {
                if (!valor) return;
                const item = criar('div', 'receita-meta-item');
                item.append(criar('dt', null, rotulo),
                    criar('dd', null, String(valor)));
                meta.appendChild(item);
            });
        folha.appendChild(meta);

        folha.appendChild(criar('h2', 'receita-secao', 'Medicamentos'));
        const lista = criar('ol', 'receita-medicamentos');
        (receita.itens || []).forEach(item => {
            const linha = criar('li', 'receita-medicamento');
            linha.appendChild(criar('strong', null,
                item.medicamento || 'Medicamento'));
            const detalhes = [item.dose, item.frequencia,
                item.duracao, item.orientacoes].filter(Boolean);
            if (detalhes.length) {
                linha.appendChild(criar('span', null,
                    detalhes.join(' — ')));
            }
            lista.appendChild(linha);
        });
        folha.appendChild(lista);
        if (receita.orientacoes_gerais) {
            folha.appendChild(criar('h2', 'receita-secao',
                'Orientações gerais'));
            folha.appendChild(criar('p', 'receita-orientacoes',
                receita.orientacoes_gerais));
        }
        folha.appendChild(montarBlocoAssinatura(dadosVet));
        folha.appendChild(criar('footer', 'receita-rodape',
            loja.nome + ' · Shopping Barra, Salvador · WhatsApp ' +
            loja.whatsapp + ' · Segunda a sábado, das 8h às 18h'));
        area.replaceChildren(folha);
        window.print();
    }

    // ---------- Navegação ----------
    const barraLateral = document.querySelector('.sidebar');
    const botaoMenu = document.getElementById('botao-menu');
    function fecharMenu() {
        if (!barraLateral.classList.contains('menu-aberto')) return;
        barraLateral.classList.remove('menu-aberto');
        botaoMenu.setAttribute('aria-expanded', 'false');
        botaoMenu.setAttribute('aria-label', 'Abrir menu da área do veterinário');
    }
    botaoMenu.addEventListener('click', () => {
        const aberto = barraLateral.classList.toggle('menu-aberto');
        botaoMenu.setAttribute('aria-expanded', String(aberto));
        botaoMenu.setAttribute('aria-label', aberto
            ? 'Fechar menu da área do veterinário'
            : 'Abrir menu da área do veterinário');
    });
    document.addEventListener('keydown', evento => {
        if (evento.key !== 'Escape') return;
        const aberto = ['formulario-prontuario', 'formulario-receita',
            'formulario-arquivo'].map(id => document.getElementById(id))
            .find(form => form && !form.hidden &&
                form.contains(document.activeElement));
        if (aberto) {
            evento.preventDefault();
            cancelarFormularioClinico(aberto.id);
            return;
        }
        fecharMenu();
    });
    function irParaSecao(chave) {
        limparMensagem();
        fecharMenu();
        document.querySelectorAll('[data-secao-alvo]').forEach(botao => {
            botao.setAttribute('aria-pressed', String(botao.dataset.secaoAlvo === chave));
        });
        document.querySelectorAll('[data-secao]').forEach(secao => {
            secao.hidden = secao.dataset.secao !== chave;
        });
        window.scrollTo({ top: 0 });
    }
    document.querySelectorAll('[data-secao-alvo]').forEach(botao => {
        botao.addEventListener('click', () => irParaSecao(botao.dataset.secaoAlvo));
    });

    async function sair() {
        try {
            await chamarApi('/api/auth/logout', { method: 'POST' });
            window.location.href = (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true ? '/app/' : '../equipe/login.html');
        } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
    }
    document.getElementById('botao-sair').addEventListener('click', sair);

    // ---------- Acesso e perfil ----------
    async function verificarAcesso() {
        let resultado;
        try {
            resultado = await chamarApi('/api/auth/me', { method: 'GET' });
        } catch (erro) {
            if (erro.status === 401) {
                window.location.href = (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true ? '/app/' : '../equipe/login.html');
                return false;
            }
            mostrarMensagem('Não foi possível verificar sua conta agora. Tente novamente em instantes.', 'erro');
            return false;
        }
        const usuario = resultado.cliente || {};
        const papel = usuario.role || 'cliente';
        const nomeReal = nomeExibicao(usuario.full_name || usuario.nome || '');
        emailAcesso = usuario.email || '';
        // Menu lateral só com nome e selo Veterinário, sem
        // e-mail embaixo; o e-mail aparece em Meu perfil.
        document.getElementById('nome-usuario').textContent =
            nomeReal || (papel === 'veterinario' ? 'Veterinário' : 'Conta');
        const hora = new Date().getHours();
        const periodo = hora < 12 ? 'Bom dia' : (hora < 18 ? 'Boa tarde' : 'Boa noite');
        document.getElementById('saudacao').textContent =
            periodo + (nomeReal ? ', ' + nomeReal.split(/\s+/)[0] : '') + '!';
        if (papel !== 'veterinario') {
            const rotulos = { dono: 'Proprietário', funcionario: 'Funcionário', cliente: 'Cliente' };
            document.body.classList.remove('verificando-acesso');
            document.getElementById('acesso-negado').hidden = false;
            document.getElementById('acesso-negado-texto').textContent =
                'Sua conta é de ' + (rotulos[papel] || papel) +
                ' e esta área é só para o veterinário vinculado pela proprietária.';
            document.getElementById('link-area-certa').href = paginaDaArea(papel);
            return false;
        }
        document.body.classList.remove('verificando-acesso');
        document.getElementById('conteudo').hidden = false;
        return true;
    }

    async function carregarPerfil() {
        const resumo = document.getElementById('resumo-perfil');
        try {
            const resultado = await chamarApi('/api/veterinario/perfil', { method: 'GET' });
            perfil = resultado.veterinario || {};
            resumo.replaceChildren();
            const linhas = [
                ['Nome', nomeExibicao(perfil.nome)],
                ['E-mail de acesso', perfil.email || emailAcesso],
                ['Especialidade', perfil.especialidade],
                ['Modalidade', perfil.modalidade === 'ambos' ? 'Presencial ou teleconsulta'
                    : perfil.modalidade === 'teleconsulta' ? 'Teleconsulta' : 'Presencial'],
                ['CRMV', perfil.crmv],
                ['WhatsApp para avisos', perfil.whatsapp || 'Não cadastrado — cadastre abaixo para receber avisos de presença.'],
                ['Link padrão da teleconsulta', perfil.link_teleconsulta_padrao || 'Nenhum link padrão cadastrado.']
            ];
            linhas.forEach(([rotulo, valor]) => {
                if (!valor) return;
                const p = criar('p');
                p.append(criar('strong', null, rotulo + ': '), document.createTextNode(String(valor)));
                resumo.appendChild(p);
            });
            document.getElementById('perfil-whatsapp').value = perfil.whatsapp || '';
            document.getElementById('perfil-link-padrao').value =
                perfil.link_teleconsulta_padrao || '';
            atualizarPreviaAssinatura();
            preencherDisponibilidade();
        } catch (erro) {
            estadoVazio(resumo, 'Não foi possível carregar seu perfil: ' + erro.message);
        }
    }

    // ---------- Minha disponibilidade ----------
    const DIAS_DISPONIBILIDADE = [
        [1, 'Segunda-feira'], [2, 'Terça-feira'], [3, 'Quarta-feira'],
        [4, 'Quinta-feira'], [5, 'Sexta-feira'], [6, 'Sábado']
    ];
    const HORAS_DISPONIBILIDADE =
        [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
    let datasEspecificas = {};

    function rotuloModalidade(valor) {
        return valor === 'ambos'
            ? 'Presencial e teleconsulta'
            : valor === 'teleconsulta' ? 'Teleconsulta' : 'Presencial';
    }
    function criarOpcaoHorario(nome, hora, marcada) {
        const rotulo = criar('label', 'horario-opcao');
        const caixa = document.createElement('input');
        caixa.type = 'checkbox';
        caixa.name = nome;
        caixa.value = String(hora);
        caixa.checked = marcada;
        rotulo.append(caixa, document.createTextNode(
            String(hora).padStart(2, '0') + ':00'));
        return rotulo;
    }
    function gradeSemanalAtual() {
        const grade = perfil && perfil.horarios &&
            typeof perfil.horarios === 'object' ? perfil.horarios : {};
        if (!Object.keys(grade).length) {
            return Object.fromEntries(DIAS_DISPONIBILIDADE.map(([dia]) =>
                [dia, [...HORAS_DISPONIBILIDADE]]));
        }
        return grade;
    }
    function renderizarGradeSemanal(gradeInformada) {
        const grade = gradeInformada || gradeSemanalAtual();
        const container = document.getElementById('grade-semanal');
        container.replaceChildren(...DIAS_DISPONIBILIDADE.map(([dia, nome]) => {
            const bloco = criar('section', 'dia-disponibilidade');
            const cabecalho = criar('div', 'cabecalho-dia-disponibilidade');
            cabecalho.appendChild(criar('h3', null, nome));
            const limpar = criar('button', 'botao-texto', 'Não atender');
            limpar.type = 'button';
            limpar.addEventListener('click', () => {
                bloco.querySelectorAll('input[type="checkbox"]')
                    .forEach(caixa => { caixa.checked = false; });
            });
            cabecalho.appendChild(limpar);
            const horarios = criar('div', 'horarios-opcoes');
            const marcadas = Array.isArray(grade[dia]) ? grade[dia] : [];
            horarios.replaceChildren(...HORAS_DISPONIBILIDADE.map(hora =>
                criarOpcaoHorario(
                    'disponibilidade-dia-' + dia, hora,
                    marcadas.includes(hora))));
            bloco.append(cabecalho, horarios);
            return bloco;
        }));
    }
    function renderizarHorariosDataEspecifica(marcadas = []) {
        document.getElementById('horarios-data-especifica')
            .replaceChildren(...HORAS_DISPONIBILIDADE.map(hora =>
                criarOpcaoHorario(
                    'disponibilidade-data-horario', hora,
                    marcadas.includes(hora))));
    }
    function formatarDataEspecifica(data) {
        const [ano, mes, dia] = data.split('-');
        return dia + '/' + mes + '/' + ano;
    }
    function renderizarDatasEspecificas() {
        const lista = document.getElementById('lista-datas-especificas');
        const datas = Object.keys(datasEspecificas).sort();
        if (!datas.length) {
            estadoVazio(lista,
                'Nenhuma data específica. A grade semanal vale para todos os dias.');
            return;
        }
        lista.replaceChildren(...datas.map(data => {
            const ajuste = datasEspecificas[data] || {};
            const item = criar('article', 'item data-especifica-item');
            item.appendChild(criar('h4', null, formatarDataEspecifica(data)));
            const horarios = Array.isArray(ajuste.horarios)
                ? ajuste.horarios : [];
            item.appendChild(criar('p', null, horarios.length
                ? 'Horários: ' + horarios.map(hora =>
                    String(hora).padStart(2, '0') + ':00').join(', ')
                : 'Não atende nesta data.'));
            item.appendChild(criar('p', 'ajuda', ajuste.modalidade
                ? 'Modalidade: ' + rotuloModalidade(ajuste.modalidade)
                : 'Modalidade: usa a modalidade geral.'));
            const acoes = criar('div', 'acoes');
            const editar = criar('button', 'botao secundario', 'Editar data');
            editar.type = 'button';
            editar.addEventListener('click', () => {
                document.getElementById('data-especifica').value = data;
                document.getElementById('data-especifica-modalidade').value =
                    ajuste.modalidade || '';
                renderizarHorariosDataEspecifica(horarios);
                document.getElementById('data-especifica').focus();
            });
            const remover = criar('button', 'botao secundario',
                'Remover ajuste');
            remover.type = 'button';
            remover.addEventListener('click', () => {
                delete datasEspecificas[data];
                renderizarDatasEspecificas();
            });
            acoes.append(editar, remover);
            item.appendChild(acoes);
            return item;
        }));
    }
    function preencherDisponibilidade() {
        if (!perfil) return;
        const modalidade = ['presencial', 'teleconsulta', 'ambos']
            .includes(perfil.modalidade) ? perfil.modalidade : 'presencial';
        document.querySelectorAll(
            'input[name="disponibilidade-modalidade"]')
            .forEach(radio => { radio.checked = radio.value === modalidade; });
        datasEspecificas = perfil.disponibilidade_datas &&
            typeof perfil.disponibilidade_datas === 'object'
            ? JSON.parse(JSON.stringify(perfil.disponibilidade_datas))
            : {};
        renderizarGradeSemanal();
        renderizarHorariosDataEspecifica();
        renderizarDatasEspecificas();
        const hoje = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Bahia', year: 'numeric',
            month: '2-digit', day: '2-digit'
        }).format(new Date());
        document.getElementById('data-especifica').min = hoje;
    }
    function lerHorariosMarcados(nome) {
        return [...document.querySelectorAll(
            'input[name="' + nome + '"]:checked')]
            .map(caixa => Number(caixa.value)).sort((a, b) => a - b);
    }
    function adicionarDataEspecifica(naoAtender) {
        const retorno = document.getElementById('disponibilidade-retorno');
        const data = document.getElementById('data-especifica').value;
        retorno.textContent = '';
        if (!data) {
            retorno.textContent = 'Escolha a data específica.';
            document.getElementById('data-especifica').focus();
            return;
        }
        const [ano, mes, dia] = data.split('-').map(Number);
        if (new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() === 0) {
            retorno.textContent =
                'Domingo não tem atendimento na Dengo de Pata.';
            return;
        }
        const modalidade = document.getElementById(
            'data-especifica-modalidade').value;
        datasEspecificas[data] = {
            horarios: naoAtender
                ? [] : lerHorariosMarcados('disponibilidade-data-horario'),
            ...(modalidade ? { modalidade } : {})
        };
        renderizarDatasEspecificas();
        mostrarMensagem(
            'Data preparada. Toque em Salvar disponibilidade para valer.',
            'sucesso');
    }
    document.getElementById('botao-grade-padrao')
        .addEventListener('click', () => {
            renderizarGradeSemanal(Object.fromEntries(
                DIAS_DISPONIBILIDADE.map(([dia]) =>
                    [dia, [...HORAS_DISPONIBILIDADE]])));
        });
    document.getElementById('botao-adicionar-data')
        .addEventListener('click', () => adicionarDataEspecifica(false));
    document.getElementById('botao-nao-atender-data')
        .addEventListener('click', () => adicionarDataEspecifica(true));
    document.getElementById('formulario-disponibilidade')
        .addEventListener('submit', async evento => {
            evento.preventDefault();
            const retorno = document.getElementById(
                'disponibilidade-retorno');
            retorno.textContent = '';
            const justificativa = document.getElementById(
                'disponibilidade-justificativa').value.trim();
            if (justificativa.length < 5) {
                retorno.textContent =
                    'Escreva a justificativa da alteração para a proprietária.';
                document.getElementById(
                    'disponibilidade-justificativa').focus();
                return;
            }
            const modalidade = document.querySelector(
                'input[name="disponibilidade-modalidade"]:checked');
            if (!modalidade) {
                retorno.textContent = 'Escolha a modalidade geral.';
                return;
            }
            const horarios = {};
            DIAS_DISPONIBILIDADE.forEach(([dia]) => {
                horarios[dia] = lerHorariosMarcados(
                    'disponibilidade-dia-' + dia);
            });
            const botao = document.getElementById(
                'botao-salvar-disponibilidade');
            botao.disabled = true;
            try {
                const resultado = await chamarApi(
                    '/api/veterinario/disponibilidade', {
                        method: 'PATCH',
                        body: JSON.stringify({
                            modalidade: modalidade.value,
                            horarios,
                            disponibilidade_datas: datasEspecificas,
                            justificativa
                        })
                    });
                perfil = resultado.veterinario || perfil;
                document.getElementById(
                    'disponibilidade-justificativa').value = '';
                preencherDisponibilidade();
                mostrarMensagem(
                    'Disponibilidade atualizada e proprietária ' +
                    'notificada na Central. O agendamento do cliente ' +
                    'já respeita os novos dias, horários e modalidade.',
                    'sucesso');
                await carregarPerfil();
            } catch (erro) {
                retorno.textContent = erro.message;
            } finally { botao.disabled = false; }
        });

    document.getElementById('formulario-perfil').addEventListener('submit', async evento => {
        evento.preventDefault();
        const retorno = document.getElementById('perfil-retorno');
        retorno.textContent = '';
        const whatsapp = document.getElementById('perfil-whatsapp').value.trim();
        const link = document.getElementById('perfil-link-padrao').value.trim();
        if (link && !linkHttps(link)) {
            retorno.textContent = 'O link padrão precisa ser um endereço https válido.';
            document.getElementById('perfil-link-padrao').focus();
            return;
        }
        const botao = document.getElementById('botao-salvar-perfil');
        botao.disabled = true;
        try {
            await chamarApi('/api/veterinario/perfil', {
                method: 'PATCH',
                body: JSON.stringify({
                    whatsapp: whatsapp || null,
                    link_teleconsulta_padrao: link || null
                })
            });
            mostrarMensagem('Perfil atualizado.', 'sucesso');
            await carregarPerfil();
            carregarAgenda();
        } catch (erro) {
            retorno.textContent = 'Não foi possível salvar: ' + erro.message;
        } finally { botao.disabled = false; }
    });

    /* Assinatura em Meu perfil: enviar, trocar e remover.
       Contrato consumido (backend em andamento):
         POST   /api/veterinario/perfil/assinatura
                { arquivo_nome, mime_tipo, conteudo_base64 }
         DELETE /api/veterinario/perfil/assinatura
       A imagem atual vem no perfil (assinatura_url e
       equivalentes aceitos em extrairAssinatura). Se a rota
       nova ainda não existir (404/405), tenta o PATCH do
       perfil e avisa com honestidade se não salvar. */
    let assinaturaPendente = null; // arquivo escolhido, não salvo
    let assinaturaPendenteUrl = null;
    function atualizarPreviaAssinatura() {
        const previa = document.getElementById('previa-assinatura');
        const remover = document.getElementById('botao-remover-assinatura');
        const urlAtual = extrairAssinatura(perfil);
        previa.replaceChildren();
        const url = assinaturaPendenteUrl || urlAtual;
        if (url) {
            const img = document.createElement('img');
            img.className = 'imagem-assinatura-previa';
            img.alt = assinaturaPendente
                ? 'Prévia da nova assinatura, ainda não salva'
                : 'Sua assinatura atual';
            if (url.includes('/api/')) {
                img.crossOrigin = 'use-credentials';
            }
            img.src = url;
            previa.appendChild(img);
            previa.appendChild(criar('p', 'ajuda',
                assinaturaPendente
                    ? 'Prévia da nova assinatura. Clique em Salvar assinatura para trocar.'
                    : 'Assinatura atual, usada nas receitas.'));
        } else {
            previa.appendChild(criar('p', 'estado',
                'Nenhuma assinatura enviada ainda.'));
        }
        remover.hidden = !urlAtual || Boolean(assinaturaPendente);
        document.getElementById('botao-salvar-assinatura').disabled =
            !assinaturaPendente;
        document.getElementById('botao-cancelar-assinatura').hidden =
            !assinaturaPendente;
    }
    function limparAssinaturaPendente() {
        assinaturaPendente = null;
        if (assinaturaPendenteUrl) {
            URL.revokeObjectURL(assinaturaPendenteUrl);
            assinaturaPendenteUrl = null;
        }
        document.getElementById('assinatura-arquivo').value = '';
        document.getElementById('assinatura-previa-texto').textContent = '';
    }
    document.getElementById('assinatura-arquivo')
        .addEventListener('change', evento => {
            const retorno = document.getElementById('assinatura-retorno');
            retorno.textContent = '';
            const arquivo = evento.target.files &&
                evento.target.files[0];
            limparAssinaturaPendente();
            if (!arquivo) { atualizarPreviaAssinatura(); return; }
            const tipos = ['image/png', 'image/jpeg', 'image/webp'];
            if (!tipos.includes(arquivo.type)) {
                retorno.textContent =
                    'Formato não aceito: envie a assinatura em PNG, JPG ou WebP.';
                atualizarPreviaAssinatura();
                return;
            }
            if (arquivo.size > 5 * 1024 * 1024) {
                retorno.textContent =
                    'Imagem maior que 5 MB. Envie uma imagem menor da assinatura.';
                atualizarPreviaAssinatura();
                return;
            }
            assinaturaPendente = arquivo;
            assinaturaPendenteUrl = URL.createObjectURL(arquivo);
            document.getElementById('assinatura-previa-texto').textContent =
                'Arquivo escolhido: ' + arquivo.name + ' (' +
                formatarTamanhoArquivo(arquivo.size) + ').';
            atualizarPreviaAssinatura();
        });
    document.getElementById('botao-cancelar-assinatura')
        .addEventListener('click', () => {
            limparAssinaturaPendente();
            atualizarPreviaAssinatura();
        });
    document.getElementById('formulario-assinatura')
        .addEventListener('submit', async evento => {
            evento.preventDefault();
            const retorno = document.getElementById('assinatura-retorno');
            retorno.textContent = '';
            if (!assinaturaPendente) {
                retorno.textContent =
                    'Escolha a imagem da assinatura primeiro.';
                return;
            }
            const botao = document.getElementById('botao-salvar-assinatura');
            botao.disabled = true;
            botao.textContent = 'Salvando…';
            try {
                const dados = {
                    arquivo_nome: assinaturaPendente.name,
                    mime_tipo: assinaturaPendente.type,
                    conteudo_base64:
                        await lerArquivoBase64(assinaturaPendente)
                };
                try {
                    await chamarApi('/api/veterinario/perfil/assinatura',
                        { method: 'POST', body: JSON.stringify(dados) });
                } catch (erro) {
                    if (erro.status !== 404 && erro.status !== 405) {
                        throw erro;
                    }
                    await chamarApi('/api/veterinario/perfil', {
                        method: 'PATCH',
                        body: JSON.stringify({ assinatura: dados })
                    });
                }
                limparAssinaturaPendente();
                mostrarMensagem('Assinatura salva.', 'sucesso');
                await carregarPerfil();
            } catch (erro) {
                retorno.textContent =
                    'Não foi possível salvar a assinatura: ' + erro.message;
            } finally {
                botao.textContent = 'Salvar assinatura';
                atualizarPreviaAssinatura();
            }
        });
    document.getElementById('botao-remover-assinatura')
        .addEventListener('click', async () => {
            if (!window.confirm(
                'Remover sua assinatura das receitas? ' +
                'As receitas passam a mostrar a linha para assinar.')) {
                return;
            }
            const retorno = document.getElementById('assinatura-retorno');
            retorno.textContent = '';
            const botao = document.getElementById('botao-remover-assinatura');
            botao.disabled = true;
            try {
                try {
                    await chamarApi('/api/veterinario/perfil/assinatura',
                        { method: 'DELETE' });
                } catch (erro) {
                    if (erro.status !== 404 && erro.status !== 405) {
                        throw erro;
                    }
                    await chamarApi('/api/veterinario/perfil', {
                        method: 'PATCH',
                        body: JSON.stringify({ assinatura_url: null })
                    });
                }
                limparAssinaturaPendente();
                mostrarMensagem('Assinatura removida.', 'sucesso');
                await carregarPerfil();
            } catch (erro) {
                retorno.textContent =
                    'Não foi possível remover a assinatura: ' + erro.message;
            } finally {
                botao.disabled = false;
                atualizarPreviaAssinatura();
            }
        });

    // ---------- Agenda ----------
    async function alterarStatusConsulta(consulta, status) {
        const rotulo = ROTULOS_STATUS[status] || status;
        if (!window.confirm('Marcar esta consulta como "' + rotulo + '"?')) return;
        try {
            await chamarApi('/api/veterinario/agenda/' +
                encodeURIComponent(consulta.id) + '/status', {
                method: 'PATCH', body: JSON.stringify({ status })
            });
            mostrarMensagem('Consulta atualizada para "' + rotulo + '".', 'sucesso');
            await carregarAgenda();
        } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
    }
    function montarCartaoConsulta(consulta) {
        const cartao = criar('article', 'item');
        const pet = consulta.pet || {};
        const cliente = consulta.cliente || {};
        const titulo = criar('div', 'titulo-com-avatar');
        titulo.append(avatarPet(pet), criar('h4', null,
            (consulta.servico || 'Consulta veterinária') + ' — ' +
            nomeExibicao(pet.nome || 'Pet')));
        cartao.appendChild(titulo);
        const linhaStatus = criar('p');
        linhaStatus.append(
            criar('span', 'status status-' + (consulta.status || ''),
                ROTULOS_STATUS[consulta.status] || consulta.status || ''),
            document.createTextNode('  ' + formatarDataHora(consulta.data_hora)));
        cartao.appendChild(linhaStatus);
        const detalhesPet = [pet.especie, pet.raca].filter(Boolean).join(' · ');
        if (detalhesPet) cartao.appendChild(criar('p', null, 'Pet: ' + detalhesPet));
        const contato = [nomeExibicao(cliente.full_name), cliente.whatsapp, cliente.email]
            .filter(Boolean).join(' · ');
        if (contato) cartao.appendChild(criar('p', null, 'Tutor: ' + contato));
        const partes = [];
        if (consulta.modalidade_consulta) {
            partes.push('Modalidade: ' + (consulta.modalidade_consulta === 'teleconsulta'
                ? 'Teleconsulta' : 'Presencial no Shopping Barra'));
        }
        const valor = formatarCentavos(consulta.valor_consulta_centavos);
        if (valor) partes.push('Valor da consulta: ' + valor);
        if (partes.length) cartao.appendChild(criar('p', null, partes.join(' · ')));
        if (consulta.presenca_confirmada_em) {
            cartao.appendChild(criar('p', 'presenca-confirmada',
                'Presença confirmada pelo tutor em ' +
                formatarDataHora(consulta.presenca_confirmada_em) +
                (consulta.presenca_confirmada_via
                    ? ' (' + consulta.presenca_confirmada_via + ')' : '') + '.'));
        } else if (['aguardando_confirmacao', 'confirmado'].includes(consulta.status)) {
            cartao.appendChild(criar('p', 'ajuda', 'Presença ainda não confirmada pelo tutor.'));
        }
        if (consulta.lembretes_whatsapp_consentidos !== undefined) {
            cartao.appendChild(criar('p', 'ajuda', consulta.lembretes_whatsapp_consentidos
                ? 'Tutor autorizou lembretes por WhatsApp desta consulta.'
                : 'Tutor não autorizou lembretes por WhatsApp desta consulta.'));
        }
        if (consulta.observacoes) {
            cartao.appendChild(criar('p', null, 'Observações: ' + consulta.observacoes));
        }
        const ehTele = consulta.modalidade_consulta === 'teleconsulta';
        const linkEfetivo = linkHttps(consulta.link_teleconsulta_efetivo);
        if (ehTele) {
            if (linkEfetivo) {
                const p = criar('p');
                const entrar = criar('a', 'botao', 'Entrar na teleconsulta');
                entrar.href = linkEfetivo;
                entrar.target = '_blank';
                entrar.rel = 'noopener noreferrer';
                p.appendChild(entrar);
                cartao.appendChild(p);
                cartao.appendChild(criar('p', 'ajuda',
                    consulta.link_teleconsulta
                        ? 'Link próprio desta consulta.'
                        : 'Usando seu link padrão de teleconsulta.'));
            } else {
                cartao.appendChild(criar('p', 'ajuda',
                    'Teleconsulta sem link ainda: cadastre um link abaixo ou o link padrão no seu perfil, para o tutor conseguir entrar.'));
            }
            const form = criar('form', 'form-link-consulta');
            const rotulo = criar('label', null, 'Link desta teleconsulta (https)');
            const campo = document.createElement('input');
            campo.type = 'url'; campo.inputMode = 'url'; campo.maxLength = 500;
            campo.placeholder = 'https://…';
            campo.value = consulta.link_teleconsulta || '';
            campo.setAttribute('aria-label', 'Link desta teleconsulta');
            rotulo.appendChild(campo);
            const salvar = criar('button', 'botao secundario', 'Salvar link');
            salvar.type = 'submit';
            const remover = criar('button', 'botao secundario', 'Remover link');
            remover.type = 'button';
            remover.disabled = !consulta.link_teleconsulta;
            form.append(rotulo, salvar, remover);
            const salvarLink = async valorLink => {
                salvar.disabled = true; remover.disabled = true;
                try {
                    await chamarApi('/api/veterinario/agenda/' +
                        encodeURIComponent(consulta.id) + '/link-teleconsulta', {
                        method: 'PATCH',
                        body: JSON.stringify({ link_teleconsulta: valorLink })
                    });
                    mostrarMensagem(valorLink
                        ? 'Link da teleconsulta salvo.'
                        : 'Link próprio removido; vale o link padrão, se houver.', 'sucesso');
                    await carregarAgenda();
                } catch (erro) {
                    mostrarMensagem(erro.message, 'erro');
                    salvar.disabled = false; remover.disabled = !consulta.link_teleconsulta;
                }
            };
            form.addEventListener('submit', evento => {
                evento.preventDefault();
                const valorLink = campo.value.trim();
                if (!linkHttps(valorLink)) {
                    mostrarMensagem('Informe um link https válido, ou use Remover link.', 'erro');
                    campo.focus();
                    return;
                }
                salvarLink(valorLink);
            });
            remover.addEventListener('click', () => salvarLink(null));
            cartao.appendChild(form);
        }
        const acoes = criar('div', 'acoes');
        const botoes = {
            aguardando_confirmacao: [['confirmado', 'Confirmar consulta', 'botao'],
                ['cancelado', 'Cancelar consulta', 'botao perigo']],
            confirmado: [['concluido', 'Concluir consulta', 'botao'],
                ['cancelado', 'Cancelar consulta', 'botao perigo']],
            em_andamento: [['concluido', 'Concluir consulta', 'botao'],
                ['cancelado', 'Cancelar consulta', 'botao perigo']]
        }[consulta.status] || [];
        botoes.forEach(([status, texto, classe]) => {
            const botao = criar('button', classe, texto);
            botao.type = 'button';
            botao.addEventListener('click', () => alterarStatusConsulta(consulta, status));
            acoes.appendChild(botao);
        });
        if (pet.id !== undefined && pet.id !== null) {
            const ficha = criar('button', 'botao secundario', 'Abrir ficha do paciente');
            ficha.type = 'button';
            ficha.addEventListener('click', () => abrirFicha(pet.id));
            acoes.appendChild(ficha);
        }
        if (acoes.children.length) cartao.appendChild(acoes);
        const corpoConsulta = criar('div', 'cartao-corpo-vet');
        [...cartao.children].slice(2).forEach(filho =>
            corpoConsulta.appendChild(filho));
        corpoConsulta.hidden = true;
        cartao.appendChild(corpoConsulta);
        const seta = criar('span', 'cartao-seta-vet', '▾');
        seta.setAttribute('aria-hidden', 'true');
        titulo.appendChild(seta);
        titulo.classList.add('cartao-clicavel-vet');
        titulo.setAttribute('role', 'button');
        titulo.setAttribute('tabindex', '0');
        titulo.setAttribute('aria-expanded', 'false');
        titulo.title = 'Clique para ver todas as informações';
        const alternar = () => {
            corpoConsulta.hidden = !corpoConsulta.hidden;
            titulo.setAttribute('aria-expanded',
                String(!corpoConsulta.hidden));
            cartao.classList.toggle('aberto', !corpoConsulta.hidden);
        };
        titulo.addEventListener('click', alternar);
        titulo.addEventListener('keydown', evento => {
            if (evento.key === 'Enter' || evento.key === ' ') {
                evento.preventDefault(); alternar();
            }
        });
        return cartao;
    }

    // ---------- Painel do dia ----------
    function linhaPainel(titulo, detalhe, acaoRotulo, acao) {
        const item = criar('article', 'item item-painel');
        const texto = criar('div', 'item-painel-texto');
        texto.appendChild(criar('strong', null, titulo));
        if (detalhe) texto.appendChild(criar('span', 'ajuda', detalhe));
        item.appendChild(texto);
        if (acaoRotulo) {
            const botao = criar('button', 'botao secundario', acaoRotulo);
            botao.type = 'button';
            botao.addEventListener('click', acao);
            item.appendChild(botao);
        }
        return item;
    }
    function idadeTexto(dataNascimento) {
        if (!dataNascimento) return '';
        const nasc = new Date(dataNascimento);
        if (Number.isNaN(nasc.getTime())) return '';
        const meses = Math.floor((Date.now() - nasc.getTime()) / (30.44 * 86400000));
        if (meses < 12) return meses + (meses === 1 ? ' mês' : ' meses');
        const anos = Math.floor(meses / 12);
        return anos + (anos === 1 ? ' ano' : ' anos');
    }
    async function carregarPainel() {
        const consultasEl = document.getElementById('painel-consultas');
        if (!consultasEl) return;
        try {
            const painel = await chamarApi('/api/veterinario/painel', { method: 'GET' });
            const consultas = (painel.consultas_hoje || [])
                .filter(c => c.status !== 'cancelado');
            if (!consultas.length) {
                estadoVazio(consultasEl, 'Nenhuma consulta para hoje.');
            } else {
                consultasEl.replaceChildren(...consultas.map(consulta => {
                    const pet = consulta.pet || {};
                    const cliente = consulta.cliente || {};
                    const hora = new Date(consulta.data_hora)
                        .toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                    const emAndamento = consulta.status === 'em_andamento';
                    const concluida = consulta.status === 'concluido';
                    return linhaPainel(
                        nomeExibicao(pet.nome || 'Pet') + ' — ' +
                            (consulta.servico || 'consulta') + ' · ' + hora,
                        [pet.raca, cliente.full_name ? 'tutor(a): ' + nomeExibicao(cliente.full_name) : '',
                         ROTULOS_STATUS[consulta.status] || ''].filter(Boolean).join(' · '),
                        concluida ? 'Ver ficha' : (emAndamento ? 'Continuar consulta' : 'Iniciar consulta'),
                        async () => {
                            if (!concluida && !emAndamento) {
                                await alterarStatusConsulta(consulta, 'em_andamento');
                            }
                            irParaSecao('pacientes');
                            abrirFicha(pet.id);
                        });
                }));
            }
            const prontEl = document.getElementById('painel-prontuarios');
            const prontuarios = painel.prontuarios_resumidos || [];
            if (!prontuarios.length) {
                estadoVazio(prontEl, 'Nenhum prontuário registrado ainda.');
            } else {
                prontEl.replaceChildren(...prontuarios.slice(0, 5).map(pr => linhaPainel(
                    nomeExibicao(pr.pet_nome) +
                        (idadeTexto(pr.data_nascimento) ? ' · ' + idadeTexto(pr.data_nascimento) : '') +
                        (pr.peso_kg ? ' · ' + String(pr.peso_kg).replace('.', ',') + ' kg' : ''),
                    [pr.diagnostico || pr.motivo, pr.conduta].filter(Boolean).join(' — '),
                    'Ver resumo',
                    () => { irParaSecao('pacientes'); abrirFicha(pr.pet_id); })));
            }
            const vacEl = document.getElementById('painel-vacinas');
            const vacinas = painel.vacinas_vencendo || [];
            if (!vacinas.length) {
                estadoVazio(vacEl, 'Nenhuma vacina vencendo nos próximos 30 dias. Registre abaixo para acompanhar.');
            } else {
                vacEl.replaceChildren(...vacinas.map(vacina => {
                    const vence = new Date(vacina.vence_em + 'T12:00:00');
                    const dias = Math.ceil((vence - new Date()) / 86400000);
                    const quando = dias < 0 ? 'venceu há ' + Math.abs(dias) + ' dia(s)'
                        : dias === 0 ? 'vence hoje' : 'vence em ' + dias + ' dia(s)';
                    return linhaPainel(
                        nomeExibicao(vacina.pet_nome) + ' — ' + vacina.nome,
                        quando + (vacina.tutor_nome
                            ? ' · ' + nomeExibicao(vacina.tutor_nome) : '') +
                            (vacina.lembrete_enviado_em ? ' · lembrete já enviado' : ''),
                        'Enviar lembrete',
                        async () => {
                            const numero = String(vacina.tutor_whatsapp || '').replace(/\D/g, '');
                            const texto = 'Olá! Aqui é da Dengo de Pata. A vacina ' +
                                vacina.nome + ' do(a) ' + vacina.pet_nome + ' ' + quando +
                                '. Quer agendar a aplicação?';
                            if (numero) {
                                window.open('https://wa.me/' +
                                    (numero.startsWith('55') ? numero : '55' + numero) +
                                    '?text=' + encodeURIComponent(texto), '_blank');
                            } else {
                                mostrarMensagem('Tutor sem WhatsApp cadastrado.', 'erro');
                                return;
                            }
                            try {
                                await chamarApi('/api/veterinario/vacinas/' +
                                    encodeURIComponent(vacina.id) + '/lembrete',
                                    { method: 'PATCH', body: JSON.stringify({}) });
                                carregarPainel();
                            } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
                        });
                }));
            }
            const retEl = document.getElementById('painel-retornos');
            const retornos = painel.retornos || [];
            if (!retornos.length) {
                estadoVazio(retEl, 'Nenhum retorno aguardando confirmação.');
            } else {
                retEl.replaceChildren(...retornos.map(retorno => linhaPainel(
                    nomeExibicao(retorno.pet_nome) + ' — ' + retorno.retorno_recomendado,
                    [retorno.em_dias === null ? '' :
                        (retorno.em_dias < 0
                            ? 'previsto há ' + Math.abs(retorno.em_dias) + ' dia(s)'
                            : 'previsto em ' + retorno.em_dias + ' dia(s)'),
                     retorno.tutor_nome ? nomeExibicao(retorno.tutor_nome) : '']
                        .filter(Boolean).join(' · '),
                    'Confirmar retorno',
                    async () => {
                        try {
                            await chamarApi('/api/veterinario/prontuarios/' +
                                encodeURIComponent(retorno.prontuario_id) +
                                '/retorno-confirmado',
                                { method: 'PATCH', body: JSON.stringify({}) });
                            mostrarMensagem('Retorno confirmado.', 'sucesso');
                            carregarPainel();
                        } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
                    })));
            }
            const select = document.getElementById('vacina-paciente');
            if (select && !select.options.length) {
                const resultado = await chamarApi('/api/veterinario/pacientes', { method: 'GET' });
                (resultado.pacientes || []).forEach(paciente => {
                    const opcao = document.createElement('option');
                    opcao.value = paciente.id;
                    opcao.textContent = nomeExibicao(paciente.nome) +
                        (paciente.tutor && paciente.tutor.nome
                            ? ' — ' + nomeExibicao(paciente.tutor.nome) : '');
                    select.appendChild(opcao);
                });
            }
        } catch (erro) {
            estadoVazio(consultasEl, 'Não foi possível carregar o painel: ' + erro.message);
        }
    }
    const formVacina = document.getElementById('formulario-vacina');
    if (formVacina) {
        formVacina.addEventListener('submit', async evento => {
            evento.preventDefault();
            try {
                await chamarApi('/api/veterinario/vacinas', {
                    method: 'POST',
                    body: JSON.stringify({
                        pet_id: document.getElementById('vacina-paciente').value,
                        nome: document.getElementById('vacina-nome').value.trim(),
                        aplicada_em: document.getElementById('vacina-aplicada').value || null,
                        vence_em: document.getElementById('vacina-vence').value
                    })
                });
                mostrarMensagem('Vacina registrada.', 'sucesso');
                formVacina.reset();
                carregarPainel();
            } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
        });
    }

    async function carregarAgenda() {
        const lista = document.getElementById('lista-agenda');
        const parametros = new URLSearchParams();
        const status = document.getElementById('filtro-status-agenda').value;
        const de = document.getElementById('filtro-agenda-de').value;
        const ate = document.getElementById('filtro-agenda-ate').value;
        if (de && ate && de > ate) {
            estadoVazio(lista, 'Período inválido: a data inicial não pode ser depois da final.');
            return;
        }
        if (status) parametros.set('status', status);
        if (de) parametros.set('de', de);
        if (ate) parametros.set('ate', ate);
        estadoVazio(lista, 'Carregando sua agenda…');
        try {
            carregarPainel();
            const resultado = await chamarApi('/api/veterinario/agenda' +
                (parametros.toString() ? '?' + parametros.toString() : ''), { method: 'GET' });
            const consultas = resultado.agendamentos || [];
            if (!consultas.length) {
                estadoVazio(lista, 'Nenhuma consulta sua encontrada para este filtro.');
            } else {
                lista.replaceChildren(...consultas.map(montarCartaoConsulta));
            }
        } catch (erro) {
            estadoVazio(lista, 'Não foi possível carregar sua agenda: ' + erro.message);
        }
    }
    document.getElementById('formulario-filtros-agenda')
        .addEventListener('submit', evento => { evento.preventDefault(); carregarAgenda(); });
    document.getElementById('botao-limpar-agenda').addEventListener('click', () => {
        document.getElementById('filtro-status-agenda').value = '';
        document.getElementById('filtro-agenda-de').value = '';
        document.getElementById('filtro-agenda-ate').value = '';
        carregarAgenda();
    });

    // ---------- Pacientes ----------
    function montarCartaoPaciente(paciente) {
        const cartao = criar('article', 'item');
        const tutor = paciente.tutor || paciente.cliente || {};
        const titulo = criar('div', 'titulo-com-avatar');
        titulo.append(avatarPet(paciente), criar('h4', null, nomeExibicao(paciente.nome || 'Pet')));
        cartao.appendChild(titulo);
        const detalhes = [paciente.especie, paciente.raca, paciente.sexo].filter(Boolean).join(' · ');
        if (detalhes) cartao.appendChild(criar('p', null, detalhes));
        const contato = [nomeExibicao(tutor.full_name || tutor.nome), tutor.whatsapp, tutor.email]
            .filter(Boolean).join(' · ');
        if (contato) cartao.appendChild(criar('p', null, 'Tutor: ' + contato));
        const resumo = [];
        if (paciente.total_consultas !== undefined) {
            resumo.push(paciente.total_consultas + (Number(paciente.total_consultas) === 1
                ? ' consulta com você' : ' consultas com você'));
        }
        if (paciente.ultima_consulta_em) resumo.push('Última: ' + formatarDataHora(paciente.ultima_consulta_em));
        if (paciente.proxima_consulta_em) resumo.push('Próxima: ' + formatarDataHora(paciente.proxima_consulta_em));
        if (resumo.length) cartao.appendChild(criar('p', null, resumo.join(' · ')));
        const acoes = criar('div', 'acoes');
        const abrir = criar('button', 'botao', 'Abrir ficha');
        abrir.type = 'button';
        abrir.addEventListener('click', () => abrirFicha(paciente.id));
        acoes.appendChild(abrir);
        cartao.appendChild(acoes);
        const corpoPaciente = criar('div', 'cartao-corpo-vet');
        [...cartao.children].slice(1).forEach(filho =>
            corpoPaciente.appendChild(filho));
        corpoPaciente.hidden = true;
        cartao.appendChild(corpoPaciente);
        const seta = criar('span', 'cartao-seta-vet', '▾');
        seta.setAttribute('aria-hidden', 'true');
        titulo.appendChild(seta);
        titulo.classList.add('cartao-clicavel-vet');
        titulo.setAttribute('role', 'button');
        titulo.setAttribute('tabindex', '0');
        titulo.setAttribute('aria-expanded', 'false');
        titulo.title = 'Clique para ver todas as informações';
        const alternar = () => {
            corpoPaciente.hidden = !corpoPaciente.hidden;
            titulo.setAttribute('aria-expanded',
                String(!corpoPaciente.hidden));
            cartao.classList.toggle('aberto', !corpoPaciente.hidden);
        };
        titulo.addEventListener('click', alternar);
        titulo.addEventListener('keydown', evento => {
            if (evento.key === 'Enter' || evento.key === ' ') {
                evento.preventDefault(); alternar();
            }
        });
        return cartao;
    }
    function renderizarPacientes() {
        const lista = document.getElementById('lista-pacientes');
        const busca = document.getElementById('busca-paciente').value
            .trim().toLocaleLowerCase('pt-BR');
        const filtrados = pacientesCache.filter(paciente => {
            if (!busca) return true;
            const tutor = paciente.tutor || paciente.cliente || {};
            return [paciente.nome, paciente.raca, tutor.full_name, tutor.nome]
                .filter(Boolean).join(' ').toLocaleLowerCase('pt-BR').includes(busca);
        });
        if (!pacientesCache.length) {
            estadoVazio(lista, 'Você ainda não tem pacientes. Quando uma consulta for agendada com você, o pet aparece aqui.');
        } else if (!filtrados.length) {
            estadoVazio(lista, 'Nenhum paciente encontrado para esta busca.');
        } else {
            lista.replaceChildren(...filtrados.map(montarCartaoPaciente));
        }
    }
    async function carregarPacientes() {
        const lista = document.getElementById('lista-pacientes');
        estadoVazio(lista, 'Carregando pacientes…');
        try {
            const resultado = await chamarApi('/api/veterinario/pacientes', { method: 'GET' });
            pacientesCache = resultado.pacientes || [];
            renderizarPacientes();
        } catch (erro) {
            estadoVazio(lista, 'Não foi possível carregar os pacientes: ' + erro.message);
        }
    }
    document.getElementById('busca-paciente').addEventListener('input', renderizarPacientes);
    document.getElementById('botao-fechar-ficha').addEventListener('click', () => {
        fecharTodosFormulariosClinicos();
        document.getElementById('ficha-paciente').hidden = true;
        fichaAtual = null; petFichaId = null; linhaTempoAtual = [];
    });

    // ---------- Ficha ----------
    function preencherSelectConsultas(select, consultas, comVazio) {
        const atual = select.value;
        select.replaceChildren();
        if (comVazio) {
            const vazio = criar('option', null, 'Sem consulta vinculada');
            vazio.value = '';
            select.appendChild(vazio);
        }
        consultas.forEach(consulta => {
            const opcao = criar('option', null,
                formatarDataHora(consulta.data_hora) + ' — ' +
                (ROTULOS_STATUS[consulta.status] || consulta.status || 'consulta'));
            opcao.value = String(consulta.id);
            select.appendChild(opcao);
        });
        if ([...select.options].some(o => o.value === atual)) select.value = atual;
    }
    function linhaDetalhe(rotulo, valor) {
        if (!valor) return null;
        const p = criar('p', 'detalhe-clinico');
        p.append(criar('strong', null, rotulo + ': '), document.createTextNode(String(valor)));
        return p;
    }
    function idsVinculoLinhaTempo(item) {
        const detalhes = (item && item.detalhes) || {};
        const atendimentoId = item.atendimento_id ??
            detalhes.atendimento_id ??
            (['atendimento', 'prontuario'].includes(item.tipo) ? item.id : null);
        const agendamentoId = item.agendamento_id ??
            detalhes.agendamento_id ?? detalhes.appointment_id ??
            (['agendamento', 'consulta'].includes(item.tipo) ? item.id : null);
        return {
            atendimentoId: atendimentoId ?? null,
            agendamentoId: agendamentoId ?? null
        };
    }

    /* Agrupa por atendimento/consulta: itens que compartilham
       atendimento_id ou agendamento_id ficam no mesmo bloco,
       reunindo prontuário, receita, arquivo de receita,
       exames, fotos e arquivos vinculados. Item sem vínculo
       aparece avulso na sua data, sem inventar ligação. */
    function agruparLinhaTempo(itens) {
        const lista = (itens || []);
        // União por vínculo compartilhado: atendimento_id ou
        // agendamento_id em comum junta os itens no mesmo
        // bloco, em qualquer ordem que a API devolva.
        const pai = lista.map((_, indice) => indice);
        function raiz(indice) {
            while (pai[indice] !== indice) {
                pai[indice] = pai[pai[indice]];
                indice = pai[indice];
            }
            return indice;
        }
        const primeiroPorVinculo = new Map();
        lista.forEach((item, indice) => {
            const { atendimentoId, agendamentoId } = idsVinculoLinhaTempo(item);
            [['atendimento', atendimentoId],
             ['agendamento', agendamentoId]].forEach(([tipo, id]) => {
                if (id === null || id === undefined) return;
                const chave = tipo + ':' + String(id);
                if (primeiroPorVinculo.has(chave)) {
                    const a = raiz(indice);
                    const b = raiz(primeiroPorVinculo.get(chave));
                    if (a !== b) pai[a] = b;
                } else {
                    primeiroPorVinculo.set(chave, indice);
                }
            });
        });
        const porRaiz = new Map();
        lista.forEach((item, indice) => {
            const r = raiz(indice);
            if (!porRaiz.has(r)) {
                porRaiz.set(r, { itens: [], atendimentoId: null,
                    agendamentoId: null });
            }
            const grupo = porRaiz.get(r);
            grupo.itens.push(item);
            const { atendimentoId, agendamentoId } = idsVinculoLinhaTempo(item);
            if (atendimentoId !== null && atendimentoId !== undefined) {
                grupo.atendimentoId = atendimentoId;
            }
            if (agendamentoId !== null && agendamentoId !== undefined) {
                grupo.agendamentoId = agendamentoId;
            }
        });
        const grupos = [...porRaiz.values()];
        const ordemTipo = { agendamento: 0, consulta: 0, atendimento: 1,
            prontuario: 1, receita: 2, receita_arquivo: 3, exame: 4,
            foto: 5, arquivo: 6, retorno: 7, revisao: 8 };
        grupos.forEach(grupo => {
            grupo.itens.sort((a, b) =>
                (ordemTipo[a.tipo] ?? 9) - (ordemTipo[b.tipo] ?? 9) ||
                String(a.data || '').localeCompare(String(b.data || '')));
            const principal = grupo.itens.find(item =>
                ['agendamento', 'consulta', 'atendimento', 'prontuario']
                    .includes(item.tipo)) || grupo.itens[0];
            grupo.data = principal ? principal.data : null;
            grupo.principal = principal || null;
        });
        grupos.sort((a, b) => {
            const dataA = dataLinhaTempo(a.data);
            const dataB = dataLinhaTempo(b.data);
            if (dataA && dataB) return dataB - dataA;
            if (dataA) return -1;
            if (dataB) return 1;
            return 0;
        });
        return grupos;
    }

    function modalidadeItemLinhaTempo(item) {
        const detalhes = (item && item.detalhes) || {};
        const modalidade = detalhes.modalidade_consulta ||
            detalhes.modalidade || item.modalidade_consulta ||
            item.modalidade;
        if (modalidade === 'teleconsulta') return 'Teleconsulta';
        if (modalidade === 'presencial') return 'Presencial';
        if (modalidade === 'ambos') return 'Presencial ou teleconsulta';
        return '';
    }

    function renderizarDetalhesLinhaTempo(item, cartao) {
        const detalhes = (item && item.detalhes) || {};
        if (Array.isArray(detalhes.itens) && detalhes.itens.length) {
            const lista = criar('ol', 'lista-medicamentos');
            detalhes.itens.forEach(medicamento => {
                if (medicamento && typeof medicamento === 'object') {
                    lista.appendChild(criar('li', null,
                        [medicamento.medicamento, medicamento.dose,
                         medicamento.frequencia, medicamento.duracao,
                         medicamento.orientacoes]
                            .filter(Boolean).join(' — ')));
                } else if (medicamento) {
                    lista.appendChild(criar('li', null, String(medicamento)));
                }
            });
            cartao.appendChild(lista);
        }
        const rotulos = {
            motivo: 'Motivo', observacoes_exame: 'Observações do exame',
            diagnostico: 'Diagnóstico', conduta: 'Conduta',
            orientacoes_gerais: 'Orientações gerais',
            observacoes: 'Observações', status: 'Situação',
            servico: 'Serviço', arquivo_nome: 'Arquivo',
            nome_original: 'Arquivo', titulo_arquivo: 'Arquivo'
        };
        const ignorar = new Set(['itens', 'observacao_interna', 'id',
            'atendimento_id', 'agendamento_id', 'appointment_id',
            'receita_id', 'arquivo_id', 'prontuario_id',
            'liberado_tutor', 'download_url', 'modalidade',
            'modalidade_consulta', 'veterinario_nome', 'retorno_recomendado',
            'assinatura', 'assinatura_url', 'assinatura_imagem_url',
            'veterinario', 'veterinario_especialidade',
            'veterinario_crmv', 'especialidade', 'crmv']);
        Object.entries(detalhes).forEach(([chave, valor]) => {
            if (ignorar.has(chave) || valor === null ||
                valor === undefined || valor === '') return;
            if (chave === 'mime_type') {
                const tipos = { 'application/pdf': 'PDF',
                    'image/jpeg': 'foto JPEG', 'image/png': 'foto PNG',
                    'image/webp': 'foto WebP' };
                const linha = linhaDetalhe('Tipo de arquivo',
                    tipos[valor] || 'arquivo');
                if (linha) cartao.appendChild(linha);
                return;
            }
            if (chave === 'tamanho_bytes' || chave === 'tamanho') {
                const linha = linhaDetalhe('Tamanho',
                    formatarTamanhoArquivo(valor));
                if (linha) cartao.appendChild(linha);
                return;
            }
            let texto = null;
            if (typeof valor === 'string' || typeof valor === 'number') {
                texto = chave === 'status'
                    ? (ROTULOS_STATUS[valor] || String(valor))
                    : String(valor);
            } else if (typeof valor === 'boolean') {
                texto = valor ? 'Sim' : 'Não';
            } else if (Array.isArray(valor) &&
                valor.every(v => typeof v === 'string')) {
                texto = valor.join(', ');
            }
            if (!texto) return;
            const rotulo = rotulos[chave] || chave.replace(/_/g, ' ')
                .replace(/^./, letra => letra.toLocaleUpperCase('pt-BR'));
            const linha = linhaDetalhe(rotulo, texto);
            if (linha) cartao.appendChild(linha);
        });
    }

    function urlDownloadLinhaTempo(item) {
        const detalhes = (item && item.detalhes) || {};
        const url = detalhes.download_url || item.download_url;
        if (typeof url === 'string' && url.startsWith('/api/')) return url;
        const arquivoId = item.arquivo_id ??
            (['arquivo', 'foto', 'exame', 'receita_arquivo']
                .includes(item.tipo) ? item.id : null);
        return arquivoId !== null && arquivoId !== undefined
            ? '/api/veterinario/arquivos/' +
              encodeURIComponent(arquivoId) + '/download'
            : null;
    }

    function montarItemLinhaTempo(item) {
        const cartao = criar('article', 'item item-linha-tempo');
        const cabecalho = criar('div', 'cabecalho-linha-tempo');
        cabecalho.appendChild(criar('span',
            'selo-tipo selo-tipo-' + String(item.tipo || 'registro')
                .replace(/[^a-z_]/g, ''),
            rotuloTipoLinhaTempo(item.tipo)));
        if (item.liberado_tutor === false) {
            cabecalho.appendChild(criar('span', 'selo-tipo selo-interno',
                'Não liberado para o tutor'));
        }
        cartao.appendChild(cabecalho);
        cartao.appendChild(criar('h4', null,
            item.titulo || rotuloTipoLinhaTempo(item.tipo)));
        const meta = [horaLinhaTempo(item.data),
            item.veterinario_nome
                ? nomeExibicao(item.veterinario_nome) : '',
            modalidadeItemLinhaTempo(item)].filter(Boolean).join(' · ');
        if (meta) cartao.appendChild(criar('p', 'ajuda', meta));
        if (item.resumo && item.resumo !== item.titulo) {
            cartao.appendChild(criar('p', null, item.resumo));
        }
        renderizarDetalhesLinhaTempo(item, cartao);
        const retorno = item.retorno_recomendado ||
            (item.detalhes && item.detalhes.retorno_recomendado);
        if (retorno) {
            const linha = linhaDetalhe('Retorno recomendado', retorno);
            if (linha) cartao.appendChild(linha);
        }
        const interna = item.observacao_interna ||
            (item.detalhes && item.detalhes.observacao_interna);
        if (interna) {
            const caixa = criar('p', 'observacao-interna');
            caixa.append(
                criar('strong', null,
                    'Observação interna (só você vê): '),
                document.createTextNode(String(interna)));
            cartao.appendChild(caixa);
        }
        const acoes = criar('div', 'acoes');
        const prontuarios = (fichaAtual && fichaAtual.prontuarios) || [];
        const receitas = (fichaAtual && fichaAtual.receitas) || [];
        if (['atendimento', 'prontuario'].includes(item.tipo)) {
            const atendimentoId = item.atendimento_id ?? item.id;
            const prontuario = prontuarios.find(p =>
                String(p.id) === String(atendimentoId));
            if (prontuario) {
                const editar = criar('button', 'botao secundario',
                    'Editar atendimento');
                editar.type = 'button';
                editar.addEventListener('click', () =>
                    preencherFormularioProntuario(prontuario));
                acoes.appendChild(editar);
            }
        }
        if (item.tipo === 'receita') {
            const receitaId = item.receita_id ?? item.id;
            const receita = receitas.find(r =>
                String(r.id) === String(receitaId));
            const receitaImprimir = receita ||
                (item.detalhes && Array.isArray(item.detalhes.itens)
                    ? { itens: item.detalhes.itens,
                        orientacoes_gerais:
                            item.detalhes.orientacoes_gerais,
                        created_at: item.data }
                    : null);
            if (receita) {
                const editar = criar('button', 'botao secundario',
                    'Editar receita');
                editar.type = 'button';
                editar.addEventListener('click', () =>
                    preencherFormularioReceita(receita));
                acoes.appendChild(editar);
            }
            if (receitaImprimir) {
                const imprimir = criar('button', 'botao secundario',
                    'Imprimir receita');
                imprimir.type = 'button';
                imprimir.addEventListener('click', () => {
                    const dadosVet = dadosVeterinarioReceita(item);
                    const paciente = fichaAtual.paciente || {};
                    const tutor = paciente.tutor || paciente.cliente || {};
                    imprimirReceita(receitaImprimir, paciente.nome, {
                        veterinarioNome: dadosVet.nome,
                        especialidade: dadosVet.especialidade,
                        crmv: dadosVet.crmv,
                        assinaturaUrl: dadosVet.assinaturaUrl,
                        tutorNome: tutor.full_name || tutor.nome || ''
                    });
                });
                acoes.appendChild(imprimir);
            }
        }
        const download = urlDownloadLinhaTempo(item);
        if (download && ['arquivo', 'foto', 'exame', 'receita_arquivo']
            .includes(item.tipo)) {
            const baixar = criar('button', 'botao secundario',
                item.tipo === 'receita_arquivo'
                    ? 'Baixar arquivo da receita' : 'Baixar arquivo');
            baixar.type = 'button';
            baixar.addEventListener('click', async () => {
                baixar.disabled = true;
                try {
                    await baixarArquivo(download,
                        (item.detalhes &&
                            (item.detalhes.arquivo_nome ||
                             item.detalhes.nome_original)) ||
                        item.titulo || 'arquivo-clinico');
                } catch (erro) { mostrarMensagem(erro.message, 'erro'); }
                finally { baixar.disabled = false; }
            });
            acoes.appendChild(baixar);
        }
        if (acoes.children.length) cartao.appendChild(acoes);
        return cartao;
    }

    function montarGrupoLinhaTempo(grupo) {
        const bloco = criar('section', 'grupo-linha-tempo');
        const principal = grupo.principal || {};
        const temVinculo = grupo.atendimentoId !== null &&
            grupo.atendimentoId !== undefined ||
            grupo.agendamentoId !== null &&
            grupo.agendamentoId !== undefined;
        const cabecalho = criar('div', 'cabecalho-grupo-linha-tempo');
        const tituloGrupo = temVinculo
            ? (grupo.atendimentoId !== null &&
               grupo.atendimentoId !== undefined
                ? 'Atendimento' : 'Consulta') +
              (horaLinhaTempo(grupo.data)
                ? ' das ' + horaLinhaTempo(grupo.data) : '')
            : rotuloTipoLinhaTempo(principal.tipo) + ' avulso' +
              (horaLinhaTempo(grupo.data)
                ? ' das ' + horaLinhaTempo(grupo.data) : '');
        cabecalho.appendChild(criar('h4', null, tituloGrupo));
        const veterinario = grupo.itens
            .map(item => item.veterinario_nome).find(Boolean);
        const modalidade = grupo.itens
            .map(modalidadeItemLinhaTempo).find(Boolean);
        const meta = [veterinario ? nomeExibicao(veterinario) : '',
            modalidade].filter(Boolean).join(' · ');
        if (meta) cabecalho.appendChild(criar('p', 'ajuda', meta));
        bloco.appendChild(cabecalho);
        const lista = criar('div', 'lista lista-grupo-linha-tempo');
        lista.replaceChildren(...grupo.itens.map(montarItemLinhaTempo));
        bloco.appendChild(lista);
        if (temVinculo) {
            const acoes = criar('div', 'acoes acoes-grupo-linha-tempo');
            const temAtendimento = grupo.atendimentoId !== null &&
                grupo.atendimentoId !== undefined;
            if (!temAtendimento && grupo.agendamentoId !== null &&
                grupo.agendamentoId !== undefined) {
                const registrar = criar('button', 'botao secundario',
                    'Registrar atendimento');
                registrar.type = 'button';
                registrar.addEventListener('click', () => {
                    limparFormularioProntuario();
                    const select = document
                        .getElementById('prontuario-consulta');
                    if ([...select.options].some(o =>
                        o.value === String(grupo.agendamentoId))) {
                        select.value = String(grupo.agendamentoId);
                    }
                    abrirFormularioClinico('atendimento',
                        'prontuario-motivo');
                });
                acoes.appendChild(registrar);
            }
            const novaReceita = criar('button', 'botao secundario',
                'Nova receita neste atendimento');
            novaReceita.type = 'button';
            novaReceita.addEventListener('click', () => {
                limparFormularioReceita();
                vincularFormularioAoGrupo('receita', grupo);
                abrirFormularioClinico('receita', 'receita-orientacoes');
            });
            const novoArquivo = criar('button', 'botao secundario',
                'Novo arquivo neste atendimento');
            novoArquivo.type = 'button';
            novoArquivo.addEventListener('click', () => {
                prepararFormularioArquivo('arquivo');
                vincularFormularioAoGrupo('arquivo', grupo);
                abrirFormularioClinico('arquivo', 'arquivo-titulo');
            });
            const novaFoto = criar('button', 'botao secundario',
                'Nova foto neste atendimento');
            novaFoto.type = 'button';
            novaFoto.addEventListener('click', () => {
                prepararFormularioArquivo('foto');
                vincularFormularioAoGrupo('arquivo', grupo);
                abrirFormularioClinico('arquivo', 'arquivo-titulo');
            });
            acoes.append(novaReceita, novoArquivo, novaFoto);
            bloco.appendChild(acoes);
        }
        return bloco;
    }

    /* Pré-seleciona atendimento/consulta do bloco nos
       formulários de receita e arquivo, para o novo registro
       nascer vinculado ao mesmo atendimento. */
    function vincularFormularioAoGrupo(formulario, grupo) {
        const selectAtendimento = document.getElementById(
            formulario === 'receita'
                ? 'receita-atendimento' : 'arquivo-prontuario');
        if (selectAtendimento && grupo.atendimentoId !== null &&
            grupo.atendimentoId !== undefined &&
            [...selectAtendimento.options].some(o =>
                o.value === String(grupo.atendimentoId))) {
            selectAtendimento.value = String(grupo.atendimentoId);
        }
        const selectConsulta = document.getElementById(
            formulario === 'receita'
                ? 'receita-consulta' : 'arquivo-consulta');
        if (selectConsulta && grupo.agendamentoId !== null &&
            grupo.agendamentoId !== undefined &&
            [...selectConsulta.options].some(o =>
                o.value === String(grupo.agendamentoId))) {
            selectConsulta.value = String(grupo.agendamentoId);
        }
    }

    function renderizarLinhaTempo() {
        const lista = document.getElementById(
            'lista-linha-tempo-prontuario');
        if (!lista) return;
        const nota = document.getElementById('nota-linha-tempo');
        if (nota) {
            nota.textContent = linhaTempoFallback
                ? 'Mostrando os registros da ficha do paciente, ' +
                  'agrupados por atendimento.'
                : '';
        }
        const grupos = agruparLinhaTempo(linhaTempoAtual);
        if (!grupos.length) {
            estadoVazio(lista,
                'Nenhum registro ainda neste prontuário. Use ' +
                'Novo atendimento, Nova receita, Novo arquivo ' +
                'ou Nova foto para começar.');
            return;
        }
        const filhos = [];
        let diaAtual = null;
        grupos.forEach(grupo => {
            const data = dataLinhaTempo(grupo.data);
            const chave = data ? chaveDiaLinhaTempo(data) : 'sem-data';
            if (chave !== diaAtual) {
                diaAtual = chave;
                filhos.push(criar('h4', 'dia-linha-tempo',
                    data ? rotuloDiaLinhaTempo(data) : 'Sem data'));
            }
            filhos.push(montarGrupoLinhaTempo(grupo));
        });
        lista.replaceChildren(...filhos);
    }

    /* Fallback da API antiga: monta a mesma linha do tempo a
       partir da ficha (consultas, prontuários, receitas,
       arquivos e, se vierem, receitas em arquivo), ligando
       pelo atendimento/consulta quando a ficha informa. */
    function construirLinhaTempoFallback(ficha) {
        const itens = [];
        (ficha.consultas || []).forEach(consulta => {
            itens.push({
                id: consulta.id, tipo: 'agendamento',
                data: consulta.data_hora,
                titulo: consulta.servico || 'Consulta veterinária',
                resumo: ROTULOS_STATUS[consulta.status] || consulta.status,
                agendamento_id: consulta.id,
                veterinario_nome: consulta.veterinario_nome || null,
                detalhes: {
                    modalidade_consulta: consulta.modalidade_consulta,
                    observacoes: consulta.observacoes
                }
            });
        });
        (ficha.prontuarios || []).forEach(prontuario => {
            itens.push({
                id: prontuario.id, tipo: 'atendimento',
                data: prontuario.created_at,
                titulo: 'Atendimento',
                resumo: prontuario.motivo || prontuario.diagnostico,
                atendimento_id: prontuario.id,
                agendamento_id: prontuario.appointment_id ?? null,
                retorno_recomendado: prontuario.retorno_recomendado,
                observacao_interna: prontuario.observacao_interna,
                detalhes: {
                    motivo: prontuario.motivo,
                    observacoes_exame: prontuario.observacoes_exame,
                    diagnostico: prontuario.diagnostico,
                    conduta: prontuario.conduta
                }
            });
        });
        (ficha.receitas || []).forEach(receita => {
            itens.push({
                id: receita.id, tipo: 'receita',
                data: receita.created_at, titulo: 'Receita',
                resumo: (receita.itens || [])
                    .map(item => item.medicamento).filter(Boolean)
                    .join(', '),
                receita_id: receita.id,
                atendimento_id: receita.atendimento_id ??
                    receita.prontuario_id ?? null,
                agendamento_id: receita.appointment_id ?? null,
                detalhes: { itens: receita.itens || [],
                    orientacoes_gerais: receita.orientacoes_gerais }
            });
        });
        const receitasArquivo = ficha.receitas_arquivo ||
            ficha.receitasArquivo || [];
        receitasArquivo.forEach(receita => {
            itens.push({
                id: receita.id, tipo: 'receita_arquivo',
                data: receita.data || receita.created_at,
                titulo: receita.titulo || 'Receita em arquivo',
                arquivo_id: receita.arquivo_id ?? receita.id,
                atendimento_id: receita.atendimento_id ?? null,
                agendamento_id: receita.agendamento_id ??
                    receita.appointment_id ?? null,
                detalhes: { arquivo_nome: receita.arquivo_nome ||
                    receita.nome_original, mime_tipo: receita.mime_tipo ||
                    receita.mime_type }
            });
        });
        (ficha.arquivos || []).forEach(arquivo => {
            const ehFoto = String(arquivo.mime_type || '')
                .startsWith('image/');
            itens.push({
                id: arquivo.id, tipo: ehFoto ? 'foto' : 'arquivo',
                data: arquivo.created_at,
                titulo: arquivo.titulo || arquivo.nome_original ||
                    'Arquivo clínico',
                arquivo_id: arquivo.id,
                atendimento_id: arquivo.atendimento_id ??
                    arquivo.prontuario_id ?? null,
                agendamento_id: arquivo.appointment_id ?? null,
                detalhes: { nome_original: arquivo.nome_original,
                    mime_type: arquivo.mime_type }
            });
        });
        return itens;
    }

    async function carregarLinhaTempo(petId) {
        try {
            const resultado = await chamarApi(
                '/api/veterinario/pets/' + encodeURIComponent(petId) +
                '/prontuario', { method: 'GET' });
            if (!Array.isArray(resultado.itens)) {
                throw new Error('Linha do tempo indisponível.');
            }
            linhaTempoAtual = resultado.itens;
            linhaTempoFallback = false;
            if (resultado.pet && fichaAtual && !fichaAtual.paciente) {
                fichaAtual.paciente = resultado.pet;
            }
        } catch (erro) {
            linhaTempoAtual = construirLinhaTempoFallback(fichaAtual || {});
            linhaTempoFallback = true;
        }
    }

    // ---------- Formulários clínicos fechados por padrão ----------
    const FORMULARIOS_CLINICOS = {
        atendimento: { formulario: 'formulario-prontuario',
            botoes: ['botao-novo-atendimento'] },
        receita: { formulario: 'formulario-receita',
            botoes: ['botao-nova-receita'] },
        arquivo: { formulario: 'formulario-arquivo',
            botoes: ['botao-novo-arquivo', 'botao-nova-foto'] }
    };
    function fecharFormularioClinico(chave, devolverFoco) {
        const config = FORMULARIOS_CLINICOS[chave];
        if (!config) return;
        document.getElementById(config.formulario).hidden = true;
        config.botoes.forEach(id => {
            const botao = document.getElementById(id);
            if (botao) botao.setAttribute('aria-expanded', 'false');
        });
        if (devolverFoco) {
            const alvo = chave === 'arquivo' && modoArquivo === 'foto'
                ? 'botao-nova-foto' : config.botoes[0];
            document.getElementById(alvo).focus();
        }
    }
    function fecharTodosFormulariosClinicos() {
        Object.keys(FORMULARIOS_CLINICOS)
            .forEach(chave => fecharFormularioClinico(chave, false));
    }
    function abrirFormularioClinico(chave, focoId) {
        Object.keys(FORMULARIOS_CLINICOS).forEach(outra => {
            if (outra !== chave) fecharFormularioClinico(outra, false);
        });
        const config = FORMULARIOS_CLINICOS[chave];
        const formulario = document.getElementById(config.formulario);
        formulario.hidden = false;
        config.botoes.forEach(id => {
            const botao = document.getElementById(id);
            if (botao) botao.setAttribute('aria-expanded', 'true');
        });
        formulario.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (focoId) document.getElementById(focoId).focus();
    }
    function cancelarFormularioClinico(formularioId) {
        if (formularioId === 'formulario-prontuario') {
            limparFormularioProntuario();
            fecharFormularioClinico('atendimento', true);
        } else if (formularioId === 'formulario-receita') {
            limparFormularioReceita();
            fecharFormularioClinico('receita', true);
        } else if (formularioId === 'formulario-arquivo') {
            prepararFormularioArquivo(modoArquivo);
            fecharFormularioClinico('arquivo', true);
        }
    }
    function preencherSelectAtendimentos(select, comVazio) {
        if (!select) return;
        const atual = select.value;
        select.replaceChildren();
        if (comVazio) {
            const vazio = criar('option', null,
                'Sem atendimento relacionado');
            vazio.value = '';
            select.appendChild(vazio);
        }
        const vistos = new Set();
        ((fichaAtual && fichaAtual.prontuarios) || [])
            .forEach(prontuario => {
                vistos.add(String(prontuario.id));
                const opcao = criar('option', null,
                    'Atendimento de ' +
                    formatarDataHora(prontuario.created_at) +
                    (prontuario.motivo
                        ? ' — ' + prontuario.motivo : ''));
                opcao.value = String(prontuario.id);
                select.appendChild(opcao);
            });
        linhaTempoAtual.forEach(item => {
            const { atendimentoId } = idsVinculoLinhaTempo(item);
            if (atendimentoId === null || atendimentoId === undefined ||
                vistos.has(String(atendimentoId))) return;
            vistos.add(String(atendimentoId));
            const opcao = criar('option', null,
                'Atendimento de ' + formatarDataHora(item.data));
            opcao.value = String(atendimentoId);
            select.appendChild(opcao);
        });
        if ([...select.options].some(o => o.value === atual)) {
            select.value = atual;
        }
    }

    function renderizarFicha() {
        const paciente = (fichaAtual && fichaAtual.paciente) || {};
        const tutor = paciente.tutor || paciente.cliente || {};
        document.getElementById('titulo-ficha-paciente').textContent =
            'Ficha de ' + nomeExibicao(paciente.nome || 'paciente');
        document.getElementById('resumo-ficha-paciente').textContent =
            [paciente.especie, paciente.raca, paciente.sexo,
             paciente.peso_kg ? String(paciente.peso_kg).replace('.', ',') + ' kg' : null]
                .filter(Boolean).join(' · ');
        const detalhe = document.getElementById('detalhe-ficha-paciente');
        detalhe.replaceChildren();
        const titulo = criar('div', 'titulo-com-avatar');
        titulo.append(avatarPet(paciente), criar('h4', null, nomeExibicao(paciente.nome || 'Pet')));
        detalhe.appendChild(titulo);
        const contato = [nomeExibicao(tutor.full_name || tutor.nome), tutor.whatsapp, tutor.email]
            .filter(Boolean).join(' · ');
        if (contato) detalhe.appendChild(criar('p', null, 'Tutor: ' + contato));
        [linhaDetalhe('Nascimento', paciente.data_nascimento || paciente.nascimento),
         linhaDetalhe('Saúde e observações do tutor', paciente.saude || paciente.observacoes_saude)]
            .forEach(linha => { if (linha) detalhe.appendChild(linha); });

        const consultas = fichaAtual.consultas || [];
        preencherSelectConsultas(document.getElementById('prontuario-consulta'), consultas, false);
        preencherSelectConsultas(document.getElementById('receita-consulta'), consultas, false);
        preencherSelectConsultas(document.getElementById('arquivo-consulta'), consultas, true);
        preencherSelectAtendimentos(
            document.getElementById('receita-atendimento'), true);
        preencherSelectAtendimentos(
            document.getElementById('arquivo-prontuario'), true);
        renderizarLinhaTempo();
    }
    async function abrirFicha(petId) {
        irParaSecao('pacientes');
        const ficha = document.getElementById('ficha-paciente');
        ficha.hidden = false;
        petFichaId = petId;
        fecharTodosFormulariosClinicos();
        document.getElementById('resumo-ficha-paciente').textContent = 'Carregando ficha…';
        document.getElementById('detalhe-ficha-paciente')
            .replaceChildren(criar('p', 'estado', 'Carregando ficha do paciente…'));
        document.getElementById('lista-linha-tempo-prontuario')
            .replaceChildren(criar('p', 'estado', 'Carregando prontuário…'));
        ficha.scrollIntoView({ behavior: 'smooth', block: 'start' });
        try {
            fichaAtual = await chamarApi('/api/veterinario/pacientes/' +
                encodeURIComponent(petId), { method: 'GET' });
            await carregarLinhaTempo(petId);
            limparFormularioProntuario();
            limparFormularioReceita();
            prepararFormularioArquivo('arquivo');
            fecharTodosFormulariosClinicos();
            renderizarFicha();
        } catch (erro) {
            document.getElementById('detalhe-ficha-paciente')
                .replaceChildren(criar('p', 'estado',
                    'Não foi possível abrir esta ficha: ' + erro.message));
            document.getElementById('lista-linha-tempo-prontuario')
                .replaceChildren(criar('p', 'estado',
                    'Prontuário indisponível agora.'));
        }
    }
    async function recarregarFicha() {
        if (petFichaId === null) return;
        fichaAtual = await chamarApi('/api/veterinario/pacientes/' +
            encodeURIComponent(petFichaId), { method: 'GET' });
        await carregarLinhaTempo(petFichaId);
        renderizarFicha();
    }

    // Atendimento (prontuário)
    function limparFormularioProntuario() {
        document.getElementById('formulario-prontuario').reset();
        document.getElementById('prontuario-id').value = '';
        document.getElementById('titulo-formulario-prontuario').textContent = 'Novo atendimento';
        document.getElementById('botao-salvar-prontuario').textContent = 'Salvar atendimento';
        document.getElementById('prontuario-retorno-mensagem').textContent = '';
        document.getElementById('prontuario-consulta').disabled = false;
        if (fichaAtual) {
            preencherSelectConsultas(document.getElementById('prontuario-consulta'),
                fichaAtual.consultas || [], false);
        }
    }
    function preencherFormularioProntuario(prontuario) {
        document.getElementById('prontuario-id').value = prontuario.id;
        document.getElementById('titulo-formulario-prontuario').textContent = 'Editar atendimento';
        document.getElementById('botao-salvar-prontuario').textContent = 'Salvar alterações';
        const select = document.getElementById('prontuario-consulta');
        if (prontuario.appointment_id !== undefined && prontuario.appointment_id !== null) {
            select.value = String(prontuario.appointment_id);
        }
        select.disabled = true;
        document.getElementById('prontuario-motivo').value = prontuario.motivo || '';
        document.getElementById('prontuario-exame').value = prontuario.observacoes_exame || '';
        document.getElementById('prontuario-diagnostico').value = prontuario.diagnostico || '';
        document.getElementById('prontuario-conduta').value = prontuario.conduta || '';
        document.getElementById('prontuario-retorno').value = prontuario.retorno_recomendado || '';
        document.getElementById('prontuario-interna').value = prontuario.observacao_interna || '';
        abrirFormularioClinico('atendimento', 'prontuario-motivo');
    }
    document.getElementById('botao-novo-atendimento')
        .addEventListener('click', () => {
            limparFormularioProntuario();
            abrirFormularioClinico('atendimento', 'prontuario-motivo');
            if (!document.getElementById('prontuario-consulta').options.length) {
                document.getElementById('prontuario-retorno-mensagem')
                    .textContent = 'Sem consulta sua para vincular: ' +
                    'o atendimento é registrado a partir de uma consulta.';
            }
        });
    document.getElementById('botao-cancelar-prontuario')
        .addEventListener('click', () =>
            cancelarFormularioClinico('formulario-prontuario'));
    document.getElementById('formulario-prontuario').addEventListener('submit', async evento => {
        evento.preventDefault();
        const retorno = document.getElementById('prontuario-retorno-mensagem');
        retorno.textContent = '';
        const id = document.getElementById('prontuario-id').value;
        const consultaId = document.getElementById('prontuario-consulta').value;
        if (!id && !consultaId) {
            retorno.textContent = 'Escolha a consulta deste prontuário.';
            return;
        }
        const dados = {
            motivo: document.getElementById('prontuario-motivo').value.trim() || null,
            observacoes_exame: document.getElementById('prontuario-exame').value.trim() || null,
            diagnostico: document.getElementById('prontuario-diagnostico').value.trim() || null,
            conduta: document.getElementById('prontuario-conduta').value.trim() || null,
            retorno_recomendado: document.getElementById('prontuario-retorno').value.trim() || null,
            observacao_interna: document.getElementById('prontuario-interna').value.trim() || null
        };
        const botao = document.getElementById('botao-salvar-prontuario');
        botao.disabled = true;
        try {
            if (id) {
                await chamarApi('/api/veterinario/prontuarios/' + encodeURIComponent(id),
                    { method: 'PATCH', body: JSON.stringify(dados) });
            } else {
                await chamarApi('/api/veterinario/pacientes/' +
                    encodeURIComponent(petFichaId) + '/prontuarios', {
                    method: 'POST',
                    body: JSON.stringify({ appointment_id: Number(consultaId), ...dados })
                });
            }
            mostrarMensagem(id ? 'Atendimento atualizado.' : 'Atendimento salvo e agrupado no prontuário.', 'sucesso');
            limparFormularioProntuario();
            fecharFormularioClinico('atendimento', false);
            await recarregarFicha();
        } catch (erro) {
            retorno.textContent = 'Não foi possível salvar: ' + erro.message;
        } finally { botao.disabled = false; }
    });

    // Receita
    function criarItemReceita(item) {
        const caixa = criar('div', 'item-receita');
        const campos = [
            ['medicamento', 'Medicamento *', 'Ex.: Dipirona 500 mg'],
            ['dose', 'Dose', 'Ex.: 1 comprimido'],
            ['frequencia', 'Frequência', 'Ex.: de 8 em 8 horas'],
            ['duracao', 'Duração', 'Ex.: por 5 dias'],
            ['orientacoes', 'Orientações', 'Ex.: dar após a refeição']
        ];
        campos.forEach(([nome, rotulo, exemplo]) => {
            const label = criar('label', null, rotulo);
            const input = document.createElement('input');
            input.maxLength = 500;
            input.placeholder = exemplo;
            input.dataset.campoReceita = nome;
            input.value = (item && item[nome]) || '';
            if (nome === 'medicamento') input.required = true;
            label.appendChild(input);
            caixa.appendChild(label);
        });
        const remover = criar('button', 'botao perigo', 'Remover medicamento');
        remover.type = 'button';
        remover.addEventListener('click', () => {
            const itens = document.getElementById('itens-receita');
            if (itens.children.length <= 1) {
                mostrarMensagem('A receita precisa de pelo menos um medicamento.', 'erro');
                return;
            }
            caixa.remove();
        });
        caixa.appendChild(remover);
        return caixa;
    }
    function coletarItensReceita() {
        return [...document.getElementById('itens-receita').children].map(caixa => {
            const item = {};
            caixa.querySelectorAll('[data-campo-receita]').forEach(campo => {
                item[campo.dataset.campoReceita] = campo.value.trim() || null;
            });
            return item;
        }).filter(item => item.medicamento);
    }
    document.getElementById('botao-adicionar-item-receita').addEventListener('click', () => {
        const itens = document.getElementById('itens-receita');
        if (itens.children.length >= 30) {
            mostrarMensagem('A receita pode ter no máximo 30 medicamentos.', 'erro');
            return;
        }
        itens.appendChild(criarItemReceita(null));
    });
    function hojeLocalIso() {
        return new Date().toLocaleDateString('en-CA',
            { timeZone: 'America/Bahia' });
    }
    function definirModoReceita(modo, focarAba) {
        modoReceita = modo === 'arquivo' ? 'arquivo' : 'estruturada';
        const abaEstruturada = document
            .getElementById('aba-receita-estruturada');
        const abaArquivo = document.getElementById('aba-receita-arquivo');
        const painelEstruturada = document
            .getElementById('painel-receita-estruturada');
        const painelArquivo = document
            .getElementById('painel-receita-arquivo');
        const arquivoAtivo = modoReceita === 'arquivo';
        abaEstruturada.setAttribute('aria-selected', String(!arquivoAtivo));
        abaArquivo.setAttribute('aria-selected', String(arquivoAtivo));
        abaEstruturada.tabIndex = arquivoAtivo ? -1 : 0;
        abaArquivo.tabIndex = arquivoAtivo ? 0 : -1;
        painelEstruturada.hidden = arquivoAtivo;
        painelArquivo.hidden = !arquivoAtivo;
        // Campos do painel fechado ficam desabilitados: não
        // são validados nem enviados no outro modo.
        painelEstruturada
            .querySelectorAll('input, select, textarea, button')
            .forEach(campo => { campo.disabled = arquivoAtivo; });
        painelArquivo
            .querySelectorAll('input, select, textarea, button')
            .forEach(campo => { campo.disabled = !arquivoAtivo; });
        const editando = Boolean(
            document.getElementById('receita-id').value);
        abaArquivo.disabled = editando;
        if (editando && !arquivoAtivo) {
            // Na edição, consulta e atendimento do vínculo
            // ficam como estão.
            document.getElementById('receita-consulta').disabled = true;
        }
        document.getElementById('botao-salvar-receita').textContent =
            editando ? 'Salvar alterações'
                : arquivoAtivo ? 'Enviar arquivo da receita'
                : 'Salvar receita';
        if (focarAba) {
            (arquivoAtivo ? abaArquivo : abaEstruturada).focus();
        }
    }
    document.getElementById('aba-receita-estruturada')
        .addEventListener('click', () => definirModoReceita('estruturada'));
    document.getElementById('aba-receita-arquivo')
        .addEventListener('click', () => definirModoReceita('arquivo'));
    document.querySelector('.abas-receita')
        .addEventListener('keydown', evento => {
            if (!['ArrowLeft', 'ArrowRight'].includes(evento.key)) return;
            evento.preventDefault();
            definirModoReceita(
                modoReceita === 'arquivo' ? 'estruturada' : 'arquivo', true);
        });
    function atualizarPreviaArquivo(campoId, previaId) {
        const campo = document.getElementById(campoId);
        const previa = document.getElementById(previaId);
        const arquivo = campo.files && campo.files[0];
        previa.textContent = arquivo
            ? 'Arquivo escolhido: ' + arquivo.name + ' (' +
              formatarTamanhoArquivo(arquivo.size) + ').'
            : 'Nenhum arquivo escolhido ainda.';
    }
    document.getElementById('receita-arquivo-arquivo')
        .addEventListener('change', () => atualizarPreviaArquivo(
            'receita-arquivo-arquivo', 'receita-arquivo-previa'));
    function limparFormularioReceita() {
        document.getElementById('formulario-receita').reset();
        document.getElementById('receita-id').value = '';
        document.getElementById('titulo-formulario-receita').textContent = 'Nova receita';
        document.getElementById('receita-retorno-mensagem').textContent = '';
        document.getElementById('receita-consulta').disabled = false;
        document.getElementById('receita-atendimento').disabled = false;
        document.getElementById('itens-receita').replaceChildren(criarItemReceita(null));
        document.getElementById('receita-arquivo-data').value = hojeLocalIso();
        atualizarPreviaArquivo(
            'receita-arquivo-arquivo', 'receita-arquivo-previa');
        definirModoReceita('estruturada');
        if (fichaAtual) {
            preencherSelectConsultas(document.getElementById('receita-consulta'),
                fichaAtual.consultas || [], false);
            preencherSelectAtendimentos(
                document.getElementById('receita-atendimento'), true);
        }
    }
    function preencherFormularioReceita(receita) {
        document.getElementById('receita-id').value = receita.id;
        document.getElementById('titulo-formulario-receita').textContent = 'Editar receita';
        document.getElementById('botao-salvar-receita').textContent = 'Salvar alterações';
        const select = document.getElementById('receita-consulta');
        if (receita.appointment_id !== undefined && receita.appointment_id !== null) {
            select.value = String(receita.appointment_id);
        }
        select.disabled = true;
        document.getElementById('receita-orientacoes').value = receita.orientacoes_gerais || '';
        const itens = (receita.itens && receita.itens.length) ? receita.itens : [null];
        document.getElementById('itens-receita')
            .replaceChildren(...itens.map(item => criarItemReceita(item)));
        const atendimentoId = receita.atendimento_id ??
            receita.prontuario_id ?? null;
        const selectAtendimento =
            document.getElementById('receita-atendimento');
        selectAtendimento.value = atendimentoId !== null &&
            [...selectAtendimento.options]
                .some(o => o.value === String(atendimentoId))
            ? String(atendimentoId) : '';
        selectAtendimento.disabled = true;
        definirModoReceita('estruturada');
        abrirFormularioClinico('receita', 'receita-orientacoes');
    }
    document.getElementById('botao-nova-receita')
        .addEventListener('click', () => {
            limparFormularioReceita();
            abrirFormularioClinico('receita', 'receita-orientacoes');
        });
    document.getElementById('botao-cancelar-receita')
        .addEventListener('click', () =>
            cancelarFormularioClinico('formulario-receita'));
    async function enviarArquivoReceita(retorno) {
        const titulo = document
            .getElementById('receita-arquivo-titulo').value.trim();
        const data = document
            .getElementById('receita-arquivo-data').value;
        const campo = document.getElementById('receita-arquivo-arquivo');
        const arquivo = campo.files && campo.files[0];
        if (!titulo) {
            retorno.textContent = 'Informe um título para a receita.';
            document.getElementById('receita-arquivo-titulo').focus();
            return false;
        }
        if (titulo.length > 160) {
            retorno.textContent = 'Título longo demais (máximo de 160 caracteres).';
            return false;
        }
        if (!data || Number.isNaN(new Date(data + 'T12:00:00').getTime())) {
            retorno.textContent = 'Informe a data da receita.';
            document.getElementById('receita-arquivo-data').focus();
            return false;
        }
        if (!arquivo) {
            retorno.textContent = 'Escolha o PDF ou a foto da receita.';
            campo.focus();
            return false;
        }
        const tipos = ['application/pdf', 'image/jpeg',
            'image/png', 'image/webp'];
        if (!tipos.includes(arquivo.type)) {
            retorno.textContent =
                'Formato não aceito: envie PDF, JPEG, PNG ou WebP.';
            campo.focus();
            return false;
        }
        if (arquivo.size > 5 * 1024 * 1024) {
            retorno.textContent =
                'Arquivo maior que 5 MB. Envie um PDF mais leve ou uma foto menor.';
            campo.focus();
            return false;
        }
        const atendimentoId =
            document.getElementById('receita-atendimento').value;
        const dados = {
            titulo,
            data,
            arquivo_nome: arquivo.name,
            mime_tipo: arquivo.type,
            conteudo_base64: await lerArquivoBase64(arquivo)
        };
        if (atendimentoId) {
            dados.atendimento_id = Number(atendimentoId);
        }
        await chamarApi('/api/veterinario/pets/' +
            encodeURIComponent(petFichaId) + '/receitas-arquivo', {
            method: 'POST', body: JSON.stringify(dados)
        });
        return true;
    }
    document.getElementById('formulario-receita').addEventListener('submit', async evento => {
        evento.preventDefault();
        const retorno = document.getElementById('receita-retorno-mensagem');
        retorno.textContent = '';
        const botao = document.getElementById('botao-salvar-receita');
        if (modoReceita === 'arquivo') {
            botao.disabled = true;
            const textoBotao = botao.textContent;
            botao.textContent = 'Enviando…';
            try {
                if (await enviarArquivoReceita(retorno)) {
                    mostrarMensagem(
                        'Arquivo da receita enviado e agrupado no prontuário.',
                        'sucesso');
                    limparFormularioReceita();
                    fecharFormularioClinico('receita', false);
                    await recarregarFicha();
                }
            } catch (erro) {
                retorno.textContent = 'Não foi possível enviar: ' + erro.message;
            } finally {
                botao.disabled = false;
                if (modoReceita === 'arquivo') botao.textContent = textoBotao;
            }
            return;
        }
        const id = document.getElementById('receita-id').value;
        const consultaId = document.getElementById('receita-consulta').value;
        const atendimentoId =
            document.getElementById('receita-atendimento').value;
        const itens = coletarItensReceita();
        if (!itens.length) {
            retorno.textContent = 'Informe pelo menos um medicamento.';
            return;
        }
        if (itens.length > 30) {
            retorno.textContent = 'A receita pode ter no máximo 30 medicamentos.';
            return;
        }
        if (!id && !consultaId) {
            retorno.textContent = 'Escolha a consulta desta receita.';
            return;
        }
        const dados = {
            orientacoes_gerais: document.getElementById('receita-orientacoes').value.trim() || null,
            itens
        };
        if (atendimentoId && !id) {
            dados.atendimento_id = Number(atendimentoId);
        }
        botao.disabled = true;
        try {
            if (id) {
                await chamarApi('/api/veterinario/receitas/' + encodeURIComponent(id),
                    { method: 'PATCH', body: JSON.stringify(dados) });
            } else {
                await chamarApi('/api/veterinario/pacientes/' +
                    encodeURIComponent(petFichaId) + '/receitas', {
                    method: 'POST',
                    body: JSON.stringify({ appointment_id: Number(consultaId), ...dados })
                });
            }
            mostrarMensagem(id ? 'Receita atualizada.' : 'Receita salva e agrupada no prontuário.', 'sucesso');
            limparFormularioReceita();
            fecharFormularioClinico('receita', false);
            await recarregarFicha();
        } catch (erro) {
            retorno.textContent = 'Não foi possível salvar: ' + erro.message;
        } finally { botao.disabled = false; }
    });

    // Arquivos
    function prepararFormularioArquivo(modo) {
        modoArquivo = modo === 'foto' ? 'foto' : 'arquivo';
        const formulario = document.getElementById('formulario-arquivo');
        formulario.reset();
        document.getElementById('arquivo-retorno-mensagem').textContent = '';
        document.getElementById('titulo-formulario-arquivo').textContent =
            modoArquivo === 'foto' ? 'Nova foto' : 'Novo arquivo';
        document.getElementById('rotulo-arquivo-clinico').textContent =
            modoArquivo === 'foto'
                ? 'Foto (JPEG, PNG ou WebP, até 5 MB) *'
                : 'Arquivo (JPEG, PNG, WebP ou PDF, até 5 MB) *';
        document.getElementById('arquivo-clinico').accept =
            modoArquivo === 'foto'
                ? 'image/jpeg,image/png,image/webp'
                : 'image/jpeg,image/png,image/webp,application/pdf';
        document.getElementById('arquivo-titulo').placeholder =
            modoArquivo === 'foto'
                ? 'Ex.: Foto da lesão após o tratamento'
                : 'Ex.: Exame de sangue de julho';
        document.getElementById('botao-enviar-arquivo').textContent =
            modoArquivo === 'foto' ? 'Enviar foto' : 'Enviar arquivo';
        atualizarPreviaArquivo('arquivo-clinico', 'arquivo-previa');
        if (fichaAtual) {
            preencherSelectConsultas(
                document.getElementById('arquivo-consulta'),
                fichaAtual.consultas || [], true);
            preencherSelectAtendimentos(
                document.getElementById('arquivo-prontuario'), true);
        }
    }
    document.getElementById('botao-novo-arquivo')
        .addEventListener('click', () => {
            prepararFormularioArquivo('arquivo');
            abrirFormularioClinico('arquivo', 'arquivo-titulo');
        });
    document.getElementById('botao-nova-foto')
        .addEventListener('click', () => {
            prepararFormularioArquivo('foto');
            abrirFormularioClinico('arquivo', 'arquivo-titulo');
        });
    document.getElementById('botao-cancelar-arquivo')
        .addEventListener('click', () =>
            cancelarFormularioClinico('formulario-arquivo'));
    document.getElementById('arquivo-clinico')
        .addEventListener('change', () => atualizarPreviaArquivo(
            'arquivo-clinico', 'arquivo-previa'));
    function lerArquivoBase64(arquivo) {
        return new Promise((resolve, reject) => {
            const leitor = new FileReader();
            leitor.onload = () => {
                const resultado = String(leitor.result || '');
                resolve(resultado.includes(',') ? resultado.split(',')[1] : resultado);
            };
            leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo escolhido.'));
            leitor.readAsDataURL(arquivo);
        });
    }
    document.getElementById('formulario-arquivo').addEventListener('submit', async evento => {
        evento.preventDefault();
        const retorno = document.getElementById('arquivo-retorno-mensagem');
        retorno.textContent = '';
        const titulo = document.getElementById('arquivo-titulo').value.trim();
        const campo = document.getElementById('arquivo-clinico');
        const arquivo = campo.files && campo.files[0];
        if (!titulo) { retorno.textContent = 'Informe um título para o arquivo.'; return; }
        if (!arquivo) { retorno.textContent = 'Escolha a foto ou o PDF para enviar.'; return; }
        const tipos = modoArquivo === 'foto'
            ? ['image/jpeg', 'image/png', 'image/webp']
            : ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
        if (!tipos.includes(arquivo.type)) {
            retorno.textContent = modoArquivo === 'foto'
                ? 'Formato não aceito: envie foto JPEG, PNG ou WebP.'
                : 'Formato não aceito: envie JPEG, PNG, WebP ou PDF.';
            return;
        }
        if (arquivo.size > 5 * 1024 * 1024) {
            retorno.textContent = 'Arquivo maior que 5 MB. Envie uma foto menor ou um PDF mais leve.';
            return;
        }
        const botao = document.getElementById('botao-enviar-arquivo');
        botao.disabled = true;
        botao.textContent = 'Enviando…';
        try {
            const dados = {
                titulo,
                nome_original: arquivo.name,
                mime_type: arquivo.type,
                conteudo_base64: await lerArquivoBase64(arquivo)
            };
            const consultaId = document.getElementById('arquivo-consulta').value;
            const atendimentoId = document.getElementById('arquivo-prontuario').value;
            if (consultaId) dados.appointment_id = Number(consultaId);
            if (atendimentoId) {
                dados.atendimento_id = Number(atendimentoId);
                // Compatibilidade com a API atual, que liga o
                // arquivo pelo prontuário do atendimento.
                dados.prontuario_id = Number(atendimentoId);
            }
            await chamarApi('/api/veterinario/pacientes/' +
                encodeURIComponent(petFichaId) + '/arquivos', {
                method: 'POST', body: JSON.stringify(dados)
            });
            mostrarMensagem(modoArquivo === 'foto'
                ? 'Foto enviada e agrupada no prontuário.'
                : 'Arquivo enviado e agrupado no prontuário.', 'sucesso');
            prepararFormularioArquivo(modoArquivo);
            fecharFormularioClinico('arquivo', false);
            await recarregarFicha();
        } catch (erro) {
            retorno.textContent = 'Não foi possível enviar: ' + erro.message;
        } finally {
            botao.disabled = false;
            botao.textContent = modoArquivo === 'foto'
                ? 'Enviar foto' : 'Enviar arquivo';
        }
    });

    // ---------- Alertas ----------
    function atualizarSeloAlertas(alertas) {
        const naoLidas = alertas.filter(alerta => !alerta.lida).length;
        const selo = document.getElementById('selo-alertas');
        selo.hidden = naoLidas === 0;
        selo.textContent = naoLidas > 99 ? '99+' : String(naoLidas);
    }
    async function carregarAlertas() {
        const lista = document.getElementById('lista-alertas');
        estadoVazio(lista, 'Carregando alertas…');
        try {
            const resultado = await chamarApi('/api/veterinario/alertas', { method: 'GET' });
            const alertas = resultado.alertas || [];
            atualizarSeloAlertas(alertas);
            if (!alertas.length) {
                estadoVazio(lista, 'Nenhum alerta por aqui. Quando um tutor confirmar presença, o aviso aparece nesta lista.');
                return;
            }
            lista.replaceChildren(...alertas.map(alerta => {
                const cartao = criar('article', 'item' + (alerta.lida ? '' : ' nao-lida'));
                cartao.appendChild(criar('h4', null, alerta.titulo || 'Alerta'));
                if (alerta.mensagem) cartao.appendChild(criar('p', null, alerta.mensagem));
                const quando = alerta.created_at ? formatarDataHora(alerta.created_at) : '';
                cartao.appendChild(criar('p', 'ajuda',
                    [quando, alerta.lida ? 'Lido' : 'Novo'].filter(Boolean).join(' · ')));
                if (!alerta.lida) {
                    const acoes = criar('div', 'acoes acoes-direita');
                    const marcar = criar('button', 'botao secundario', 'Marcar como lido');
                    marcar.type = 'button';
                    marcar.addEventListener('click', async () => {
                        marcar.disabled = true;
                        try {
                            await chamarApi('/api/veterinario/alertas/' +
                                encodeURIComponent(alerta.id) + '/lida', { method: 'PATCH' });
                            await carregarAlertas();
                        } catch (erro) {
                            mostrarMensagem(erro.message, 'erro');
                            marcar.disabled = false;
                        }
                    });
                    acoes.appendChild(marcar);
                    cartao.appendChild(acoes);
                }
                return cartao;
            }));
        } catch (erro) {
            estadoVazio(lista, 'Não foi possível carregar os alertas: ' + erro.message);
        }
    }
    document.getElementById('botao-atualizar-alertas')
        .addEventListener('click', carregarAlertas);
    document.querySelectorAll('.grupo-disponibilidade')
        .forEach(grupo => {
            const legenda = grupo.querySelector('legend');
            if (!legenda) return;
            const corpo = criar('div', 'grupo-corpo');
            [...grupo.children].forEach(filho => {
                if (filho !== legenda) corpo.appendChild(filho);
            });
            corpo.hidden = true;
            grupo.appendChild(corpo);
            const seta = criar('span', 'grupo-seta', '▾');
            seta.setAttribute('aria-hidden', 'true');
            legenda.appendChild(seta);
            legenda.classList.add('grupo-clicavel');
            legenda.setAttribute('role', 'button');
            legenda.setAttribute('tabindex', '0');
            legenda.setAttribute('aria-expanded', 'false');
            const alternar = () => {
                corpo.hidden = !corpo.hidden;
                legenda.setAttribute('aria-expanded',
                    String(!corpo.hidden));
                grupo.classList.toggle('aberto', !corpo.hidden);
            };
            legenda.addEventListener('click', alternar);
            legenda.addEventListener('keydown', evento => {
                if (evento.key === 'Enter' || evento.key === ' ') {
                    evento.preventDefault(); alternar();
                }
            });
        });
    document.getElementById('botao-abrir-vacina')
        ?.addEventListener('click', evento => {
            const formulario = document.getElementById('formulario-vacina');
            if (!formulario) return;
            formulario.hidden = !formulario.hidden;
            evento.currentTarget.textContent = formulario.hidden
                ? '+ Registrar vacina' : 'Fechar formulário';
        });

    // ---------- Início ----------
    limparFormularioReceita();
    prepararFormularioArquivo('arquivo');
    fecharTodosFormulariosClinicos();
    (async function iniciar() {
        if (!(await verificarAcesso())) return;
        carregarPerfil();
        carregarAgenda();
        carregarPacientes();
        carregarAlertas();
    })();
})();
