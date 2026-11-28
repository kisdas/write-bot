/* ============================================================
 * 合规与成稿质量检查（纯规则，零依赖）
 * 定位：机器先筛一遍，人工再审一遍；不替代审稿，只兜底线。
 * 规则来源：config/账号与写作规则.md 的「合规红线」「标题规范」
 * ============================================================ */

/* 绝对化 / 夸大功效表述：命中即 error */
const ABSOLUTE_WORDS = [
  '最有效', '最安全', '第一品牌', '全网第一', '销量第一',
  '根治', '治愈', '除根', '永不复发', '一次见效', '立刻见效', '马上见效',
  '百分百', '100%有效', '绝对安全', '绝对有效', '零风险', '无副作用',
  '神效', '特效', '包好', '保证好', '立竿见影', '药到病除'
];

/* 越界做诊断 / 开用药方案：命中即 error */
const MEDICAL_PATTERNS = [
  { re: /(这个|这|就)是([^，。！？\n]{0,6})(病|症|炎)/, msg: '疑似直接下诊断结论，应改为描述表现并建议就医评估' },
  { re: /(建议|可以|应该|直接)(吃|涂|用|擦|敷)[^，。！？\n]{0,6}(药|抗生素|激素|药膏|软膏|滴剂)/, msg: '疑似给出用药建议，母婴类内容不得开用药方案' },
  { re: /(剂量|(吃|服|喝|涂|用|擦|敷)[^，。！？\n]{0,10}(每天|一天|一日)[一二三四五六七八九十两\d]+次|每次[一二三四五六七八九十两\d]+\s*(毫克|ml|毫升|片|粒|滴|袋))/i, msg: '疑似给出具体用药剂量' },
  { re: /(不用|不需要|没必要)(去医院|看医生|就诊)/, msg: '不得劝阻就医' }
];

/* AI 感 / 套话：命中记 warn */
const AI_SMELL_PATTERNS = [
  { re: /在这个[^，。\n]{0,8}的时代/, msg: '套话开头' },
  { re: /首先[，,][\s\S]{0,200}其次[，,][\s\S]{0,200}最后[，,]/, msg: '「首先/其次/最后」三段式排比' },
  { re: /(总而言之|综上所述|不难发现|值得一提的是)/, msg: '书面套话' },
  { re: /(让我们一起|希望对你有帮助|以上就是全部内容)/, msg: '万能收尾' },
  { re: /(赋能|闭环|抓手|颗粒度|底层逻辑|势能)/, msg: '互联网黑话' },
  { re: /(不仅是[^，。\n]{0,12}更是|既[^，。\n]{0,8}又[^，。\n]{0,8})/, msg: '对仗式升华句，容易有 AI 感' }
];

/* 来源存疑的数据表述：命中记 warn（母婴类数据必须有来源） */
const DATA_CLAIM_PATTERN = /(\d+(\.\d+)?%|\d+\s*(条|人|例|倍|万))/;

const PLATFORM_LIMITS = {
  '公众号': { titleMax: 20 },
  '小红书': { titleMax: 20 },
  '微头条': { titleMax: 20 }
};

function excerpt(text, index, len = 24) {
  const start = Math.max(0, index - 6);
  const s = String(text).slice(start, start + len).replace(/\n/g, ' ');
  return (start > 0 ? '…' : '') + s + (start + len < String(text).length ? '…' : '');
}

/**
 * 检查一篇成稿。
 * @param {{title?:string, body?:string, platform?:string, account?:string}} input
 * @returns {{ok:boolean, errors:Array, warnings:Array, summary:string}}
 */
function check(input = {}) {
  const title = String(input.title || '');
  const body = String(input.body || '');
  const platform = input.platform || '公众号';
  const account = input.account || '';
  const errors = [];
  const warnings = [];
  const text = `${title}\n${body}`;

  // 1) 标题长度
  const limit = (PLATFORM_LIMITS[platform] || PLATFORM_LIMITS['公众号']).titleMax;
  if (title.length > limit) {
    errors.push({ rule: 'title-length', message: `标题 ${title.length} 字，超过 ${limit} 字上限`, excerpt: title });
  }

  // 2) 绝对化表述
  ABSOLUTE_WORDS.forEach(word => {
    const i = text.indexOf(word);
    if (i >= 0) errors.push({ rule: 'absolute', message: `出现绝对化/夸大表述「${word}」`, excerpt: excerpt(text, i) });
  });

  // 3) 越界诊断与用药
  MEDICAL_PATTERNS.forEach(({ re, msg }) => {
    const m = text.match(re);
    if (m) errors.push({ rule: 'medical', message: msg, excerpt: excerpt(text, m.index) });
  });

  // 4) AI 感
  AI_SMELL_PATTERNS.forEach(({ re, msg }) => {
    const m = text.match(re);
    if (m) warnings.push({ rule: 'ai-smell', message: msg, excerpt: excerpt(text, m.index) });
  });

  // 5) 数据无来源
  if (DATA_CLAIM_PATTERN.test(body) && !/(后台|数据|来源|统计|报告|调查|官方)/.test(body)) {
    warnings.push({ rule: 'data-source', message: '正文含具体数字，但没有交代数据来源', excerpt: excerpt(body, body.search(DATA_CLAIM_PATTERN)) });
  }

  // 6) 母婴类必须有就医提示
  if (account !== '科技财经' && !/(就医|就诊|医生|医院|儿科)/.test(body)) {
    warnings.push({ rule: 'medical-hint', message: '母婴类成稿缺少就医提示', excerpt: '' });
  }

  // 7) 空稿
  if (!body.trim()) errors.push({ rule: 'empty', message: '正文为空', excerpt: '' });

  const ok = errors.length === 0;
  const summary = ok
    ? (warnings.length ? `通过（${warnings.length} 处提醒）` : '通过')
    : `${errors.length} 处必须修改`;
  return { ok, errors, warnings, summary };
}

module.exports = { check, ABSOLUTE_WORDS, MEDICAL_PATTERNS, AI_SMELL_PATTERNS };
