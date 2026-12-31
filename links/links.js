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

/* Clube Dengo na própria página de links: login/cadastro em
   modal, sem mudar de página até entrar. Só após sucesso no
   backend vai para o Clube logado (ou área do papel). */
(function () {
  var abrir = document.getElementById('abrirClube');
  var overlay = document.getElementById('clubeOverlay');
  if (!abrir || !overlay) return;
  var titulo = document.getElementById('clubeTitulo');
  var texto = document.getElementById('clubeTexto');
  var formulario = document.getElementById('clubeFormulario');
  var mensagem = document.getElementById('clubeMensagem');
  var alternar = document.getElementById('clubeAlternar');
  var modo = 'login';
  var API = location.hostname.endsWith('.github.io')
    ? 'https://petshop.verticecorptech.com.br'
    : location.hostname === 'localhost' ? 'http://localhost:3000' : '';

  function mostrarMensagem(t, sucesso) {
    mensagem.textContent = t || '';
    mensagem.hidden = !t;
    mensagem.classList.toggle('sucesso', Boolean(sucesso));
  }
  function campo(rotulo, id, tipo, attrs) {
    return '<div class="clube-campo"><label for="' + id + '">' + rotulo +
      '</label><input type="' + tipo + '" id="' + id + '" ' + attrs + ' required></div>';
  }
  function renderizar(email) {
    var cadastrando = modo === 'cadastro';
    titulo.textContent = cadastrando ? 'Faça parte da família!' : 'Que bom ter você de volta!';
    texto.textContent = cadastrando
      ? 'Crie sua conta e comece a aproveitar os benefícios do Clube Dengo para você e seu pet.'
      : 'Entre na sua conta para acompanhar seus pontos, compras e agendamentos.';
    formulario.innerHTML = cadastrando
      ? campo('Nome completo', 'clubeNome', 'text', 'name="nome" placeholder="Como podemos te chamar?" autocomplete="name"') +
        campo('CPF', 'clubeCpf', 'text', 'name="cpf" placeholder="000.000.000-00" inputmode="numeric" autocomplete="off" maxlength="14"') +
        campo('E-mail', 'clubeEmail', 'email', 'name="email" placeholder="seuemail@exemplo.com" autocomplete="email"') +
        campo('WhatsApp', 'clubeWhatsapp', 'tel', 'name="whatsapp" placeholder="(00) 00000-0000" autocomplete="tel"') +
        campo('Senha', 'clubeSenha', 'password', 'name="senha" placeholder="Crie uma senha" autocomplete="new-password" minlength="8"') +
        campo('Confirmar senha', 'clubeConfirmar', 'password', 'name="confirmar-senha" placeholder="Digite novamente sua senha" autocomplete="new-password" minlength="8"') +
        '<p class="clube-aceite">Ao criar sua conta, você concorda com os <a href="/termos.html" target="_blank" rel="noopener noreferrer">Termos de uso</a> e reconhece a <a href="/privacidade.html" target="_blank" rel="noopener noreferrer">Política de privacidade</a> da Dengo de Pata.</p>' +
        '<button type="submit" class="clube-enviar">Criar minha conta</button>'
      : campo('E-mail', 'clubeEmail', 'email', 'name="email" placeholder="seuemail@exemplo.com" autocomplete="email"') +
        campo('Senha', 'clubeSenha', 'password', 'name="senha" placeholder="Digite sua senha" autocomplete="current-password"') +
        '<button type="submit" class="clube-enviar">Entrar na minha conta</button>';
    if (email) { var e = formulario.querySelector('#clubeEmail'); if (e) e.value = email; }
    alternar.innerHTML = cadastrando
      ? 'Já é cliente? <button type="button">Entrar na minha conta</button>'
      : 'Ainda não tem conta? <button type="button">Se cadastrar</button>';
    alternar.querySelector('button').addEventListener('click', function () {
      modo = cadastrando ? 'login' : 'cadastro';
      mostrarMensagem('');
      renderizar();
    });
    var primeiro = formulario.querySelector('input');
    if (primeiro) primeiro.focus();
  }
  function fechar() {
    overlay.hidden = true;
    document.body.style.overflow = '';
    abrir.focus();
  }
  abrir.addEventListener('click', function () {
    modo = 'login';
    mostrarMensagem('');
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    renderizar();
  });
  document.getElementById('clubeVoltar').addEventListener('click', fechar);
  document.getElementById('clubeFechar').addEventListener('click', fechar);
  overlay.addEventListener('click', function (ev) { if (ev.target === overlay) fechar(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !overlay.hidden) fechar();
  });

  formulario.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var cadastrando = modo === 'cadastro';
    var valor = function (id) {
      var c = formulario.querySelector('#' + id);
      return c ? c.value.trim() : '';
    };
    var dados;
    if (cadastrando) {
      var senha = valor('clubeSenha');
      if (senha.length < 8) { mostrarMensagem('A senha precisa ter pelo menos 8 caracteres.'); return; }
      if (senha !== valor('clubeConfirmar')) { mostrarMensagem('As senhas não são iguais. Confira e tente novamente.'); return; }
      dados = {
        nome: valor('clubeNome'),
        cpf: valor('clubeCpf').replace(/\D/g, ''),
        email: valor('clubeEmail'),
        whatsapp: valor('clubeWhatsapp'),
        senha: senha
      };
      if (!dados.nome || !dados.cpf || !dados.email || !dados.whatsapp) {
        mostrarMensagem('Confira os campos do cadastro antes de enviar.'); return;
      }
    } else {
      dados = { email: valor('clubeEmail'), senha: valor('clubeSenha'), area: 'cliente' };
      if (!dados.email || !dados.senha) {
        mostrarMensagem('Informe seu e-mail e sua senha para entrar.'); return;
      }
    }
    var enviar = formulario.querySelector('button[type="submit"]');
    if (enviar) enviar.disabled = true;
    try {
      var enviarAuth = function () {
        return fetch(API + (cadastrando ? '/api/auth/register' : '/api/auth/login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(dados)
        });
      };
      var resposta = await enviarAuth();
      var resultado = await resposta.json().catch(function () { return {}; });
      if (!cadastrando && !resposta.ok && (resposta.status >= 500 || !resultado.mensagem)) {
        await new Promise(function (r) { setTimeout(r, 1200); });
        resposta = await enviarAuth();
        resultado = await resposta.json().catch(function () { return {}; });
      }
      if (!resposta.ok) {
        if (cadastrando && resposta.status === 409 && resultado.codigo === 'cadastro_nao_concluido') {
          mostrarMensagem('Não foi possível concluir com esses dados. Se você já tiver conta, entre com seu e-mail; se acabou de se cadastrar, confira sua caixa de entrada para verificar o e-mail.');
        } else {
          mostrarMensagem(resultado.mensagem || 'Não foi possível concluir a operação.');
        }
        return;
      }
      if (cadastrando && !resultado.cliente) {
        modo = 'login';
        renderizar(dados.email);
        mostrarMensagem('Recebemos seu cadastro. Se os dados estiverem corretos, enviamos um link de verificação para o seu e-mail — confira também a caixa de spam. Depois de verificar, entre por aqui. Se você já tiver conta, é só entrar.', true);
        return;
      }
      var sessao = await fetch(API + '/api/auth/me', { credentials: 'include' });
      if (!sessao.ok) {
        await new Promise(function (r) { setTimeout(r, 800); });
        sessao = await fetch(API + '/api/auth/me', { credentials: 'include' });
      }
      if (!sessao.ok) {
        mostrarMensagem('Seu login foi aceito, mas o navegador não guardou a sessão. Tente pelo endereço oficial da loja ou permita os cookies deste site e entre novamente.');
        return;
      }
      var papel = (resultado.cliente || {}).role || 'cliente';
      mostrarMensagem(cadastrando ? 'Conta criada com sucesso! Preparando seu Clube Dengo...' : 'Login realizado com sucesso! Preparando seu Clube Dengo...', true);
      var destino = papel === 'dono' ? '/dono/dono.html'
        : papel === 'funcionario' ? '/funcionario/funcionario.html'
        : papel === 'veterinario' ? '/veterinario/veterinario.html'
        : '/clube-dengo/clube-dengo.html';
      window.location.href = destino;
    } catch (erro) {
      mostrarMensagem('Não foi possível conectar ao servidor. Tente novamente em instantes.');
    } finally {
      if (enviar) enviar.disabled = false;
    }
  });
})();
