document.querySelector('#compartilhar').onclick=async()=>{const d={title:document.title,url:location.href};try{if(navigator.share)await navigator.share(d);else await navigator.clipboard.writeText(location.href)}catch(e){}};
const API=location.hostname.endsWith('.github.io')?'https://landing-pet.onrender.com':location.hostname==='localhost'?'http://localhost:3000':'';
const dinheiro=c=>Number(c)>0?(Number(c)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):null;
async function api(caminho,opcoes={}){const metodo=(opcoes.method||'GET').toUpperCase();let ultimoErro;for(let tentativa=1;tentativa<=4;tentativa++){try{const controle=new AbortController();const limite=setTimeout(()=>controle.abort(),45000);const r=await fetch(API+caminho,{credentials:'include',...opcoes,signal:controle.signal});clearTimeout(limite);const corpo=await r.json().catch(()=>({}));if(!r.ok)throw new Error(corpo.mensagem||'Não foi possível concluir agora.');return corpo}catch(e){ultimoErro=e;if(metodo!=='GET'||tentativa===4)throw e;await new Promise(resolver=>setTimeout(resolver,3000))}}throw ultimoErro}


const $=id=>document.getElementById(id);let produtos=[];
function render(){const busca=$('busca').value.toLowerCase();const lista=$('lista');lista.replaceChildren();
const filtrados=produtos.filter(p=>!busca||[p.nome,p.marca,p.categoria].filter(Boolean).join(' ').toLowerCase().includes(busca));
$('aviso').textContent=filtrados.length?'':'Nenhum produto encontrado.';
filtrados.forEach(p=>{const card=document.createElement('article');card.className='cartao';
if(p.imagem_url&&/^https:\/\//.test(p.imagem_url)){const img=document.createElement('img');img.className='foto';img.src=p.imagem_url;img.alt=p.nome;img.loading='lazy';img.onerror=()=>img.remove();card.appendChild(img)}
const h=document.createElement('h2');h.textContent=p.nome;card.appendChild(h);
const meta=document.createElement('p');meta.className='meta';meta.textContent=[p.marca,p.categoria,p.tamanho_volume].filter(Boolean).join(' · ');card.appendChild(meta);
const preco=document.createElement('p');preco.className='preco';preco.textContent=dinheiro(p.preco_centavos)||'Preço a confirmar';card.appendChild(preco);
const a=document.createElement('a');a.className='acao';a.target='_blank';a.rel='noopener';a.textContent=Number(p.estoque)>0?'Pedir pelo WhatsApp':'Consultar disponibilidade';
a.href='https://wa.me/5574981119595?text='+encodeURIComponent('Olá! Quero este produto da lojinha: '+p.nome);card.appendChild(a);lista.appendChild(card)})}
$('busca').addEventListener('input',render);
api('/api/produtos').then(c=>{produtos=(c.produtos||[]).filter(p=>p.publicado&&p.preco_centavos!=null);render()}).catch(e=>{$('aviso').textContent='Não foi possível carregar a lojinha agora. Tente novamente em instantes. ';const b=document.createElement('button');b.type='button';b.className='acao';b.textContent='Tentar novamente';b.onclick=()=>location.reload();$('aviso').appendChild(b)});

