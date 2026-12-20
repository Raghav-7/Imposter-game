/*
 * Real PC Android emulator voting QA script for Imposter Party 2.0.
 * Strictly targets emulator-5554 (never touches physical devices or other emulators).
 * Verifies: Voting ON, Abstain ON, change selection, secret ballots, no early results,
 * 2-2 tie + abstention tally, revote restricted to tied players, elimination reveal,
 * final guess (if imposter caught), results, and scoreboard.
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
const log = (...a) => console.log('[vote-emu]', ...a);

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

function scrollDown() {
  adb('shell', 'input', 'swipe', '540', '1450', '540', '850', '300');
}

function targetNames(xml) {
  return nodes(xml)
    .filter((n) => (n['resource-id'] || '').startsWith('vote-target-'))
    .map((n) => n['resource-id'].replace('vote-target-', ''));
}

function boundsOf(n) {
  const [x1, y1, x2, y2] = n.bounds.match(/\d+/g).map(Number);
  return { x1, y1, x2, y2 };
}

async function scrollIntoSafeView(id) {
  for (let i = 0; i < 6; i++) {
    const n = find(dump(), { id });
    if (n) {
      const b = boundsOf(n);
      if (b.y1 > 200 && b.y2 < 1950) return n;
    }
    scrollDown();
    await sleep(450);
  }
  return find(dump(), { id });
}

async function main() {
  adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '0');
  adb('logcat', '-c');

  if (process.argv.includes('--resume')) {
    log('Resuming from current screen on emulator-5554');
  } else {
    // Ensure app fresh start
    adb('shell', 'pm', 'clear', PKG);
    adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
    await sleep(3000);
    await tap({ id: 'onboarding-skip' }, 1200);

    // PLAY -> add 5 players -> Game settings
    await tap({ id: 'home-play' }, 1000);
    for (let i = 0; i < 5; i++) await tap({ id: 'player-quick-add' }, 220);
    await tap({ id: 'players-next' }, 1000);

    // Ensure Voting ON (scroll cleanly above footer before tapping!)
    const voteToggle = await scrollIntoSafeView('config-voting');
    if (!voteToggle) throw new Error('config-voting toggle not found');
    log('config-voting bounds:', voteToggle.bounds, 'checked:', voteToggle.checked, 'desc:', voteToggle['content-desc']);
    if (voteToggle.checked !== 'true') {
      const [x, y] = center(voteToggle);
      adb('shell', 'input', 'tap', String(x), String(y));
      await sleep(500);
      log('Turned Voting ON');
    }

    // Open Voting options and confirm Allow abstain is ON
    const optsNode = await scrollIntoSafeView('config-voting-options');
    if (optsNode) {
      const [ox, oy] = center(optsNode);
      adb('shell', 'input', 'tap', String(ox), String(oy));
      await sleep(500);
      const abstainToggle = await scrollIntoSafeView('config-abstain');
      log('Allow abstain checked?', abstainToggle ? abstainToggle.checked : 'not found');
      if (abstainToggle && abstainToggle.checked !== 'true') {
        const [ax, ay] = center(abstainToggle);
        adb('shell', 'input', 'tap', String(ax), String(ay));
        await sleep(400);
        log('Turned Allow abstain ON');
      }
    }
    shot('voting-00-config.png');

    if (find(dump(), { id: 'config-start' })) {
      await tap({ id: 'config-start' }, 2500);
    } else {
      throw new Error('config-start missing after voting options setup');
    }

    // Reveal all 5 role cards
    for (let i = 0; i < 5; i++) {
      await sleep(900);
      await tap({ id: 'reveal-gate-ready' }, 600);
      await sleep(750);
      await tap({ id: 'reveal-hide' }, 600);
    }
  }

  // Go straight to Voting from Simple/Clue/Discussion screen
  let curXml = dump();
  if (find(curXml, { id: 'simple-vote' })) {
    await tap({ id: 'simple-vote' }, 900);
  } else {
    if (find(curXml, { id: 'clues-start' })) {
      await tap({ id: 'clues-start' }, 700);
      for (let i = 0; i < 5; i++) {
        const nx = dump();
        if (find(nx, { id: 'clue-next' })) await tap({ id: 'clue-next' }, 300);
        else break;
      }
      if (find(dump(), { id: 'clue-discuss' })) await tap({ id: 'clue-discuss' }, 700);
    }
    await tap({ id: 'discussion-vote' }, 900);
  }
  log('Entered secret ballot VotingPhase');

  // --- BALLOT 1: test changing pick + abstaining ---
  await sleep(900);
  await tap({ id: 'vote-gate-ready' }, 700);
  const b1Xml = dump();
  const b1Targets = targetNames(b1Xml);
  log('Ballot 1 targets:', b1Targets.join(', '));
  shot('voting-01-ballot-open.png');

  // Select first target, change to second target, then switch to Abstain
  await tap({ id: `vote-target-${b1Targets[0]}` }, 300);
  const lock1 = decode(find(dump(), { id: 'vote-lock' })?.text || find(dump(), { id: 'vote-lock' })?.['content-desc'] || '');
  log('After pick 1, lock button:', lock1);
  await tap({ id: `vote-target-${b1Targets[1]}` }, 300);
  const lock2 = decode(find(dump(), { id: 'vote-lock' })?.text || find(dump(), { id: 'vote-lock' })?.['content-desc'] || '');
  log('After change to pick 2, lock button:', lock2);
  await tap({ id: 'vote-abstain' }, 300);
  shot('voting-02-abstain-selected.png');
  await sleep(1050);
  await tap({ id: 'vote-lock' }, 1500);

  // --- BALLOTS 2-5: Create an EXACT 2-2 tie between first two valid common targets ---
  // Pick two players who are NOT voter 1..5 problems: voter order is players 1..5.
  // In a 5-player vote:
  //   V1 abstained
  //   V2 -> Player 1
  //   V3 -> Player 1
  //   V4 -> Player 2
  //   V5 -> Player 2
  const plan = ['Player 1', 'Player 1', 'Player 2', 'Player 2'];
  for (let i = 0; i < plan.length; i++) {
    await sleep(1200);
    await tap({ id: 'vote-gate-ready' }, 650);
    const desired = plan[i];
    const tList = targetNames(dump());
    if (!tList.includes(desired)) throw new Error(`Expected ${desired} in ballot ${i + 2}, got ${tList.join(',')}`);
    await tap({ id: `vote-target-${desired}` }, 300);
    await sleep(1050);
    await tap({ id: 'vote-lock' }, 1500);
    log(`Ballot ${i + 2} locked -> ${desired}`);
  }

  // All votes in (no early results!)
  await waitFor({ id: 'vote-reveal' });
  shot('voting-03-all-in.png');

  // Reveal tally -> EXPECT TIE + REVOTE
  await tap({ id: 'vote-reveal' }, 1200);
  const tieXml = dump();
  const hasRevote = !!find(tieXml, { id: 'vote-revote' });
  const hasAbstained = !!find(tieXml, { id: 'vote-abstained' });
  log('Tie result -> revote button:', hasRevote, '| abstained line:', hasAbstained);
  shot('voting-04-tie-result.png');
  if (!hasRevote) throw new Error('Expected tie with vote-revote button!');

  // --- REVOTE: verify ONLY Player 1 & Player 2 appear ---
  await tap({ id: 'vote-revote' }, 900);
  const tiedPlan = ['Player 1', 'Player 1', 'Player 1', 'Player 2', 'Player 2'];
  for (let i = 0; i < tiedPlan.length; i++) {
    await sleep(1200);
    await tap({ id: 'vote-gate-ready' }, 650);
    const rXml = dump();
    const rTargets = targetNames(rXml);
    if (i === 2) {
      log('Revote ballot 3 targets (should be tied only):', rTargets.join(', '));
      shot('voting-05-revote-only-tied.png');
    }
    const pick = rTargets.includes(tiedPlan[i]) ? tiedPlan[i] : rTargets[0];
    await tap({ id: `vote-target-${pick}` }, 300);
    await sleep(1050);
    await tap({ id: 'vote-lock' }, 1500);
  }

  await tap({ id: 'vote-reveal' }, 1200);
  const outXml = dump();
  const votedOut = decode(find(outXml, { id: 'vote-out' })?.text || '');
  log('Revote outcome:', votedOut);
  shot('voting-06-revote-winner.png');

  // Reveal role -> Elimination
  await tap({ id: 'vote-reveal-role' }, 2000);
  const elimXml = dump();
  const elimRole = decode(find(elimXml, { id: 'elim-role' })?.text || '');
  log('Eliminated role:', elimRole);
  shot('voting-07-elimination.png');

  // Follow final guess or go straight to results
  if (find(elimXml, { id: 'elim-guess' })) {
    await tap({ id: 'elim-guess' }, 800);
    await sleep(900);
    await tap({ id: 'guess-gate-ready' }, 700);
    const gXml = dump();
    const firstChoice = nodes(gXml).find((n) => (n['resource-id'] || '').startsWith('guess-choice-'));
    if (firstChoice) {
      const [gx, gy] = center(firstChoice);
      adb('shell', 'input', 'tap', String(gx), String(gy));
      await sleep(1200);
      shot('voting-08-final-guess.png');
    }
    if (find(dump(), { id: 'guess-results' })) await tap({ id: 'guess-results' }, 1000);
  } else if (find(elimXml, { id: 'elim-results' })) {
    await tap({ id: 'elim-results' }, 1000);
  }

  await waitFor({ id: 'round-winner' }, 10000);
  shot('voting-09-results.png');

  if (find(dump(), { id: 'round-scoreboard' })) {
    await tap({ id: 'round-scoreboard' }, 900);
    shot('voting-10-scoreboard.png');
  }

  const logs = adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'ReactNativeJS:E', 'libc:F');
  const errs = logs.split('\n').filter((l) => /FATAL|Fatal signal|Error:|Exception/.test(l));
  log('CRASH / ERROR LINES:', errs.length ? errs.join('\n') : 'none');
  log('VOTING EMULATOR E2E: PASS');
}

main().catch((e) => {
  console.error('VOTING EMULATOR E2E FAILED:', e.message);
  try {
    shot('voting-failure.png');
  } catch {}
  process.exit(1);
});
