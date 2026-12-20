import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';

import type { ChatMessage, ClientCommand, ClientView, ServerMessage } from './protocol';
import { isValidRoomCode } from './protocol';

export interface OnlineSession {
  serverUrl: string;
  roomCode: string;
  playerId: string;
  sessionToken: string;
  displayName: string;
}

export interface OnlineClientState {
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  serverUrl: string;
  session: OnlineSession | null;
  view: ClientView | null;
  error: string | null;
  mutedLocal: string[];
}

const DEFAULT_SERVER_URL =
  (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_ONLINE_SERVER_URL) ||
  'https://imposter-party-online.imposter-raghav.workers.dev';

const SESSION_KEY = 'ip.onlineSession.v1';

let state: OnlineClientState = {
  status: 'idle',
  serverUrl: DEFAULT_SERVER_URL,
  session: null,
  view: null,
  error: null,
  mutedLocal: [],
};

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
let manualClose = false;
let actionSeq = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function setState(patch: Partial<OnlineClientState>) {
  state = { ...state, ...patch };
  emit();
}

async function saveSession(session: OnlineSession | null) {
  try {
    if (Platform.OS === 'web') return;
    // Dynamic require keeps offline/web tests resilient even before native rebuild.
    const SecureStore = await import('expo-secure-store');
    if (session) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
    else await SecureStore.deleteItemAsync(SESSION_KEY);
  } catch {
    // Session persistence is best-effort.
  }
}

export async function loadSavedOnlineSession(): Promise<OnlineSession | null> {
  try {
    if (Platform.OS === 'web') return null;
    const SecureStore = await import('expo-secure-store');
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OnlineSession;
    if (!parsed?.roomCode || !parsed?.sessionToken || !parsed?.playerId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getOnlineState(): OnlineClientState {
  return state;
}

export function subscribeOnline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOnlineState(): OnlineClientState {
  return useSyncExternalStore(subscribeOnline, getOnlineState, getOnlineState);
}

export function setOnlineServerUrl(url: string) {
  const clean = url.trim().replace(/\/+$/, '');
  if (clean) setState({ serverUrl: clean });
}

export function toggleLocalMute(playerId: string) {
  const next = state.mutedLocal.includes(playerId)
    ? state.mutedLocal.filter((id) => id !== playerId)
    : [...state.mutedLocal, playerId];
  setState({ mutedLocal: next });
}

function toWsUrl(httpUrl: string, roomCode: string): string {
  const base = httpUrl.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
  return `${base}/ws?room=${encodeURIComponent(roomCode)}`;
}

function clearReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function closeSocket() {
  clearReconnect();
  if (socket) {
    try {
      socket.close();
    } catch {
      // ignore
    }
    socket = null;
  }
}

function connectSocket(session: OnlineSession) {
  closeSocket();
  manualClose = false;
  setState({ status: reconnectAttempts > 0 ? 'reconnecting' : 'connecting', error: null });

  const ws = new WebSocket(toWsUrl(session.serverUrl, session.roomCode));
  socket = ws;

  ws.onopen = () => {
    reconnectAttempts = 0;
    ws.send(JSON.stringify({ type: 'AUTH', sessionToken: session.sessionToken }));
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(String(event.data)) as ServerMessage;
      if (msg.type === 'STATE') {
        setState({ view: msg.view, status: 'connected', error: null });
      } else if (msg.type === 'CHAT' && state.view) {
        const exists = state.view.chat.some((c: ChatMessage) => c.id === msg.message.id);
        if (!exists) {
          setState({ view: { ...state.view, chat: [...state.view.chat, msg.message].slice(-120) } });
        }
      } else if (msg.type === 'ERROR') {
        setState({ error: msg.message });
      } else if (msg.type === 'KICKED') {
        manualClose = true;
        closeSocket();
        void saveSession(null);
        setState({ status: 'error', session: null, view: null, error: msg.reason || 'Removed from room.' });
      }
    } catch {
      // Ignore malformed frame.
    }
  };

  ws.onerror = () => {
    if (!manualClose) setState({ error: 'Connection error. Retrying…' });
  };

  ws.onclose = (ev) => {
    if (socket === ws) socket = null;
    if (manualClose || !state.session) return;
    // Never retry forever on permanent auth failure (4001) or kick (4002).
    if (ev && (ev.code === 4001 || ev.code === 4002)) {
      manualClose = true;
      void saveSession(null);
      setState({
        status: 'error',
        session: null,
        view: null,
        error: ev.code === 4002 ? 'Removed from room.' : 'Session expired. Please rejoin.',
      });
      return;
    }
    reconnectAttempts += 1;
    const delay = Math.min(10_000, 600 * 2 ** Math.min(reconnectAttempts, 4));
    setState({ status: 'reconnecting' });
    reconnectTimer = setTimeout(() => {
      if (!manualClose && state.session) connectSocket(state.session);
    }, delay);
  };
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 10_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = {
        message:
          res.status === 500 || res.status === 503
            ? 'Online server is temporarily unavailable. Offline mode still works.'
            : `Server returned an unexpected response (${res.status}).`,
      };
    }
    return { res, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function createOnlineRoom(displayName: string, serverUrl = state.serverUrl): Promise<boolean> {
  const name = displayName.trim();
  if (!name) {
    setState({ error: 'Enter your name first.' });
    return false;
  }
  const base = serverUrl.trim().replace(/\/+$/, '');
  setState({ status: 'connecting', serverUrl: base, error: null });
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: name }),
    });
    const roomCode = typeof data.roomCode === 'string' ? data.roomCode : '';
    const playerId = typeof data.playerId === 'string' ? data.playerId : '';
    const sessionToken = typeof data.sessionToken === 'string' ? data.sessionToken : '';
    if (!res.ok || !roomCode || !playerId || !sessionToken) {
      setState({
        status: 'error',
        error: typeof data.message === 'string' ? data.message : 'Could not create room.',
      });
      return false;
    }
    const session: OnlineSession = {
      serverUrl: base,
      roomCode,
      playerId,
      sessionToken,
      displayName: name,
    };
    setState({ session, view: null, error: null });
    void saveSession(session);
    connectSocket(session);
    return true;
  } catch {
    setState({ status: 'error', error: 'Cannot reach server. Check your internet connection.' });
    return false;
  }
}

export async function joinOnlineRoom(
  roomCodeRaw: string,
  displayName: string,
  serverUrl = state.serverUrl,
): Promise<boolean> {
  const code = roomCodeRaw.trim().toUpperCase();
  const name = displayName.trim();
  if (!isValidRoomCode(code)) {
    setState({ error: 'Enter a valid 6-character room code.' });
    return false;
  }
  if (!name) {
    setState({ error: 'Enter your name first.' });
    return false;
  }
  const base = serverUrl.trim().replace(/\/+$/, '');
  setState({ status: 'connecting', serverUrl: base, error: null });
  try {
    const { res, data } = await fetchJsonWithTimeout(`${base}/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: name }),
    });
    const playerId = typeof data.playerId === 'string' ? data.playerId : '';
    const sessionToken = typeof data.sessionToken === 'string' ? data.sessionToken : '';
    if (!res.ok || !playerId || !sessionToken) {
      setState({
        status: 'error',
        error: typeof data.message === 'string' ? data.message : 'Could not join room.',
      });
      return false;
    }
    const session: OnlineSession = {
      serverUrl: base,
      roomCode: code,
      playerId,
      sessionToken,
      displayName: name,
    };
    setState({ session, view: null, error: null });
    void saveSession(session);
    connectSocket(session);
    return true;
  } catch {
    setState({ status: 'error', error: 'Cannot reach server. Check your internet connection.' });
    return false;
  }
}

export function resumeOnlineSession(session: OnlineSession) {
  setState({ session, serverUrl: session.serverUrl, error: null });
  connectSocket(session);
}

export function sendOnlineCommand(cmd: ClientCommand): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    setState({ error: 'Not connected to server.' });
    return false;
  }
  const payload = cmd.actionId ? cmd : { ...cmd, actionId: `a_${Date.now()}_${++actionSeq}` };
  socket.send(JSON.stringify(payload));
  return true;
}

export function leaveOnlineRoom() {
  const prev = socket;
  manualClose = true;
  clearReconnect();
  if (prev && prev.readyState === WebSocket.OPEN) {
    try {
      prev.send(JSON.stringify({ type: 'LEAVE_ROOM' }));
    } catch {
      // ignore
    }
    // Brief flush delay so LEAVE_ROOM reaches the server before socket teardown.
    setTimeout(() => {
      try {
        prev.close();
      } catch {
        // ignore
      }
    }, 80);
  } else {
    closeSocket();
  }
  socket = null;
  void saveSession(null);
  setState({ status: 'idle', session: null, view: null, error: null, mutedLocal: [] });
}
