document.querySelector('#compartilhar').onclick=async()=>{const d={title:document.title,url:location.href};try{if(navigator.share)await navigator.share(d);else await navigator.clipboard.writeText(location.href)}catch(e){}};
const API=location.hostname.endsWith('.github.io')?'https://landing-pet.onrender.com':location.hostname==='localhost'?'http://localhost:3000':'';
const dinheiro=c=>Number(c)>0?(Number(c)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):null;
async function api(caminho,opcoes={}){const metodo=(opcoes.method||'GET').toUpperCase();let ultimoErro;for(let tentativa=1;tentativa<=4;tentativa++){try{const controle=new AbortController();const limite=setTimeout(()=>controle.abort(),45000);const r=await fetch(API+caminho,{credentials:'include',cache:'no-store',...opcoes,signal:controle.signal});clearTimeout(limite);const corpo=await r.json().catch(()=>({}));if(!r.ok)throw new Error(corpo.mensagem||'Não foi possível concluir agora.');return corpo}catch(e){ultimoErro=e;if(metodo!=='GET'||tentativa===4)throw e;await new Promise(resolver=>setTimeout(resolver,3000))}}throw ultimoErro}


const $=id=>document.getElementById(id);
api('/api/servicos').then(c=>{const lista=$('lista');const servicos=(c.servicos||[]).filter(s=>s.ativo!==false);
$('aviso').textContent=servicos.length?'':'Nenhum serviço disponível agora.';
servicos.forEach(s=>{const card=document.createElement('article');card.className='cartao';if(s.imagem_url&&/^https:\/\//.test(s.imagem_url)){const img=document.createElement('img');img.className='foto';img.src=s.imagem_url;img.alt=s.nome;img.loading='lazy';img.onerror=()=>img.remove();card.appendChild(img)}const h=document.createElement('h2');h.textContent=s.nome;card.appendChild(h);const metaServico=[s.especie==='caes'?'Cães':s.especie==='gatos'?'Gatos':s.especie==='caes_e_gatos'?'Cães e gatos':null,s.duracao_min?s.duracao_min+' min':null].filter(Boolean).join(' · ');if(metaServico){const m=document.createElement('p');m.className='meta';m.textContent=metaServico;card.appendChild(m)}
if(s.descricao){const d=document.createElement('p');d.className='meta';d.textContent=s.descricao;card.appendChild(d)}
const partes=[];const fixo=dinheiro(s.preco_fixo_centavos);
if(fixo)partes.push((s.a_partir_de?'A partir de ':'')+fixo);[['Pequeno','preco_pequeno_centavos'],['Médio','preco_medio_centavos'],['Grande','preco_grande_centavos']].forEach(([r,campo])=>{const v=dinheiro(s[campo]);if(v)partes.push(r+': '+v)});
const p=document.createElement('p');p.className='preco';p.textContent=(partes.join(' · ')||'Valor a confirmar pela loja')+(s.cobrado_por==='diaria'?' por diária':s.cobrado_por==='sessao'?' por sessão':'');card.appendChild(p);
const a=document.createElement('a');a.className='acao';a.textContent='Agendar este serviço';a.href='/links/agendar.html?servico='+encodeURIComponent(s.nome);card.appendChild(a);lista.appendChild(card)})})
.catch(e=>{$('aviso').textContent='Não foi possível carregar os serviços agora. Tente novamente em instantes. ';const b=document.createElement('button');b.type='button';b.className='acao';b.textContent='Tentar novamente';b.onclick=()=>location.reload();$('aviso').appendChild(b)});

