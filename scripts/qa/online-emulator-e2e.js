/*
 * Live 2-client Online Multiplayer QA: Android emulator (emulator-5554) + Node WS client.
 * Captures updated Home screenshot (verifying footer spacing fix), Online Lobby, and live Chat.
 * Only ever targets emulator-5554 (never touches physical devices or other emulators).
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ADB = 'C:\\AndroidSdk\\platform-tools\\adb.exe';
const SERIAL = 'emulator-5554';
const PKG = 'com.imposterparty.game';
const SERVER_LOCAL = 'http://localhost:8787';
const SERVER_EMU = 'http://10.0.2.2:8787';
const WS_LOCAL = 'ws://localhost:8787';
const OUT_DIR = path.join(__dirname, '..', '..', 'qa-shots', 'device', 'upgrade-v2');

fs.mkdirSync(OUT_DIR, { recursive: true });

function adb(...args) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
}
function adbBuf(...args) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], { maxBuffer: 20 * 1024 * 1024 });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function dumpXml() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  return adb('shell', 'cat', '/sdcard/ui.xml');
}
function shot(name) {
  const buf = adbBuf('exec-out', 'screencap', '-p');
  const p = path.join(OUT_DIR, name);
  fs.writeFileSync(p, buf);
  console.log(`SHOT: ${name} (${buf.length} bytes)`);
}
function parseNodes(xml) {
  const nodes = [];
  const re = /<node\s+([^>]+?)\/?>(?:<\/node>)?/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = {};
    const are = /([\w-]+)="([^"]*)"/g;
    let am;
    while ((am = are.exec(m[1]))) attrs[am[1]] = am[2];
    const b = attrs.bounds && attrs.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (b) {
      attrs.x1 = +b[1];
      attrs.y1 = +b[2];
      attrs.x2 = +b[3];
      attrs.y2 = +b[4];
      attrs.cx = Math.round((attrs.x1 + attrs.x2) / 2);
      attrs.cy = Math.round((attrs.y1 + attrs.y2) / 2);
    }
    nodes.push(attrs);
  }
  return nodes;
}
function findNode(xml, pred) {
  return parseNodes(xml).find(pred);
}
function tap(node) {
  if (!node) throw new Error('tap: node not found');
  adb('shell', 'input', 'tap', String(node.cx), String(node.cy));
}
async function waitForNode(pred, label, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const xml = dumpXml();
    const n = findNode(xml, pred);
    if (n) return { node: n, xml };
    await wait(600);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}
function clearAndType(node, text) {
  tap(node);
  // Select all & backspace safely
  adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END');
  for (let i = 0; i < 36; i++) adb('shell', 'input', 'keyevent', 'KEYCODE_DEL');
  adb('shell', 'input', 'text', text.replace(/ /g, '%s'));
}

async function joinAsNode(code) {
  const r = await fetch(`${SERVER_LOCAL}/api/rooms/${code}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'NodePeer' }),
  });
  const data = await r.json();
  if (!data.sessionToken) throw new Error(`Node join failed: ${JSON.stringify(data)}`);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_LOCAL}/ws?room=${code}`);
    let opened = false;
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'AUTH', sessionToken: data.sessionToken }));
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type === 'STATE' && !opened) {
        opened = true;
        resolve({ ws, view: m.view });
      }
    };
    ws.onerror = reject;
  });
}

(async () => {
  // Ensure airplane mode is off and server is reachable
  adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable');
  await wait(800);
  const health = await (await fetch(`${SERVER_LOCAL}/api/health`)).json();
  console.log('SERVER HEALTH:', JSON.stringify(health));

  adb('logcat', '-c');
  adb('shell', 'am', 'force-stop', PKG);
  adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1');
  await wait(4500);

  // If onboarding shows up, skip it
  let xml = dumpXml();
  const skip = findNode(xml, (n) => n.text === 'Skip');
  if (skip) {
    tap(skip);
    await wait(1200);
    xml = dumpXml();
  }

  // Wait for home-online button & screenshot fixed Home layout
  const homeRes = await waitForNode(
    (n) => (n['resource-id'] || '').includes('home-online') || (n.text || '').includes('Online Multiplayer'),
    'home-online',
  );
  await wait(600);
  shot('21-home-fixed.png');

  // Open Online Multiplayer
  tap(homeRes.node);
  const nameRes = await waitForNode(
    (n) => (n['resource-id'] || '').includes('online-name') || (n.text || '').includes('Display name'),
    'online-name',
  );
  const urlNode = findNode(
    nameRes.xml,
    (n) => (n['resource-id'] || '').includes('online-server-url') || (n.text || '').includes('8787'),
  );
  if (urlNode && !(urlNode.text || '').includes('10.0.2.2:8787')) {
    clearAndType(urlNode, SERVER_EMU);
    await wait(300);
  }
  clearAndType(nameRes.node, 'EmuHost');
  await wait(400);
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); // hide keyboard
  await wait(500);

  const createRes = await waitForNode(
    (n) => (n['resource-id'] || '').includes('online-create') || n.text === 'Create Room',
    'online-create',
  );
  tap(createRes.node);

  // Wait for lobby & extract 6-char room code
  const lobbyRes = await waitForNode(
    (n) => (n['resource-id'] || '').includes('lobby-code') || /^[A-HJ-NP-Z2-9]{6}$/.test((n.text || '').trim()),
    'lobby-code',
    20000,
  );
  const codeNode =
    findNode(lobbyRes.xml, (n) => /^[A-HJ-NP-Z2-9]{6}$/.test((n.text || '').trim())) ||
    findNode(lobbyRes.xml, (n) => /^[A-Z0-9]{6}$/.test((n.text || '').trim()));
  if (!codeNode) throw new Error('Could not extract room code from lobby XML');
  const roomCode = codeNode.text.trim();
  console.log('EMU ROOM CODE:', roomCode);

  // Join with independent Node WS client
  const peer = await joinAsNode(roomCode);
  console.log('NODE PEER JOINED:', peer.view.members.map((m) => m.name).join(', '));
  peer.ws.send(JSON.stringify({ type: 'SEND_CHAT', scope: 'lobby', text: 'Hello from NodePeer!' }));
  await wait(1200);

  // Verify emulator UI shows NodePeer + Chat (1)
  const syncRes = await waitForNode((n) => (n.text || '').includes('NodePeer'), 'NodePeer in emulator lobby', 10000);
  console.log('PASS: Emulator lobby synced NodePeer');
  shot('22-online-lobby-host.png');

  const chatBtn = findNode(
    syncRes.xml,
    (n) => (n['resource-id'] || '').includes('lobby-chat-open') || (n.text || '').startsWith('Chat ('),
  );
  if (!chatBtn) throw new Error('lobby-chat-open button not found');
  tap(chatBtn);
  await waitForNode((n) => (n.text || '').includes('Hello from NodePeer!'), 'NodePeer chat message on emulator', 10000);
  console.log('PASS: Live chat message visible on emulator');
  shot('23-online-lobby-chat.png');

  peer.ws.close();

  // Check for fatal JS/Android errors
  const log = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E');
  console.log('CRASH / ERROR LINES:', log.trim() ? log.trim().slice(0, 1000) : 'none');
  console.log('ONLINE EMU E2E: PASS');
})().catch((err) => {
  console.error('ONLINE EMU E2E FAILED:', err);
  process.exit(1);
});
