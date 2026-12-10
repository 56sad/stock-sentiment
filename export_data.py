#!/usr/bin/env python3
"""把「炒股情绪空间」(chao-gu-qing-xu-kong-jian) 的 getState 数据导出为网站用的 data.json。

网站（GitHub Pages 静态页）不再自己拉行情现算，改为直接渲染这份与空间完全一致的数据，
保证两边数值与文案一模一样。同步 cron 的流程：
  1) 调用空间 getState 动作，把工具原始输出（含 {"data": {...}, "ok": true} 包装）存为文件；
  2) python3 export_data.py <raw.json> [out.json]  生成 data.json；
  3) data.json 有变化才 git commit / push。

导出的内容（空间数据的子集，足够网站全部卡片渲染）：
  day     —— 最近一个完整交易日的情绪日记录（阶段/涨跌停/梯队/板块/最早涨停/消息刺激/
             analysis 全文：赚钱/亏钱效应、风险标记、次日推演、观察点、情绪标等）
  review  —— 与 day 同日的自动复盘（source=auto 优先）
  watch   —— 最新盯盘快照（指数/涨跌停计数/涨跌幅榜/20 日榜及原因/消息刺激/主线判定/快讯）
  auction —— 最近一日的竞价封单快照（auctionSealDate + 各时点档位）
  syncedAt—— 本次导出时间（UTC ISO），页面据此显示同步时间与新鲜度。
空间的 watchlist（自选股）不在导出范围：网站自选股是访客浏览器本地数据，两边互不覆盖。
"""
import json
import os
import pathlib
import sys
from datetime import datetime, timezone

HERE = pathlib.Path(__file__).parent


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: export_data.py <getstate-raw.json> [out.json]", file=sys.stderr)
        return 2
    raw = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    data = raw.get("data", raw)
    out_path = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "data.json"

    days = data.get("days") or []
    if not days:
        print("ERROR: getState 返回里没有 days，拒绝导出空数据", file=sys.stderr)
        return 1
    day = days[0]
    for field in ("date", "ztCount", "dtCount", "zbCount", "suggestedStage"):
        if day.get(field) is None:
            print(f"ERROR: day 记录缺少字段 {field}，拒绝导出", file=sys.stderr)
            return 1

    reviews = data.get("reviews") or []
    review = None
    for r in reviews:
        if r.get("date") == day["date"] and r.get("source") == "auto":
            review = r
            break
    if review is None:
        for r in reviews:
            if r.get("date") == day["date"]:
                review = r
                break

    out = {
        "syncedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "source": "muse-space:chao-gu-qing-xu-kong-jian/getState",
        "day": day,
        "review": review,
        "watch": data.get("watch"),
        "auctionDate": data.get("auctionSealDate"),
        "auctionSeals": data.get("auctionSeals") or [],
    }
    text = json.dumps(out, ensure_ascii=False, indent=1)
    # 原子写：先写同目录临时文件再 os.replace，避免写一半被打断时留下损坏的 data.json
    # 覆盖线上好数据；校验已在上方完成（数据缺失/不完整时在写盘前就 return 1，不动旧文件）。
    tmp_path = out_path.with_name(out_path.name + ".tmp")
    tmp_path.write_text(text + "\n", encoding="utf-8")
    os.replace(tmp_path, out_path)

    seals = out["auctionSeals"]
    slots = ",".join(
        f"{s.get('slotLabel') or s.get('slot')}({s.get('totalCount')}只/{s.get('totalSealYi')}亿)"
        for s in seals
    )
    w = out.get("watch") or {}
    print(
        f"exported -> {out_path} ({len(text)} bytes)\n"
        f"  day: {day['date']} 阶段={day.get('suggestedStage')} "
        f"涨停={day.get('ztCount')} 跌停={day.get('dtCount')} 炸板={day.get('zbCount')} "
        f"最高={day.get('maxLb')}板 溢价={day.get('premiumPct')}\n"
        f"  review: {review['date'] if review else '无'}\n"
        f"  watch: tradeDate={w.get('tradeDate')} capturedAt={w.get('capturedAt')} "
        f"gainers20={len(w.get('gainers20') or [])}\n"
        f"  auction: date={out['auctionDate']} slots=[{slots}]"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
