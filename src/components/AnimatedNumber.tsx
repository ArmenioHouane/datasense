import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';
import { useReducedMotion } from '@/utils/motion';
import { Text } from './Text';

type TextProps = React.ComponentProps<typeof Text>;

/**
 * Número que desliza até ao valor novo em vez de saltar. Só este componente (uma folha) é repintado,
 * e só quando o texto formatado muda, por isso não há re-renders do ecrã a cada frame.
 */
export function AnimatedNumber({ value, format, ms = 700, ...rest }: { value: number; format: (v: number) => string; ms?: number } & Omit<TextProps, 'children'>) {
  const reduced = useReducedMotion();
  const a = useRef<Animated.Value | null>(null);
  if (!a.current) a.current = new Animated.Value(value);
  const fmtRef = useRef(format);
  fmtRef.current = format;
  const [text, setText] = useState(() => format(value));
  const last = useRef(text);
  const cur = useRef(value);
  useEffect(() => {
    const v = a.current!;
    const id = v.addListener(({ value: x }) => {
      cur.current = x;
      const s = fmtRef.current(x);
      if (s !== last.current) {
        last.current = s;
        setText(s);
      }
    });
    return () => v.removeListener(id);
  }, []);
  useEffect(() => {
    const v = a.current!;
    if (reduced) {
      v.setValue(value);
      return undefined;
    }
    const t = Animated.timing(v, { toValue: value, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    t.start();
    return () => t.stop();
  }, [value, ms, reduced]);
  // O formato pode mudar sem o valor mudar (unidades nas definições).
  useEffect(() => {
    const s = format(cur.current);
    if (s !== last.current) {
      last.current = s;
      setText(s);
    }
  }, [format]);
  return <Text {...rest}>{text}</Text>;
}
