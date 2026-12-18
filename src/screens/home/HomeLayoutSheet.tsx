import React, { useEffect } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, Switch, Text, Touchable } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';
import { SHAPE } from '@/theme/tokens';
import { haptics } from '@/utils/haptics';
import { HOME_CARDS, useHomeLayout } from '@/utils/homeLayout';

/** «Personalizar início»: esconder e reordenar os cartões (guardado só neste telemóvel). */
export function HomeLayoutSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const { order, hidden, load, toggle, move, reset } = useHomeLayout();
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <BottomSheet visible={visible} onClose={onClose} testID="home-layout-sheet">
      <Text variant="headlineSmall">Personalizar início</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginTop: 4, marginBottom: 16 }}>Escolhe o que aparece e a ordem. O cartão do pacote ativo fica sempre no topo.</Text>
      <View style={{ gap: 2 }}>
        {order.map((id, i) => {
          const c = HOME_CARDS.find((x) => x.id === id)!;
          const off = hidden.includes(id);
          return (
            <View key={id} testID={`hl-${id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 64, paddingLeft: 16, paddingRight: 8, borderRadius: SHAPE.listInner, backgroundColor: colors.surfaceContainerLowest }}>
              <View style={{ flex: 1, opacity: off ? 0.55 : 1 }}>
                <Text variant="titleSmall">{c.title}</Text>
                <Text variant="bodySmall" color="onSurfaceVariant">{c.subtitle}</Text>
              </View>
              <Touchable testID={`hl-up-${id}`} accessibilityRole="button" accessibilityLabel={`Mover ${c.title} para cima`} disabled={i === 0} onPress={() => { haptics.tap(); move(id, -1); }} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', opacity: i === 0 ? 0.3 : 1 }}>
                <Text variant="titleMedium" color="onSurfaceVariant">▲</Text>
              </Touchable>
              <Touchable testID={`hl-down-${id}`} accessibilityRole="button" accessibilityLabel={`Mover ${c.title} para baixo`} disabled={i === order.length - 1} onPress={() => { haptics.tap(); move(id, 1); }} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', opacity: i === order.length - 1 ? 0.3 : 1 }}>
                <Text variant="titleMedium" color="onSurfaceVariant">▼</Text>
              </Touchable>
              <Switch testID={`hl-sw-${id}`} value={!off} onValueChange={() => toggle(id)} accessibilityLabel={`Mostrar ${c.title}`} />
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
        <Button testID="hl-reset" label="Repor" variant="tonal" style={{ flex: 1 }} onPress={reset} />
        <Button testID="hl-done" label="Concluído" style={{ flex: 1 }} onPress={onClose} />
      </View>
    </BottomSheet>
  );
}
