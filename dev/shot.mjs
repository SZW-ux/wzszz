// 调试用截图脚本：启动 headless Chrome，打开页面、可选执行一段脚本，再截图
// 用法: node dev/shot.mjs <url> <out.png> <waitMs> [evalExpr]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:5173/';
const outPath = process.argv[3] || 'dev/shot.png';
const waitMs = Number(process.argv[4] || 1600);
const evalExpr = process.argv[5] || '';
const port = 9400 + (Math.floor(Math.random() * 400));
const userDir = path.join(process.env.TEMP || '/tmp', `chrome-shot-${Date.now()}`);

const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new',
  '--disable-gpu',
  '--enable-unsafe-swiftshader',
  '--hide-scrollbars',
  '--mute-audio',
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1280,720',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userDir}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForTarget() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((item) => item.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(100);
  }
  throw new Error('devtools not ready');
}

const page = await waitForTarget();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();

ws.addEventListener('message', (event) => {
  const data = JSON.parse(event.data);
  if (data.id && pending.has(data.id)) {
    pending.get(data.id)(data);
    pending.delete(data.id);
  }
  if (data.method === 'Runtime.exceptionThrown') {
    console.error('PAGE EXCEPTION:', JSON.stringify(data.params.exceptionDetails).slice(0, 800));
  }
  if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
    console.error('CONSOLE ERROR:', JSON.stringify(data.params.args).slice(0, 500));
  }
});

await new Promise((resolve) => ws.addEventListener('open', resolve));

function send(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 1280,
  height: 720,
  deviceScaleFactor: 1,
  mobile: false,
});
await send('Page.navigate', { url });
await sleep(waitMs);

if (evalExpr) {
  const result = await send('Runtime.evaluate', { expression: evalExpr, awaitPromise: true });
  if (result.result?.exceptionDetails) {
    console.error('eval error:', JSON.stringify(result.result.exceptionDetails));
  } else if (result.result?.result) {
    console.log('eval =>', JSON.stringify(result.result.result.value));
  }
  await sleep(1200);
}

const shot = await send('Page.captureScreenshot', {
  format: 'png',
  ...(process.env.CROP
    ? {
        clip: (() => {
          const [x, y, width, height, scale = 2] = process.env.CROP.split(',').map(Number);
          return { x, y, width, height, scale };
        })(),
      }
    : {}),
});
if (!shot.result?.data) {
  console.error('capture failed', JSON.stringify(shot).slice(0, 300));
  chrome.kill();
  process.exit(1);
}
fs.writeFileSync(outPath, Buffer.from(shot.result.data, 'base64'));
console.log('saved', outPath);

ws.close();
chrome.kill();
process.exit(0);
