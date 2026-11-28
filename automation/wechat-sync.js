/* ============================================================
 * 微信公众平台后台同步
 *
 *   node automation/wechat-sync.js login     # 打开窗口扫码登录（只需一次）
 *   node automation/wechat-sync.js status    # 查看登录态
 *   node automation/wechat-sync.js sync      # 同步近30天数据
 *        --headless   不弹窗（默认弹窗，失败时方便手动点导出）
 *        --keep-open  结束后不关浏览器
 *
 * 原理：用独立的 Chrome 配置目录（.wechat-profile）保存登录态，
 * 通过 CDP 打开「内容分析」页，点「导出」，接住下载的 xls，
 * 解析成三个 CSV，再重建数据看板。
 *
 * 限制：登录必须你本人扫码；导出按钮的自动化是尽力而为，
 * 找不到时会提示你在已打开的窗口里手动点一下。
 * ============================================================ */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PROFILE_DIR = path.join(ROOT, '.wechat-profile');
const HOME_DIR = path.join(PROFILE_DIR, 'home');
const DL_DIR = path.join(PROFILE_DIR, 'downloads');
const PORT = Number(process.env.WECHAT_CDP_PORT || 9335);
const CHROME = process.env.WECHAT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DATA_DIR = path.join(ROOT, '02_数据调研/后台数据/奶爸实说-近30天导出');
const HOME_URL = 'https://mp.weixin.qq.com/';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function httpJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
  return r.json();
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  const listeners = new Map();
  let seq = 0;
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    } else if (m.method && listeners.has(m.method)) {
      listeners.get(m.method).forEach(fn => fn(m.params));
    }
  };
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('CDP WebSocket 连接失败'));
  });
  return {
    ws,
    send(method, params = {}) {
      return new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(fn);
    }
  };
}

/** 如果已经有一个常驻浏览器，直接接管它，不重新启动（保住内存里的登录态） */
async function attachExisting() {
  try {
    const ver = await httpJson(`http://127.0.0.1:${PORT}/json/version`);
    const browser = await connect(ver.webSocketDebuggerUrl);
    let target = null;
    for (let i = 0; i < 10; i++) {
      const list = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
      target = list.find(t => t.type === 'page');
      if (target) break;
      await sleep(200);
    }
    if (!target) { try { browser.ws.close(); } catch (e) {} return null; }
    const page = await connect(target.webSocketDebuggerUrl);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Network.enable');
    return { proc: null, browser, page, reused: true };
  } catch (e) {
    return null;
  }
}

async function launch({ headless = false } = {}) {
  const existing = await attachExisting();
  if (existing) {
    console.log('复用已打开的浏览器（登录态还在）');
    return existing;
  }
  if (!fs.existsSync(CHROME)) throw new Error('找不到 Chrome：' + CHROME);
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.mkdirSync(DL_DIR, { recursive: true });
  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--disable-crash-reporter', '--disable-breakpad',
    '--disable-features=Translate', '--window-size=1280,920'
  ];
  if (headless) args.push('--headless=new', '--no-sandbox', '--disable-gpu');
  args.push('about:blank');

  console.log(`启动浏览器${headless ? '（无界面）' : ''}…`);
  const proc = spawn(CHROME, args, {
    stdio: 'ignore',
    env: { ...process.env, HOME: HOME_DIR }
  });

  let ver = null;
  for (let i = 0; i < 60; i++) {
    try { ver = await httpJson(`http://127.0.0.1:${PORT}/json/version`); break; } catch (e) { /* 等待 */ }
    await sleep(300);
  }
  if (!ver) { proc.kill(); throw new Error('Chrome 启动失败（CDP 未就绪，可能是配置目录被占用）'); }

  const browser = await connect(ver.webSocketDebuggerUrl);
  await browser.send('Browser.setDownloadBehavior', {
    behavior: 'allow', downloadPath: DL_DIR, eventsEnabled: true
  });

  let target;
  for (let i = 0; i < 40; i++) {
    const list = await httpJson(`http://127.0.0.1:${PORT}/json/list`);
    target = list.find(t => t.type === 'page');
    if (target) break;
    await sleep(250);
  }
  if (!target) { proc.kill(); throw new Error('没有可用的页面标签'); }

  const page = await connect(target.webSocketDebuggerUrl);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Network.enable');
  return { proc, browser, page };
}

async function close(ctx, keepBrowser) {
  try { ctx.page.ws.close(); } catch (e) { /* ignore */ }
  try { ctx.browser.ws.close(); } catch (e) { /* ignore */ }
  // 复用的常驻浏览器不归本次运行所有，不能关，否则登录态又没了
  if (!ctx.reused && !keepBrowser && ctx.proc) {
    try { ctx.proc.kill(); } catch (e) { /* ignore */ }
  }
}

async function evalJs(page, expression) {
  const r = await page.send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true
  });
  if (r.exceptionDetails) throw new Error('页面脚本执行失败：' + (r.exceptionDetails.text || ''));
  return r.result ? r.result.value : undefined;
}

async function navigate(page, url) {
  await page.send('Page.navigate', { url });
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const ready = await evalJs(page, 'document.readyState');
      if (ready === 'complete') break;
    } catch (e) { /* 导航中 */ }
  }
  await sleep(800);
}

async function loginState(page) {
  const href = await evalJs(page, 'location.href');
  let names = [];
  try {
    const c = await page.send('Network.getCookies', { urls: [HOME_URL] });
    names = c.cookies.map(x => x.name);
  } catch (e) { /* ignore */ }
  const ok = /[?&]token=\d+/.test(href) || (names.includes('slave_sid') && names.includes('bizuin'));
  return { ok, href, cookies: names };
}

/** 点击页面上可见的、文字完全等于 text 的元素 */
async function clickExact(page, text) {
  const expr = `(() => {
    const want = ${JSON.stringify(text)};
    const els = [...document.querySelectorAll('a,button,li,span,div')];
    const hit = els.filter(e => {
      const t = (e.textContent || '').trim();
      if (t !== want) return false;
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    }).sort((a, b) => a.textContent.length - b.textContent.length);
    if (!hit.length) return { ok: false };
    hit[0].click();
    return { ok: true, tag: hit[0].tagName, text: want };
  })()`;
  return evalJs(page, expr);
}

function appendLog(line) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.appendFileSync(path.join(DATA_DIR, '同步记录.md'), line + '\n', 'utf8');
}

function importFile(file) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const dst = path.join(DATA_DIR, path.basename(file));
  fs.copyFileSync(file, dst);
  let xls = dst;

  if (/\.zip$/i.test(dst)) {
    const unz = path.join(DATA_DIR, '_unzip');
    fs.rmSync(unz, { recursive: true, force: true });
    const r = spawnSync('unzip', ['-o', dst, '-d', unz], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('解压失败：' + (r.stderr || r.stdout));
    const found = walk(unz).find(f => /\.xls$/i.test(f));
    if (!found) throw new Error('压缩包里没有 .xls 文件');
    xls = found;
  }
  if (!/\.xls$/i.test(xls)) {
    throw new Error('导出文件不是 .xls（只支持后台的 Excel 导出，不支持 .xlsx）：' + path.basename(xls));
  }

  console.log('解析 Excel：' + path.basename(xls));
  const p = spawnSync('python3', [path.join(__dirname, 'wechat/parse_trend.py'), xls, DATA_DIR], {
    encoding: 'utf8'
  });
  if (p.status !== 0) throw new Error('解析失败：' + (p.stderr || p.stdout || ''));
  console.log('  ' + p.stdout.trim());

  console.log('重建数据看板…');
  const d = spawnSync('node', [path.join(__dirname, 'build-dashboard.js')], { encoding: 'utf8' });
  if (d.status !== 0) throw new Error('看板生成失败：' + (d.stderr || d.stdout || ''));
  console.log('  ' + d.stdout.trim().replace(/\n/g, '\n  '));

  appendLog(`- ${new Date().toLocaleString('zh-CN')} 后台同步：${path.basename(dst)}`);
  return dst;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(f));
    else out.push(f);
  }
  return out;
}

/* ---------------- 命令 ---------------- */

async function cmdStatus() {
  const ctx = await attachExisting();
  if (!ctx) {
    console.log('登录态：没有常驻浏览器（下次同步会生成二维码）');
    return 2;
  }
  try {
    const st = await loginState(ctx.page);
    if (st.ok) {
      console.log('登录态：有效（复用常驻浏览器）');
      return 0;
    }
    console.log('登录态：已过期，下次同步需要重新扫码');
    return 2;
  } finally {
    await close(ctx, true);
  }
}

/** 截取登录二维码，返回保存路径 */
async function captureQr(page) {
  const expr = `(() => {
    const el = document.querySelector('.login__type__container__scan__qrcode');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`;
  const rect = await evalJs(page, expr);
  if (!rect) return null;
  const shot = await page.send('Page.captureScreenshot', {
    format: 'png',
    clip: { ...rect, scale: 3 }
  });
  const out = path.join(PROFILE_DIR, 'qr.png');
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  return out;
}

async function cmdLogin(opts = {}) {
  const timeoutMs = opts.timeoutMs || 300000;
  const qrMode = !!opts.qr;
  const ctx = await launch({ headless: qrMode });
  try {
    await navigate(ctx.page, HOME_URL);
    if (qrMode) {
      const qr = await captureQr(ctx.page);
      if (qr) {
        console.log('二维码已保存：' + path.relative(ROOT, qr));
        console.log('请用微信扫码，扫码后还要在手机上点确认。');
      } else {
        console.log('没找到二维码元素，请改用有界面模式：node automation/wechat-sync.js login --show');
        return 1;
      }
    } else {
      console.log('浏览器已打开微信公众平台。');
    }
    console.log(`等待登录（最多 ${Math.round(timeoutMs / 1000)} 秒）…`);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(2000);
      const st = await loginState(ctx.page);
      if (st.ok) {
        console.log('\n登录成功，登录态已保存到 .wechat-profile。');
        return 0;
      }
    }
    console.log('\n等待超时，没有检测到登录。');
    return 1;
  } finally {
    await close(ctx);
  }
}

async function cmdSync(opts) {
  const ctx = await launch({ headless: opts.headless });
  try {
    await navigate(ctx.page, HOME_URL);
    let st = await loginState(ctx.page);

    // 登录态失效时，直接在当前会话里出二维码，扫完继续同步。
    // 微信的会话 cookie 默认不跨浏览器进程保存，所以不能先 login 再 sync。
    if (!st.ok) {
      if (opts.noLogin) {
        console.error('未登录或登录已过期。');
        return 2;
      }
      const qr = await captureQr(ctx.page);
      if (!qr) {
        console.error('未登录，且没找到登录二维码。请稍后重试。');
        return 2;
      }
      console.log('未登录，二维码已保存：' + path.relative(ROOT, qr));
      console.log('请用微信扫码，扫码后在手机上点确认；确认后会自动继续同步，不用重新运行命令。');
      const deadline = Date.now() + (opts.loginTimeout || 240000);
      while (Date.now() < deadline) {
        await sleep(2000);
        st = await loginState(ctx.page);
        if (st.ok) break;
      }
      if (!st.ok) {
        console.error('等待登录超时，二维码可能已过期。请重新运行 sync 生成新码。');
        return 2;
      }
      console.log('登录成功，继续同步…');
      await sleep(1500);
      st = await loginState(ctx.page);
    }

    // 把会话 cookie 延长保存，尽量让下次不用再扫码
    const saved = await persistCookies(ctx).catch(() => 0);
    if (saved) console.log(`已延长 ${saved} 个会话 cookie 的有效期`);

    const token = (st.href.match(/[?&]token=(\d+)/) || [])[1];
    if (!token) throw new Error('登录后没有拿到 token，无法进入内容分析');
    console.log(`已登录（token ${token}），打开内容分析…`);

    await navigate(ctx.page, `https://mp.weixin.qq.com/misc/appmsganalysis?action=report&type=daily_v2&token=${token}&lang=zh_CN`);
    const href = await waitForValue(
      () => evalJs(ctx.page, `(() => { const a = document.querySelector('a.mass_all-downlink'); return a ? a.href : ''; })()`),
      20000
    );
    if (!href) throw new Error('内容分析页没找到「下载数据明细」链接');

    console.log('拉取导出文件…');
    const file = await fetchExport(ctx.page, href);
    console.log('已获取：' + path.basename(file));
    importFile(file);
    console.log('\n同步完成：02_数据调研/后台数据/ 已更新，看板已重建。');
    return 0;
  } finally {
    await close(ctx, opts.keepOpen);
  }
}

/** 轮询直到 fn 返回真值 */
async function waitForValue(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const v = await fn(); if (v) return v; } catch (e) { /* 继续 */ }
    await sleep(700);
  }
  return null;
}

/** 在登录会话里直接请求导出接口，把 xls 写进下载目录 */
async function fetchExport(page, href) {
  const raw = await evalJs(page, `(async () => {
    const r = await fetch(${JSON.stringify(href)}, { credentials: 'include' });
    if (!r.ok) return JSON.stringify({ error: 'HTTP ' + r.status });
    const buf = new Uint8Array(await r.arrayBuffer());
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) {
      s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    }
    return JSON.stringify({
      len: buf.length,
      cd: r.headers.get('content-disposition') || '',
      b64: btoa(s)
    });
  })()`);
  const info = JSON.parse(raw || '{}');
  if (info.error) throw new Error('导出接口返回 ' + info.error);
  const buf = Buffer.from(info.b64 || '', 'base64');
  if (buf.length < 1024) throw new Error('导出内容过小（' + buf.length + ' 字节），可能不是 Excel');
  const m = /filename="?([^";]+)"?/i.exec(info.cd || '');
  const name = (m ? decodeURIComponent(m[1]) : `内容分析_${Date.now()}.xls`).replace(/[\\/]/g, '_');
  fs.mkdirSync(DL_DIR, { recursive: true });
  const out = path.join(DL_DIR, name);
  fs.writeFileSync(out, buf);
  return out;
}

/** 把 weixin.qq.com 的会话 cookie 改成 30 天有效，减少扫码次数 */
async function persistCookies(ctx) {
  let res;
  try { res = await ctx.browser.send('Storage.getCookies', {}); }
  catch (e) { res = await ctx.page.send('Network.getAllCookies', {}); }
  const later = Math.floor(Date.now() / 1000) + 30 * 86400;
  let n = 0;
  for (const c of (res.cookies || [])) {
    if (!/(^|\.)weixin\.qq\.com$/i.test(c.domain)) continue;
    if (c.expires && c.expires > 0) continue;
    const params = {
      name: c.name, value: c.value, path: c.path || '/',
      secure: !!c.secure, httpOnly: !!c.httpOnly, expires: later
    };
    // host-only cookie（domain 不带前导点）必须用 url 设置，否则会变成另一个域 cookie
    if (String(c.domain).startsWith('.')) params.domain = c.domain;
    else params.url = `https://${c.domain}${c.path || '/'}`;
    if (c.sameSite) params.sameSite = c.sameSite;
    try { await ctx.page.send('Network.setCookie', params); n++; } catch (e) { /* 个别失败忽略 */ }
  }
  return n;
}

/* ---------------- 入口 ---------------- */
const argv = process.argv.slice(2);
const cmd = argv.find(a => !a.startsWith('--')) || 'status';
const opts = {
  headless: !argv.includes('--show') && !argv.includes('--headed'),
  keepOpen: !argv.includes('--close'),
  noLogin: argv.includes('--no-login')
};
const ti = argv.indexOf('--timeout');
const loginTimeout = ti >= 0 ? Math.max(5, Number(argv[ti + 1] || 240)) * 1000 : 240000;
opts.loginTimeout = loginTimeout;

(async () => {
  let code = 0;
  if (cmd === 'login') code = await cmdLogin({ timeoutMs: loginTimeout, qr: argv.includes('--qr') });
  else if (cmd === 'status') code = await cmdStatus();
  else if (cmd === 'sync') code = await cmdSync(opts);
  else {
    console.error('用法：node automation/wechat-sync.js <login|status|sync> [--headless] [--keep-open]');
    code = 1;
  }
  process.exitCode = code;
})().catch(e => {
  console.error('失败：' + e.message);
  process.exitCode = 1;
});
