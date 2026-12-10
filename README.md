# 炒股情绪空间 · 网站版

公开静态网站，与 Muse 里的私有「炒股情绪空间」并存。**自 2026-12-10 起，网站不再自行拉行情计算，改为直接渲染空间导出的数据，两边数据一模一样。**

- 数据链：同步任务（cron `site-stock-sentiment-sync`，工作日 09:10–15:40 每 1 分钟）调用空间 getState → `python3 export_data.py <raw.json> data.json` 生成 `data.json` → 有变化才 commit/push；空间盯盘（cron `space-chao-gu-qing-xu-watch`）同样每 1 分钟刷新；页面每 30 秒以 `cache: no-store` + 时间戳参数重新读取同源 `data.json` 渲染，顶部与页脚显示同步时间。端到端延迟约 1–3 分钟。
- 内容（全部取空间已存结论，口径为 k总情绪体系）：六阶段情绪周期与大盘周期、赚钱/亏钱效应判定、连板梯队、板块涨停分布、主线判断、消息刺激拉升、20 日涨幅前十及空间侧原因（主要消息导火索 + 驱动归类）、竞价封单三档快照（09:15/09:20/09:25，空间抓取口径）、自动复盘结论（次日推演/明日观察点）、风险标记与昨日跌停修复、盯盘快照（涨/跌幅榜、快讯）。只保留看盘有用的内容：不含体系手册与历史复盘归档。
- 例外：自选股盯盘是访客浏览器本地数据（localStorage + 实时行情），不在同步范围内，与空间互不覆盖。
- 无后台：不推送（主线微信推送是空间侧功能）。空间数据缺失或同步过期时，页面如实标注，不用自算数据冒充。
- 仅供学习复盘，不构成投资建议。

构建：`python3 build.py` 将 core.js / app.js 内联进 template.html 生成 index.html（data.json 是独立文件，更新数据无需重新构建）。
测试：`node test_offline.js`（2026-12-04 三池 → core.analyzeDay 历史口径回归）、`node test_auction.js`（竞价封单口径）、`node test_data.js`（空间导出样本 → buildViewModel 与空间原值逐项核对）。
