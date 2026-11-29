/* 门店作用域先于所有业务脚本加载。默认门店保留旧数据库/键，无破坏性迁移。 */
(function () {
 'use strict';
 const REGISTRY='__caja_stores_v1', PREFIX='__caja_store__';
 const rawLS=window.localStorage, rawSS=window.sessionStorage;
 const get=Storage.prototype.getItem, set=Storage.prototype.setItem, remove=Storage.prototype.removeItem, key=Storage.prototype.key;
 const length=Object.getOwnPropertyDescriptor(Storage.prototype,'length').get;
 const read=()=>{
  const text=get.call(rawLS,REGISTRY);
  const r=text?JSON.parse(text):{version:1,active:'default',stores:[{id:'default',name:'默认门店'}]};
  if(r.version!==1||!Array.isArray(r.stores)||!r.stores.length||!r.stores.some(s=>s.id==='default')||new Set(r.stores.map(s=>s.id)).size!==r.stores.length||!r.stores.every(s=>/^(default|s_[a-f0-9]{24})$/.test(s.id)&&typeof s.name==='string'&&s.name.trim().length>0&&s.name.length<=30)||!r.stores.some(s=>s.id===r.active))throw Error('门店配置损坏，请先恢复配置；已停止加载，避免写入错误门店。');
  return r;
 };
 try {
  let registry=read();
  const current=Object.freeze({...registry.stores.find(s=>s.id===registry.active)});
  const prefix=current.id==='default'?'':PREFIX+current.id+':';
  const reserved=k=>k===REGISTRY||k.startsWith(PREFIX);
  const belongs=k=>prefix?k.startsWith(prefix):!reserved(k);
  const toKey=k=>{k=String(k);if(reserved(k))throw Error('不可写入门店管理保留键');return prefix+k;};
  function scopedStorage(raw) {
   const keys=()=>{let a=[];for(let i=0;i<length.call(raw);i++){const k=key.call(raw,i);if(k!==null&&belongs(k))a.push(prefix?k.slice(prefix.length):k);}return a;};
   const api={getItem:k=>get.call(raw,toKey(k)),setItem:(k,v)=>set.call(raw,toKey(k),String(v)),removeItem:k=>remove.call(raw,toKey(k)),clear:()=>keys().forEach(k=>remove.call(raw,toKey(k))),key:i=>keys()[Number(i)>>>0]??null};
   return new Proxy(Object.create(null),{
    get:(_,k)=>k==='length'?keys().length:k===Symbol.toStringTag?'Storage':Object.hasOwn(api,k)?api[k]:typeof k==='string'?api.getItem(k)??undefined:undefined,
    set:(_,k,v)=>{api.setItem(k,v);return true;},deleteProperty:(_,k)=>{api.removeItem(k);return true;},
    ownKeys:keys,getOwnPropertyDescriptor:(_,k)=>keys().includes(k)?{enumerable:true,configurable:true,value:api.getItem(k),writable:true}:undefined,
    has:(_,k)=>k==='length'||Object.hasOwn(api,k)||keys().includes(k)
   });
  }
  const local=scopedStorage(rawLS),session=scopedStorage(rawSS);
  Object.defineProperty(window,'localStorage',{get:()=>local,configurable:true});
  Object.defineProperty(window,'sessionStorage',{get:()=>session,configurable:true});
  const db=window.indexedDB, open=db.open.bind(db), del=db.deleteDatabase.bind(db), list=db.databases?.bind(db);
  Object.defineProperty(db,'open',{value:(name,...args)=>open(toKey(name),...args),configurable:true});
  Object.defineProperty(db,'deleteDatabase',{value:name=>del(toKey(name)),configurable:true});
  if(list)Object.defineProperty(db,'databases',{value:async()=> (await list()).filter(d=>belongs(d.name||'')).map(d=>({...d,name:prefix?d.name.slice(prefix.length):d.name})),configurable:true});
  const write=r=>set.call(rawLS,REGISTRY,JSON.stringify(r));
  const cleanName=(name,r,except)=>{name=String(name||'').trim();if(!name||name.length>30||/[\x00-\x1f]/.test(name))throw Error('门店名称需为 1–30 个字符');if(r.stores.some(s=>s.id!==except&&s.name.toLowerCase()===name.toLowerCase()))throw Error('门店名称已存在');return name;};
  const busy=()=>!!document.querySelector('.modal.show')||!!document.querySelector('#vk-keypad.vk-show')||!!window.NativeBridge?.hasPendingStoreOperations?.();
  window.CajaStores={
   current,list:()=>read().stores.map(s=>({...s})),
   create(name){const r=read();name=cleanName(name,r);const id='s_'+Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,'0')).join('');r.stores.push({id,name});write(r);return id;},
   recoverIdentity(b){const id=b?.store?.id;if(b.backupType!=='management-suite-full-backup'||b.version!==1||!/^(default|s_[a-f0-9]{24})$/.test(id||'')||!b.systems)throw Error('不是带门店信息的总备份');const r=read();if(r.stores.some(s=>s.id===id))return id;const name=cleanName(b.store.name,r);r.stores.push({id,name});write(r);return id;},
   rename(id,name){const r=read(),s=r.stores.find(s=>s.id===id);if(!s)throw Error('门店不存在');s.name=cleanName(name,r,id);write(r);if(id===current.id)location.reload();},
   switchTo(id){const r=read();if(id===current.id)return;if(busy())throw Error('请先关闭弹窗、收起键盘，并等待备份或目录选择完成，再切换门店');if(!r.stores.some(s=>s.id===id))throw Error('门店不存在');r.active=id;write(r);location.replace('index.html?store='+encodeURIComponent(id)+'&switch='+Date.now()+'#stores');},
   backupIdentity:()=>({id:current.id,name:current.name}),
   checkBackup(b){if(!b||typeof b!=='object')throw Error('备份格式无效');if(b.store?.id&&b.store.id!==current.id)throw Error('这份备份属于「'+(b.store.name||b.store.id)+'」，请先切换至对应门店');if(!b.store&&current.id!=='default')throw Error('旧备份没有门店标记，只能在默认门店恢复，防止串账');}
  };
  const translatedEvents = new WeakSet();
  window.addEventListener('storage',event=>{
   if (translatedEvents.has(event)) return;
   if(event.key===REGISTRY){const r=read();if(r.active!==current.id||r.stores.find(s=>s.id===current.id)?.name!==current.name)location.replace('index.html?store='+encodeURIComponent(r.active)+'&switch='+Date.now()+'#stores');else window.dispatchEvent(new Event('caja-stores-changed'));return;}
   // 原生 storage 事件隐藏其它门店，并向业务层提供逻辑键名。
   if(event.key!==null){event.stopImmediatePropagation();if(belongs(event.key)){const localEvent=new StorageEvent('storage',{key:prefix?event.key.slice(prefix.length):event.key,oldValue:event.oldValue,newValue:event.newValue,url:event.url});translatedEvents.add(localEvent);window.dispatchEvent(localEvent);}}
  },true);
 } catch(error) {
  const blocked=()=>{throw Error('门店隔离未就绪，拒绝读写');};
  for(const name of ['localStorage','sessionStorage'])try{Object.defineProperty(window,name,{get:()=>new Proxy({},{get:()=>blocked,set:blocked}),configurable:true});}catch(_){}
  for(const name of ['open','deleteDatabase'])try{Object.defineProperty(window.indexedDB,name,{value:blocked,configurable:true});}catch(_){}
  console.error('Store scope failed:',error.message);
  window.stop();
  document.addEventListener('DOMContentLoaded',()=>{document.body.replaceChildren(Object.assign(document.createElement('p'),{textContent:'门店隔离初始化失败，已停止读写。'+error.message}));});
  throw error;
 }
})();
