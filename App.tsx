import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, DefaultTheme, NavigationContainer, type Theme as NavTheme } from '@react-navigation/native';
import { navigationRef } from '@/navigation/ref';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { RootNavigator } from '@/navigation/RootNavigator';
import { linking } from '@/navigation/linking';
import { TABS } from '@/navigation/NavigationBar';
import { SnackbarHost, SuccessHost } from '@/components';
import { useAppBridge } from '@/app/Bridge';
import { ErrorBoundary } from '@/app/ErrorBoundary';

const TAB_NAMES = new Set<string>(TABS.map((t) => t.name));

function Shell() {
  const { dark, colors } = useTheme();
  const nav = navigationRef;
  const [inTabs, setInTabs] = useState(false);
  useAppBridge(nav);
  React.useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colors.background]);
  const navTheme = useMemo<NavTheme>(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, primary: colors.primary, background: colors.background, card: colors.surfaceContainer, text: colors.onSurface, border: colors.outlineVariant, notification: colors.error } };
  }, [dark, colors]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <NavigationContainer ref={nav} theme={navTheme} linking={linking} onStateChange={() => setInTabs(TAB_NAMES.has(nav.getCurrentRoute()?.name ?? ''))}>
        <RootNavigator />
      </NavigationContainer>
      <SnackbarHost aboveNavBar={inTabs} />
      <SuccessHost />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <ThemeProvider>
          <Shell />
        </ThemeProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
