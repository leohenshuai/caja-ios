/* 门店管理入口：仅切换完整作用域，不复制、移动或清空旧数据。 */
(function () {
 'use strict';
 function init(){
  const S=window.CajaStores;if(!S)return;
  const style=document.createElement('link');style.rel='stylesheet';style.href='./stores.css?v=1';document.head.appendChild(style);
  const isHome=location.pathname.endsWith('/index.html')||location.pathname.endsWith('/');
  if(!isHome){
   const title=document.querySelector('.header h1, header h1, h1');
   if(title){const badge=document.createElement('a');badge.className='caja-store-badge';badge.href='index.html#stores';badge.textContent=S.current.name;badge.title='当前门店：'+S.current.name+'；点击切换';title.appendChild(badge);}
   return;
  }
  const card=document.createElement('section');card.className='caja-stores';card.id='stores';
  const heading=document.createElement('div');heading.className='caja-store-heading';
  const label=document.createElement('label');label.textContent='当前门店';label.htmlFor='caja-store-select';
  const tip=document.createElement('p');tip.textContent='各门店的财务、记账、现金箱、薪资与历史独立。默认门店保留原有数据。';
  const select=document.createElement('select');select.id='caja-store-select';
  const list=()=>{select.replaceChildren(...S.list().map(s=>new Option(s.name,s.id,false,s.id===S.current.id)));};list();
  const actions=document.createElement('div');actions.className='caja-store-actions';
  const button=(text,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>{try{action()}catch(e){window.alert(e.message)}};actions.appendChild(b);return b};
  button('＋ 新建门店',()=>{const name=prompt('新门店名称（不复制现有门店数据）');if(name===null)return;const id=S.create(name);list();if(confirm('已创建「'+S.list().find(s=>s.id===id).name+'」，现在切换？'))S.switchTo(id)});
  button('重命名',()=>{const current=S.list().find(s=>s.id===S.current.id);const name=prompt('门店新名称',current.name);if(name!==null)S.rename(current.id,name)});
  const recover=document.createElement('input');recover.type='file';recover.accept='.json,application/json';recover.hidden=true;
  recover.onchange=async()=>{const file=recover.files[0];if(!file)return;try{if(file.size>50*1024*1024)throw Error('备份过大');const b=JSON.parse(await file.text());if(!b.store)throw Error('旧备份没有门店信息，请在默认门店恢复');if(!confirm('从备份找回门店「'+b.store.name+'」的入口？不会立即恢复或覆盖业务数据。'))return;const id=S.recoverIdentity(b);list();alert('门店入口已找回。请在上方选择该门店，再用「总备份恢复」导入同一文件。');}catch(e){alert(e.message)}finally{recover.value=''}};
  button('从备份找回门店',()=>recover.click());
  select.onchange=()=>{const id=select.value,name=S.list().find(s=>s.id===id)?.name;select.value=S.current.id;if(id===S.current.id)return;if(confirm('切换到「'+name+'」？当前门店数据会保留。')){try{S.switchTo(id)}catch(e){alert(e.message)}}};
  heading.append(label,select);card.append(heading,tip,actions,recover);
  const container=document.querySelector('.container');if(container)container.prepend(card);
  const desc=document.querySelector('.suite-backup-desc');if(desc)desc.textContent='导出或恢复当前门店的财务、拆分器、现金箱、记账、薪资和资金到账数据，不含其他门店。';
  window.addEventListener('caja-stores-changed',list);
  if(location.hash==='#stores')card.scrollIntoView({block:'center'});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
