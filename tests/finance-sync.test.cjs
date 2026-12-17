'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../www/finance.html'),'utf8');
function part(a,b){const start=html.indexOf(a);assert.ok(start>=0,a);const end=html.indexOf(b,start);assert.ok(end>start,b);return html.slice(start,end);}
const source='class Subject {\n'+
part('    claimLedgerSync() {','    refreshProjectStatusUI()')+
part('    checkAndRunAutoCarryOver() {','    async archiveCurrentDay(')+
part('    captureActualStock(value) {','    // ===== 统一面值清点面板')+
part('    _autoCopyEnabled() {','    // ===== 历史清点记录编辑')+
part('    updateField(key,','    updateBase(')+'\n}; globalThis.Subject=Subject;';
const today='2026-12-15',tick=()=>new Promise(r=>setImmediate(r));
function setup(){
 const store=new Map(),elements={},toasts=[],snapshots=[];
 const noop=()=>{};
 const ctx=vm.createContext({window:{CajaStores:{current:{id:'A'}}},CajaStores:{current:{id:'A'}},localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},todayStr:()=>today,carryBoundaryDateStr:()=>today,CASH_FACES:[200,100,500,1000,2000,10000,20000,1],num:v=>Number(v)||0,Calc:{getReportValues:d=>({actualG:d.cash||6257800}),parseSum:v=>String(v??'').trim() ? (Number(String(v).replace(/,/g,''))||0) : ''},$:id=>elements[id]??(elements[id]={value:'',textContent:''}),document:{activeElement:null,querySelector:()=>null},console});
 vm.runInContext(source,ctx);
 const app=new ctx.Subject();app.data={actual_stock:'',cash:6257800,caja_final_count_dates:[today,today,today,today]};app.cajaHistory=[];app.dataLoaded=true;
 let saves=0,save=async()=>true;
 Object.assign(app,{showToast:(...args)=>toasts.push(args),refreshPlatformPreview:noop,updateGlobalStatus:noop,refreshCajaGrandTotal:noop,saveToStorage:async()=>{saves++;snapshots.push(structuredClone(app.data));return save();},debouncedSave:noop,isAutoCarryOn:()=>false,updateAutoCarryStatus:noop,getAutoCarryTime:()=> '00:00',isNotCarriedOver:()=>true,_denominationPayload:counts=>({counts:Array.from(counts)}),_paintAutoCopyCajas:noop});
 const packet=(seq,values={actual_stock:2442700,f_exp:2837100,orange_c:0,dni_c1:0,vtpay_c1:16119460,merc_c2:0},extra={})=>store.set('ledger-sync-v1',JSON.stringify({seq,date:today,storeId:'A',values,...extra}));
 return {app,store,elements,toasts,snapshots,packet,get saves(){return saves;},setSave:f=>save=f};
}
test('six fields saved as one complete snapshot, acknowledged only after commit',async()=>{
 const h=setup();let release;h.setSave(()=>new Promise(r=>release=r));h.packet(1);
 const p=h.app.claimLedgerSync();await tick();assert.equal(h.saves,1);assert.equal(h.store.has('finance-ledger-claimed-seq'),false);
 assert.equal(h.snapshots[0].actual_stock,2442700);assert.equal(h.snapshots[0].merc_c2,0);assert.equal(h.snapshots[0].vtpay_c1,16119460);
 assert.equal(h.app.claimLedgerSync(),p);release(true);assert.equal(await p,true);assert.equal(h.store.get('finance-ledger-claimed-seq'),'1');
 await h.app.claimLedgerSync();assert.equal(h.saves,1);
});
for(const mode of ['false','throw'])test('failed persistence '+mode+' remains retryable',async()=>{
 const h=setup();h.packet(2);h.setSave(async()=>{if(mode==='throw')throw Error('disk');return false;});
 assert.equal(await h.app.claimLedgerSync(),false);assert.equal(h.store.has('finance-ledger-claimed-seq'),false);
 h.setSave(async()=>true);assert.equal(await h.app.claimLedgerSync(),true);assert.equal(h.store.get('finance-ledger-claimed-seq'),'2');
});
test('pending newer packet is consumed after in-flight packet without another click',async()=>{
 const h=setup();let release;h.setSave(()=>new Promise(r=>release=r));h.packet(3,{actual_stock:1});const p=h.app.claimLedgerSync();await tick();h.packet(4,{actual_stock:99});h.app.claimLedgerSync();h.setSave(async()=>true);release(true);await p;await tick();await tick();assert.equal(h.app.data.actual_stock,99);assert.equal(h.store.get('finance-ledger-claimed-seq'),'4');
});
test('other store, past date, invalid/empty payload and early initialization do not apply',async()=>{
 const h=setup();for(const extra of [{storeId:'B'},{date:'2026-12-14'},{values:{actual_stock:'bad'}},{values:{actual_stock:null}},{values:{f_exp:-1}}]){h.packet(7,undefined,extra);assert.equal(await h.app.claimLedgerSync(),false);}
 h.packet(8);h.app.dataLoaded=false;await h.app.claimLedgerSync();assert.equal(h.saves,0);assert.equal(h.app.data.actual_stock,'');
});
test('legacy packet without storeId remains compatible',async()=>{const h=setup();h.packet(9,undefined,{storeId:undefined});assert.equal(await h.app.claimLedgerSync(),true);});
test('unfinished carry-over completes before current day stock is applied',async()=>{
 const h=setup();let resume;h.app.isAutoCarryOn=()=>true;h.app.data.last_auto_carryover_date='2026-12-14';
 h.app.executeCarryOver=async()=>{await new Promise(r=>resume=r);h.app.data.actual_stock='';h.app.data.f_exp=0;h.app.data.last_auto_carryover_date=today;return true;};
 const carry=h.app.checkAndRunAutoCarryOver();await tick();h.packet(10);const claim=h.app.claimLedgerSync();await tick();assert.equal(h.saves,0);assert.equal(h.app.data.actual_stock,'');
 resume();await carry;await claim;assert.equal(h.app.data.actual_stock,2442700);assert.equal(h.snapshots[0].actual_stock,2442700);assert.equal(h.store.get('finance-ledger-claimed-seq'),'10');
});
test('final selected caja copies denomination and pushes same grand total as manual button',()=>{
 const h=setup();h.app.data.actual_stock=2442700;h.app._autoCopyLastCaja(3,[1,2,3,4,5,6,7,8]);
 assert.deepEqual(JSON.parse(h.store.get('caja-denomination-clipboard-v1')).counts,[1,2,3,4,5,6,7,8]);
 assert.equal(JSON.parse(h.store.get('caja-theoretical-push-v1')).value,8700500);
});
for(const stock of ['',null,undefined,'  ','NaN',0,'0','0.00'])test('missing/invalid stock '+String(stock)+' copies but does not replace old inventory',()=>{
 const h=setup();h.app.data.actual_stock=stock;h.store.set('caja-theoretical-push-v1','old');h.app._autoCopyLastCaja(3,[1]);
 assert.ok(h.store.has('caja-denomination-clipboard-v1'));assert.equal(h.store.get('caja-theoretical-push-v1'),'old');assert.match(h.toasts.at(-1)[0],/实际库余未填写/);
});
test('explicit zero stock remains blocked, while clearing input preserves blank',()=>{
 const h=setup();h.app.updateField('actual_stock','0');assert.equal(h.app.data.actual_stock,0);h.app._autoCopyLastCaja(3,[1]);assert.equal(h.store.has('caja-theoretical-push-v1'),false);assert.ok(h.store.has('caja-denomination-clipboard-v1'));assert.match(h.toasts.at(-1)[0],/为 0/);
 h.app.updateField('actual_stock','');assert.equal(h.app.data.actual_stock,'');
});
test('disabled toggle, unfinished selected caja or excluded completing caja never auto pushes',()=>{
 for(const kind of ['off','unfinished','excluded','none']){const h=setup();h.app.data.actual_stock=1;
 if(kind==='off')h.store.set('caja-auto-copy-last-v1','0');
 if(kind==='unfinished')h.app.data.caja_final_count_dates[0]='2026-12-14';
 if(kind==='excluded')h.store.set('caja-auto-copy-cajas-v1','[true,true,true,false]');
 if(kind==='none')h.store.set('caja-auto-copy-cajas-v1','[false,false,false,false]');
 h.app._autoCopyLastCaja(3,[1]);assert.equal(h.store.has('caja-theoretical-push-v1'),false,kind);assert.equal(h.store.has('caja-denomination-clipboard-v1'),false,kind);}
});
test('manual inventory button retains original behavior',()=>{const h=setup();h.app.data.actual_stock=2442700;assert.equal(h.app.pushTheoretical(),true);assert.equal(JSON.parse(h.store.get('caja-theoretical-push-v1')).value,8700500);});
test('receiver is wired to pageshow and translated same-store storage events',()=>{assert.match(html,/addEventListener\('pageshow', \(\) => this.claimLedgerSync\(\)\)/);assert.match(html,/event.key === 'ledger-sync-v1'/);});
test('carry-over failure does not consume new current-day sync',async()=>{
 const h=setup();h.app.isAutoCarryOn=()=>true;h.app.data.last_auto_carryover_date='2026-12-14';h.app.executeCarryOver=async()=>false;h.packet(11);
 assert.equal(await h.app.claimLedgerSync(),false);assert.equal(h.app.data.actual_stock,'');assert.equal(h.store.has('finance-ledger-claimed-seq'),false);
});
test('clipboard write failure keeps previous copy and never pushes inventory',()=>{
 const h=setup();h.app.data.actual_stock=3;h.store.set('caja-denomination-clipboard-v1','old');
 const oldSet=h.store.set.bind(h.store);h.store.set=(k,v)=>{if(k==='caja-denomination-clipboard-v1')throw Error('quota');return oldSet(k,v);};
 h.app._autoCopyLastCaja(3,[1]);assert.equal(h.store.get('caja-denomination-clipboard-v1'),'old');assert.equal(h.store.has('caja-theoretical-push-v1'),false);
});
const ledger=fs.readFileSync(path.join(__dirname,'../www/ledger.html'),'utf8');
const senderSource=ledger.slice(ledger.indexOf('function syncToFinance(keys)'),ledger.indexOf('/* 领取现金箱清点系统推来的'));
function sender(){const m=new Map();let confirm;const state={curDate:today};const vals={f_exp:10,actual_stock:50};
 const ctx=vm.createContext({state,summaryVals:()=>vals,localDateStr:()=>today,Date:class extends Date{static now(){return 1000;}},Number,Math,window:{CajaStores:{current:{id:'A'}}},CajaStores:{current:{id:'A'}},localStorage:{getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v)},showToast(){},haptic(){},renderSyncState(){},askConfirm:(msg,go)=>confirm=go});vm.runInContext(senderSource,ctx);
 return {ctx,m,state,get confirm(){return confirm;}};}
test('two clicks within same millisecond receive distinct sequence ids and correct store',()=>{
 const h=sender();h.ctx.syncToFinance(['actual_stock']);const first=JSON.parse(h.m.get('ledger-sync-v1'));h.ctx.syncToFinance(['f_exp']);const second=JSON.parse(h.m.get('ledger-sync-v1'));assert.ok(second.seq>first.seq);assert.equal(second.storeId,'A');assert.deepEqual(second.values,{actual_stock:50,f_exp:10});
});
test('confirmation retains the original selected date even if page date changes',()=>{
 const h=sender();h.state.curDate='2026-12-14';h.ctx.syncToFinance(['actual_stock']);h.state.curDate=today;h.confirm();assert.equal(JSON.parse(h.m.get('ledger-sync-v1')).date,'2026-12-14');
});
for(const saved of [true,false])test('full final-count entry waits for silent persistence '+saved+' before auto actions',async()=>{
 const h=setup(),a=h.app;const zeros=()=>Array.from({length:4},()=>Array(8).fill(0));
 a.centralTarget=3;a.data.all_cajas_counts=zeros();a.data.caja_final_count_modes=[false,false,false,true];a.data.caja_final_count_dates=[today,today,today,null];a.finalCountEntryActive=[false,false,false,true];a.pendingCounts=zeros();a.pendingCounts[3][0]=1;a.cajaHistory=[[],[],[],[]];
 for(const k of ['_ensureFinalCountState','_lockPasteUndo','_maybeAutoScheduleFinal','clearSkipFaces','_updateCentralTotal','updateCajaPreview','updateSessionPanel','updateFinalCountUI'])a[k]=()=>{};
 a.clearCentral=()=>a.pendingCounts[3].fill(0);a.isCajaFinalDone=()=>false;
 let resume;h.setSave(()=>new Promise(r=>resume=r));
 const code=part('    async confirmCentralCount() {','    /* 自动复制:');
 const ctx=vm.createContext({calcCountsTotal:v=>v.reduce((s,n)=>s+n,0),timeStamp:()=> '23:00',CASH_FACES:[200,100,500,1000,2000,10000,20000,1],todayStr:()=>today,emptySettleAccum:()=>({200:0,100:0,500:0}),document:{activeElement:null},$:()=>({classList:{contains:()=>false}}),fmt:String});
 const fn=vm.runInContext('({'+code+'}).confirmCentralCount',ctx);const p=fn.call(a);await tick();assert.equal(h.store.has('caja-denomination-clipboard-v1'),false);resume(saved);await p;
 assert.equal(h.store.has('caja-denomination-clipboard-v1'),saved);
 if(saved)assert.match(h.toasts.at(-1)[0],/实际库余未填写/);else assert.match(h.toasts.at(-1)[0],/尚未保存成功/);
});

test('formatted nonzero stock is parsed like the finance totals and permits automatic push',()=>{
 const h=setup();h.app.data.actual_stock='2,442,700';h.app._autoCopyLastCaja(3,[1]);
 assert.equal(JSON.parse(h.store.get('caja-theoretical-push-v1')).value,8700500);
 assert.equal(JSON.parse(h.store.get('caja-final-auto-status-v1')).phase,'pushed');
});
test('real input handler captures nonzero stock before change or blur',()=>{
 const h=setup();h.app.data.actual_stock='';h.app.captureActualStock('2,442,700');h.app._autoCopyLastCaja(3,[1]);
 assert.equal(h.app.data.actual_stock,2442700);assert.equal(JSON.parse(h.store.get('caja-theoretical-push-v1')).value,8700500);
});
test('missing/zero stock produces persisted visible blocked stage, not a stale success',()=>{
 const h=setup();for(const value of ['',0,'0.00']){h.app.captureActualStock(value);h.app._autoCopyLastCaja(3,[1]);const s=JSON.parse(h.store.get('caja-final-auto-status-v1'));assert.equal(s.phase,'blocked-stock');assert.match(h.elements['cgt-auto-state'].textContent,/未设置理论库存/);}
});
test('theoretical write failure remains distinguishable from clipboard success',()=>{
 const h=setup();h.app.data.actual_stock=9;const set=h.store.set.bind(h.store);h.store.set=(k,v)=>{if(k==='caja-theoretical-push-v1')throw Error('quota');return set(k,v);};h.app._autoCopyLastCaja(3,[1]);
 assert.ok(h.store.has('caja-denomination-clipboard-v1'));assert.equal(JSON.parse(h.store.get('caja-final-auto-status-v1')).phase,'push-failed');
});
test('non-eligible final counts persist a reason instead of silent return',()=>{
 const h=setup();h.app.data.caja_final_count_dates[0]=null;h.app._autoCopyLastCaja(3,[1]);assert.equal(JSON.parse(h.store.get('caja-final-auto-status-v1')).phase,'waiting');
 h.store.set('caja-auto-copy-last-v1','0');h.app._autoCopyLastCaja(3,[1]);assert.equal(JSON.parse(h.store.get('caja-final-auto-status-v1')).phase,'disabled');
});
test('actual_stock markup synchronizes input without waiting for change event',()=>{
 assert.match(html,/id="actual_stock"[^>]*oninput="app.captureActualStock\(this.value\)"/);
});
test('persisted blocked status remains visible after reopening finance page',()=>{
 const h=setup();h.app.data.actual_stock=0;h.app._autoCopyLastCaja(3,[1]);h.app._finalAutoStatus=null;h.elements['cgt-auto-state'].textContent='';h.app._renderFinalAutoStatus();assert.match(h.elements['cgt-auto-state'].textContent,/实际库余为空、无效或为 0/);
});
