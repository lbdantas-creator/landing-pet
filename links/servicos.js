document.querySelector('#compartilhar').onclick=async()=>{const d={title:document.title,url:location.href};try{if(navigator.share)await navigator.share(d);else await navigator.clipboard.writeText(location.href)}catch(e){}};
const API=location.hostname.endsWith('.github.io')?'https://petshop.verticecorptech.com.br':location.hostname==='localhost'?'http://localhost:3000':'';
const dinheiro=c=>Number(c)>0?(Number(c)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):null;
async function api(caminho,opcoes={}){const metodo=(opcoes.method||'GET').toUpperCase();let ultimoErro;for(let tentativa=1;tentativa<=4;tentativa++){try{const controle=new AbortController();const limite=setTimeout(()=>controle.abort(),45000);const r=await fetch(API+caminho,{credentials:'include',cache:'no-store',...opcoes,signal:controle.signal});clearTimeout(limite);const corpo=await r.json().catch(()=>({}));if(!r.ok)throw new Error(corpo.mensagem||'Não foi possível concluir agora.');return corpo}catch(e){ultimoErro=e;if(metodo!=='GET'||tentativa===4)throw e;await new Promise(resolver=>setTimeout(resolver,3000))}}throw ultimoErro}
const $=id=>document.getElementById(id);
// Lista exata dos links, na ordem definida pela loja. Os oito primeiros vêm
// da Central/API (nome, descrição, foto e preços reais); os três últimos
// têm ação própria existente.
const ORDEM=['Banho e tosa','Tosa higiênica','Hidratação e estética','Consulta veterinária','Vacinação','Creche/Day Care','Adestramento','Passeio'];
const ESPECIAIS=[
 {nome:'Hospedagem',descricao:'Hospedagem combinada diretamente com a loja, conforme datas e disponibilidade.',preco:'Valor a confirmar pela loja',acao:'Combinar pelo WhatsApp',href:'https://wa.me/5574981119595?text='+encodeURIComponent('Olá! Quero combinar hospedagem para o meu pet na Dengo de Pata.')},
 {nome:'Táxi pet',descricao:'Busca e leva o seu pet com cuidado, com rota e valor calculados pelo trajeto.',preco:'R$ 7,00 + R$ 3,00/km · mínimo de R$ 15,00',acao:'Calcular o Táxi pet',href:'/links/taxi-pet.html'},
 {nome:'Rações e acessórios',descricao:'Rações, petiscos, brinquedos, higiene e acessórios na lojinha da Dengo.',preco:'Preços na lojinha',acao:'Ver a lojinha',href:'/links/lojinha.html'}
];
function cartao(numero,nome){const card=document.createElement('article');card.className='cartao';const h=document.createElement('h2');h.textContent=String(numero).padStart(2,'0')+' · '+nome;card.appendChild(h);return card}
function texto(card,classe,conteudo){if(!conteudo)return;const p=document.createElement('p');p.className=classe;p.textContent=conteudo;card.appendChild(p)}
function botao(card,rotulo,href){const a=document.createElement('a');a.className='acao';a.textContent=rotulo;a.href=href;card.appendChild(a)}
// Desenha a lista completa de imediato: os três especiais (incluindo o
// Táxi pet) não dependem da API e ficam visíveis/clicáveis mesmo se ela
// demorar ou falhar. Os oito primeiros entram como "carregando" e são
// substituídos pelos dados reais da Central quando a API responde.
const lista=$('lista');
const placeholders=ORDEM.map((nome,i)=>{const card=cartao(i+1,nome);texto(card,'meta','Carregando informações do serviço…');lista.appendChild(card);return card});
ESPECIAIS.forEach((s,i)=>{
 const card=cartao(ORDEM.length+i+1,s.nome);
 texto(card,'meta',s.descricao);texto(card,'preco',s.preco);botao(card,s.acao,s.href);
 lista.appendChild(card);
});
api('/api/servicos').then(c=>{
 const cadastrados=(c.servicos||[]).filter(s=>s.ativo!==false);
 const porNome=new Map(cadastrados.map(s=>[s.nome,s]));
 $('aviso').textContent='';
 ORDEM.forEach((nome,i)=>{
  const s=porNome.get(nome);const card=cartao(i+1,nome);
  if(!s){texto(card,'meta','Indisponível no momento. Fale com a loja para saber mais.');placeholders[i].replaceWith(card);return}
  if(s.imagem_url&&/^(https:\/\/|data:image\/)/.test(s.imagem_url)){const img=document.createElement('img');img.className='foto';img.src=s.imagem_url;img.alt=s.nome;img.loading='lazy';img.onerror=()=>img.remove();card.insertBefore(img,card.firstChild)}
  texto(card,'meta',[s.especie==='caes'?'Cães':s.especie==='gatos'?'Gatos':s.especie==='caes_e_gatos'?'Cães e gatos':null,s.duracao_min?s.duracao_min+' min':null].filter(Boolean).join(' · '));
  texto(card,'meta',s.descricao);
  const partes=[];const fixo=dinheiro(s.preco_fixo_centavos);
  if(fixo)partes.push((s.a_partir_de?'A partir de ':'')+fixo);
  [['Pequeno','preco_pequeno_centavos'],['Médio','preco_medio_centavos'],['Grande','preco_grande_centavos']].forEach(([r,campo])=>{const v=dinheiro(s[campo]);if(v)partes.push(r+': '+v)});
  texto(card,'preco',(partes.join(' · ')||'Valor a confirmar pela loja')+(s.cobrado_por==='diaria'?' por diária':s.cobrado_por==='sessao'?' por sessão':''));
  botao(card,'Agendar este serviço','/links/agendar.html?servico='+encodeURIComponent(s.nome));
  placeholders[i].replaceWith(card);
 });
}).catch(e=>{placeholders.forEach((card,i)=>{const novo=cartao(i+1,ORDEM[i]);texto(novo,'meta','Não foi possível carregar este serviço agora.');card.replaceWith(novo)});$('aviso').textContent='Não foi possível carregar os serviços cadastrados agora. Hospedagem, Táxi pet e Rações e acessórios continuam disponíveis abaixo. ';const b=document.createElement('button');b.type='button';b.className='acao';b.textContent='Tentar novamente';b.onclick=()=>location.reload();$('aviso').appendChild(b)});
