/* ============================================================
 * 生成历史数据看板
 * 输入：02_数据调研/后台数据/奶爸实说-近30天导出/*.csv
 * 输出：07_数据看板/数据分析.html（单文件，双击即开，不依赖网络）
 *
 * 用法：node automation/build-dashboard.js
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, '02_数据调研/后台数据/奶爸实说-近30天导出');
const TPL = path.join(ROOT, '07_数据看板/模板.html');
const OUT = path.join(ROOT, '07_数据看板/数据分析.html');
const JSON_OUT = path.join(ROOT, '07_数据看板/数据快照.json');

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
function toObjects(rows) {
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => {
    const o = {};
    head.forEach((h, i) => { o[h] = (r[i] || '').trim(); });
    return o;
  });
}
function load(name) {
  const f = path.join(DATA_DIR, name);
  if (!fs.existsSync(f)) throw new Error('缺少数据文件：' + f);
  return toObjects(parseCSV(fs.readFileSync(f, 'utf8')));
}
function median(arr) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function pct(n, d) { return d ? +(n / d * 100).toFixed(1) : 0; }
function pretty(yyyymmdd) {
  const s = String(yyyymmdd);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}
function norm(t) { return String(t || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ''); }

/* ---------- 发稿记录：按「日期+标题」归并 ---------- */
const artRows = load('articles_30d.csv');
const groups = new Map();
for (const r of artRows) {
  const key = `${r['发表日期']}|${r['标题']}`;
  if (!groups.has(key)) groups.set(key, { date: r['发表日期'], title: r['标题'], total: null, channels: {} });
  const g = groups.get(key);
  const ch = r['传播渠道'];
  const n = Number(r['阅读人数']) || 0;
  if (ch === '全部') g.total = n;
  else g.channels[ch] = (g.channels[ch] || 0) + n;
}
for (const g of groups.values()) {
  if (g.total == null) g.total = Object.values(g.channels).reduce((a, b) => a + b, 0);
}

/* ---------- 详情指标 ---------- */
const detailByTitle = new Map();
try {
  load('article_detail.csv').forEach(d => detailByTitle.set(norm(d['标题']), d));
} catch (e) { /* 明细可选 */ }

/* ---------- 30 天大盘 ---------- */
const dailyRows = load('daily_channel.csv');
const dailyTotal = new Map();
const channelTotal = new Map();
for (const r of dailyRows) {
  const ch = r['渠道'];
  const n = Number(r['阅读人数']) || 0;
  const d = String(r['日期']).replace(/[^0-9]/g, '');
  if (ch === '全部') dailyTotal.set(d, (dailyTotal.get(d) || 0) + n);
  else channelTotal.set(ch, (channelTotal.get(ch) || 0) + n);
}
const totalReads = [...dailyTotal.values()].reduce((a, b) => a + b, 0);

let shares = 0, saves = 0, published = 0;
try {
  for (const r of load('daily_share.csv')) {
    shares += Number(r['分享人数']) || 0;
    saves += Number(r['收藏人数']) || 0;
    published += Number(r['发表篇数']) || 0;
  }
} catch (e) { /* 分享数据可选 */ }

/* ---------- 成稿是否留存 ---------- */
const textDir = path.join(ROOT, '03_文稿/公众号');
const textIds = fs.existsSync(textDir) ? new Set(fs.readdirSync(textDir).filter(f => f.endsWith('.md')).map(f => norm(f.replace(/\.md$/, '')))) : new Set();

/* ---------- 分类（按标题关键词粗分，口径见 02_.../近30天选题复盘.md） ---------- */
const CATS = [
  { name: '季节/症状', kws: ['鼻塞', '咳嗽', '夜醒', '口水疹', '流感', '出牙', '保暖', '穿盖', '降温', '换季', '干痒', '热疹', '痱子', '湿疹', '洗澡', '浴霸', '红屁屁', '鼻涕', '发烧', '感冒', '便秘', '踢被', '羽绒', '洋葱', '冷空气'] },
  { name: '喂养操作', kws: ['辅食', '吐奶', '奶粉', '喂养', '米粉', '奶瓶', '进食', '过敏'] },
  { name: '心理/情感', kws: ['认生', '抱', '情绪', '抗挫', '胆小', '安全感', '哭', '分离'] },
  { name: '观点/议题', kws: ['考研', '账单', '内卷', '35岁', 'AI', '转型', '工资', '副业', '大厂'] }
];
function categoryOf(title) {
  for (const c of CATS) if (c.kws.some(k => title.includes(k))) return c.name;
  return '其他';
}

/* ---------- 组文章 ---------- */
const articles = [...groups.values()].map((g, idx) => {
  const d = detailByTitle.get(norm(g.title));
  const idBase = `${g.date.slice(0, 4)}${g.date.slice(4, 6)}${g.date.slice(6, 8)}`;
  return {
    id: idBase + '-' + norm(g.title).slice(0, 8) + '-' + idx,
    date: g.date,
    dateText: pretty(g.date),
    title: g.title,
    reads: g.total,
    channels: Object.entries(g.channels).sort((a, b) => b[1] - a[1]).map(([name, reads]) => ({
      name, reads, pct: pct(reads, g.total)
    })),
    completion: d && d['完读率%'] ? Number(d['完读率%']) : null,
    avgMin: d && d['平均时长(分)'] ? Number(d['平均时长(分)']) : null,
    shares: d && d['分享'] ? Number(d['分享']) : null,
    saves: d && d['收藏'] ? Number(d['收藏']) : null,
    followers: d && d['新增关注'] ? Number(d['新增关注']) : null,
    hasText: [...textIds].some(t => t.includes(norm(g.title).slice(0, 8))),
    category: categoryOf(g.title)
  };
}).sort((a, b) => b.reads - a.reads);

const reads = articles.map(a => a.reads);
const totalArticles = articles.length;
const readSum = reads.reduce((a, b) => a + b, 0);
const top5 = reads.slice(0, 5).reduce((a, b) => a + b, 0);
const recommend = channelTotal.get('推荐') || 0;

/* ---------- 分题材 ---------- */
const catMap = new Map();
for (const a of articles) {
  if (!catMap.has(a.category)) catMap.set(a.category, []);
  catMap.get(a.category).push(a);
}
const categories = [...catMap.entries()].map(([name, list]) => ({
  name,
  count: list.length,
  median: median(list.map(x => x.reads)),
  max: Math.max(...list.map(x => x.reads)),
  sum: list.reduce((s, x) => s + x.reads, 0)
})).sort((a, b) => {
  if (a.name === '其他') return 1;          // 「其他」永远排最后
  if (b.name === '其他') return -1;
  return b.median - a.median;
});
categories.forEach(c => { c.share = pct(c.sum, readSum); });

/* ---------- 趋势 ---------- */
const daily = [...dailyTotal.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, reads]) => ({
  date, label: `${Number(date.slice(4, 6))}-${date.slice(6, 8)}`, reads
}));

const data = {
  meta: {
    account: '奶爸实说',
    start: pretty(daily[0] ? daily[0].date : ''),
    end: pretty(daily[daily.length - 1] ? daily[daily.length - 1].date : ''),
    generatedAt: new Date().toLocaleString('zh-CN'),
    source: '公众号后台「内容分析」近 30 天导出',
    totalReads,
    totalArticles,
    published
  },
  kpis: [
    { label: '30 天阅读人数', value: totalReads, unit: '', note: '含全部渠道' },
    { label: '发稿篇数', value: totalArticles, unit: '篇', note: `后台登记 ${published} 篇次` },
    { label: '单篇中位阅读', value: median(reads), unit: '', note: `均值 ${Math.round(readSum / totalArticles)}` },
    { label: '最高单篇', value: Math.max(...reads), unit: '', note: articles[0] ? articles[0].title : '' },
    { label: '推荐流占比', value: pct(recommend, totalReads), unit: '%', note: `推荐 ${recommend.toLocaleString()} 次阅读` },
    { label: '头 5 篇集中度', value: pct(top5, readSum), unit: '%', note: '占总阅读' }
  ],
  insights: [
    `推荐流贡献 ${pct(recommend, totalReads)}% 阅读，粉丝仅是个位数增长——这是算法生意，不是粉丝生意。`,
    `中位阅读 ${median(reads)}，均值 ${Math.round(readSum / totalArticles)}：极少数爆款拉高整体，大部分稿子在陪跑。`,
    (() => {
      const named = categories.filter(c => c.name !== '其他');
      if (!named.length) return '';
      const best = named[0], worst = named[named.length - 1];
      return `按标题粗分，「${best.name}」中位最高（${best.median}）；「${worst.name}」最低（${worst.median}）。观点/情感类拉不动推荐流。`;
    })()
  ].filter(Boolean),
  daily,
  channels: [...channelTotal.entries()].sort((a, b) => b[1] - a[1]).map(([name, reads]) => ({
    name, reads, pct: pct(reads, totalReads)
  })),
  articles,
  categories,
  shares,
  saves
};

if (!fs.existsSync(TPL)) throw new Error('缺少页面模板：' + TPL);
let html = fs.readFileSync(TPL, 'utf8');
if (!html.includes('/*__DATA__*/')) throw new Error('模板缺少 /*__DATA__*/ 占位符');
html = html.replace('/*__DATA__*/ null', JSON.stringify(data));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
fs.writeFileSync(JSON_OUT, JSON.stringify(data, null, 2), 'utf8');

console.log(`看板已生成：${path.relative(ROOT, OUT)}`);
console.log(`数据：${data.meta.start} ~ ${data.meta.end}｜${totalArticles} 篇｜${totalReads.toLocaleString()} 阅读｜推荐 ${pct(recommend, totalReads)}%`);
