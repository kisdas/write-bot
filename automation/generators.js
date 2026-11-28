/* ============================================================
 * 内容生成器
 * 引擎优先级：DSH 本地生成（免费，用本机登录账号） > 规则模板
 * 目录约定：
 *   选题库 → 01_选题库/    调研数据 → 02_数据调研/
 *   成稿   → 03_文稿/
 * ============================================================ */
const cfg = require('./config');
const { execFile } = require('child_process');

/* ---------- 1. 选题安全池（规则兜底 / 喂给 DSH 当素材） ---------- */
const TOPIC_POOL = [
  { id:'t1', account:'奶爸实说', tags:['秋冬','口水疹','3-8个月'],
    title:'宝宝下巴一片红，口水疹这样护理好得快',
    why:'口欲期宝宝流口水多，下巴、口周反复泛红，家长常问能不能涂药膏、会不会留印。',
    data:'近30天后台：口水疹相关提问集中，秋冬季节高发（具体数值以后台回填为准）。',
    angle:'分清口水疹和湿疹，给居家护理步骤，加重或持续不缓解时及时就医。' },
  { id:'t2', account:'奶爸实说', tags:['冬天洗澡','伤眼','0-2岁'],
    title:'冬天给娃洗澡，浴霸这样用才不伤眼睛',
    why:'天冷开浴霸洗澡，灯暖强光可能刺激婴幼儿眼睛，家长容易忽略直射问题。',
    data:'近期：洗澡取暖、灯暖风暖选择类讨论上升（以后台数据为准）。',
    angle:'说明强光风险，给出安全取暖顺序和替代做法。' },
  { id:'t3', account:'奶爸实说', tags:['新生儿','纸尿裤','成分安全'],
    title:'纸尿裤怎么挑，甲酰胺这件事要看明白',
    why:'新手家长对纸尿裤成分和安全顾虑多，容易被网传说法带节奏。',
    data:'近期：纸尿裤安全类讨论热度较高（以后台数据为准）。',
    angle:'不推荐具体品牌，讲看标识、看检测、看使用反应的挑选思路。' },
  { id:'t4', account:'奶爸实说', tags:['夏季','热疹','6-12个月'],
    title:'宝宝脖子后背起红疹子，热疹和痱子怎么护理',
    why:'天热出汗多，褶皱部位容易起红疹子，家长分不清是热疹、湿疹还是过敏。',
    data:'夏季高频问题，评论区常问「要不要涂痱子粉」（以后台数据为准）。',
    angle:'讲清热疹诱因，给降温、透气、清洁的护理步骤，反复不愈建议就医。' },
  { id:'t5', account:'奶爸实说', tags:['0-3个月','肠胀气','夜间哭闹'],
    title:'宝宝半夜哭闹蹬腿，肠胀气这样帮他排气',
    why:'小月龄宝宝容易肠胀气，傍晚和夜间哭闹多，家长不知道怎么安抚。',
    data:'小月龄高频求助场景（以后台数据为准）。',
    angle:'识别肠胀气表现，给拍嗝、抚触、趴卧等安全缓解方式，异常哭闹及时就医。' },
  { id:'t6', account:'奶爸实说', tags:['辅食期','过敏','6-12个月'],
    title:'加辅食后起红疹，食物过敏怎么判断和应对',
    why:'刚加辅食的宝宝出现皮疹、呕吐或腹泻，家长常慌着判断是不是过敏。',
    data:'辅食期家长关注点集中在添加顺序和过敏信号（以后台数据为准）。',
    angle:'讲常见过敏信号和观察方法，引入新食物的节奏，严重反应立即就医。' },
  { id:'t7', account:'奶爸实说', tags:['换季','鼻塞','0-1岁'],
    title:'宝宝夜里鼻塞睡不好，居家通鼻可以这样做',
    why:'换季时宝宝鼻塞、呼吸重，家长不敢随便用药，想先做安全护理。',
    data:'换季阶段鼻塞类提问上升（以后台数据为准）。',
    angle:'区分鼻塞常见原因，给生理盐水、加湿、睡姿调整等护理方式，持续加重就医。' },
  { id:'t8', account:'科技财经', tags:['职场','35岁','程序员转型'],
    title:'35岁程序员想转型，先盘清这三件事',
    why:'中年程序员面临岗位焦虑，常纠结转管理、转产品还是自己接活。',
    data:'近期 AI 替代职场、35 岁转型话题互动持续走高（以平台数据为准）。',
    angle:'从技能资产、现金流、试错成本三个维度，给理性转型思路。' },
  { id:'t9', account:'科技财经', tags:['AI','效率工具','职场'],
    title:'AI 工具上手后，程序员哪些工作最先被替代',
    why:'担心被 AI 替代的同时，也想知道哪些能力反而更值钱。',
    data:'AI 辅助编程、效率工具类话题热度高（以平台数据为准）。',
    angle:'拆分可自动化与需判断沟通的部分，谈如何把 AI 用成加分项。' },
  { id:'t10', account:'科技财经', tags:['副业','独立开发','低成本创业'],
    title:'程序员做副业，独立开发怎么选第一个小产品',
    why:'有编程技能，想低成本试水副业，但不知道从什么小产品切入。',
    data:'独立开发、接单变现类讨论活跃（以平台数据为准）。',
    angle:'讲小需求验证、最小可行产品和冷启动思路，不承诺收益。' }
];

/* ---------- 2. DSH 本地生成（核心，不需要 API Key） ---------- */
function runDSH(prompt) {
  return new Promise((resolve) => {
    if (!cfg.dsh.enabled) return resolve(null);
    const args = [cfg.dsh.profile, '--patch', cfg.dsh.patchPath, prompt];
    const child = execFile(cfg.dsh.cliPath, args, {
      cwd: require('os').homedir(),
      timeout: cfg.dsh.timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' }
    }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || '').split('\n').filter(l => l.trim() && !/codesign_util|node_main\.cc/.test(l)).join(' ').trim();
        console.error('[dsh] 失败：', msg.slice(0, 200));
        return resolve(null);
      }
      const out = (stdout || '').replace(/^\[[^\]]*\]ERROR[^\n]*\n/gm, '').trim();
      resolve(out || null);
    });
    child.on('error', (e) => { console.error('[dsh] spawn 错误：', e.message); resolve(null); });
  });
}

/* 解析模型返回的 JSON（容忍 ```json 包裹） */
function parseJSON(text) {
  if (!text) return null;
  const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const start = clean.indexOf('[') === 0 ? 0 : clean.indexOf('{');
  try { return JSON.parse(clean.slice(start)); } catch (e) { return null; }
}

/* ---------- 3. 选题生成 ---------- */
function pickTopicsRule({ account, count = 4 } = {}) {
  let pool = TOPIC_POOL.slice();
  if (account) pool = pool.filter(t => t.account === account);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count).map(t => ({ ...t }));
}

async function pickTopics({ account = '奶爸实说', count = 4 } = {}) {
  const poolHint = TOPIC_POOL.filter(t => t.account === account).map(t => `${t.title}｜${t.tags.join(',')}`).join('\n');
  const prompt = `你是母婴公众号「奶爸实说」的选题编辑。参考已有选题风格（每行：标题｜标签）：
${poolHint}

请新拟定 ${count} 个选题，要求：只做「季节+症状+月龄」明确的题；标题不超过20字；不夸大、不做诊断。
严格只输出 JSON 数组，每项字段：id, account(固定"${account}"), tags(3个字符串数组), title, why(一句话说明为什么这个题有需求), data(一句话数据依据), angle(一句话写作角度)。不要任何其他文字。`;
  const raw = await runDSH(prompt);
  const parsed = parseJSON(raw);
  const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.topics) ? parsed.topics : null);
  if (list && list.length) {
    return {
      engine: 'dsh',
      topics: list.slice(0, count).map((t, i) => ({
        id: `d${Date.now()}${i}`,
        account: t.account || account,
        tags: Array.isArray(t.tags) ? t.tags : [],
        title: t.title || '',
        why: t.why || '', data: t.data || '', angle: t.angle || ''
      }))
    };
  }
  return { engine: 'rule', topics: pickTopicsRule({ account, count }) };
}

/* ---------- 4. 正文生成 ---------- */
const BODY_TEMPLATES = {
  '公众号': tp =>
`【开头·点题】
${tp.title}

很多家长碰到这种情况第一反应是慌，其实先别着急。这篇把道理和做法一次说清楚。

【核心结论】
${tp.angle}

【为什么会这样】
结合「${(tp.tags||[]).join(' / ')}」这个阶段遇到的问题，大多是有原因的，先分清情况，再谈怎么处理。

【具体怎么做】
1. 先做日常观察，记录出现的时间、部位和变化；
2. 按居家护理步骤处理，避免反复刺激；
3. 情况加重或持续不缓解，及时找医生评估，不自己用药。

【收尾】
每个宝宝（读者）情况不一样，上面是通用思路，具体还要结合实际情况判断。你家是多大月龄、出现多久了？评论区聊聊。`,
  '小红书': tp =>
`${tp.title}

🏷️ ${(tp.tags||[]).join(' / ')}

✅ 先说结论：${tp.angle}

💡 为什么会这样
${tp.why}

📝 可以这样做
1️⃣ 先观察记录，看准部位和时间
2️⃣ 按步骤居家护理，少刺激
3️⃣ 加重了及时就医，别自己用药

❤️ 个体情况不同，以上仅供参考～
你家娃多大啦？评论区说一下👇`,
  '微头条': tp =>
`${tp.title}

${tp.why}

${tp.angle}

简单说：先观察、再护理、加重就就医，别自己乱用药。

你遇到过这种情况吗？都是怎么处理的？`
};

function genBodyRule(topic, platform) {
  const tpl = BODY_TEMPLATES[platform] || BODY_TEMPLATES['公众号'];
  return { title: topic.title, body: tpl(topic) };
}

const PLATFORM_RULES = {
  '公众号': '写成公众号科普长文：结论先行，小标题要「一眼看懂、动作在前」，不用比喻式标题；段落短，大白话；结尾给一句落点并引导评论。不要用【】这类标记。',
  '小红书': '写成小红书图文笔记：开头一句戳痛点，正文高频一行一个 emoji，口语化，结尾提问。不用标题党。',
  '微头条': '写成微头条：300字左右，开门见山，结论给一句大白话，结尾直接提问，不要用清单式收尾。'
};

async function genBody(topic, platform = '公众号') {
  const prompt = `你是母婴/职场科普作者「奶爸实说」，30岁程序员宝爸，文风像过来人说话，绝不端着、不堆排比。

写一篇${platform}稿：
- 选题：${topic.title}
- 读者痛点：${topic.why}
- 写作角度：${topic.angle}
- 标签：${(topic.tags||[]).join('、')}

要求：
1. ${PLATFORM_RULES[platform] || PLATFORM_RULES['公众号']}
2. 合规：不做诊断、不开药方，加重处提示就医；不用「最」「第一」「根治」「立刻见效」等绝对化表述。
3. 标题不超过20字。

严格只输出 JSON：{"title":"标题","body":"正文"}，正文里换行用 \\n。不要任何其他文字。`;
  const raw = await runDSH(prompt);
  const parsed = parseJSON(raw);
  if (parsed && parsed.body) {
    return { engine: 'dsh', title: (parsed.title || topic.title).slice(0, 40), body: String(parsed.body) };
  }
  return { engine: 'rule', ...genBodyRule(topic, platform) };
}

/* ---------- 5. 插图提示词 ---------- */
function genImagePromptRule(topic, slot, index) {
  const pal = ['暖橙', '米黄', '浅绿', '柔粉'][index % 4];
  return {
    prompt: `水彩手绘风格，${pal}暖色调，柔和光影，主题围绕「${topic.title}」，画面干净温馨，适合育儿科普配图，无文字，无人物正脸特写`,
    slot: slot || '插图', palette: index % 4
  };
}

async function genImagePrompt(topic, slot, index = 0) {
  const prompt = `为这篇科普文章设计一张配图提示词。标题：${topic.title}。用途：${slot || '插图'}。
风格必须：水彩手绘、暖色调（橙/米黄/浅绿/柔粉）、柔和光影、干净温馨、无文字、无人物正脸特写。
只输出一句话的绘图提示词（中文，60字以内），不要其他内容。`;
  const raw = await runDSH(prompt);
  const text = (raw || '').split('\n').map(s => s.trim()).filter(Boolean)[0];
  if (text && text.length > 5) {
    return { engine: 'dsh', prompt: text.slice(0, 120), slot: slot || '插图', palette: index % 4 };
  }
  return { engine: 'rule', ...genImagePromptRule(topic, slot, index) };
}

/* ---------- 6. 云端大模型预留位 ---------- */
async function callLLM(messages) {
  if (!cfg.llm.enabled || !cfg.llm.apiKey) return null;
  try {
    const resp = await fetch(`${cfg.llm.apiBase}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.llm.apiKey}` },
      body: JSON.stringify({ model: cfg.llm.model, messages, temperature: cfg.llm.temperature })
    });
    const data = await resp.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch (e) { console.error('[callLLM]', e.message); return null; }
}

module.exports = { pickTopics, genBody, genImagePrompt, runDSH, callLLM, TOPIC_POOL, pickTopicsRule, genBodyRule, genImagePromptRule };
