/* ============================================================
 * 落盘模块：把工作台里的成稿按命名规范写进六个阶段目录
 * 命名：YYYYMMDD-账号-关键词（如 20261128-奶爸实说-口水疹护理）
 * 同一稿件编号贯穿：选题卡 / 文稿 / 插图需求 / 审稿记录 / 发布归档
 * ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PLATFORMS = ['公众号', '小红书', '微头条'];

function pad(n) { return String(n).padStart(2, '0'); }

function today(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function nowText(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 去掉路径分隔符和文件名非法字符，保留中文 */
function safeName(s, max = 40) {
  return String(s || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '')
    .replace(/\s+/g, '')
    .slice(0, max);
}

/** 从标题里取关键词：去标点空格，取前 8 字 */
function keywordOf(title) {
  const cleaned = String(title || '').replace(/[，。！？、：；,.!?:;'"“”‘’（）()【】\[\]…—\-\s]/g, '');
  return safeName(cleaned, 8) || '未命名';
}

/** 生成稿件编号；传入已有 id 且格式合法时沿用（保证反复保存不换号） */
function makeId({ account, title, keyword, date, existingId } = {}) {
  if (existingId && /^\d{8}-[^-]+-\S+$/.test(existingId)) return existingId;
  const acc = safeName(account || '未署名', 12) || '未署名';
  const kw = safeName(keyword || keywordOf(title), 12) || '未命名';
  return `${date || today()}-${acc}-${kw}`;
}

function ensureDir(rel) {
  const dir = path.join(ROOT, rel);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeFile(rel, content) {
  const full = path.join(ROOT, rel);
  ensureDir(path.dirname(rel));
  fs.writeFileSync(full, content, 'utf8');
  return rel;
}

function reviewLine(r) {
  const mark = r.pass === true ? '✅ 通过' : r.pass === false ? '❌ 有问题' : '⬜ 未审';
  const note = (r.note || '').trim();
  return `- ${mark} ｜ ${r.label}${note ? `\n  - 意见：${note.replace(/\n/g, ' ')}` : ''}`;
}

/**
 * 保存一篇稿件到工作区。
 * @param {object} p
 * @param {object} p.topic      选题对象 {account,tags,why,data,angle}
 * @param {string} p.platform   公众号 | 小红书 | 微头条
 * @param {string} p.title
 * @param {string} p.body
 * @param {Array}  [p.images]   [{slot,prompt,note}]
 * @param {Array}  [p.review]   [{label,pass,note}]
 * @param {string} [p.conclusion]
 * @param {string} [p.id]       已有稿件编号，反复保存时沿用
 * @param {boolean}[p.publish]  true 时写入发布归档
 * @param {object} [p.compliance] 合规检查结果
 */
function saveArticle(p = {}) {
  const topic = p.topic || {};
  const platform = PLATFORMS.includes(p.platform) ? p.platform : '公众号';
  const account = safeName(topic.account || p.account || '未署名', 12);
  const title = String(p.title || '').trim() || '未命名';
  const body = String(p.body || '').trim();
  const id = makeId({ account, title, keyword: p.keyword, existingId: p.id });
  const date = nowText();
  const files = [];

  // 1) 选题卡 → 01_选题库/已立项/
  const tags = Array.isArray(topic.tags) ? topic.tags : [];
  files.push(writeFile(`01_选题库/已立项/${id}.md`,
`# 选题卡

- 选题编号：${id}
- 所属账号：${account}
- 选题方向：${account === '科技财经' ? '科技财经' : '母婴育儿'}
- 季节/场景：${tags[0] || '待补'}
- 症状/问题：${tags[1] || '待补'}
- 月龄/人群：${tags[2] || '待补'}
- 立项时间：${date}

## 数据依据（近 30 天后台 / 热点）
- 阅读/互动表现：${topic.data || '待补'}
- 读者提问或评论集中点：${topic.why || '待补'}
- 信息来源：待补（须填后台导出表或热榜链接）

## 拟写角度
${topic.angle || '待补'}
`));

  // 2) 成稿 → 03_文稿/{平台}/
  files.push(writeFile(`03_文稿/${platform}/${id}.md`,
`# ${title}

- 稿件编号：${id}
- 账号：${account}
- 平台：${platform}
- 标题字数：${title.length}
- 更新时间：${date}

---

${body}
`));

  // 3) 插图需求 → 04_插图素材/待生成/
  const images = Array.isArray(p.images) ? p.images.filter(i => (i.prompt || '').trim()) : [];
  if (images.length) {
    const list = images.map((img, i) =>
`## ${i + 1}. ${img.slot || '插图'}
- 提示词：${String(img.prompt).trim()}
- 备注：${(img.note || '无').trim()}
- 产出：待生成（放到 04_插图素材/已生成/${id}-${i + 1}.png）`).join('\n\n');
    files.push(writeFile(`04_插图素材/待生成/${id}.md`,
`# 插图需求：${title}

- 稿件编号：${id}
- 风格：水彩暖色、柔和光影、无文字
- 更新时间：${date}

${list}
`));
  }

  // 4) 审稿记录 → 05_审稿记录/
  const review = Array.isArray(p.review) ? p.review : [];
  const issues = p.compliance && Array.isArray(p.compliance.errors) ? p.compliance.errors : [];
  const warns = p.compliance && Array.isArray(p.compliance.warnings) ? p.compliance.warnings : [];
  if (review.length || p.compliance) {
    const issueText = issues.length
      ? issues.map(e => `- ❌ ${e.message}${e.excerpt ? `（…${e.excerpt}…）` : ''}`).join('\n')
      : '- 无必须修改项';
    const warnText = warns.length
      ? warns.map(w => `- ⚠️ ${w.message}${w.excerpt ? `（…${w.excerpt}…）` : ''}`).join('\n')
      : '- 无提醒项';
    files.push(writeFile(`05_审稿记录/${id}.md`,
`# 审稿记录

- 稿件编号：${id}
- 平台：${platform}
- 审稿时间：${date}
- 审稿结论：${p.conclusion || '未填'}

## 人工审稿
${review.length ? review.map(reviewLine).join('\n') : '- 未记录'}

## 机器合规检查
### 必须修改
${issueText}

### 提醒
${warnText}
`));
  }

  // 5) 发布归档 → 06_发布归档/已发布/
  if (p.publish) {
    files.push(writeFile(`06_发布归档/已发布/${id}.md`,
`# 发布归档

- 稿件编号：${id}
- 账号：${account}
- 平台：${platform}
- 标题：${title}
- 发布时间：${date}
- 发布链接：待回填
- 阅读：待回填
- 点赞：待回填
- 收藏：待回填

## 正文快照
${body}
`));
    appendLedger({ id, date, platform, account, title });
  }

  return { id, files };
}

/** 发布台账：同一编号只记一行 */
function appendLedger({ id, date, platform, account, title }) {
  const rel = '06_发布归档/发布记录.csv';
  const full = path.join(ROOT, rel);
  ensureDir('06_发布归档');
  const row = [id, date, platform, account, title].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
  if (!fs.existsSync(full)) {
    fs.writeFileSync(full, `编号,时间,平台,账号,标题\n${row}\n`, 'utf8');
    return;
  }
  const content = fs.readFileSync(full, 'utf8');
  if (content.includes(`"${id}"`)) return; // 已登记，不重复追加
  fs.writeFileSync(full, `${content.replace(/\s*$/, '')}\n${row}\n`, 'utf8');
}

module.exports = { saveArticle, makeId, keywordOf, today, ROOT, PLATFORMS };
