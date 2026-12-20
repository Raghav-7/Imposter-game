/*
 * Visual UI/UX screenshot sweep across every major non-secret screen on emulator-5554.
 * Strictly targets emulator-5554.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ADB = 'C:/AndroidSdk/platform-tools/adb.exe';
const SERIAL = 'emulator-5554';
const PKG = 'com.imposterparty.game';
const OUT = path.join(__dirname, '..', '..', 'qa-shots', 'device', 'upgrade-v2');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) =>
  execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const log = (...a) => console.log('[audit]', ...a);

function shot(name) {
  const file = path.join(OUT, name);
  const buf = execFileSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(file, buf);
  log('saved', name, `(${buf.length}B)`);
}
function dump() {
  try {
    adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
    return adb('shell', 'cat', '/sdcard/ui.xml');
  } catch {
    return '';
  }
}
function nodes(xml) {
  const out = [];
  for (const m of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const attrs = {};
    for (const a of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    out.push(attrs);
  }
  return out;
}
function find(xml, id) {
  return nodes(xml).find((n) => n['resource-id'] === id);
}
function center(n) {
  const [x1, y1, x2, y2] = n.bounds.match(/\d+/g).map(Number);
  return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
}
async function tapId(id, after = 900) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    const n = find(dump(), id);
    if (n) {
      const [x, y] = center(n);
      adb('shell', 'input', 'tap', String(x), String(y));
      await sleep(after);
      return;
    }
    await sleep(500);
  }
  throw new Error(`timeout waiting for ${id}`);
}
function back(after = 700) {
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  return sleep(after);
}

async function main() {
  adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '0');
  adb('shell', 'pm', 'clear', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await sleep(3000);
  await tapId('onboarding-skip', 1200);
  shot('audit-01-home.png');

  await tapId('home-rules', 900);
  shot('audit-02-rules.png');
  await back();

  await tapId('home-categories', 900);
  shot('audit-03-categories.png');
  await back();

  await tapId('home-stats', 900);
  shot('audit-04-stats.png');
  await back();

  await tapId('home-settings', 900);
  shot('audit-05-settings.png');
  await back();

  await tapId('home-online', 900);
  shot('audit-06-online.png');
  await back();

  await tapId('home-play', 900);
  for (let i = 0; i < 5; i++) await tapId('player-quick-add', 220);
  shot('audit-07-players.png');

  await tapId('players-next', 900);
  shot('audit-08-config.png');

  const logs = adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'ReactNativeJS:E', 'libc:F');
  const errs = logs.split('\n').filter((l) => /FATAL|Fatal signal|Error:|Exception/.test(l));
  log('CRASH / ERROR LINES:', errs.length ? errs.join('\n') : 'none');
}

main().catch((e) => {
  console.error('AUDIT FAILED:', e.message);
  process.exit(1);
});
