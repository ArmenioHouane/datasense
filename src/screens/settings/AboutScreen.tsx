import React, { useState } from 'react';
import { Linking, View } from 'react-native';
import { Button, ExpressiveShape, Icon, LeadingIcon, ListGroup, ListItem, Scaffold, Text } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { useServerStore } from '@/rn/server';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps } from '@/navigation/types';
import { FeedbackSheet, NewsSheet } from './sheets';

const PLAY = 'market://details?id=mz.datasense.app';

export function AboutScreen(_: RootScreenProps<'SettingsAbout'>) {
  const { colors } = useTheme();
  const server = useServerStore((s) => s.url);
  const [news, setNews] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const open = (url: string) => Linking.openURL(url).catch(() => snackbar('Não foi possível abrir'));
  return (
    <Scaffold back title="Sobre" largeTitle={null}>
      <View style={{ alignItems: 'center', paddingTop: 20, paddingBottom: 24 }}>
        <ExpressiveShape shape="cookie9" size={96} color="primary"><Icon name="data" size={48} filled color={colors.onPrimary} /></ExpressiveShape>
        <Text variant="headlineSmall" style={{ marginTop: 14 }}>DataSense</Text>
        <Text variant="bodyMedium" color="onSurfaceVariant">Versão 1.0.0</Text>
        <Button testID="upd" label="Ver na Google Play" icon="openInNew" size="small" variant="tonal" style={{ marginTop: 14 }} onPress={() => void open(PLAY)} />
      </View>
      <ListGroup>
        <ListItem leading={<LeadingIcon name="star" />} title="Novidades da 1.0" onPress={() => setNews(true)} />
        <ListItem testID="about-feedback" leading={<LeadingIcon name="feedback" />} title="Enviar feedback" subtitle="Ideias, erros e preços desatualizados" onPress={() => setFeedback(true)} />
      </ListGroup>
      <ListGroup>
        <ListItem leading={<LeadingIcon name="apps" />} title="Licenças de código aberto" subtitle="React Native, Expo, React Navigation, Material Icons (Apache 2.0), Simple Icons (CC0)" />
        <ListItem leading={<LeadingIcon name="hub" />} title="Servidor" subtitle={server} />
      </ListGroup>
      <Text variant="bodySmall" color="onSurfaceVariant" align="center" style={{ marginTop: 8 }}>Feito em Maputo · © 2026 DataSense</Text>
      <NewsSheet visible={news} onClose={() => setNews(false)} />
      <FeedbackSheet visible={feedback} onClose={() => setFeedback(false)} />
    </Scaffold>
  );
}
