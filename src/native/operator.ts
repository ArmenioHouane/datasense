import type { OperatorId } from '../api/types';
import type { NativeSimCard } from '../../modules/datasense-native/src/DataSenseNative.types';

/** Moçambique (MCC 643): MNC 01 = Tmcel, 03 = Movitel, 04 = Vodacom. Alternativa: nome da operadora. */
const MNC_MZ: Record<string, OperatorId> = { '01': 'tmcel', '03': 'movitel', '04': 'vodacom' };
const NAMES: [RegExp, OperatorId][] = [
  [/vodacom|vm\.?co/i, 'vodacom'],
  [/movitel/i, 'movitel'],
  [/tmcel|mcel/i, 'tmcel'],
];

export function operatorOfSim(sim: Pick<NativeSimCard, 'mcc' | 'mnc' | 'carrierName' | 'displayName'>): OperatorId | null {
  if (sim.mcc === '643' && sim.mnc) {
    const byMnc = MNC_MZ[sim.mnc.padStart(2, '0')];
    if (byMnc) return byMnc;
  }
  const name = `${sim.carrierName ?? ''} ${sim.displayName ?? ''}`;
  return NAMES.find(([re]) => re.test(name))?.[1] ?? null;
}

export type DetectedSim = NativeSimCard & { operator: OperatorId | null };

export function detectOperators(sims: NativeSimCard[]): DetectedSim[] {
  return [...sims].sort((a, b) => a.slot - b.slot).map((s) => ({ ...s, operator: operatorOfSim(s) }));
}
