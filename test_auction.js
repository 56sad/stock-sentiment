/* 竞价封单离线验证：
   1) 盘口口径 sealFromBook 的判定规则（卖盘为空 + 买一价达涨停价 + 买一量×买一价）；
   2) 涨停池口径：用 2026-12-07 盘中真实涨停池（fixtures/auction_20261207.json）
      跑 sealFromPool + analyzeAuctionSeals，核对与空间侧同字段同口径的已知数据
      （格尔软件封板资金约 4.5 亿、岩山科技约 7.4 亿居首、IT服务Ⅱ 入选家数最多）。 */
const fs = require('fs');
const core = require('./core.js');

let fails = [];
function chk(label, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + label + (detail ? ': ' + detail : ''));
  if (!ok) fails.push(label);
}

/* --- 1) 盘口口径 --- */
// 格尔软件式封死涨停：卖盘为空，买一价=涨停价 21.31，买一量 210720 手
const seal = core.sealFromBook({ bidPrice: 21.31, bidVol: 210720, askPrice: 0, askVol: 0, limitPrice: 21.31 });
chk('封死涨停算出封单额', seal != null && Math.abs(seal - 210720 * 100 * 21.31) < 1, seal && (seal / 1e8).toFixed(2) + '亿');
chk('封单额与涨停池 fund 同量级(≈4.49亿)', seal != null && Math.abs(seal / 1e8 - 4.49) < 0.05, seal && (seal / 1e8).toFixed(2) + '亿');
// 卖盘不为空 → 不是封单
chk('卖盘有量不算封单', core.sealFromBook({ bidPrice: 21.31, bidVol: 1000, askPrice: 21.31, askVol: 50, limitPrice: 21.31 }) === null);
// 买一价未达涨停价 → 不算
chk('买一价未达涨停不算封单', core.sealFromBook({ bidPrice: 21.30, bidVol: 1000, askPrice: 0, askVol: 0, limitPrice: 21.31 }) === null);
// 字段缺失 → 不编造
chk('盘口字段缺失返回 null', core.sealFromBook({ bidPrice: null, bidVol: null, askPrice: null, askVol: null, limitPrice: 21.31 }) === null);
chk('买一量为 0 返回 null', core.sealFromBook({ bidPrice: 21.31, bidVol: 0, askPrice: 0, askVol: 0, limitPrice: 21.31 }) === null);

/* --- 2) 涨停池口径（真实数据） --- */
const d = JSON.parse(fs.readFileSync(__dirname + '/fixtures/auction_20261207.json', 'utf8')).data;
const list = d.pool.map(s => ({ code: s.c, name: s.n, sector: s.hybk || '', boards: s.lbc || 1, seal: core.sealFromPool(s) }));
const r = core.analyzeAuctionSeals(list);
chk('入选均为 ≥1 亿', r.list.every(s => s.seal >= 1e8), '入选 ' + r.list.length + ' 只');
chk('按封单额降序', r.list.every((s, i) => i === 0 || r.list[i - 1].seal >= s.seal));
const top1 = r.list[0];
chk('居首为岩山科技(≈7.36亿)', top1 && top1.name === '岩山科技' && Math.abs(top1.seal / 1e8 - 7.36) < 0.3, top1 && top1.name + ' ' + (top1.seal / 1e8).toFixed(2) + '亿');
const ge = r.list.find(s => s.code === '603232');
chk('格尔软件在列(≈4.5亿)', !!ge && Math.abs(ge.seal / 1e8 - 4.5) < 0.3, ge && (ge.seal / 1e8).toFixed(2) + '亿');
chk('合计封单 = 逐只之和', Math.abs(r.totalSeal - r.list.reduce((a, s) => a + s.seal, 0)) < 1, (r.totalSeal / 1e8).toFixed(2) + '亿');
chk('入选最多板块为 IT服务Ⅱ(3家)', r.topSector && r.topSector.sector === 'IT服务Ⅱ' && r.topSector.count === 3,
  r.topSector && (r.topSector.sector + ' ' + r.topSector.count + '家 占比' + Math.round(r.topSector.share * 100) + '%'));
chk('板块家数之和 = 入选总数', r.sectors.reduce((a, s) => a + s.count, 0) === r.list.length);
/* 阈值过滤：把门槛抬到 8 亿应为空（今日最大 7.36 亿） */
chk('门槛过滤生效', core.analyzeAuctionSeals(list, 8e8).list.length === 0);

/* --- 3) 腾讯行情通道：解析 + 与空间 2026-12-08 竞价快照对照 ---
   空间侧今早 09:25 快照（与 09:15/09:20 同一批竞价封单股，封单额量级对照基准）：
   四通股份 603838 封单 6.20 亿（价 15.57）、鑫科材料 600255 封单 4.65 亿（价 2.84）、
   西安饮食 000721 封单 2.27 亿（价 6.86），合计 13.12 亿，入选最多板块 家居用品。
   按 封单额/(价×100) 反推买一量（手）构造腾讯格式串，验证解析→封单→汇总全链。 */
function txStr(o) {
  const f = new Array(88).fill('');
  f[0] = '1'; f[1] = o.name; f[2] = o.code; f[3] = String(o.price);
  f[9] = String(o.bidPrice); f[10] = String(o.bidVol);
  f[11] = String(o.bid2Price != null ? o.bid2Price : 0); f[12] = String(o.bid2Vol || 0);
  f[19] = String(o.askPrice); f[20] = String(o.askVol);
  f[21] = String(o.ask2Price != null ? o.ask2Price : 0); f[22] = String(o.ask2Vol || 0);
  f[30] = o.dt || '20261208091800'; f[47] = String(o.limit); f[48] = '0';
  return f.join('~');
}
const snap = [
  { code: '603838', name: '四通股份', sector: '家居用品', price: 15.57, sealYi: 6.20 },
  { code: '600255', name: '鑫科材料', sector: '金属新材', price: 2.84, sealYi: 4.65 },
  { code: '000721', name: '西安饮食', sector: '酒店餐饮', price: 6.86, sealYi: 2.27 }
];
const snapList = snap.map(s => {
  const bidVol = Math.round(s.sealYi * 1e8 / s.price / 100);
  const q = core.parseTencentQuote(txStr({ name: s.name, code: s.code, price: s.price, bidPrice: s.price, bidVol: bidVol, askPrice: 0, askVol: 0, limit: s.price }));
  chk('腾讯串解析 ' + s.code, !!q && q.bidPrice === s.price && q.limitPrice === s.price && q.quoteDate === '2026-12-08',
    q && (q.code + ' 买一 ' + q.bidPrice + '/' + q.bidVol + '手'));
  const seal = core.sealFromBook(q);
  chk('腾讯口径封单量级对齐空间快照 ' + s.code, seal != null && Math.abs(seal / 1e8 - s.sealYi) < 0.05,
    seal && (seal / 1e8).toFixed(2) + '亿 vs 快照 ' + s.sealYi + '亿');
  return { code: s.code, name: s.name, sector: s.sector, boards: 1, seal: seal };
});
const sr = core.analyzeAuctionSeals(snapList);
chk('快照三只全入选且合计≈13.12亿', sr.list.length === 3 && Math.abs(sr.totalSeal / 1e8 - 13.12) < 0.05,
  '入选 ' + sr.list.length + ' 只 合计 ' + (sr.totalSeal / 1e8).toFixed(2) + '亿');
chk('快照排序 四通>鑫科>西安', sr.list.map(s => s.code).join(',') === '603838,600255,000721');
chk('快照入选最多板块 家居用品', !!sr.topSector && sr.topSector.sector === '家居用品');
/* 真实抓取串形态（2026-12-08 14:41 鑫科材料盘中封死涨停的腾讯串关键字段原值）：
   买一 2.84 / 393121 手、卖一 0.00 / 0、涨停价 2.84 → 封单 ≈1.12 亿 */
const liveQ = core.parseTencentQuote(txStr({ name: '鑫科材料', code: '600255', price: 2.84, bidPrice: 2.84, bidVol: 393121, askPrice: 0, askVol: 0, limit: 2.84, dt: '20261208144126' }));
const liveSeal = core.sealFromBook(liveQ);
chk('实测串形态封单可算(≈1.12亿)', liveSeal != null && Math.abs(liveSeal / 1e8 - 1.12) < 0.02, liveSeal && (liveSeal / 1e8).toFixed(2) + '亿');
chk('腾讯串卖盘有量不算封单', core.sealFromBook(core.parseTencentQuote(txStr({ name: 'x', code: '600255', price: 2.84, bidPrice: 2.84, bidVol: 1000, askPrice: 2.84, askVol: 10, limit: 2.84 }))) === null);
chk('腾讯串垃圾输入返回 null', core.parseTencentQuote('not a quote') === null && core.parseTencentQuote('') === null && core.parseTencentQuote(null) === null);

/* --- 4) 竞价口径 sealFromAuctionBook：2026-12-09 早盘竞价窗口真实读数 ---
   西安饮食 000721（09:23:18）：指示价 7.55 = 涨停价，买一 23792 手、
   买二价 0 / 买二量 205754 手（未匹配买单），卖一镜像 23792 手。
   → 队列 (23792+205754) 手 × 7.55 = 1.733 亿；09:25 涨停池 fund 实测 1.702 亿。 */
const xa = core.parseTencentQuote(txStr({ name: '西安饮食', code: '000721', price: 7.55, bidPrice: 7.55, bidVol: 23792, bid2Price: 0, bid2Vol: 205754, askPrice: 7.55, askVol: 23792, limit: 7.55, dt: '20261209092318' }));
chk('竞价串解析含买二未匹配量', !!xa && xa.bid2Price === 0 && xa.bid2Vol === 205754 && xa.quoteDate === '2026-12-09');
const xaSeal = core.sealFromAuctionBook(xa);
chk('西安饮食竞价封单≈1.73亿(池fund 1.702亿)', xaSeal != null && Math.abs(xaSeal / 1e8 - 1.73) < 0.05, xaSeal && (xaSeal / 1e8).toFixed(3) + '亿');
/* 鑫科材料 600255（09:23:26）：指示价 3.12 = 涨停价，买一 200447 手、
   买二未匹配量 0（未匹配量在卖侧 81217 手）→ 队列 0.625 亿 < 1 亿，不入选；
   该股当日最终未封板，与池结果一致。 */
const xk = core.parseTencentQuote(txStr({ name: '鑫科材料', code: '600255', price: 3.12, bidPrice: 3.12, bidVol: 200447, bid2Price: 0, bid2Vol: 0, askPrice: 3.12, askVol: 200447, ask2Price: 0, ask2Vol: 81217, limit: 3.12, dt: '20261209092326' }));
const xkSeal = core.sealFromAuctionBook(xk);
chk('鑫科材料竞价队列≈0.63亿<1亿', xkSeal != null && Math.abs(xkSeal / 1e8 - 0.63) < 0.03 && core.analyzeAuctionSeals([{ code: '600255', name: '鑫科材料', sector: '', boards: 1, seal: xkSeal }]).list.length === 0,
  xkSeal && (xkSeal / 1e8).toFixed(3) + '亿');
/* 慧博云通 301316（09:23:18）：指示价 59.11 < 涨停价 63.11 → 不算封单。 */
const hb = core.parseTencentQuote(txStr({ name: '慧博云通', code: '301316', price: 59.11, bidPrice: 59.11, bidVol: 10060, bid2Price: 0, bid2Vol: 2069, askPrice: 59.11, askVol: 10060, limit: 63.11, dt: '20261209092318' }));
chk('指示价未达涨停不算封单', core.sealFromAuctionBook(hb) === null);
/* 盘中退化：买二为真实价位时未匹配量项为 0，等同买一队列（昨日实测串形态）。 */
const liveA = core.sealFromAuctionBook(core.parseTencentQuote(txStr({ name: '鑫科材料', code: '600255', price: 2.84, bidPrice: 2.84, bidVol: 393121, bid2Price: 2.83, bid2Vol: 5000, askPrice: 0, askVol: 0, limit: 2.84, dt: '20261208144126' })));
chk('盘中买二真实价位不叠加未匹配量(≈1.12亿)', liveA != null && Math.abs(liveA / 1e8 - 1.12) < 0.02, liveA && (liveA / 1e8).toFixed(2) + '亿');
chk('竞价口径字段缺失返回 null', core.sealFromAuctionBook({ price: null, limitPrice: 7.55, bidVol: 100 }) === null && core.sealFromAuctionBook(null) === null);

if (fails.length) { console.error('FAILED: ' + fails.join(',')); process.exit(1); }
console.log('ALL AUCTION CHECKS PASSED');
