/* 门店入口只占一个小胶囊，管理动作收进底部弹层。 */
(function () {
 'use strict';
 function init(){
  const S=window.CajaStores;if(!S)return;
  const css=document.createElement('link');css.rel='stylesheet';css.href='./stores.css?v=5';document.head.appendChild(css);
  const isHome=location.pathname.endsWith('/index.html')||location.pathname.endsWith('/');
  const trigger=document.createElement('button');trigger.type='button';trigger.className=isHome?'caja-store-trigger':'caja-store-badge';
  trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-label','切换门店，当前：'+S.current.name);trigger.setAttribute('aria-expanded','false');trigger.title='当前门店：'+S.current.name+'，点击切换';
  const triggerName=document.createElement('span');triggerName.textContent=S.current.name;
  const arrow=document.createElement('span');arrow.className='caja-store-chevron';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');trigger.append(triggerName,arrow);
  if(isHome){const bar=document.getElementById('statusBar');if(bar){bar.classList.add('has-store-switch');bar.append(trigger)}else document.querySelector('.header')?.append(trigger)}
  else (document.querySelector('[data-store-trigger-slot]')||document.querySelector('.header h1, header h1, h1'))?.append(trigger);

  const topLayer = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function';
  const overlay=document.createElement(topLayer?'dialog':'div');overlay.className='caja-store-overlay';overlay.hidden=true;
  if(topLayer)overlay.setAttribute('aria-labelledby','caja-store-sheet-title');
  const sheet=document.createElement('section');sheet.className='caja-store-sheet';sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-labelledby','caja-store-sheet-title');
  const head=document.createElement('div');head.className='caja-store-sheet-head';
  const title=document.createElement('h2');title.id='caja-store-sheet-title';title.textContent='切换门店';
  const close=document.createElement('button');close.type='button';close.className='caja-store-close';close.textContent='×';close.setAttribute('aria-label','关闭门店选择器');
  const more=document.createElement('button');more.type='button';more.className='caja-store-more';more.textContent='⋯';more.setAttribute('aria-label','门店管理');more.setAttribute('aria-expanded','false');more.setAttribute('aria-controls','caja-store-management');
  const controls=document.createElement('div');controls.className='caja-store-controls';controls.append(more,close);head.append(title,controls);
  const hint=document.createElement('p');hint.className='caja-store-hint';hint.textContent='选择当前工作的门店';
  const list=document.createElement('div');list.className='caja-store-list';
  const actions=document.createElement('div');actions.className='caja-store-sheet-actions';
  const management=document.createElement('div');management.id='caja-store-management';management.className='caja-store-management';management.hidden=true;
  more.onclick=()=>{management.hidden=!management.hidden;more.setAttribute('aria-expanded',String(!management.hidden));};
  const status=document.createElement('p');status.className='caja-store-sheet-status';status.setAttribute('role','status');
  const recover=document.createElement('input');recover.type='file';recover.accept='.json,application/json';recover.hidden=true;
  let focusBefore=null;
  function hide(){if(topLayer&&overlay.open)overlay.close();overlay.hidden=true;document.body.classList.remove('caja-store-modal-open');trigger.setAttribute('aria-expanded','false');if(focusBefore?.isConnected)focusBefore.focus({preventScroll:true});}
  function switchStore(id){
   if(id===S.current.id){hide();return;}
   const store=S.list().find(s=>s.id===id);if(!store)return;
   if(!confirm('切换到「'+store.name+'」？当前门店数据会保留。'))return;
   hide();try{S.switchTo(id)}catch(e){show();status.textContent=e.message;}
  }
  function render(){list.replaceChildren();S.list().forEach(s=>{
   const item=document.createElement('button');item.type='button';item.className='caja-store-option';item.dataset.storeId=s.id;
   item.setAttribute('aria-pressed',String(s.id===S.current.id));
   const icon=document.createElement('span');icon.className='caja-store-initial';icon.textContent=Array.from(s.name)[0];
   const name=document.createElement('span');name.className='caja-store-option-name';
   const nameText=document.createElement('span');nameText.textContent=s.name;
   const caption=document.createElement('small');caption.textContent=s.id===S.current.id?'当前使用':'独立门店';name.append(nameText,caption);
   const check=document.createElement('span');check.className='caja-store-check';check.textContent=s.id===S.current.id?'✓':'›';check.setAttribute('aria-hidden','true');
   item.append(icon,name,check);item.onclick=()=>switchStore(s.id);list.append(item);
  });}
  function show(){focusBefore=document.activeElement;render();status.textContent='';management.hidden=true;more.setAttribute('aria-expanded','false');overlay.hidden=false;document.body.classList.add('caja-store-modal-open');if(isHome){document.querySelectorAll('.app-card').forEach(card=>{card.style.transform='';card.querySelectorAll('.ripple').forEach(r=>r.remove());});void document.body.offsetHeight;}if(topLayer&&!overlay.open)overlay.showModal();trigger.setAttribute('aria-expanded','true');close.focus({preventScroll:true});}
  trigger.onclick=show;close.onclick=hide;overlay.onclick=e=>{if(e.target===overlay)hide()};
  overlay.addEventListener('cancel',e=>{e.preventDefault();hide()});
  overlay.onkeydown=e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide()}
   if(e.key==='Tab'){const buttons=[...sheet.querySelectorAll('button:not(:disabled)')].filter(b=>!b.closest('[hidden]'));const first=buttons[0],last=buttons[buttons.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}
  };
  function button(text,action,parent=actions){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>{try{action()}catch(e){status.textContent=e.message}};parent.append(b);return b;}
  button('＋ 新建门店',()=>{const name=prompt('新门店名称（不复制现有数据）');if(name===null)return;const id=S.create(name);render();switchStore(id)});
  button('重命名当前门店',()=>{const current=S.list().find(s=>s.id===S.current.id),name=prompt('门店新名称',current.name);if(name!==null)S.rename(current.id,name)},management);
  button('从备份找回门店',()=>recover.click(),management);
  recover.onchange=async()=>{const file=recover.files[0];if(!file)return;try{
   if(file.size>50*1024*1024)throw Error('备份过大');const b=JSON.parse(await file.text());if(!b.store)throw Error('旧备份没有门店信息，请在默认门店恢复');
   if(!confirm('找回「'+b.store.name+'」的门店入口？不会立即恢复或覆盖业务数据。'))return;
   S.recoverIdentity(b);render();status.textContent='入口已找回。请切到对应门店，再用首页的总备份恢复导入同一文件。';
  }catch(e){status.textContent=e.message}finally{recover.value=''}};
  sheet.append(head,hint,list,actions,management,status,recover);overlay.append(sheet);document.body.append(overlay);
  const desc=document.querySelector('.suite-backup-desc');if(desc)desc.textContent='导出或恢复当前门店的财务、拆分器、现金箱、记账、薪资和资金到账数据，不含其他门店。';
  window.addEventListener('caja-stores-changed',()=>{if(!overlay.hidden)render()});
  if(location.hash==='#stores')show();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
