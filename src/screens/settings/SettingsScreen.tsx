import { APP_VERSION } from '@/config/appInfo';
import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Dialog, EmptyState, LeadingIcon, ListGroup, ListItem, Radio, Scaffold, SearchBar, SectionHeader, Text, Touchable, type IconName } from '@/components';
import type { Settings } from '@/api/types';
import { SEEDS } from '@/theme/colors';
import { SHAPE } from '@/theme/tokens';
import { useCatalogStore, operatorOf } from '@/store/catalog';
import { useSessionStore } from '@/store/session';
import { snackbar } from '@/store/snackbar';
import type { RootScreenProps, RootStackParamList } from '@/navigation/types';
import { EditProfileSheet } from '../home/EditProfileSheet';
import { FeedbackSheet } from './sheets';
import { HomeLayoutSheet } from '../home/HomeLayoutSheet';

export const LANGUAGES: { id: Settings['language']; label: string }[] = [
  { id: 'pt-MZ', label: 'Português (Moçambique)' },
  { id: 'pt-PT', label: 'Português (Portugal)' },
  // Inglês e Xichangana só entram quando houver tradução real.
];

type Entry = { icon: IconName; title: string; subtitle: string; keywords: string; to?: keyof RootStackParamList; action?: 'profile' | 'language' | 'units' | 'feedback' | 'home' };

export function SettingsScreen({ navigation }: RootScreenProps<'Settings'>) {
  const user = useSessionStore((s) => s.user)!;
  const settings = useSessionStore((s) => s.settings)!;
  const update = useSessionStore((s) => s.updateSettings);
  const catalog = useCatalogStore((s) => s.catalog);
  const updatedAt = useCatalogStore((s) => s.updatedAt);
  const [q, setQ] = useState('');
  const [dlg, setDlg] = useState<null | 'language' | 'units'>(null);
  const [profile, setProfile] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [homeLayout, setHomeLayout] = useState(false);

  const themeLabel = { light: 'claro', dark: 'escuro', system: 'do sistema' }[settings.theme];
  const alertsOn = Object.values(settings.alerts).filter(Boolean).length;
  const groups: [string, Entry[]][] = [
    ['Conta', [{ icon: 'person', title: 'Perfil', subtitle: `${user.name} · ${user.phoneMasked}`, keywords: 'nome perfil conta email', action: 'profile' }, { icon: 'password', title: 'Segurança', subtitle: 'Palavra-passe e dispositivos com sessão', keywords: 'palavra-passe senha sessões dispositivos segurança', to: 'SettingsPrivacy' }]],
    ['Geral', [
      { icon: 'palette', title: 'Aparência', subtitle: `Tema ${themeLabel} · ${SEEDS[settings.seed].label}`, keywords: 'tema escuro claro cor aparência dark', to: 'SettingsAppearance' },
      { icon: 'tune', title: 'Personalizar início', subtitle: 'Esconder e reordenar os cartões', keywords: 'início home cartões ordenar esconder personalizar', action: 'home' },
      { icon: 'language', title: 'Idioma', subtitle: (LANGUAGES.find((l) => l.id === settings.language) ?? LANGUAGES[0]!).label, keywords: 'idioma língua', action: 'language' },
      { icon: 'textFields', title: 'Unidades', subtitle: `${settings.unit === 'auto' ? 'Automático (MB/GB)' : 'Sempre MB'} · ${settings.decimals} casas decimais`, keywords: 'unidades mb gb decimais', action: 'units' },
    ]],
    ['Pacotes e operadora', [
      { icon: 'sim', title: 'Operadora e SIM', subtitle: `${operatorOf(catalog, user.operator)?.name ?? user.operator} · SIM ${settings.simSlot}${settings.dualSim ? ' · dual SIM' : ''}`, keywords: 'operadora sim vodacom movitel tmcel', to: 'SettingsSim' },
      { icon: 'list', title: 'Catálogo de pacotes', subtitle: catalog ? `${catalog.packages.filter((p) => !p.retired).length} pacotes · versão ${catalog.version}${updatedAt ? '' : ' (em cache)'}` : 'A carregar…', keywords: 'catálogo pacotes preços', to: 'SettingsSim' },
    ]],
    ['Alertas', [{ icon: 'notificationsActive', title: 'Notificações e alertas', subtitle: `${alertsOn} ativos · aviso a ${settings.lowBalancePct}%`, keywords: 'alertas notificações expiração saldo silêncio', to: 'SettingsAlerts' }]],
    ['Medição', [{ icon: 'sync', title: 'Medição em segundo plano', subtitle: 'Estado, última execução e bateria', keywords: 'medição segundo plano bateria tecno infinix itel xiaomi parada', to: 'SettingsBackground' }]],
    ['Privacidade', [{ icon: 'privacy', title: 'Dados e privacidade', subtitle: 'Exportar, apagar, permissões', keywords: 'privacidade dados exportar apagar permissões', to: 'SettingsPrivacy' }]],
    ['Sobre', [{ icon: 'info', title: 'Sobre o DataSense', subtitle: `Versão ${APP_VERSION}`, keywords: 'sobre versão licenças', to: 'SettingsAbout' }, { icon: 'feedback', title: 'Ajuda e feedback', subtitle: 'Sugestões, erros, preços', keywords: 'ajuda feedback suporte', action: 'feedback' }, { icon: 'info', title: 'Diagnóstico', subtitle: 'Estado da sincronização e eventos recentes', keywords: 'diagnóstico erros relatório sincronização', to: 'SettingsDiagnostics' }]],
  ];
  const needle = q.toLowerCase().trim();
  const filtered = groups.map(([g, list]) => [g, list.filter((e) => !needle || `${e.title} ${e.keywords}`.toLowerCase().includes(needle))] as const).filter(([, l]) => l.length);

  const onEntry = (e: Entry) => {
    if (e.to) return navigation.navigate(e.to as 'Settings');
    if (e.action === 'profile') setProfile(true);
    else if (e.action === 'feedback') setFeedback(true);
    else if (e.action === 'home') setHomeLayout(true);
    else if (e.action) setDlg(e.action);
  };

  return (
    <Scaffold back title="Definições">
      <SearchBar testID="set-search" value={q} onChangeText={setQ} placeholder="Pesquisar definições" />
      {filtered.length === 0 ? <EmptyState icon="search" title="Sem resultados" body="Tenta “tema”, “alertas” ou “SIM”." /> : null}
      {filtered.map(([g, list]) => (
        <View key={g}>
          <SectionHeader title={g} />
          <ListGroup>
            {list.map((e) => (
              <ListItem key={e.title} testID={`set-${e.title.split(' ')[0]!.toLowerCase()}`} leading={<LeadingIcon name={e.icon} />} title={e.title} subtitle={e.subtitle} chevron={!!e.to} onPress={() => onEntry(e)} />
            ))}
          </ListGroup>
        </View>
      ))}
      <EditProfileSheet visible={profile} onClose={() => setProfile(false)} />
      <FeedbackSheet visible={feedback} onClose={() => setFeedback(false)} />
      <HomeLayoutSheet visible={homeLayout} onClose={() => setHomeLayout(false)} />
      <Dialog visible={dlg === 'language'} onClose={() => setDlg(null)} title="Idioma" actions={[{ label: 'Fechar', onPress: () => setDlg(null) }]}>
        {LANGUAGES.map((l) => (
          <Touchable key={l.id} testID={`lang-${l.id}`} accessibilityRole="radio" onPress={async () => { setDlg(null); if (await update({ language: l.id })) snackbar(l.id.startsWith('pt') ? 'Idioma atualizado' : 'Idioma guardado · a app está disponível em português'); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 48, borderRadius: SHAPE.medium }}>
            <Radio selected={settings.language === l.id} />
            <Text variant="bodyLarge">{l.label}</Text>
          </Touchable>
        ))}
      </Dialog>
      <Dialog visible={dlg === 'units'} onClose={() => setDlg(null)} title="Unidades" actions={[{ label: 'OK', onPress: () => setDlg(null) }]}>
        {([['auto', 'Automático', 'MB abaixo de 1 GB, GB acima'], ['mb', 'Sempre MB', 'Ex.: 2765 MB']] as const).map(([k, t, d]) => (
          <Touchable key={k} testID={`unit-${k}`} accessibilityRole="radio" onPress={() => void update({ unit: k })} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56, borderRadius: SHAPE.medium }}>
            <Radio selected={settings.unit === k} />
            <View>
              <Text variant="bodyLarge">{t}</Text>
              <Text variant="bodySmall" color="onSurfaceVariant">{d}</Text>
            </View>
          </Touchable>
        ))}
        <Text variant="labelMedium" color="onSurfaceVariant" style={{ marginTop: 14, marginBottom: 8 }}>CASAS DECIMAIS</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {([1, 2] as const).map((dd) => (
            <Button key={dd} testID={`dec-${dd}`} label={`${dd} casa${dd > 1 ? 's' : ''}`} size="small" variant={settings.decimals === dd ? 'filled' : 'tonal'} style={{ flex: 1 }} onPress={() => void update({ decimals: dd })} />
          ))}
        </View>
      </Dialog>
    </Scaffold>
  );
}
