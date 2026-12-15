import {button, esc, utilityDialog} from '../sheets/utility-dialog.mjs';

// Keep the original message as the single source of truth for both buttons.
const rolling = new Set();
function pending(message) {
  return message?.getFlag('ashdom','pendingDamage') && !message.getFlag('ashdom','damage')
    && (message.isAuthor || game.user.isGM) && message.visible !== false;
}

export function attackMessageData(data,deferred,formula) {
  if (!deferred) return data;
  const result={...data, rolls:data.rolls.slice(0,1), flags:{...data.flags,ashdom:{...data.flags.ashdom}}};
  result.flags.ashdom.pendingDamage={...result.flags.ashdom.damage,formula};
  delete result.flags.ashdom.damage;
  const root=document.createElement('div');
  root.innerHTML=data.content;
  for (const row of root.querySelectorAll('.ashdom-weapon-attack-results > div')) {
    if (['DT','Damage'].includes(row.querySelector('strong')?.textContent)) row.remove();
  }
  for (const node of root.querySelectorAll('[title]')) node.title=node.title.replace(/Damage: [^\n]* = 0/g,'Damage: awaiting roll');
  result.content=root.innerHTML;
  return result;
}

export async function resolveDamage(message) {
  if (!pending(message) || rolling.has(message.id)) return false;
  rolling.add(message.id);
  try {
    const attack=message.getFlag('ashdom','pendingDamage');
    const roll=await new Roll(attack.formula).evaluate();
    if (!pending(message)) return false;
    const root=document.createElement('div');
    root.innerHTML=message.content;
    const grid=root.querySelector('.ashdom-weapon-attack-results') ?? root;
    for (const [label,value] of [['DT',attack.dt??0],['Damage',roll.total]]) {
      const row=document.createElement('div');
      row.innerHTML='<strong>'+label+'</strong><span>'+esc(value)+'</span>';
      if (label==='Damage') row.title=roll.result;
      if(label==='DT' && grid!==root) grid.children[0].after(row); else grid.append(row);
    }
    for (const node of root.querySelectorAll('[title]')) {
      node.title=node.title.replace('Damage: awaiting roll', 'Damage: '+attack.formula+' = '+roll.total);
    }
    await message.update({content:root.innerHTML,rolls:[...message.rolls,roll],
      'flags.ashdom.damage':{amount:roll.total,type:attack.type,dt:attack.dt,hits:attack.hits},
      'flags.ashdom.pendingDamage':null});
    return true;
  } finally { rolling.delete(message.id); }
}

export async function damageHistory(actor) {
  const rows=game.messages.contents.filter(m=>pending(m) && (m.getFlag('ashdom','sourceActor')===actor.uuid ||
    (!m.getFlag('ashdom','sourceActor') && m.speaker.actor===actor.id && (!actor.isToken || m.speaker.token===actor.token.id)))).reverse();
  if (!rows.length) return ui.notifications.info('No pending damage for '+actor.name+'.');
  const choices=rows.map((m,i)=>'<option value="'+i+'">'+esc(m.flavor||'Attack')+' · '+esc(new Date(m.timestamp).toLocaleString())+'</option>').join('');
  const index=await utilityDialog('Pending Damage','<label>Unresolved attacks<select name="attack">'+choices+'</select></label><p>Roll only confirmed hits. The result appears on the original chat card.</p>',
    [{action:'roll',label:'Roll Damage',callback:(_e,b)=>Number(b.form.elements.attack.value)}]);
  if (Number.isInteger(index) && !await resolveDamage(rows[index])) ui.notifications.warn('This roll is no longer pending.');
}

export function registerDeferredDamage() {
  Hooks.on('renderChatMessageHTML',(message,html)=>{
    if (!pending(message)) return;
    const root=html instanceof HTMLElement?html:html[0];
    if (!root || root.querySelector('.ashdom-roll-damage')) return;
    const control=button('Roll Damage',()=>resolveDamage(message));
    control.classList.add('ashdom-roll-damage');
    (root.querySelector('.message-content')??root).append(control);
  });
}

