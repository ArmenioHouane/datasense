import { NativeModule, requireOptionalNativeModule } from 'expo';
import type { DataSenseNativeEvents, NativeHourlyBucket, NativeSimCard, NativeSms } from './DataSenseNative.types';

declare class DataSenseNativeModule extends NativeModule<DataSenseNativeEvents> {
  hasUsageAccess(): boolean;
  openUsageAccessSettings(): void;
  openAppSettings(packageName: string): boolean;
  getHourlyByApp(from: number, to: number): Promise<NativeHourlyBucket[]>;
  getSimCards(): Promise<NativeSimCard[]>;
  readSms(since: number, limit: number): Promise<NativeSms[]>;
  sendUssd(code: string, subscriptionId: number | null): Promise<string>;
  getInitialSharedText(): string | null;
}

/** null sem o módulo (web, testes): a app indica que a medição só existe no Android. */
export default requireOptionalNativeModule<DataSenseNativeModule>('DataSenseNative');
