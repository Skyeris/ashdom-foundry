import {library,libraryAction,writeLibrary,restoreBaseline,makeStock} from './saved-generators.mjs';
import {rollShop} from './shop-generator.mjs';
import {utilityDialog,esc} from '../sheets/utility-dialog.mjs';

const DAY=86400;
export function schedule(previous,days,mode,now) {
  if (!Number.isInteger(days)||days<0||days>3650) throw Error('Enter 0 to 3650 whole days.');
  if (!days) return null;
  const next=previous?.days===days && Number.isFinite(previous.next)?previous.next:now+days*DAY;
  return {days,mode:mode==='generate'?'generate':'restore',next};
}

export function nextDue(plan,now) {
  if (!(plan?.days>0) || !Number.isFinite(plan.next) || now<plan.next) return null;
  const period=plan.days*DAY;
  return plan.next+(1+Math.floor((now-plan.next)/period))*period;
}

export function scheduleText(plan) {
  if (!plan) return 'Automatic restocking off';
  const minutes=Math.ceil((plan.next-game.time.worldTime)/60);
  return (plan.days===1?'Daily':'Every '+plan.days+' days')+' · '+(minutes<=0?'Due now':'Next in '+Math.floor(minutes/1440)+'d '+Math.floor(minutes%1440/60)+'h '+minutes%60+'m');
}

// Serialize with merchant approvals. A large time skip rolls each shop only once.
export async function processShops(now) {
  if (game.users.activeGM?.id!==game.user.id || !game.settings.get('ashdom','savedGenerators').some(r=>nextDue(r.schedule,now)!==null)) return;
  await libraryAction(async()=>{
    const rows=library(), names=[];
    for(const shop of rows) {
      const next=nextDue(shop.schedule,now);
      if (shop.kind!=='shop'||next===null) continue;
      try {
        if (shop.schedule.mode==='generate') {
          const batch=await rollShop(shop.snapshot.selection);
          if (!batch.results.length) throw Error('No matching items.');
          const stock=await makeStock(batch.results);
          Object.assign(shop.snapshot,batch);
          shop.stock=stock;
          shop.initialStock=structuredClone(stock);
        } else await restoreBaseline(shop);
        shop.schedule.next=next;
        shop.revision++;
        shop.updated=Date.now();
        names.push(shop.name);
      } catch(error) {ui.notifications.warn(shop.name+' could not restock. '+error.message);}
    }
    if (!names.length) return;
    await writeLibrary(rows);
    const app=game.ashdom?.shopGenerator;
    const current=rows.find(r=>r.id===app?.savedGeneratorId);
    if (app?.rendered && current && names.includes(current.name)) {
      app.results=current.stock.map(({document,value,id,...row})=>row);
      app.checks=structuredClone(current.snapshot.checks??[]);
      app.summary=current.snapshot.summary;
      await app.render({force:true});
    }
    ui.notifications.info('Restocked '+names.join(', ')+'.');
  });
}

export async function campaignTime() {
  if (!game.user.isGM) return;
  const shops=library().filter(r=>r.schedule).map(r=>'<li>'+esc(r.name)+' — '+scheduleText(r.schedule)+'</li>');
  const fields=['Days','Hours','Minutes'].map(label=>'<label>'+label+'<input type="number" name="'+label+'" min="0" step="1" value="0" required></label>').join('');
  const seconds=await utilityDialog('Campaign Time',
    '<p>Advance the world clock for everyone. Minute effects and due shops advance with it. Combat rounds stay unchanged.</p><div class="ash08-time">'+fields+'</div><ul>'+shops.join('')+'</ul>',
    [{action:'advance',label:'Advance Time',callback:(_e,b)=>{
      const values=['Days','Hours','Minutes'].map(k=>b.form.elements[k].valueAsNumber);
      if (!values.every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Use positive whole units.');
      return values[0]*DAY+values[1]*3600+values[2]*60;
    }}]);
  if (seconds==null) return;
  if (!Number.isSafeInteger(seconds)||seconds<=0||seconds>3650*DAY) throw Error('Advance at least one minute and at most 3650 days.');
  await game.time.advance(seconds);
  ui.notifications.info('Advanced campaign time by '+seconds/60+' minutes.');
}

export function registerClock() {
  const run=()=>processShops(game.time.worldTime).catch(e=>console.error('ASHDOM restock',e));
  Hooks.once('ready',run);
  Hooks.on('updateWorldTime',(_time,delta)=>{if(delta>0)run();});
  Hooks.on('renderCompendiumDirectory',(_app,html)=>{
    const root=html instanceof HTMLElement?html:html?.[0];
    if(!game.user?.isGM||!root||root.querySelector('[data-ash-clock]'))return;
    const wrap=document.createElement('div');
    wrap.className='ashdom-loot-launcher';
    const button=document.createElement('button');
    button.type='button';button.className='ashdom-open-browser';button.dataset.ashClock='1';
    button.textContent='ASHDOM Campaign Time';
    button.onclick=async()=>{button.disabled=true;try{await campaignTime();}catch(e){ui.notifications.warn(e.message);}finally{button.disabled=false;}};
    wrap.append(button);
    (root.querySelector('.directory-header')??root).insertAdjacentElement(root.querySelector('.directory-header')?'afterend':'afterbegin',wrap);
  });
}
