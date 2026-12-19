import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Card, SectionTitle } from '../../components/controls';
import { Screen } from '../../components/Screen';
import {
  createOnlineRoom,
  joinOnlineRoom,
  loadSavedOnlineSession,
  resumeOnlineSession,
  useOnlineState,
} from '../../online/client';
import { RADIUS, SPACE, TOUCH, usePalette } from '../../theme';
import { safeBack } from '../../utils/navigation';

export default function OnlineEntryScreen() {
  const p = usePalette();
  const online = useOnlineState();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [serverUrl, setServerUrl] = useState(online.serverUrl);
  const [savedCode, setSavedCode] = useState<string | null>(null);

  useEffect(() => {
    void loadSavedOnlineSession().then((s) => {
      if (s) setSavedCode(s.roomCode);
    });
  }, []);

  useEffect(() => {
    if (online.view) {
      router.replace(online.view.roomStatus === 'in_game' ? '/online/game' : '/online/lobby');
    }
  }, [online.view]);

  const create = async () => {
    if (await createOnlineRoom(name, serverUrl)) router.push('/online/lobby');
  };

  const join = async () => {
    if (await joinOnlineRoom(code, name, serverUrl)) router.push('/online/lobby');
  };

  const reconnect = async () => {
    const s = await loadSavedOnlineSession();
    if (s) {
      resumeOnlineSession(s);
      router.push('/online/lobby');
    }
  };

  return (
    <Screen title="Online Multiplayer" onBack={() => safeBack('/')}>
      <AppText variant="body" tone="muted" style={styles.intro}>
        Play with friends on their own phones over the internet. Offline pass-the-phone remains available with zero
        internet.
      </AppText>

      {savedCode ? (
        <Card tone="primary" style={styles.reconnect}>
          <AppText variant="bodyStrong">Previous room found: {savedCode}</AppText>
          <Button label="Rejoin room" size="md" onPress={() => void reconnect()} testID="online-rejoin" />
        </Card>
      ) : null}

      <SectionTitle>Your name</SectionTitle>
      <TextInput
        value={name}
        onChangeText={(v) => setName(v.slice(0, 20))}
        placeholder="Display name…"
        placeholderTextColor={p.textFaint}
        style={[styles.input, { color: p.text, backgroundColor: p.surface, borderColor: p.border }]}
        autoCapitalize="words"
        testID="online-name"
      />

      <SectionTitle>Create a new room</SectionTitle>
      <Button
        label="Create Room"
        icon="add-circle"
        size="lg"
        disabled={online.status === 'connecting' || !name.trim()}
        onPress={() => void create()}
        testID="online-create"
      />

      <SectionTitle>Join with room code</SectionTitle>
      <TextInput
        value={code}
        onChangeText={(v) =>
          setCode(
            v
              .toUpperCase()
              .replace(/[^A-Z0-9]/g, '')
              .slice(0, 6),
          )
        }
        placeholder="6-CHAR CODE"
        placeholderTextColor={p.textFaint}
        autoCapitalize="characters"
        autoCorrect={false}
        style={[styles.input, styles.codeInput, { color: p.text, backgroundColor: p.surface, borderColor: p.border }]}
        testID="online-code"
      />
      <Button
        label="Join Room"
        icon="enter"
        variant="secondary"
        size="lg"
        disabled={online.status === 'connecting' || !name.trim() || code.length !== 6}
        onPress={() => void join()}
        testID="online-join"
      />

      <SectionTitle hint="Use your deployed Cloudflare Worker URL or local dev server">Server URL</SectionTitle>
      <TextInput
        value={serverUrl}
        onChangeText={setServerUrl}
        placeholder="http://10.0.2.2:8787"
        placeholderTextColor={p.textFaint}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, { color: p.text, backgroundColor: p.surface, borderColor: p.border }]}
        testID="online-server-url"
      />

      {online.error ? (
        <AppText variant="caption" tone="danger" align="center" style={styles.error} testID="online-error">
          {online.error}
        </AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: SPACE.md },
  reconnect: { gap: SPACE.sm, marginBottom: SPACE.md },
  input: {
    minHeight: TOUCH + 4,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    paddingHorizontal: SPACE.lg,
    fontSize: 16,
    marginBottom: SPACE.md,
  },
  codeInput: { letterSpacing: 6, textAlign: 'center', fontWeight: '800', fontSize: 22 },
  error: { marginTop: SPACE.md },
});
