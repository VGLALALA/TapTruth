// Minimal CDP driver: launch headless Chrome, load a page, collect console
// errors + exceptions, then run assertions in the page.
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

// Chrome is found from CHROME_PATH, else the usual places on macOS and Linux.
const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);
const CHROME = CANDIDATES.find(p => existsSync(p));
const PORT = Number(process.env.CDP_PORT || 9333);

export async function withPage(url, fn) {
  if (!CHROME) {
    throw new Error('No Chrome or Chromium found. Set CHROME_PATH to its binary.');
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'cdp-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    // CI containers usually cannot set up the sandbox. This browser only ever
    // loads the local dev server, so dropping it is acceptable here.
    ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    '--window-size=1280,900', 'about:blank'
  ], {stdio: 'ignore'});

  let target;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 250));
    try {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json());
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch {}
  }
  if (!target) { chrome.kill(); throw new Error('Chrome did not expose a debugging target'); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const {res, rej} = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    } else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const myId = ++id;
    pending.set(myId, {res, rej});
    ws.send(JSON.stringify({id: myId, method, params}));
  });

  const logs = [];
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Page.enable');

  const api = {
    send,
    logs,
    events,
    drain() {
      const out = [];
      for (const e of events) {
        if (e.method === 'Log.entryAdded' && ['error', 'warning'].includes(e.params.entry.level))
          out.push(`[${e.params.entry.level}] ${e.params.entry.text}`);
        if (e.method === 'Runtime.exceptionThrown')
          out.push(`[exception] ${e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text}`);
        if (e.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(e.params.type))
          out.push(`[console.${e.params.type}] ${e.params.args.map(a => a.value ?? a.description ?? '').join(' ')}`);
      }
      return out;
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true
      });
      if (r.exceptionDetails) throw new Error('page threw: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expression, {timeout = 15000, label = expression} = {}) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) {
        try { if (await api.eval(expression)) return true; } catch {}
        await new Promise(r => setTimeout(r, 150));
      }
      throw new Error(`timed out waiting for: ${label}`);
    }
  };

  await send('Page.navigate', {url});
  try {
    return await fn(api);
  } finally {
    // Drain console/exception events into logs
    for (const e of events) {
      if (e.method === 'Log.entryAdded' && ['error', 'warning'].includes(e.params.entry.level))
        logs.push(`[${e.params.entry.level}] ${e.params.entry.text}`);
      if (e.method === 'Runtime.exceptionThrown')
        logs.push(`[exception] ${e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text}`);
      if (e.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(e.params.type))
        logs.push(`[console.${e.params.type}] ${e.params.args.map(a => a.value ?? a.description ?? '').join(' ')}`);
    }
    ws.close();
    chrome.kill();
  }
}
