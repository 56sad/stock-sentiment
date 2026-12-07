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

if (fails.length) { console.error('FAILED: ' + fails.join(',')); process.exit(1); }
console.log('ALL AUCTION CHECKS PASSED');
