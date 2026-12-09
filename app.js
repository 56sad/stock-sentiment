/* app.js — 浏览器端：直拉东方财富公开接口，现拉现算，渲染四个标签页（只保留看盘内容）。
任一接口失败时对应卡片显示「数据暂不可用」，不编造数字。 */
(function () {
'use strict';
var C = window.SentimentCore;
var UT = '7eea3edcaed734bea9cbfc24409ed989';
/* push2 单个节点经常 502 / 空响应，多备节点并整轮重试（见 fetchPush2） */
var MIRRORS = ['82.push2.eastmoney.com', '1.push2.eastmoney.com', '23.push2.eastmoney.com', '7.push2.eastmoney.com',
'48.push2.eastmoney.com', '63.push2.eastmoney.com', '16.push2.eastmoney.com', '84.push2.eastmoney.com',
'push2delay.eastmoney.com', 'push2.eastmoney.com'];
var state = { loading: false, dataDate: null, analysis: null, indices: null, amountTotal: null,
stimulus: [], news: [], gainers20: [], moversUp: [], moversDown: [], errors: {}, prevMaxBoard: null, report: '',
auction: null, auctionPhase: 'off', auctionSource: '', auctionAt: null, stale: {}, moversSource: null};

function $(id) { return document.getElementById(id);}
function esc(s) { return String(s == null? '': s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];});}
function pctCls(v) { return v == null? '': (v > 0? 'up': (v < 0? 'down': ''));}
function fmtPct(v, digits) { if (v == null ||!isFinite(v)) return '-'; return (v > 0? '+': '') + Number(v).toFixed(digits == null? 2: digits) + '%';}
function fmtYi(yuan) { if (yuan == null ||!isFinite(yuan)) return '-'; return (yuan / 1e8).toFixed(0) + ' 亿';}
/* 数据不可用时必须保留卡片标题，并写明原因类别，不许只剩一句无标题提示 */
function unavailable(cardId, title, note) {
var el = $(cardId);
if (el) el.innerHTML = (title? '<h3>' + esc(title) + '</h3>': '') +
'<div class="na">数据暂不可用' + (note? '（' + esc(note) + '）': '') + '</div>';
}

function fetchText(url, timeoutMs) {
return new Promise(function (resolve, reject) {
var ctl = new AbortController();
var t = setTimeout(function () { ctl.abort();}, timeoutMs || 12000);
/* referrerPolicy: 'no-referrer' 是关键：np-weblist 等接口会按 Referer 拦截
   非东方财富来源（带 github.io 的 Referer 会返回 HTML 验证页而非 JSON），
   不带 Referer 时正常返回。template.html 里另有 meta referrer 兜底。 */
fetch(url, { signal: ctl.signal, referrerPolicy: 'no-referrer'}).then(function (r) {
clearTimeout(t);
if (!r.ok) throw new Error('HTTP ' + r.status);
return r.text();
}).then(resolve, reject);
});
}
function fetchJSON(url, timeoutMs) {
return fetchText(url, timeoutMs).then(function (t) { return JSON.parse(t);});
}
/* push2 系列接口的失败模式（2026-12-07 实测定位）：所有 push2 镜像与 push2his 同属
   东方财富网关集群，存在按源 IP 的限流与集群性 502——请求越密集失败率越高
   （连续压测时成功率可从约 1/2 恶化到 0/6）。旧逻辑 14 次「串行」重试 × 多个端点
   + 每分钟整轮刷新，等于自己制造重试风暴、持续触发限流，榜单会长时间全挂；
   而涨停池（push2ex）、快讯（np-weblist）是不同集群，不受影响。
   新策略：并行竞速——每组 4 个节点同时请求，第一个返回合法数据的胜出并中止其余，
   最多 2 组共 8 次尝试，单次超时 6 秒。成功时只产生个位数请求，最坏耗时约 12 秒。
   push2his 与 push2 镜像混编（不同 svr 集群段）；push2delay 对 clist 实测 502，
   只放进 ulist 的节点池。 */
var CLIST_HOSTS = ['7.push2.eastmoney.com', 'push2his.eastmoney.com', '48.push2.eastmoney.com', '82.push2.eastmoney.com',
'1.push2.eastmoney.com', '23.push2.eastmoney.com', '84.push2.eastmoney.com', 'push2.eastmoney.com'];
var ULIST_HOSTS = ['push2delay.eastmoney.com', 'push2his.eastmoney.com', '7.push2.eastmoney.com', '48.push2.eastmoney.com',
'82.push2.eastmoney.com', '1.push2.eastmoney.com', '23.push2.eastmoney.com', 'push2.eastmoney.com'];
function fetchPush2(path) {
var hosts = path.indexOf('clist') >= 0? CLIST_HOSTS: ULIST_HOSTS;
function raceGroup(group) {
return new Promise(function (resolve, reject) {
var pending = group.length, settled = false, lastErr = null;
var ctls = [];
function fail(e) {
lastErr = e;
if (!settled && --pending === 0) reject(lastErr || new Error('group failed'));
}
group.forEach(function (host) {
var ctl = new AbortController();
ctls.push(ctl);
var timer = setTimeout(function () { ctl.abort();}, 6000);
fetch('https://' + host + path, { signal: ctl.signal, referrerPolicy: 'no-referrer'}).then(function (r) {
if (!r.ok) throw new Error('HTTP ' + r.status);
return r.json();
}).then(function (j) {
clearTimeout(timer);
if (settled) return;
if (!j || j.rc!== 0 ||!j.data) { fail(new Error('bad payload')); return;}
settled = true;
ctls.forEach(function (c) { try { c.abort();} catch (e) {}});
resolve(j);
}, function (e) { clearTimeout(timer); fail(e);});
});
});
}
function tryGroup(gi) {
if (gi * 4 >= hosts.length) return Promise.reject(new Error('all mirrors failed'));
return raceGroup(hosts.slice(gi * 4, gi * 4 + 4)).catch(function () { return tryGroup(gi + 1);});
}
return tryGroup(0);
}

/* 最近一次成功结果的本地缓存：当轮请求失败时回退展示并标注时间，
   只有首次访问且无缓存时才显示「数据暂不可用」。 */
function cacheSave(key, data) {
try { localStorage.setItem('ss_cache_' + key, JSON.stringify({ t: Date.now(), data: data}));} catch (e) {}
}
function cacheLoad(key) {
try {
var raw = localStorage.getItem('ss_cache_' + key);
if (!raw) return null;
var obj = JSON.parse(raw);
return (obj && obj.data != null)? obj: null;
} catch (e) { return null;}
}
function hhmm(t) {
var d = new Date(t);
return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* 排序字段按池种区分：跌停池没有 fbt 字段，用 sort=fbt 会返回 tc 正常但 pool 为空
   （风险页「有跌停家数却无明细」的根因），跌停池改用 fba（封单额）排序。 */
var POOL_SORT = { ZT: 'fbt:asc', ZB: 'fbt:asc', DT: 'fba:desc'};
function poolUrl(kind, date) {
var u = 'https://push2ex.eastmoney.com/getTopic' + kind + 'Pool?ut=' + UT +
'&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=' + (POOL_SORT[kind] || 'fbt:asc');
if (date) u += '&date=' + date;
return u;
}
function fetchPool(kind, date) {
return fetchJSON(poolUrl(kind, date), 12000).then(function (j) {
if (!j ||!j.data) throw new Error('pool bad payload');
return j.data;
});
}

function ymd(d) {
return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
}
function ymdToDate(s) { return new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));}
function dispDate(s) { return s? (s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8)): '-';}

/* 批量行情：codes=[{c, m}] 返回 {code: f3} */
function fetchQuotes(items) {
if (!items.length) return Promise.resolve({});
var out = {};
var chunks = [];
for (var i = 0; i < items.length; i += 60) chunks.push(items.slice(i, i + 60));
return chunks.reduce(function (p, chunk) {
return p.then(function () {
var secids = chunk.map(function (s) { return (s.m === 1? '1.': '0.') + s.c;}).join(',');
function quoteOnce() {
return fetchPush2('/api/qt/ulist.np/get?fltt=2&secids=' + secids + '&fields=f2,f3,f12').then(function (j) {
(j.data.diff || []).forEach(function (q) { out[q.f12] = q.f3;});
});
}
/* fetchPush2 内部已是多节点并行竞速，这里不再整批重试，避免叠加请求量触发限流；
   单批失败不阻断，溢价算不出时由 loadAll 的本地缓存兜底。 */
return quoteOnce().catch(function () { /* 单批失败不阻断 */});
});
}, Promise.resolve()).then(function () { return out;});
}

function findPrevTradingDay(dataDateStr) {
var base = ymdToDate(dataDateStr);
var step = 1;
function attempt() {
if (step > 7) return Promise.resolve(null);
var d = new Date(base); d.setDate(d.getDate() - step); step++;
var ds = ymd(d);
return fetchPool('ZT', ds).then(function (data) {
if (data && data.tc > 0 && data.pool && data.pool.length) return { date: ds, zt: data};
return attempt();
}).catch(function () { return attempt();});
}
return attempt();
}


/* 涨停池接口必须带 date 参数（不带会返回 rc=102 空数据）：
   从今天起逐日回退，找到最近一个有数据的交易日，天然实现非交易时段回退。 */
function resolveLatestPools() {
var todayStr = ymd(new Date());
var tries = 0;
function attempt() {
var d = new Date(); d.setDate(d.getDate() - tries); tries++;
var ds = ymd(d);
return Promise.all([fetchPool('ZT', ds), fetchPool('DT', ds), fetchPool('ZB', ds)]).then(function (r) {
if (!r[0] || r[0].tc == null) throw new Error('no data');
if (r[0].tc === 0 && ds !== todayStr) throw new Error('non trading day');
state.dataDate = ds;
state.dtPoolCache = r[1].pool || [];
return r;
}).catch(function (e) {
if (tries > 7) throw e;
return attempt();
});
}
return attempt();
}

function loadIndices() {
return fetchPush2('/api/qt/ulist.np/get?fltt=2&secids=1.000001,1.000300,0.399001,0.399006&fields=f2,f3,f6,f12,f14,f104,f105,f106')
.then(function (j) {
var by = {};
(j.data.diff || []).forEach(function (q) { by[q.f12] = q;});
var sh = by['000001'], hs = by['000300'], sz = by['399001'], cy = by['399006'];
state.indices = [
{ name: '上证指数', price: sh && sh.f2, pct: sh && sh.f3},
{ name: '沪深300', price: hs && hs.f2, pct: hs && hs.f3},
{ name: '深证成指', price: sz && sz.f2, pct: sz && sz.f3},
{ name: '创业板指', price: cy && cy.f2, pct: cy && cy.f3}
];
state.amountTotal = (sh && sz)? (sh.f6 || 0) + (sz.f6 || 0): null;
var up = (sh? sh.f104 || 0: 0) + (sz? sz.f104 || 0: 0);
var down = (sh? sh.f105 || 0: 0) + (sz? sz.f105 || 0: 0);
return { sh: { pct: sh && sh.f3}, hs300: { pct: hs && hs.f3}, breadth: { up: up, down: down}};
});
}

function loadFastNews() {
/* 每页 200 条并按 sortEnd 游标多翻一页：50 条只够覆盖最近约半小时，
   上午的消息刺激条目到午后就会被挤出列表（消息刺激卡片为空的另一个原因）。 */
function page(sortEnd) {
var url = 'https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=200&sortEnd=' +
(sortEnd || '') + '&req_trace=' + Date.now();
return fetchJSON(url, 12000).then(function (j) {
if (!j ||!j.data ||!j.data.fastNewsList) throw new Error('news bad payload');
return j.data;
});
}
return page('').then(function (d1) {
var list = d1.fastNewsList || [];
if (list.length >= 200 && d1.sortEnd) {
return page(d1.sortEnd).then(function (d2) {
var seen = {};
list.forEach(function (x) { seen[(x.code || '') + '|' + (x.title || '')] = 1;});
(d2.fastNewsList || []).forEach(function (x) {
if (!seen[(x.code || '') + '|' + (x.title || '')]) list.push(x);
});
return list;
}).catch(function () { return list;});
}
return list;
});
}

function loadClist(fid, pz, po) {
var path = '/api/qt/clist/get?pn=1&pz=' + pz + '&po=' + po + '&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=' + fid +
'&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f2,f3,f12,f14,f100,f110';
return fetchPush2(path).then(function (j) { return j.data.diff || [];});
}

/* 今日涨/跌幅榜的独立备用源：新浪行情中心（与东方财富完全独立的基础设施，
   实测带 Origin 跨域可用、返回 Access-Control-Allow-Origin: *，连续压测 6/6 成功）。
   东方财富 clist 全挂时自动切换；新浪该接口没有行业字段，f100 留空。
   返回 JSON 中文名为 \uXXXX 转义，JSON.parse 后即正常文本。 */
function loadSinaMovers(po) {
var asc = po === 1? 0: 1;
var url = 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=10&sort=changepercent&asc=' +
asc + '&node=hs_a&_s_r_a=page';
return fetchText(url, 10000).then(function (t) {
var arr = JSON.parse(t);
if (!Array.isArray(arr) ||!arr.length) throw new Error('sina bad payload');
return arr.map(function (x) {
return { f2: parseFloat(x.trade), f3: x.changepercent, f12: x.code, f14: x.name, f100: ''};
});
});
}

/* 异动榜取数链：东方财富竞速 → 新浪备用源 → 本地缓存（标注 stale），全失败才返回 null */
function loadMovers(po, cacheKey, staleKey) {
return loadClist('f3', 10, po).then(function (d) { cacheSave(cacheKey, d); return d;}).catch(function () {
return loadSinaMovers(po).then(function (d) {
state.moversSource = 'sina';
cacheSave(cacheKey, d);
return d;
}).catch(function () {
var c = cacheLoad(cacheKey);
if (c && Array.isArray(c.data) && c.data.length) { state.stale[staleKey] = c.t; return c.data;}
return null;
});
});
}

/* 资讯检索（JSONP 以文本方式取回后剥壳解析），按股票名搜窗口内报道。
   必须用 searchScope:'title'（标题点名该股，与空间侧硬门槛一致）：
   default 全文检索会被海量盘后综述淹没，点火的异动报道根本进不了候选集，
   且综述摘要里没有「消息面上」归因句，原因会大面积解析为空。取前 2 页合并。 */
function searchArticles(keyword) {
function onePage(pageIndex) {
var param = { uid: '', keyword: keyword, type: ['cmsArticleWebOld'], client: 'web', clientType: 'WWW', clientVersion: 'curr',
param: { cmsArticleWebOld: { searchScope: 'title', sort: 'default', pageIndex: pageIndex, pageSize: 50}}};
var url = 'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' + encodeURIComponent(JSON.stringify(param));
return fetchText(url, 12000).then(function (t) {
var i = t.indexOf('('), k = t.lastIndexOf(')');
if (i < 0 || k < 0) throw new Error('jsonp bad');
var j = JSON.parse(t.slice(i + 1, k));
return (j.result && j.result.cmsArticleWebOld) || [];
});
}
return Promise.all([onePage(1), onePage(2).catch(function () { return [];})]).then(function (rs) {
var seen = {}, out = [];
rs[0].concat(rs[1]).forEach(function (a) {
var key = (a.code || '') + '|' + (a.title || '');
if (seen[key]) return;
seen[key] = 1;
out.push({ date: a.date, title: (a.title || '').replace(/<[^>]+>/g, ''), content: (a.content || '').replace(/<[^>]+>/g, ''), url: a.url, media: a.mediaName || ''});
});
return out;
});
}

/* 竞价封单时段判定：交易日（周一至周五）09:15–09:24 为竞价中（盘口买一队列口径），
   09:25 这一分钟为撮合后（涨停池封板资金口径），其余时间不计算。 */
function auctionPhase(now) {
now = now || new Date();
var day = now.getDay();
if (day === 0 || day === 6) return 'off';
var mins = now.getHours() * 60 + now.getMinutes();
if (mins >= 555 && mins < 565) return 'book';
if (mins >= 565 && mins < 566) return 'pool';
return 'off';
}

/* 竞价盘口数据通道：腾讯行情 qt.gtimg.cn（脚本标签加载，不受 CORS/Referer 拦截；
   东方财富 stock/get 实测不返回五档字段、新浪 hq 按 Referer 返回 403，浏览器端均不可用）。
   返回串字段下标见 core.parseTencentQuote：买一 [9]/[10]、买二 [11]/[12]、
   卖一 [19]/[20]、涨停价 [47]；封单口径见 core.sealFromAuctionBook。 */
function txSymbol(code) {
if (/^92/.test(code)) return 'bj' + code;
var c = code.charAt(0);
if (c === '6' || c === '9') return 'sh' + code;
if (c === '4' || c === '8') return 'bj' + code;
return 'sz' + code;
}

function loadTencentChunkOnce(symbols) {
return new Promise(function (resolve, reject) {
var s = document.createElement('script');
var done = false;
var timer = setTimeout(function () { finish(new Error('tencent timeout'));}, 9000);
function finish(err) {
if (done) return;
done = true;
clearTimeout(timer);
if (s.parentNode) s.parentNode.removeChild(s);
if (err) reject(err); else resolve();
}
s.charset = 'gbk';
s.src = 'https://qt.gtimg.cn/q=' + symbols.join(',');
s.onload = function () { finish(null);};
s.onerror = function () { finish(new Error('tencent load error'));};
document.head.appendChild(s);
});
}
/* 单块脚本加载失败/超时自动重试一次（竞价时段网络抖动常见）。 */
function loadTencentChunk(symbols) {
return loadTencentChunkOnce(symbols).catch(function () {
return new Promise(function (r) { setTimeout(r, 800);}).then(function () {
return loadTencentChunkOnce(symbols);
});
});
}

/* 批量取候选股的腾讯盘口（每 25 只一个脚本请求，全部并行；单块失败只丢该块）。 */
function loadTencentBooks(codes) {
var symbols = codes.map(txSymbol);
var chunks = [];
for (var i = 0; i < symbols.length; i += 25) chunks.push(symbols.slice(i, i + 25));
return Promise.all(chunks.map(function (ch) {
return loadTencentChunk(ch).catch(function () { return null;});
})).then(function () {
var out = {};
symbols.forEach(function (sym) {
var q = C.parseTencentQuote(window['v_' + sym]);
if (q) out[q.code] = q;
});
return out;
});
}

/* 竞价候选：clist 按涨幅降序取前 100（竞价期间为指示价涨幅），近涨停的才逐只查盘口。
   f124 为行情时间戳：只记录是否疑似旧数据（stale），不再整批作废——是否今日
   行情由逐只腾讯串的时间戳 [30] 最终裁决，避免竞价初期 f124 未刷新误杀整批。 */
function loadAuctionCandidates() {
var path = '/api/qt/clist/get?pn=1&pz=100&po=1&np=1&ut=bd1d9ddb04089700cf9c27f6f7426281&fltt=2&invt=2&fid=f3' +
'&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f2,f3,f12,f13,f14,f100,f124';
return fetchPush2(path).then(function (j) {
var diff = (j.data && j.data.diff) || [];
var stale = false;
if (diff.length && diff[0].f124) {
var d = new Date(diff[0].f124 * 1000);
if (ymd(d)!== ymd(new Date())) stale = true;
}
return { list: diff.filter(function (q) { return q.f3 != null && q.f3 >= 9;}).slice(0, 40), stale: stale };
});
}
function auctionErr(step, msg) { var e = new Error(msg); e.step = step; return e;}

function loadAuctionBook() {
/* 连板数与板块兜底来自昨日涨停池（今日连板 = 昨日连板 + 1，板块优先用 clist 的 f100）。
   失败按步打标（errors.auction.step），卡片据此细分展示原因：
   cand=候选行情失败 / book=腾讯盘口整批未取到 / stale=行情日期非今日 / fields=盘口字段为空。 */
var prevP = findPrevTradingDay(ymd(new Date())).catch(function () { return null;});
var candP = loadAuctionCandidates().catch(function (e) { throw auctionErr('cand', 'clist candidates failed: ' + (e && e.message));});
return Promise.all([candP, prevP]).then(function (rs) {
var cands = rs[0].list, prev = rs[1];
var prevMap = {};
if (prev && prev.zt && prev.zt.pool) prev.zt.pool.forEach(function (s) { prevMap[s.c] = s;});
return loadTencentBooks(cands.map(function (q) { return q.f12;})).then(function (books) {
var today = ymd(new Date());
var parsed = 0, fresh = 0, bookSeen = false;
var list = [];
cands.forEach(function (q) {
var b = books[q.f12];
if (!b) return;
parsed++;
if (b.quoteDate && b.quoteDate!== today) return; /* 旧行情（非交易日等）不冒充竞价 */
fresh++;
if (b.bidPrice != null) bookSeen = true;
var seal = C.sealFromAuctionBook(b);
if (seal == null) return;
var pv = prevMap[q.f12];
list.push({ code: q.f12, name: q.f14, sector: q.f100 || (pv? pv.hybk || '': ''),
boards: pv? (pv.lbc || 1) + 1: 1, seal: seal});
});
if (cands.length &&!parsed) throw auctionErr('book', 'tencent books empty');
if (cands.length && parsed &&!fresh) throw auctionErr('stale', 'tencent quotes not today');
if (cands.length &&!bookSeen) throw auctionErr('fields', 'tencent book fields empty');
state.auction = C.analyzeAuctionSeals(list);
state.auctionSource = '腾讯行情集合竞价涨停价买单队列（虚拟匹配量＋未匹配量）';
state.auctionAt = new Date();
});
});
}

function loadAuction() {
var phase = auctionPhase(new Date());
state.auctionPhase = phase;
if (phase === 'off') { state.auction = null; return Promise.resolve();}
if (phase === 'pool') {
return fetchPool('ZT', ymd(new Date())).then(function (d) {
if (!d ||!d.pool) throw new Error('pool bad payload');
var list = d.pool.map(function (s) {
return { code: s.c, name: s.n, sector: s.hybk || '', boards: s.lbc || 1, seal: C.sealFromPool(s)};
});
state.auction = C.analyzeAuctionSeals(list);
state.auctionSource = '东方财富涨停池封板资金（09:25 撮合后）';
state.auctionAt = new Date();
}).catch(function (e) { state.errors.auction = e;});
}
return loadAuctionBook().then(function () { state._auctionRetries = 0;}).catch(function (e) {
state.errors.auction = e;
/* 竞价窗口只有 10 分钟：失败后 15 秒自动重试（最多 3 次），不等 60 秒整轮刷新。 */
if (auctionPhase(new Date()) === 'book' && (state._auctionRetries || 0) < 3) {
state._auctionRetries = (state._auctionRetries || 0) + 1;
setTimeout(function () {
if (auctionPhase(new Date())!== 'book') return;
loadAuction().then(function () { renderAuction();});
}, 15000);
}
});
}

function marketStatusText() {
var now = new Date();
var today = ymd(now);
if (state.dataDate && state.dataDate!== today) return '非交易时段 · 最近交易日 ' + dispDate(state.dataDate);
var mins = now.getHours() * 60 + now.getMinutes();
if (mins >= 555 && mins < 565) return '集合竞价中';
if (mins >= 555 && mins <= 690) return '盘中 · 上午交易中';
if (mins > 690 && mins < 780) return '午间休市';
if (mins >= 780 && mins <= 905) return '盘中 · 下午交易中';
if (mins > 905) return '已收盘';
return '盘前';
}

function loadAll() {
if (state.loading) return;
state.loading = true;
state.errors = {};
state.stale = {};
state.moversSource = null;
$('refreshBtn').textContent = '刷新中…';
var idxResult = null;

var pPools = resolveLatestPools().catch(function (e) {
state.errors.pools = e; return null;
});
var pIdx = loadIndices().then(function (r) { idxResult = r;}).catch(function (e) { state.errors.indices = e;});
var pNews = loadFastNews().then(function (n) { state.news = n;}).catch(function (e) { state.errors.news = e;});
var pG20 = loadClist('f110', 10, 1).then(function (d) {
state.gainers20Raw = d;
cacheSave('g20', d);
}).catch(function (e) {
var c = cacheLoad('g20');
if (c && Array.isArray(c.data) && c.data.length) {
state.gainers20Raw = c.data;
state.stale.g20 = c.t;
} else {
state.errors.g20 = e;
}
});
var pMv = Promise.all([
loadMovers(1, 'mvUp', 'mvUp').then(function (d) { state.moversUp = d;}),
loadMovers(0, 'mvDown', 'mvDown').then(function (d) { state.moversDown = d;})
]);
var pAuction = loadAuction();
var pWatch = loadWatchQuotes();

Promise.all([pPools, pIdx, pNews, pG20, pMv, pAuction, pWatch]).then(function (res) {
var pools = res[0];
if (!pools) { renderAll(); state.loading = false; $('refreshBtn').textContent = '立即刷新'; startCountdown(); return;}
var ztD = pools[0], dtD = pools[1], zbD = pools[2];
if (!state.dataDate) state.dataDate = ymd(new Date());
// 昨日溢价 + 昨日跌停修复 + 昨日最高板
return findPrevTradingDay(state.dataDate).then(function (prev) {
var jobs = [];
var premiumP = Promise.resolve(null), repairP = Promise.resolve(null);
if (prev) {
state.prevMaxBoard = 0;
prev.zt.pool.forEach(function (s) { if ((s.lbc || 1) > state.prevMaxBoard) state.prevMaxBoard = s.lbc || 1;});
premiumP = fetchQuotes(prev.zt.pool).then(function (q) {
var vals = prev.zt.pool.map(function (s) { return q[s.c];}).filter(function (v) { return v!= null && isFinite(v);});
return vals.length? vals.reduce(function (a, b) { return a + b;}, 0) / vals.length: null;
});
jobs.push(fetchPool('DT', prev.date).then(function (pdt) {
repairP = fetchQuotes(pdt.pool || []).then(function (q) {
var items = (pdt.pool || []).map(function (s) { return q[s.c];}).filter(function (v) { return v!= null && isFinite(v);});
if (!items.length) return null;
return {
avgPct: items.reduce(function (a, b) { return a + b;}, 0) / items.length,
upCount: items.filter(function (v) { return v > 0;}).length,
stillCount: items.filter(function (v) { return v <= -9.5;}).length,
escapedCount: items.filter(function (v) { return v > -9.5;}).length,
total: items.length
};
});
return repairP;
}).catch(function () { return null;}));
}
return Promise.all([premiumP].concat(jobs)).then(function (vals) {
var premium = vals[0];
/* 昨日涨停溢价同走 push2 集群：算出就缓存，本轮算不出且缓存是同一数据日的，
   用上次成功值并标注 stale，不再直接显示“-”。 */
if (premium != null && isFinite(premium)) {
cacheSave('premium', { date: state.dataDate, v: premium});
} else {
var pc = cacheLoad('premium');
if (pc && pc.data && pc.data.date === state.dataDate && pc.data.v != null) {
premium = pc.data.v;
state.stale.premium = pc.t;
}
}
var repair = null;
return (repairP || Promise.resolve(null)).then(function (rp) {
repair = rp;
state.analysis = C.analyzeDay({
ztPool: ztD.pool, dtPool: dtD.pool, zbPool: zbD.pool,
ztCount: ztD.tc, dtCount: dtD.tc, zbCount: zbD.tc,
indices: idxResult? { sh: idxResult.sh, hs300: idxResult.hs300}: {},
breadth: idxResult? idxResult.breadth: null,
premium: premium, dtRepair: repair
});
state.stimulus = state.news.length? C.matchStimulus(state.news, ztD.pool): [];
return loadGainerReasons().then(function () {
renderAll();
state.loading = false;
$('refreshBtn').textContent = '立即刷新';
startCountdown();
});
});
});
});
}).catch(function () {
renderAll();
state.loading = false;
$('refreshBtn').textContent = '立即刷新';
startCountdown();
});
}

function loadGainerReasons() {
var raw = state.gainers20Raw;
if (!raw ||!raw.length) { state.gainers20 = []; return Promise.resolve();}
var start = ymdToDate(state.dataDate || ymd(new Date()));
start.setDate(start.getDate() - 28);
var windowStart = ymd(start);
var dispStart = windowStart.slice(0, 4) + '-' + windowStart.slice(4, 6) + '-' + windowStart.slice(6, 8);
return Promise.all(raw.map(function (g) {
return searchArticles(g.f14, 30).then(function (arts) {
return { code: g.f12, name: g.f14, price: g.f2, todayPct: g.f3, gain20: g.f110, sector: g.f100 || '',
reason: C.resolveGainerReason(g.f14, arts, dispStart)};
}).catch(function () {
return { code: g.f12, name: g.f14, price: g.f2, todayPct: g.f3, gain20: g.f110, sector: g.f100 || '', reason: null, reasonFailed: true};
});
})).then(function (list) { state.gainers20 = list;});
}


/* ---------- 自选股盯盘（本地存储，交互与空间「我的盯盘股」一致） ---------- */
var WATCH_SUGGESTIONS = [
{ code: '600750', name: '华润江中'},
{ code: '002181', name: '粤传媒'},
{ code: '515230', name: '软件ETF国泰'}
];
function watchLoad() {
try {
var raw = localStorage.getItem('ss_watchlist');
if (raw) { var arr = JSON.parse(raw); if (Array.isArray(arr)) return arr;}
} catch (e) {}
return [{ code: '600750', name: '华润江中'}];
}
function watchSave(list) {
try { localStorage.setItem('ss_watchlist', JSON.stringify(list));} catch (e) {}
}
function secidOf(code) { return (/^(6|9|5)/.test(code)? '1.': '0.') + code;}
function loadWatchQuotes() {
var list = watchLoad();
if (!list.length) { state.watchQuotes = {}; return Promise.resolve();}
var secids = list.map(function (w) { return secidOf(w.code);}).join(',');
return fetchPush2('/api/qt/ulist.np/get?fltt=2&secids=' + secids + '&fields=f2,f3,f12,f14,f15,f16,f17,f18').then(function (j) {
var by = {};
(j.data.diff || []).forEach(function (q) { by[q.f12] = q;});
state.watchQuotes = by;
/* 用行情源名称回填（开盘前价格为 0 也能拿到名称，与空间同口径） */
var changed = false;
list.forEach(function (w) { if (by[w.code] && by[w.code].f14 && w.name!== by[w.code].f14) { w.name = by[w.code].f14; changed = true;}});
if (changed) watchSave(list);
}).catch(function () { state.watchQuotes = state.watchQuotes || {};});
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
head += '<span class="sextra">' + (d? '暂无行情（未开盘或停牌）': '行情加载中…') +
' <button class="delbtn" data-delwatch="' + esc(w.code) + '">移除</button></span></div>';
}
return head;
}).join('');
}
var sugg = WATCH_SUGGESTIONS.filter(function (s) { return!list.some(function (w) { return w.code === s.code;});});
el.innerHTML = '<h3>我的盯盘股</h3>' + rows +
'<div class="watchadd"><input id="watchInput" maxlength="6" inputmode="numeric" placeholder="输入 6 位代码，如 600519"><button id="watchAddBtn">加入盯盘</button></div>' +
(sugg.length? '<p class="dim">快捷添加（同花顺自选）：' + sugg.map(function (s) {
return '<a href="#" data-addwatch="' + s.code + '" style="color:var(--accent)">' + esc(s.name) + ' ' + s.code + '</a>';
}).join(' · ') + '</p>': '') +
'<p class="dim">自选股保存在本浏览器本地，不跨设备同步（空间侧为服务端保存）。</p>';
var addBtn = $('watchAddBtn');
if (addBtn) addBtn.addEventListener('click', addWatchFromInput);
var inp = $('watchInput');
if (inp) inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') addWatchFromInput();});
el.querySelectorAll('[data-delwatch]').forEach(function (b) {
b.addEventListener('click', function () {
watchSave(watchLoad().filter(function (w) { return w.code!== b.getAttribute('data-delwatch');}));
loadWatchQuotes().then(renderWatchlist);
});
});
el.querySelectorAll('[data-addwatch]').forEach(function (lnk) {
lnk.addEventListener('click', function (ev) {
ev.preventDefault();
var s = WATCH_SUGGESTIONS.filter(function (x) { return x.code === lnk.getAttribute('data-addwatch');})[0];
if (s) { var l = watchLoad(); l.push({ code: s.code, name: s.name}); watchSave(l); loadWatchQuotes().then(renderWatchlist);}
});
});
}
function addWatchFromInput() {
var inp = $('watchInput');
var code = (inp && inp.value || '').trim();
if (!/^\d{6}$/.test(code)) { if (inp) { inp.value = ''; inp.placeholder = '没有查到这只股票，请确认 6 位代码是否正确';} return;}
var list = watchLoad();
if (list.some(function (w) { return w.code === code;})) { inp.value = ''; return;}
list.push({ code: code, name: code});
watchSave(list);
loadWatchQuotes().then(function () {
var l2 = watchLoad();
var has = state.watchQuotes && state.watchQuotes[code];
if (!has) {
watchSave(l2.filter(function (w) { return w.code!== code;}));
renderWatchlist();
var i2 = $('watchInput'); if (i2) i2.placeholder = '没有查到这只股票，请确认 6 位代码是否正确';
} else {
renderWatchlist();
}
});
}

/* ---------- 渲染 ---------- */
function stockRows(list, extra) {
return list.map(function (s) {
return '<div class="srow"><span class="sname">' + esc(s.name) + '</span><span class="scode">' + esc(s.code) + '</span>' +
(extra? '<span class="sextra">' + esc(extra(s)) + '</span>': '') + '</div>';
}).join('');
}

function renderHeader() {
$('mktStatus').textContent = marketStatusText();
$('dataDate').textContent = state.dataDate? dispDate(state.dataDate): '-';
$('updTime').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false});
var a = state.analysis;
var banner = $('mainlineBanner');
if (a && a.mainline) {
var m = a.mainline;
if (m.triggered) {
banner.className = 'banner on';
banner.innerHTML = '🔥 <b>主线触发：' + esc(m.sector) + '</b> — 涨停 ' + m.count + ' 家（占当日涨停 ' + Math.round(m.share * 100) +
'%），龙头 ' + esc(m.leaderName) + ' ' + m.maxBoard + ' 板，指数共振成立';
} else {
banner.className = 'banner';
banner.innerHTML = '主线未触发 — 最强板块 ' + esc(m.sector) + '（涨停 ' + m.count + ' 家 / 占比 ' + Math.round(m.share * 100) +
'% / 最高 ' + m.maxBoard + ' 板）：' +
['板块涨停≥5家：' + (m.checks.sectorCount? '✓': '✗'), '占比≥25%：' + (m.checks.share? '✓': '✗'),
'龙头≥2板：' + (m.checks.leader? '✓': '✗'), '指数共振：' + (m.checks.resonance? '✓': '✗')].join(' · ');
}
} else {
banner.className = 'banner';
banner.textContent = '主线判断：数据暂不可用';
}
}

function renderKpis() {
var a = state.analysis, el = $('kpis');
if (!a) { el.innerHTML = '<div class="na">数据暂不可用</div>'; return;}
var idx = state.indices || [];
var idxHtml = idx.map(function (q) {
return '<div class="kpi"><div class="klabel">' + esc(q.name) + '</div><div class="kval ' + pctCls(q.pct) + '">' +
(q.price!= null? Number(q.price).toFixed(2): '-') + ' <small>' + fmtPct(q.pct) + '</small></div></div>';
}).join('');
el.innerHTML = idxHtml +
'<div class="kpi"><div class="klabel">情绪阶段</div><div class="kval stage">' + esc(a.stage) + '</div></div>' +
'<div class="kpi"><div class="klabel">涨停 / 跌停 / 炸板</div><div class="kval">' + a.ztCount + ' / ' + a.dtCount + ' / ' + a.zbCount + '</div></div>' +
'<div class="kpi"><div class="klabel">炸板率</div><div class="kval">' + Math.round(a.brokenRate * 100) + '%</div></div>' +
'<div class="kpi"><div class="klabel">最高连板</div><div class="kval">' + a.maxBoard + ' 板</div></div>' +
'<div class="kpi"><div class="klabel">两市成交额</div><div class="kval">' + fmtYi(state.amountTotal) + '</div></div>' +
'<div class="kpi"><div class="klabel">上涨占比</div><div class="kval">' + (a.upRatio!= null? Math.round(a.upRatio * 100) + '%': '-') + '</div></div>' +
'<div class="kpi"><div class="klabel">昨日涨停溢价</div><div class="kval ' + pctCls(a.premium) + '">' + (a.premium!= null? fmtPct(a.premium) + (state.stale.premium? ' <small style="font-size:11px;color:var(--dim)">上次 ' + hhmm(state.stale.premium) + '</small>': ''): '-') + '</div></div>';
}

function renderOverview() {
var a = state.analysis;
if (!a) { [['cardStage', '情绪周期'], ['cardLadder', '连板梯队'], ['cardEarliest', '最早涨停'], ['cardSectors', '板块涨停分布'], ['cardStimulus', '消息刺激拉升'], ['cardNews', '7×24 快讯']].forEach(function (p) { unavailable(p[0], p[1], '盘面数据请求失败');}); return;}
$('cardStage').innerHTML = '<h3>情绪周期 · ' + esc(a.stage) + '</h3>' +
'<div class="stagebig">' + esc(a.stage) + '</div>' +
a.stageReasons.map(function (r) { return '<p class="dim">' + esc(r) + '</p>';}).join('') +
'<p class="dim">赚钱效应 ' + a.moneyEffect.label + '（' + a.moneyEffect.score + '/100） · 亏钱效应 ' + a.lossEffect.label + '（' + a.lossEffect.score + '/100）</p>';
$('cardLadder').innerHTML = '<h3>连板梯队</h3>' + (a.ladder.length?
a.ladder.map(function (l) { return '<div class="ladrow"><b>' + l.boards + ' 板</b><span>' + l.stocks.map(function (s) { return esc(s.name);}).join('、') + '</span></div>';}).join(''):
'<div class="na">今日暂无 2 板以上连板股</div>');
$('cardEarliest').innerHTML = '<h3>最早涨停</h3>' + stockRows(a.earliest, function (s) { return s.time + ' · ' + s.boards + '板 · ' + s.sector;});
$('cardSectors').innerHTML = '<h3>板块涨停分布</h3>' + (a.sectors.length?
a.sectors.slice(0, 8).map(function (s) {
return '<div class="srow"><span class="sname">' + esc(s.sector) + '</span><span class="sextra">' + s.count + ' 家涨停 · 最高 ' + s.maxBoard + ' 板（' + esc(s.leaderName) + '）</span></div>';
}).join(''): '<div class="na">暂无涨停板块数据</div>');
renderStimulus('cardStimulus');
renderNews('cardNews', 8);
}

function renderStimulus(id) {
var el = $(id);
if (state.errors.news) { el.innerHTML = '<h3>消息刺激拉升</h3><div class="na">数据暂不可用（快讯接口请求失败）</div>'; return;}
if (!state.stimulus.length) {
el.innerHTML = '<h3>消息刺激拉升</h3><div class="na">暂未匹配到「快讯点名涨停股 + 写明消息面刺激」的条目（口径从严，不硬凑）</div>';
return;
}
el.innerHTML = '<h3>消息刺激拉升</h3>' + state.stimulus.map(function (s) {
return '<div class="stim"><div><b>' + esc(s.name) + '</b> <span class="scode">' + esc(s.code) + '</span> <span class="tag">' + s.boards + ' 板</span></div>' +
'<div class="dim">「' + esc(s.title) + '」（' + esc(String(s.time).slice(0, 16)) + '，东方财富快讯）</div>' +
'<div>' + esc(s.stimulus) + '</div></div>';
}).join('');
}

function renderNews(id, n) {
var el = $(id);
if (state.errors.news ||!state.news.length) { el.innerHTML = '<h3>7×24 快讯</h3><div class="na">数据暂不可用（快讯接口请求失败）</div>'; return;}
el.innerHTML = '<h3>7×24 快讯</h3>' + state.news.slice(0, n).map(function (x) {
return '<div class="newsrow"><span class="ntime">' + esc(String(x.showTime || '').slice(11, 16)) + '</span><span>' + esc(x.title || x.summary || '') + '</span></div>';
}).join('');
}

function renderRisk() {
var a = state.analysis;
if (!a) { [['cardRiskMain', '风险总览'], ['cardRiskWarn', '风险预警'], ['cardRiskDt', '领跌板块（跌停分布）']].forEach(function (p) { unavailable(p[0], p[1], '盘面数据请求失败');}); return;}
var warns = [];
if (a.dtCount >= 30) warns.push('跌停 ' + a.dtCount + ' 家，处于警戒线以上');
if (a.dtCount > a.ztCount) warns.push('跌停家数多于涨停家数，亏钱效应占优');
if (a.brokenRate >= 0.35) warns.push('炸板率 ' + Math.round(a.brokenRate * 100) + '%，封板资金被套比例高');
if (a.premium!= null && a.premium < 0) warns.push('昨日涨停今日平均 ' + a.premium.toFixed(2) + '%，涨停无溢价、接力不赚钱');
if (state.prevMaxBoard!= null && a.maxBoard < state.prevMaxBoard) warns.push('最高板由 ' + state.prevMaxBoard + ' 板压缩到 ' + a.maxBoard + ' 板，高度退潮');
if (a.upRatio!= null && a.upRatio < 0.2) warns.push('上涨家数占比仅 ' + Math.round(a.upRatio * 100) + '%，普跌格局');
var level = a.stage === '退潮' || a.lossEffect.score >= 60? '高': (a.lossEffect.score >= 35 || a.stage === '混沌'? '中': '低');
$('cardRiskMain').innerHTML = '<h3>风险总览</h3><div class="stagebig">风险等级 · ' + level + '</div>' +
'<p class="dim">情绪阶段 ' + esc(a.stage) + ' · 亏钱效应 ' + a.lossEffect.label + '（' + a.lossEffect.score + '/100） · 跌停 ' + a.dtCount + ' 家 · 炸板率 ' + Math.round(a.brokenRate * 100) + '%</p>' +
(a.dtRepair? '<p class="dim">昨日跌停今日修复：平均 ' + fmtPct(a.dtRepair.avgPct) + '，翻红 ' + a.dtRepair.upCount + ' 家、脱离跌停 ' + a.dtRepair.escapedCount + ' 家、仍封跌停约 ' + a.dtRepair.stillCount + ' 家（共 ' + a.dtRepair.total + ' 家）</p>': '<p class="dim">昨日跌停修复数据暂不可用</p>');
$('cardRiskWarn').innerHTML = '<h3>风险预警</h3>' + (warns.length?
warns.map(function (w) { return '<p class="warn">⚠ ' + esc(w) + '</p>';}).join(''):
'<p class="dim">当前未命中主要风险标记。</p>');
// 领跌板块（跌停池按行业分组）
var dtPool = state.dtPoolCache || [];
var groups = {};
dtPool.forEach(function (s) { var k = s.hybk || '其他'; groups[k] = (groups[k] || 0) + 1;});
var top = Object.keys(groups).map(function (k) { return { k: k, n: groups[k]};}).sort(function (x, y) { return y.n - x.n;}).slice(0, 6);
$('cardRiskDt').innerHTML = '<h3>领跌板块（跌停分布）</h3>' + (top.length?
top.map(function (t) { return '<div class="srow"><span class="sname">' + esc(t.k) + '</span><span class="sextra">跌停 ' + t.n + ' 家</span></div>';}).join(''):
'<div class="na">' + (a.dtCount > 0? '跌停明细数据暂不可用': '暂无跌停数据') + '</div>') +
'<h3 style="margin-top:14px">跌停个股（部分）</h3>' + (dtPool.length?
stockRows(dtPool.slice(0, 10).map(function (s) { return { code: s.c, name: s.n, sector: s.hybk || ''};}), function (s) { return s.sector;}):
'<div class="na">' + (a.dtCount > 0? '跌停明细数据暂不可用': '暂无跌停个股') + '</div>');
}

function renderMoney() {
var a = state.analysis;
if (!a) { [['cardMoneyMain', '赚钱效应'], ['cardLeaders', '龙头与高度'], ['cardG20', '20 日涨幅前十 · 实时']].forEach(function (p) { unavailable(p[0], p[1], '盘面数据请求失败');}); return;}
$('cardMoneyMain').innerHTML = '<h3>赚钱效应 · ' + a.moneyEffect.label + '（' + a.moneyEffect.score + '/100）</h3>' +
'<p class="dim">涨停 ' + a.ztCount + ' 家 · 昨日涨停溢价 ' + (a.premium!= null? fmtPct(a.premium): '-') + ' · 炸板率 ' + Math.round(a.brokenRate * 100) + '% · 上涨占比 ' + (a.upRatio!= null? Math.round(a.upRatio * 100) + '%': '-') + '</p>' +
(a.mainline? '<p class="dim">主线判断：' + (a.mainline.triggered? '已形成主线 — ' + esc(a.mainline.sector): '未形成单一主线，最强板块 ' + esc(a.mainline.sector) + '（' + a.mainline.count + ' 家涨停），按板块轮动看待') + '</p>': '');
$('cardLeaders').innerHTML = '<h3>龙头与高度</h3>' +
'<p class="dim">最高连板 ' + a.maxBoard + ' 板：' + (a.leaders.length? a.leaders.map(function (s) { return esc(s.name) + '（' + esc(s.sector) + '）';}).join('、'): '-') + '</p>' +
'<h3 style="margin-top:12px">最早涨停</h3>' + stockRows(a.earliest.slice(0, 5), function (s) { return s.time + ' · ' + s.boards + '板';});
renderG20('cardG20');
}

function renderG20(id) {
var el = $(id);
if (state.errors.g20) { el.innerHTML = '<h3>20 日涨幅前十 · 实时</h3><div class="na">数据暂不可用（榜单接口请求失败）</div>'; return;}
if (!state.gainers20.length) { el.innerHTML = '<h3>20 日涨幅前十 · 实时</h3><div class="na">榜单加载中或暂不可用</div>'; return;}
el.innerHTML = '<h3>20 日涨幅前十 · 实时</h3>' +
(state.stale.g20? '<p class="dim" style="color:var(--gold)">本轮刷新失败，显示上次数据（更新于 ' + hhmm(state.stale.g20) + '）</p>': '') +
'<p class="dim">原因口径：近 20 个交易日窗口内点名报道的最早点火消息为「主要消息导火索」，驱动标签只按报道依据标注，无依据不标。</p>' +
state.gainers20.map(function (g, i) {
var head = '<div class="srow"><span class="sname">' + (i + 1) + '. ' + esc(g.name) + '</span><span class="scode">' + esc(g.code) + '</span>' +
'<span class="sextra">20日 <b class="up">' + fmtPct(g.gain20) + '</b> · 今日 ' + fmtPct(g.todayPct) + ' · ' + (g.price!= null? Number(g.price).toFixed(2): '-') + ' 元 · ' + esc(g.sector) + '</span></div>';
var body;
if (g.reason) {
var tags = g.reason.drivers.length? g.reason.drivers.map(function (d) { return '<span class="tag">' + esc(d) + '</span>';}).join(' '): '<span class="dim">未硬归类</span>';
body = '<div class="g20reason"><div>主要消息导火索：' + esc(g.reason.trigger) + '</div>' +
'<div class="dim">点火报道：' + (g.reason.triggerUrl? '<a href="' + esc(g.reason.triggerUrl) + '" target="_blank" rel="noopener">' + esc(g.reason.triggerTitle) + '</a>': esc(g.reason.triggerTitle)) +
'（' + esc(g.reason.triggerDate) + (g.reason.media? '，' + esc(g.reason.media): '') + '）· 窗口内合格报道 ' + g.reason.reportCount + ' 篇</div>' +
'<div>驱动归类：' + tags + '</div></div>';
} else if (g.reasonFailed) {
body = '<div class="g20reason dim">上涨原因：检索暂不可用</div>';
} else {
body = '<div class="g20reason dim">上涨原因：未找到公开报道的明确归因（不硬凑）</div>';
}
return head + body;
}).join('');
}

function renderMovers() {
function tbl(id, list, title, staleT) {
var el = $(id);
if (!list) { el.innerHTML = '<h3>' + title + '</h3><div class="na">数据暂不可用（榜单接口请求失败）</div>'; return;}
el.innerHTML = '<h3>' + title + '</h3>' +
(staleT? '<p class="dim" style="color:var(--gold)">本轮刷新失败，显示上次数据（更新于 ' + hhmm(staleT) + '）</p>': '') +
list.map(function (q) {
return '<div class="srow"><span class="sname">' + esc(q.f14) + '</span><span class="scode">' + esc(q.f12) + '</span>' +
'<span class="sextra"><b class="' + pctCls(q.f3) + '">' + fmtPct(q.f3) + '</b> · ' + (q.f2!= null? Number(q.f2).toFixed(2): '-') + ' 元 · ' + esc(q.f100 || '') + '</span></div>';
}).join('');
}
tbl('cardMoversUp', state.moversUp, '今日涨幅榜', state.stale.mvUp);
tbl('cardMoversDown', state.moversDown, '今日跌幅榜', state.stale.mvDown);
if (state.moversSource === 'sina') {
$('cardMoversDown').innerHTML += '<p class="dim" style="margin-top:8px">榜单数据来源：新浪行情中心（东方财富榜单本轮不可用，已自动切换；该源无行业字段）</p>';
}
renderStimulus('cardStimulus2');
renderNews('cardNews2', 12);
}


function renderAuction() {
var el = $('cardAuction');
if (!el) return;
var title = '竞价封单 · 涨停封单额 ≥ 1 亿（实时）';
if (auctionPhase(new Date()) === 'off') {
el.innerHTML = '<h3>' + title + '</h3>' +
'<div class="na">竞价封单仅在交易日 09:15–09:25 实时计算（09:15–09:24 按集合竞价涨停价买单队列——虚拟匹配量＋未匹配量——现算，09:25 撮合后按涨停池封板资金）。当前为非竞价时段，不做计算；三个时点的存档快照请看 Muse 里的「炒股情绪空间」。</div>';
return;
}
if (state.errors.auction ||!state.auction) {
var stepNotes = { cand: '候选行情请求失败', book: '竞价盘口请求失败', stale: '行情日期非今日', fields: '盘口字段为空' };
var note = (state.errors.auction && stepNotes[state.errors.auction.step]) || '竞价数据请求失败';
el.innerHTML = '<h3>' + title + '</h3><div class="na">数据暂不可用（' + note + '）</div>';
return;
}
var a = state.auction;
var head = '<h3>' + title + '</h3>' +
'<p class="dim">入选 ' + a.list.length + ' 只 · 合计封单 ' + (a.totalSeal / 1e8).toFixed(2) + ' 亿 · 口径：' + esc(state.auctionSource) +
(state.auctionAt? ' · 计算于 ' + state.auctionAt.toLocaleTimeString('zh-CN', { hour12: false}): '') + '</p>';
if (!a.list.length) {
el.innerHTML = head + '<div class="na">当前暂无封单额 ≥ 1 亿的涨停股</div>';
return;
}
var topHtml = '';
if (a.topSector) {
topHtml = '<p style="margin:6px 0">入选最多的板块：<b style="color:var(--gold)">' + esc(a.topSector.sector) + '</b>（' +
a.topSector.count + ' 家，占入选 ' + Math.round(a.topSector.share * 100) + '%，板块合计封单 ' + (a.topSector.totalSeal / 1e8).toFixed(2) + ' 亿）</p>';
}
var rows = a.list.map(function (s) {
return '<div class="srow"><span class="sname">' + esc(s.name) + '</span><span class="scode">' + esc(s.code) + '</span>' +
(s.boards? ' <span class="tag">' + s.boards + ' 板</span>': '') +
'<span class="sextra">' + esc(s.sector || '') + ' · 封单 <b class="up">' + (s.seal / 1e8).toFixed(2) + ' 亿</b></span></div>';
}).join('');
var dist = a.sectors.length > 1?
'<p class="dim" style="margin-top:8px">板块分布：' + a.sectors.slice(0, 6).map(function (s) {
return esc(s.sector) + ' ' + s.count + ' 家';
}).join(' · ') + '</p>': '';
el.innerHTML = head + topHtml + rows + dist;
}

function renderAll() {
renderHeader();
renderKpis();
renderAuction();
renderOverview();
renderRisk();
renderMoney();
renderMovers();
renderWatchlist();
$('footNote').textContent = '数据日 ' + dispDate(state.dataDate) + ' · 更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false}) +
(state.dataDate && state.dataDate!== ymd(new Date())? ' · 非交易时段，已回退最近一个交易日数据': '');
}

/* 标签页切换 */
document.querySelectorAll('.tabbtn').forEach(function (btn) {
btn.addEventListener('click', function () {
document.querySelectorAll('.tabbtn').forEach(function (b) { b.classList.remove('active');});
document.querySelectorAll('.tabpage').forEach(function (p) { p.classList.remove('active');});
btn.classList.add('active');
$('tab-' + btn.getAttribute('data-tab')).classList.add('active');
});
});
$('refreshBtn').addEventListener('click', loadAll);

var countdown = 60, timer = null;
function startCountdown() {
countdown = 60;
if (timer) clearInterval(timer);
timer = setInterval(function () {
countdown--;
if (countdown <= 0) { loadAll(); return;}
$('cdText').textContent = countdown;
}, 1000);
$('cdText').textContent = countdown;
}

loadAll();
})();
