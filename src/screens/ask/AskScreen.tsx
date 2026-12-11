import React, { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { ChipRow, ExpressiveShape, FilterChip, Icon, IconButton, Tag, Text, Touchable } from '@/components';
import { ApiError } from '@/api/client';
import { api } from '@/rn/api';
import type { TabScreenProps } from '@/navigation/types';

type Msg = { id: string; me: boolean; text: string; calc?: string | null; typing?: boolean; error?: boolean; retry?: string };
const SUGGESTIONS = ['Quanto comprar para 7 dias?', 'Pacotes que deixei expirar', 'Que app gasta mais?', 'Quanto gasto por mês?'];

/** “**negrito**” e “*itálico*” → segmentos. */
export function richSegments(text: string): { t: string; b?: boolean; i?: boolean }[] {
  const out: { t: string; b?: boolean; i?: boolean }[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: text.slice(last, m.index) });
    out.push(m[0].startsWith('**') ? { t: m[0].slice(2, -2), b: true } : { t: m[0].slice(1, -1), i: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}

function Rich({ text, color }: { text: string; color: string }) {
  return (
    <Text variant="bodyLarge" color={color} style={{ letterSpacing: 0.2 }}>
      {richSegments(text).map((s, i) => (
        <Text key={i} variant="bodyLarge" color={color} emphasized={s.b} style={s.i ? { fontStyle: 'italic' } : undefined}>{s.t}</Text>
      ))}
    </Text>
  );
}

const WELCOME: Msg = { id: 'w', me: false, text: 'Olá! Pergunta-me sobre os teus pacotes e consumo. As respostas usam os teus dados e mostram o cálculo.' };

export function AskScreen(_: TabScreenProps<'Ask'>) {
  const { colors, fontFamily } = useTheme();
  const insets = useSafeAreaInsets();
  const [msgs, setMsgs] = useState<Msg[]>([WELCOME]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<FlatList<Msg>>(null);

  const ask = async (q: string) => {
    const t = q.trim();
    if (t.length < 2 || busy) return;
    const id = String(Date.now());
    setMsgs((m) => [...m.filter((x) => !x.retry), { id: id + 'q', me: true, text: t }, { id: id + 't', me: false, text: '', typing: true }]);
    setInput('');
    setBusy(true);
    try {
      const a = await api.insights.ask(t);
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'a', me: false, text: a.text, calc: a.calc } : x)));
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Algo correu mal.';
      setMsgs((m) => m.map((x) => (x.id === id + 't' ? { id: id + 'e', me: false, text: msg, error: true, retry: t } : x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
      <View style={{ height: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
        <View style={{ flex: 1 }} />
        <IconButton icon="restart" accessibilityLabel="Nova conversa" onPress={() => setMsgs([WELCOME])} />
      </View>
      <FlatList
        ref={list}
        data={msgs}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
        ListHeaderComponent={<Text variant="headlineLarge" style={{ marginHorizontal: 4, marginBottom: 20 }}>Perguntar</Text>}
        renderItem={({ item }) =>
          item.me ? (
            <View style={{ alignSelf: 'flex-end', maxWidth: '84%', backgroundColor: colors.primary, borderRadius: 24, borderBottomRightRadius: 6, padding: 12, paddingHorizontal: 16, marginBottom: 8 }}>
              <Rich text={item.text} color={colors.onPrimary} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', marginBottom: 8 }}>
              <ExpressiveShape shape="clover" size={32} color={item.error ? 'errorContainer' : 'tertiaryContainer'} style={{ marginBottom: 8 }}>
                <Icon name={item.error ? 'cloudOff' : 'spark'} size={16} filled color={item.error ? 'onErrorContainer' : 'onTertiaryContainer'} />
              </ExpressiveShape>
              <View style={{ maxWidth: '84%', backgroundColor: colors.surfaceContainerLowest, borderRadius: 24, borderBottomLeftRadius: 6, padding: 12, paddingHorizontal: 16 }}>
                {item.typing ? (
                  <Text variant="bodyLarge" color="onSurfaceVariant">• • •</Text>
                ) : (
                  <>
                    <Rich text={item.text} color={item.error ? colors.error : colors.onSurface} />
                    {item.calc ? (
                      <>
                        <View style={{ marginTop: 10, backgroundColor: colors.surfaceContainer, borderRadius: 12, padding: 10, paddingHorizontal: 12 }}>
                          <Text testID="answer-calc" variant="bodySmall" color="onSurfaceVariant" style={{ fontFamily: 'monospace', lineHeight: 18 }}>{item.calc}</Text>
                        </View>
                        <Tag label="Cálculo com os teus dados" icon="check" tone="success" style={{ marginTop: 8 }} />
                      </>
                    ) : null}
                    {item.retry ? <Touchable testID="ask-retry" accessibilityRole="button" onPress={() => void ask(item.retry!)} style={{ marginTop: 8, alignSelf: 'flex-start', paddingVertical: 4 }}><Text variant="labelLarge" color="primary">Tentar novamente</Text></Touchable> : null}
                  </>
                )}
              </View>
            </View>
          )
        }
      />
      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, backgroundColor: colors.background }}>
        <ChipRow style={{ marginBottom: 10 }}>
          {SUGGESTIONS.map((s, i) => (
            <FilterChip key={s} testID={`sug-${i}`} label={s} icon={i === 0 ? 'spark' : undefined} onPress={() => void ask(s)} />
          ))}
        </ChipRow>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <View style={{ flex: 1, height: 56, borderRadius: 28, backgroundColor: colors.surfaceContainerHigh, flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8 }}>
            <TextInput testID="ask-input" value={input} onChangeText={setInput} onSubmitEditing={() => void ask(input)} returnKeyType="send" maxLength={300} placeholder="Pergunta sobre o consumo…" placeholderTextColor={colors.onSurfaceVariant} accessibilityLabel="Pergunta" style={{ flex: 1, fontSize: 16, color: colors.onSurface, fontFamily, paddingVertical: 0 }} />
          </View>
          <Touchable testID="send" accessibilityRole="button" accessibilityLabel="Enviar" disabled={busy || input.trim().length < 2} onPress={() => void ask(input)} style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', opacity: busy || input.trim().length < 2 ? 0.5 : 1 }}>
            <Icon name="send" filled color={colors.onPrimary} />
          </Touchable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
