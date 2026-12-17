'use strict';
// Dependency-free: node --test tests/ledger-entry.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../www/ledger.html'), 'utf8');
const between = (a,b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const renderSource = between('function renderTabs()', 'function applyTabVisible()');
const saveSource = between('let entrySaving = false;', '/* ================= 分类增删');
const listeners = between("    // 不在按下阶段提交", "    document.querySelectorAll('.lg-type')");
const enterListener = between("    // 数字键盘「回车」", "    $('lg-prev').addEventListener");

// Small DOM double: innerHTML assignment detaches children, just as the browser does.
class Element {
 constructor(id='') { this.id=id; this.children=[]; this.events={}; this.value=''; this._html=''; }
 get innerHTML() { return this._html; }
 set innerHTML(s) {
  this.children.forEach(x=>{x.parentNode=null;}); this.children=[]; this._html=s;
  const nodes = s.includes('data-docksave') ? ['words','save'] : s.includes('bb-words') ? ['words'] : [...s.matchAll(/class="tab[^\"]*"/g)].map(()=> 'tab');
  for(const kind of nodes) { const n=new Element(kind); n.kind=kind; this.appendChild(n); }
 }
 get firstChild() { return this.children[0]; }
 appendChild(n) { if(n.parentNode)n.remove(); this.children.push(n); n.parentNode=this; }
 remove() { if(this.parentNode) {const p=this.parentNode; p.children.splice(p.children.indexOf(this),1);this.parentNode=null;} }
 querySelectorAll(s) { return s==='.tab' ? this.children.filter(x=>x.kind==='tab') : []; }
 addEventListener(type,fn) { (this.events[type] ||= []).push(fn); }
 closest(s) { if(s==='[data-docksave]')return this.kind==='save'?this:null; return null; }
}
function setup() {
 const ids={}; for(const id of ['lg-tabs','lg-dock','cash-amt','cash-note','tr-amt','tr-note','bk-custom-amt','bk-custom-note'])ids[id]=new Element(id);
 const document = new Element('document'); document.createElement=()=>new Element();
 const state={tab:'cash',books:[{id:'cash'},{id:'transfer'},{id:'custom'}],entries:[],curDate:'2026-12-15',form:{cash:{cat:'其他',type:'out'},transfer:{cat:'其他',type:'in'},custom:{cat:'其他',type:'out'}},cats:{cash:['其他'],transfer:['其他'],custom:['其他']}};
 let saveCalls=0, renderCalls=0, seq=0, write=async()=>true;
 const toasts=[];
 const ctx=vm.createContext({state,document,window:{dispatchEvent(){}},Event:class{},$:id=>ids[id],bookOf:id=>state.books.find(b=>b.id===id),escHtml:s=>s,eid:(b,f)=>(b==='cash'?'cash':b==='transfer'?'tr':'bk-'+b)+'-'+f,parseSum:s=>String(s).trim().split(/\s+/).reduce((a,x)=>a+Number(x.replace(/,/g,'')),0),newId:()=>String(++seq),saveKey:()=>{saveCalls++;return write();},renderAll:()=>{renderCalls++;ctx.renderTabs();},showToast:(...s)=>toasts.push(s),haptic(){},openBooks(){},switchTab:id=>{state.tab=id;ctx.renderTabs();}});
 vm.runInContext(renderSource+saveSource+listeners+enterListener,ctx);
 const fire=(el,type,target=el,extra={})=>{const e={target,preventDefault(){this.defaultPrevented=true;},...extra};for(const fn of el.events[type]||[])fn(e);return e;};
 const fill=(book='cash')=>{ids[ctx.eid(book,'amt')].value='1,200 3.50';ids[ctx.eid(book,'note')].value='  买货  ';};
 return {ctx,ids,state,document,fire,fill,toasts,setWrite:f=>write=f,get saveCalls(){return saveCalls;},get renderCalls(){return renderCalls;}};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('renderTabs preserves save-button identity across repeated same-layout renders',()=>{
 const h=setup();h.ctx.renderTabs();const dock=h.ids['lg-dock'],btn=dock.children[1];
 for(let i=0;i<10;i++)h.ctx.renderTabs();
 assert.equal(dock.children[1],btn);assert.equal(btn.parentNode,dock);
 // Simulate an intervening render between press and release: delegated click still reaches dock.
 h.fill();h.ctx.renderTabs();h.fire(dock,'click',btn);assert.equal(h.state.entries.length,1);
});
test('book switches retain button, non-book layouts remove it, delegation survives regeneration',()=>{
 const h=setup(),dock=h.ids['lg-dock'];h.ctx.renderTabs();const btn=dock.children[1];
 h.state.tab='transfer';h.ctx.renderTabs();assert.equal(dock.children[1],btn);
 h.state.tab='summary';h.ctx.renderTabs();assert.equal(dock.children.length,1);assert.equal(btn.parentNode,null);
 h.state.tab='words';h.ctx.renderTabs();assert.equal(dock.children.length,1);
 h.state.tab='custom';h.ctx.renderTabs();h.fill('custom');h.fire(dock,'click',dock.children[1]);assert.equal(h.state.entries[0].book,'custom');
});
test('mousedown only protects focus: never saves; click on nested span saves',()=>{
 const h=setup();h.ctx.renderTabs();h.fill();const dock=h.ids['lg-dock'],btn=dock.children[1];
 const span={closest:s=>btn.closest(s)};
 assert.equal(h.fire(dock,'mousedown',span).defaultPrevented,true);assert.equal(h.saveCalls,0);
 assert.equal(h.fire(dock,'mousedown',dock.children[0]).defaultPrevented,undefined);
 h.fire(dock,'click',span);assert.equal(h.saveCalls,1);
});
test('Enter and rapid clicks share one pending save, then next entry can save',async()=>{
 const h=setup();h.ctx.renderTabs();h.fill();let release;h.setWrite(()=>new Promise(r=>release=r));
 const input=h.ids['cash-amt'];input.classList={contains:c=>c==='lg-e-amt'};input.closest=()=>null;
 const e=h.fire(h.document,'keydown',input,{key:'Enter'});assert.equal(e.defaultPrevented,true);
 for(let i=0;i<4;i++)h.fire(h.ids['lg-dock'],'click',h.ids['lg-dock'].children[1]);
 assert.equal(h.saveCalls,1);assert.equal(h.state.entries.length,1);release(true);await tick();
 assert.equal(input.value,'');assert.equal(h.ids['cash-note'].value,'');assert.equal(h.state.entries[0].amount,1203.5);assert.equal(h.state.entries[0].note,'买货');
 h.fill();h.setWrite(async()=>true);await h.ctx.saveEntry('cash');assert.equal(h.state.entries.length,2);
});
test('invalid amounts and non-book tabs never write',async()=>{
 const h=setup();for(const value of ['','0','-5','abc']){h.ids['cash-amt'].value=value;await h.ctx.saveEntry('cash');}
 for(const book of ['summary','words','missing'])await h.ctx.saveEntry(book);
 assert.equal(h.saveCalls,0);assert.equal(h.state.entries.length,0);
});
for(const mode of ['false','throw'])test('failed save ('+mode+') preserves input, rolls back exact entry and releases lock',async()=>{
 const h=setup();h.fill();let release;h.setWrite(()=>new Promise((resolve,reject)=>release=()=>mode==='throw'?reject(Error('storage')):resolve(false)));
 const pending=h.ctx.saveEntry('cash');const other={id:'external'};h.state.entries.push(other);release();await pending;
 assert.equal(h.state.entries.length,1);assert.equal(h.state.entries[0],other);assert.equal(h.ids['cash-amt'].value,'1,200 3.50');assert.equal(h.renderCalls,0);
 h.setWrite(async()=>true);await h.ctx.saveEntry('cash');assert.equal(h.state.entries.length,2);assert.equal(h.saveCalls,2);
});
test('unrelated keys do not submit',()=>{const h=setup();h.fill();h.fire(h.document,'keydown',h.ids['cash-amt'],{key:'Escape'});assert.equal(h.saveCalls,0);});

test('temporary fx ripple during press does not replace the dock button',async()=>{
 const h=setup();h.ctx.renderTabs();h.fill();const dock=h.ids['lg-dock'],btn=dock.children[1];
 h.fire(dock,'pointerdown',btn);dock._html=dock._html.replace('</button>','<span class="fx-btn-ripple"></span></button>');
 h.ctx.renderTabs();assert.equal(dock.children[1],btn);assert.equal(h.saveCalls,0);
 h.fire(dock,'click',btn);await tick();assert.equal(h.saveCalls,1);
 assert.equal(h.ctx.saveEntry.stages.map(e=>e.stage).join(','),'down,submit,writing,saved');
});
