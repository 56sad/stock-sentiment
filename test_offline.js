/* 离线验证：把 2026-12-04 真实三池数据喂给 core.analyzeDay，
   核对结论与 Muse 炒股情绪空间当日判定一致（退潮 / 涨停37 / 跌停57 / 炸板27 / 炸板率42%）。 */
const fs = require('fs');
const core = require('./core.js');

function loadPool(name) {
  const d = JSON.parse(fs.readFileSync(__dirname + '/fixtures/' + name + '_20261204.json', 'utf8'));
  return { pool: d.data.pool, tc: d.data.tc };
}
const zt = loadPool('zt'), dt = loadPool('dt'), zb = loadPool('zb');

// 2026-12-04 已知盘面（来自空间当日复盘，公开数据）
const r = core.analyzeDay({
  ztPool: zt.pool, dtPool: dt.pool, zbPool: zb.pool,
  ztCount: zt.tc, dtCount: dt.tc, zbCount: zb.tc,
  indices: { sh: { pct: -1.24 }, hs300: { pct: -1.33 } },
  breadth: { up: 460, down: 5095 },
  premium: -3.01,
  dtRepair: { avgPct: -7.03, upCount: 2, escapedCount: 4, stillCount: 11, total: 15 }
});

let fails = [];
function chk(label, got, want) {
  const ok = got === want;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + label + ': got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want));
  if (!ok) fails.push(label);
}
chk('涨停数', r.ztCount, 37);
chk('跌停数', r.dtCount, 57);
chk('炸板数', r.zbCount, 27);
chk('炸板率', Math.round(r.brokenRate * 100), 42);
chk('情绪阶段', r.stage, '退潮');
chk('最高连板', r.maxBoard, 3);
chk('赚钱效应', r.moneyEffect.label, '弱');
chk('亏钱效应', r.lossEffect.label, '强');
chk('主线触发', r.mainline && r.mainline.triggered, false);
chk('最强板块涨停数', r.mainline && r.mainline.count, 3);
console.log('最早涨停前3:', r.earliest.slice(0, 3).map(s => s.name + ' ' + s.time + ' ' + s.boards + '板').join(' | '));
console.log('梯队:', r.ladder.map(l => l.boards + '板x' + l.stocks.length).join(' '));
console.log('阶段理由:', r.stageReasons.join('；'));

// 原因解析冒烟测试
const reason = core.resolveGainerReason('神州信息', [
  { date: '2026-12-03 11:26:16', title: '量子科技概念异动拉升 神州信息直线涨停', content: '量子科技概念异动拉升，神州信息直线涨停。消息面上，Anthropic提出了量子攻击算法，涉及后量子密码标准。', url: 'https://finance.eastmoney.com/a/x.html', media: '东方财富网' },
  { date: '2026-12-04 09:30:00', title: '神州信息涨停', content: '神州信息涨停，成交活跃。', url: '', media: '' }
], '2026-11-16');
console.log('导火索测试:', reason ? (reason.triggerDate + ' | ' + reason.trigger + ' | 驱动=' + reason.drivers.join(',')) : 'null');
if (!reason || reason.triggerDate !== '2026-12-03') fails.push('导火索');

if (fails.length) { console.error('FAILED: ' + fails.join(',')); process.exit(1); }
console.log('ALL CHECKS PASSED');
