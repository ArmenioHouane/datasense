import type { NavigatorScreenParams, CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';

export type TabParamList = {
  Home: undefined;
  Packages: undefined;
  Usage: undefined;
  Insights: { openIdeal?: boolean } | undefined;
  Ask: undefined;
};

export type RootStackParamList = {
  Splash: undefined;
  Welcome: undefined;
  Login: undefined;
  Register: undefined;
  UsageAccess: undefined;
  Permissions: undefined;
  Operator: undefined;
  Main: NavigatorScreenParams<TabParamList> | undefined;
  PackageDetail: { id: string; tab?: 0 | 1 | 2 };
  AppDetail: { packageName: string; label: string; from: number; to: number };
  Behavior: undefined;
  Catalog: { sharedText?: string; scan?: boolean } | undefined;
  ActivationTime: undefined;
  Account: undefined;
  Settings: undefined;
  SettingsAppearance: undefined;
  SettingsAlerts: undefined;
  SettingsSim: undefined;
  SettingsPrivacy: undefined;
  SettingsAbout: undefined;
  SettingsDiagnostics: undefined;
  SettingsBackground: undefined;
  Legal: { doc: 'privacy' | 'terms' | 'licenses' };
};

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;
export type TabScreenProps<T extends keyof TabParamList> = CompositeScreenProps<BottomTabScreenProps<TabParamList, T>, NativeStackScreenProps<RootStackParamList>>;

declare global {
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
