import React, { useMemo } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useTheme } from '@/theme/ThemeProvider';
import { useDeviceStore } from '@/store/device';
import { useSessionStore } from '@/store/session';
import type { RootStackParamList, TabParamList } from './types';
import { NavigationBar } from './NavigationBar';
import { SplashScreen } from '@/screens/onboarding/SplashScreen';
import { WelcomeScreen } from '@/screens/onboarding/WelcomeScreen';
import { LoginScreen } from '@/screens/onboarding/LoginScreen';
import { RegisterScreen } from '@/screens/onboarding/RegisterScreen';
import { UsageAccessScreen } from '@/screens/onboarding/UsageAccessScreen';
import { PermissionsScreen } from '@/screens/onboarding/PermissionsScreen';
import { OperatorScreen } from '@/screens/onboarding/OperatorScreen';
import { HomeScreen } from '@/screens/home/HomeScreen';
import { AccountScreen } from '@/screens/home/AccountScreen';
import { PackageDetailScreen } from '@/screens/home/PackageDetailScreen';
import { PackagesScreen } from '@/screens/packages/PackagesScreen';
import { CatalogScreen } from '@/screens/register/CatalogScreen';
import { ActivationTimeScreen } from '@/screens/register/ActivationTimeScreen';
import { UsageScreen } from '@/screens/usage/UsageScreen';
import { AppDetailScreen } from '@/screens/usage/AppDetailScreen';
import { BehaviorScreen } from '@/screens/usage/BehaviorScreen';
import { InsightsScreen } from '@/screens/insights/InsightsScreen';
import { AskScreen } from '@/screens/ask/AskScreen';
import { SettingsScreen } from '@/screens/settings/SettingsScreen';
import { LegalScreen } from '@/screens/settings/LegalScreen';
import { AppearanceScreen } from '@/screens/settings/AppearanceScreen';
import { AlertsScreen } from '@/screens/settings/AlertsScreen';
import { SimScreen } from '@/screens/settings/SimScreen';
import { PrivacyScreen } from '@/screens/settings/PrivacyScreen';
import { AboutScreen } from '@/screens/settings/AboutScreen';
import { DiagnosticsScreen } from '@/screens/settings/DiagnosticsScreen';
import { BackgroundScreen } from '@/screens/settings/BackgroundScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<TabParamList>();

function MainTabs() {
  return (
    <Tabs.Navigator tabBar={(p) => <NavigationBar {...p} />} screenOptions={{ headerShown: false, animation: 'fade' }}>
      <Tabs.Screen name="Home" component={HomeScreen} />
      <Tabs.Screen name="Packages" component={PackagesScreen} />
      <Tabs.Screen name="Usage" component={UsageScreen} />
      <Tabs.Screen name="Insights" component={InsightsScreen} />
      <Tabs.Screen name="Ask" component={AskScreen} />
    </Tabs.Navigator>
  );
}

/**
 * Rotas protegidas: sem sessão → boas-vindas/entrar/criar conta; sessão sem configuração
 * neste telemóvel → onboarding; depois, a app. Ao mudar de estado, o React Navigation troca de grupo.
 */
export function RootNavigator() {
  const { colors } = useTheme();
  const status = useSessionStore((s) => s.status);
  const userId = useSessionStore((s) => s.user?.id);
  const onboarded = useDeviceStore((s) => (userId ? s.onboardedUsers.includes(userId) : false));
  const stackOptions = useMemo(() => ({ headerShown: false, animation: 'slide_from_right' as const, contentStyle: { backgroundColor: colors.background } }), [colors.background]);
  const register = (
    <Stack.Group screenOptions={{ animation: 'slide_from_bottom' }}>
      <Stack.Screen name="Catalog" component={CatalogScreen} />
      <Stack.Screen name="ActivationTime" component={ActivationTimeScreen} options={{ animation: 'slide_from_right' }} />
    </Stack.Group>
  );
  return (
    <Stack.Navigator screenOptions={stackOptions}>
      {status === 'loading' ? (
        <Stack.Screen name="Splash" component={SplashScreen} options={{ animation: 'fade' }} />
      ) : status === 'signedOut' ? (
        <Stack.Group screenOptions={{ animationTypeForReplace: 'pop' }}>
          <Stack.Screen name="Welcome" component={WelcomeScreen} options={{ animation: 'fade' }} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="Register" component={RegisterScreen} />
        </Stack.Group>
      ) : !onboarded ? (
        <>
          <Stack.Screen name="UsageAccess" component={UsageAccessScreen} options={{ animation: 'fade' }} />
          <Stack.Screen name="Permissions" component={PermissionsScreen} />
          <Stack.Screen name="Operator" component={OperatorScreen} />
          {register}
        </>
      ) : (
        <>
          <Stack.Screen name="Main" component={MainTabs} options={{ animation: 'fade' }} />
          <Stack.Screen name="PackageDetail" component={PackageDetailScreen} />
          <Stack.Screen name="AppDetail" component={AppDetailScreen} />
          <Stack.Screen name="Behavior" component={BehaviorScreen} />
          {register}
          <Stack.Screen name="Account" component={AccountScreen} options={{ presentation: 'modal', animation: 'fade', contentStyle: { backgroundColor: colors.background } }} />
          <Stack.Group>
            <Stack.Screen name="Settings" component={SettingsScreen} />
            <Stack.Screen name="SettingsAppearance" component={AppearanceScreen} />
            <Stack.Screen name="SettingsAlerts" component={AlertsScreen} />
            <Stack.Screen name="SettingsSim" component={SimScreen} />
            <Stack.Screen name="SettingsPrivacy" component={PrivacyScreen} />
            <Stack.Screen name="SettingsAbout" component={AboutScreen} />
            <Stack.Screen name="SettingsDiagnostics" component={DiagnosticsScreen} />
            <Stack.Screen name="SettingsBackground" component={BackgroundScreen} />
            <Stack.Screen name="Legal" component={LegalScreen} />
          </Stack.Group>
        </>
      )}
    </Stack.Navigator>
  );
}
