// Reglas de nombres, copiadas del juego. No editar a mano.
const PART=['de','del','la','las','los','da','di','do','dos','van','von','y'],fold=x=>String(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),nkey=x=>fold(x).replace(/[^a-z]+/g,'-').replace(/^-|-$/g,'');
const BAN=new Set('anonimo anonima anonymous anon jugador jugadora player user usuario usuaria username admin administrador moderador mod test testing prueba probando invitado guest nadie nobody alguien null undefined none bot robot noob pro gamer personaje nombre apellido name chud normie vampiro vampire chad gigachad sigma mogg mogger tycoon rival hola hello hp xd puta puto putas putos caca teta tetas pene verga polla zorra perra marica maricon maraco weon hueon aweonao ctm ql qlo cabron culo sexo nazi shit bitch pussy cunt whore penis porn sexy'.split(' ')),BAD=/^(mierd|culia|conchat|pendej|porno|hitler|fuck|nigg|fagg|pedofil|violador)/;
function badName(x){const t=String(x??'').replace(/\s+/g,' ').trim();if(!t)return 'Escribe un nombre y un apellido.';if(!/^[A-Za-zÀ-ÖØ-öø-ÿ' -]+$/.test(t))return 'Usa solo letras, sin números ni símbolos.';
  const w=t.split(' '),m=w.filter(q=>!PART.includes(fold(q)));if(m.length<2)return 'Falta el apellido. Por ejemplo: Juanito Pérez.';if(w.length>5||t.length>28)return 'Es muy largo. Deja un nombre y un apellido.';
  if(new Set(m.map(fold)).size<m.length)return 'El nombre y el apellido tienen que ser distintos.';
  for(const q of m){const k=fold(q).replace(/[^a-z]/g,'');if(BAN.has(k)||BAD.test(k))return `"${q}" no sirve como nombre de persona.`;
    if(k.length<2||k.length>14||!/[aeiouy]/.test(k)&&k!='ng'||/(.)\1\1/.test(k)||/[^aeiouy]{5}/.test(k)||/asdf|sdfg|qwer|zxcv|hjkl|wasd/.test(k)||/^(ja|je|ji|ha|he|lo)\1+$/.test(k)||/^(ja|je|ha){2,}j?$/.test(k))return `"${q}" no parece un nombre real.`}
  return ''}
const niceName=x=>String(x).replace(/\s+/g,' ').trim().split(' ').map((q,i)=>i&&PART.includes(fold(q))?q.toLowerCase():q.toLowerCase().replace(/(^|[-'])(\p{L})/gu,(m,a,b)=>a+b.toUpperCase())).join(' ');
const rude=x=>{const k=fold(x).replace(/[^a-z]/g,'');return /mierd|culia|conchat|pendej|porno|hitler|fuck|nigg|fagg|pedofil|violador|nazi|maricon|^put[ao]s?$/.test(k)||['admin','administrador','moderador','mogg','moggtycoon','soporte'].includes(k)};
module.exports={badName,niceName,nkey,rude};
