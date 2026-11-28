#!/usr/bin/env node
/* ============================================================
 * 后台数据摘要（不生成 HTML，直接把结论打到终端）
 *
 *   node tools/report.js          # 输出可读摘要
 *   node tools/report.js --json   # 输出聚合后的 JSON，便于二次分析
 *
 * 数据源：02_数据调研/后台数据/奶爸实说-近30天导出/*.csv
 * 口径：
 *   - 单篇阅读取 articles_30d.csv 里「传播渠道=全部」的行，避免渠道行重复计数；
 *   - 渠道构成取非「全部」的渠道行求和；
 *   - 每日总量取 daily_channel.csv 按日期汇总。
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, '02_数据调研/后台数据/奶爸实说-近30天导出');
const JSON_MODE = process.argv.includes('--json');

/* ---------- CSV ---------- */
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => String(v).trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(v => String(v).trim() !== '')) rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map(h => String(h).trim());
  return rows.slice(1).map(r => {
    const o = {};
    head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : String(r[i]).trim(); });
    return o;
  });
}

function readCSV(name) {
  const p = path.join(DATA_DIR, name);
  if (!fs.existsSync(p)) return [];
  return parseCSV(fs.readFileSync(p, 'utf8'));
}

/* ---------- 格式化 ---------- */
const num = v => {
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
};
const fmt = n => num(n).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '-');
const normDate = s => {
  const t = String(s).trim();
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
  if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(t)) {
    const [y, m, d] = t.split('/');
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  return t;
};
const short = (s, n = 30) => {
  const t = String(s || '');
  return t.length > n ? t.slice(0, n) + '…' : t;
};

/* ---------- 聚合 ---------- */
const arts = readCSV('articles_30d.csv');
const daily = readCSV('daily_channel.csv');
const share = readCSV('daily_share.csv');
const detail = readCSV('article_detail.csv');

// 单篇（按阅读排序；一行「全部」即一篇，不按标题去重，避免同名两篇被合并）
const allRows = arts.filter(r => r['传播渠道'] === '全部')
  .map(r => ({ date: normDate(r['发表日期']), title: r['标题'], reads: num(r['阅读人数']) }));
const articles = allRows.slice().sort((a, b) => b.reads - a.reads);

// 渠道
const channelSum = {};
arts.filter(r => r['传播渠道'] && r['传播渠道'] !== '全部')
  .forEach(r => { channelSum[r['传播渠道']] = (channelSum[r['传播渠道']] || 0) + num(r['阅读人数']); });
const channelTotal = Object.values(channelSum).reduce((a, b) => a + b, 0);
const totalReads = articles.reduce((a, b) => a + b.reads, 0) || channelTotal;
const channels = Object.entries(channelSum).sort((a, b) => b[1] - a[1])
  .map(([name, reads]) => ({ name, reads, share: pct(reads, channelTotal || totalReads) }));

// 每日
const daySum = {};
daily.forEach(r => {
  const d = normDate(r['日期']);
  daySum[d] = (daySum[d] || 0) + num(r['阅读人数']);
});
const days = Object.keys(daySum).sort();
const values = days.map(d => daySum[d]);
const peak = days.reduce((best, d) => (daySum[d] > (daySum[best] ?? -1) ? d : best), days[0]);
const dayAvg = days.length ? totalReads / days.length : 0;

// 周趋势
const weekly = [];
if (days.length) {
  const base = new Date(days[0] + 'T00:00:00');
  days.forEach(d => {
    const idx = Math.floor((new Date(d + 'T00:00:00') - base) / 86400000 / 7);
    if (!weekly[idx]) weekly[idx] = { start: d, end: d, reads: 0 };
    weekly[idx].end = d;
    weekly[idx].reads += daySum[d];
  });
}

// 完读率
const completion = detail
  .map(r => ({
    title: r['标题'],
    date: normDate(r['发表日']),
    reads: num(r['阅读']),
    rate: r['完读率%'] === '' ? null : num(r['完读率%']),
    avgMin: num(r['平均时长(分)'])
  }))
  .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));

// 分享/收藏/关注
const sums = share.reduce((acc, r) => {
  acc.share += num(r['分享人数']);
  acc.collect += num(r['收藏人数']);
  acc.posted += num(r['发表篇数']);
  return acc;
}, { share: 0, collect: 0, posted: 0 });
const newFollowers = detail.reduce((a, r) => a + num(r['新增关注']), 0);

const payload = {
  range: { start: days[0] || '', end: days[days.length - 1] || '', days: days.length },
  totals: { reads: totalReads, dailyAvg: Number(dayAvg.toFixed(1)), peak: peak || '', peakReads: peak ? daySum[peak] : 0, articles: articles.length },
  channels,
  topArticles: articles.slice(0, 8),
  bottomArticles: articles.slice(-5),
  weekly,
  completion,
  engagement: { share: sums.share, collect: sums.collect, newFollowers, posted: sums.posted },
  daily: days.map(d => ({ date: d, reads: daySum[d] }))
};

if (JSON_MODE) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}

/* ---------- 输出 ---------- */
const L = [];
L.push('公众号后台数据摘要');
L.push(`数据源：${path.relative(ROOT, DATA_DIR)}`);
if (!articles.length) {
  console.log(L.join('\n') + '\n\n没读到 articles_30d.csv，检查文件是否存在。');
  process.exit(1);
}
L.push(`区间：${payload.range.start} ~ ${payload.range.end}（${payload.range.days} 天）`);
L.push('');
L.push(`总量：${fmt(totalReads)} 阅读 ｜ 日均 ${fmt(dayAvg)} ｜ 峰值 ${peak}（${fmt(daySum[peak])}）`);
L.push(`样本：${articles.length} 篇成稿 ｜ 分享 ${fmt(sums.share)} ｜ 收藏 ${fmt(sums.collect)} ｜ 新增关注 ${fmt(newFollowers)}`);
L.push('');
L.push('渠道构成');
channels.slice(0, 8).forEach(c => L.push(`  ${c.name.padEnd(6, '　')} ${fmt(c.reads).padStart(7)}  ${c.share}`));
L.push('');
L.push('单篇阅读 Top5');
articles.slice(0, 5).forEach((a, i) => L.push(`  ${i + 1}. ${fmt(a.reads).padStart(6)}  ${a.date}  ${short(a.title, 26)}`));
L.push('');
if (completion.length) {
  L.push('完读率（有明细的篇目）');
  completion.forEach((c, i) => L.push(`  ${i + 1}. ${c.rate === null ? '  -  ' : c.rate.toFixed(1) + '%'}  ${c.reads >= 0 ? fmt(c.reads) + ' 阅读' : ''}  ${short(c.title, 24)}`));
  L.push('');
}
L.push('周趋势');
weekly.forEach(w => L.push(`  ${w.start.slice(5)} ~ ${w.end.slice(5)}  ${fmt(w.reads).padStart(7)}`));
L.push('');
L.push('下一步：需要按题材、月龄或标题结构拆分时，用 --json 取数再算，不要生成 HTML。');
console.log(L.join('\n'));
