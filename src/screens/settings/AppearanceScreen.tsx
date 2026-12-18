import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Avatar, Button, Card, FilterChip, Icon, LeadingIcon, ListGroup, ListItem, LoadingBlock, Radio, Scaffold, SectionHeader, Switch, Tag, Text, WavyRing, type IconName } from '@/components';
import type { Settings } from '@/api/types';
import { SEEDS, type SeedId } from '@/theme/colors';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import { SHAPE } from '@/theme/tokens';
import { useHapticsSetting } from '@/utils/haptics';
import { HomeLayoutSheet } from '../home/HomeLayoutSheet';
import type { RootScreenProps } from '@/navigation/types';

const THEMES: { key: Settings['theme']; title: string; body: string; icon: IconName }[] = [
  { key: 'light', title: 'Claro', body: 'Fundo claro em todas as situações', icon: 'lightMode' },
  { key: 'dark', title: 'Escuro', body: 'Poupa bateria em ecrãs OLED', icon: 'darkMode' },
  { key: 'system', title: 'Seguir o sistema', body: 'Usa a definição do Android', icon: 'autoMode' },
];

export function AppearanceScreen(_: RootScreenProps<'SettingsAppearance'>) {
  const loaded = useSessionStore((s) => !!s.settings);
  if (!loaded) return <Scaffold back title="Aparência"><LoadingBlock rows={3} /></Scaffold>;
  return <AppearanceContent />;
}

function AppearanceContent() {
  const { colors } = useTheme();
  const name = useSessionStore((s) => s.user?.name ?? '');
  const st = useSessionStore((s) => s.settings)!;
  const update = useSessionStore((s) => s.updateSettings);
  const [vibration, setVibration] = useHapticsSetting();
  const [layoutOpen, setLayoutOpen] = useState(false);
  return (
    <Scaffold back title="Aparência">
      <View style={{ borderRadius: SHAPE.largeIncreased, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.outlineVariant, padding: 12, gap: 8, marginBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Avatar name={name} size={28} />
          <Text variant="titleSmall" style={{ flex: 1 }}>Pré-visualização</Text>
          <Tag label={SEEDS[st.seed].label} tone="primary" />
        </View>
        <View style={{ backgroundColor: colors.primaryContainer, borderRadius: SHAPE.large, padding: 12, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <WavyRing percent={58} size={56} stroke={6} track="surfaceContainerLowest" />
          <View>
            <Text variant="labelMedium" color="onPrimaryContainer" style={{ opacity: 0.75 }}>EXEMPLO</Text>
            <Text variant="titleMedium" color="onPrimaryContainer">2,7 GB livres</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button label="Filled" size="small" />
          <Button label="Tonal" size="small" variant="tonal" />
          <FilterChip label="Chip" selected />
        </View>
      </View>
      <SectionHeader title="Tema" />
      <ListGroup>
        {THEMES.map((t) => (
          <ListItem key={t.key} testID={`look-${t.key}`} selected={st.theme === t.key} chevron={false} onPress={async () => (await update({ theme: t.key })) && snackbar(`Tema: ${t.title.toLowerCase()}`)} leading={<Radio selected={st.theme === t.key} />} title={t.title} subtitle={<Text variant="bodySmall" color={st.theme === t.key ? 'onPrimaryContainer' : 'onSurfaceVariant'}>{t.body}</Text>} trailing={<Icon name={t.icon} />} />
        ))}
      </ListGroup>
      <SectionHeader title="Cor (Material You)" />
      <Card>
        <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginBottom: 14 }}>Escolhe a cor base da app. Fica guardada na tua conta.</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          {(Object.keys(SEEDS) as SeedId[]).map((k) => {
            const s = SEEDS[k];
            const on = st.seed === k;
            return (
              <View key={k} style={{ alignItems: 'center' }}>
                <Pressable testID={`seed-${k}`} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={s.label} onPress={() => void update({ seed: k })} style={{ padding: 3, borderRadius: 28, borderWidth: 3, borderColor: on ? colors.onSurface : 'transparent' }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, overflow: 'hidden', flexDirection: 'row' }}>
                    <View style={{ flex: 1, backgroundColor: s.light.primary }} />
                    <View style={{ flex: 1 }}>
                      <View style={{ flex: 1, backgroundColor: s.light.primaryContainer }} />
                      <View style={{ flex: 1, backgroundColor: s.light.secondaryContainer }} />
                    </View>
                  </View>
                </Pressable>
                <Text variant="bodySmall" color="onSurfaceVariant" style={{ marginTop: 8 }}>{s.label}</Text>
              </View>
            );
          })}
        </View>
      </Card>
      <SectionHeader title="Interação" />
      <ListGroup>
        <ListItem testID="haptics-row" chevron={false} onPress={() => setVibration(!vibration)} leading={<LeadingIcon name="phone" />} title="Vibração" subtitle="Toque curto ao tocar em botões, interruptores e confirmações" trailing={<Switch testID="haptics-switch" value={vibration} onValueChange={setVibration} accessibilityLabel="Vibração" />} />
        <ListItem testID="home-layout-row" leading={<LeadingIcon name="tune" />} title="Personalizar início" subtitle="Esconde ou reordena os cartões do ecrã Início" onPress={() => setLayoutOpen(true)} />
      </ListGroup>
      <HomeLayoutSheet visible={layoutOpen} onClose={() => setLayoutOpen(false)} />
    </Scaffold>
  );
}
