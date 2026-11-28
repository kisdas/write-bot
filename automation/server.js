/* ============================================================
 * 本地写作服务（零依赖，Node 内置 http）
 * 启动：node automation/server.js
 * 生成引擎：优先 DSH（本地账号，无需 API Key），失败回退规则模板
 * 落盘：成稿按稿件编号写入 01~06 六个阶段目录（store.js）
 * ============================================================ */
const http = require('http');
const path = require('path');
const cfg = require('./config');
const gen = require('./generators');
const compliance = require('./compliance');
const store = require('./store');

const ROOT = path.resolve(__dirname, '..');

function sendJSON(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error('JSON 解析失败')); } });
    req.on('error', reject);
  });
}

/* 来源校验：挡掉随手上网页面调用本地服务（CSRF）
 * file:// 页面 Origin 为字符串 "null"；无 Origin 视为本机脚本。 */
function denyOrigin(req) {
  if (req.method !== 'POST') return null;
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('application/json')) return '只接受 application/json';
  const origin = req.headers.origin;
  if (!origin) return null;
  if (origin === 'null') return null;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return null;
  return '来源不受信任：' + origin;
}

/** 保存/发布前的统一校验 */
function guardArticle(payload) {
  const result = compliance.check({
    title: payload.title,
    body: payload.body,
    platform: payload.platform,
    account: (payload.topic && payload.topic.account) || payload.account
  });
  return result;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { sendJSON(res, 204, {}); return; }
  const url = new URL(req.url, `http://localhost:${cfg.port}`);
  try {
    const denied = denyOrigin(req);
    if (denied) return sendJSON(res, 403, { error: 'forbidden', message: denied });

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJSON(res, 200, {
        ok: true,
        mode: cfg.llm.enabled ? 'llm' : (cfg.dsh.enabled ? 'dsh' : 'rule'),
        dsh: cfg.dsh.enabled, llm: cfg.llm.enabled,
        workspace: ROOT
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/topics') {
      const body = await readBody(req);
      const out = await gen.pickTopics({ account: body.account, count: body.count || 4 });
      return sendJSON(res, 200, out);
    }

    if (req.method === 'POST' && url.pathname === '/api/body') {
      const body = await readBody(req);
      if (!body.topic) return sendJSON(res, 400, { error: '缺少 topic' });
      const out = await gen.genBody(body.topic, body.platform || '公众号');
      return sendJSON(res, 200, out);
    }

    if (req.method === 'POST' && url.pathname === '/api/image-prompt') {
      const body = await readBody(req);
      if (!body.topic) return sendJSON(res, 400, { error: '缺少 topic' });
      const out = await gen.genImagePrompt(body.topic, body.slot, body.index || 0);
      return sendJSON(res, 200, out);
    }

    // 只做检查，不落盘
    if (req.method === 'POST' && url.pathname === '/api/check') {
      const body = await readBody(req);
      return sendJSON(res, 200, guardArticle(body));
    }

    // 保存到工作区
    if (req.method === 'POST' && url.pathname === '/api/save') {
      const body = await readBody(req);
      if (!String(body.body || '').trim()) return sendJSON(res, 400, { error: 'empty', message: '正文为空，不能保存' });
      const check = guardArticle(body);
      if (!check.ok && !body.force) {
        return sendJSON(res, 422, { error: 'compliance', message: `有 ${check.errors.length} 处必须修改，未写入文件`, compliance: check });
      }
      const saved = store.saveArticle({ ...body, compliance: check, publish: false });
      return sendJSON(res, 200, { ok: true, id: saved.id, files: saved.files, compliance: check });
    }

    // 发布归档：人工审稿五项全过才允许
    if (req.method === 'POST' && url.pathname === '/api/publish') {
      const body = await readBody(req);
      const review = Array.isArray(body.review) ? body.review : [];
      const allPassed = review.length > 0 && review.every(r => r.pass === true);
      if (!allPassed) {
        return sendJSON(res, 422, { error: 'review', message: '审稿五项未全部通过，不能归档发布' });
      }
      const check = guardArticle(body);
      if (!check.ok && !body.force) {
        return sendJSON(res, 422, { error: 'compliance', message: `有 ${check.errors.length} 处必须修改，未归档`, compliance: check });
      }
      const saved = store.saveArticle({ ...body, compliance: check, publish: true });
      return sendJSON(res, 200, { ok: true, id: saved.id, files: saved.files, compliance: check });
    }

    sendJSON(res, 404, { error: '接口不存在' });
  } catch (e) {
    console.error('[server]', e);
    sendJSON(res, 500, { error: '服务内部错误', message: e.message });
  }
});

server.listen(cfg.port, () => {
  const mode = cfg.llm.enabled ? '云端大模型' : (cfg.dsh.enabled ? 'DSH 本地生成' : '规则模板');
  console.log(`写作服务已启动：http://localhost:${cfg.port}`);
  console.log(`生成模式：${mode}（配置见 automation/config.js）`);
  console.log(`工作区：${ROOT}`);
});
