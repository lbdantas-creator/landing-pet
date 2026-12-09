
/* Efeito de rolagem do cabeçalho */
const header = document.querySelector('.header');

if (header) {
    window.addEventListener('scroll', () => {
        if (window.scrollY > 50) {
            header.classList.add('scrolled');
        } else {
            header.classList.remove('scrolled');
        }
    });
}


/* Lista de serviços da Dengo de Pata */
const servicos = [
    {
        nome: 'Banho e tosa',
        imagem: 'img/banho.jpg',
        descricao: 'Banho cuidadoso e tosa para manter a pelagem limpa, saudável e confortável, sempre respeitando as características de cada pet.'
    },
    {
        nome: 'Tosa higiênica',
        imagem: 'img/tosa.jpg',
        descricao: 'Aparos delicados nas regiões que precisam de cuidados especiais, contribuindo para a higiene e o conforto do seu pet.'
    },
    {
        nome: 'Hidratação e estética',
        imagem: 'img/hidratacao-e-estetica.jpg',
        descricao: 'Cuidados estéticos e hidratação da pelagem para ajudar a manter os pelos macios, brilhantes e bem cuidados.'
    },
    {
        nome: 'Atendimento veterinário',
        imagem: 'img/atendimento.jpg',
        descricao: 'Atenção à saúde do seu pet com avaliação e orientação veterinária, considerando as necessidades de cada fase da vida.'
    },
    {
        nome: 'Vacinação',
        imagem: 'img/vacina.jpg',
        descricao: 'Acompanhamento do calendário de vacinação e orientações para manter a prevenção e a proteção do seu companheiro em dia.'
    },
    {
        nome: 'Hospedagem',
        imagem: 'img/hospedagem.png',
        descricao: 'Um espaço preparado para receber seu pet durante sua ausência, com atenção à rotina, ao conforto e ao bem-estar.'
    },
    {
        nome: 'Creche / Day Care',
        imagem: 'img/creche.png',
        descricao: 'Momentos de brincadeira, interação e atividades ao longo do dia, respeitando o ritmo e as necessidades de cada animal.'
    },
    {
        nome: 'Adestramento',
        imagem: 'img/adestramento.png',
        descricao: 'Orientação e atividades de aprendizagem que ajudam a desenvolver bons hábitos e fortalecer a comunicação entre pet e família.'
    },
    {
        nome: 'Táxi pet',
        imagem: 'img/taxi.png',
        descricao: 'Transporte do seu pet com cuidado e atenção, facilitando o deslocamento para os serviços e compromissos combinados.'
    },
    {
        nome: 'Rações e acessórios',
        imagem: 'img/racao.png',
        descricao: 'Uma seleção de produtos para a rotina do seu pet, incluindo alimentação, brinquedos e acessórios.'
    }
];


/* Elementos da seção de serviços */
const listaServicos = document.querySelector('.lista-servicos');
const destaqueServico = document.querySelector('.destaque-servico');

console.log('Lista de serviços:', listaServicos);
console.log('Destaque do serviço:', destaqueServico);
console.log('Quantidade de serviços:', servicos.length);

/* Exibição dos serviços */
if (listaServicos && destaqueServico) {

    let servicoSelecionado = 0;

    function mostrarServico(indice) {

        const servico = servicos[indice];

        if (!servico) return;

        servicoSelecionado = indice;

        /* Atualiza o estado visual e acessível dos botões */
        listaServicos.querySelectorAll('button').forEach((botao, posicao) => {

            const selecionado = posicao === servicoSelecionado;

            botao.classList.toggle('ativo', selecionado);

            botao.setAttribute('aria-pressed', String(selecionado));

        });


        /* Atualiza o painel com as informações do serviço escolhido */
        destaqueServico.innerHTML = `
            <img
                src="${servico.imagem}"
                alt="Imagem ilustrativa de ${servico.nome}"
                loading="lazy"
            >

            <div>
                <span class="texto-superior">
                    FEITO COM CALMA. FEITO COM DENGO.
                </span>

                <h3>${servico.nome}</h3>

                <p>${servico.descricao}</p>

                <footer>
                    <span>Consulte disponibilidade e valores</span>

                    <a
                        class="botao-redondo"
                        href="#contato"
                        aria-label="Consultar ${servico.nome}"
                        title="Consultar serviço"
                    >↗</a>
                </footer>
            </div>
        `;
    }


    /* Cria os dez botões da lista */
    servicos.forEach((servico, indice) => {

        const botao = document.createElement('button');

        botao.type = 'button';
        botao.className = 'item-servico';

        botao.setAttribute('aria-pressed', 'false');

        botao.innerHTML = `
            <span class="numero-item">
                ${String(indice + 1).padStart(2, '0')}
            </span>

            <span>${servico.nome}</span>

            <span class="seta-servico" aria-hidden="true">↗</span>
        `;

        botao.addEventListener('click', () => {
            mostrarServico(indice);
        });

        listaServicos.appendChild(botao);

    });


    /* Exibe o primeiro serviço ao carregar a página */
    mostrarServico(0);

}

/* Produtos demonstrativos da loja */
const produtos = [
    {
        id: 1,
        nome: 'Ração Premium',
        categoria: 'Alimentação',
        imagem: 'img/premium.jpg',
        preco: 'R$ 89,90'
    },
    {
        id: 2,
        nome: 'Brinquedo Interativo',
        categoria: 'Brinquedos',
        imagem: 'img/brinquedo.jpg',
        preco: 'R$ 39,90'
    },
    {
        id: 3,
        nome: 'Coleira Ajustável',
        categoria: 'Acessórios',
        imagem: 'img/coleira.jpg',
        preco: 'R$ 29,90'
    },
    {
        id: 4,
        nome: 'Petisco Natural',
        categoria: 'Alimentação',
        imagem: 'img/petisco.jpg',
        preco: 'R$ 19,90'
    }
];

/* Elementos da loja */
const gradeProdutos = document.querySelector('#grade-produtos');
const botoesFiltro = document.querySelectorAll('.filtro');
const campoBusca = document.querySelector('#busca-produtos');
const mensagemVazia = document.querySelector('#mensagem-vazia');
const mensagemCarrinho = document.querySelector('#mensagem-carrinho');
const botaoLimpar = document.querySelector('#limpar-filtros');

/* Estado dos filtros */
let categoriaSelecionada = 'todos';
let textoBusca = '';

/* Exibe os produtos na página */
function mostrarProdutos(lista) {
    gradeProdutos.innerHTML = '';

    lista.forEach(produto => {
        const cartao = document.createElement('article');

        cartao.className = 'produto';

        cartao.innerHTML = `
            <div class="imagem-produto">
                <img
                    src="${produto.imagem}"
                    alt="${produto.nome}"
                    loading="lazy"
                >
            </div>

            <small class="categoria-produto">
                CURADORIA DENGO 
            </small>

            <h3>${produto.nome}</h3>

            <div class="produto-inferior">
                <strong class="preco-produto">
                    ${produto.preco}
                </strong>

                <button
                    class="botao-adicionar"
                    type="button"
                    aria-label="Adicionar ${produto.nome}"
                    data-produto="${produto.nome}"
                >
                    +
                </button>
            </div>
        `;

        gradeProdutos.appendChild(cartao);
    });

    mensagemVazia.hidden = lista.length > 0;
}

/* Aplica os filtros e a pesquisa */
function filtrarProdutos() {
    const resultados = produtos.filter(produto => {
        const correspondeCategoria =
            categoriaSelecionada === 'todos' ||
            produto.categoria === categoriaSelecionada;

        const correspondeBusca =
            produto.nome.toLowerCase().includes(textoBusca.toLowerCase());

        return correspondeCategoria && correspondeBusca;
    });

    mostrarProdutos(resultados);
}

/* Seleciona uma categoria */
botoesFiltro.forEach(botao => {
    botao.addEventListener('click', () => {
        categoriaSelecionada = botao.dataset.categoria;

        botoesFiltro.forEach(item => {
            item.classList.remove('ativo');
        });

        botao.classList.add('ativo');

        filtrarProdutos();
    });
});

/* Pesquisa pelo nome do produto */
campoBusca.addEventListener('input', () => {
    textoBusca = campoBusca.value;
    filtrarProdutos();
});

/* Limpa os filtros */
botaoLimpar.addEventListener('click', () => {
    categoriaSelecionada = 'todos';
    textoBusca = '';

    campoBusca.value = '';

    botoesFiltro.forEach(botao => {
        botao.classList.toggle(
            'ativo',
            botao.dataset.categoria === 'todos'
        );
    });

    filtrarProdutos();
});

/* Carrinho de compras demonstrativo */
let carrinho = [];

/* Elementos do carrinho */
const abrirCarrinho = document.querySelector('#abrir-carrinho');
const fecharCarrinho = document.querySelector('#fechar-carrinho');
const fundoCarrinho = document.querySelector('#fundo-carrinho');
const itensCarrinho = document.querySelector('#itens-carrinho');
const totalCarrinho = document.querySelector('#total-carrinho');
const quantidadeCarrinho = document.querySelector('#quantidade-carrinho');
const botaoFinalizar = document.querySelector('.botao-finalizar');

/* Elementos da janela de confirmação */
const janelaConfirmacao = document.querySelector('#janela-confirmacao');
const resumoConfirmacao = document.querySelector('#resumo-confirmacao');
const fecharConfirmacao = document.querySelector('#fechar-confirmacao');

/* Converte o preço exibido em número */
function converterPreco(preco) {
    return Number(
        preco.replace('R$', '').replace(/\./g, '').replace(',', '.').trim()
    );
}

/* Formata os valores em reais */
function formatarValorCarrinho(valor) {
    return valor.toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL'
    });
}

/* Abre o painel */
function abrirPainelCarrinho() {
    fundoCarrinho.classList.add('aberto');
    fundoCarrinho.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
}

/* Fecha o painel */
function fecharPainelCarrinho() {
    fundoCarrinho.classList.remove('aberto');
    fundoCarrinho.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

/* Atualiza os produtos e valores do carrinho */
function atualizarCarrinho() {
    itensCarrinho.innerHTML = '';

    if (carrinho.length === 0) {
        itensCarrinho.innerHTML = `
            <p class="carrinho-vazio">
                Sua sacola ainda está vazia.
            </p>
        `;
    }

    carrinho.forEach(item => {
        const elemento = document.createElement('div');

        elemento.className = 'item-carrinho';

        elemento.innerHTML = `
            <img
                src="${item.imagem}"
                alt="${item.nome}"
                class="imagem-item-carrinho"
            >

            <div class="informacoes-item-carrinho">
                <h3>${item.nome}</h3>

                <p>${formatarValorCarrinho(item.preco)}</p>

                <div class="quantidade-item-carrinho">
                    <button type="button" data-acao="diminuir" data-id="${item.id}">−</button>

                    <span>${item.quantidade}</span>

                    <button type="button" data-acao="aumentar" data-id="${item.id}">+</button>
                </div>
            </div>

            <button
                type="button"
                class="remover-item"
                data-acao="remover"
                data-id="${item.id}"
            >
                Remover
            </button>
        `;

        itensCarrinho.appendChild(elemento);
    });

    const quantidadeTotal = carrinho.reduce(
        (total, item) => total + item.quantidade,
        0
    );

    const valorTotal = carrinho.reduce(
        (total, item) => total + item.preco * item.quantidade,
        0
    );

    quantidadeCarrinho.textContent = quantidadeTotal;
    totalCarrinho.textContent = formatarValorCarrinho(valorTotal);

    botaoFinalizar.disabled = carrinho.length === 0;
}

/* Abre a janela de confirmação */
function abrirConfirmacao() {
    janelaConfirmacao.classList.add('aberta');
    janelaConfirmacao.setAttribute('aria-hidden', 'false');
}

/* Atualiza os produtos exibidos na janela de confirmação */
function atualizarConfirmacao() {
    resumoConfirmacao.innerHTML = '';

    if (carrinho.length === 0) {
        resumoConfirmacao.innerHTML = `
            <p class="mensagem-confirmacao-vazia">
                Sua sacola está vazia.
            </p>
        `;
    }

    carrinho.forEach(item => {
        const elemento = document.createElement('div');

        elemento.className = 'item-confirmacao';

        elemento.innerHTML = `
            <div class="informacoes-confirmacao">
                <h3>${item.nome}</h3>
                <p>${formatarValorCarrinho(item.preco * item.quantidade)}</p>
            </div>

            <div class="controles-confirmacao">
                <button
                    type="button"
                    data-acao="diminuir"
                    data-id="${item.id}"
                    aria-label="Diminuir quantidade"
                >−</button>

                <span>${item.quantidade}</span>

                <button
                    type="button"
                    data-acao="aumentar"
                    data-id="${item.id}"
                    aria-label="Aumentar quantidade"
                >+</button>
            </div>
        `;

        resumoConfirmacao.appendChild(elemento);
    });

    const valorTotal = carrinho.reduce(
        (total, item) => total + item.preco * item.quantidade,
        0
    );

    const total = document.createElement('div');
    total.className = 'total-confirmacao';

    total.innerHTML = `
        <strong>Valor total</strong>
        <strong>${formatarValorCarrinho(valorTotal)}</strong>
    `;

    resumoConfirmacao.appendChild(total);
}

/* Adiciona produtos ao carrinho */
gradeProdutos.addEventListener('click', event => {
    const botao = event.target.closest('.botao-adicionar');

    if (!botao) return;

    const produto = produtos.find(
        item => item.nome === botao.dataset.produto
    );

    if (!produto) return;

    const produtoExistente = carrinho.find(
        item => item.id === produto.id
    );

    if (produtoExistente) {
        produtoExistente.quantidade++;
    } else {
        carrinho.push({
            ...produto,
            preco: converterPreco(produto.preco),
            quantidade: 1
        });
    }

    atualizarCarrinho();
    atualizarConfirmacao();
    abrirConfirmacao();

    mensagemCarrinho.textContent =
        `${produto.nome} foi adicionado à sacola.`;
});

/* Controla as quantidades na janela de confirmação */
resumoConfirmacao.addEventListener('click', event => {
    const botao = event.target.closest('[data-acao]');

    if (!botao) return;

    const id = Number(botao.dataset.id);
    const acao = botao.dataset.acao;

    const item = carrinho.find(produto => produto.id === id);

    if (!item) return;

    if (acao === 'aumentar') {
        item.quantidade++;
    }

    if (acao === 'diminuir') {
        item.quantidade--;

        if (item.quantidade <= 0) {
            carrinho = carrinho.filter(produto => produto.id !== id);
        }
    }

    atualizarCarrinho();
    atualizarConfirmacao();
});

/* Fecha a janela de confirmação */
function fecharJanelaConfirmacao() {
    janelaConfirmacao.classList.remove('aberta');
    janelaConfirmacao.setAttribute('aria-hidden', 'true');
}

fecharConfirmacao.addEventListener('click', fecharJanelaConfirmacao);

/* Abre e fecha o carrinho */
abrirCarrinho.addEventListener('click', abrirPainelCarrinho);

fecharCarrinho.addEventListener('click', fecharPainelCarrinho);

fundoCarrinho.addEventListener('click', event => {
    if (event.target === fundoCarrinho) {
        fecharPainelCarrinho();
    }
});

/* Controla a quantidade e a remoção dos produtos */
itensCarrinho.addEventListener('click', event => {
    const botao = event.target.closest('[data-acao]');

    if (!botao) return;

    const id = Number(botao.dataset.id);
    const acao = botao.dataset.acao;

    const item = carrinho.find(produto => produto.id === id);

    if (!item) return;

    if (acao === 'aumentar') {
        item.quantidade++;
    }

    if (acao === 'diminuir') {
        item.quantidade--;

        if (item.quantidade <= 0) {
            carrinho = carrinho.filter(produto => produto.id !== id);
        }
    }

    if (acao === 'remover') {
        carrinho = carrinho.filter(produto => produto.id !== id);
    }

    atualizarCarrinho();
});

/* Fecha as janelas com a tecla Escape */
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;

    if (janelaAgendamento.classList.contains('aberta')) {
        fecharJanelaAgendamento();
    } else if (janelaConfirmacao.classList.contains('aberta')) {
        fecharJanelaConfirmacao();
    } else if (fundoCarrinho.classList.contains('aberto')) {
        fecharPainelCarrinho();
    } else if (ampliacaoFoto.classList.contains('aberta')) {
        fecharFoto();
    }
});

/* Exibe o carrinho inicialmente vazio */
atualizarCarrinho();

/* Exibe os produtos inicialmente */
mostrarProdutos(produtos);

/* Valores demonstrativos dos serviços */
const precosServicos = [
    { nome: 'Banho e tosa', preco: 60 },
    { nome: 'Tosa higiênica', preco: 35 },
    { nome: 'Hidratação e estética', preco: 50 },
    { nome: 'Atendimento veterinário', preco: 100 },
    { nome: 'Vacinação', preco: 80 },
    { nome: 'Hospedagem / diária', preco: 90 },
    { nome: 'Creche / dia', preco: 55 },
    { nome: 'Adestramento', preco: 120 },
    { nome: 'Táxi pet', preco: 25 }
];

/* Formata os valores em reais */
function formatarPreco(valor) {
    return valor.toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL'
    });
}

/* Preenche a tabela de preços */
const listaPrecos = document.querySelector('#lista-precos');

if (listaPrecos) {
    precosServicos.forEach(servico => {
        const linha = document.createElement('tr');

        linha.innerHTML = `
            <th scope="row">${servico.nome}</th>
            <td>${formatarPreco(servico.preco)}</td>
            <td>${formatarPreco(servico.preco * 1.25)}</td>
            <td>${formatarPreco(servico.preco * 1.5)}</td>
        `;

        listaPrecos.appendChild(linha);
    });
}


/* Consulta demonstrativa de hospedagem */
const botaoHospedagem = document.querySelector('#consultar-hospedagem');
const mensagemHospedagem = document.querySelector('#mensagem-hospedagem');

if (botaoHospedagem && mensagemHospedagem) {
    botaoHospedagem.addEventListener('click', () => {
        mensagemHospedagem.textContent =
            'Esta é uma consulta demonstrativa. Entre em contato para informações sobre hospedagem.';
    });
}


/* Ampliação das imagens da galeria */
const itensGaleria = document.querySelectorAll('.item-galeria');
const ampliacaoFoto = document.querySelector('#ampliacao-foto');
const fotoAmpliada = document.querySelector('#foto-ampliada');
const fecharAmpliacao = document.querySelector('#fechar-ampliacao');

function abrirFoto(caminho, descricao) {
    fotoAmpliada.src = caminho;
    fotoAmpliada.alt = descricao;

    ampliacaoFoto.classList.add('aberta');
    ampliacaoFoto.setAttribute('aria-hidden', 'false');
}

function fecharFoto() {
    ampliacaoFoto.classList.remove('aberta');
    ampliacaoFoto.setAttribute('aria-hidden', 'true');

    fotoAmpliada.src = '';
}

itensGaleria.forEach(item => {
    item.addEventListener('click', () => {
        abrirFoto(
            item.dataset.imagem,
            item.dataset.descricao
        );
    });
});

fecharAmpliacao.addEventListener('click', fecharFoto);

/* Fecha ao clicar fora da fotografia */
ampliacaoFoto.addEventListener('click', event => {
    if (event.target === ampliacaoFoto) {
        fecharFoto();
    }
});

/* Fecha ao pressionar Escape */
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && ampliacaoFoto.classList.contains('aberta')) {
        fecharFoto();
    }
});


/* Depoimentos demonstrativos */
const avaliacoes = [
    {
        texto: 'O cuidado e a atenção com cada detalhe fazem toda a diferença. Meu pet merece esse carinho!',
        nome: 'Marcelo',
        pet: 'Tutor do Thor',
        imagem: 'img/galeria-companhia.jpg'
    },
    {
        texto: 'Um ambiente acolhedor, pensado para o bem-estar dos animais. É muito bom saber que eles estão em boas mãos.',
        nome: 'Camila',
        pet: 'Tutora da Mel',
        imagem: 'img/galeria-cuidado.jpg'
    },
    {
        texto: 'Adorei a proposta de cuidado e a atenção com as necessidades de cada pet. Muito carinho envolvido!',
        nome: 'Rafael',
        pet: 'Tutor do Bento',
        imagem: 'img/galeria-brincadeira.jpg'
    }
];

/* Elementos do carrossel */
const textoAvaliacao = document.querySelector('#texto-avaliacao');
const nomeAvaliacao = document.querySelector('#nome-avaliacao');
const petAvaliacao = document.querySelector('#pet-avaliacao');
const imagemAvaliacao = document.querySelector('#imagem-avaliacao');
const contadorAvaliacoes = document.querySelector('#contador-avaliacoes');

const botaoAnterior = document.querySelector('#avaliacao-anterior');
const botaoProximo = document.querySelector('#proxima-avaliacao');

let avaliacaoAtual = 0;

/* Exibe o depoimento selecionado */
function mostrarAvaliacao() {
    const avaliacao = avaliacoes[avaliacaoAtual];

    textoAvaliacao.textContent = `“${avaliacao.texto}”`;
    nomeAvaliacao.textContent = avaliacao.nome;
    petAvaliacao.textContent = avaliacao.pet;
    imagemAvaliacao.src = avaliacao.imagem;
    imagemAvaliacao.alt = `Pet ilustrativo: ${avaliacao.pet}`;

    contadorAvaliacoes.textContent =
        `${avaliacaoAtual + 1} / ${avaliacoes.length}`;
}

/* Navega para o depoimento anterior */
botaoAnterior.addEventListener('click', () => {
    avaliacaoAtual--;

    if (avaliacaoAtual < 0) {
        avaliacaoAtual = avaliacoes.length - 1;
    }

    mostrarAvaliacao();
});

/* Navega para o próximo depoimento */
botaoProximo.addEventListener('click', () => {
    avaliacaoAtual++;

    if (avaliacaoAtual >= avaliacoes.length) {
        avaliacaoAtual = 0;
    }

    mostrarAvaliacao();
});

/* Exibe o primeiro depoimento */
mostrarAvaliacao();

/* Formulário da newsletter */
const formularioNewsletter = document.querySelector('#formulario-newsletter');
const mensagemNewsletter = document.querySelector('#mensagem-newsletter');

if (formularioNewsletter && mensagemNewsletter) {
    formularioNewsletter.addEventListener('submit', async event => {
        event.preventDefault();

        // Captura os dados preenchidos no formulário
        const dadosNewsletter = {
            nome: document.querySelector('#nome-newsletter').value.trim(),
            email: document.querySelector('#email-newsletter').value.trim(),
            whatsapp: document.querySelector('#whatsapp-newsletter').value.trim(),
            preferencia: document.querySelector('#preferencia-newsletter').value
        };

        try {
            // Envia os dados para a API
            const resposta = await fetch('https://landing-pet.onrender.com/api/newsletter', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(dadosNewsletter)
            });

            const resultado = await resposta.json();

            if (!resposta.ok) {
                throw new Error(resultado.mensagem || 'Não foi possível realizar o cadastro.');
            }

            mensagemNewsletter.textContent = resultado.mensagem;
            mensagemNewsletter.style.color = 'var(--color-beige)';

            formularioNewsletter.reset();

        } catch (erro) {
            // Exibe a mensagem de erro enviada pelo backend
            mensagemNewsletter.textContent = erro.message;
            mensagemNewsletter.style.color = '#b34b4b';

            // Mostra os detalhes do erro no terminal do navegador para facilitar a identificação de problemas
            console.error('Erro ao enviar newsletter:', erro);
        }

    });
}


/* Formulário de contato */
const formularioContato = document.querySelector('#formulario-contato');
const mensagemContatoStatus = document.querySelector('#mensagem-contato-status');

if (formularioContato && mensagemContatoStatus) {
    formularioContato.addEventListener('submit', event => {
        event.preventDefault();

        mensagemContatoStatus.textContent =
            'Mensagem registrada.';

        formularioContato.reset();
    });
}

/* Elementos dos botões de agendamento */
const botoesAgendamento = document.querySelectorAll('.botao-principal[href="#agendamento"]');
const botaoConsultarHospedagem = document.querySelector('#consultar-hospedagem');

const janelaAgendamento = document.querySelector('#janela-agendamento');
const fecharAgendamento = document.querySelector('#fechar-agendamento');

const servicoAgendamento = document.querySelector('#servico-agendamento');

const formularioAgendamento = document.querySelector('#formulario-agendamento');
const resumoAgendamento = document.querySelector('#resumo-agendamento');
const informacoesResumo = document.querySelector('#informacoes-resumo');
const botaoEditarAgendamento = document.querySelector('#editar-agendamento');
const botaoConfirmarAgendamento = document.querySelector('#confirmar-agendamento');


/* Abre a janela de agendamento */
function abrirJanelaAgendamento(servico = '') {
    janelaAgendamento.classList.add('aberta');
    janelaAgendamento.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    if (servico) {
        servicoAgendamento.value = servico;
    }
}

/* Botões normais de agendamento */
botoesAgendamento.forEach(botao => {
    botao.addEventListener('click', event => {
        event.preventDefault();
        abrirJanelaAgendamento();
    });
});

/* Botão de hospedagem */
botaoConsultarHospedagem.addEventListener('click', () => {
    abrirJanelaAgendamento('Hospedagem');
});

/* Fecha a janela de agendamento */
function fecharJanelaAgendamento() {
    janelaAgendamento.classList.remove('aberta');
    janelaAgendamento.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

/* Fecha pelo botão X */
fecharAgendamento.addEventListener('click', fecharJanelaAgendamento);

/* Fecha ao clicar fora do formulário */
janelaAgendamento.addEventListener('click', event => {
    if (event.target === janelaAgendamento) {
        fecharJanelaAgendamento();
    }
});

/* Obtém os dados preenchidos */
function obterDadosAgendamento() {
    const data = document.querySelector('#data-agendamento').value;

    const dataFormatada = data
        ? data.split('-').reverse().join('/')
        : 'Não informada';

    return [
        ['Serviço', document.querySelector('#servico-agendamento').value],
        ['Tutor', document.querySelector('#nome-tutor').value],
        ['Pet', document.querySelector('#nome-pet').value],
        ['Raça', document.querySelector('#raca-pet').value || 'Não informada'],
        ['Espécie', document.querySelector('#especie-pet').value],
        ['Porte', document.querySelector('#porte-pet').value],
        ['Idade', `${document.querySelector('#idade-pet').value} anos`],
        ['Data', dataFormatada],
        ['Horário', document.querySelector('#horario-agendamento').value],
        ['Observações', document.querySelector('#observacoes-agendamento').value || 'Nenhuma']
    ];
}

/* Exibe o resumo da solicitação */
function mostrarResumoAgendamento() {
    const dados = obterDadosAgendamento();

    informacoesResumo.innerHTML = '';

    dados.forEach(([titulo, valor]) => {
        const linha = document.createElement('div');
        linha.className = 'linha-resumo';

        const nomeCampo = document.createElement('strong');
        nomeCampo.textContent = titulo;

        const valorCampo = document.createElement('span');
        valorCampo.textContent = valor;

        linha.append(nomeCampo, valorCampo);
        informacoesResumo.appendChild(linha);
    });

    /* Esconde os campos e mostra o resumo */
    Array.from(formularioAgendamento.children).forEach(elemento => {
        if (elemento !== resumoAgendamento) {
            elemento.hidden = true;
        }
    });

    resumoAgendamento.hidden = false;
}

/* Volta para o formulário sem apagar os dados */
function editarAgendamento() {
    resumoAgendamento.hidden = true;

    Array.from(formularioAgendamento.children).forEach(elemento => {
        elemento.hidden = false;
    });
}

/* Abre a etapa de revisão */
formularioAgendamento.addEventListener('submit', event => {
    event.preventDefault();

    mostrarResumoAgendamento();
});

/* Volta para a edição */
botaoEditarAgendamento.addEventListener('click', editarAgendamento);

/* Compartilha a solicitação pelo WhatsApp */
botaoConfirmarAgendamento.addEventListener('click', () => {
    const dados = obterDadosAgendamento();

    const mensagem = [
        '*DENGO DE PATA - SOLICITAÇÃO DEMONSTRATIVA*',
        '',
        '*Revise sua solicitação:*',
        ...dados.map(([titulo, valor]) => `*${titulo}:* ${valor}`),
        '',
        'Esta é uma demonstração. Nenhuma reserva foi realizada.'
    ].join('\n');

    const linkWhatsApp = `https://wa.me/?text=${encodeURIComponent(mensagem)}`;

    window.open(linkWhatsApp, '_blank', 'noopener,noreferrer');
});


// ========================================
// CLUBE DENGO - CADASTRO E LOGIN
// ========================================

document.addEventListener('DOMContentLoaded', () => {

    // Localiza os elementos da janela de cadastro do Clube Dengo.
    const modalClube = document.getElementById('modal-cadastro-clube');
    const botaoAbrir = document.getElementById('abrir-cadastro-clube');
    const botaoFechar = document.getElementById('fechar-cadastro-clube');

    const formulario = document.getElementById('formulario-cadastro-clube');
    const cabecalho = document.querySelector('.cabecalho-modal-clube');
    const acesso = document.querySelector('.acesso-clube');

    // Interrompe a execução caso os elementos não existam nesta página.
    if (
        !modalClube ||
        !botaoAbrir ||
        !botaoFechar ||
        !formulario ||
        !cabecalho ||
        !acesso
    ) {
        return;
    }

    // Guarda o conteúdo original do formulário de cadastro.
    const formularioCadastro = formulario.innerHTML;
    const acessoCadastro = acesso.innerHTML;

    // Guarda os textos originais do cabeçalho para restaurá-los depois.
    const tituloCadastro = cabecalho.querySelector('h2');
    const textoCadastro = cabecalho.querySelector('p');

    const textoTituloCadastro = tituloCadastro.textContent;
    const textoDescricaoCadastro = textoCadastro.textContent;

    // Identifica qual tela está sendo exibida: cadastro ou login.
    let modoAtual = 'cadastro';

    // Abre a janela de cadastro.
    function abrirModalClube() {

        // Sempre começa pela tela de cadastro ao abrir a janela.
        mostrarCadastro();

        modalClube.classList.add('ativo');
        modalClube.setAttribute('aria-hidden', 'false');

        // Impede a rolagem da página enquanto a janela estiver aberta.
        document.body.classList.add('modal-clube-aberto');

        botaoFechar.focus();
    }

    // Fecha a janela de cadastro.
    function fecharModalClube() {

        modalClube.classList.remove('ativo');
        modalClube.setAttribute('aria-hidden', 'true');

        // Libera novamente a rolagem da página.
        document.body.classList.remove('modal-clube-aberto');

        botaoAbrir.focus();
    }

    // Exibe uma mensagem de sucesso ou de erro dentro da janela.
    function mostrarMensagem(mensagem, sucesso = false) {

        let elementoMensagem = document.getElementById('mensagem-modal-clube');

        // Cria o espaço da mensagem caso ele ainda não exista.
        if (!elementoMensagem) {
            elementoMensagem = document.createElement('p');

            elementoMensagem.id = 'mensagem-modal-clube';

            elementoMensagem.style.cssText = `
                margin-top: 15px;
                padding: 12px;
                border-radius: 5px;
                font-size: 11px;
                line-height: 1.6;
                text-align: center;
            `;

            formulario.insertAdjacentElement('afterend', elementoMensagem);
        }

        elementoMensagem.textContent = mensagem;

        // Diferencia visualmente mensagens de sucesso e de erro.
        elementoMensagem.style.background = sucesso ? '#e5eddf' : '#f5e6df';
        elementoMensagem.style.color = sucesso ? '#435f4e' : '#8f5743';
    }

    // Remove mensagens anteriores antes de apresentar uma nova.
    function limparMensagem() {

        const mensagem = document.getElementById('mensagem-modal-clube');

        if (mensagem) {
            mensagem.remove();
        }
    }

    // Exibe novamente o formulário original de cadastro.
    function mostrarCadastro() {

        modoAtual = 'cadastro';

        limparMensagem();

        tituloCadastro.textContent = textoTituloCadastro;
        textoCadastro.textContent = textoDescricaoCadastro;

        formulario.innerHTML = formularioCadastro;
        acesso.innerHTML = acessoCadastro;

        // Configura o botão que leva o cliente para a tela de login.
        document.getElementById('abrir-login-clube')
            .addEventListener('click', mostrarLogin);
    }

    // Substitui o cadastro pelo formulário de acesso à conta.
    function mostrarLogin() {

        modoAtual = 'login';

        limparMensagem();

        tituloCadastro.textContent = 'Que bom ter você de volta!';
        textoCadastro.textContent =
            'Entre na sua conta para acompanhar seus pontos, compras e agendamentos.';

        // Monta os campos necessários para o cliente entrar na conta.
        formulario.innerHTML = `
            <div class="campo-modal-clube">
                <label for="email-login-clube">E-mail</label>
                <input
                    type="email"
                    id="email-login-clube"
                    name="email"
                    placeholder="seuemail@exemplo.com"
                    autocomplete="email"
                    required
                >
            </div>

            <div class="campo-modal-clube">
                <label for="senha-login-clube">Senha</label>
                <input
                    type="password"
                    id="senha-login-clube"
                    name="senha"
                    placeholder="Digite sua senha"
                    autocomplete="current-password"
                    required
                >
            </div>

            <button type="submit" class="botao-cadastro-clube">
                Entrar na minha conta
                <span aria-hidden="true">↗</span>
            </button>
        `;

        // Oferece ao visitante a opção de voltar para o cadastro.
        acesso.innerHTML = `
            <span>Ainda não tem conta?</span>

            <button type="button" id="voltar-cadastro-clube">
                Criar minha conta
            </button>
        `;

        document.getElementById('voltar-cadastro-clube')
            .addEventListener('click', mostrarCadastro);
    }

    // Configura os eventos dos botões de abrir e fechar a janela.
    botaoAbrir.addEventListener('click', abrirModalClube);
    botaoFechar.addEventListener('click', fecharModalClube);

    // Localiza o botão de acesso ao Clube Dengo no cabeçalho.
const botaoEntrarHeader = document.getElementById('abrir-login-header');

// Guarda o estado de autenticação do cliente.
let clienteAutenticado = false;

// Consulta se existe uma sessão válida ao abrir a página.
async function verificarSessaoCliente() {

    try {
        const resposta = await fetch('http://localhost:3000/api/auth/me', {
            method: 'GET',
            credentials: 'include'
        });

        // Se não houver sessão, mantém o botão como Entrar.
        if (!resposta.ok) {
            clienteAutenticado = false;
            return;
        }

        const resultado = await resposta.json();

        // Obtém o primeiro nome do cliente autenticado.
        const nomeCompleto = resultado.cliente.full_name;
        const primeiroNome = nomeCompleto.trim().split(/\s+/)[0];

        const nomeExibido =
            primeiroNome.charAt(0).toLocaleUpperCase('pt-BR') +
            primeiroNome.slice(1);

        // Atualiza o estado e o texto do botão.
        clienteAutenticado = true;
        botaoEntrarHeader.textContent = `Olá, ${nomeExibido}`;

    } catch (erro) {
        console.error('Erro ao verificar a sessão do cliente:', erro);
    }
}

// Define o comportamento do botão do cabeçalho.
if (botaoEntrarHeader) {

    botaoEntrarHeader.addEventListener('click', () => {

        // Se estiver autenticado, abre diretamente o Clube.
        if (clienteAutenticado) {
            window.location.href = 'clube-dengo/clube-dengo.html';
            return;
        }

        // Se não estiver autenticado, abre a tela de login.
        abrirModalClube();
        document.getElementById('abrir-login-clube').click();
    });

    // Verifica a sessão assim que a página é carregada.
    verificarSessaoCliente();
}

    // Fecha a janela quando o cliente clica fora do formulário.
    modalClube.addEventListener('click', (evento) => {

        if (evento.target === modalClube) {
            fecharModalClube();
        }
    });

    // Permite fechar a janela usando a tecla Escape.
    document.addEventListener('keydown', (evento) => {

        if (
            evento.key === 'Escape' &&
            modalClube.classList.contains('ativo')
        ) {
            fecharModalClube();
        }
    });

    // Configura a troca entre as telas de cadastro e login.
    document.getElementById('abrir-login-clube')
        .addEventListener('click', mostrarLogin);

    // Envia os dados do cadastro ou login para a API.
    formulario.addEventListener('submit', async (evento) => {

        evento.preventDefault();

        limparMensagem();

        // Identifica se o cliente está criando uma conta ou entrando nela.
        const cadastrando = modoAtual === 'cadastro';

        let dados;

        // Prepara os dados para criar uma nova conta.
        if (cadastrando) {

            const nome = document.getElementById('nome-clube').value.trim();
            const cpf = document.getElementById('cpf-clube').value.replace(/\D/g, '');
            const email = document.getElementById('email-clube').value.trim();
            const whatsapp = document.getElementById('whatsapp-clube').value.trim();
            const senha = document.getElementById('senha-clube').value;
            const confirmarSenha = document.getElementById('confirmar-senha-clube').value;

            if (senha.length < 8) {
                mostrarMensagem('A senha precisa ter pelo menos 8 caracteres.');
                return;
            }

            if (senha !== confirmarSenha) {
                mostrarMensagem('As senhas não são iguais. Confira e tente novamente.');
                return;
            }

            dados = { nome, cpf, email, whatsapp, senha };

        } else {

            // Prepara os dados para entrar em uma conta existente.
            const email = document.getElementById('email-login-clube').value.trim();
            const senha = document.getElementById('senha-login-clube').value;

            dados = { email, senha };
        }

        try {

            // Escolhe a rota correspondente à operação solicitada.
            const rota = cadastrando ? '/api/auth/register' : '/api/auth/login';

            // Envia os dados para o servidor e permite o uso do cookie de sessão.
            const resposta = await fetch(`http://localhost:3000${rota}`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    credentials: 'include',
                    body: JSON.stringify(dados)
                }
            );

            const resultado = await resposta.json();

            // Apresenta a mensagem retornada pela API caso ocorra algum problema.
            if (!resposta.ok) {
                mostrarMensagem(
                    resultado.mensagem || 'Não foi possível concluir a operação.'
                );
                return;
            }

            // Confirma que a conta foi criada ou que o acesso foi realizado.
            mostrarMensagem(
                cadastrando
                    ? 'Conta criada com sucesso! Estamos preparando seu Clube Dengo...'
                    : 'Login realizado com sucesso! Estamos preparando seu Clube Dengo...',
                true
            );

            // Redireciona o cliente para sua área após o login.
            window.location.href = 'clube-dengo/clube-dengo.html';

            } catch (erro) {

            // Informa quando o navegador não consegue se comunicar com a API.
            mostrarMensagem(
                'Não foi possível conectar ao servidor. Tente novamente em instantes.'
            );

            console.error('Erro na autenticação:', erro);
        }
    });

});


// ========================================
// CLUBE DENGO - JANELA PREMIUM
// ========================================

// Localiza os elementos da janela Premium.
const premiumModal = document.getElementById('premiumModal');
const botaoAbrirPremium = document.getElementById('abrir-detalhes-premium');
const botaoConfirmarPremium = document.getElementById('confirmPremiumButton');

// Abre a janela com a apresentação dos benefícios Premium.
function abrirModalPremium() {
    if (!premiumModal) return;

    premiumModal.hidden = false;
    premiumModal.setAttribute('aria-hidden', 'false');

    // Impede a rolagem da página enquanto a janela estiver aberta.
    document.body.classList.add('modal-open');
}

// Fecha a janela Premium.
function fecharModalPremium() {
    if (!premiumModal) return;

    premiumModal.hidden = true;
    premiumModal.setAttribute('aria-hidden', 'true');

    // Libera a rolagem da página novamente.
    document.body.classList.remove('modal-open');
}

// Configura o botão que abre a apresentação do Premium.
if (botaoAbrirPremium && premiumModal) {
    botaoAbrirPremium.addEventListener('click', abrirModalPremium);
}

// Configura os elementos que fecham a janela.
if (premiumModal) {
    premiumModal.addEventListener('click', (evento) => {
        if (evento.target.closest('[data-action="close-premium"]')) {
            fecharModalPremium();
        }
    });
}

// Permite fechar a janela pressionando a tecla Escape.
document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && premiumModal && !premiumModal.hidden) {
        fecharModalPremium();
    }
});
