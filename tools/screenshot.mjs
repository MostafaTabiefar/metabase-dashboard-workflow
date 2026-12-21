// Screenshot a Metabase dashboard with local headless Chrome over the DevTools protocol. No npm packages (Node 22+).
// usage: node tools/screenshot.mjs <dashboard-id> <out.png> [width] [light|dark]
//
// A browser can't use an API key, so this signs in with a session:
//   MB_SCREENSHOT_EMAIL + MB_SCREENSHOT_PASSWORD   a viewer account (POST /api/session), or
//   MB_SESSION_TOKEN                               an existing session id
// env (or .env in the repo root):
//   MB_URL        Metabase base URL
//   SHOT_WAIT     ms to wait for the cards to load (default 20000)
//   SHOT_H        viewport height (default 1300)
//   SHOT_TAB      dashboard tab id to open
//   SHOT_PARAMS   query string of filter values, e.g. "date=2026-03-01~2026-03-31&category=Gizmo"
//   CHROME_PATH   Chrome/Edge executable (default: common Windows/macOS/Linux locations)
//   SHOT_DEBUG=1  log HTTP errors and JS exceptions
//
// Screenshots show whatever data the dashboard shows: save them under work/ and only publish shots of demo data.
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from './common.mjs';

const env = config();
const base = (env.MB_URL || '').replace(/\/$/, '');
const [id, out = 'work/shot.png', width = '1600', theme = 'light'] = process.argv.slice(2);
if (!base || !/^\d+$/.test(id || '')) { console.error('usage: node tools/screenshot.mjs <dashboard-id> <out.png> [width] [light|dark]  (needs MB_URL)'); process.exit(1); }

let session = env.MB_SESSION_TOKEN;
if (!session) {
  if (!env.MB_SCREENSHOT_EMAIL || !env.MB_SCREENSHOT_PASSWORD) { console.error('Set MB_SCREENSHOT_EMAIL and MB_SCREENSHOT_PASSWORD (a viewer account) or MB_SESSION_TOKEN.'); process.exit(1); }
  const r = await fetch(base + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: env.MB_SCREENSHOT_EMAIL, password: env.MB_SCREENSHOT_PASSWORD }) });
  if (!r.ok) { console.error(`Sign-in failed: HTTP ${r.status}`); process.exit(1); }
  session = (await r.json()).id;
}
const qs = [env.SHOT_PARAMS, env.SHOT_TAB ? `tab=${env.SHOT_TAB}` : ''].filter(Boolean).join('&');
const url = `${base}/dashboard/${id}${qs ? '?' + qs : ''}`;

const CANDIDATES = [env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const CHROME = CANDIDATES.find((p) => p && existsSync(p));
if (!CHROME) { console.error('Chrome not found; set CHROME_PATH'); process.exit(1); }

const WAIT = +(env.SHOT_WAIT || 20000), H = +(env.SHOT_H || 1300);
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'mbshot-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars', '--no-first-run',
  `--user-data-dir=${profile}`, `--window-size=${width},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timer = setTimeout(() => { console.error('hard timeout'); try { chrome.kill(); } catch {} process.exit(2); }, WAIT + 60000);

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0; const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (!env.SHOT_DEBUG) return;
    const p = d.params || {};
    if (d.method === 'Network.responseReceived' && p.response.status >= 400) console.log('HTTP', p.response.status, p.response.url.slice(0, 160));
    if (d.method === 'Runtime.exceptionThrown') console.log('EXC', p.exceptionDetails?.exception?.description?.slice(0, 200));
  };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Network.setCookie', { name: 'metabase.SESSION', value: session, url: base, httpOnly: true });
  await send('Emulation.setDeviceMetricsOverride', { width: +width, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'dark' ? 'dark' : 'light' }] });
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(WAIT);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('saved', out, `${width}x${H}`);
  ws.close();
} finally {
  clearTimeout(timer);
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
