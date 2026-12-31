document.querySelector('#compartilhar').onclick=async()=>{const d={title:document.title,url:location.href};try{if(navigator.share)await navigator.share(d);else await navigator.clipboard.writeText(location.href)}catch(e){}};
const API=location.hostname.endsWith('.github.io')?'https://petshop.verticecorptech.com.br':location.hostname==='localhost'?'http://localhost:3000':'';
const dinheiro=c=>Number(c)>0?(Number(c)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):null;
async function api(caminho,opcoes={}){const metodo=(opcoes.method||'GET').toUpperCase();let ultimoErro;for(let tentativa=1;tentativa<=4;tentativa++){try{const controle=new AbortController();const limite=setTimeout(()=>controle.abort(),45000);const r=await fetch(API+caminho,{credentials:'include',cache:'no-store',...opcoes,signal:controle.signal});clearTimeout(limite);const corpo=await r.json().catch(()=>({}));if(!r.ok)throw new Error(corpo.mensagem||'Não foi possível concluir agora.');return corpo}catch(e){ultimoErro=e;if(metodo!=='GET'||tentativa===4)throw e;await new Promise(resolver=>setTimeout(resolver,3000))}}throw ultimoErro}


const $=id=>document.getElementById(id);let servicos=[],vets=[],sessao=null,criando=false;
const hoje=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bahia',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());$('data').min=hoje;
function servicoAtual(){return servicos.find(s=>s.nome===$('servico').value)}
function ehConsulta(){return /consulta veterin/i.test($('servico').value)}
function mostrarPreco(){const s=servicoAtual();if(!s){$('preco').textContent='';return}const campo={pequeno:'preco_pequeno_centavos',medio:'preco_medio_centavos',grande:'preco_grande_centavos'}[$('porte').value];
let v=dinheiro(s.preco_fixo_centavos)||(campo&&dinheiro(s[campo]));if(ehConsulta()){const vet=vets.find(v=>String(v.id)===$('vet').value);v=dinheiro(vet&&vet.valor_consulta_centavos)||v}
$('preco').textContent=v?((s.a_partir_de?'A partir de ':'')+v+(s.cobrado_por==='diaria'?' por diária':s.cobrado_por==='sessao'?' por sessão':'')):'Valor a confirmar pela loja.'}
async function horarios(){const s=$('servico').value,d=$('data').value;const sel=$('horario');sel.innerHTML='<option value="">Escolha serviço e data</option>';if(!s||!d)return;
if(ehConsulta()&&vets.length&&!$('vet').value){sel.innerHTML='<option value="">Escolha o veterinário</option>';return}
sel.innerHTML='<option value="">Consultando horários…</option>';try{const q=new URLSearchParams({servico:s,data:d});if(ehConsulta()&&$('vet').value)q.set('veterinario_id',$('vet').value);
const c=await api('/api/agendamentos/disponibilidade?'+q);sel.innerHTML='<option value="">Selecione</option>';
(c.horarios||[]).forEach(h=>{const o=document.createElement('option');o.value=h.horario;o.textContent=h.horario+(h.ocupado?' — Ocupado':'');o.disabled=!!h.ocupado;sel.appendChild(o)});
$('aviso-horario').textContent=c.aviso||((c.horarios||[]).length?'Horários ocupados já têm outro pet neste serviço.':'Nenhum horário neste dia. Escolha outra data.')}
catch(e){sel.innerHTML='<option value="">Selecione</option>';['08:00','09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00'].forEach(h=>sel.add(new Option(h,h)));
$('aviso-horario').textContent='Não foi possível consultar agora; a loja confirma se o horário está livre.'}}
function atualizarWhats(){const linhas=['Olá! Quero agendar um cuidado na Dengo de Pata.','Serviço: '+($('servico').value||'-'),'Tutor: '+($('tutor').value||'-'),'Pet: '+($('pet').value||'-'),'Data: '+($('data').value||'-'),'Horário: '+($('horario').value||'-')];
$('whats').href='https://wa.me/5574981119595?text='+encodeURIComponent(linhas.join('\n'))}
async function carregar(){try{const c=await api('/api/servicos');const ORDEM=['Banho e tosa','Tosa higiênica','Hidratação e estética','Consulta veterinária','Vacinação','Creche/Day Care','Adestramento','Passeio'];const cadastrados=(c.servicos||[]).filter(s=>s.ativo!==false);servicos=ORDEM.map(n=>cadastrados.find(s=>s.nome===n)).filter(Boolean);
$('servico').innerHTML='<option value="">Selecione o serviço</option>';servicos.forEach(s=>$('servico').add(new Option(s.nome,s.nome)));$('servico').add(new Option('Táxi pet','__taxi_pet__'));
const desejado=new URLSearchParams(location.search).get('servico');if(desejado==='taxi-pet'||desejado==='Táxi pet'){location.href='/links/taxi-pet.html';return}if(desejado&&servicos.some(s=>s.nome===desejado))$('servico').value=desejado}catch(e){$('servico').innerHTML='<option value="">Serviços indisponíveis agora</option>';$('servico').add(new Option('Táxi pet','__taxi_pet__'))}
try{const c=await api('/api/veterinarios');vets=(c.veterinarios||[]).filter(v=>v.ativo!==false)}catch(e){}
try{const c=await api('/api/auth/me');sessao=c.cliente||c.usuario||c;$('conta').hidden=true;if(sessao.nome)$('tutor').value=sessao.nome;if(sessao.whatsapp)$('whatsapp').value=sessao.whatsapp}catch(e){}
atualizarVet();mostrarPreco();horarios();atualizarWhats()}
function atualizarVet(){const mostrar=ehConsulta();$('campo-vet').hidden=!mostrar;$('vet').required=mostrar&&vets.length>0;
if(mostrar&&!$('vet').options.length){$('vet').innerHTML='<option value="">Selecione o veterinário</option>';vets.forEach(v=>$('vet').add(new Option(v.nome+(dinheiro(v.valor_consulta_centavos)?' · '+dinheiro(v.valor_consulta_centavos):''),v.id)))}
const vet=vets.find(v=>String(v.id)===$('vet').value);$('campo-modalidade').hidden=!(mostrar&&vet&&vet.modalidade==='ambos')}
function modo(criar){criando=criar;$('modo-entrar').classList.toggle('ativo',!criar);$('modo-criar').classList.toggle('ativo',criar);$('campo-cpf').hidden=!criar;$('cpf').required=criar}
$('modo-entrar').onclick=()=>modo(false);$('modo-criar').onclick=()=>modo(true);
['servico','vet','porte','data'].forEach(id=>$(id).addEventListener('change',()=>{if($('servico').value==='__taxi_pet__'){location.href='/links/taxi-pet.html';return}atualizarVet();mostrarPreco();horarios();atualizarWhats()}));
document.querySelectorAll('input,select,textarea').forEach(el=>el.addEventListener('input',atualizarWhats));
$('form').onsubmit=async e=>{e.preventDefault();const aviso=$('aviso');aviso.className='aviso';aviso.textContent='Enviando…';$('enviar').disabled=true;
try{if(!sessao){const dados=criando?{nome:$('tutor').value.trim(),cpf:$('cpf').value.replace(/\D/g,''),email:$('email').value.trim(),whatsapp:$('whatsapp').value.trim(),senha:$('senha').value}:{email:$('email').value.trim(),senha:$('senha').value,area:'cliente'};
const c=await api(criando?'/api/auth/register':'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(dados)});sessao=c.cliente||c;$('conta').hidden=true}
let petId=null;try{const c=await api('/api/pets');const existente=(c.pets||[]).find(p=>p.nome.toLowerCase()===$('pet').value.trim().toLowerCase());if(existente)petId=existente.id}catch(e){}
if(!petId){const peso=$('peso').value?Number($('peso').value):null;const c=await api('/api/pets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nome:$('pet').value.trim(),especie:$('especie').value,peso_kg:peso})});petId=c.pet.id}
const corpo={pet_id:Number(petId),servico:$('servico').value,data_hora:$('data').value+'T'+$('horario').value+':00',observacoes:['Tutor: '+$('tutor').value.trim(),'WhatsApp: '+$('whatsapp').value.trim(),'Porte informado: '+$('porte').selectedOptions[0].textContent,$('obs').value.trim()].filter(Boolean).join(' | ')};
if(ehConsulta()&&$('vet').value){corpo.veterinario_id=Number($('vet').value);const vet=vets.find(v=>String(v.id)===$('vet').value);if(vet&&vet.modalidade==='ambos')corpo.modalidade_consulta=$('modalidade').value}
await api('/api/agendamentos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(corpo)});
aviso.className='aviso sucesso';aviso.textContent='Agendamento solicitado! Ele está aguardando a confirmação da loja. Você acompanha no Clube Dengo.';$('enviar').textContent='Agendamento solicitado'}
catch(err){aviso.className='aviso erro';aviso.textContent=err.message+' Se preferir, envie pelo WhatsApp abaixo, sem reserva automática.';$('enviar').disabled=false}};
carregar();

