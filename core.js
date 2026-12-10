/* core.js — 纯计算逻辑（浏览器与 Node 离线测试共用），不依赖 DOM。
   口径与 Muse「炒股情绪空间」一致：k总六阶段情绪周期、赚钱/亏钱效应、
   主线四条件、20日涨幅原因（区间点火报道 + 四维驱动归类）。 */
(function (global) {
  'use strict';

  function fmtFbt(t) {
    if (!t && t !== 0) return '-';
    var s = String(t);
    while (s.length < 6) s = '0' + s;
    return s.slice(0, 2) + ':' + s.slice(2, 4);
  }

  function groupBy(arr, keyFn) {
    var m = {};
    arr.forEach(function (x) {
      var k = keyFn(x);
      if (!m[k]) m[k] = [];
      m[k].push(x);
    });
    return m;
  }

  /* 主分析：输入当日三池 + 指数 + 广度 + 昨日溢价 + 昨日跌停修复
     pools 元素字段与东方财富 push2ex 一致：c 代码 n 名称 p 价格(毫元) zdp 涨幅%
     lbc 连板数 fbt 首次封板时间 hybk 行业板块 fund 封板资金 amount 成交额 */
  function analyzeDay(inp) {
    var zt = inp.ztPool || [], dt = inp.dtPool || [], zb = inp.zbPool || [];
    var ztCount = inp.ztCount != null ? inp.ztCount : zt.length;
    var dtCount = inp.dtCount != null ? inp.dtCount : dt.length;
    var zbCount = inp.zbCount != null ? inp.zbCount : zb.length;
    var brokenRate = (ztCount + zbCount) > 0 ? zbCount / (ztCount + zbCount) : 0;

    var maxBoard = 0;
    zt.forEach(function (s) { if ((s.lbc || 1) > maxBoard) maxBoard = s.lbc || 1; });

    // 连板梯队（>=2板）
    var byLbc = groupBy(zt.filter(function (s) { return (s.lbc || 1) >= 2; }),
      function (s) { return s.lbc; });
    var ladder = Object.keys(byLbc).map(Number).sort(function (a, b) { return b - a; })
      .map(function (b) {
        return { boards: b, stocks: byLbc[b].map(function (s) { return { code: s.c, name: s.n, sector: s.hybk || '' }; }) };
      });

    // 最高板个股
    var leaders = zt.filter(function (s) { return (s.lbc || 1) === maxBoard && maxBoard > 0; })
      .map(function (s) { return { code: s.c, name: s.n, sector: s.hybk || '', boards: s.lbc }; });

    // 最早涨停（按首次封板时间）
    var earliest = zt.slice().sort(function (a, b) { return (a.fbt || 999999) - (b.fbt || 999999); })
      .slice(0, 8).map(function (s) {
        return { code: s.c, name: s.n, sector: s.hybk || '', boards: s.lbc || 1, time: fmtFbt(s.fbt) };
      });

    // 板块涨停分布
    var bySector = groupBy(zt, function (s) { return s.hybk || '其他'; });
    var sectors = Object.keys(bySector).map(function (k) {
      var arr = bySector[k];
      var mb = 0; arr.forEach(function (s) { if ((s.lbc || 1) > mb) mb = s.lbc || 1; });
      var leader = arr.filter(function (s) { return (s.lbc || 1) === mb; })[0];
      return { sector: k, count: arr.length, maxBoard: mb, leaderName: leader ? leader.n : '', leaderCode: leader ? leader.c : '' };
    }).sort(function (a, b) { return b.count - a.count || b.maxBoard - a.maxBoard; });

    // 广度
    var up = inp.breadth ? inp.breadth.up : null;
    var down = inp.breadth ? inp.breadth.down : null;
    var upRatio = (up != null && down != null && (up + down) > 0) ? up / (up + down) : null;

    // 指数共振：上证/沪深300 不跌，或上涨家数占优
    var shPct = inp.indices && inp.indices.sh ? inp.indices.sh.pct : null;
    var hsPct = inp.indices && inp.indices.hs300 ? inp.indices.hs300.pct : null;
    var resonance = (shPct != null && shPct >= 0) || (hsPct != null && hsPct >= 0) ||
      (upRatio != null && upRatio >= 0.5);

    // 主线四条件（对涨停最集中的板块逐项核对）
    var top = sectors[0] || null;
    var mainline = null;
    if (top) {
      var share = ztCount > 0 ? top.count / ztCount : 0;
      var checks = {
        sectorCount: top.count >= 5,
        share: share >= 0.25,
        leader: top.maxBoard >= 2,
        resonance: !!resonance
      };
      mainline = {
        sector: top.sector, count: top.count, share: share,
        maxBoard: top.maxBoard, leaderName: top.leaderName, leaderCode: top.leaderCode,
        checks: checks,
        triggered: checks.sectorCount && checks.share && checks.leader && checks.resonance
      };
    }

    var prem = (inp.premium != null && isFinite(inp.premium)) ? inp.premium : null;

    // 六阶段情绪周期（规则判定，顺序敏感）
    var stage, stageReasons = [];
    if (dtCount >= 40 || (dtCount > ztCount && brokenRate >= 0.35) ||
        (prem != null && prem <= -2 && dtCount >= ztCount)) {
      stage = '退潮';
      stageReasons.push('跌停 ' + dtCount + ' 家' + (dtCount > ztCount ? '，多于涨停 ' + ztCount + ' 家' : ''));
      if (brokenRate >= 0.35) stageReasons.push('炸板率 ' + Math.round(brokenRate * 100) + '%');
      if (prem != null && prem <= -2) stageReasons.push('昨日涨停今日平均 ' + prem.toFixed(2) + '%，接力资金被套');
    } else if (ztCount >= 100 && maxBoard >= 6 && brokenRate < 0.25) {
      stage = '高潮';
      stageReasons.push('涨停 ' + ztCount + ' 家，最高 ' + maxBoard + ' 板，炸板率仅 ' + Math.round(brokenRate * 100) + '%');
    } else if (ztCount >= 70 && dtCount <= 15 && (prem == null || prem > 0)) {
      stage = '主升';
      stageReasons.push('涨停 ' + ztCount + ' 家，跌停仅 ' + dtCount + ' 家');
      if (prem != null) stageReasons.push('昨日涨停溢价 ' + prem.toFixed(2) + '%');
    } else if (ztCount <= 25 && maxBoard <= 3 && upRatio != null && upRatio < 0.35) {
      stage = '冰点';
      stageReasons.push('涨停仅 ' + ztCount + ' 家，最高 ' + maxBoard + ' 板，上涨占比 ' + Math.round(upRatio * 100) + '%');
    } else if (prem != null && prem > 0.5 && dtCount <= 20) {
      stage = '修复';
      stageReasons.push('昨日涨停今日平均 +' + prem.toFixed(2) + '%，跌停收敛至 ' + dtCount + ' 家');
    } else {
      stage = '混沌';
      stageReasons.push('指标未给出一致方向：涨停 ' + ztCount + ' / 跌停 ' + dtCount + '，最高 ' + maxBoard + ' 板，轮动与分化为主');
    }

    // 赚钱效应（0-100）
    var mScore = 30;
    if (prem != null) mScore += Math.max(-30, Math.min(30, prem * 10));
    mScore += Math.min(20, ztCount / 5);
    if (upRatio != null) mScore += upRatio * 20 - 10;
    mScore -= brokenRate * 20;
    mScore = Math.max(0, Math.min(100, Math.round(mScore)));
    var moneyLabel = mScore >= 65 ? '强' : (mScore >= 40 ? '中' : '弱');

    // 亏钱效应（0-100）
    var lScore = Math.min(50, dtCount * 50 / 57);
    var rep = inp.dtRepair || null;
    if (rep && rep.avgPct != null) lScore += Math.max(0, Math.min(25, -rep.avgPct * 3));
    if (rep && rep.total > 0) lScore += (rep.stillCount / rep.total) * 25;
    lScore = Math.max(0, Math.min(100, Math.round(lScore)));
    var lossLabel;
    if (rep && rep.avgPct != null && rep.avgPct > -3 && rep.total > 0 && (rep.stillCount / rep.total) < 0.3 && dtCount <= 20) {
      lossLabel = '修复中';
    } else {
      lossLabel = lScore >= 60 ? '强' : (lScore >= 35 ? '中' : '弱');
    }

    return {
      ztCount: ztCount, dtCount: dtCount, zbCount: zbCount,
      brokenRate: brokenRate, maxBoard: maxBoard,
      ladder: ladder, leaders: leaders, earliest: earliest,
      sectors: sectors, mainline: mainline,
      upRatio: upRatio, premium: prem,
      stage: stage, stageReasons: stageReasons,
      moneyEffect: { score: mScore, label: moneyLabel },
      lossEffect: { score: lScore, label: lossLabel },
      dtRepair: rep
    };
  }

  /* 20 日涨幅原因：窗口内合格报道（标题或正文点名该股且含「消息面」归因）
     取最早一篇为主要消息导火索；驱动归类只按报道文本关键词命中标注。 */
  var DRIVER_RULES = {
    '政策推动': ['政策', '国务院', '发改委', '工信部', '国资委', '证监会', '财政部', '央行', '补贴', '规划', '试点', '新规', '指导意见', '监管层', '部委'],
    '外部驱动': ['海外', '美国', '美股', '英伟达', '特朗普', '关税', '出口管制', '国际', '全球', '地缘', '美联储', '欧洲', '日韩', '台积电', '苹果公司'],
    '行业变化': ['行业', '题材', '概念', '板块', '需求', '涨价', '景气', '供需', '赛道', '国产替代', '技术突破', '商用', '发布', '上线', '量产', '订单暴增'],
    '业绩预期': ['业绩', '净利润', '订单', '合同', '重组', '收购', '预增', '营收', '中标', '扭亏', '增持', '回购', '分红', '股权转让', '控制人']
  };

  function classifyDrivers(texts) {
    var joined = (texts || []).join(' ');
    var out = [];
    Object.keys(DRIVER_RULES).forEach(function (cat) {
      var hit = DRIVER_RULES[cat].some(function (kw) { return joined.indexOf(kw) >= 0; });
      if (hit) out.push(cat);
    });
    return out;
  }

  /* articles: [{date:'YYYY-MM-DD HH:mm:ss', title, content, url, media}]
     返回 null 表示窗口内无合格报道。 */
  function resolveGainerReason(stockName, articles, windowStart) {
    var qualified = (articles || []).filter(function (a) {
      if (!a || !a.date) return false;
      var d = a.date.slice(0, 10);
      if (windowStart && d < windowStart) return false;
      var text = (a.title || '') + ' ' + (a.content || '');
      return text.indexOf(stockName) >= 0 && text.indexOf('消息面') >= 0;
    });
    if (!qualified.length) return null;
    qualified.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var first = qualified[0];
    var triggerText = (first.content || first.title || '').replace(/<[^>]+>/g, '');
    var m = triggerText.match(/消息面上[^。]*。?/);
    var trigger = m ? m[0] : triggerText.slice(0, 90);
    var drivers = classifyDrivers(qualified.map(function (a) {
      return (a.title || '') + ' ' + (a.content || '');
    }));
    return {
      trigger: trigger,
      triggerDate: first.date.slice(0, 10),
      triggerTitle: (first.title || '').replace(/<[^>]+>/g, ''),
      triggerUrl: first.url || '',
      media: first.media || '',
      reportCount: qualified.length,
      drivers: drivers
    };
  }

  /* 消息刺激拉升：快讯标题点名当日涨停股，且标题/摘要带异动语义、摘要含消息面归因 */
  function matchStimulus(newsList, ztPool) {
    var byName = {};
    (ztPool || []).forEach(function (s) { byName[s.n] = s; });
    var out = [];
    (newsList || []).forEach(function (n) {
      var title = n.title || '';
      var summary = n.summary || n.content || '';
      var hitName = null;
      Object.keys(byName).forEach(function (name) {
        if (!hitName && name.length >= 2 && title.indexOf(name) >= 0) hitName = name;
      });
      if (!hitName) return;
      if (!/(涨停|拉升|异动|走强|大涨)/.test(title)) return;
      if (summary.indexOf('消息面') < 0 && title.indexOf('消息面') < 0) return;
      var s = byName[hitName];
      var mm = summary.match(/消息面上[^。]*。?/);
      out.push({
        code: s.c, name: s.n, boards: s.lbc || 1, zdp: s.zdp,
        title: title, time: n.showTime || n.time || '',
        stimulus: mm ? mm[0] : summary.slice(0, 90)
      });
    });
    return out.slice(0, 10);
  }

  /* 竞价封单（与空间同口径）：
     - 09:15–09:24 竞价中：竞价盘口买一队列。数据通道为腾讯行情 qt.gtimg.cn
       （脚本方式加载，浏览器可达；东方财富 stock/get 经其实测不返回五档字段、
       新浪 hq 按 Referer 拦截，浏览器端均不可用）。字段下标（~ 分隔）：
       买一价 [9] / 买一量 [10]（手） / 卖一价 [19] / 卖一量 [20] / 涨停价 [47]，
       行情时间 [30]（YYYYMMDDHHMMSS）。
       卖盘为空且买一价达到涨停价 → 封单额 = 买一量 × 100 × 买一价。
     - 09:25 撮合后：涨停池条目的 fund 字段即封板资金（元）。 */
  function parseTencentQuote(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    var f = raw.split('~');
    if (f.length < 48) return null;
    var code = f[2] || '';
    if (!/^\d{6}$/.test(code)) return null;
    function num(i) { var v = parseFloat(f[i]); return isFinite(v) ? v : null; }
    var dt = f[30] || '';
    return {
      code: code, name: f[1] || '', price: num(3),
      bidPrice: num(9), bidVol: num(10), bid2Price: num(11), bid2Vol: num(12),
      askPrice: num(19), askVol: num(20), ask2Price: num(21), ask2Vol: num(22),
      limitPrice: num(47),
      quoteDate: /^\d{8}/.test(dt) ? dt.slice(0, 4) + '-' + dt.slice(4, 6) + '-' + dt.slice(6, 8) : null
    };
  }
  function sealFromBook(q) {
    if (!q) return null;
    var askEmpty = (q.askVol == null || q.askVol === 0) && (q.askPrice == null || q.askPrice === 0);
    if (!askEmpty) return null;
    if (q.bidPrice == null || q.limitPrice == null || q.bidVol == null) return null;
    if (!(q.bidVol > 0)) return null;
    if (q.bidPrice < q.limitPrice - 0.001) return null;
    return q.bidVol * 100 * q.bidPrice;
  }
  /* 竞价口径封单（2026-12-09 早盘实测校准）：竞价时段腾讯串一档买卖同价
     同量、是虚拟匹配量；二档价为 0 时其量为该侧未匹配量。指示价 [3] 等于
     涨停价 [47] 时，涨停价买单队列（手）= 买一量 + 买二未匹配量，
     封单额 = 队列 × 100 × 涨停价；不要求卖盘为空（竞价镜像）。
     校准：西安饮食 09:23 (23792+205754) 手 × 7.55 = 1.733 亿，
     09:25 涨停池 fund = 1.702 亿（误差 1.8%）。盘中二档为真实价位，
     未匹配量项自动为 0，退化为买一队列。 */
  function sealFromAuctionBook(q) {
    if (!q) return null;
    if (q.price == null || q.limitPrice == null || q.bidVol == null) return null;
    if (!(q.limitPrice > 0)) return null;
    var tol = q.limitPrice * 0.003 + 0.011;
    if (Math.abs(q.price - q.limitPrice) > tol) return null;
    var unmatched = (q.bid2Price === 0 && q.bid2Vol != null && q.bid2Vol > 0) ? q.bid2Vol : 0;
    var queue = q.bidVol + unmatched;
    if (!(queue > 0)) return null;
    return queue * 100 * q.limitPrice;
  }

  function sealFromPool(s) {
    return (s && s.fund != null && isFinite(s.fund)) ? s.fund : null;
  }

  var AUCTION_SEAL_MIN = 1e8;

  /* 汇总：list=[{code,name,sector,boards,seal(元)}]
     筛 seal>=minSeal（默认 1 亿），按封单额降序，合计 + 板块分布（按家数降序）。 */
  function analyzeAuctionSeals(list, minSeal) {
    var min = (minSeal != null) ? minSeal : AUCTION_SEAL_MIN;
    var picked = (list || []).filter(function (s) { return s && s.seal != null && isFinite(s.seal) && s.seal >= min; })
      .slice().sort(function (a, b) { return b.seal - a.seal; });
    var total = picked.reduce(function (a, s) { return a + s.seal; }, 0);
    var bySector = groupBy(picked, function (s) { return s.sector || '其他'; });
    var sectors = Object.keys(bySector).map(function (k) {
      var arr = bySector[k];
      return {
        sector: k, count: arr.length,
        share: picked.length ? arr.length / picked.length : 0,
        totalSeal: arr.reduce(function (a, s) { return a + s.seal; }, 0)
      };
    }).sort(function (a, b) { return b.count - a.count || b.totalSeal - a.totalSeal; });
    return { list: picked, totalSeal: total, sectors: sectors, topSector: sectors[0] || null };
  }

  /* ---------- 空间数据 → 页面视图模型 ----------
     网站自 2026-12-10 起不再自行拉行情计算，改为渲染 Muse「炒股情绪空间」
     导出的 data.json（export_data.py 从空间 getState 生成），保证与空间一模一样。
     这里只做字段整理与简单算术（占比/炸板率/成交额合计），不做任何重新判定：
     阶段、效应、风险标记、推演、原因等结论全部直接取空间已存的结论字段。 */
  function buildViewModel(data) {
    if (!data || !data.day) return null;
    var day = data.day;
    var a = day.analysis || {};
    var zt = day.ztCount || 0, zb = day.zbCount || 0;
    var up = day.upCount, down = day.downCount;
    var idx = (day.indices || []).map(function (q) {
      return { name: q.name, price: q.price, pct: q.pct, amountYi: q.amountYi };
    });
    var amountTotal = null;
    idx.forEach(function (q) {
      if ((q.name === '上证指数' || q.name === '深证成指') && q.amountYi != null) {
        amountTotal = (amountTotal || 0) + q.amountYi;
      }
    });
    var flags = a.riskFlags || [];
    var vmDay = {
      date: day.date,
      stage: day.userStage || day.suggestedStage || '-',
      cycleLabel: a.cycleLabel || null,
      ztCount: zt, dtCount: day.dtCount || 0, zbCount: zb,
      brokenRatePct: (zt + zb) > 0 ? Math.round(zb / (zt + zb) * 100) : null,
      maxLb: day.maxLb || 0,
      leaderName: day.leaderName || null, leaderCode: day.leaderCode || null, leaderLb: day.leaderLb || null,
      premiumPct: day.premiumPct != null ? day.premiumPct : null,
      promotionRate: day.promotionRate != null ? day.promotionRate : null,
      upCount: up, downCount: down,
      upRatioPct: (up != null && down != null && (up + down) > 0) ? Math.round(up / (up + down) * 100) : null,
      indices: idx, amountTotalYi: amountTotal,
      suggestionBasis: day.suggestionBasis || [],
      profitLevel: a.profitLevel || null, profitBasis: a.profitBasis || [],
      lossLevel: a.lossLevel || null, lossBasis: a.lossBasis || [],
      capitalGuess: a.capitalGuess || null, capitalBasis: a.capitalBasis || [],
      mainlineNote: a.mainlineNote || day.mainlineNote || null,
      predictionText: a.predictionText || null, predictionBasis: a.predictionBasis || [],
      watchPoints: a.watchPoints || [],
      riskFlags: flags,
      riskHitCount: flags.filter(function (f) { return f.hit; }).length,
      dtRepair: a.dtRepair || null,
      nearMark: a.nearMark || null, midMark: a.midMark || null, farMark: a.farMark || null,
      ladder: (day.ladder || []).slice().sort(function (x, y) { return y.boards - x.boards; }),
      sectors: day.sectors || [],
      earliest: day.earliest || [],
      stimulus: day.stimulus || [],
      news: day.news || []
    };
    var w = data.watch || null;
    var vmWatch = null;
    if (w) {
      vmWatch = {
        capturedAt: w.capturedAt || null, tradeDate: w.tradeDate || null,
        ztCount: w.ztCount, dtCount: w.dtCount, zbCount: w.zbCount,
        upCount: w.upCount, downCount: w.downCount,
        indices: w.indices || [], earliest: w.earliest || [],
        gainers: w.gainers || [], losers: w.losers || [],
        gainers20: w.gainers20 || [], sectors: w.sectors || [],
        stimulus: w.stimulus || [], news: w.news || [],
        mainline: w.mainline || null
      };
    }
    return {
      syncedAt: data.syncedAt || null,
      day: vmDay,
      watch: vmWatch,
      auction: { date: data.auctionDate || null, seals: data.auctionSeals || [] },
      review: data.review || null
    };
  }

  var api = {
    fmtFbt: fmtFbt, analyzeDay: analyzeDay, buildViewModel: buildViewModel,
    classifyDrivers: classifyDrivers, resolveGainerReason: resolveGainerReason,
    matchStimulus: matchStimulus, DRIVER_RULES: DRIVER_RULES,
    sealFromBook: sealFromBook, sealFromAuctionBook: sealFromAuctionBook, sealFromPool: sealFromPool, parseTencentQuote: parseTencentQuote,
    analyzeAuctionSeals: analyzeAuctionSeals, AUCTION_SEAL_MIN: AUCTION_SEAL_MIN
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SentimentCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
