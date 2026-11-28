/* ============================================================
 * 历史发稿记录同步
 * 来源：默认工作区（~/Documents/deepseek-harness/default-workspace）
 *   - wechat-archive/naiba-shishuo-stats/   公众号后台近 30 天导出
 *   - wx-format/posts/                      已排版的公众号成稿
 * 目标：本工作区的 02_数据调研 / 03_文稿 / 04_插图素材 / 06_发布归档
 *
 * 用法：
 *   node automation/import-history.js            # 执行
 *   node automation/import-history.js --dry      # 只打印计划
 *   node automation/import-history.js <其他工作区路径>
 * 可重复执行：同一编号文件覆盖，台账按编号去重。
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');
const store = require('./store');

const ROOT = path.resolve(__dirname, '..');
const DRY = process.argv.includes('--dry');
const argPath = process.argv.slice(2).find(a => !a.startsWith('--'));
const SRC = argPath || process.env.DSH_HISTORY_SRC || path.join(os.homedir(), 'Documents/deepseek-harness/default-workspace');
const STATS = path.join(SRC, 'wechat-archive/naiba-shishuo-stats');
const POSTS = path.join(SRC, 'wx-format/posts');
const ACCOUNT = '奶爸实说';

function fail(msg) { console.error('同步中止：' + msg); process.exit(1); }
function ensureDir(rel) { const d = path.join(ROOT, rel); if (!DRY) fs.mkdirSync(d, { recursive: true }); return d; }
function writeFile(rel, content) {
  if (DRY) { console.log('  [写入] ' + rel); return; }
  const full = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}
function copyFile(src, dstRel) {
  if (DRY) { console.log('  [复制] ' + dstRel); return; }
  const dst = path.join(ROOT, dstRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
function copyTree(src, dstRel) {
  let n = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const s = path.join(src, e.name);
    const d = dstRel + '/' + e.name;
    if (e.isDirectory()) { ensureDir(d); n += copyTree(s, d); }
    else { copyFile(s, d); n++; }
  }
  return n;
}

/* ---------- CSV ---------- */
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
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
function csvCell(v) { return `"${String(v == null ? '' : v).replace(/"/g, '""')}"`; }

/* ---------- 工具 ---------- */
function normTitle(t) { return String(t || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ''); }
function prettyDate(yyyymmdd) {
  const s = String(yyyymmdd);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}
function dateFromMtime(p) {
  const d = fs.statSync(p).mtime;
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
}
function stripHeading(md) {
  let text = String(md).replace(/\r\n/g, '\n');
  text = text.replace(/^#\s+.*\n+/, '');
  // 纯图片行剥离（原图不在本工作区，避免留下坏链接）
  text = text.split('\n').filter(line => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line)).join('\n');
  return text.trim();
}
/* 同一篇与不同篇分得开：同日期+同标题复用编号，撞号才加 -2、-3 */
const idByKey = new Map();
const usedIds = new Set();
function idFor(date, title) {
  const key = `${date}|${normTitle(title)}`;
  if (idByKey.has(key)) return idByKey.get(key);
  const base = store.makeId({ account: ACCOUNT, title, date });
  let id = base, n = 2;
  while (usedIds.has(id)) id = `${base}-${n++}`;
  usedIds.add(id);
  idByKey.set(key, id);
  return id;
}

function mainTitle(md) {
  const m = String(md).match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : '';
}

/* ============================================================ */
if (!fs.existsSync(STATS)) fail(`找不到后台数据目录：${STATS}`);
if (!fs.existsSync(POSTS)) fail(`找不到成稿目录：${POSTS}`);

console.log(`来源：${SRC}`);
console.log(`模式：${DRY ? '预览（不写文件）' : '写入'}\n`);

/* ---------- 1. 后台导出整体归档到 02 ---------- */
const statsFiles = [];
(function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const s = path.join(dir, e.name);
    if (e.isDirectory()) walk(s, rel + '/' + e.name);
    else statsFiles.push(rel + '/' + e.name);
  }
})(STATS, '');
const statsDst = `02_数据调研/后台数据/${ACCOUNT}-近30天导出`;
console.log(`[1/5] 后台导出 ${statsFiles.length} 个文件 → ${statsDst}/`);
copyTree(STATS, statsDst);

/* ---------- 2. 选题复盘 → 调研笔记 ---------- */
const recapSrc = path.join(STATS, '近30天选题复盘.md');
if (fs.existsSync(recapSrc)) {
  writeFile(`02_数据调研/调研笔记/${ACCOUNT}-近30天选题复盘.md`,
    `> 来源：${recapSrc}\n> 同步时间：${new Date().toLocaleString('zh-CN')}\n\n` +
    fs.readFileSync(recapSrc, 'utf8'));
  console.log('[2/5] 选题复盘 → 02_数据调研/调研笔记/');
} else {
  console.log('[2/5] 未找到选题复盘，跳过');
}

/* ---------- 3. 解析发稿记录 ---------- */
const artRows = toObjects(parseCSV(fs.readFileSync(path.join(STATS, 'articles_30d.csv'), 'utf8')));
const detailRows = fs.existsSync(path.join(STATS, 'article_detail.csv'))
  ? toObjects(parseCSV(fs.readFileSync(path.join(STATS, 'article_detail.csv'), 'utf8')))
  : [];

// 按「日期+标题」归并：优先取「全部」渠道行；没有则把各渠道相加
const groups = new Map();
for (const r of artRows) {
  const key = `${r['发表日期']}|${r['标题']}`;
  if (!groups.has(key)) groups.set(key, { date: r['发表日期'], title: r['标题'], total: null, channels: {} });
  const g = groups.get(key);
  const ch = r['传播渠道'];
  const n = Number(r['阅读人数']) || 0;
  if (ch === '全部') g.total = n;
  else { g.channels[ch] = (g.channels[ch] || 0) + n; }
}
for (const g of groups.values()) {
  if (g.total == null) g.total = Object.values(g.channels).reduce((a, b) => a + b, 0);
}

const detailByTitle = new Map();
detailRows.forEach(d => detailByTitle.set(normTitle(d['标题']), d));

const records = [...groups.values()].sort((a, b) => b.date.localeCompare(a.date));
console.log(`[3/5] 解析出发稿记录 ${records.length} 篇（${prettyDate(records[records.length - 1].date)} ~ ${prettyDate(records[0].date)}）`);

/* ---------- 4. 历史成稿 → 03 + 04，并建立标题索引 ---------- */
let indexRows = [];
const indexPath = path.join(POSTS, 'INDEX.md');
if (fs.existsSync(indexPath)) {
  indexRows = fs.readFileSync(indexPath, 'utf8').split('\n')
    .filter(l => /^\|/.test(l) && !/^\|\s*-/.test(l))
    .map(l => l.split('|').map(x => x.trim()))
    .filter(c => c.length >= 6 && c[4] && c[4] !== '日期');
}
const indexBySlug = new Map(indexRows.map(c => [c[1], { title: c[2], status: c[3], date: c[4] }]));

const postDirs = fs.readdirSync(POSTS, { withFileTypes: true })
  .filter(e => e.isDirectory() && !e.name.startsWith('.'))
  .map(e => e.name);

const postByNorm = new Map();
const postSynced = [];
let coverCount = 0;

for (const slug of postDirs) {
  const mdPath = path.join(POSTS, slug, `${slug}.md`);
  if (!fs.existsSync(mdPath)) continue;
  const md = fs.readFileSync(mdPath, 'utf8');
  const title = mainTitle(md) || (indexBySlug.get(slug) || {}).title || slug;
  const meta = indexBySlug.get(slug) || {};
  const date = (meta.date || '').replace(/-/g, '') || dateFromMtime(path.join(POSTS, slug));
  const id = idFor(date, title);
  const body = stripHeading(md);

  writeFile(`03_文稿/公众号/${id}.md`,
`# ${title}

- 稿件编号：${id}
- 账号：${ACCOUNT}
- 平台：公众号
- 状态：${meta.status || '历史成稿'}
- 原目录：${path.join(POSTS, slug)}（默认工作区）
- 同步时间：${new Date().toLocaleString('zh-CN')}
- 说明：正文中的配图已剥离，原图见原目录 figs/；封面已复制到 04_插图素材/已生成/

---

${body}
`);

  // 封面
  const figs = path.join(POSTS, slug, 'figs');
  if (fs.existsSync(figs)) {
    const covers = fs.readdirSync(figs).filter(f => /^cover.*\.(jpe?g|png)$/i.test(f) && !/_raw|inline|-1080|-900x|-383x/i.test(f));
    const pick = covers.find(f => /^cover\.(jpe?g|png)$/i.test(f)) || covers[0];
    if (pick) {
      copyFile(path.join(figs, pick), `04_插图素材/已生成/${id}/${pick}`);
      coverCount++;
    }
  }

  postByNorm.set(normTitle(title), { id, slug, title });
  postSynced.push({ slug, id, title, date, status: meta.status || '历史成稿' });
}
console.log(`[4/5] 同步历史成稿 ${postSynced.length} 篇，封面 ${coverCount} 张 → 03_文稿/公众号/、04_插图素材/已生成/`);

/* ---------- 5. 发布归档 + 台账 ---------- */
function dayNum(yyyymmdd) {
  return Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8)) / 86400000;
}
/** 找到一条后台记录对应的历史成稿：先精确标题，再「日期 ±1 天 + 标题前 8 字相同」 */
function matchPost(rec) {
  const exact = postByNorm.get(normTitle(rec.title));
  if (exact) return exact;
  const a = normTitle(rec.title);
  for (const p of postSynced) {
    const b = normTitle(p.title);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (i >= 8 && Math.abs(dayNum(p.date) - dayNum(rec.date)) <= 1) return p;
  }
  return null;
}

const ledgerPath = path.join(ROOT, '06_发布归档/发布记录.csv');
const ledger = new Map();
if (fs.existsSync(ledgerPath)) {
  const rows = parseCSV(fs.readFileSync(ledgerPath, 'utf8'));
  const objs = rows.length > 1 ? toObjects(rows) : [];
  objs.forEach(o => { if (o['编号']) ledger.set(o['编号'], o); });
}

let archived = 0;
for (const rec of records) {
  const id = idFor(rec.date, rec.title);
  const post = matchPost(rec);

  const d = detailByTitle.get(normTitle(rec.title));
  const chLines = Object.entries(rec.channels)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `- ${k}：${v}`)
    .join('\n');
  const detailLines = d
    ? `- 完读率：${d['完读率%'] ? d['完读率%'] + '%' : '—'}
- 平均阅读时长：${d['平均时长(分)'] || '—'} 分钟
- 分享：${d['分享'] || '—'}　收藏：${d['收藏'] || '—'}　新增关注：${d['新增关注'] || '—'}`
    : '- 明细指标：未导出';

  writeFile(`06_发布归档/已发布/${id}.md`,
`# 发布记录：${rec.title}

- 稿件编号：${id}
- 账号：${ACCOUNT}
- 平台：公众号
- 发表日期：${prettyDate(rec.date)}
- 阅读人数：${rec.total}
- 正文：${post ? `已同步，见 03_文稿/公众号/${post.id}.md（可能为发布前后的版本）` : '未留存（仅有后台记录）'}
- 数据来源：公众号后台「内容分析」近 30 天导出（${STATS}）

## 后台指标
${detailLines}

## 渠道构成
${chLines || '- 无渠道明细'}
`);
  archived++;

  ledger.set(id, {
    '编号': id,
    '时间': prettyDate(rec.date),
    '平台': '公众号',
    '账号': ACCOUNT,
    '标题': rec.title
  });
}

const ledgerRows = [...ledger.values()].sort((a, b) => String(b['编号']).slice(0, 8).localeCompare(String(a['编号']).slice(0, 8)));
writeFile('06_发布归档/发布记录.csv',
  '编号,时间,平台,账号,标题\n' +
  ledgerRows.map(r => [r['编号'], r['时间'], r['平台'], r['账号'], r['标题']].map(csvCell).join(',')).join('\n') + '\n');

const linkedCount = new Set(records.map(r => { const m = matchPost(r); return m && m.id; }).filter(Boolean)).size;
console.log(`[5/5] 发布归档 ${archived} 篇（其中 ${linkedCount} 篇有正文），台账共 ${ledgerRows.length} 行`);

/* ---------- 同步说明 ---------- */
const unmatched = postSynced.filter(p => !records.some(r => { const m = matchPost(r); return m && m.id === p.id; }));
writeFile('06_发布归档/历史同步说明.md',
`# 历史发稿记录同步说明

- 同步时间：${new Date().toLocaleString('zh-CN')}
- 来源工作区：${SRC}
- 后台导出：\`02_数据调研/后台数据/${ACCOUNT}-近30天导出/\`
- 发稿记录：${records.length} 篇（${prettyDate(records[records.length - 1].date)} ~ ${prettyDate(records[0].date)}），写入 \`06_发布归档/已发布/\`
- 历史成稿：${postSynced.length} 篇，写入 \`03_文稿/公众号/\`，封面 ${coverCount} 张进 \`04_插图素材/已生成/\`
- 台账：\`06_发布归档/发布记录.csv\`（共 ${ledgerRows.length} 行，按编号去重）

> 说明：后台导出的 CSV 里部分长标题被截断，归档标题按导出原样保留；06_发布归档/已发布/ 的指标取自后台，正文只有已排版成稿的篇目才有。

## 与后台记录对应上的成稿
${(() => {
  const linked = postSynced.filter(p => records.some(r => matchPost(r) && matchPost(r).id === p.id));
  return linked.length ? linked.map(p => `- ${prettyDate(p.date)}｜${p.title}｜\`${p.id}\`｜${p.status}`).join('\n') : '- 无';
})()}

## 历史成稿（已进 03_文稿/公众号/）
${postSynced.map(p => `- ${prettyDate(p.date)}｜${p.title}｜\`${p.id}\`｜${p.status}`).join('\n')}

## 未匹配到后台记录的成稿（多半是还没发的新稿）
${unmatched.length ? unmatched.map(p => `- ${p.title}（\`${p.id}\`）`).join('\n') : '- 无'}
`);
console.log(`\n完成。同步说明：06_发布归档/历史同步说明.md`);
