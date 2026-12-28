// M0 smoke screen: boots the worklet, sends INIT and shows the public key the
// worklet derived. Replaced by onboarding and rooms screens in M2.
import * as Crypto from 'expo-crypto';
import { useTheme } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { bootWorklet } from '@/worklet/boot';

type State =
  | { phase: 'booting' }
  | { phase: 'ready'; publicKey: string; bootMs: number; initMs: number }
  | { phase: 'error'; message: string };

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default function Index() {
  const { colors } = useTheme();
  const [state, setState] = useState<State>({ phase: 'booting' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { client, bootMs } = await bootWorklet();
        // M0 only: a fresh seed each launch. M3 persists it in expo-secure-store (FR-1).
        const seed = toHex(Crypto.getRandomBytes(32));
        const started = Date.now();
        const { publicKey } = await client.request('INIT', { seed, name: 'M0 tester' });
        if (!cancelled) setState({ phase: 'ready', publicKey, bootMs, initMs: Date.now() - started });
      } catch (err) {
        if (!cancelled)
          setState({ phase: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {state.phase === 'booting' && (
        <>
          <ActivityIndicator />
          <Text style={[styles.label, { color: colors.text }]}>Starting P2P core…</Text>
        </>
      )}
      {state.phase === 'ready' && (
        <>
          <Text style={[styles.label, { color: colors.text }]}>Worklet ready</Text>
          <Text selectable testID="public-key" style={[styles.key, { color: colors.text }]}>
            {state.publicKey}
          </Text>
          <Text style={[styles.meta, { color: colors.text }]}>
            Boot {state.bootMs} ms · INIT {state.initMs} ms
          </Text>
        </>
      )}
      {state.phase === 'error' && (
        <Text testID="boot-error" style={[styles.label, styles.error]}>
          {state.message}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  label: { fontSize: 17, fontWeight: '600' },
  key: { fontFamily: 'Courier', fontSize: 13, textAlign: 'center' },
  meta: { fontSize: 13, opacity: 0.6 },
  error: { color: '#C62828', textAlign: 'center' },
});
