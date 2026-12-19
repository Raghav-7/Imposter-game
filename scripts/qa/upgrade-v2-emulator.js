/*
 * Real PC Android emulator QA script for Imposter Party 2.0.
 * Strictly targets emulator-5554 (NEVER touches any physical phone).
 * Saves screenshots to qa-shots/device/upgrade-v2/.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ADB = 'C:/AndroidSdk/platform-tools/adb.exe';
const SERIAL = process.env.EMULATOR_SERIAL || 'emulator-5554';
const PKG = 'com.imposterparty.game';
const OUT = path.join(__dirname, '..', '..', 'qa-shots', 'device', 'upgrade-v2');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) =>
  execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const log = (...a) => console.log('[emu]', ...a);

let shotN = 0;
function shot(name) {
  const file = path.join(OUT, `${String(++shotN).padStart(2, '0')}-${name}.png`);
  const buf = execFileSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(file, buf);
  log('saved', path.basename(file));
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

function decode(s) {
  return (s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function find(xml, { id, text, contains }) {
  return nodes(xml).find((n) => {
    if (id && n['resource-id'] !== id) return false;
    const t = decode(n.text) || decode(n['content-desc']);
    if (text && t !== text) return false;
    if (contains && !t.includes(contains)) return false;
    return true;
  });
}

function center(n) {
  const [x1, y1, x2, y2] = n.bounds.match(/\d+/g).map(Number);
  return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)];
}

async function waitFor(q, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const xml = dump();
    const n = find(xml, q);
    if (n) return { n, xml };
    await sleep(450);
  }
  throw new Error(`timeout waiting for ${JSON.stringify(q)}`);
}

async function tap(q, after = 700) {
  const { n } = await waitFor(q);
  const [x, y] = center(n);
  adb('shell', 'input', 'tap', String(x), String(y));
  await sleep(after);
}

function crashed() {
  const logs = adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'ReactNativeJS:E', 'libc:F');
  return logs.split('\n').filter((l) => /FATAL|Fatal signal|Error:|Exception/.test(l));
}

async function main() {
  if (!SERIAL.startsWith('emulator-')) throw new Error(`Refusing non-emulator serial: ${SERIAL}`);
  log('Using emulator:', SERIAL);
  adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '0');
  adb('logcat', '-c');

  // Fresh launch
  adb('shell', 'pm', 'clear', PKG);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await sleep(3000);
  shot('onboarding');

  // Skip onboarding -> Home
  await tap({ id: 'onboarding-skip' }, 1500);
  shot('home');

  // Verify Online button exists, go into PLAY -> players -> config
  await tap({ id: 'home-play' }, 1200);
  // Add 5 players quickly
  for (let i = 0; i < 5; i++) {
    await tap({ id: 'player-quick-add' }, 250);
  }
  shot('players-5');
  await tap({ id: 'players-next' }, 1200);
  shot('config-modes');

  // Check all 6 modes exist
  const cfgXml = dump();
  for (const m of ['classic', 'undercover', 'lost', 'questions', 'chaos', 'nightfall']) {
    log(`mode-${m}:`, !!find(cfgXml, { id: `mode-${m}` }));
  }

  // Test Nightfall offline!
  await tap({ id: 'mode-nightfall' }, 700);
  shot('config-nightfall');
  await tap({ id: 'config-start' }, 2600);
  shot('nightfall-gate-0');

  let sawImposter = false;
  let sawHealer = false;
  for (let i = 0; i < 5; i++) {
    await sleep(1000);
    await tap({ id: 'reveal-gate-ready' }, 700);
    const cardXml = dump();
    const title = decode(find(cardXml, { id: 'role-title' })?.text || '');
    log(`Nightfall card ${i}:`, title);
    if (title.includes('IMPOSTER') && !sawImposter) {
      sawImposter = true;
      shot('nightfall-card-imposter');
    } else if (title.includes('HEALER') && !sawHealer) {
      sawHealer = true;
      shot('nightfall-card-healer');
    } else if (i === 0) {
      shot('nightfall-card-0');
    }
    await sleep(800);
    await tap({ id: 'reveal-hide' }, 600);
  }
  shot('nightfall-complete');

  // Start Night 1
  await tap({ id: 'night-start' }, 800);
  shot('nightfall-night-intro');
  await tap({ id: 'night-begin' }, 800);
  shot('nightfall-night-turn-gate');

  // Complete all 5 night turns
  for (let i = 0; i < 5; i++) {
    await sleep(1000);
    await tap({ id: 'night-gate-ready' }, 700);
    const nXml = dump();
    const firstTarget = nodes(nXml).find((n) => (n['resource-id'] || '').startsWith('night-target-'));
    if (firstTarget) {
      const [tx, ty] = center(firstTarget);
      adb('shell', 'input', 'tap', String(tx), String(ty));
      await sleep(300);
    }
    if (i === 0) shot('nightfall-night-action');
    await sleep(950);
    await tap({ id: 'night-submit' }, 1400);
  }
  await tap({ id: 'night-resolve' }, 1200);
  shot('nightfall-morning-report');

  // Back out to Home and test Classic RoleCard (with wordless imposter!)
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await sleep(600);
  await tap({ text: 'Leave game' }, 1200);
  await tap({ id: 'home-play' }, 900);
  await tap({ id: 'players-next' }, 900);
  await tap({ id: 'mode-classic' }, 600);
  await tap({ id: 'config-start' }, 2600);
  let impShot = false;
  let civShot = false;
  for (let i = 0; i < 5; i++) {
    await sleep(1000);
    await tap({ id: 'reveal-gate-ready' }, 700);
    const xml = dump();
    const title = decode(find(xml, { id: 'role-title' })?.text || '');
    log(`Classic card ${i}:`, title);
    if (title.includes('IMPOSTER') && !impShot) {
      impShot = true;
      shot('classic-card-imposter');
      // Verify background hide security!
      adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
      await sleep(1200);
      adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
      await sleep(1200);
      const afterBg = dump();
      log('After background -> card hidden?', !find(afterBg, { id: 'role-card' }));
      shot('classic-after-background');
      await sleep(1000);
      await tap({ id: 'reveal-gate-ready' }, 700);
    } else if (!civShot) {
      civShot = true;
      shot('classic-card-civilian');
    }
    await sleep(800);
    await tap({ id: 'reveal-hide' }, 600);
  }
  shot('classic-complete');

  // Go back home and test Online Entry screen
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await sleep(600);
  await tap({ text: 'Leave game' }, 1200);
  await tap({ id: 'home-online' }, 1200);
  shot('online-entry');

  // Airplane mode check (offline home launch)
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  await sleep(600);
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable');
  await sleep(800);
  adb('shell', 'am', 'force-stop', PKG);
  await sleep(800);
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await sleep(2500);
  shot('airplane-mode-home');
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');

  const errs = crashed();
  log('CRASH / ERROR LINES:', errs.length ? errs.join('\n') : 'none');
}

main().catch((e) => {
  console.error('EMULATOR QA FAILED:', e.message);
  try {
    shot('failure');
  } catch {}
  process.exit(1);
});
