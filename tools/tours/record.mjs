// Records a short tour of one part of the app: a real browser driven through a script, with a
// caption band, a pointer and title cards drawn over the page, turned into an .mp4.
//   node record.mjs <script.mjs> <out.mp4>
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [scriptFile, outFile] = process.argv.slice(2);
const BASE = process.env.TOUR_BASE || 'http://127.0.0.1:8769';
const W = 1280, H = 720;
const frames = path.join(import.meta.dirname, 'frames_' + path.basename(outFile, '.mp4'));
fs.rmSync(frames, { recursive: true, force: true });
fs.mkdirSync(frames, { recursive: true });

const OVERLAY = () => {
  if (window.__tour) return;
  const css = `
  #tour-root{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font-family:"Inter","Segoe UI",system-ui,sans-serif}
  #tour-cap{position:absolute;left:50%;bottom:26px;transform:translate(-50%,20px);max-width:900px;padding:14px 26px;border-radius:16px;background:#d2f24b;color:#151b00;font-size:23px;font-weight:650;line-height:1.3;text-align:center;box-shadow:0 12px 40px rgba(0,0,0,.45);opacity:0;transition:opacity .25s,transform .25s}
  #tour-cap.on{opacity:1;transform:translate(-50%,0)}
  #tour-cur{position:absolute;left:0;top:0;width:26px;height:26px;transform:translate(640px,420px);transition:transform .7s cubic-bezier(.3,.7,.2,1);filter:drop-shadow(0 2px 4px rgba(0,0,0,.5));opacity:0}
  #tour-cur.on{opacity:1}
  #tour-rip{position:absolute;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;border:4px solid #d2f24b;opacity:0}
  #tour-rip.go{animation:tour-rip .5s ease-out}
  @keyframes tour-rip{from{opacity:.95;transform:scale(.3)}to{opacity:0;transform:scale(1.25)}}
  #tour-ring{position:absolute;border:3px solid #d2f24b;border-radius:14px;box-shadow:0 0 0 9999px rgba(0,0,0,.45),0 0 24px rgba(210,242,75,.6);opacity:0;transition:opacity .25s,left .35s,top .35s,width .35s,height .35s}
  #tour-ring.on{opacity:1}
  #tour-card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:#0b0d07;color:#fff;opacity:0;transition:opacity .35s;text-align:center;padding:0 120px}
  #tour-card.on{opacity:1}
  #tour-card .k{display:inline-block;padding:7px 16px;border-radius:999px;background:#d2f24b;color:#151b00;font-size:17px;font-weight:800;letter-spacing:.12em;text-transform:uppercase}
  #tour-card h1{margin:0;font-size:66px;font-weight:800;letter-spacing:-.02em;line-height:1.05}
  #tour-card p{margin:0;font-size:27px;color:#c8cdb8;line-height:1.35;max-width:820px}
  #tour-card .b{position:absolute;bottom:34px;font-size:18px;color:#8b907c;font-weight:600;letter-spacing:.04em}
  `;
  const make = () => {
    if (document.getElementById('tour-root')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const root = document.createElement('div'); root.id = 'tour-root';
    root.innerHTML = `<div id="tour-ring"></div><div id="tour-cap"></div><div id="tour-rip"></div>
      <svg id="tour-cur" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.4 3.9 7.6-2.9 1.5-3.9-7.7L4 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <div id="tour-card"><span class="k"></span><h1></h1><p></p><span class="b">Dime Coach</span></div>`;
    document.body.appendChild(root);
  };
  const $ = (id) => (make(), document.getElementById(id));
  window.__tour = {
    cap(text) { const c = $('tour-cap'); if (text) { c.textContent = text; c.classList.add('on'); } else c.classList.remove('on'); },
    cur(x, y, show = true) { const c = $('tour-cur'); c.classList.toggle('on', show); c.style.transform = `translate(${x - 4}px,${y - 2}px)`; },
    rip(x, y) { const r = $('tour-rip'); r.style.left = x + 'px'; r.style.top = y + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); },
    ring(b) { const r = $('tour-ring'); if (!b) return r.classList.remove('on'); r.style.left = b.x - 8 + 'px'; r.style.top = b.y - 8 + 'px'; r.style.width = b.width + 16 + 'px'; r.style.height = b.height + 16 + 'px'; r.classList.add('on'); },
    card(k, h, p) { const c = $('tour-card'); if (!h) return c.classList.remove('on'); c.querySelector('.k').textContent = k; c.querySelector('h1').textContent = h; c.querySelector('p').textContent = p || ''; c.classList.add('on'); },
  };
  if (document.body) make(); else document.addEventListener('DOMContentLoaded', make);
};

const browser = await chromium.launch({ channel: 'msedge' });
const context = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: process.env.TOUR_SCHEME || 'dark', deviceScaleFactor: 1 });
await context.addInitScript(OVERLAY);
const page = await context.newPage();
const wait = (ms) => page.waitForTimeout(ms);
let at = { x: 640, y: 420 };
const boxOf = async (sel) => {
  const loc = page.locator(sel).first();
  await loc.waitFor({ state: 'visible', timeout: 3000 });
  await loc.scrollIntoViewIfNeeded();
  await wait(250);
  return loc.boundingBox();
};
const t = {
  page,
  wait,
  /** Opens an address before or during the tour. */
  async open(url) { await page.goto(BASE + url); await wait(1200); },
  /** A full-screen card: a small tag, a big line, and a line under it. */
  async card(tag, title, sub, ms = 2600) { await page.evaluate(([a, b, c]) => window.__tour.card(a, b, c), [tag, title, sub]); await wait(ms); },
  async cardOff() { await page.evaluate(() => window.__tour.card()); await wait(450); },
  /** The line of words at the foot of the screen. */
  async say(text, ms = 0) { await page.evaluate((x) => window.__tour.cap(x), text); if (ms) await wait(ms); },
  /** Moves the pointer to something. */
  async point(sel, ms = 500) {
    const b = await boxOf(sel);
    at = { x: b.x + Math.min(b.width / 2, 220), y: b.y + b.height / 2 };
    await page.evaluate(([x, y]) => window.__tour.cur(x, y), [at.x, at.y]);
    await page.mouse.move(at.x, at.y, { steps: 8 });
    await wait(750 + ms);
  },
  async click(sel, ms = 700) {
    await t.point(sel, 0);
    await page.evaluate(([x, y]) => window.__tour.rip(x, y), [at.x, at.y]);
    await wait(180);
    await page.mouse.click(at.x, at.y);
    await wait(ms);
  },
  async type(sel, text, ms = 500) {
    await t.click(sel, 200);
    await page.keyboard.type(text, { delay: 45 });
    await wait(ms);
  },
  /** A lime outline round something, with the rest dimmed. */
  async ring(sel, ms = 1800) {
    const b = sel && (await boxOf(sel));
    await page.evaluate((x) => window.__tour.ring(x), b || null);
    if (sel) await wait(ms);
  },
  async scroll(sel) { await page.locator(sel).first().scrollIntoViewIfNeeded(); await wait(500); },
  async hidePointer() { await page.evaluate(([x, y]) => window.__tour.cur(x, y, false), [at.x, at.y]); },
};

// A step that cannot find what it points at is skipped and said, so one stale name does not lose the take.
for (const k of ['point', 'click', 'type', 'ring', 'scroll']) {
  const real = t[k];
  t[k] = async (...args) => { try { await real(...args); } catch (e) { console.log(`  ! ${k} ${args[0]}: ${String(e.message).split(String.fromCharCode(10))[0].slice(0, 90)}`); } };
}
/** Goes to another page without loading the app again. */
t.go = async (url, ms = 1100) => { await page.evaluate((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate')); }, url); await wait(ms); };
/** The usual way in and out: a card to open, and one to close. */
t.intro = async (title, sub) => { await t.card('Quick tour', title, sub, 2700); await t.cardOff(); };
t.next = async (tag, title, sub, url) => { await t.hidePointer(); await t.ring(); await t.say(''); await t.card(tag, title, sub, 3000); if (url && url.startsWith('!')) { await t.open(url.slice(1)); await page.evaluate(([a, b, c]) => window.__tour.card(a, b, c), [tag, title, sub]); await wait(500); } else if (url) await t.go(url); await t.cardOff(); };
t.outro = async (title, name) => { await t.hidePointer(); await t.ring(); await t.say(''); await t.card('Dime Coach', title, `Find this tour any time under the “i” beside ${name}.`, 2600); };
const script = scriptFile.endsWith('.mjs') && !scriptFile.startsWith('tours:') ? (await import(pathToFileURL(path.resolve(scriptFile)).href)).default : (await import(pathToFileURL(path.resolve('tours.mjs')).href)).default[scriptFile.replace('tours:', '')];
if (!script) { console.error('no such tour'); process.exit(1); }
if (script.start) await t.open(script.start);
if (script.before) await script.before(t);

// Frames are kept as the browser paints them, each with the moment it was painted.
const cdp = await context.newCDPSession(page);
const shots = [];
cdp.on('Page.screencastFrame', (f) => {
  const file = path.join(frames, String(shots.length).padStart(5, '0') + '.jpg');
  fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
  shots.push({ file, at: f.metadata.timestamp });
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
const began = Date.now();
await script.run(t);
await wait(400);
const length = (Date.now() - began) / 1000;
await cdp.send('Page.stopScreencast');
await browser.close();

// Each frame stays up until the next one was painted.
const list = ['ffconcat version 1.0'];
shots.forEach((s, i) => {
  const next = shots[i + 1]?.at ?? s.at + 0.5;
  list.push(`file '${s.file.replace(/\\/g, '/')}'`, `duration ${Math.max(0.01, next - s.at).toFixed(3)}`);
});
list.push(`file '${shots[shots.length - 1].file.replace(/\\/g, '/')}'`);
const concat = path.join(frames, 'list.txt');
fs.writeFileSync(concat, list.join('\n'));
const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-vf', `fps=30,scale=${W}:${H}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', process.env.TOUR_CRF || '26', '-movflags', '+faststart', '-an', outFile], { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
console.log(`${path.basename(outFile)}: ${length.toFixed(1)}s, ${shots.length} frames, ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB`);
fs.rmSync(frames, { recursive: true, force: true });
