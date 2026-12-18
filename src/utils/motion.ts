import { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { NavigationContext } from '@react-navigation/native';

let cachedReduced = false;

/** «Reduzir animações» do Android (Definições › Acessibilidade). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(cachedReduced);
  useEffect(() => {
    let alive = true;
    try {
      void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled?.())
        .then((v) => {
          cachedReduced = !!v;
          if (alive) setReduced(!!v);
        })
        .catch(() => undefined);
      const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => {
        cachedReduced = !!v;
        if (alive) setReduced(!!v);
      });
      return () => {
        alive = false;
        sub?.remove?.();
      };
    } catch {
      return undefined;
    }
  }, []);
  return reduced;
}

/** Verdadeiro se o ecrã que contém o componente está em foco (fora de um navegador: sempre). */
export function useIsScreenFocused(): boolean {
  const nav = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => (nav ? nav.isFocused() : true));
  useEffect(() => {
    if (!nav) return undefined;
    setFocused(nav.isFocused());
    const a = nav.addListener('focus', () => setFocused(true));
    const b = nav.addListener('blur', () => setFocused(false));
    return () => {
      a();
      b();
    };
  }, [nav]);
  return focused;
}

type LoopOpts = {
  enabled?: boolean;
  /** Nº de repetições (omisso: infinito). */
  iterations?: number;
  /** Valor em que a animação fica quando parada (reduzir movimento, ecrã sem foco). */
  rest?: number;
};

/**
 * Loop partilhado (sino, ponto a pulsar, skeleton, pulso do mapa): só corre se estiver ativo,
 * o utilizador não pediu menos movimento e o ecrã está visível.
 */
export function useLoop(value: Animated.Value, build: () => Animated.CompositeAnimation, { enabled = true, iterations = -1, rest = 0 }: LoopOpts = {}) {
  const reduced = useReducedMotion();
  const focused = useIsScreenFocused();
  const buildRef = useRef(build);
  buildRef.current = build;
  const on = enabled && !reduced && focused;
  useEffect(() => {
    if (!on) {
      value.setValue(rest);
      return undefined;
    }
    const loop = Animated.loop(buildRef.current(), { iterations });
    loop.start();
    return () => loop.stop();
  }, [on, value, iterations, rest]);
}

/** Pulso 0 ⇄ 1 (ida e volta) com a duração dada. */
export const pulseSequence = (v: Animated.Value, from: number, to: number, ms: number) =>
  Animated.sequence([Animated.timing(v, { toValue: to, duration: ms, useNativeDriver: true }), Animated.timing(v, { toValue: from, duration: ms, useNativeDriver: true })]);

/**
 * Valor animado que desliza do valor atual para o novo (em vez de voltar a zero).
 * `enterFrom` só conta no primeiro render (entrada). Não faz setState por frame; usar com props SVG/estilos animados.
 */
export function useTweenValue(target: number, { duration = 600, enterFrom }: { duration?: number; enterFrom?: number } = {}): Animated.Value {
  const reduced = useReducedMotion();
  const ref = useRef<Animated.Value | null>(null);
  if (!ref.current) ref.current = new Animated.Value(enterFrom ?? target);
  const v = ref.current;
  useEffect(() => {
    if (reduced || duration <= 0) {
      v.stopAnimation();
      v.setValue(target);
      return undefined;
    }
    const a = Animated.timing(v, { toValue: target, duration, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: false });
    a.start();
    return () => a.stop();
  }, [target, duration, reduced, v]);
  return v;
}
