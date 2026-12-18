/* app.js — 浏览器端：只渲染 Muse「炒股情绪空间」同步导出的 data.json，
   不再自行拉行情计算，保证网站数据与空间一模一样（阶段/计数/梯队/板块/消息刺激/
   20 日榜原因/竞价封单/复盘结论/风险标记全部取空间已存结论）。
   data.json 由同步任务（export_data.py）从空间 getState 导出并提交到本仓库，
   页面每 30 秒重新拉取一次（带时间戳参数 + cache: no-store 防 CDN 缓存）。
   读取失败时保留上一次已渲染数据，对应卡片显示「数据暂不可用」，不编造数字。
   唯一例外：自选股盯盘是访客本地数据（localStorage + 实时行情），与空间互不覆盖。 */
(function () {
'use strict';
var C = window.SentimentCore;
var state = { loading: false, vm: null, loadError: null, watchQuotes: {} };

function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pctCls(v) { return v == null ? '' : (v > 0 ? 'up' : (v < 0 ? 'down' : '')); }
function fmtPct(v, digits) { if (v == null || !isFinite(v)) return '-'; return (v > 0 ? '+' : '') + Number(v).toFixed(digits == null ? 2 : digits) + '%'; }
function fmtPrice(v) { return v != null && isFinite(v) ? Number(v).toFixed(2) : '-'; }
function fmtYi2(v) { return v != null && isFinite(v) ? Number(v).toFixed(2) + ' 亿' : '-'; }
function unavailable(cardId, title, note) {
  var el = $(cardId);
  if (el) el.innerHTML = (title ? '<h3>' + esc(title) + '</h3>' : '') +
    '<div class="na">数据暂不可用' + (note ? '（' + esc(note) + '）' : '') + '</div>';
}
function tstr(iso) { /* ISO(UTC) → 本地 HH:MM:SS */
  if (!iso) return '-';
  var d = new Date(iso);
  return isNaN(d) ? '-' : d.toLocaleTimeString('zh-CN', { hour12: false });
}
function ymd(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* ---------- 同步数据读取 ---------- */
function loadAll() {
  if (state.loading) return;
  state.loading = true;
  $('refreshBtn').textContent = '刷新中…';
  var pData = fetch('data.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(function (j) {
    state.vm = C.buildViewModel(j);
    if (!state.vm) throw new Error('bad data.json');
    state.loadError = null;
  }).catch(function (e) {
    state.loadError = e;
  });
  var pWatch = loadWatchQuotes();
  Promise.all([pData, pWatch]).then(function () {
    renderAll();
    state.loading = false;
    $('refreshBtn').textContent = '立即刷新';
    startCountdown();
  });
}

/* ---------- 顶部与 KPI（全部取空间 day 记录，与空间「今日情绪」一致） ---------- */
function marketStatusText() {
  var vm = state.vm;
  if (!vm) return '加载中…';
  var now = new Date();
  var today = ymd(now);
  var mins = now.getHours() * 60 + now.getMinutes();
  var dow = now.getDay();
  if (dow >= 1 && dow <= 5 && mins >= 555 && mins <= 905 && vm.watch && vm.watch.tradeDate === today) {
    return mins < 565 ? '集合竞价中 · 与空间盯盘同步' : '盘中 · 与空间盯盘同步';
  }
  if (vm.day.date === today) return (dow >= 1 && dow <= 5 && mins < 930) ? '今日数据 · 盘中实时口径' : '今日数据 · 空间收盘口径';
  return '非交易时段 · 最近交易日 ' + vm.day.date;
}

function renderHeader() {
  var vm = state.vm;
  $('mktStatus').textContent = marketStatusText();
  $('dataDate').textContent = vm ? vm.day.date : '-';
  $('updTime').textContent = vm ? tstr(vm.syncedAt) : '-';
  var banner = $('mainlineBanner');
  var m = vm && vm.watch ? vm.watch.mainline : null;
  if (m && (m.triggered || m.sectorName)) {
    var checks = (m.checks || []).map(function (c) {
      return esc(c.label) + '：' + (c.passed ? '✓' : '✗');
    }).join(' · ');
    if (m.triggered) {
      banner.className = 'banner on';
      banner.innerHTML = '🔥 <b>主线触发：' + esc(m.sectorName) + '</b> — 涨停 ' + m.sectorZt + ' 家' +
        (m.sharePct != null ? '（占当日涨停 ' + Number(m.sharePct).toFixed(1) + '%）' : '') +
        '，龙头 ' + esc(m.leaderName || '') + ' ' + (m.leaderLb || '') + ' 板';
    } else {
      banner.className = 'banner';
      banner.innerHTML = '主线未触发 — 最强板块 ' + esc(m.sectorName) + '（涨停 ' + m.sectorZt + ' 家' +
        (m.sharePct != null ? ' / 占比 ' + Number(m.sharePct).toFixed(1) + '%' : '') +
        ' / 龙头 ' + esc(m.leaderName || '') + ' ' + (m.leaderLb || '') + ' 板）' + (checks ? '：' + checks : '');
    }
  } else if (vm && vm.day.mainlineNote) {
    banner.className = 'banner';
    banner.innerHTML = '主线判断（空间复盘 · ' + esc(vm.day.date) + '）：' + esc(vm.day.mainlineNote);
  } else {
    banner.className = 'banner';
    banner.textContent = '主线判断：空间暂无数据';
  }
}

function renderKpis() {
  var el = $('kpis'), vm = state.vm;
  if (!vm) { el.innerHTML = '<div class="na">数据暂不可用（空间同步数据读取失败）</div>'; return; }
  var d = vm.day;
  var idxHtml = d.indices.map(function (q) {
    return '<div class="kpi"><div class="klabel">' + esc(q.name) + '</div><div class="kval ' + pctCls(q.pct) + '">' +
      fmtPrice(q.price) + ' <small>' + fmtPct(q.pct) + '</small></div></div>';
  }).join('');
  el.innerHTML = idxHtml +
    '<div class="kpi"><div class="klabel">情绪阶段</div><div class="kval stage">' + esc(d.stage) + '</div></div>' +
    '<div class="kpi"><div class="klabel">涨停 / 跌停 / 炸板</div><div class="kval">' + d.ztCount + ' / ' + d.dtCount + ' / ' + d.zbCount + '</div></div>' +
    '<div class="kpi"><div class="klabel">炸板率</div><div class="kval">' + (d.brokenRatePct != null ? d.brokenRatePct + '%' : '-') + '</div></div>' +
    '<div class="kpi"><div class="klabel">最高连板</div><div class="kval">' + d.maxLb + ' 板' + (d.leaderName ? ' <small>' + esc(d.leaderName) + '</small>' : '') + '</div></div>' +
    '<div class="kpi"><div class="klabel">两市成交额</div><div class="kval">' + (d.amountTotalYi != null ? d.amountTotalYi.toLocaleString('zh-CN') + ' 亿' : '-') + '</div></div>' +
    '<div class="kpi"><div class="klabel">上涨占比</div><div class="kval">' + (d.upRatioPct != null ? d.upRatioPct + '%' : '-') + '</div></div>' +
    '<div class="kpi"><div class="klabel">昨日涨停溢价</div><div class="kval ' + pctCls(d.premiumPct) + '">' + fmtPct(d.premiumPct) + '</div></div>';
}

/* ---------- 通用小块 ---------- */
function stockRows(list, extra) {
  return (list || []).map(function (s) {
    return '<div class="srow"><span class="sname">' + esc(s.name) + '</span><span class="scode">' + esc(s.code) + '</span>' +
      (extra ? '<span class="sextra">' + extra(s) + '</span>' : '') + '</div>';
  }).join('');
}
function stimulusHtml(list) {
  if (!list || !list.length) return '<div class="na">暂无消息刺激拉升条目（空间口径从严，无合格配对时不硬凑）</div>';
  return list.map(function (s) {
    var stocks = (s.stocks || []).map(function (st) {
      return '<div><b>' + esc(st.name) + '</b> <span class="scode">' + esc(st.code) + '</span>' +
        (st.boards ? ' <span class="tag">' + esc(st.boards) + '</span>' : '') +
        (st.pct != null ? ' <b class="' + pctCls(st.pct) + '">' + fmtPct(st.pct) + '</b>' : '') +
        (st.sealTime ? ' <span class="dim">' + esc(st.sealTime) + ' 封板</span>' : '') +
        (st.theme ? '<div class="dim">' + esc(st.theme) + '</div>' : '') + '</div>';
    }).join('');
    var titleHtml = s.newsUrl
      ? '<a href="' + esc(s.newsUrl) + '" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none">「' + esc(s.newsTitle) + '」</a>'
      : '「' + esc(s.newsTitle) + '」';
    return '<div class="stim">' + stocks +
      '<div class="dim">' + titleHtml + '（' + esc(String(s.newsTime || '').slice(0, 16)) + (s.newsSource ? '，' + esc(s.newsSource) : '') + '）</div>' +
      '<div>' + esc(s.newsSummary || '') + '</div></div>';
  }).join('');
}
function newsHtml(list, n) {
  if (!list || !list.length) return '<div class="na">暂无快讯数据</div>';
  return list.slice(0, n).map(function (x) {
    var t = String(x.time || '').slice(11, 16);
    var title = x.url
      ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">' + esc(x.title || '') + '</a>'
      : esc(x.title || '');
    return '<div class="newsrow"><span class="ntime">' + esc(t) + '</span><span>' + title + '</span></div>';
  }).join('');
}

/* ---------- 复盘总览（空间 day 记录） ---------- */
function renderOverview() {
  var vm = state.vm;
  if (!vm) {
    [['cardStage', '情绪周期'], ['cardLadder', '连板梯队'], ['cardEarliest', '最早涨停'], ['cardSectors', '板块涨停分布'], ['cardStimulus', '消息刺激拉升'], ['cardNews', '7×24 快讯']]
      .forEach(function (p) { unavailable(p[0], p[1], '空间同步数据读取失败'); });
    renderAuction();
    return;
  }
  var d = vm.day;
  $('cardStage').innerHTML = '<h3>情绪周期 · ' + esc(d.date) + '</h3>' +
    '<div class="stagebig">' + esc(d.stage) + '</div>' +
    (d.cycleLabel ? '<p class="dim">大盘周期（复盘框架）：' + esc(d.cycleLabel) + '</p>' : '') +
    d.suggestionBasis.map(function (r) { return '<p class="dim">' + esc(r) + '</p>'; }).join('') +
    '<p class="dim">赚钱效应 ' + esc(d.profitLevel || '-') + ' · 亏钱效应 ' + esc(d.lossLevel || '-') + '</p>' +
    (d.predictionText ? '<h3 style="margin-top:10px">次日推演（空间自动复盘）</h3><p>' + esc(d.predictionText) + '</p>' : '') +
    (d.watchPoints.length ? '<h3 style="margin-top:10px">明日观察点</h3>' + d.watchPoints.map(function (p) { return '<p class="dim">' + esc(p) + '</p>'; }).join('') : '');
  $('cardLadder').innerHTML = '<h3>连板梯队</h3>' + (d.ladder.length ?
    d.ladder.map(function (l) {
      var extra = (l.boards === d.maxLb && d.leaderName) ? ' · 最高标 ' + esc(d.leaderName) : '';
      return '<div class="ladrow"><b>' + l.boards + ' 板</b><span>' + l.count + ' 家' + extra + '</span></div>';
    }).join('') :
    '<div class="na">当日无 2 板以上连板股</div>');
  $('cardEarliest').innerHTML = '<h3>最早涨停</h3>' + (d.earliest.length ?
    stockRows(d.earliest, function (s) { return esc(s.time || '') + ' · ' + (s.lbc || 1) + '板 · ' + esc(s.sector || ''); }) :
    '<div class="na">暂无数据</div>');
  $('cardSectors').innerHTML = '<h3>板块涨停分布</h3>' + (d.sectors.length ?
    d.sectors.slice(0, 8).map(function (s) {
      return '<div class="srow"><span class="sname">' + esc(s.name) + '</span><span class="sextra">' + s.zt + ' 家涨停 · 最高 ' + (s.leaderLb || 1) + ' 板（' + esc(s.leaderName || '') + '）</span></div>';
    }).join('') : '<div class="na">暂无涨停板块数据</div>');
  $('cardStimulus').innerHTML = '<h3>消息刺激拉升</h3>' + stimulusHtml(d.stimulus);
  $('cardNews').innerHTML = '<h3>7×24 快讯</h3>' + newsHtml(d.news, 8);
  renderAuction();
}

/* ---------- 竞价封单（空间快照，三档全列，与空间一模一样） ---------- */
function renderAuction() {
  var el = $('cardAuction');
  if (!el) return;
  var vm = state.vm;
  var title = '竞价封单 · 涨停封单额 ≥ 1 亿';
  if (!vm) { unavailable('cardAuction', title, '空间同步数据读取失败'); return; }
  var seals = vm.auction.seals || [];
  if (!seals.length) {
    el.innerHTML = '<h3>' + title + '</h3><div class="na">空间暂无竞价封单快照</div>';
    return;
  }
  var html = '<h3>' + title + '（空间快照 · ' + esc(vm.auction.date || '') + '）</h3>';
  seals.slice().sort(function (a, b) { return String(a.slot).localeCompare(String(b.slot)); }).forEach(function (s) {
    html += '<p style="margin:8px 0 4px"><b style="color:var(--gold)">' + esc(s.slotLabel || s.slot) + '</b>' +
      ' <span class="dim">抓取于 ' + tstr(s.capturedAt) + ' · 入选 ' + s.totalCount + ' 只 · 合计封单 ' + fmtYi2(s.totalSealYi) +
      (s.topSector ? ' · 最多板块 ' + esc(s.topSector.name) + '（' + s.topSector.count + ' 家 / ' + fmtYi2(s.topSector.totalSealYi) + '）' : '') + '</span></p>';
    html += (s.stocks || []).map(function (st) {
      return '<div class="srow"><span class="sname">' + esc(st.name) + '</span><span class="scode">' + esc(st.code) + '</span>' +
        (st.boards ? ' <span class="tag">' + st.boards + ' 板</span>' : '') +
        '<span class="sextra">' + esc(st.sector || '') + ' · 封单 <b class="up">' + fmtYi2(st.sealYi) + '</b></span></div>';
    }).join('');
    if ((s.sectorRanking || []).length > 1) {
      html += '<p class="dim" style="margin-top:6px">板块分布：' + s.sectorRanking.slice(0, 6).map(function (r) {
        return esc(r.name) + ' ' + r.count + ' 家';
      }).join(' · ') + '</p>';
    }
    if (s.note) html += '<p class="dim" style="margin-top:4px">' + esc(s.note) + '</p>';
  });
  el.innerHTML = html;
}

/* ---------- 风险扫描（空间 analysis：亏钱效应 + 自动风险标记 + 昨日跌停修复） ---------- */
function renderRisk() {
  var vm = state.vm;
  if (!vm) {
    [['cardRiskMain', '风险总览'], ['cardRiskWarn', '风险预警'], ['cardRiskDt', '昨日跌停修复']]
      .forEach(function (p) { unavailable(p[0], p[1], '空间同步数据读取失败'); });
    return;
  }
  var d = vm.day;
  var rep = d.dtRepair;
  $('cardRiskMain').innerHTML = '<h3>风险总览 · ' + esc(d.date) + '</h3>' +
    '<div class="stagebig">亏钱效应 · ' + esc(d.lossLevel || '-') + '</div>' +
    d.lossBasis.map(function (r) { return '<p class="dim">' + esc(r) + '</p>'; }).join('') +
    '<p class="dim">自动风险标记命中 ' + d.riskHitCount + '/' + d.riskFlags.length + ' 项 · 跌停 ' + d.dtCount + ' 家 · 炸板率 ' + (d.brokenRatePct != null ? d.brokenRatePct + '%' : '-') + '</p>' +
    '<p class="dim">资金生态：' + esc(d.capitalGuess || '-') + (d.capitalBasis.length ? '（' + esc(d.capitalBasis[0]) + '）' : '') + '</p>';
  $('cardRiskWarn').innerHTML = '<h3>风险预警（空间自动标记）</h3>' + (d.riskFlags.length ?
    d.riskFlags.map(function (f) {
      return f.hit
        ? '<p class="warn">⚠ ' + esc(f.label) + ' — ' + esc(f.note) + '</p>'
        : '<p class="dim">' + esc(f.label) + ' — ' + esc(f.note) + '</p>';
    }).join('') :
    '<p class="dim">暂无风险标记数据</p>');
  $('cardRiskDt').innerHTML = '<h3>昨日跌停修复</h3>' + (rep ?
    '<p class="dim">昨日跌停 ' + rep.total + ' 家：今日翻红 ' + rep.upCount + ' 家、脱离跌停 ' + rep.escapedCount +
    ' 家、仍封跌停 ' + rep.stillCount + ' 家，平均 ' + fmtPct(rep.avgPct) + '</p>' +
    (rep.items && rep.items.length ? stockRows(rep.items.map(function (s) {
      return { name: s.name, code: s.code, pct: s.pct };
    }), function (s) { return '<b class="' + pctCls(s.pct) + '">' + fmtPct(s.pct) + '</b>'; }) : '') :
    '<p class="dim">暂无昨日跌停修复数据</p>');
}

/* ---------- 机会 · 赚钱效应（空间 analysis + 情绪标 + 20 日榜） ---------- */
function renderMoney() {
  var vm = state.vm;
  if (!vm) {
    [['cardMoneyMain', '赚钱效应'], ['cardLeaders', '龙头与情绪标'], ['cardG20', '20 日涨幅前十']]
      .forEach(function (p) { unavailable(p[0], p[1], '空间同步数据读取失败'); });
    return;
  }
  var d = vm.day;
  $('cardMoneyMain').innerHTML = '<h3>赚钱效应 · ' + esc(d.profitLevel || '-') + '</h3>' +
    d.profitBasis.map(function (r) { return '<p class="dim">' + esc(r) + '</p>'; }).join('') +
    '<p class="dim">昨日涨停溢价 ' + fmtPct(d.premiumPct) + ' · 晋级率 ' + (d.promotionRate != null ? Number(d.promotionRate).toFixed(1) + '%' : '-') + '</p>' +
    (d.mainlineNote ? '<h3 style="margin-top:10px">主线判断</h3><p>' + esc(d.mainlineNote) + '</p>' : '');
  function markRow(label, mk) {
    if (!mk) return '';
    return '<div class="srow"><span class="sname">' + label + '：' + esc(mk.name || '') + '</span><span class="scode">' + esc(mk.code || '') + '</span>' +
      '<span class="sextra">' + (mk.lbc ? mk.lbc + ' 连板' : '') + (mk.pct != null ? ' · <b class="' + pctCls(mk.pct) + '">' + fmtPct(mk.pct) + '</b>' : '') + '</span></div>' +
      (mk.note ? '<p class="dim">' + esc(mk.note) + '</p>' : '');
  }
  $('cardLeaders').innerHTML = '<h3>龙头与情绪标</h3>' +
    '<p class="dim">最高连板 ' + d.maxLb + ' 板：' + (d.leaderName ? esc(d.leaderName) + '（' + esc(d.leaderCode || '') + '）' : '-') + '</p>' +
    markRow('近端情绪标', d.nearMark) + markRow('中端情绪标', d.midMark) + markRow('远端情绪标', d.farMark);
  renderG20('cardG20');
}

function renderG20(id) {
  var el = $(id), vm = state.vm;
  if (!vm || !vm.watch) { el.innerHTML = '<h3>20 日涨幅前十</h3><div class="na">数据暂不可用（空间盯盘快照缺失）</div>'; return; }
  var list = vm.watch.gainers20 || [];
  if (!list.length) { el.innerHTML = '<h3>20 日涨幅前十</h3><div class="na">空间盯盘快照暂无 20 日榜数据</div>'; return; }
  el.innerHTML = '<h3>20 日涨幅前十（空间盯盘 · ' + esc(vm.watch.tradeDate || '') + '）</h3>' +
    '<p class="dim">原因与空间同口径：窗口内点名报道的最早点火消息为「主要消息导火索」，驱动标签只按报道依据标注，无依据不标。</p>' +
    list.map(function (g) {
      var head = '<div class="srow"><span class="sname">' + (g.rank || '') + '. ' + esc(g.name) + '</span><span class="scode">' + esc(g.code) + '</span>' +
        '<span class="sextra">20日 <b class="up">' + fmtPct(g.gain20) + '</b> · 今日 ' + fmtPct(g.pctToday) + ' · ' + fmtPrice(g.price) + ' 元 · ' + esc(g.sector || '') + '</span></div>';
      var body;
      if (g.reason) {
        var r = g.reason;
        var tags = (r.drivers || []).length ? r.drivers.map(function (x) { return '<span class="tag">' + esc(x) + '</span>'; }).join(' ') : '<span class="dim">未硬归类</span>';
        body = '<div class="g20reason"><div>主要消息导火索：' + esc(r.trigger || r.summary || '') + '</div>' +
          '<div class="dim">点火报道：' + (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title || '') + '</a>' : esc(r.title || '')) +
          '（' + esc(String(r.date || '').slice(0, 10)) + '）· 窗口内合格报道 ' + (r.reportCount != null ? r.reportCount : '-') + ' 篇</div>' +
          '<div>驱动归类：' + tags + '</div>' +
          (r.followUp ? '<div class="dim">后续：' + esc(typeof r.followUp === 'string' ? r.followUp : (r.followUp.title || '')) + '</div>' : '') +
          '</div>';
      } else {
        body = '<div class="g20reason dim">上涨原因：未找到公开报道的明确归因（不硬凑）</div>';
      }
      return head + body;
    }).join('');
}

/* ---------- 异动盯盘（空间 watch 快照） ---------- */
function mvField(g, keys) {
  for (var i = 0; i < keys.length; i++) { if (g[keys[i]] != null) return g[keys[i]]; }
  return null;
}
function renderMovers() {
  var vm = state.vm;
  function tbl(id, list, title) {
    var el = $(id);
    if (!vm || !vm.watch) { el.innerHTML = '<h3>' + title + '</h3><div class="na">数据暂不可用（空间盯盘快照缺失）</div>'; return; }
    if (!list || !list.length) {
      el.innerHTML = '<h3>' + title + '</h3><div class="na">空间盯盘快照暂无该榜数据（快照时间 ' + tstr(vm.watch.capturedAt) + '，竞价/未开盘时段为空属正常）</div>';
      return;
    }
    el.innerHTML = '<h3>' + title + '</h3>' + list.map(function (g) {
      var pct = mvField(g, ['pct', 'pctToday', 'zdp', 'changePct']);
      var price = mvField(g, ['price']);
      if (price == null && g.p != null) price = g.p / 1000;
      return '<div class="srow"><span class="sname">' + esc(g.name || g.n || '') + '</span><span class="scode">' + esc(g.code || g.c || '') + '</span>' +
        '<span class="sextra"><b class="' + pctCls(pct) + '">' + fmtPct(pct) + '</b> · ' + fmtPrice(price) + ' 元 · ' + esc(g.sector || g.hybk || '') + '</span></div>';
    }).join('');
  }
  tbl('cardMoversUp', vm && vm.watch ? vm.watch.gainers : null, '今日涨幅榜');
  tbl('cardMoversDown', vm && vm.watch ? vm.watch.losers : null, '今日跌幅榜');
  var s2 = $('cardStimulus2');
  if (!vm || !vm.watch) { s2.innerHTML = '<h3>消息刺激拉升</h3><div class="na">数据暂不可用（空间盯盘快照缺失）</div>'; }
  else s2.innerHTML = '<h3>消息刺激拉升（盯盘）</h3>' + stimulusHtml(vm.watch.stimulus);
  var n2 = $('cardNews2');
  if (!vm || !vm.watch) { n2.innerHTML = '<h3>7×24 快讯</h3><div class="na">数据暂不可用（空间盯盘快照缺失）</div>'; }
  else n2.innerHTML = '<h3>7×24 快讯（盯盘）</h3>' + newsHtml(vm.watch.news, 12);
}

/* ---------- 自选股盯盘（本地存储，交互与空间「我的盯盘股」一致；不与空间同步） ---------- */
var ULIST_HOSTS = ['push2delay.eastmoney.com', 'push2his.eastmoney.com', '7.push2.eastmoney.com', '48.push2.eastmoney.com',
'82.push2.eastmoney.com', '1.push2.eastmoney.com', '23.push2.eastmoney.com', 'push2.eastmoney.com'];
function fetchPush2(path) {
  function raceGroup(group) {
    return new Promise(function (resolve, reject) {
      var pending = group.length, settled = false, lastErr = null;
      var ctls = [];
      function fail(e) { lastErr = e; if (!settled && --pending === 0) reject(lastErr || new Error('group failed')); }
      group.forEach(function (host) {
        var ctl = new AbortController();
        ctls.push(ctl);
        var timer = setTimeout(function () { ctl.abort(); }, 6000);
        fetch('https://' + host + path, { signal: ctl.signal, referrerPolicy: 'no-referrer' }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (j) {
          clearTimeout(timer);
          if (settled) return;
          if (!j || j.rc !== 0 || !j.data) { fail(new Error('bad payload')); return; }
          settled = true;
          ctls.forEach(function (c) { try { c.abort(); } catch (e) {} });
          resolve(j);
        }, function (e) { clearTimeout(timer); fail(e); });
      });
    });
  }
  function tryGroup(gi) {
    if (gi * 4 >= ULIST_HOSTS.length) return Promise.reject(new Error('all mirrors failed'));
    return raceGroup(ULIST_HOSTS.slice(gi * 4, gi * 4 + 4)).catch(function () { return tryGroup(gi + 1); });
  }
  return tryGroup(0);
}
var WATCH_SUGGESTIONS = [
  { code: '600750', name: '华润江中' },
  { code: '002181', name: '粤传媒' },
  { code: '515230', name: '软件ETF国泰' }
];
function watchLoad() {
  try {
    var raw = localStorage.getItem('ss_watchlist');
    if (raw) { var arr = JSON.parse(raw); if (Array.isArray(arr)) return arr; }
  } catch (e) {}
  return [{ code: '600750', name: '华润江中' }];
}
function watchSave(list) {
  try { localStorage.setItem('ss_watchlist', JSON.stringify(list)); } catch (e) {}
}
function secidOf(code) { return (/^(6|9|5)/.test(code) ? '1.' : '0.') + code; }
function loadWatchQuotes() {
  var list = watchLoad();
  if (!list.length) { state.watchQuotes = {}; return Promise.resolve(); }
  var secids = list.map(function (w) { return secidOf(w.code); }).join(',');
  return fetchPush2('/api/qt/ulist.np/get?fltt=2&secids=' + secids + '&fields=f2,f3,f12,f14,f15,f16,f17,f18').then(function (j) {
    var by = {};
    (j.data.diff || []).forEach(function (q) { by[q.f12] = q; });
    state.watchQuotes = by;
    var changed = false;
    list.forEach(function (w) { if (by[w.code] && by[w.code].f14 && w.name !== by[w.code].f14) { w.name = by[w.code].f14; changed = true; } });
    if (changed) watchSave(list);
  }).catch(function () { state.watchQuotes = state.watchQuotes || {}; });
}
function renderWatchlist() {
  var el = $('cardWatchlist');
  if (!el) return;
  var list = watchLoad();
  var q = state.watchQuotes || {};
  var rows;
  if (!list.length) {
    rows = '<div class="na">还没有盯盘股。在下面输入 6 位代码添加，或点快捷添加你同花顺自选股里的三只。</div>';
  } else {
    rows = list.map(function (w) {
      var d = q[w.code];
      var head = '<div class="srow"><span class="sname">' + esc(w.name || w.code) + '</span><span class="scode">' + esc(w.code) + '</span>';
      if (d && d.f2 != null && d.f2 > 0) {
        head += '<span class="sextra">开 ' + Number(d.f17).toFixed(2) + ' · 高 ' + Number(d.f15).toFixed(2) + ' · 低 ' + Number(d.f16).toFixed(2) +
          ' &nbsp;<b class="' + pctCls(d.f3) + '">' + Number(d.f2).toFixed(2) + ' ' + fmtPct(d.f3) + '</b> ' +
          '<button class="delbtn" data-delwatch="' + esc(w.code) + '">移除</button></span></div>';
      } else {
        head += '<span class="sextra">' + (d ? '暂无行情（未开盘或停牌）' : '行情加载中…') +
          ' <button class="delbtn" data-delwatch="' + esc(w.code) + '">移除</button></span></div>';
      }
      return head;
    }).join('');
  }
  var sugg = WATCH_SUGGESTIONS.filter(function (s) { return !list.some(function (w) { return w.code === s.code; }); });
  el.innerHTML = '<h3>我的盯盘股</h3>' + rows +
    '<div class="watchadd"><input id="watchInput" maxlength="6" inputmode="numeric" placeholder="输入 6 位代码，如 600519"><button id="watchAddBtn">加入盯盘</button></div>' +
    (sugg.length ? '<p class="dim">快捷添加（同花顺自选）：' + sugg.map(function (s) {
      return '<a href="#" data-addwatch="' + s.code + '" style="color:var(--accent)">' + esc(s.name) + ' ' + s.code + '</a>';
    }).join(' · ') + '</p>' : '') +
    '<p class="dim">自选股保存在本浏览器本地，不跨设备同步，也不在与空间同步的范围内。</p>';
  var addBtn = $('watchAddBtn');
  if (addBtn) addBtn.addEventListener('click', addWatchFromInput);
  var inp = $('watchInput');
  if (inp) inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') addWatchFromInput(); });
  el.querySelectorAll('[data-delwatch]').forEach(function (b) {
    b.addEventListener('click', function () {
      watchSave(watchLoad().filter(function (w) { return w.code !== b.getAttribute('data-delwatch'); }));
      loadWatchQuotes().then(renderWatchlist);
    });
  });
  el.querySelectorAll('[data-addwatch]').forEach(function (lnk) {
    lnk.addEventListener('click', function (ev) {
      ev.preventDefault();
      var s = WATCH_SUGGESTIONS.filter(function (x) { return x.code === lnk.getAttribute('data-addwatch'); })[0];
      if (s) { var l = watchLoad(); l.push({ code: s.code, name: s.name }); watchSave(l); loadWatchQuotes().then(renderWatchlist); }
    });
  });
}
function addWatchFromInput() {
  var inp = $('watchInput');
  var code = (inp && inp.value || '').trim();
  if (!/^\d{6}$/.test(code)) { if (inp) { inp.value = ''; inp.placeholder = '没有查到这只股票，请确认 6 位代码是否正确'; } return; }
  var list = watchLoad();
  if (list.some(function (w) { return w.code === code; })) { inp.value = ''; return; }
  list.push({ code: code, name: code });
  watchSave(list);
  loadWatchQuotes().then(function () {
    var l2 = watchLoad();
    var has = state.watchQuotes && state.watchQuotes[code];
    if (!has) {
      watchSave(l2.filter(function (w) { return w.code !== code; }));
      renderWatchlist();
      var i2 = $('watchInput'); if (i2) i2.placeholder = '没有查到这只股票，请确认 6 位代码是否正确';
    } else {
      renderWatchlist();
    }
  });
}

/* ---------- 总渲染 ---------- */
function renderAll() {
  renderHeader();
  renderKpis();
  renderOverview();
  renderRisk();
  renderMoney();
  renderMovers();
  renderWatchlist();
  var vm = state.vm;
  if (vm) {
    var staleNote = '';
    if (vm.syncedAt) {
      var ageMin = (Date.now() - new Date(vm.syncedAt).getTime()) / 60000;
      var dow = new Date().getDay();
      if (dow >= 1 && dow <= 5 && ageMin > 20) staleNote = ' · <span style="color:var(--gold)">同步数据已 ' + Math.round(ageMin) + ' 分钟未更新，请以空间为准</span>';
    }
    $('footNote').innerHTML = '数据与 Muse「炒股情绪空间」同步 · 同步时间 ' + tstr(vm.syncedAt) +
      ' · 情绪数据日 ' + esc(vm.day.date) +
      (vm.watch ? ' · 盯盘快照 ' + tstr(vm.watch.capturedAt) + '（' + esc(vm.watch.tradeDate || '') + '）' : '') +
      ' · 竞价封单 ' + esc(vm.auction.date || '-') + '（' + vm.auction.seals.length + ' 档）' + staleNote;
  } else {
    $('footNote').textContent = '空间同步数据读取失败，正在自动重试…';
  }
}

/* 标签页切换 */
document.querySelectorAll('.tabbtn').forEach(function (btn) {
  btn.addEventListener('click', function () {
    document.querySelectorAll('.tabbtn').forEach(function (b) { b.classList.remove('active'); });
    document.querySelectorAll('.tabpage').forEach(function (p) { p.classList.remove('active'); });
    btn.classList.add('active');
    $('tab-' + btn.getAttribute('data-tab')).classList.add('active');
  });
});
$('refreshBtn').addEventListener('click', loadAll);

var countdown = 30, timer = null;
function startCountdown() {
  countdown = 30;
  if (timer) clearInterval(timer);
  timer = setInterval(function () {
    countdown--;
    if (countdown <= 0) { loadAll(); return; }
    $('cdText').textContent = countdown;
  }, 1000);
  $('cdText').textContent = countdown;
}

loadAll();
})();
