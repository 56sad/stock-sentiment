/* 空间同步数据离线验证：把 export_data.py 从空间 getState 导出的样本
   （fixtures/data_sample.json，2026-12-10 09:15 导出）喂给 core.buildViewModel，
   核对视图模型与空间原值逐项一致：
   - day = 2026-12-09：阶段 修复 / 涨停 52 / 跌停 6 / 炸板 22 / 最高 5 板（电科网安）
     溢价 +0.87% / 上涨占比 19% / 两市成交额 14,218 亿 / 风险标记命中 1/8
   - 竞价封单 2026-12-10：09:15 档 8 只合计 22.04 亿（修复后第一个真实窗口，
     此前 09:15/09:20 两档从未落库）、09:20 档 4 只合计 14.77 亿
   - 20 日榜：共 10 只，第 4 名华胜天成原因 drivers=[行业变化]、导火索含 CloudRobo
   - 消息刺激首条：长虹美菱（量子科技概念反复走强） */
const fs = require('fs');
const core = require('./core.js');

const data = JSON.parse(fs.readFileSync(__dirname + '/fixtures/data_sample.json', 'utf8'));
const vm = core.buildViewModel(data);

let fails = [];
function chk(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + label + ': got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want));
  if (!ok) fails.push(label);
}

chk('视图模型生成', !!vm, true);
chk('情绪数据日', vm.day.date, '2026-12-09');
chk('情绪阶段', vm.day.stage, '修复');
chk('大盘周期', vm.day.cycleLabel, '筑底期');
chk('涨停数', vm.day.ztCount, 52);
chk('跌停数', vm.day.dtCount, 6);
chk('炸板数', vm.day.zbCount, 22);
chk('炸板率%', vm.day.brokenRatePct, 30);
chk('最高连板', vm.day.maxLb, 5);
chk('最高标', vm.day.leaderName, '电科网安');
chk('昨日涨停溢价', vm.day.premiumPct, 0.87);
chk('上涨占比%', vm.day.upRatioPct, 19);
chk('两市成交额(亿)', vm.day.amountTotalYi, 14218);
chk('赚钱效应', vm.day.profitLevel, '中');
chk('亏钱效应', vm.day.lossLevel, '弱');
chk('风险标记命中数', vm.day.riskHitCount, 1);
chk('命中的风险标记', vm.day.riskFlags.filter(f => f.hit).map(f => f.label), ['普跌（下跌家数占压倒多数）']);
chk('昨日跌停修复总数', vm.day.dtRepair && vm.day.dtRepair.total, 4);
chk('梯队顶档', vm.day.ladder[0], { boards: 5, count: 1 });
chk('板块第一', vm.day.sectors[0] && vm.day.sectors[0].name, '汽车零部');
chk('最早涨停首只', vm.day.earliest[0] && vm.day.earliest[0].name, '长虹美菱');
chk('消息刺激首条股', vm.day.stimulus[0] && vm.day.stimulus[0].stocks[0].name, '长虹美菱');
chk('消息刺激首条标题含量子科技', /量子科技/.test(vm.day.stimulus[0].newsTitle), true);
chk('复盘日期', vm.review && vm.review.date, '2026-12-09');

chk('盯盘交易日', vm.watch.tradeDate, '2026-12-10');
chk('20日榜条数', vm.watch.gainers20.length, 10);
const hstc = vm.watch.gainers20.find(g => g.name === '华胜天成');
chk('华胜天成在20日榜', !!hstc, true);
chk('华胜天成20日涨幅', hstc && hstc.gain20, 110.77);
chk('华胜天成驱动归类', hstc && hstc.reason && hstc.reason.drivers, ['行业变化']);
chk('华胜天成导火索含CloudRobo', !!(hstc && hstc.reason && /CloudRobo/.test(hstc.reason.trigger || '')), true);
chk('华胜天成点火报道日期', hstc && hstc.reason && hstc.reason.date.slice(0, 10), '2026-11-17');

chk('竞价封单日期', vm.auction.date, '2026-12-10');
const s0915 = vm.auction.seals.find(s => s.slot === '0915');
const s0920 = vm.auction.seals.find(s => s.slot === '0920');
chk('09:15档已落库', !!s0915, true);
chk('09:15档入选数', s0915 && s0915.totalCount, 8);
chk('09:15档合计封单(亿)', s0915 && s0915.totalSealYi, 22.04);
chk('09:15档首只', s0915 && s0915.stocks[0].name, '中安科');
chk('09:15档首只封单(亿)', s0915 && s0915.stocks[0].sealYi, 7.36);
chk('09:20档已落库', !!s0920, true);
chk('09:20档入选数', s0920 && s0920.totalCount, 4);
chk('09:20档合计封单(亿)', s0920 && s0920.totalSealYi, 14.77);

if (fails.length) { console.error('FAILED: ' + fails.join(',')); process.exit(1); }
console.log('ALL DATA CHECKS PASSED');
