/* node tests/store-scope.test.cjs -- 无浏览器、无第三方依赖的隔离回归 */
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto').webcrypto;
const source=fs.readFileSync('www/store-scope.js','utf8');
class Storage { constructor(){this.map=new Map()} getItem(k){return this.map.get(String(k))??null} setItem(k,v){this.map.set(String(k),String(v))} removeItem(k){this.map.delete(String(k))} key(i){return [...this.map.keys()][i]??null} get length(){return this.map.size} }
const raw=new Storage(),session=new Storage(),dbs=new Map();
function page(){
 const events={};const window={localStorage:raw,sessionStorage:session,crypto,console,stop(){},location:{reload(){},replace(url){this.next=url}},document:{querySelector(){return null},addEventListener(){}},Storage,StorageEvent:class {constructor(type,opts){this.type=type;Object.assign(this,opts)}stopImmediatePropagation(){this.stop=true}},Event:class{constructor(type){this.type=type}}};
 window.window=window;window.indexedDB={open(name,...args){dbs.set(name,args);return {name,args}},deleteDatabase(name){dbs.delete(name)},async databases(){return [...dbs.keys()].map(name=>({name,version:1}))}};
 window.addEventListener=(name,cb)=>(events[name]??=[]).push(cb);
 window.dispatchEvent=e=>{for(const cb of events[e.type]||[]){cb(e);if(e.stop)break}return true};
 const context=vm.createContext(window);vm.runInContext(source,context);return window;
}
(async()=>{
 raw.setItem('legacy','DEFAULT');session.setItem('legacy','DEFAULT-S');dbs.set('SalaryDB',[]);
 const D=page();assert.equal(D.CajaStores.current.id,'default');assert.equal(D.localStorage.getItem('legacy'),'DEFAULT');
 const A=D.CajaStores.create('分店 A'), B=D.CajaStores.create('分店 B');D.CajaStores.switchTo(A);
 const a=page();assert.equal(a.localStorage.length,0);assert.equal(a.sessionStorage.length,0);assert.equal((await a.indexedDB.databases()).length,0);
 a.localStorage.setItem('legacy','A');a.localStorage.extra='hello';a.sessionStorage.setItem('legacy','A-S');a.indexedDB.open('SalaryDB',2);
 assert.deepEqual(Object.keys(a.localStorage).sort(),['extra','legacy']);assert.equal(a.localStorage.extra,'hello');delete a.localStorage.extra;assert.equal(a.localStorage.extra,undefined);
 assert.equal((await a.indexedDB.databases())[0].name,'SalaryDB');assert.equal([...dbs.keys()].some(n=>n.includes(A)),true);
 assert.throws(()=>a.localStorage.setItem('__caja_stores_v1','bad'));assert.throws(()=>a.indexedDB.open('__caja_store__'+B+':SalaryDB'));
 a.CajaStores.switchTo(B);const b=page();assert.equal(b.localStorage.getItem('legacy'),null);assert.equal(b.sessionStorage.getItem('legacy'),null);assert.equal((await b.indexedDB.databases()).length,0);
 b.localStorage.setItem('legacy','B');b.indexedDB.open('SalaryDB');b.localStorage.clear();b.sessionStorage.clear();b.indexedDB.deleteDatabase('SalaryDB');
 assert.equal(raw.getItem('legacy'),'DEFAULT');assert.equal(raw.getItem('__caja_store__'+A+':legacy'),'A');assert.equal([...dbs.keys()].filter(n=>n.includes(A)).length,1);
 assert.throws(()=>b.CajaStores.checkBackup({store:{id:A,name:'分店 A'}}));assert.throws(()=>b.CajaStores.checkBackup({}));
 b.CajaStores.switchTo(A);const a2=page();assert.equal(a2.localStorage.getItem('legacy'),'A');assert.equal(a2.sessionStorage.getItem('legacy'),'A-S');
 let eventKey;a2.addEventListener('storage',e=>{eventKey=e.key});a2.dispatchEvent(new a2.StorageEvent('storage',{key:'__caja_store__'+B+':hello'}));assert.equal(eventKey,undefined);
 a2.dispatchEvent(new a2.StorageEvent('storage',{key:'__caja_store__'+A+':hello'}));assert.equal(eventKey,'hello');
 a2.CajaStores.switchTo('default');const d2=page();assert.equal(d2.localStorage.getItem('legacy'),'DEFAULT');assert.equal(d2.sessionStorage.getItem('legacy'),'DEFAULT-S');assert.equal((await d2.indexedDB.databases()).length,1);
 const backup={backupType:'management-suite-full-backup',version:1,store:{id:'s_00112233445566778899aabb',name:'找回的店'},systems:{}};
 assert.equal(d2.CajaStores.recoverIdentity(backup),backup.store.id);assert.equal(d2.CajaStores.list().some(s=>s.id===backup.store.id),true);
 // 原生请求必须固定带门店 ID，且旧页面回调 ID 不复用。
 let posted=[];const bridge=fs.readFileSync('www/native-bridge.js','utf8').split('  if (!H) return;')[0]+'})();';
 const w={webkit:{messageHandlers:{native:{postMessage:p=>posted.push(p)}}},CajaStores:{current:{id:A}}};const ctx=vm.createContext({window:w,crypto,setTimeout,clearTimeout,Object,Array,Date});vm.runInContext(bridge,ctx);
 const pending=w.NativeBridge.call('backupList',{});assert.equal(posted[0].payload.storeId,A);assert.equal(w.NativeBridge.hasPendingStoreOperations(),true);w.__nativeReply(posted[0].id,{ok:true});await pending;assert.equal(w.NativeBridge.hasPendingStoreOperations(),false);
 assert.throws(()=>d2.CajaStores.create('分店 A'));assert.throws(()=>d2.CajaStores.create('   '));
 d2.NativeBridge={hasPendingStoreOperations:()=>true};assert.throws(()=>d2.CajaStores.switchTo(A));assert.equal(JSON.parse(raw.getItem('__caja_stores_v1')).active,'default');
 console.log('PASS: default compatibility, A/B local/session/IDB isolation, scoped clear/delete/enumeration, events, foreign backup rejection, identity recovery, native payload and pending-operation guard');
})().catch(e=>{console.error(e);process.exitCode=1});
