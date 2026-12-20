import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { ChatSheet } from '../../components/ChatSheet';
import { Card, Divider, Pill, SectionTitle, Stepper, ToggleRow } from '../../components/controls';
import { toast } from '../../components/Overlay';
import { Screen } from '../../components/Screen';
import { maxImposters } from '../../game/engine/validation';
import { MODE_ORDER, MODES, NIGHTFALL_MAX_PLAYERS } from '../../game/modes';
import { useT } from '../../localization';
import { leaveOnlineRoom, sendOnlineCommand, useOnlineState } from '../../online/client';
import { RADIUS, SPACE, usePalette } from '../../theme';

export default function OnlineLobbyScreen() {
  const t = useT();
  const p = usePalette();
  const online = useOnlineState();
  const view = online.view;
  const [chatOpen, setChatOpen] = useState(false);

  useEffect(() => {
    if (!view && online.status === 'idle') router.replace('/online');
    if (view?.roomStatus === 'in_game') router.replace('/online/game');
  }, [view, online.status]);

  if (!view) {
    return (
      <Screen scroll={false} title="Connecting…">
        <View style={styles.center}>
          <AppText variant="body" tone="muted" align="center">
            {online.error ?? 'Joining room…'}
          </AppText>
          <Button label="Back" variant="secondary" onPress={leaveOnlineRoom} />
        </View>
      </Screen>
    );
  }

  const isHost = view.self.isHost;
  const me = view.members.find((m) => m.id === view.self.playerId);
  const minPlayers = view.mode === 'nightfall' ? 5 : 3;
  const maxPlayers = view.mode === 'nightfall' ? NIGHTFALL_MAX_PLAYERS : 20;
  const maxImp = Math.max(1, maxImposters(view.members.length, view.config));
  const canStart = isHost && view.members.length >= minPlayers && view.members.length <= maxPlayers;

  const shareRoom = async () => {
    await Share.share({ message: `Join my Imposter Party room: ${view.roomCode}` }).catch(() => undefined);
  };

  const copyCode = async () => {
    await Clipboard.setStringAsync(view.roomCode).catch(() => undefined);
    toast(`Room code ${view.roomCode} copied`);
  };

  return (
    <Screen
      title="Lobby"
      onBack={() => {
        leaveOnlineRoom();
        router.replace('/');
      }}
      footer={
        <>
          {online.error ? (
            <AppText variant="caption" tone="danger" align="center">
              {online.error}
            </AppText>
          ) : null}
          <View style={styles.footerRow}>
            <Button
              label={`Chat (${view.chat.length})`}
              icon="chatbubbles"
              variant="secondary"
              size="md"
              style={styles.flex}
              onPress={() => setChatOpen(true)}
              testID="lobby-chat-open"
            />
            {isHost ? (
              <Button
                label="Start"
                icon="play"
                size="md"
                style={styles.flex}
                disabled={!canStart}
                onPress={() => sendOnlineCommand({ type: 'START_GAME' })}
                testID="lobby-start"
              />
            ) : (
              <Button
                label={me?.ready ? 'Not Ready' : 'Ready'}
                icon={me?.ready ? 'close-circle' : 'checkmark-circle'}
                variant={me?.ready ? 'secondary' : 'primary'}
                size="md"
                style={styles.flex}
                onPress={() => sendOnlineCommand({ type: 'SET_READY', ready: !me?.ready })}
                testID="lobby-ready"
              />
            )}
          </View>
        </>
      }
    >
      <Card tone="primary" style={styles.codeCard}>
        <AppText variant="label" tone="muted" align="center">
          ROOM CODE
        </AppText>
        <Pressable onPress={() => void copyCode()} accessibilityRole="button" testID="lobby-code">
          <AppText variant="hero" align="center" style={styles.code}>
            {view.roomCode}
          </AppText>
        </Pressable>
        <View style={styles.codeBtns}>
          <Button label="Copy" size="md" variant="ghost" icon="copy" onPress={() => void copyCode()} />
          <Button label="Share" size="md" variant="ghost" icon="share-outline" onPress={() => void shareRoom()} />
        </View>
      </Card>

      {online.status === 'reconnecting' ? (
        <Card tone="danger" style={styles.banner}>
          <AppText variant="caption" align="center">
            Reconnecting…
          </AppText>
        </Card>
      ) : null}

      <SectionTitle hint={`Min ${minPlayers} · Max ${maxPlayers}`}>{`Players (${view.members.length})`}</SectionTitle>
      <Card style={styles.listCard}>
        {view.members.map((m, i) => (
          <React.Fragment key={m.id}>
            {i > 0 ? <Divider /> : null}
            <View style={styles.memberRow}>
              <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
                {m.name} {m.id === view.self.playerId ? '(You)' : ''}
              </AppText>
              {m.isHost ? <Pill label="Host" tone="primary" /> : null}
              {!m.connected ? <Pill label="Offline" tone="danger" /> : null}
              {m.ready && !m.isHost ? <Pill label="Ready" tone="success" /> : null}
              {isHost && m.id !== view.self.playerId ? (
                <Pressable
                  onPress={() => sendOnlineCommand({ type: 'KICK_PLAYER', targetId: m.id })}
                  style={[styles.kickBtn, { borderColor: p.danger }]}
                  accessibilityLabel={`Kick ${m.name}`}
                >
                  <AppText variant="caption" tone="danger">
                    Kick
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </React.Fragment>
        ))}
      </Card>

      <SectionTitle>Mode</SectionTitle>
      <View style={styles.modeGrid}>
        {MODE_ORDER.map((id) => {
          const sel = view.config.mode === id;
          return (
            <Pressable
              key={id}
              disabled={!isHost}
              onPress={() => sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { mode: id } })}
              style={[
                styles.modeChip,
                {
                  backgroundColor: sel ? p.primarySoft : p.surface,
                  borderColor: sel ? p.primary : p.border,
                  opacity: !isHost && !sel ? 0.5 : 1,
                },
              ]}
              testID={`lobby-mode-${id}`}
            >
              <AppText variant="bodyStrong">{`${MODES[id].emoji} ${t(`mode.${id}.name`)}`}</AppText>
            </Pressable>
          );
        })}
      </View>

      {isHost ? (
        <Card style={[styles.listCard, styles.gapTop]}>
          <View style={styles.memberRow}>
            <AppText variant="bodyStrong" style={styles.flex}>
              {`Imposters (${Math.min(view.config.imposterCount, maxImp)})`}
            </AppText>
            <Stepper
              value={Math.min(view.config.imposterCount, maxImp)}
              min={1}
              max={maxImp}
              onChange={(v) => sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { imposterCount: v } })}
              label="Imposters"
            />
          </View>
          {view.config.mode === 'classic' || view.config.mode === 'chaos' || view.config.mode === 'nightfall' ? (
            <ToggleRow
              label="Imposter hint"
              hint="Imposter sees the category name"
              value={view.config.imposterHint}
              onChange={(v) => sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { imposterHint: v } })}
            />
          ) : null}
          <ToggleRow
            label="Imposters know each other"
            value={view.config.impostersSeeTeammates}
            onChange={(v) => sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { impostersSeeTeammates: v } })}
          />
          <ToggleRow
            label="Allow abstaining"
            value={view.config.allowAbstain}
            onChange={(v) => sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { allowAbstain: v } })}
          />
          {view.config.mode === 'nightfall' ? (
            <ToggleRow
              label="Healer"
              value={view.config.roles.healer ?? true}
              onChange={(v) =>
                sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { roles: { ...view.config.roles, healer: v } } })
              }
            />
          ) : null}
          <ToggleRow
            label="Detective"
            value={view.config.roles.detective}
            onChange={(v) =>
              sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { roles: { ...view.config.roles, detective: v } } })
            }
          />
          <ToggleRow
            label="Jester"
            value={view.config.roles.jester}
            onChange={(v) =>
              sendOnlineCommand({ type: 'UPDATE_CONFIG', patch: { roles: { ...view.config.roles, jester: v } } })
            }
          />
        </Card>
      ) : null}

      {chatOpen ? <ChatSheet view={view} mutedLocal={online.mutedLocal} onClose={() => setChatOpen(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', gap: SPACE.lg },
  codeCard: { gap: SPACE.xs, alignItems: 'center', paddingVertical: SPACE.lg },
  code: { letterSpacing: 8 },
  codeBtns: { flexDirection: 'row', gap: SPACE.md },
  banner: { marginTop: SPACE.sm, paddingVertical: SPACE.xs },
  listCard: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: 48 },
  kickBtn: { borderWidth: 1, borderRadius: RADIUS.sm, paddingHorizontal: SPACE.sm, paddingVertical: 4 },
  modeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  modeChip: {
    flexBasis: '47%',
    flexGrow: 1,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    padding: SPACE.sm,
    alignItems: 'center',
  },
  gapTop: { marginTop: SPACE.md },
  footerRow: { flexDirection: 'row', gap: SPACE.sm },
  flex: { flex: 1 },
});
