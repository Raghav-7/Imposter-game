import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from './AppText';
import { Button } from './Button';
import { useKeyboardVisible } from '../hooks/useKeyboardVisible';
import { MAX_CHAT_LENGTH, type ChatScope, type ClientView } from '../online/protocol';
import { sendOnlineCommand, toggleLocalMute } from '../online/client';
import { RADIUS, SPACE, usePalette } from '../theme';

/**
 * Real-time text chat drawer for Online Multiplayer.
 * All scope visibility & authorization is enforced server-side in `RoomEngine`.
 */
export function ChatSheet({
  view,
  mutedLocal,
  onClose,
}: {
  view: ClientView;
  mutedLocal: string[];
  onClose: () => void;
}) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardVisible();

  const availableScopes: { id: ChatScope; label: string }[] =
    view.roomStatus === 'lobby'
      ? [{ id: 'lobby', label: 'Lobby' }]
      : !view.self.alive
        ? [{ id: 'ghost', label: 'Ghost Chat' }]
        : [
            { id: 'meeting', label: 'Meeting' },
            ...(view.self.canUseImposterChat ? [{ id: 'imposters' as const, label: 'Imposters' }] : []),
          ];

  const [scope, setScope] = useState<ChatScope>(availableScopes[0]!.id);
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<ScrollView>(null);

  const activeScope = availableScopes.some((s) => s.id === scope) ? scope : availableScopes[0]!.id;
  const activeScopeLabel = availableScopes.find((s) => s.id === activeScope)?.label ?? activeScope;
  const messages = view.chat.filter((m) => m.scope === activeScope && !mutedLocal.includes(m.senderId));

  const send = () => {
    const clean = draft.trim();
    if (!clean) return;
    if (view.members.find((m) => m.id === view.self.playerId)?.muted) return;
    if (sendOnlineCommand({ type: 'SEND_CHAT', scope: activeScope, text: clean })) {
      setDraft('');
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.backdrop, { backgroundColor: p.overlay }]}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: p.surface,
              borderColor: p.border,
              paddingBottom: (keyboard ? 0 : insets.bottom) + SPACE.md,
            },
          ]}
        >
          <View style={styles.header}>
            <AppText variant="title" style={styles.flex}>
              Chat
            </AppText>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close chat" hitSlop={10}>
              <Ionicons name="close" size={24} color={p.text} />
            </Pressable>
          </View>

          {availableScopes.length > 1 ? (
            <View style={styles.tabs}>
              {availableScopes.map((s) => {
                const on = activeScope === s.id;
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => setScope(s.id)}
                    style={[
                      styles.tab,
                      {
                        backgroundColor: on ? (s.id === 'imposters' ? p.dangerSoft : p.primarySoft) : p.surfaceHigh,
                        borderColor: on ? (s.id === 'imposters' ? p.danger : p.primary) : p.border,
                      },
                    ]}
                    testID={`chat-tab-${s.id}`}
                  >
                    <AppText variant="caption" tone={on ? (s.id === 'imposters' ? 'danger' : 'primary') : 'muted'}>
                      {s.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {mutedLocal.length > 0 ? (
            <Pressable
              onPress={() => mutedLocal.forEach((id) => toggleLocalMute(id))}
              accessibilityRole="button"
              hitSlop={6}
            >
              <AppText variant="caption" tone="muted" align="center">
                {`${mutedLocal.length} muted · Tap to unmute all`}
              </AppText>
            </Pressable>
          ) : null}

          <ScrollView
            ref={scrollRef}
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            style={styles.list}
            contentContainerStyle={styles.listContent}
          >
            {messages.length === 0 ? (
              <AppText variant="caption" tone="muted" align="center" style={styles.empty}>
                No messages yet in {activeScope} chat.
              </AppText>
            ) : (
              messages.map((m) => {
                const mine = m.senderId === view.self.playerId;
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.bubble,
                      mine ? styles.mine : styles.theirs,
                      { backgroundColor: mine ? p.primarySoft : p.surfaceHigh, borderColor: p.border },
                    ]}
                  >
                    <View style={styles.msgHead}>
                      <AppText variant="caption" tone={m.scope === 'imposters' ? 'danger' : 'primary'}>
                        {m.senderName}
                      </AppText>
                      {!mine ? (
                        <Pressable onPress={() => toggleLocalMute(m.senderId)} hitSlop={8}>
                          <AppText variant="caption" tone="faint">
                            Mute
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                    <AppText variant="body">{m.text}</AppText>
                  </View>
                );
              })
            )}
          </ScrollView>

          <View style={styles.inputRow}>
            <TextInput
              value={draft}
              onChangeText={(v) => setDraft(v.slice(0, MAX_CHAT_LENGTH))}
              onSubmitEditing={send}
              placeholder={`Message ${activeScopeLabel}…`}
              placeholderTextColor={p.textFaint}
              style={[styles.input, { color: p.text, backgroundColor: p.surfaceHigh, borderColor: p.border }]}
              maxLength={MAX_CHAT_LENGTH}
              testID="chat-input"
            />
            <Button label="Send" size="md" onPress={send} disabled={!draft.trim()} testID="chat-send" />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACE.lg,
    gap: SPACE.md,
    maxHeight: '82%',
    minHeight: '55%',
  },
  header: { flexDirection: 'row', alignItems: 'center' },
  tabs: { flexDirection: 'row', gap: SPACE.sm },
  tab: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, borderRadius: RADIUS.pill, borderWidth: 1 },
  list: { flex: 1 },
  listContent: { gap: SPACE.sm, paddingVertical: SPACE.xs },
  empty: { marginTop: SPACE.xl },
  bubble: { borderRadius: RADIUS.md, borderWidth: 1, padding: SPACE.sm, gap: 2, maxWidth: '88%' },
  mine: { alignSelf: 'flex-end' },
  theirs: { alignSelf: 'flex-start' },
  msgHead: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.md },
  inputRow: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' },
  input: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACE.md,
    fontSize: 15,
  },
  flex: { flex: 1 },
});
