/* 财务导航：右边缘内滑打开，点外部或向右滑关闭。 */
(function () {
  'use strict';
  const rail = document.querySelector('[data-side-tabs]');
  const backdrop = document.querySelector('.finance-rail-dismiss');
  if (!rail || !backdrop) return;
  let open = false, start = null, suppressClickUntil = 0;
  function setOpen(next) {
    if (next === open) return;
    open = next;
    if (!open && rail.contains(document.activeElement)) document.activeElement.blur();
    document.body.classList.toggle('finance-rail-open', open);
    rail.toggleAttribute('inert', !open);
    rail.setAttribute('aria-hidden', String(!open));
    backdrop.hidden = !open;
    if (open) {
      const tab = rail.querySelector('.tab.active');
      if (tab && (tab.offsetTop < rail.scrollTop || tab.offsetTop + tab.offsetHeight > rail.scrollTop + rail.clientHeight)) {
        rail.scrollTop = Math.max(0, tab.offsetTop - (rail.clientHeight - tab.offsetHeight) / 2);
      }
    }
  }
  backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', event => {
    if (open && event.key === 'Escape') { event.preventDefault(); setOpen(false); }
  });
  document.addEventListener('click', event => {
    if (event.detail && Date.now() < suppressClickUntil && (rail.contains(event.target) || event.target === backdrop)) {
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    if (open && event.target.closest?.('.finance-rail-tools button')) setOpen(false);
  }, true);
  document.addEventListener('touchstart', event => {
    start = null;
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    const zone = open ? (rail.contains(event.target) || event.target === backdrop) :
      (t.clientX >= document.documentElement.clientWidth - 22 &&
        !event.target.closest?.('.modal, #vk-keypad, input, textarea, select') &&
        !document.querySelector('.modal.show') && !document.body.classList.contains('vk-open'));
    if (zone) start = { id: t.identifier, x: t.clientX, y: t.clientY, open };
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', event => {
    if (!start || event.touches.length !== 1) { start = null; return; }
    const t = event.touches[0];
    if (t.identifier !== start.id) { start = null; return; }
    const dx = (t.clientX - start.x) * (start.open ? 1 : -1);
    const dy = Math.abs(t.clientY - start.y);
    if (dx < -12 || (dy > 12 && dy >= Math.abs(dx))) { start = null; return; }
    if (dx < 12 || dx < dy * 1.5) return;
    if (event.cancelable) event.preventDefault();
    if (dx < 42) return;
    setOpen(!start.open);
    suppressClickUntil = Date.now() + 360;
    start = null;
  }, { capture: true, passive: false });
  for (const name of ['touchend', 'touchcancel']) document.addEventListener(name, () => { start = null; }, true);
})();
