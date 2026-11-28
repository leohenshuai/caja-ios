/* 日结海报:现金账本 / 转账账本。
   数据来源:财务页自身 app.data(报表值走 Calc.getReportValues)+ 记账系统 LedgerDB(当日支出明细)。
   渲染:纯 canvas 直绘(不依赖 html2canvas),输出 PNG;预览在页面内,再由用户保存/分享。 */
(function () {
  'use strict';

  var LEDGER_DB = 'LedgerDB', LEDGER_STORE = 'data';
  var W = 1080, PAD = 64;

  /* ---------- 记账库读取(只读,不写) ---------- */
  function openLedger() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      var req = indexedDB.open(LEDGER_DB);            // 不指定版本,避免误触发升级
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function () { resolve(null); };
      req.onupgradeneeded = function (e) {            // 记账库还不存在时不建表,直接放弃
        try { e.target.transaction.abort(); } catch (_) {}
        resolve(null);
      };
    });
  }
  function dbGet(db, key) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction([LEDGER_STORE], 'readonly');
        var r = tx.objectStore(LEDGER_STORE).get(key);
        r.onsuccess = function () { resolve(r.result ? r.result.value : null); };
        r.onerror = function () { resolve(null); };
      } catch (_) { resolve(null); }
    });
  }
  function localDateStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // 返回 { cash:[{cat,note,amount,ts}], transfer:[...] },只取当日支出
  async function loadLedgerDay(dateStr) {
    var out = { cash: [], transfer: [], ok: false };
    var db = await openLedger();
    if (!db) return out;
    var entries = await dbGet(db, 'entries');
    try { db.close(); } catch (_) {}
    if (!Array.isArray(entries)) return out;
    out.ok = true;
    entries.forEach(function (e) {
      if (!e || e.date !== dateStr || e.type !== 'out') return;
      var row = { cat: machineLabel(e.cat) || '未分类', note: e.note || '', amount: Number(e.amount) || 0, ts: e.ts || 0 };
      if (e.book === 'cash') out.cash.push(row);
      else if (e.book === 'transfer') out.transfer.push(row);
    });
    out.cash.sort(function (a, b) { return a.ts - b.ts; });
    out.transfer.sort(function (a, b) { return a.ts - b.ts; });
    return out;
  }

  function machineLabel(cat) { return cat === '白色机器' ? 'Urbana' : cat === '黑色机器' ? 'Hipermay' : cat; }

  /* ---------- 工具 ---------- */
  function fmt(n) { return (Math.round(Number(n) || 0)).toLocaleString('en-US'); }
  function hasNumber(n) { return n != null && String(n).trim() !== '' && Number.isFinite(Number(n)); }
  function weekday(ds) {
    var p = String(ds).split('-').map(Number);
    if (p.length !== 3) return '';
    return '周' + '日一二三四五六'.charAt(new Date(p[0], p[1] - 1, p[2]).getDay());
  }

  function P(ctx, s) { this.c = ctx; this.s = s; }
  P.prototype.font = function (size, weight) {
    this.c.font = (weight || 600) + ' ' + (size * this.s) + 'px -apple-system, "PingFang SC", "Helvetica Neue", system-ui, sans-serif';
  };
  P.prototype.text = function (str, x, y, color, align, size, weight) {
    if (size) this.font(size, weight);
    this.c.fillStyle = color; this.c.textAlign = align || 'left'; this.c.textBaseline = 'alphabetic';
    this.c.fillText(str, x * this.s, y * this.s);
  };
  P.prototype.path = function (x, y, w, h, r) {
    var c = this.c, s = this.s;
    x *= s; y *= s; w *= s; h *= s; r *= s;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  P.prototype.card = function (x, y, w, h, r, fill, stroke) {
    this.path(x, y, w, h, r);
    if (fill) { this.c.fillStyle = fill; this.c.fill(); }
    if (stroke) { this.c.strokeStyle = stroke; this.c.lineWidth = Math.max(1, 1.4 * this.s); this.c.stroke(); }
  };
  P.prototype.grad = function (x1, y1, x2, y2, from, to) {
    var g = this.c.createLinearGradient(x1 * this.s, y1 * this.s, x2 * this.s, y2 * this.s);
    g.addColorStop(0, from); g.addColorStop(1, to);
    return g;
  };
  P.prototype.glow = function (cx, cy, r, color) {
    var c = this.c, s = this.s;
    var g = c.createRadialGradient(cx * s, cy * s, 0, cx * s, cy * s, r * s);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  };
  P.prototype.line = function (x1, y, x2, color) {
    var c = this.c, s = this.s;
    c.strokeStyle = color; c.lineWidth = Math.max(1, s);
    c.beginPath(); c.moveTo(x1 * s, y * s); c.lineTo(x2 * s, y * s); c.stroke();
  };
  P.prototype.clip = function (str, size, maxW, weight) {
    this.font(size, weight || 600);
    var c = this.c, max = maxW * this.s;
    if (c.measureText(str).width <= max) return str;
    var out = str;
    while (out.length > 1 && c.measureText(out + '…').width > max) out = out.slice(0, -1);
    return out + '…';
  };
  P.prototype.wide = function (str, size, weight) {   // 量文字宽度(回 CSS px)
    this.font(size, weight || 600);
    return this.c.measureText(str).width / this.s;
  };

  // 按实际绘制字体换行；保留显式换行，不截断原始备注。
  P.prototype.wrap = function (str, size, maxW, weight) {
    this.font(size, weight);
    var c = this.c, max = maxW * this.s, lines = [];
    String(str).split(/\r\n|\r|\n/).forEach(function (paragraph) {
      var line = '';
      // 完整括号和英文单词优先作为整体；超宽的单个词才逐字拆分。
      var tokens = paragraph.match(/[（(][^()（）]*[）)]|[A-Za-zÀ-ž0-9]+(?:[-'’][A-Za-zÀ-ž0-9]+)*|\s+|[^]/gu) || [];
      tokens.forEach(function (token) {
        if (/^\s+$/.test(token)) {
          if (line && c.measureText(line + token).width <= max) line += token;
          return;
        }
        if (line && c.measureText(line + token).width > max) { lines.push(line.trimEnd()); line = ''; }
        if (c.measureText(token).width <= max) { line += token; return; }
        Array.from(token).forEach(function (ch) {
          if (line && c.measureText(line + ch).width > max) { lines.push(line.trimEnd()); line = ''; }
          line += ch;
        });
      });
      lines.push(line.trimEnd());
    });
    return lines;
  };

  /* ---------- 布局常量 ---------- */
  var HEAD_H = 188, HERO_H = 214, SEC_GAP = 34, SUM_H = 84, FOOT_H = 96;
  var TILE_H = 116, TILE_GAP = 16;

  // 只组织显示：分类按首次出现排序，组内保持原顺序，不修改或合并账目。
  function detailLayout(p, list) {
    var groups = [], byCat = new Map(), amountW = 0;
    list.forEach(function (it, i) {
      var cat = it.cat || '未分类';
      var note = String(it.note || '');
      var marker = /[（(]\s*ca(?:n|ñ|n\u0303)uelas\s*[）)]/gi;
      var canuelas = marker.test(note.normalize('NFC'));
      var key = JSON.stringify([canuelas, cat]), group = byCat.get(key);
      if (!group) {
        group = { cat: canuelas ? 'Cañuelas · ' + cat : 'Roque perez · ' + cat, canuelas: canuelas, rows: [] };
        byCat.set(key, group); groups.push(group);
      }
      var displayNote = canuelas ? note.normalize('NFC').replace(/[（(]\s*ca(?:n|ñ)uelas\s*[）)]/gi, '').trim() : note;
      var amount = '-' + fmt(it.amount);
      amountW = Math.max(amountW, p.wide(amount, 30, 800));
      group.rows.push({ item: it, note: displayNote, index: group.rows.length + 1, amount: amount });
    });
    // 普通记录在前，Cañuelas 单独列在后面；组内保留原时间顺序。
    groups.sort(function (a, b) { return Number(a.canuelas) - Number(b.canuelas); });
    // 超过 10 笔时在每个分类区域内双列，分类标题始终全宽且只出现一次。
    var columns = list.length > 10 ? 2 : 1, gap = 28;
    var cellW = (W - PAD * 2 - 56 - gap * (columns - 1)) / columns;
    var contentW = cellW - 56;
    // 异常长金额改放独立一行，避免挤占备注或彼此重叠。
    var stacked = amountW > contentW * 0.45;
    var noteW = stacked ? contentW : contentW - amountW - 28;
    var height = 24;
    groups.forEach(function (group) {
      group.countLabel = group.rows.length + ' 笔';
      var countWidth = p.wide(group.countLabel, 21, 600) + 24;
      group.lines = p.wrap(group.cat, 23, W - PAD * 2 - 56 - countWidth, 700);
      group.total = group.rows.reduce(function (sum, row) { return sum + Number(row.item.amount || 0); }, 0);
      group.height = 20 + group.lines.length * 30;
      group.bodyHeight = 0;
      height += group.height;
      group.rows.forEach(function (row) {
        row.lines = p.wrap(row.note || '（无备注）', 30, noteW, 700);
        row.stacked = stacked;
        row.amountSize = stacked ? Math.min(30, 30 * contentW / amountW) : 30;
        row.height = Math.max(70, 24 + row.lines.length * 40 + (stacked ? 40 : 0));
      });
      // 按列阅读：先排满左列（从上到下），再排右列；每列独立累计行高。
      var leftCount = Math.ceil(group.rows.length / columns);
      var columnHeights = [0, 0];
      group.rows.forEach(function (row, index) {
        var col = columns === 2 && index >= leftCount ? 1 : 0;
        row.x = PAD + 28 + col * (cellW + gap);
        row.y = columnHeights[col];
        columnHeights[col] += row.height;
      });
      group.bodyHeight = Math.max.apply(null, columnHeights);
      height += group.bodyHeight + (groups.length > 1 ? 66 : 0);
    });
    return { groups: groups, cellW: cellW, height: height + SUM_H };
  }

  function tileRows(n) { return Math.ceil(n / 2); }
  function layout(spec, details) {
    var h = HEAD_H + HERO_H + SEC_GAP;
    h += 44;                                         // 明细小标题
    h += spec.list.length ? details.height : 104;
    h += SEC_GAP + 44;                               // 指标小标题
    h += (spec.tiles.length ? tileRows(spec.tiles.length) * (TILE_H + TILE_GAP) : 92) + 12;
    h += FOOT_H;
    return Math.round(h);
  }

  function draw(canvas, spec) {
    var dpr = 2;
    var details = detailLayout(new P(canvas.getContext('2d'), dpr), spec.list);
    var H = layout(spec, details);
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = '100%';
    var c = canvas.getContext('2d');
    var p = new P(c, dpr);
    var A = spec.accent, A2 = spec.accent2;

    /* 背景:深色渐变 + 两处柔光 */
    var bg = c.createLinearGradient(0, 0, W * dpr, H * dpr);
    bg.addColorStop(0, '#0a0f1f'); bg.addColorStop(0.5, '#0d1528'); bg.addColorStop(1, '#090d1a');
    c.fillStyle = bg; c.fillRect(0, 0, W * dpr, H * dpr);
    p.glow(130, 90, 620, spec.glow1);
    p.glow(W - 80, 330, 560, spec.glow2);

    /* ===== 头部 ===== */
    // 左侧竖条
    c.fillStyle = p.grad(0, 60, 0, 150, A, A2);
    p.path(PAD, 62, 7, 86, 4); c.fill();

    p.text(spec.title, PAD + 26, 104, '#ffffff', 'left', 50, 800);
    p.text(spec.subtitle, PAD + 26, 140, 'rgba(148,163,184,.85)', 'left', 23, 500);

    // 右上日期胶囊
    var dLabel = spec.date + '  ' + weekday(spec.date);
    var dw = p.wide(dLabel, 24, 700) + 44;
    p.card(W - PAD - dw, 72, dw, 54, 27, 'rgba(255,255,255,.07)', 'rgba(255,255,255,.14)');
    p.text(dLabel, W - PAD - dw / 2, 106, 'rgba(226,232,240,.95)', 'center', 24, 700);

    var y = HEAD_H;

    /* ===== Hero 大数字卡 ===== */
    p.card(PAD, y, W - PAD * 2, HERO_H - 24, 30, p.grad(PAD, y, W - PAD, y + HERO_H, spec.heroFrom, spec.heroTo), 'rgba(255,255,255,.16)');
    // 卡内左侧竖条
    c.fillStyle = A; p.path(PAD + 34, y + 38, 5, 46, 3); c.fill();
    p.text(spec.hero.label, PAD + 54, y + 72, 'rgba(226,232,240,.9)', 'left', 26, 700);
    p.text(spec.hero.text != null ? spec.hero.text : fmt(spec.hero.value), PAD + 50, y + 158, '#ffffff', 'left', 78, 800);
    // 右下角副指标
    if (spec.hero.sub) {
      p.text(spec.hero.sub.label, W - PAD - 40, y + 110, 'rgba(203,213,225,.75)', 'right', 22, 600);
      p.text(spec.hero.sub.text || fmt(spec.hero.sub.value), W - PAD - 40, y + 156, spec.hero.sub.color || A, 'right', 40, 800);
    }
    y += HERO_H + SEC_GAP - 24;

    /* ===== 支出明细 ===== */
    p.text('●', PAD, y + 24, A, 'left', 16, 800);
    p.text(spec.listTitle, PAD + 24, y + 26, '#e8eefc', 'left', 27, 800);
    p.text(spec.list.length ? (spec.list.length + ' 笔') : '', W - PAD, y + 26, 'rgba(148,163,184,.8)', 'right', 22, 600);
    y += 44;

    if (spec.list.length) {
      var boxH = details.height;
      p.card(PAD, y, W - PAD * 2, boxH, 26, 'rgba(255,255,255,.04)', 'rgba(255,255,255,.09)');
      var ry = y + 24, sum = 0;
      details.groups.forEach(function (group, gi) {
        if (gi) p.line(PAD + 28, ry, W - PAD - 28, 'rgba(255,255,255,.14)');
        group.lines.forEach(function (line, li) {
          p.text(line, PAD + 28, ry + 28 + li * 30, 'rgba(148,163,184,.9)', 'left', 23, 700);
        });
        p.text(group.countLabel, W - PAD - 28, ry + 28, 'rgba(148,163,184,.9)', 'right', 21, 600);
        ry += group.height;
        group.rows.forEach(function (row) {
          sum += row.item.amount;
          var x = row.x, top = ry + row.y, right = x + details.cellW;
          if (row.y) p.line(x + 56, top, right, 'rgba(255,255,255,.055)');
          var mid = top + 42;
          p.card(x, mid - 30, 38, 38, 12, 'rgba(255,255,255,.07)', null);
          p.text(String(row.index), x + 19, mid - 4, 'rgba(148,163,184,.9)', 'center', 20, 700);
          row.lines.forEach(function (line, li) {
            p.text(line, x + 56, mid + li * 40, '#e8eefc', 'left', 30, 700);
          });
          var amountY = mid + (row.stacked ? row.lines.length * 40 : 0);
          p.text(row.amount, right, amountY, '#fda4af', 'right', row.amountSize, 800);
        });
        ry += group.bodyHeight;
        if (details.groups.length > 1) {
          p.line(PAD + 28, ry, W - PAD - 28, 'rgba(255,255,255,.08)');
          p.text('本组支出', PAD + 28, ry + 34, 'rgba(203,213,225,.85)', 'left', 23, 600);
          p.text('-' + fmt(group.total), W - PAD - 28, ry + 34, '#fda4af', 'right', 28, 800);
          ry += 66;
        }
      });
      var sy = ry;
      p.line(PAD + 28, sy, W - PAD - 28, 'rgba(255,255,255,.14)');
      p.text('支出合计', PAD + 28, sy + 48, 'rgba(226,232,240,.92)', 'left', 27, 800);
      p.text('-' + fmt(sum), W - PAD - 28, sy + 50, '#fb7185', 'right', 36, 800);
      y += boxH;
    } else {
      p.card(PAD, y, W - PAD * 2, 92, 26, 'rgba(255,255,255,.035)', 'rgba(255,255,255,.08)');
      p.text('当日无支出记录', W / 2, y + 56, 'rgba(148,163,184,.8)', 'center', 25, 600);
      y += 92;
    }
    y += SEC_GAP;

    /* ===== 指标两列网格 ===== */
    p.text('●', PAD, y + 24, A2, 'left', 16, 800);
    p.text(spec.tilesTitle, PAD + 24, y + 26, '#e8eefc', 'left', 27, 800);
    y += 44;

    var full = W - PAD * 2;
    var halfW = (full - TILE_GAP) / 2;
    var col = 0;
    if (!spec.tiles.length) {          // 全部为 0:整块不显示,给一句说明
      p.card(PAD, y, full, 92, 26, 'rgba(255,255,255,.035)', 'rgba(255,255,255,.08)');
      p.text('当日无' + spec.tilesEmpty, W / 2, y + 56, 'rgba(148,163,184,.8)', 'center', 25, 600);
      y += 92;
    }
    spec.tiles.forEach(function (t, ti) {
      // 两列排到最后只剩一个非整行块时,让它独占整行,避免右边留空
      var lastOdd = !t.wide && ti === spec.tiles.length - 1 && col === 0;
      var wide = !!t.wide;
      var tw = (wide || lastOdd) ? full : halfW;
      if (wide && col === 1) { y += TILE_H + TILE_GAP; col = 0; }       // 整行块另起一行
      var tx = PAD + (col === 1 ? halfW + TILE_GAP : 0);
      var fill = t.hl ? p.grad(tx, y, tx + tw, y + TILE_H, 'rgba(255,255,255,.12)', 'rgba(255,255,255,.045)') : 'rgba(255,255,255,.04)';
      p.card(tx, y, tw, TILE_H, 24, fill, t.hl ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.085)');
      // 顶部小色条
      c.fillStyle = t.color || (t.hl ? A : 'rgba(148,163,184,.45)');
      p.path(tx + 26, y + 26, 4, 26, 2); c.fill();
      p.text(p.clip(t.label, 23, tw - 76, 600), tx + 42, y + 48, 'rgba(203,213,225,.88)', 'left', 23, 600);
      var vText = t.text != null ? t.text : fmt(t.value);
      var vSize = vText.length > 11 ? 34 : 40;
      p.text(vText, tx + 26, y + 95, t.color || (t.hl ? '#ffffff' : '#e8eefc'), 'left', vSize, 800);
      col = wide ? 0 : (col === 1 ? 0 : 1);
      if (col === 0) y += TILE_H + TILE_GAP;
    });
    if (col === 1) y += TILE_H + TILE_GAP;

    /* ===== 页脚 ===== */
    y += 16;
    p.line(PAD, y, W - PAD, 'rgba(255,255,255,.08)');
    y += 42;
    p.text(spec.brand, PAD, y, 'rgba(148,163,184,.7)', 'left', 21, 700);
    p.text(new Date().toLocaleString('zh-CN'), W - PAD, y, 'rgba(100,116,139,.75)', 'right', 20, 500);
    return canvas;
  }

  /* ---------- 两种海报的数据组装 ---------- */
  // extra: { fiambreria, people }
  function cashSpec(day, r, data, extra, hasReport = true) {
    var tiles = [];
    if (hasReport) {
      tiles.push({ label: '总营业额', value: r.zRevenue });
      tiles.push({ label: '现金', value: r.theoryX });
      tiles.push({ label: '现金支出', value: data.f_exp, color: '#fda4af' });
      tiles.push({ label: '手机卡数', value: r.sNonCash });
    }
    if (hasNumber(extra.fiambreria)) tiles.push({ label: 'Fiambreria', value: extra.fiambreria });
    if (hasNumber(extra.people)) tiles.push({ label: '人数', text: String(Math.round(extra.people)) });
    return {
      title: '现金日结', subtitle: 'CASH  ·  当日支出与实时报表', brand: '现金 · 每日结算',
      date: day, list: [], tiles: tiles,
      listTitle: '当日现金支出', tilesTitle: '实时报表', tilesEmpty: '报表数据',
      hero: { label: '总现金', value: r.vaultH, sub: { label: '今日余额', value: r.todayY } },
      accent: '#38bdf8', accent2: '#818cf8',
      heroFrom: 'rgba(56,189,248,.26)', heroTo: 'rgba(99,102,241,.16)',
      glow1: 'rgba(56,189,248,.16)', glow2: 'rgba(99,102,241,.13)'
    };
  }
  function transferSpec(day, r, data) {
    var n = function (k) { return Number(String(data[k] == null ? '' : data[k]).replace(/[^\d.-]/g, '')) || 0; };
    var listSum = function (v) {
      if (Array.isArray(v)) return v.reduce(function (a, x) { return a + (Number(x) || 0); }, 0);
      return Number(v) || 0;
    };
    // Mercado 取今日收入 e2;橙色/DNI/Vtpay 取各自软件(本店)收入值
    var mercE2 = n('merc_f2') - n('merc_b2') + n('merc_c2') - n('merc_other');
    var vtZ1 = n('vtpay_z1');
    var white = listSum(data.white_list), black = listSum(data.black_k_list);
    var l3 = r.sNonCash - r.z3Ref;
    var tiles = [];                                    // 六项固定显示,值为 0 也照常显示
    tiles.push({ label: 'pago24', value: n('orange_z'), color: '#fbbf24' });
    tiles.push({ label: 'DNI', value: n('dni_z1'), color: '#60a5fa' });
    tiles.push({ label: 'Mercado', value: mercE2, color: '#34d399' });
    tiles.push({ label: 'Vtpay', value: vtZ1, color: '#a78bfa' });
    tiles.push({ label: 'Urbana', value: white });
    tiles.push({ label: 'Hipermay', value: black });
    // 非现金总数差额只在主卡片显示，平账也显示 0。
    return {
      title: '转账日结', subtitle: 'TRANSFER  ·  当日支出与手机卡收入', brand: '转账 · 每日结算',
      date: day, list: [], tiles: tiles,
      listTitle: '当日转账支出', tilesTitle: '手机卡收入', tilesEmpty: '手机卡收入',
      hero: { label: '手机卡总数', value: r.sNonCash, sub: { label: '非现金总数差额', value: l3, color: l3 >= 0 ? '#34d399' : '#fb7185' } },
      accent: '#a78bfa', accent2: '#38bdf8',
      heroFrom: 'rgba(167,139,250,.26)', heroTo: 'rgba(56,189,248,.15)',
      glow1: 'rgba(167,139,250,.16)', glow2: 'rgba(56,189,248,.12)'
    };
  }

  /* ---------- 薪资对账单：独立明细布局，沿用日结海报画布组件 ---------- */
  var PAYROLL_PAGE_SIZE = 14;

  function payrollPageCount(report) {
    return Math.max(1, Math.ceil(report.rows.length / PAYROLL_PAGE_SIZE));
  }

  function drawPayroll(canvas, report, page, cycleText) {
    var count = payrollPageCount(report);
    var start = page * PAYROLL_PAGE_SIZE;
    var rows = report.rows.slice(start, start + PAYROLL_PAGE_SIZE);
    var settled = report.rows.filter(function (row) { return row.excluded; }).length;
    var c = canvas.getContext('2d');
    var measure = new P(c, 1);
    var baseWidth = 1920, gap = 36, panelW = (baseWidth - PAD * 2 - gap) / 2;
    var accent = '#5eead4', blue = '#38bdf8', white = '#f1f5f9', muted = '#a5b4c8';
    var amount = function (n) { return String(Math.round(n)); };
    var hours = function (n) { return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 1 }); };
    var time = function (value) {
      var d = new Date(value);
      return localDateStr(d) + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    };
    var columns = [
      { label: '工时', x: 400, width: 65, value: function (r) { return hours(r.hours); } },
      { label: '时薪', x: 510, width: 89, value: function (r) { return amount(r.rate); } },
      { label: '扣除', x: 630, width: 99, value: function (r) { return amount(r.penalty); } }
    ];
    var nameOffset = 68, rightOffset = panelW - 25;
    var details = rows.map(function (row, i) {
      var name = measure.wrap(row.name, 34, 250, 750);
      var extras = [];
      if (row.cycle > 1) extras.push('发薪 ' + cycleText(row.cycle));
      if (row.stored > 0) extras.push('已储存 ' + amount(row.stored));
      if (row.extracted > 0) extras.push('提取 ' + amount(row.extracted));
      var lines = extras.length ? measure.wrap(extras.join('  ·  '), 23, rightOffset - nameOffset, 600) : [];
      var core = Math.max(72, 44 + name.length * 38 - 26);
      return { row: row, index: start + i + 1, name: name, lines: lines, core: core, height: core + lines.length * 29 };
    });

    var bodyTop = 333, headerHeight = 62;
    var split = Math.ceil(details.length / 2);
    var panels = details.length <= 1 ? [details] : [details.slice(0, split), details.slice(split)];
    var bodyHeight = headerHeight + Math.max.apply(null, panels.map(function (items) {
      return items.reduce(function (sum, d) { return sum + d.height; }, 0);
    }));
    var H = Math.max(720, bodyTop + bodyHeight + 91);
    var width = Math.max(baseWidth, H + 120);
    var L = PAD + 28, R = width - PAD - 28;
    var s = Math.min(1.5, 5200 / width, Math.sqrt(12000000 / (width * H)));
    canvas.width = Math.round(width * s);
    canvas.height = Math.round(H * s);
    c = canvas.getContext('2d');
    var p = new P(c, s);
    var fit = function (text, size, width, weight) { return size * Math.min(1, width / Math.max(1, p.wide(text, size, weight))); };
    c.fillStyle = p.grad(0, 0, 0, H, '#0a0f1f', '#0d1528');
    c.fillRect(0, 0, canvas.width, canvas.height);
    p.glow(120, 100, 620, 'rgba(45,212,191,.16)');
    p.glow(width - 80, 320, 550, 'rgba(56,189,248,.10)');

    p.card(PAD, 42, 7, 75, 3, accent);
    p.text('薪资对账单', PAD + 25, 81, white, 'left', 48, 800);
    p.text('核算时间  ' + time(report.createdAt), PAD + 25, 116, muted, 'left', 24, 600);
    var label = report.savedAt ? '历史存档' : '本次核算';
    p.card(width - PAD - 170, 49, 170, 44, 22, 'rgba(94,234,212,.10)', 'rgba(94,234,212,.25)');
    p.text(label, width - PAD - 85, 79, accent, 'center', 24, 700);

    p.card(PAD, 149, width - PAD * 2, 156, 28, p.grad(PAD, 149, width - PAD, 305, 'rgba(45,212,191,.24)', 'rgba(56,189,248,.12)'), 'rgba(255,255,255,.17)');
    p.text('应付合计 (ARS)', L, 198, white, 'left', 28, 700);
    var total = amount(report.total);
    p.text(total, L, 272, '#ffffff', 'left', fit(total, 68, 565, 800), 800);
    p.text(report.rows.length + ' 人  ·  已结算 ' + settled + ' 人', R, 220, white, 'right', 26, 700);
    p.text('已结算不计入合计', R, 262, muted, 'right', 23, 600);

    var panelStart = (width - panels.length * panelW - (panels.length - 1) * gap) / 2;
    panels.forEach(function (items, panelIndex) {
      var x = panelStart + panelIndex * (panelW + gap);
      var left = x + 25, nameX = x + nameOffset, right = x + rightOffset;
      p.card(x, bodyTop, panelW, bodyHeight, 24, 'rgba(255,255,255,.045)', 'rgba(255,255,255,.10)');
      p.text('员工', nameX, bodyTop + 39, white, 'left', 27, 800);
      columns.forEach(function (column) { p.text(column.label, x + column.x, bodyTop + 39, muted, 'right', 24, 700); });
      p.text('实发 (ARS)', right, bodyTop + 39, white, 'right', 26, 800);
      var y = bodyTop + headerHeight;
      items.forEach(function (d, i) {
        var row = d.row;
        p.line(left, y, right, 'rgba(255,255,255,.11)');
        if (i % 2 === 1) p.card(x + 10, y + 2, panelW - 20, d.height - 4, 12, 'rgba(148,163,184,.035)');
        p.text(String(d.index).padStart(2, '0'), left, y + 42, muted, 'left', 20, 700);
        d.name.forEach(function (line, j) { p.text(line, nameX, y + 43 + j * 38, row.excluded ? muted : white, 'left', 34, 750); });
        columns.forEach(function (column) {
          var text = column.value(row);
          var color = row.excluded ? muted : column.label === '扣除' && row.penalty > 0 ? '#fda4af' : white;
          p.text(text, x + column.x, y + 43, color, 'right', fit(text, 27, column.width, 650), 650);
        });
        var value = amount(row.finalTotal);
        p.text(value, right, y + 34, row.excluded ? muted : accent, 'right', fit(value, 34, 185, 800), 800);
        p.text(row.excluded ? '已结算' : '未结算', right, y + 58, row.excluded ? muted : blue, 'right', 20, 700);
        d.lines.forEach(function (line, j) { p.text(line, nameX, y + d.core + 15 + j * 29, muted, 'left', 23, 600); });
        y += d.height;
      });
    });
    p.text(report.savedAt ? '存档时间  ' + time(report.savedAt) : 'CAJA  ·  薪资管理', PAD, H - 34, muted, 'left', 23, 600);
    p.text('第 ' + (page + 1) + ' / ' + count + ' 页', width - PAD, H - 34, muted, 'right', 23, 700);
  }

  window.LedgerPoster = {
    loadLedgerDay: loadLedgerDay,
    localDateStr: localDateStr,
    cashSpec: cashSpec,
    transferSpec: transferSpec,
    draw: draw,
    drawPayroll: drawPayroll,
    payrollPageCount: payrollPageCount,
    fmt: fmt
  };
})();
