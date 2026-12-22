const ns='ashdom';
const get=k=>game.settings.get(ns,k);
const set=(k,v)=>game.settings.set(ns,k,v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=v=>structuredClone(v);
const active=()=>game.user.isGM && game.users.activeGM?.id===game.user.id;
const uuid=d=>d?._stats?.compendiumSource || d?.flags?.core?.sourceId;
const prop=(obj,key)=>foundry.utils.getProperty(obj,key);
let busy=false;

// A supplement supplies its own versioned history. Never guess from a name.
async function histories(){
  const result=new Map();
  for(const id of [ns,'ashdom-survivors','ashdom-broadcasters']){
    const pkg=id===ns?game.system:game.modules.get(id);
    if(!pkg || (id!==ns&&!pkg.active))continue;
    const url=(id===ns?'systems/':'modules/')+id+'/compendium-history.json';
    try{
      const response=await fetch(foundry.utils.getRoute(url),{cache:'no-store'});
      if(!response.ok)throw Error('Missing history');
      const data=await response.json();
      if(data.package!==id||data.version!==pkg.version)throw Error('Version mismatch');
      for(const [key,value] of Object.entries(data.changes))result.set(id+'.'+key,value);
    }catch(error){ui.notifications.warn('Skipping '+id+' updates. Install its matching history file.');}
  }
  return result;
}

export async function scan(){
  if(!game.user.isGM)throw Error('GM access required.');
  const history=await histories(),plans=[],preserved=[],cache=new Map();
  async function source(ref){
    if(!ref)return;
    if(/^(Actor\.\w+\.)?Item\.\w+$/.test(ref))ref=uuid((await fromUuid(ref))?.toObject());
    const parts=/^Compendium\.(ashdom(?:-survivors|-broadcasters)?)\.([\w-]+)\.(?:(?:Item|Actor)\.)?(\w+)$/.exec(ref);
    if(!parts)return;
    const [,pkg,pack,id]=parts,key=pkg+'.'+pack+'.'+id,record=history.get(key);
    if(!record)return;
    if(!cache.has(key))cache.set(key,(await game.packs.get(pkg+'.'+pack)?.getDocument(id))?.toObject());
    const doc=cache.get(key);
    if(doc?.type===record.type)return {doc,record};
  }
  async function inspect(doc){
    const raw=doc.toObject(),sys=raw.system;
    const plan={id:doc.uuid,label:[doc.parent?.name,doc.name].filter(Boolean).join(' / '),before:{},after:{},changes:[]};
    // Foundry replaces array fields as units. Retain an exact pre-image and
    // reject stale changes, including row reorderings and later resource use.
    function patch(path,value,title){
      const top=path.split('.')[0],nested=Array.isArray(sys[top]);
      const field='system.'+(nested?top:path);
      const old=prop(sys,path);
      if(old===value||old===undefined||plan.changes.some(c=>c.path===path))return;
      if(!(field in plan.before)){
        plan.before[field]=copy(nested?sys[top]:old);
        plan.after[field]=copy(plan.before[field]);
      }
      if(nested){
        const keys=path.split('.').slice(1),last=keys.pop();
        let obj=plan.after[field];for(const k of keys)obj=obj[k];
        obj[last]=value;
      }else plan.after[field]=value;
      plan.changes.push({title,path,key:path.replace(/\.\d+\./g,' / ').replace(/([A-Z])/g,' $1'),old,next:value});
    }
    async function compare(ref,row,prefix='',slot=''){
      const src=await source(ref);
      if(!src)return;
      const {record,doc:original}=src;
      if(!prefix&&record.type!==doc.type)return;
      if(row.documentType&&row.documentType!==record.type)return;
      for(const [path,[previous,next,guards]] of Object.entries(record.fields)){
        if(prop(original.system,path)!==next)continue;
        if(slot && !(path.startsWith('ratings.')?path.endsWith('.'+slot):slot==='armorSet'&&/^(conductive|insulated|hardplate\.|targetable\.)/.test(path)))continue;
        let local=path,block=false,entry=row;
        for(const [list,index,name] of guards){
          const rows=prop(row,list)??[];
          const hits=list==='vehicles'&&rows.length===1?[0]:rows.flatMap((v,i)=>v.name===name?[i]:[]);
          if(hits.length!==1){block=true;break;}
          entry=rows[hits[0]];
          if(entry.sourceUuid && entry.sourceUuid!==prop(original.system,list)?.[index]?.sourceUuid){block=true;break;}
          local=local.replace(list+'.'+index+'.',list+'.'+hits[0]+'.');
        }
        if(block)continue;
        const old=prop(row,local);
        if(old===undefined||old===next)continue;
        const title=(prefix||'')+(entry.name||original.name);
        const cap={capacityMax:'capacityCurrent',hpMax:'hpCurrent',trMax:'trCurrent',fuelMax:'fuelCurrent'}[local.split('.').at(-1)];
        const current=cap?prop(row,local.replace(/[^.]+$/,cap)):null;
        if(!previous.includes(old)||entry.activeConfiguration||entry.configurations?.length||
           (cap&&current>next)||(local==='weight'&&row.documentType==='consumable'&&/cooked/i.test(row.subcategory??''))){
          preserved.push(plan.label+' / '+title+' • '+local);continue;
        }
        patch(prefix+local,next,title);
      }
    }
    const parentSource=await source(uuid(raw));
    await compare(uuid(raw),sys);
    if(doc.documentName==='Actor'){
      async function walk(rows,path){
        for(const [index,row] of (rows??[]).entries()){
          const prefix=path+'.'+index+'.';
          const inherited=parentSource?.doc.system[path]?.some?.(x=>x.name===row.name&&x.sourceUuid===row.sourceUuid);
          if(!inherited)await compare(row.sourceUuid,row,prefix);
          if(row.equipmentData&&Object.keys(row.equipmentData).length)await compare(row.sourceUuid,row.equipmentData,prefix+'equipmentData.');
          if(path==='armors')for(const slot of ['armorSet','ua','helmet'])await compare(row[slot+'SourceUuid'],row,prefix,slot);
          if(row.mods)await walk(row.mods,prefix+'mods');
          if(row.cargo)await walk(row.cargo,prefix+'cargo');
        }
      }
      for(const key of ['weapons','inventoryItems','perks','armors','augmentations','vehicles'])await walk(sys[key],key);
      for(const item of doc.items)await inspect(item);
    }
    if(plan.changes.length)plans.push(plan);
  }
  for(const item of game.items)await inspect(item);
  for(const actor of game.actors)await inspect(actor);
  return {plans,preserved};
}


// Check again immediately before writing. A changed array must be reviewed again.
async function matches(plan,side) {
  const doc = await fromUuid(plan.id);
  if (!doc || doc.pack) return;
  const raw = doc.toObject();
  return Object.entries(plan[side]).every(([k,v])=>same(foundry.utils.getProperty(raw,k),v)) ? doc : null;
}
export async function commit(plans,undo=false) {
  if (busy || !active()) throw Error('Only the active GM can apply updates.');
  busy=true;
  try {
    const backup=get('compendiumRecovery');
    if (!undo && backup.plans?.length) throw Error('Clear the previous backup before applying more changes.');
    const pending=undo ? [] : plans;
    if(undo)for(const p of backup.plans??[]){
      if(!await matches(p,'before'))pending.push(p);
    }
    if(undo&&!pending.length){await set('compendiumRecovery',{});return 0;}
    if (!pending?.length) return 0;
    if(!undo){
      if(get('compendiumMode')==='disabled')throw Error('Updates are disabled.');
      const fresh=(await scan()).plans;
      for(const p of pending)if(!fresh.some(q=>q.id===p.id&&same(q.before,p.before)&&same(q.after,p.after)))throw Error('Data changed. Refresh the review.');
    }
    const ready=[];
    for (const p of pending) if(await matches(p,undo?'after':'before')) ready.push(p);
    if (ready.length!==pending.length) throw Error('Data changed. Refresh the review. No conflicting values were overwritten.');
    if (!undo) await set('compendiumRecovery',{plans:copy(ready),date:Date.now()});
    let count=0;
    for (const p of ready) {
      const doc=await matches(p,undo?'after':'before');
      if (!doc) throw Error('Data changed during the update. Backup retained.');
      await doc.update(copy(undo?p.before:p.after));
      if (!await matches(p,undo?'before':'after')) throw Error('Update could not be verified. Backup retained.');
      count++;
      if (undo) await set('compendiumRecovery',{...backup,plans:ready.slice(count)});
    }
    if(undo){await set('compendiumRecovery',{});await set('compendiumUndoHold',true);}
    return count;
  } finally { busy=false; }
}

class Updates extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS={id:'ashdom-compendium-updates',classes:['ashdom'],window:{title:'Compendium Updates',resizable:true},position:{width:690,height:560}};
  static PARTS={main:{template:'systems/ashdom/templates/apps/compendium-updates.html'}};
  async _prepareContext(){
    this.review=await scan();
    const backup=get('compendiumRecovery');
    return {...this.review,saved:backup.plans?.length??0,mode:get('compendiumMode'),active:active()};
  }
  _onRender(context,options){
    super._onRender(context,options);
    const root=this.element;
    root.querySelector('select').value=context.mode;
    root.querySelector('select').onchange=async e=>{
      if (!active()) return;
      await set('compendiumMode',e.target.value);
      await set('compendiumUndoHold',false);
    };
    root.querySelectorAll('button[data-op]').forEach(btn=>btn.onclick=async()=>{
      if (!active()||busy) return;
      btn.disabled=true;
      try {
        const op=btn.dataset.op;
        if (op==='clear'){
          if(await foundry.applications.api.DialogV2.confirm({window:{title:'Clear rollback backup?'},content:'<p>This removes the saved rollback. Current items will stay as they are.</p>'})) await set('compendiumRecovery',{});
        } else if (op!=='refresh') {
          const chosen=Array.from(root.querySelectorAll('input:checked'),e=>this.review.plans[Number(e.value)]);
          if(op==='apply' && (!chosen.length || get('compendiumMode')==='disabled')) throw Error('Enable updates and select at least one entry.');
          const count=await commit(chosen,op==='undo');
          ui.notifications.info('ASHDOM • '+count+' documents '+(op==='undo'?'restored':'updated'));
        }
      }catch(err){ui.notifications.warn(err.message);}
      finally{await this.render({force:true});}
    });
  }
}
Hooks.once('init',()=>{
  for (const [key,type,value] of [['compendiumMode',String,'review'],['compendiumRecovery',Object,{}],['compendiumUndoHold',Boolean,false]])
    game.settings.register(ns,key,{scope:'world',config:false,type,default:value});
  game.settings.registerMenu(ns,'compendiumUpdates',{name:'Compendium Updates',label:'Review Updates',hint:'Review linked items, NPCs and vehicles and restore the last batch.',icon:'fas fa-book',type:Updates,restricted:true});
});
Hooks.once('ready',async()=>{
  if(!active()||get('compendiumMode')==='disabled'||get('compendiumUndoHold')) return;
  try{
    const {plans,preserved}=await scan();
    if(!plans.length)return;
    if(get('compendiumMode')==='automatic'&&!get('compendiumRecovery').plans?.length){
      const count=await commit(plans);
      ui.notifications.info('ASHDOM updated '+count+' documents. Preserved '+preserved.length+' edited or configured fields.');
    }else ui.notifications.info('ASHDOM • '+plans.length+' documents have pending corrections. Open Compendium Updates in Configure Settings.');
  }catch(err){ui.notifications.warn(err.message);}
});
