#!/usr/bin/env node
/* ============================================================
 * 底线检查（单篇稿件，一次性的命令，不常驻）
 *
 *   node tools/check.js 稿件/{编号}/文稿-公众号.md20261128-奶爸实说-xxx.md
 *        --platform 公众号   # 可省，默认读稿件里的「- 平台：」
 *        --account 奶爸实说  # 可省，默认读稿件里的「- 账号：」
 *
 * 只做规则兜底：标题字数、绝对化用语、越界诊断/用药、AI 感套话、
 * 数据无来源、母婴缺就医提示。不替代人工审稿。
 * 有 error 时退出码为 1。
 * ============================================================ */
const fs = require('fs');
const path = require('path');
const compliance = require('./compliance');
const ROOT = path.resolve(__dirname, '..');

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--'));
const argOf = flag => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};

if (!file) {
  console.error('用法：node tools/check.js <稿件.md> [--platform 公众号] [--account 奶爸实说]');
  process.exit(2);
}

const full = path.isAbsolute(file) ? file : path.join(ROOT, file);
if (!fs.existsSync(full)) {
  console.error('文件不存在：' + full);
  process.exit(2);
}

const raw = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
const lines = raw.split('\n');

// 标题：第一个 # 开头的一级标题
const titleLine = lines.find(l => /^#\s+\S/.test(l));
const title = titleLine ? titleLine.replace(/^#\s+/, '').trim() : path.basename(full, '.md');

// 元信息
const meta = raw.match(/^- 平台：\s*(\S+)/m);
const metaAccount = raw.match(/^- 账号：\s*(\S+)/m);
const platform = argOf('--platform') || (meta ? meta[1] : '公众号');
const account = argOf('--account') || (metaAccount ? metaAccount[1] : '奶爸实说');

// 正文：优先取 --- 分隔线之后；没有就去掉标题与元信息块
const sep = raw.indexOf('\n---\n');
let body;
if (sep >= 0) {
  body = raw.slice(sep + 5);
} else {
  body = lines
    .filter(l => !/^#\s+\S/.test(l) && !/^- /.test(l) && !/^---\s*$/.test(l))
    .join('\n');
}

const result = compliance.check({ title, body, platform, account });

console.log(`稿件：${path.relative(ROOT, full)}`);
console.log(`标题：${title}（${title.length} 字）｜平台：${platform}｜账号：${account}`);
console.log(`结论：${result.summary}`);
if (result.errors.length) {
  console.log('\n必须修改：');
  result.errors.forEach(e => console.log(`  ❌ ${e.message}${e.excerpt ? `（…${e.excerpt}…）` : ''}`));
}
if (result.warnings.length) {
  console.log('\n提醒：');
  result.warnings.forEach(w => console.log(`  ⚠️ ${w.message}${w.excerpt ? `（…${w.excerpt}…）` : ''}`));
}
if (result.ok && !result.warnings.length) console.log('\n底线检查通过。人工审稿仍要做。');

process.exit(result.ok ? 0 : 1);
