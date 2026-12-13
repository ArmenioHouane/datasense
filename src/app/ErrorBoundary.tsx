import React from 'react';
import { Pressable, Share, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { reportError } from '@/diagnostics/log';
import { APP_VERSION } from '@/config/appInfo';
import { buildScheme } from '@/theme/colors';
import { SHAPE, SPACE, MIN_TOUCH } from '@/theme/tokens';

type Props = { children: React.ReactNode };
type State = { error: Error | null };

/**
 * Apanha erros de renderização. Fica POR FORA do ThemeProvider (que depende do store e pode falhar),
 * por isso o ecrã de recuperação não usa hooks de tema: só tokens/cores puras + useColorScheme.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown): void {
    reportError('render', error);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <RecoveryScreen error={error} onRetry={this.reset} />;
  }
}

function RecoveryScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const dark = useColorScheme() === 'dark';
  const c = buildScheme(dark, 'blue');
  const share = (): void => {
    const message = `DataSense ${APP_VERSION}\n${error.name}: ${error.message}${error.stack ? `\n\n${error.stack}` : ''}`;
    void Share.share({ message }).catch(() => undefined);
  };
  return (
    <View style={[styles.root, { backgroundColor: c.background }]} accessibilityRole="alert">
      <Text style={[styles.title, { color: c.onSurface }]}>Algo correu mal</Text>
      <Text style={[styles.body, { color: c.onSurfaceVariant }]}>
        Os teus dados estão guardados. Podes tentar novamente; se o problema continuar, partilha os detalhes connosco.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tentar novamente"
        onPress={onRetry}
        style={[styles.btn, { backgroundColor: c.primary }]}
      >
        <Text style={[styles.btnLabel, { color: c.onPrimary }]}>Tentar novamente</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Partilhar detalhes"
        onPress={share}
        style={[styles.btn, { borderWidth: 1, borderColor: c.outlineVariant }]}
      >
        <Text style={[styles.btnLabel, { color: c.primary }]}>Partilhar detalhes</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACE.xxxl, gap: SPACE.lg },
  title: { fontSize: 24, fontWeight: '600', textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 24, textAlign: 'center', marginBottom: SPACE.lg },
  btn: { minHeight: MIN_TOUCH + 8, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', borderRadius: SHAPE.full, paddingHorizontal: SPACE.xxl },
  btnLabel: { fontSize: 16, fontWeight: '600' },
});
