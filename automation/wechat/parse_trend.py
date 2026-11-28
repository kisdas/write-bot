#!/usr/bin/env python3
"""把公众号后台导出的《内容分析_近30天趋势.xls》拆成三个分析用 CSV。

用法：
    python3 automation/wechat/parse_trend.py <xls路径> <输出目录>

输出：articles_30d.csv / daily_channel.csv / daily_share.csv
依赖：xlrd（已随仓库放在 automation/vendor）
"""
import csv
import json
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(BASE, "..", "vendor"))

try:
    import xlrd
except ImportError:
    print("缺少 xlrd：请运行 python3 -m pip install --target automation/vendor xlrd==2.0.2", file=sys.stderr)
    sys.exit(1)


def parse(path):
    wb = xlrd.open_workbook(path)
    sh = wb.sheet_by_index(0)
    rows = [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(sh.nrows)]
    if len(rows) < 4:
        raise ValueError("表格式不对，前 3 行应是表头")

    daily, shares, arts = [], [], {}
    for r in rows[3:]:
        r = list(r) + [""] * (15 - len(r))
        if r[1]:
            daily.append((str(r[1])[:10], str(r[2]).strip(), float(r[3] or 0)))
        if r[5]:
            shares.append((str(r[5])[:10], float(r[6] or 0), float(r[7] or 0),
                           float(r[8] or 0), float(r[9] or 0)))
        if r[13]:
            key = (str(r[12])[:10], str(r[13]).strip())
            arts.setdefault(key, {})[str(r[11]).strip()] = float(r[14] or 0)
    return daily, shares, arts


def main():
    if len(sys.argv) < 3:
        print("用法：parse_trend.py <xls> <输出目录>", file=sys.stderr)
        return 1
    xls, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    daily, shares, arts = parse(xls)

    with open(os.path.join(out, "daily_channel.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["日期", "渠道", "阅读人数"])
        w.writerows(daily)

    with open(os.path.join(out, "daily_share.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["日期", "分享人数", "跳转阅读原文", "收藏人数", "发表篇数"])
        w.writerows(shares)

    rows = []
    for (date, title), chans in arts.items():
        for ch, v in chans.items():
            rows.append([date, ch, title, v])
    with open(os.path.join(out, "articles_30d.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["发表日期", "传播渠道", "标题", "阅读人数"])
        w.writerows(rows)

    titles = {t for (_, t) in arts}
    total = sum(v for (_, ch, _, v) in [(0, ch, 0, v) for (d, t), cs in arts.items() for ch, v in cs.items()] if ch == "全部")
    print(json.dumps({
        "dailyRows": len(daily),
        "shareRows": len(shares),
        "articles": len(titles),
        "totalReads": int(total),
        "out": out,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
