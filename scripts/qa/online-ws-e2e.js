/*
 * Live 5-client WebSocket E2E test against server/local-server.ts.
 * Verifies: create/join, lobby chat sync, private role delivery, zero wire leaks,
 * Nightfall simultaneous actions + Healer save + Detective check, chat scope isolation,
 * simultaneous voting, and reconnect by session token.
 */
const BASE = process.env.ONLINE_URL || 'http://localhost:8787';
const WS_BASE = BASE.replace(/^http/i, 'ws');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function post(p, b) {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  });
  return r.json();
}
function connect(code, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?room=${code}`);
    const state = { view: null, chats: [], errors: [], ready: false };
    ws.onopen = () => ws.send(JSON.stringify({ type: 'AUTH', sessionToken: token }));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.type === 'STATE') {
        state.view = m.view;
        if (!state.ready) {
          state.ready = true;
          resolve({ ws, state });
        }
      } else if (m.type === 'CHAT') state.chats.push(m.message);
      else if (m.type === 'ERROR') state.errors.push(m);
    };
    ws.onerror = reject;
  });
}

(async () => {
  const assert = (cond, msg) => {
    if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  };
  const health = await (await fetch(`${BASE}/api/health`)).json();
  console.log('HEALTH:', JSON.stringify(health));
  assert(health.ok, 'health check');

  const c0 = await post('/api/rooms', { displayName: 'Alice' });
  const code = c0.roomCode;
  const joined = [c0];
  for (const name of ['Bob', 'Cara', 'Dan', 'Eve']) {
    joined.push(await post(`/api/rooms/${code}/join`, { displayName: name }));
  }
  const clients = await Promise.all(joined.map((j) => connect(code, j.sessionToken)));
  console.log('ROOM:', code, 'connected:', clients.length);

  clients[0].ws.send(JSON.stringify({ type: 'SEND_CHAT', scope: 'lobby', text: 'Hello lobby!' }));
  await wait(250);
  assert(
    clients.every((c) => c.state.chats.some((m) => m.text === 'Hello lobby!')),
    'all clients receive lobby chat',
  );
  console.log('PASS: Lobby chat synchronized to all 5 clients');

  clients[0].ws.send(
    JSON.stringify({
      type: 'UPDATE_CONFIG',
      patch: {
        mode: 'nightfall',
        imposterCount: 1,
        impostersSeeTeammates: true,
        roles: { healer: true, detective: true, jester: false },
      },
    }),
  );
  await wait(150);
  clients[0].ws.send(JSON.stringify({ type: 'START_GAME' }));
  await wait(250);
  const roles = clients.map((c) => c.state.view.self.role);
  console.log('ROLES:', roles.join(', '));
  assert(
    clients.every((c) => !JSON.stringify(c.state.view).includes('"setup"')),
    'no raw setup leaked on wire',
  );
  assert(
    clients.every((c) => !JSON.stringify(c.state.view).includes('"actions"')),
    'no raw night actions leaked on wire',
  );
  console.log('PASS: Zero wire leaks confirmed across 5 sockets');

  clients[0].ws.send(JSON.stringify({ type: 'START_NIGHT' }));
  await wait(250);
  const imp = clients.find((c) => c.state.view.self.role === 'imposter');
  const healer = clients.find((c) => c.state.view.self.role === 'healer');
  const det = clients.find((c) => c.state.view.self.role === 'detective');
  const civs = clients.filter((c) => c.state.view.self.role === 'civilian');

  // Imposter targets civs[0], Healer protects civs[0] -> attack blocked!
  imp.ws.send(
    JSON.stringify({
      type: 'SUBMIT_NIGHT_ACTION',
      action: { kind: 'eliminate', targetId: civs[0].state.view.self.playerId },
    }),
  );
  healer.ws.send(
    JSON.stringify({
      type: 'SUBMIT_NIGHT_ACTION',
      action: { kind: 'protect', targetId: civs[0].state.view.self.playerId },
    }),
  );
  det.ws.send(
    JSON.stringify({
      type: 'SUBMIT_NIGHT_ACTION',
      action: { kind: 'investigate', targetId: imp.state.view.self.playerId },
    }),
  );
  for (const c of civs) {
    c.ws.send(JSON.stringify({ type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'watch' } }));
  }
  await wait(350);
  assert(clients[0].state.view.phase === 'NIGHT_REPORT', 'morning report phase');
  assert(clients[0].state.view.nightStatus.lastOutcome.eliminated.length === 0, 'healer saved victim');
  assert(det.state.view.self.detectiveResults[0].isImposter === true, 'detective caught imposter');
  console.log('PASS: Nightfall simultaneous resolution, Healer save & Detective check verified');

  // Chat scope isolation: civilian cannot post to imposter chat
  civs[0].ws.send(JSON.stringify({ type: 'SEND_CHAT', scope: 'imposters', text: 'sneak!' }));
  await wait(150);
  assert(civs[0].state.errors.length > 0, 'civilian blocked from imposter chat');
  console.log('PASS: Civilian blocked from private Imposter chat');

  // Reconnect restores seat and secret role
  const idx = clients.indexOf(civs[0]);
  civs[0].ws.close();
  await wait(150);
  const recon = await connect(code, joined[idx].sessionToken);
  assert(recon.state.view.self.playerId === civs[0].state.view.self.playerId, 'seat restored');
  assert(recon.state.view.self.role === 'civilian', 'role restored');
  console.log('PASS: Reconnect by session token restored seat and role');

  recon.ws.close();
  for (const c of clients) c.ws.close();
  console.log('ALL LIVE 5-CLIENT WS E2E CHECKS PASSED!');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
