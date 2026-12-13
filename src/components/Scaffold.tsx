import React, { useRef } from 'react';
import { Animated, RefreshControl, View, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';
import { IconButton } from './IconButton';

type Props = {
  title?: string;
  largeTitle?: string | null;
  subtitle?: string;
  back?: boolean | 'back' | 'close';
  onBack?: () => void;
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  fixedTitle?: boolean;
  children: React.ReactNode;
  overlay?: React.ReactNode;
  bottomInset?: number;
  contentStyle?: StyleProp<ViewStyle>;
  scrollProps?: Omit<ScrollViewProps, 'children'>;
  background?: string;
  onScrollY?: (y: number) => void;
  /** Puxar para atualizar. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Para rolar por código (ex.: conversa até ao fim). */
  scrollRef?: React.RefObject<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>;
};

/** Ecrã com top app bar M3 que ganha fundo/título ao fazer scroll. */
export function Scaffold({ title, largeTitle, subtitle, back = false, onBack, leading, actions, fixedTitle, children, overlay, bottomInset = 24, contentStyle, scrollProps, background, onScrollY, refreshing, onRefresh, scrollRef }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const nav = useNavigation();
  const y = useRef(new Animated.Value(0)).current;
  const big = largeTitle === undefined ? title : largeTitle;
  const lifted = y.interpolate({ inputRange: [0, 8], outputRange: [0, 1], extrapolate: 'clamp' });
  const titleOpacity = fixedTitle || !big ? 1 : y.interpolate({ inputRange: [24, 52], outputRange: [0, 1], extrapolate: 'clamp' });
  const goBack = onBack ?? (() => nav.goBack());
  return (
    <View style={{ flex: 1, backgroundColor: background ?? colors.background }}>
      <View style={{ paddingTop: insets.top, zIndex: 2 }}>
        <Animated.View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.surfaceContainer, opacity: lifted }} />
        <View style={{ height: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, gap: 4 }}>
          {back ? <IconButton icon={back === 'close' ? 'close' : 'back'} accessibilityLabel={back === 'close' ? 'Fechar' : 'Voltar'} onPress={goBack} testID="back" /> : null}
          {leading}
          <Animated.View style={{ flex: 1, opacity: titleOpacity, paddingLeft: back ? 0 : 12 }}>
            {title ? <Text variant="titleLarge" numberOfLines={1}>{title}</Text> : null}
          </Animated.View>
          {actions}
        </View>
      </View>
      <Animated.ScrollView
        {...scrollProps}
        ref={scrollRef as never}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} colors={[colors.primary]} progressBackgroundColor={colors.surfaceContainerHigh} /> : undefined}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: false, listener: onScrollY ? (e: { nativeEvent: { contentOffset: { y: number } } }) => onScrollY(e.nativeEvent.contentOffset.y) : undefined })}
        contentContainerStyle={[{ paddingHorizontal: 16, paddingBottom: bottomInset + insets.bottom }, contentStyle]}
      >
        {big && !fixedTitle ? (
          <View style={{ marginHorizontal: 4, marginBottom: subtitle ? 4 : 16 }}>
            <Text variant="headlineLarge" accessibilityRole="header">{big}</Text>
          </View>
        ) : null}
        {subtitle ? <Text variant="bodyMedium" color="onSurfaceVariant" style={{ marginHorizontal: 4, marginBottom: 16 }}>{subtitle}</Text> : null}
        {children}
      </Animated.ScrollView>
      {overlay}
    </View>
  );
}

/** Barra de ação fixa no fundo. */
export function BottomActionBar({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 + insets.bottom, backgroundColor: colors.surfaceContainer, flexDirection: 'row', alignItems: 'center', gap: 8 }}>{children}</View>;
}
