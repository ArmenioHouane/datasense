import React, { memo } from 'react';
import Svg, { Path } from 'react-native-svg';
import { BRAND_PATHS, ICON_PATHS, type BrandName, type IconName } from './iconPaths';
import { useColor, type ColorProp } from '../useColor';

export type { IconName, BrandName };

type Props = { name: IconName; size?: number; color?: ColorProp; filled?: boolean };

/** Ícone Material (outlined/filled) em SVG — sem fontes externas. */
export const Icon = memo(function Icon({ name, size = 24, color = 'onSurfaceVariant', filled }: Props) {
  const fill = useColor(color);
  // Nome desconhecido (ex.: ícone novo vindo do servidor) não pode rebentar o ecrã: usa a lâmpada.
  const entry = ICON_PATHS[name] ?? ICON_PATHS.bulb;
  const paths = entry[filled ? 'f' : 'o'] ?? entry.o;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      {paths.map((d, i) => (
        <Path key={i} d={d} fill={fill} />
      ))}
    </Svg>
  );
});

export const BrandIcon = memo(function BrandIcon({ name, size = 20, color = '#FFFFFF' }: { name: BrandName; size?: number; color?: ColorProp }) {
  const fill = useColor(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {BRAND_PATHS[name].map((d, i) => (
        <Path key={i} d={d} fill={fill} />
      ))}
    </Svg>
  );
});
