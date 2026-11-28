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

async function launch({ headless = false } = {}) {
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

async function close(ctx) {
  try { ctx.page.ws.close(); } catch (e) { /* ignore */ }
  try { ctx.browser.ws.close(); } catch (e) { /* ignore */ }
  try { ctx.proc.kill(); } catch (e) { /* ignore */ }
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

async function clickExport(page) {
  const expr = `(() => {
    const els = [...document.querySelectorAll('a,button,li,span,div')];
    const hit = els.filter(e => {
      const t = (e.textContent || '').trim();
      if (!/导出/.test(t) || t.length > 12) return false;
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    }).sort((a, b) => a.textContent.length - b.textContent.length);
    if (!hit.length) {
      return { ok: false, candidates: [...document.querySelectorAll('a,button')]
        .map(e => (e.textContent || '').trim()).filter(Boolean).slice(0, 40) };
    }
    hit[0].click();
    return { ok: true, tag: hit[0].tagName, text: (hit[0].textContent || '').trim() };
  })()`;
  return evalJs(page, expr);
}

function downloadFiles() {
  if (!fs.existsSync(DL_DIR)) return [];
  return fs.readdirSync(DL_DIR)
    .filter(f => /\.(xls|xlsx|csv|zip)$/i.test(f))
    .map(f => {
      const p = path.join(DL_DIR, f);
      return { name: f, path: p, size: fs.statSync(p).size, mtime: fs.statSync(p).mtimeMs };
    });
}

async function waitForDownload(before, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let stable = null;
  while (Date.now() < deadline) {
    await sleep(1000);
    const files = downloadFiles().filter(f => !before.has(f.path) && f.size > 0);
    const busy = fs.existsSync(DL_DIR) && fs.readdirSync(DL_DIR).some(f => f.endsWith('.crdownload'));
    if (files.length && !busy) {
      const newest = files.sort((a, b) => b.mtime - a.mtime)[0];
      if (stable && stable.path === newest.path && stable.size === newest.size) return newest.path;
      stable = newest;
    }
  }
  return null;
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
  const ctx = await launch({ headless: true });
  try {
    await navigate(ctx.page, HOME_URL);
    const st = await loginState(ctx.page);
    if (st.ok) {
      console.log('登录态：有效（配置目录 .wechat-profile）');
      return 0;
    }
    console.log('登录态：未登录或已过期');
    console.log('请运行：node automation/wechat-sync.js login');
    return 2;
  } finally {
    await close(ctx);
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
    const st = await loginState(ctx.page);
    if (!st.ok) {
      console.error('未登录或登录已过期。');
      console.error('请先运行：node automation/wechat-sync.js login');
      return 2;
    }
    const token = (st.href.match(/[?&]token=(\d+)/) || [])[1];
    console.log('已登录' + (token ? `（token ${token}）` : '') + '，打开内容分析…');

    let landed = false;
    if (token) {
      await navigate(ctx.page, `https://mp.weixin.qq.com/misc/appmsganalysis?action=all&token=${token}&lang=zh_CN`);
      const txt = await evalJs(ctx.page, 'document.body ? document.body.innerText.slice(0, 1200) : ""');
      landed = /内容分析|数据分析|导出/.test(txt || '');
    }
    if (!landed) {
      console.log('直接进入失败，尝试点左侧「内容分析」…');
      await clickExact(ctx.page, '内容分析');
      await sleep(3000);
    }

    const title = await evalJs(ctx.page, 'document.title');
    console.log('当前页面：' + title);

    const before = new Set(downloadFiles().map(f => f.path));
    const click = await clickExport(ctx.page);
    if (click && click.ok) {
      console.log(`已点击导出（${click.tag}：${click.text}）`);
    } else {
      console.log('没有自动找到「导出」按钮。');
      if (click && click.candidates && click.candidates.length) {
        console.log('页面上的按钮候选：' + click.candidates.slice(0, 12).join(' / '));
      }
      console.log('请在打开的浏览器窗口里点一下「导出」，我会继续等文件。');
    }

    await sleep(1500);
    for (const t of ['确定', '确认', '下载']) await clickExact(ctx.page, t);

    let file = await waitForDownload(before, 45000);
    if (!file) {
      console.log('45 秒内还没拿到文件，继续等 3 分钟；请确认浏览器里的导出操作。');
      file = await waitForDownload(before, 180000);
    }
    if (!file) {
      console.error('没有等到导出文件。可重试：node automation/wechat-sync.js sync --keep-open');
      return 1;
    }

    console.log('拿到文件：' + path.basename(file));
    importFile(file);
    console.log('\n同步完成：02_数据调研/后台数据/ 已更新，看板已重建。');
    return 0;
  } finally {
    if (!opts.keepOpen) await close(ctx);
  }
}

/* ---------------- 入口 ---------------- */
const argv = process.argv.slice(2);
const cmd = argv.find(a => !a.startsWith('--')) || 'status';
const opts = {
  headless: !argv.includes('--show') && !argv.includes('--headed'),
  keepOpen: argv.includes('--keep-open')
};
const ti = argv.indexOf('--timeout');
const loginTimeout = ti >= 0 ? Math.max(5, Number(argv[ti + 1] || 300)) * 1000 : 300000;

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
