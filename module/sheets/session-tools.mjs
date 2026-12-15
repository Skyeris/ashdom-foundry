import {damageHistory} from '../apps/deferred-damage.mjs';
import {manualTick} from '../actor/effect-timers.mjs';
import {button} from './utility-dialog.mjs';

export function sheetRoll(actor,data) {
  if (data.flags?.ashdom?.pendingDamage) data.flags.ashdom.sourceActor=actor.uuid;
  if (actor.getFlag('ashdom','whisperRolls')) {
    const ids=game.users.filter(u=>u.isGM).map(u=>u.id);
    // Never let an empty recipient list turn a private roll into a public one.
    data.whisper=[...new Set([...ids,game.user.id])];
    data.blind=false;
  }
  return ChatMessage.create(data);
}

export function sessionTools(sheet) {
  const root=sheet.element,actor=sheet.actor;
  const controls=root.querySelector('.ash08-controls');
  if (!controls || controls.children.length) return;
  for (const [key,label,initial] of [['autoResetAP','Reset AP at turn start',true],['whisperRolls','Whisper rolls to Broadcaster',false]]) {
    const row=document.createElement('label');
    row.className='ashdom-pins-setting';
    row.innerHTML='<span class="ashdom-tag-checkbox"><input type="checkbox"><span aria-hidden="true">✓</span></span><span>'+label+'</span>';
    const input=row.querySelector('input');
    input.checked=actor.getFlag('ashdom',key)??initial;
    input.disabled=!actor.isOwner;
    input.addEventListener('change',async e=>{
      e.stopPropagation();
      input.disabled=true;
      try {await actor.setFlag('ashdom',key,input.checked);}
      catch(error){input.checked=!input.checked;ui.notifications.warn(error.message);}
      finally {input.disabled=false;}
    });
    controls.append(row);
  }
  if (actor.type==='vehicle') return;
  controls.append(button('Pending Damage',()=>damageHistory(actor)));
  const effects=root.querySelector('.ash08-effects');
  if (actor.isOwner && effects) {
    for (const unit of ['rounds','minutes']) effects.append(button(unit==='rounds'?'Advance 1 Round':'Advance 1 Minute',()=>manualTick(actor,unit)));
  }
}
