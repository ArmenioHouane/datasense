import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { Touchable } from './Touchable';
import { Text } from './Text';
import { Icon, type IconName } from './icons/Icon';

/** FAB estendido; colapsa ao fazer scroll. */
export function Fab({ icon, label, extended = true, onPress, bottom = 16, testID }: { icon: IconName; label: string; extended?: boolean; onPress: () => void; bottom?: number; testID?: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Touchable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptics.tap(); onPress(); }} style={{ position: 'absolute', right: 16, bottom: bottom + insets.bottom, height: 56, minWidth: 56, borderRadius: SHAPE.large, backgroundColor: colors.primaryContainer, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingLeft: 16, paddingRight: extended ? 20 : 16, elevation: 3, shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }}>
      <Icon name={icon} color={colors.onPrimaryContainer} />
      {extended ? <Text variant="titleMedium" color="onPrimaryContainer">{label}</Text> : null}
    </Touchable>
  );
}
