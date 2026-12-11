import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Image, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { initials, relativeDay } from '@/domain/format';
import { Text } from './Text';
import { Icon, BrandIcon, type IconName, type BrandName } from './icons/Icon';
import { ExpressiveShape, type ShapeName } from './charts/ExpressiveShape';
import { Button } from './Button';

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.tertiaryContainer, alignItems: 'center', justifyContent: 'center' }}>
      <Text variant={size >= 56 ? 'titleLarge' : 'titleSmall'} color="onTertiaryContainer" emphasized style={size >= 72 ? { fontSize: 26, lineHeight: 32 } : undefined}>{initials(name)}</Text>
    </View>
  );
}

export function AppGlyph({ brand, bg, size = 40, fallback = 'apps' }: { brand: BrandName | null; bg: string; size?: number; fallback?: IconName }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      {brand ? <BrandIcon name={brand} size={size / 2} /> : <Icon name={fallback} size={size / 2} color="#FFFFFF" />}
    </View>
  );
}

export function Steps({ total, current }: { total: number; current: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginHorizontal: 8, marginBottom: 14 }} accessibilityLabel={`Passo ${current + 1} de ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= current ? colors.primary : colors.surfaceContainerHigh }} />
      ))}
    </View>
  );
}

export function EmptyState({ icon, title, body, action, onAction, testID }: { icon: IconName; title: string; body: string; action?: string; onAction?: () => void; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} style={{ alignItems: 'center', padding: 36, paddingHorizontal: 20, backgroundColor: colors.surfaceContainerLowest, borderRadius: 28, marginBottom: 12 }}>
      <ExpressiveShape shape="sunny" size={72} color="secondaryContainer" style={{ marginBottom: 12 }}>
        <Icon name={icon} size={32} color="onSecondaryContainer" />
      </ExpressiveShape>
      <Text variant="titleMedium" align="center">{title}</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" align="center" style={{ marginTop: 4 }}>{body}</Text>
      {action && onAction ? <Button label={action} variant="tonal" size="small" onPress={onAction} style={{ marginTop: 14 }} /> : null}
    </View>
  );
}

/** Erro ao carregar (rede ou servidor) com “Tentar novamente”. */
export function ErrorState({ message, onRetry, offline }: { message: string; onRetry: () => void; offline?: boolean }) {
  const { colors } = useTheme();
  return (
    <View testID="error-state" accessibilityLiveRegion="polite" style={{ alignItems: 'center', padding: 32, paddingHorizontal: 20, backgroundColor: colors.surfaceContainerLowest, borderRadius: 28, marginBottom: 12 }}>
      <ExpressiveShape shape="clover" size={72} color="errorContainer" style={{ marginBottom: 12 }}>
        <Icon name={offline ? 'cloudOff' : 'error'} size={32} color="onErrorContainer" />
      </ExpressiveShape>
      <Text variant="titleMedium" align="center">{offline ? 'Sem ligação' : 'Não foi possível carregar'}</Text>
      <Text variant="bodyMedium" color="onSurfaceVariant" align="center" style={{ marginTop: 4 }}>{message}</Text>
      <Button testID="retry" label="Tentar novamente" icon="refresh" variant="tonal" size="small" onPress={onRetry} style={{ marginTop: 14 }} />
    </View>
  );
}

/** Faixa discreta quando a app está sem rede ou com alterações por enviar. */
export function StatusBanner({ offline, pending, syncing }: { offline: boolean; pending: number; syncing?: boolean }) {
  const { colors } = useTheme();
  if (!offline && !pending) return null;
  const text = offline ? (pending ? `Sem ligação · ${pending} ${pending === 1 ? 'alteração por enviar' : 'alterações por enviar'}` : 'Sem ligação · a mostrar os últimos dados') : `A enviar ${pending} ${pending === 1 ? 'alteração' : 'alterações'}…`;
  return (
    <View testID="status-banner" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: offline ? colors.errorContainer : colors.secondaryContainer, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 12 }}>
      {syncing && !offline ? <ActivityIndicator size="small" color={colors.onSecondaryContainer} /> : <Icon name={offline ? 'cloudOff' : 'sync'} size={20} color={offline ? colors.onErrorContainer : colors.onSecondaryContainer} />}
      <Text variant="bodyMedium" color={offline ? 'onErrorContainer' : 'onSecondaryContainer'} style={{ flex: 1 }}>{text}</Text>
    </View>
  );
}

export function Skeleton({ width = '100%', height = 14, radius = 8, style }: { width?: DimensionValue; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const o = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.sequence([Animated.timing(o, { toValue: 1, duration: 550, useNativeDriver: true }), Animated.timing(o, { toValue: 0.5, duration: 550, useNativeDriver: true })]));
    l.start();
    return () => l.stop();
  }, [o]);
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: colors.surfaceContainerHigh, opacity: o }, style]} />;
}

/** Bloco de carregamento genérico (cartão + lista). */
export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  const { colors } = useTheme();
  return (
    <View testID="loading" accessibilityLabel="A carregar">
      <View style={{ backgroundColor: colors.surfaceContainerLowest, borderRadius: 28, padding: 20, marginBottom: 12, gap: 10 }}>
        <Skeleton width="40%" />
        <Skeleton width="70%" height={28} />
        <Skeleton width="55%" />
      </View>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 16, alignItems: 'center', backgroundColor: colors.surfaceContainerLowest, borderRadius: 16, padding: 16, marginBottom: 2 }}>
          <Skeleton width={40} height={40} radius={20} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width="70%" />
            <Skeleton height={8} />
          </View>
        </View>
      ))}
    </View>
  );
}

export function ShapeIcon({ shape, icon, bg, fg, size = 48, filled }: { shape: ShapeName; icon: IconName; bg: string; fg: string; size?: number; filled?: boolean }) {
  return (
    <ExpressiveShape shape={shape} size={size} color={bg}>
      <Icon name={icon} size={size / 2} color={fg} filled={filled} />
    </ExpressiveShape>
  );
}

/** Linha temporal: ativação → agora → expiração. */
export function Timeline({ start, end }: { start: number; end: number }) {
  const { colors } = useTheme();
  const k = Math.max(0, Math.min(1, (Date.now() - start) / (end - start)));
  const dot = (left: DimensionValue, color: string) => <View style={{ position: 'absolute', left, top: -4, marginLeft: -8, width: 16, height: 16, borderRadius: 8, borderWidth: 3, borderColor: color, backgroundColor: colors.surfaceContainerLowest }} />;
  return (
    <View style={{ marginTop: 28, marginBottom: 34, marginHorizontal: 6 }} accessibilityLabel={`Ativado ${relativeDay(start)}, expira ${relativeDay(end)}`}>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.surfaceContainerHigh }}>
        <View style={{ width: `${k * 100}%`, height: 8, borderRadius: 4, backgroundColor: colors.primary }} />
        {dot(0, colors.primary)}
        {dot(`${k * 100}%`, colors.warning)}
        {dot('100%', colors.error)}
      </View>
      <View style={{ position: 'absolute', top: -24, left: 0 }}><Text variant="labelSmall" color="onSurfaceVariant">Ativação</Text></View>
      {k > 0.2 && k < 0.75 ? <View style={{ position: 'absolute', top: -24, left: `${k * 100}%`, marginLeft: -16 }}><Text variant="labelSmall" color="onSurfaceVariant">Agora</Text></View> : null}
      <View style={{ position: 'absolute', top: -24, right: 0 }}><Text variant="labelSmall" color="onSurfaceVariant">Expira</Text></View>
      <View style={{ position: 'absolute', top: 18, left: 0 }}><Text variant="labelSmall">{relativeDay(start)}</Text></View>
      <View style={{ position: 'absolute', top: 18, right: 0 }}><Text variant="labelSmall">{relativeDay(end)}</Text></View>
    </View>
  );
}

export function KeyValue({ k, v, color }: { k: string; v: string; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
      <Text variant="bodyMedium" color={color ?? 'onSurfaceVariant'} style={color ? { opacity: 0.75 } : undefined}>{k}</Text>
      <Text variant="labelLarge" color={color ?? 'onSurface'} tabular>{v}</Text>
    </View>
  );
}

/** Ícone real da app (PNG do Android) em círculo; sem ele, o ícone de marca/genérico. */
export function AppLogo({ icon, brand, bg, size = 40 }: { icon?: string | null; brand: BrandName | null; bg: string; size?: number }) {
  if (!icon) return <AppGlyph brand={brand} bg={bg} size={size} />;
  return <Image source={{ uri: `data:image/png;base64,${icon}` }} style={{ width: size, height: size, borderRadius: size / 2 }} accessibilityIgnoresInvertColors />;
}
