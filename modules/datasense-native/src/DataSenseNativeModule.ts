import { NativeModule, requireOptionalNativeModule } from 'expo';
import type { DataSenseNativeEvents, NativeDeviceTotals, NativeHourlyBucket, NativeSimCard, NativeSms, NativeUssdScreen, NativeAppInfo, NativeSnapshot, NativeSmsNightlyStatus, NativeOemInfo } from './DataSenseNative.types';

declare class DataSenseNativeModule extends NativeModule<DataSenseNativeEvents> {
  hasUsageAccess(): boolean;
  openUsageAccessSettings(): void;
  openAppSettings(packageName: string): boolean;
  getHourlyByApp(from: number, to: number, mobileOnly?: boolean): Promise<NativeHourlyBucket[]>;
  getDeviceTotals(from: number, to: number): Promise<NativeDeviceTotals>;
  getSimCards(): Promise<NativeSimCard[]>;
  getAppInfo(packages: string[]): Promise<Record<string, NativeAppInfo>>;
  readSms(since: number, limit: number, senders?: string[]): Promise<NativeSms[]>;
  isUssdServiceEnabled(): boolean;
  openAccessibilitySettings(): void;
  ussdSessionStart(code: string, subscriptionId: number | null): Promise<NativeUssdScreen>;
  ussdSessionReply(text: string): Promise<NativeUssdScreen>;
  ussdSessionEnd(): void;
  saveFile(name: string, mime: string, base64: string): Promise<string>;
  shareFile(uri: string, mime: string, title: string): void;
  openFile(uri: string, mime: string): boolean;
  scheduleBackgroundSync(): void;
  cancelBackgroundSync(): void;
  scheduleSmsNightly(senders: string[]): void;
  cancelSmsNightly(): void;
  markSmsScanned(at: number): void;
  getSmsNightlyStatus(): NativeSmsNightlyStatus | null;
  startNetSpeed(): boolean;
  stopNetSpeed(): void;
  isNetSpeedRunning(): boolean;
  getSnapshot(): NativeSnapshot | null;
  openBatterySettings(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  getOemInfo(): NativeOemInfo;
  openAutoStartSettings(): 'oem' | 'generic' | 'none';
  setLowBalanceWatch(remainingBytes: number, totalBytes: number, thresholdPct: number, baselineAt: number, expiresAt: number | null): void;
  clearLowBalanceWatch(): void;
  getInitialSharedText(): string | null;
}

/** null sem o módulo (web, testes): a app indica que a medição só existe no Android. */
export default requireOptionalNativeModule<DataSenseNativeModule>('DataSenseNative');
