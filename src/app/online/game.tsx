import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { ChatSheet } from '../../components/ChatSheet';
import { Card, Divider, Pill, SectionTitle } from '../../components/controls';
import { confirm } from '../../components/Overlay';
import { Screen } from '../../components/Screen';
import { MODIFIERS } from '../../game/modes';
import { ROLES } from '../../game/roles';
import type { NightAction } from '../../game/types';
import { useT } from '../../localization';
import { leaveOnlineRoom, sendOnlineCommand, useOnlineState } from '../../online/client';
import { RoleCard } from '../../screens/game/RoleCard';
import { RADIUS, SPACE, TOUCH, usePalette } from '../../theme';

export default function OnlineGameScreen() {
  const t = useT();
  const p = usePalette();
  const online = useOnlineState();
  const view = online.view;
  const [chatOpen, setChatOpen] = useState(false);
  const [selectionState, setSelectionState] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const [guessText, setGuessText] = useState('');

  const phaseKey = view
    ? `${view.roundNumber}:${view.phase}:${view.voteStatus.isRevote}:${view.nightStatus.cycle}`
    : '';
  const selected = selectionState.key === phaseKey ? selectionState.ids : [];

  useEffect(() => {
    if (!view && online.status === 'idle') router.replace('/online');
    if (view?.roomStatus === 'lobby') router.replace('/online/lobby');
  }, [view, online.status]);

  if (!view) {
    return (
      <Screen scroll={false} title="Online Game">
        <View style={styles.center}>
          <AppText variant="body" tone="muted" align="center">
            {online.error ?? 'Loading room state…'}
          </AppText>
          <Button label="Home" variant="secondary" onPress={() => router.replace('/')} />
        </View>
      </Screen>
    );
  }

  const nameOf = (id: string) => view.members.find((m) => m.id === id)?.name ?? '?';
  const roleLabel = (role: keyof typeof ROLES) => t(`role.${role}`);
  const isHost = view.self.isHost;
  const nightfall = view.mode === 'nightfall';
  const visibleChatCount = view.chat.filter((m) => !online.mutedLocal.includes(m.senderId)).length;

  const toggleTarget = (id: string, max: number) => {
    const next =
      max === 1
        ? [id]
        : selected.includes(id)
          ? selected.filter((x) => x !== id)
          : selected.length < max
            ? [...selected, id]
            : selected;
    setSelectionState({ key: phaseKey, ids: next });
  };

  const submitNight = () => {
    const role = view.self.role;
    let action: NightAction;
    if (role === 'imposter') {
      if (!selected[0]) return;
      action = { kind: 'eliminate', targetId: selected[0] };
    } else if (role === 'healer') {
      if (!selected[0]) return;
      action = { kind: 'protect', targetId: selected[0] };
    } else if (role === 'detective') {
      if (!selected[0]) return;
      action = { kind: 'investigate', targetId: selected[0] };
    } else {
      action = { kind: 'watch' };
    }
    sendOnlineCommand({ type: 'SUBMIT_NIGHT_ACTION', action });
  };

  const askLobby = async () => {
    const ok = await confirm({
      title: 'Return to lobby?',
      body: 'This will end the current round for everyone in the room.',
      confirmLabel: 'Return to lobby',
      cancelLabel: 'Stay',
      destructive: true,
    });
    if (ok) sendOnlineCommand({ type: 'RETURN_TO_LOBBY' });
  };

  const isActionNightRole =
    view.self.role === 'imposter' || view.self.role === 'healer' || view.self.role === 'detective';
  const nightPrompt =
    view.self.role === 'imposter'
      ? 'Choose who to eliminate tonight'
      : view.self.role === 'healer'
        ? 'Choose who to protect tonight'
        : view.self.role === 'detective'
          ? 'Choose who to investigate tonight'
          : 'No special action tonight';

  return (
    <Screen
      title={`Room ${view.roomCode} · R${view.roundNumber}`}
      onBack={() => {
        leaveOnlineRoom();
        router.replace('/');
      }}
      footer={
        <View style={styles.footerRow}>
          <Button
            label={view.self.alive ? `Chat (${visibleChatCount})` : `Ghost Chat (${visibleChatCount})`}
            icon="chatbubbles"
            variant="secondary"
            size="md"
            style={styles.flex}
            onPress={() => setChatOpen(true)}
            testID="online-chat-open"
          />
          {isHost ? <Button label="Lobby" variant="ghost" size="md" onPress={() => void askLobby()} /> : null}
        </View>
      }
    >
      {online.status === 'reconnecting' ? (
        <Card tone="danger" style={styles.banner}>
          <AppText variant="caption" align="center">
            Reconnecting to server…
          </AppText>
        </Card>
      ) : null}
      {online.error ? (
        <AppText variant="caption" tone="danger" align="center">
          {online.error}
        </AppText>
      ) : null}

      {!view.self.alive ? (
        <Card tone="danger" style={styles.banner}>
          <AppText variant="bodyStrong" align="center">
            You have been eliminated. Use Ghost Chat to talk with other ghosts.
          </AppText>
        </Card>
      ) : null}

      {view.modifiers.length > 0 && view.phase !== 'ROUND_RESULT' && view.phase !== 'SCOREBOARD' ? (
        <Card tone="primary" style={styles.banner}>
          <AppText variant="label" tone="muted" align="center">
            CHAOS TWISTS
          </AppText>
          {view.modifiers.map((id) => (
            <AppText key={id} variant="bodyStrong" align="center" testID={`online-modifier-${id}`}>
              {MODIFIERS[id].emoji} {t(`twist.${id}`)}
            </AppText>
          ))}
        </Card>
      ) : null}

      {view.phase === 'REVEAL_COMPLETE' ? (
        <View style={styles.block}>
          {view.self.secret ? <RoleCard view={view.self.secret} /> : null}
          {!nightfall && view.clueOrder.length > 0 ? (
            <Card style={styles.listCard}>
              <AppText variant="label" tone="muted" align="center">
                {`CLUE ORDER · ${view.direction.toUpperCase()}`}
              </AppText>
              <AppText variant="bodyStrong" align="center">
                {view.clueOrder.map(nameOf).join(' → ')}
              </AppText>
            </Card>
          ) : null}
          {isHost ? (
            nightfall ? (
              <Button
                label="Start Night 1"
                icon="moon"
                size="lg"
                onPress={() => sendOnlineCommand({ type: 'START_NIGHT' })}
                testID="online-start-night"
              />
            ) : (
              <>
                <Button
                  label="Start Discussion"
                  icon="people"
                  size="lg"
                  onPress={() => sendOnlineCommand({ type: 'START_DISCUSSION' })}
                  testID="online-start-discussion"
                />
                {view.config.voting ? (
                  <Button
                    label="Jump to Voting"
                    icon="hand-left"
                    variant="secondary"
                    size="md"
                    onPress={() => sendOnlineCommand({ type: 'START_VOTING', picks: 1 })}
                  />
                ) : null}
              </>
            )
          ) : (
            <AppText variant="body" tone="muted" align="center">
              Memorize your card. Waiting for the host to start the next phase…
            </AppText>
          )}
        </View>
      ) : null}

      {view.phase === 'NIGHT_TURN' ? (
        <View style={styles.block}>
          <SectionTitle hint={`${view.nightStatus.submittedCount}/${view.nightStatus.totalActors} locked`}>
            {`Night ${view.nightStatus.cycle}`}
          </SectionTitle>
          {view.self.secret ? <RoleCard view={view.self.secret} /> : null}
          {view.self.detectiveResults.length > 0 ? (
            <Card tone="primary">
              <AppText variant="label" tone="muted">
                Detective Checks
              </AppText>
              {view.self.detectiveResults.map((r, i) => (
                <AppText key={`${r.targetId}-${i}`} variant="bodyStrong">
                  {`${nameOf(r.targetId)} — ${r.isImposter ? 'Imposter!' : 'Not an Imposter'}`}
                </AppText>
              ))}
            </Card>
          ) : null}
          {!view.self.alive ? (
            <AppText variant="body" tone="muted" align="center">
              Waiting for living players to finish night actions…
            </AppText>
          ) : view.self.hasSubmittedNightAction ? (
            <Card tone="primary">
              <AppText variant="bodyStrong" align="center">
                Night action locked. Waiting for others…
              </AppText>
            </Card>
          ) : isActionNightRole && view.self.eligibleTargets.length > 0 ? (
            <>
              <AppText variant="bodyStrong" align="center">
                {nightPrompt}
              </AppText>
              {view.self.eligibleTargets.map((id) => {
                const on = selected.includes(id);
                return (
                  <Pressable
                    key={id}
                    onPress={() => toggleTarget(id, 1)}
                    style={[
                      styles.target,
                      { backgroundColor: on ? p.dangerSoft : p.surface, borderColor: on ? p.danger : p.border },
                    ]}
                    testID={`online-night-target-${id}`}
                  >
                    <Ionicons
                      name={on ? 'radio-button-on' : 'radio-button-off'}
                      size={22}
                      color={on ? p.danger : p.textFaint}
                    />
                    <AppText variant="heading">{nameOf(id)}</AppText>
                  </Pressable>
                );
              })}
              <Button
                label="Lock in Night Action"
                variant="danger"
                disabled={selected.length !== 1}
                onPress={submitNight}
                testID="online-night-submit"
              />
            </>
          ) : (
            <Button
              label="Stay Alert & Lock In"
              onPress={() => sendOnlineCommand({ type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'watch' } })}
              testID="online-night-watch"
            />
          )}
        </View>
      ) : null}

      {view.phase === 'NIGHT_REPORT' && view.nightStatus.lastOutcome ? (
        <View style={styles.block}>
          <AppText variant="display" align="center">
            {`Morning Report · Night ${view.nightStatus.lastOutcome.cycle}`}
          </AppText>
          {view.nightStatus.lastOutcome.reports.length === 0 ? (
            <Card tone="primary">
              <AppText variant="title" align="center" tone="success">
                Everyone survived the night!
              </AppText>
            </Card>
          ) : (
            view.nightStatus.lastOutcome.reports.map((r) => (
              <Card key={r.playerId} tone="danger">
                <AppText variant="heading">
                  {`${ROLES[r.role].emoji} ${nameOf(r.playerId)} — ${roleLabel(r.role)}`}
                </AppText>
              </Card>
            ))
          )}
          {isHost ? (
            view.nextStep === 'result' ? (
              <Button
                label="See Results"
                icon="trophy"
                onPress={() => sendOnlineCommand({ type: 'FINISH_ROUND' })}
                testID="online-morning-results"
              />
            ) : (
              <Button
                label="Start Discussion"
                onPress={() => sendOnlineCommand({ type: 'ACK_NIGHT_REPORT' })}
                testID="online-morning-discuss"
              />
            )
          ) : null}
        </View>
      ) : null}

      {view.phase === 'DISCUSSION' ? (
        <View style={styles.block}>
          <AppText variant="display" align="center">
            DISCUSS
          </AppText>
          {!nightfall && view.clueOrder.length > 0 ? (
            <AppText variant="caption" tone="muted" align="center">
              {`Clue order (${view.direction}): ${view.clueOrder.map(nameOf).join(' → ')}`}
            </AppText>
          ) : null}
          <AppText variant="body" tone="muted" align="center">
            Talk in Chat! When ready, the host starts the simultaneous secret vote.
          </AppText>
          {isHost ? (
            <Button
              label="Start Secret Vote"
              icon="hand-left"
              variant="danger"
              onPress={() => sendOnlineCommand({ type: 'START_VOTING', picks: 1 })}
              testID="online-start-vote"
            />
          ) : null}
        </View>
      ) : null}

      {view.phase === 'VOTING' ? (
        <View style={styles.block}>
          <SectionTitle hint={`${view.voteStatus.submittedCount}/${view.voteStatus.totalVoters} voted`}>
            {view.voteStatus.isRevote ? 'Revote (Tied players)' : 'Secret Vote'}
          </SectionTitle>
          {!view.self.alive ? (
            <AppText variant="body" tone="muted" align="center">
              Eliminated players cannot vote.
            </AppText>
          ) : view.self.hasSubmittedVote ? (
            <Card tone="primary">
              <AppText variant="bodyStrong" align="center">
                Your vote is locked! Waiting for remaining players…
              </AppText>
            </Card>
          ) : (
            <>
              {view.self.eligibleTargets.map((id) => {
                const on = selected.includes(id);
                return (
                  <Pressable
                    key={id}
                    onPress={() => toggleTarget(id, view.voteStatus.picks)}
                    style={[
                      styles.target,
                      { backgroundColor: on ? p.dangerSoft : p.surface, borderColor: on ? p.danger : p.border },
                    ]}
                    testID={`online-vote-target-${id}`}
                  >
                    <Ionicons
                      name={on ? 'radio-button-on' : 'radio-button-off'}
                      size={22}
                      color={on ? p.danger : p.textFaint}
                    />
                    <AppText variant="heading">{nameOf(id)}</AppText>
                  </Pressable>
                );
              })}
              <Button
                label="Lock In Vote"
                variant="danger"
                disabled={selected.length !== view.voteStatus.picks}
                onPress={() => sendOnlineCommand({ type: 'CAST_VOTE', targetIds: selected })}
                testID="online-vote-submit"
              />
              {view.voteStatus.allowAbstain ? (
                <Button
                  label="Abstain"
                  variant="ghost"
                  onPress={() => sendOnlineCommand({ type: 'CAST_VOTE', targetIds: [] })}
                />
              ) : null}
            </>
          )}
        </View>
      ) : null}

      {view.phase === 'VOTE_RESULT' && view.voteStatus.lastVote ? (
        <View style={styles.block}>
          {view.voteStatus.lastVote.tieBrokenRandomly ? (
            <Card tone="warning" style={styles.banner}>
              <AppText variant="caption" align="center">
                Revote tied — broken randomly among tied players.
              </AppText>
            </Card>
          ) : null}
          <AppText variant="display" align="center">
            {view.voteStatus.lastVote.needsRevote
              ? "It's a Tie!"
              : view.voteStatus.lastVote.nobodyOut
                ? 'Nobody is Out'
                : `${view.voteStatus.lastVote.eliminated.map(nameOf).join(' & ')} voted out!`}
          </AppText>
          {view.voteStatus.lastVote.alreadyOut.length > 0 ? (
            <AppText variant="caption" tone="muted" align="center">
              {`Already out: ${view.voteStatus.lastVote.alreadyOut.map(nameOf).join(', ')}`}
            </AppText>
          ) : null}
          <Card style={styles.listCard}>
            {Object.entries(view.voteStatus.lastVote.tally.counts).map(([id, count], i) => (
              <React.Fragment key={id}>
                {i > 0 ? <Divider /> : null}
                <View style={styles.row}>
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {nameOf(id)}
                  </AppText>
                  <Pill label={`${count} vote(s)`} tone={count > 0 ? 'danger' : 'default'} />
                </View>
              </React.Fragment>
            ))}
          </Card>
          <AppText variant="caption" tone="muted" align="center">
            {`${view.voteStatus.lastVote.tally.abstained} abstained`}
          </AppText>
          {isHost ? (
            view.voteStatus.lastVote.needsRevote ? (
              <Button label="Start Revote" onPress={() => sendOnlineCommand({ type: 'START_REVOTE' })} />
            ) : view.voteStatus.lastVote.nobodyOut ? (
              view.nextStep === 'result' ? (
                <Button
                  label="See Results"
                  variant="secondary"
                  onPress={() => sendOnlineCommand({ type: 'FINISH_ROUND' })}
                />
              ) : (
                <Button label="Continue" onPress={() => sendOnlineCommand({ type: 'CONTINUE_HUNT' })} />
              )
            ) : (
              <Button
                label="Reveal Role"
                variant="danger"
                onPress={() => sendOnlineCommand({ type: 'CONFIRM_ELIMINATION' })}
                testID="online-confirm-elim"
              />
            )
          ) : null}
        </View>
      ) : null}

      {view.phase === 'ELIMINATION' ? (
        <View style={styles.block}>
          <AppText variant="title" align="center">
            Elimination Revealed
          </AppText>
          {view.eliminations.slice(-Math.max(1, view.lastBatchCount)).map((e) => (
            <Card key={e.playerId} tone="danger">
              <AppText variant="display" align="center">
                {`${ROLES[e.role].emoji} ${nameOf(e.playerId)} — ${roleLabel(e.role)}`}
              </AppText>
            </Card>
          ))}
          {isHost ? (
            view.nextStep === 'guess' ? (
              <Button
                label={`Final Guess (${nameOf(view.nextGuesserId ?? '')})`}
                onPress={() => sendOnlineCommand({ type: 'START_GUESS' })}
                testID="online-start-guess"
              />
            ) : view.nextStep === 'result' ? (
              <Button
                label="See Results"
                icon="trophy"
                onPress={() => sendOnlineCommand({ type: 'FINISH_ROUND' })}
                testID="online-elim-results"
              />
            ) : (
              <Button
                label={nightfall ? 'Next Night' : 'Continue Hunt'}
                onPress={() => sendOnlineCommand({ type: 'CONTINUE_HUNT' })}
                testID="online-continue-hunt"
              />
            )
          ) : null}
        </View>
      ) : null}

      {view.phase === 'IMPOSTER_GUESS' ? (
        <View style={styles.block}>
          <AppText variant="title" align="center">
            {`Final Guess — ${nameOf(view.guessStatus.pendingGuesserId ?? '')}`}
          </AppText>
          {view.guessStatus.pendingGuesserId === view.self.playerId && !view.guessStatus.lastGuess ? (
            view.guessStatus.guessStyle === 'choice' && view.guessStatus.choices.length > 0 ? (
              view.guessStatus.choices.map((c) => (
                <Button
                  key={c}
                  label={c}
                  variant="secondary"
                  onPress={() => sendOnlineCommand({ type: 'SUBMIT_GUESS', guess: c })}
                />
              ))
            ) : (
              <>
                <TextInput
                  value={guessText}
                  onChangeText={setGuessText}
                  placeholder="Type your guess…"
                  placeholderTextColor={p.textFaint}
                  style={[styles.input, { color: p.text, backgroundColor: p.surface, borderColor: p.primary }]}
                />
                <Button
                  label="Submit Guess"
                  disabled={!guessText.trim()}
                  onPress={() => {
                    if (sendOnlineCommand({ type: 'SUBMIT_GUESS', guess: guessText.trim() })) setGuessText('');
                  }}
                />
              </>
            )
          ) : !view.guessStatus.lastGuess ? (
            <AppText variant="body" tone="muted" align="center">
              {`Waiting for ${nameOf(view.guessStatus.pendingGuesserId ?? '')} to guess…`}
            </AppText>
          ) : null}
          {view.guessStatus.lastGuess ? (
            <Card tone="primary">
              <AppText variant="title" align="center">
                {`${view.guessStatus.lastGuess.correct ? 'Correct!' : 'Wrong!'} (${view.guessStatus.lastGuess.guess})`}
              </AppText>
            </Card>
          ) : null}
          {isHost && view.guessStatus.lastGuess ? (
            <>
              {!view.guessStatus.lastGuess.correct && view.guessStatus.guessStyle === 'type' ? (
                <Button
                  label="Close Enough — Accept Guess"
                  variant="secondary"
                  onPress={() =>
                    sendOnlineCommand({ type: 'ACCEPT_GUESS', playerId: view.guessStatus.lastGuess!.playerId })
                  }
                />
              ) : null}
              {view.nextStep === 'continue' ? (
                <Button label="Continue Hunt" onPress={() => sendOnlineCommand({ type: 'CONTINUE_HUNT' })} />
              ) : view.nextStep === 'guess' ? (
                <Button
                  label={`Next Guess (${nameOf(view.nextGuesserId ?? '')})`}
                  onPress={() => sendOnlineCommand({ type: 'START_GUESS' })}
                />
              ) : (
                <Button label="See Results" onPress={() => sendOnlineCommand({ type: 'FINISH_ROUND' })} />
              )}
            </>
          ) : null}
        </View>
      ) : null}

      {view.phase === 'ROUND_RESULT' && view.result ? (
        <View style={styles.block}>
          <AppText
            variant="hero"
            align="center"
            tone={view.result.winners.includes('civilians') ? 'success' : 'danger'}
          >
            {view.result.winners.includes('jester')
              ? 'JESTER WINS!'
              : view.result.winners.includes('civilians')
                ? 'CIVILIANS WIN!'
                : 'IMPOSTERS WIN!'}
          </AppText>
          <AppText variant="body" tone="muted" align="center">
            {t(`win.reason.${view.result.reason}`)}
          </AppText>
          {view.result.word ? (
            <Card tone="primary">
              <AppText variant="label" tone="muted" align="center">
                {view.mode === 'questions' ? 'SECRET QUESTION' : 'SECRET WORD'}
              </AppText>
              <AppText variant="display" align="center">
                {view.result.word}
              </AppText>
              {view.result.categoryName ? (
                <AppText variant="caption" tone="muted" align="center">
                  {view.result.categoryName}
                </AppText>
              ) : null}
              {view.result.altWord ? (
                <AppText variant="caption" tone="muted" align="center">
                  {`Odd one out had: ${view.result.altWord}`}
                </AppText>
              ) : null}
            </Card>
          ) : null}
          <Card style={styles.listCard}>
            {Object.entries(view.result.roles).map(([id, role], i) => {
              const delta = view.result!.scoreDeltas[id] ?? 0;
              return (
                <React.Fragment key={id}>
                  {i > 0 ? <Divider /> : null}
                  <View style={styles.row}>
                    <AppText variant="bodyStrong" style={styles.flex}>
                      {`${ROLES[role].emoji} ${nameOf(id)}`}
                    </AppText>
                    <AppText variant="caption" tone="muted">
                      {roleLabel(role)}
                    </AppText>
                    {delta > 0 ? <Pill label={`+${delta}`} tone="success" /> : null}
                  </View>
                </React.Fragment>
              );
            })}
          </Card>
          {isHost ? (
            <Button
              label="Scoreboard"
              icon="stats-chart"
              onPress={() => sendOnlineCommand({ type: 'SHOW_SCOREBOARD' })}
              testID="online-show-scoreboard"
            />
          ) : null}
        </View>
      ) : null}

      {view.phase === 'SCOREBOARD' ? (
        <View style={styles.block}>
          <AppText variant="display" align="center">
            {`Scoreboard · After R${view.roundNumber}`}
          </AppText>
          <Card style={styles.listCard}>
            {[...view.members]
              .sort((a, b) => (view.scores[b.id] ?? 0) - (view.scores[a.id] ?? 0))
              .map((m, i) => (
                <React.Fragment key={m.id}>
                  {i > 0 ? <Divider /> : null}
                  <View style={styles.row}>
                    <AppText variant="bodyStrong" style={styles.flex}>
                      {`${i + 1}. ${m.name}`}
                    </AppText>
                    <Pill label={`${view.scores[m.id] ?? 0} pts`} tone="primary" />
                  </View>
                </React.Fragment>
              ))}
          </Card>
          {isHost ? (
            <Button
              label="Next Round"
              icon="play"
              onPress={() => sendOnlineCommand({ type: 'NEXT_ROUND' })}
              testID="online-next-round"
            />
          ) : null}
        </View>
      ) : null}

      {chatOpen ? <ChatSheet view={view} mutedLocal={online.mutedLocal} onClose={() => setChatOpen(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', gap: SPACE.lg },
  banner: { marginBottom: SPACE.sm, paddingVertical: SPACE.xs },
  block: { gap: SPACE.md, marginVertical: SPACE.sm },
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    minHeight: TOUCH + 6,
    borderRadius: RADIUS.md,
    borderWidth: 2,
    paddingHorizontal: SPACE.lg,
  },
  listCard: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: SPACE.sm },
  input: {
    minHeight: TOUCH + 4,
    borderRadius: RADIUS.md,
    borderWidth: 2,
    paddingHorizontal: SPACE.lg,
    fontSize: 18,
  },
  footerRow: { flexDirection: 'row', gap: SPACE.sm },
  flex: { flex: 1 },
});
