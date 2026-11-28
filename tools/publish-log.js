#!/usr/bin/env node
/* ============================================================
 * 发布回填与进度（一稿一文件夹）
 *
 *   node tools/publish-log.js             进度表：每篇到哪一步
 *   node tools/publish-log.js --writeback 用后台数据回填 发布.md
 *   node tools/publish-log.js --diff      对账：待回填 / 有稿无记录 / 后台有工作区无
 *   node tools/publish-log.js --csv       重新生成 数据/发布台账.csv
 *
 * 设计前提：
 *   - 一篇稿子一个文件夹，文件夹里有什么文件就是哪一步；
 *   - 发布发生在公众号后台，工作区看不到，所以靠 --writeback 把事实补回文件夹；
 *   - 不搬文件夹：已发布的唯一标志是多一个 发布.md。
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, '稿件');
const CSV = path.join(ROOT, '数据/后台数据/奶爸实说-近30天导出/articles_30d.csv');
const LEDGER = path.join(ROOT, '数据/发布台账.csv');

const argv = process.argv.slice(2);
const WRITEBACK = argv.includes('--writeback');
const DIFF = argv.includes('--diff');
const OUT_CSV = argv.includes('--csv');

/* ---------- 工具 ---------- */
const exists = p => { try { return fs.existsSync(p); } catch (e) { return false; } };
const read = p => fs.readFileSync(p, 'utf8');

// 只留中文、字母、数字，用来做标题比对
const norm = s => String(s || '').toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, '');

function bigrams(s) {
  const set = new Set();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
function sim(a, b) {
  const A = bigrams(norm(a)), B = bigrams(norm(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach(x => { if (B.has(x)) inter++; });
  return (2 * inter) / (A.size + B.size);
}

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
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

const normDate = s => {
  const t = String(s || '').trim();
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
  return t;
};

/* ---------- 后台事实 ---------- */
function loadBackend() {
  if (!exists(CSV)) return [];
  return parseCSV(read(CSV))
    .filter(r => r['传播渠道'] === '全部')
    .map(r => ({ date: normDate(r['发表日期']), title: r['标题'], reads: Number(String(r['阅读人数']).replace(/,/g, '')) || 0 }));
}

/* ---------- 稿件文件夹 ---------- */
function loadFolders() {
  if (!exists(DIR)) return [];
  return fs.readdirSync(DIR)
    .filter(n => fs.statSync(path.join(DIR, n)).isDirectory() && !n.startsWith('.'))
    .sort()
    .map(name => {
      const dir = path.join(DIR, name);
      const files = fs.readdirSync(dir);
      const drafts = files.filter(f => /^文稿-.+\.md$/.test(f));
      let title = '';
      if (drafts.length) {
        const m = read(path.join(dir, drafts[0])).match(/^#\s+(.+)$/m);
        title = m ? m[1].trim() : '';
      }
      const pubPath = path.join(dir, '发布.md');
      let pub = null;
      if (exists(pubPath)) {
        const t = read(pubPath);
        const status = (t.match(/^- 发布状态：\s*(.+)$/m) || [, ''])[1].trim();
        const items = [];
        t.split('\n### ').slice(1).forEach(blk => {
          const h = blk.match(/^\d+\.\s*(\S+)\s*·/);
          const title2 = (blk.match(/^- 标题：\s*(.+)$/m) || [, ''])[1].trim();
          const reads = h ? h[1] : '';
          if (title2) items.push({ date: h ? '' : '', title: title2, reads });
        });
        const dateMatch = [...t.matchAll(/### \d+\.\s*(\d{4}-\d{2}-\d{2})/g)].map(m => m[1]);
        pub = { status, count: items.length, titles: items.map(i => i.title), dates: dateMatch };
      }
      return {
        name, dir, title,
        has: {
          card: files.includes('选题卡.md'),
          draft: drafts.length > 0,
          review: files.includes('审稿.md'),
          plan: files.includes('配图方案.md'),
          imgs: exists(path.join(dir, '图')) ? fs.readdirSync(path.join(dir, '图')).filter(f => /\.(jpg|jpeg|png)$/i.test(f)).length : 0,
          layout: exists(path.join(dir, '排版/预览.html')),
          pub: !!pub
        },
        pub
      };
    });
}

/* ---------- 状态推导 ---------- */
function stageOf(f, backendMatch) {
  if (f.pub) {
    if (/待确认/.test(f.pub.status)) return '已发布?待确认';
    return '已发布';
  }
  if (backendMatch) return '待回填';
  if (f.has.layout) return '已排版·待发布';
  if (f.has.review) return '已审';
  if (f.has.draft) return '成稿';
  if (f.has.card) return '立项';
  return '空';
}

/* ---------- 主流程 ---------- */
const backend = loadBackend();
const folders = loadFolders();

// 每篇文稿对后台标题的最佳匹配
const matches = {};
folders.forEach(f => {
  if (!f.title) return;
  let best = null, bestScore = 0;
  backend.forEach(b => {
    const s = sim(f.title, b.title);
    if (s > bestScore) { bestScore = s; best = b; }
  });
  if (best && bestScore >= 0.6) matches[f.name] = Object.assign({ score: bestScore }, best);
});

const rows = folders.map(f => ({
  name: f.name,
  stage: stageOf(f, matches[f.name]),
  date: f.pub && f.pub.dates.length ? f.pub.dates[0] : '',
  reads: f.pub && f.pub.titles.length ? '' : '',
  count: f.pub ? f.pub.count : 0,
  f
}));

/* ---------- --writeback ---------- */
if (WRITEBACK) {
  let written = 0;
  rows.forEach(r => {
    const f = r.f, m = matches[f.name];
    if (!f.has.draft || f.has.pub || !m) return;
    const body = [
      '# 发布记录',
      '',
      `- 稿件编号：${f.name}`,
      '- 平台：公众号',
      '- 账号：奶爸实说',
      '- 发布状态：已发布（后台匹配，待人工确认）',
      '- 发布次数：1',
      `- 回填：publish-log.js · ${new Date().toISOString().slice(0, 10)}`,
      '',
      '## 发布明细',
      '',
      `### 1. ${m.date} · ${m.reads} 阅读`,
      '- 后台编号：（后台导出无编号）',
      `- 标题：${m.title}`,
      `- 匹配度：${(m.score * 100).toFixed(0)}%（文稿标题「${f.title}」）`,
      '- 正文：已同步，见 文稿-公众号.md',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(f.dir, '发布.md'), body, 'utf8');
    console.log(`回填：${f.name}  ← ${m.date} ${m.reads} 阅读`);
    written++;
  });
  console.log(written ? `\n共回填 ${written} 篇。标题不一致的会标「待人工确认」。` : '\n没有需要回填的稿件。');
  process.exit(0);
}

/* ---------- --csv ---------- */
if (OUT_CSV) {
  const out = [['稿件编号', '发布日期', '标题', '阅读', '后台编号', '来源']];
  folders.forEach(f => {
    if (!f.pub) return;
    const t = exists(path.join(f.dir, '发布.md')) ? read(path.join(f.dir, '发布.md')) : '';
    t.split('\n### ').slice(1).forEach(blk => {
      const head = blk.match(/^(\d+)\.\s*(\d{4}-\d{2}-\d{2})\s*·?\s*(\d+)?\s*阅读/);
      const title = (blk.match(/^- 标题：\s*(.+)$/m) || [, ''])[1].trim();
      const bgno = (blk.match(/^- 后台编号：\s*(.+)$/m) || [, ''])[1].trim();
      if (!title) return;
      out.push([f.name, head ? head[2] : '', title, head && head[3] ? head[3] : '', bgno, '发布.md']);
    });
  });
  const lines = out.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
  fs.writeFileSync(LEDGER, '\uFEFF' + lines.join('\n') + '\n', 'utf8');
  console.log(`已生成 ${path.relative(ROOT, LEDGER)}，共 ${out.length - 1} 行。`);
  process.exit(0);
}

/* ---------- --diff ---------- */
if (DIFF) {
  const A = rows.filter(r => r.stage === '待回填');
  const B = rows.filter(r => r.f.has.draft && !r.f.has.pub && !matches[r.name]);
  const archived = rows.filter(r => r.f.has.pub).map(r => r.f.pub.titles).flat();
  const C = backend.filter(b => !archived.some(t => sim(t, b.title) >= 0.6));
  const multi = folders.filter(f => f.pub && f.pub.count > 1);

  console.log('一、后台有、工作区还没回填（跑 --writeback 可补）');
  if (!A.length) console.log('  无');
  A.forEach(r => console.log(`  ${r.name}  ← ${matches[r.name].date} ${matches[r.name].reads} 阅读  ${matches[r.name].title.slice(0, 30)}`));

  console.log('\n二、有文稿、后台查不到发布记录（可能没发，或导出没覆盖）');
  if (!B.length) console.log('  无');
  B.forEach(r => console.log(`  ${r.name}  ${r.f.title.slice(0, 34)}`));

  console.log('\n三、后台导出有、工作区任何 发布.md 都没有');
  if (!C.length) console.log('  无');
  C.forEach(b => console.log(`  ${b.date}  ${b.reads} 阅读  ${b.title.slice(0, 34)}`));

  console.log('\n四、一稿多版（发布.md 里记了 2 次及以上）');
  if (!multi.length) console.log('  无');
  multi.forEach(f => console.log(`  ${f.name}  ${f.pub.count} 次`));

  process.exit(0);
}

/* ---------- 默认：进度表 ---------- */
const pad = (s, n) => {
  const w = [...String(s)].reduce((a, c) => a + (c.charCodeAt(0) > 127 ? 2 : 1), 0);
  return String(s) + ' '.repeat(Math.max(0, n - w));
};

console.log('稿件进度（一篇一个文件夹）');
console.log('文件夹里有 发布.md = 已发布；标「待回填」的跑 --writeback。\n');
console.log(`${pad('状态', 14)}${pad('编号', 34)}${pad('图', 4)}${pad('发布', 6)}标题`);
console.log('-'.repeat(100));
rows.forEach(r => {
  const flags = [
    r.f.has.card ? '卡' : '·',
    r.f.has.draft ? '稿' : '·',
    r.f.has.review ? '审' : '·',
    r.f.has.layout ? '排' : '·'
  ].join('');
  const pubv = r.f.pub ? `${r.f.pub.count}次` : '—';
  console.log(`${pad(r.stage, 14)}${pad(r.name, 34)}${pad(r.f.has.imgs ? r.f.has.imgs + '张' : '—', 4)}${pad(pubv, 6)}${(r.f.title || '').slice(0, 26)}  ${flags}`);
});

const counts = {};
rows.forEach(r => { counts[r.stage] = (counts[r.stage] || 0) + 1; });
console.log('-'.repeat(100));
console.log('合计：' + Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' ｜ '));
const noPub = rows.filter(r => !r.f.has.pub).length;
console.log(`未发布 ${noPub} 篇；已发布 ${rows.length - noPub} 篇。`);
console.log('\n对账看 --diff，回填跑 --writeback，台账跑 --csv。');
