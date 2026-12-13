import { APP_VERSION } from '@/config/appInfo';
import React, { useState } from 'react';
import { View } from 'react-native';
import { ExpressiveShape, Icon, LeadingIcon, ListGroup, ListItem, Scaffold, Text } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { useNavigation } from '@react-navigation/native';
import { SERVER_SWITCH, useServerStore } from '@/rn/server';
import type { RootScreenProps } from '@/navigation/types';
import { FeedbackSheet, NewsSheet } from './sheets';

export function AboutScreen(_: RootScreenProps<'SettingsAbout'>) {
  const { colors } = useTheme();
  const server = useServerStore((s) => s.url);
  const nav = useNavigation<{ navigate: (n: 'Legal', p: { doc: 'privacy' | 'terms' | 'licenses' }) => void }>();
  const [news, setNews] = useState(false);
  const [feedback, setFeedback] = useState(false);
  return (
    <Scaffold back title="Sobre" largeTitle={null}>
      <View style={{ alignItems: 'center', paddingTop: 20, paddingBottom: 24 }}>
        <ExpressiveShape shape="cookie9" size={96} color="primary"><Icon name="data" size={48} filled color={colors.onPrimary} /></ExpressiveShape>
        <Text variant="headlineSmall" style={{ marginTop: 14 }}>DataSense</Text>
        <Text variant="bodyMedium" color="onSurfaceVariant">Versão {APP_VERSION}</Text>
      </View>
      <ListGroup>
        <ListItem leading={<LeadingIcon name="star" />} title="Novidades da 1.0" onPress={() => setNews(true)} />
        <ListItem testID="about-feedback" leading={<LeadingIcon name="feedback" />} title="Enviar feedback" subtitle="Ideias, erros e preços desatualizados" onPress={() => setFeedback(true)} />
      </ListGroup>
      <ListGroup>
        <ListItem leading={<LeadingIcon name="lock" />} title="Política de privacidade" onPress={() => nav.navigate('Legal', { doc: 'privacy' })} />
        <ListItem leading={<LeadingIcon name="info" />} title="Termos de serviço" onPress={() => nav.navigate('Legal', { doc: 'terms' })} />
        <ListItem leading={<LeadingIcon name="apps" />} title="Licenças de código aberto" subtitle="React Native, Expo, Material Icons…" onPress={() => nav.navigate('Legal', { doc: 'licenses' })} />
        {SERVER_SWITCH ? <ListItem leading={<LeadingIcon name="hub" />} title="Servidor" subtitle={server} /> : null}
      </ListGroup>
      <Text variant="bodySmall" color="onSurfaceVariant" align="center" style={{ marginTop: 8 }}>Feito em Maputo · © 2026 DataSense</Text>
      <NewsSheet visible={news} onClose={() => setNews(false)} />
      <FeedbackSheet visible={feedback} onClose={() => setFeedback(false)} />
    </Scaffold>
  );
}
