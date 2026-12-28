// M1 dev chat screen (throwaway). One plain screen to prove the P2P layer
// works between two devices: create or join a room, see peers, send messages.
// M2 replaces it with real screens, Redux-Saga and FlashList.
//
// Dev shortcut: opening `swarmchat://?join=<invite code>` joins that room, so
// a simulator can join without typing (xcrun simctl openurl booted "...").
import { useLocalSearchParams, useTheme } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  type ColorValue,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { type ChatMessage, useDevChat } from '@/dev/useDevChat';

type Room = { roomId: string; inviteCode?: string };

export default function DevChatScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { join } = useLocalSearchParams<{ join?: string }>();
  const { session, rooms, lastError, createRoom, joinRoom, sendMessage } = useDevChat();

  const [room, setRoom] = useState<Room | null>(null);
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState('');
  const joinedFromLink = useRef<string | null>(null);

  const ready = session.phase === 'ready';
  const view = room ? rooms[room.roomId] : undefined;
  const text = { color: colors.text };

  async function onCreate() {
    const created = await createRoom('Dev room');
    if (created) setRoom(created);
  }

  async function onJoin(inviteCode: string) {
    const joined = await joinRoom(inviteCode);
    if (joined) setRoom({ roomId: joined.roomId, inviteCode: inviteCode.trim().toLowerCase() });
  }

  async function onSend() {
    if (!room) return;
    const sent = await sendMessage(room.roomId, draft);
    if (sent) setDraft('');
  }

  // Dev deep link: join once the identity is ready.
  useEffect(() => {
    if (ready && join && joinedFromLink.current !== join) {
      joinedFromLink.current = join;
      onJoin(join);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, join]);

  if (session.phase === 'booting') {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator />
        <Text style={[styles.label, text]}>Starting P2P core…</Text>
      </View>
    );
  }

  if (session.phase === 'error') {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text testID="boot-error" style={[styles.label, styles.error]}>
          {session.message}
        </Text>
      </View>
    );
  }

  const peerCount = view?.peers.length ?? 0;

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      // The header sits above this view: status bar inset + 44 pt nav bar.
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + IOS_NAV_BAR_HEIGHT : 0}
    >
      {/* Top is covered by the header; pad the home indicator and the sides. */}
      <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
        {/* Identity */}
        <View style={[styles.card, { borderColor: colors.border }]}>
          <Text testID="my-name" style={[styles.label, text]}>
            {session.name}
          </Text>
          <Text testID="public-key" selectable style={[styles.mono, text]} numberOfLines={1}>
            {session.publicKey}
          </Text>
          <Text style={[styles.meta, text]}>
            Boot {session.bootMs} ms · INIT {session.initMs} ms
          </Text>
        </View>

        {/* Room: create / join, or the current room's code */}
        {!room ? (
          <View style={[styles.card, { borderColor: colors.border }]}>
            <Button testID="create-room" title="Create room" onPress={onCreate} color={colors.primary} />
            <View style={styles.row}>
              <TextInput
                testID="invite-input"
                value={code}
                onChangeText={setCode}
                placeholder="Paste invite code…"
                placeholderTextColor="#888"
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, text, { borderColor: colors.border }]}
              />
              <Button testID="join-room" title="Join" onPress={() => onJoin(code)} color={colors.primary} />
            </View>
          </View>
        ) : (
          <View style={[styles.card, { borderColor: colors.border }]}>
            <View style={styles.row}>
              <Text testID="invite-code" selectable style={[styles.mono, text, styles.flex]}>
                {room.inviteCode}
              </Text>
              {room.inviteCode && (
                <Button
                  testID="share-code"
                  title="Share"
                  onPress={() => Share.share({ message: room.inviteCode! })}
                  color={colors.primary}
                />
              )}
            </View>
            <Text testID="room-status" style={[styles.status, text]}>
              {view?.status === 'connected' ? '🟢' : '🟡'} {view?.status ?? 'searching'} · {peerCount}{' '}
              {peerCount === 1 ? 'peer' : 'peers'}
            </Text>
            {peerCount > 0 && (
              <Text testID="peer-list" style={[styles.meta, text]}>
                Peers: {view!.peers.map((p) => `${p.name} (${p.peerKey.slice(0, 6)}…)`).join(', ')}
              </Text>
            )}
          </View>
        )}

        {lastError && (
          <Text testID="last-error" style={styles.error}>
            {lastError}
          </Text>
        )}

        {/* Messages */}
        <FlatList
          testID="messages"
          style={styles.flex}
          data={view?.messages ?? []}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <MessageRow message={item} color={colors.text} />}
          ListEmptyComponent={
            room ? <Text style={[styles.meta, text, styles.empty]}>No messages yet</Text> : undefined
          }
        />

        {room && (
          <View style={styles.row}>
            <TextInput
              testID="message-input"
              value={draft}
              onChangeText={setDraft}
              placeholder="Message…"
              placeholderTextColor="#888"
              style={[styles.input, text, { borderColor: colors.border }]}
              onSubmitEditing={onSend}
              returnKeyType="send"
            />
            <Button testID="send" title="Send" onPress={onSend} color={colors.primary} />
          </View>
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

function MessageRow({ message, color }: { message: ChatMessage; color: ColorValue }) {
  const time = new Date(message.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Dev only: how long the message took to arrive (sender clock → our clock).
  const delay = message.mine ? '' : ` · ${message.receivedAt - message.ts} ms`;
  return (
    <View testID={`message-${message.seq}-${message.mine ? 'mine' : 'peer'}`} style={styles.message}>
      <Text style={{ color }}>
        <Text style={styles.author}>{message.mine ? 'me' : message.authorName}: </Text>
        {message.text}
      </Text>
      <Text style={[styles.meta, { color }]}>
        {time}
        {delay}
      </Text>
    </View>
  );
}

function Button(props: { testID: string; title: string; onPress: () => void; color: ColorValue }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: props.color, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

const IOS_NAV_BAR_HEIGHT = 44;

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 12, gap: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  label: { fontSize: 17, fontWeight: '600' },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', fontSize: 12 },
  meta: { fontSize: 12, opacity: 0.6 },
  status: { fontSize: 15, fontWeight: '500' },
  input: { flex: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, padding: 10, fontSize: 15 },
  button: { borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' },
  buttonText: { color: 'white', fontWeight: '600' },
  message: { paddingVertical: 6 },
  author: { fontWeight: '600' },
  empty: { textAlign: 'center', marginTop: 24 },
  error: { color: '#C62828' },
});
