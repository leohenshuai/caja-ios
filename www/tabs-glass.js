/* iOS 26 液态玻璃标签：滑动的玻璃滑块 + 拉伸形变 + 内容切换动效 */
(function () {
  'use strict';
  function setup(bar) {
    if (bar.__glass) return; bar.__glass = true;
    bar.style.position = 'relative';
    var vertical = bar.hasAttribute('data-side-tabs');
    var ind = document.createElement('div');
    ind.className = 'glass-ind';
    bar.insertBefore(ind, bar.firstChild);
    var first = true, verticalAnimation = null;
    function moveVertical(x, y, w, h, animate) {
      var transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var changed = +ind.dataset.axis !== y || +ind.dataset.cross !== x;
      // 同一项反复写 class、字体就绪或定时复测，不应中断正在滑动的玻璃块。
      if (!changed && ind.style.width === w + 'px' && ind.style.height === h + 'px' && !reduce) return;
      var visible = ind.getBoundingClientRect();
      var next = bar.querySelector('.tab.active').getBoundingClientRect();
      if (verticalAnimation) { verticalAnimation.cancel(); verticalAnimation = null; }
      ind.style.transition = 'none';
      ind.style.width = w + 'px'; ind.style.height = h + 'px';
      ind.style.transform = transform;
      ind.dataset.axis = y;
      ind.dataset.cross = x;
      if (!first && changed && animate && !reduce && typeof ind.animate === 'function') {
        var from = y + visible.top + visible.height / 2 - (next.top + next.height / 2);
        var delta = y - from;
        if (Math.abs(delta) > 2) {
          var frame = function (at, sx, sy, offset) {
            return { transform: 'translate3d(' + x + 'px,' + at + 'px,0) scale(' + sx + ',' + sy + ')', offset: offset };
          };
          verticalAnimation = ind.animate([
            frame(from, 1, 1, 0),
            frame(from + delta * .62, .88, 1.22, .36),
            frame(y + Math.sign(delta) * Math.min(5, Math.abs(delta) * .07), 1.04, .94, .76),
            frame(y, 1, 1, 1)
          ], { duration: 460, easing: 'cubic-bezier(.22,.7,.32,1)' });
          verticalAnimation.onfinish = function (event) {
            if (verticalAnimation === event.target) verticalAnimation = null;
          };
        }
      }
      first = false;
    }
    function move(animate) {
      var act = bar.querySelector('.tab.active');
      if (!act) { ind.style.opacity = 0; return; }
      var x = act.offsetLeft, w = act.offsetWidth, y = act.offsetTop, h = act.offsetHeight;
      var pos = vertical ? y : x;
      ind.style.opacity = 1;
      if (vertical) {
        moveVertical(x, y, w, h, animate);
        if (bar.scrollHeight > bar.clientHeight && (y < bar.scrollTop || y + h > bar.scrollTop + bar.clientHeight)) {
          var smooth = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          bar.scrollTo({ top: Math.max(0, y - (bar.clientHeight - h) / 2), behavior: smooth ? 'smooth' : 'auto' });
        }
        return;
      }
      var prev = parseFloat(ind.dataset.axis || pos), dist = Math.abs(pos - prev);
      if (!animate || first) {
        ind.style.transition = 'none';
      } else {
        ind.style.transition = 'transform .5s cubic-bezier(.22,1.25,.36,1), width .5s cubic-bezier(.22,1.25,.36,1), height .3s';
        if (dist > 4) { // 移动时先拉伸再回弹，模拟液态
          ind.animate([{ scale: '1 1' }, { scale: '1.12 .88', offset: .35 }, { scale: '1 1' }], { duration: 500, easing: 'ease-out' });
        }
      }
      ind.style.width = w + 'px'; ind.style.height = h + 'px';
      ind.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      ind.dataset.axis = pos;
      first = false;
      // 空间不足时沿当前方向把选中项滚到中间。
      var behavior = animate ? 'smooth' : 'auto';
      if (bar.scrollWidth > bar.clientWidth) {
        bar.scrollTo({ left: Math.max(0, x - (bar.clientWidth - w) / 2), behavior: behavior });
      }
    }
    new MutationObserver(function () { move(true); }).observe(bar, { attributes: true, subtree: true, attributeFilter: ['class'] });
    window.addEventListener('resize', function () { move(false); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { move(false); });
    setTimeout(function () { move(false); }, 60);
    setTimeout(function () { move(false); }, 400);
    move(false);
  }
  function init() { document.querySelectorAll('.tabs').forEach(setup); }
  // 内容切换：新显示的页签内容淡入 + 轻微上移 + 去模糊
  function watchContent() {
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        var el = m.target;
        if (el.classList && el.classList.contains('tab-content') && el.classList.contains('active')) {
          var anim = el.animate([{ opacity: 0, transform: 'translateY(14px) scale(.985)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
            { duration: 420, easing: 'cubic-bezier(.22,1.1,.36,1)' });
          // 兜底：动画一旦因环境原因不推进（后台/预览环境常见），页签会一直停在透明。
          // 动画正常跑完时 playState 是 finished，这里什么都不做；只有没跑完才撤掉动画让内容恢复可见。
          setTimeout(function () {
            try { if (anim && anim.playState !== 'finished') anim.cancel(); } catch (e) {}
          }, 520);
        }
      });
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
  }
  // modalPop:弹窗内容出现时做一次弹性位移/缩放(不改透明度,即使动画不推进也完整可见)
  function modalPop() {
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        var el = m.target;
        if (!el.classList || !el.classList.contains('modal') || !el.classList.contains('show')) return;
        if (m.oldValue && /\bshow\b/.test(m.oldValue)) return;
        var c = el.querySelector('.modal-content'); if (!c || !c.animate) return;
        try { c.animate([{ transform: 'translateY(22px) scale(.96)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.22,1.2,.36,1)' }); } catch (e) {}
      });
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'], attributeOldValue: true });
  }
  modalPop();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); watchContent(); });
  else { init(); watchContent(); }
})();
