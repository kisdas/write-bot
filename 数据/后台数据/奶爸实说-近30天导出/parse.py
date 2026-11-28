#!/usr/bin/env python3
"""把公众号后台导出的近30天明细与单篇详情页文本整理成可分析的 CSV。"""
import csv, glob, json, os, re
import xlrd

BASE = os.path.dirname(os.path.abspath(__file__))
XLS = os.path.join(BASE, "内容分析_近30天趋势.xls")

LABELS = ["推荐", "聊天会话", "公众号消息", "公众号主页", "朋友圈", "其它", "搜一搜"]


def parse_trend():
    wb = xlrd.open_workbook(XLS)
    sh = wb.sheet_by_index(0)
    rows = [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(sh.nrows)]
    daily, shares, arts = [], [], {}
    for r in rows[3:]:
        if r[1]:
            daily.append((str(r[1])[:10], str(r[2]), float(r[3] or 0)))
        if r[5]:
            shares.append((str(r[5])[:10], float(r[6] or 0), float(r[7] or 0),
                           float(r[8] or 0), float(r[9] or 0)))
        if r[13]:
            key = (str(r[12]), str(r[13]).strip())
            arts.setdefault(key, {})[str(r[11]).strip()] = float(r[14] or 0)
    return daily, shares, arts


def parse_detail(path):
    s = open(path).read()
    def g(p):
        m = re.search(p, s)
        return float(m.group(1)) if m else None
    # 渠道构成：图例块后紧跟百分比块，按顺序配对
    chan = {}
    blk = re.search(r"阅读渠道构成\n(.*?)转化分析", s, re.S)
    if blk:
        body = blk.group(1)
        labels = [x for x in re.findall(r"^(推荐|聊天会话|公众号消息|公众号主页|朋友圈|其它|搜一搜|视频号|小程序)$", body, re.M)]
        pcts = re.findall(r"^([\d.]+)%$", body, re.M)
        # 去掉坐标轴的刻度百分比（0%、20%…），取重复标签后的那一段
        for lb, p in zip(labels, pcts[-len(labels):] if len(pcts) >= len(labels) else pcts):
            chan[lb] = float(p)
    return dict(
        title=re.split(r" 发表时间", s.split("\n")[0])[0].strip(),
        date=(lambda m: m.group(1) if m else "")(re.search(r"发表时间：(\d{4}/\d{2}/\d{2})", s)),
        read=g(r"阅读\n([\d,]+) 人"),
        dur=g(r"平均阅读时长\n([\d.]+) 分钟"),
        finish=g(r"完读率\n(\d+)%"),
        newfans=g(r"新增关注\n(\d+) 人"),
        share=g(r"分享\n([\d,]+) 人"),
        collect=g(r"收藏\n([\d,]+) 人"),
        comment=g(r"留言\n([\d,]+) 条"),
        listen=g(r"听全文\n([\d,]+) 人"),
        sub_conv=g(r"订阅漏斗分析\n([\d.]+)%"),
        share_spread=g(r"分享扩散分析\n([\d.]+)%"),
        chan=chan,
    )


def main():
    daily, shares, arts = parse_trend()
    with open(os.path.join(BASE, "daily_channel.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["日期", "渠道", "阅读人数"]); w.writerows(daily)
    with open(os.path.join(BASE, "daily_share.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["日期", "分享人数", "跳转阅读原文", "收藏人数", "发表篇数"]); w.writerows(shares)

    out = []
    for (date, title), d in arts.items():
        for ch, v in d.items():
            out.append({"发表日期": date, "传播渠道": ch, "标题": title, "阅读人数": v})
    with open(os.path.join(BASE, "articles_30d.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["发表日期", "传播渠道", "标题", "阅读人数"]); w.writeheader(); w.writerows(out)

    det = []
    for p in sorted(glob.glob(os.path.join(BASE, "details", "*.txt"))):
        r = parse_detail(p); r["file"] = os.path.basename(p); det.append(r)
    with open(os.path.join(BASE, "article_detail.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["标题", "发表日", "阅读", "平均时长(分)", "完读率%", "新增关注", "分享", "收藏", "留言", "听全文", "订阅漏斗%", "分享扩散%", "渠道构成"])
        for r in det:
            w.writerow([r["title"], r["date"], r["read"], r["dur"], r["finish"], r["newfans"],
                        r["share"], r["collect"], r["comment"], r["listen"], r["sub_conv"],
                        r["share_spread"], json.dumps(r["chan"], ensure_ascii=False)])
    print(json.dumps(det, ensure_ascii=False, indent=1))

    # 汇总口径
    print("\n=== 汇总 ===")
    tot = {}
    for _, ch, v in daily:
        tot[ch] = tot.get(ch, 0) + v
    print("30天各渠道阅读合计:", {k: int(v) for k, v in tot.items()})
    print("30天分享合计:", int(sum(s[1] for s in shares)), "收藏:", int(sum(s[3] for s in shares)),
          "跳原文:", int(sum(s[2] for s in shares)), "发表篇次:", int(sum(s[4] for s in shares)))
    uniq = {}
    for o in out:
        if o["传播渠道"] == "全部":
            uniq[o["标题"]] = max(uniq.get(o["标题"], 0), o["阅读人数"])
    print("有阅读的文章数:", len(uniq), "阅读合计:", int(sum(uniq.values())))


if __name__ == "__main__":
    main()
