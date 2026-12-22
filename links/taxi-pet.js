(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
var origem=$('origem'),destino=$('destino'),tipo=$('tipo'),botao=$('calcular'),aviso=$('aviso');
var CENTRO={lat:-12.973,lon:-38.5014},BBOX='-38.65,-13.05,-38.30,-12.80',VIEWBOX='-38.65,-12.80,-38.30,-13.05';
var mapa=null,camadas=[],calculo=null,timers=new WeakMap(),buscas=new WeakMap();
$('compartilhar').onclick=async function(){var d={title:document.title,url:location.href};try{if(navigator.share)await navigator.share(d);else{await navigator.clipboard.writeText(location.href);aviso.textContent='Link copiado.'}}catch(e){}};
function dinheiro(v){return v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}
function km(v){return v.toFixed(2).replace('.',',')+' km'}
function atualizarWhats(){
 var linhas=['Olá! Quero combinar o Táxi pet da Dengo de Pata.','Origem: '+(origem.value.trim()||'-'),'Destino: '+(destino.value.trim()||'-'),'Percurso: '+(tipo.value==='ida_volta'?'Ida e volta':'Somente ida')];
 if(calculo){linhas.push('Distância estimada: '+km(calculo.distanciaTotalKm));linhas.push('Valor estimado: '+dinheiro(calculo.valor))}
 $('whats').href='https://wa.me/5574981119595?text='+encodeURIComponent(linhas.join('\n'));
}
function prepararMapa(){
 if(typeof L==='undefined')throw new Error('Não foi possível carregar o mapa agora. Confira sua conexão e tente novamente.');
 if(!mapa){
  mapa=L.map('mapa').setView([CENTRO.lat,CENTRO.lon],11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(mapa);
 }
 setTimeout(function(){mapa.invalidateSize()},60);
 return mapa;
}
function limpar(){camadas.forEach(function(c){c.remove()});camadas=[]}
function marcador(coord,rotulo,cor){
 var m=L.circleMarker([coord[1],coord[0]],{radius:11,color:'#fff',weight:3,fillColor:cor,fillOpacity:1}).bindPopup(rotulo);
 if(m.bindTooltip)m.bindTooltip(rotulo,{permanent:true,direction:'top',offset:[0,-12],className:'rotulo-marcador'});
 return m;
}
function mostrarPonto(coord,rotulo){
 try{var m=prepararMapa();limpar();var mk=marcador(coord,rotulo,rotulo==='Origem'?'#465f4e':'#b77d5b').addTo(m);camadas.push(mk);m.setView([coord[1],coord[0]],14);
 $('distancia').textContent='Agora informe o outro endereço para ver a rota e o valor.';$('valor').textContent='';}catch(e){aviso.className='aviso erro';aviso.textContent=e.message}
}
function textoPhoton(p){
 var partes=[],rua=p.street||p.name;
 if(rua)partes.push(p.housenumber?rua+', '+p.housenumber:rua);
 if(p.name&&p.street&&p.name!==p.street)partes.unshift(p.name);
 [p.district,p.city,p.state,p.postcode].forEach(function(x){if(x&&partes.indexOf(x)<0)partes.push(x)});
 return partes.join(', ');
}
async function photon(texto,sinal){
 var q=new URLSearchParams({q:texto,limit:'6',lat:String(CENTRO.lat),lon:String(CENTRO.lon),bbox:BBOX});
 var r=await fetch('https://photon.komoot.io/api/?'+q,{signal:sinal});if(!r.ok)throw new Error('Busca indisponível.');
 var d=await r.json(),vistos=new Set();
 return (d.features||[]).map(function(i){return{texto:textoPhoton(i.properties||{}),coordenadas:i.geometry&&i.geometry.coordinates}}).filter(function(i){if(!i.texto||!i.coordenadas||vistos.has(i.texto))return false;vistos.add(i.texto);return true});
}
async function nominatim(texto,sinal){
 var q=new URLSearchParams({format:'jsonv2',limit:'6',countrycodes:'br','accept-language':'pt-BR',viewbox:VIEWBOX,q:texto});
 var r=await fetch('https://nominatim.openstreetmap.org/search?'+q,{signal:sinal});if(!r.ok)throw new Error('Busca indisponível.');
 var d=await r.json();if(!Array.isArray(d))throw new Error('Resposta inválida.');
 return d.map(function(e){return{texto:e.display_name,coordenadas:[Number(e.lon),Number(e.lat)]}});
}
async function buscar(texto,sinal){
 try{return await photon(texto,sinal)}catch(e){if(e.name==='AbortError')throw e;return nominatim(texto,sinal)}
}
function status(lista,texto){lista.innerHTML='';var d=document.createElement('div');d.className='status';d.textContent=texto;lista.appendChild(d);lista.hidden=false}
async function sugestoes(campo,lista,texto){
 var anterior=buscas.get(campo);if(anterior)anterior.abort();
 var controle=new AbortController();buscas.set(campo,controle);
 try{
  var itens=await buscar(texto,controle.signal);
  if(campo.value.trim()!==texto)return;
  if(!itens.length){status(lista,'Nenhum endereço encontrado. Confira a escrita ou digite o bairro.');return}
  lista.innerHTML='';
  itens.forEach(function(item){
   var b=document.createElement('button');b.type='button';b.setAttribute('role','option');b.textContent=item.texto;
   b.onclick=function(){selecionar(campo,lista,item)};lista.appendChild(b);
  });
  lista.hidden=false;
 }catch(e){
  if(e.name==='AbortError'||campo.value.trim()!==texto)return;
  status(lista,'Não foi possível buscar endereços agora. Confira sua conexão e tente de novo.');
 }
}
function selecionar(campo,lista,item){
 campo.value=item.texto;campo.dataset.coordenadas=JSON.stringify(item.coordenadas);lista.hidden=true;lista.innerHTML='';atualizarWhats();
 if(origem.dataset.coordenadas&&destino.dataset.coordenadas)calcular();
 else{mostrarPonto(item.coordenadas,campo===origem?'Origem':'Destino');var outro=campo===origem?destino:origem;if(!outro.value.trim())outro.focus()}
}
function prepararCampo(campo,lista){
 campo.addEventListener('input',function(){
  delete campo.dataset.coordenadas;calculo=null;atualizarWhats();clearTimeout(timers.get(campo));
  var texto=campo.value.trim();
  if(texto.length<3){lista.hidden=true;lista.innerHTML='';return}
  status(lista,'Buscando endereços...');
  timers.set(campo,setTimeout(function(){sugestoes(campo,lista,texto)},300));
 });
 campo.addEventListener('blur',function(){setTimeout(function(){lista.hidden=true},180)});
 campo.addEventListener('keydown',function(e){if(e.key==='Escape')lista.hidden=true});
}
prepararCampo(origem,$('sugestoes-origem'));prepararCampo(destino,$('sugestoes-destino'));
async function coordenadas(campo){
 if(campo.dataset.coordenadas)return JSON.parse(campo.dataset.coordenadas);
 var texto=campo.value.trim();if(!texto)throw new Error('Informe a origem e o destino.');
 var itens=await buscar(texto);
 if(!itens.length)throw new Error('Não encontramos esse endereço. Escolha uma das sugestões que aparecem ao digitar.');
 campo.dataset.coordenadas=JSON.stringify(itens[0].coordenadas);return itens[0].coordenadas;
}
async function rota(o,d){
 var url='https://router.project-osrm.org/route/v1/driving/'+o[0]+','+o[1]+';'+d[0]+','+d[1]+'?overview=full&geometries=geojson';
 var r=await fetch(url),dados=await r.json();
 if(!r.ok||dados.code!=='Ok'||!dados.routes||!dados.routes.length)throw new Error('Não foi possível calcular o percurso agora.');
 return dados.routes[0];
}
function desenhar(rotas,o,d){
 var m=prepararMapa();limpar();var limites=L.latLngBounds([]);
 rotas.forEach(function(r,i){
  var pontos=r.geometry.coordinates.map(function(c){return[c[1],c[0]]});
  camadas.push(L.polyline(pontos,{color:'#fff',weight:11,opacity:.9}).addTo(m));
  camadas.push(L.polyline(pontos,{color:i===0?'#465f4e':'#b77d5b',weight:6,opacity:1,dashArray:i===0?null:'2 7'}).addTo(m));
  pontos.forEach(function(p){limites.extend(p)});
 });
 camadas.push(marcador(o,'Origem','#465f4e').addTo(m));
 camadas.push(marcador(d,'Destino','#b77d5b').addTo(m));
 m.fitBounds(limites,{padding:[40,40],maxZoom:15});setTimeout(function(){m.invalidateSize()},300);
}
async function calcular(){
 aviso.className='aviso';aviso.textContent='';
 try{
  if(!origem.value.trim()||!destino.value.trim())throw new Error('Informe a origem e o destino.');
  botao.disabled=true;botao.textContent='Calculando percurso...';
  $('distancia').textContent='Calculando distância...';$('valor').textContent='';
  var o=await coordenadas(origem),d=await coordenadas(destino),r=await rota(o,d);
  var idaEVolta=tipo.value==='ida_volta',idaKm=r.distance/1000,totalKm=idaEVolta?idaKm*2:idaKm;
  var valor=Math.max(15,7+3*totalKm);calculo={distanciaTotalKm:totalKm,valor:valor};
  var rotas=[r];
  if(idaEVolta)rotas.push({geometry:{coordinates:r.geometry.coordinates.slice().reverse()}});
  desenhar(rotas,o,d);
  $('distancia').textContent=idaEVolta?'Distância total: '+km(totalKm)+' (ida e volta: 2 × '+km(idaKm)+' por trajeto)':'Distância total: '+km(totalKm);
  $('valor').textContent='Valor estimado do percurso: '+dinheiro(valor)+(idaEVolta?' (ida e volta)':'');
  atualizarWhats();
 }catch(e){
  calculo=null;atualizarWhats();aviso.className='aviso erro';aviso.textContent=e.message;
  $('distancia').textContent='Não foi possível calcular o percurso.';$('valor').textContent='';
 }finally{botao.disabled=false;botao.textContent='Calcular percurso e valor'}
}
$('form').addEventListener('submit',function(e){e.preventDefault();calcular()});
tipo.addEventListener('change',function(){atualizarWhats();if(origem.dataset.coordenadas&&destino.dataset.coordenadas)calcular()});
try{prepararMapa()}catch(e){aviso.className='aviso erro';aviso.textContent=e.message}
atualizarWhats();
})();
