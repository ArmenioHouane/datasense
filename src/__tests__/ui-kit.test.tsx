import React from 'react';
import { Platform, Vibration } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { BarChart, Donut, HOUR_AXIS, HOUR_TICKS, LinearProgress, TrendChart, WavyRing } from '@/components';
import { appStyle } from '@/data/apps';
import { haptics, setHapticsEnabled } from '@/utils/haptics';
import { normalizeLayout, useHomeLayout } from '@/utils/homeLayout';

const wrap = (ui: React.ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>);
const layout = (node: ReturnType<typeof screen.getByLabelText>, width: number) => fireEvent(node, 'layout', { nativeEvent: { layout: { width, height: 100, x: 0, y: 0 } } });

test('Donut: resumo acessível com nome e percentagem de cada segmento', () => {
  wrap(<Donut values={[75, 25]} colors={['primary', 'tertiary']} labels={['TikTok', 'WhatsApp']} />);
  expect(screen.getByLabelText('Gráfico circular: TikTok 75%, WhatsApp 25%')).toBeTruthy();
});

test('Donut: segmentos minúsculos não rebentam e o total vazio mostra o anel neutro', () => {
  wrap(<Donut values={[99.5, 0.3, 0.2]} colors={['primary', 'tertiary', 'error']} labels={['A', 'B', 'C']} />);
  expect(screen.getByLabelText(/Gráfico circular: A 100%/)).toBeTruthy();
  screen.unmount();
  wrap(<Donut values={[0, 0]} colors={['primary', 'tertiary']} />);
  expect(screen.getByLabelText('Gráfico circular sem dados')).toBeTruthy();
});

test('BarChart: resumo acessível, rótulos do eixo por hora e mudança do nº de barras', () => {
  const hours = Array.from({ length: 24 }, (_, i) => (i === 13 ? 9 : 1));
  const { rerender } = wrap(<BarChart values={hours} labels={HOUR_AXIS.labels} labelAt={HOUR_AXIS.at} tooltipLabels={HOUR_TICKS} format={(v) => `${v} MB`} />);
  const chart = screen.getByLabelText('Gráfico de barras com 24 valores. Máximo: 9 MB em 13h');
  expect(chart).toBeTruthy();
  // Sem layout os rótulos absolutos ainda não existem; depois do layout aparecem os cinco.
  expect(screen.queryByText('12h')).toBeNull();
  const row = chart.children[0] as unknown as ReturnType<typeof screen.getByLabelText>;
  layout(row, 240);
  for (const l of HOUR_AXIS.labels) expect(screen.getByText(l)).toBeTruthy();
  rerender(
    <ThemeProvider>
      <BarChart values={[1, 2, 3]} />
    </ThemeProvider>,
  );
  expect(screen.getByLabelText(/Gráfico de barras com 3 valores/)).toBeTruthy();
});

test('TrendChart: resumo com o pico e a projeção', () => {
  wrap(<TrendChart values={[100, 300, 200]} labels={['1/12', '2/12', '3/12']} format={(v) => `${v} MB`} projection={{ days: 3, perDay: 250, label: 'Acaba em ~3 dias' }} />);
  expect(screen.getByLabelText('Gráfico de linha com 3 dias. Máximo 300 MB em 2/12. Acaba em ~3 dias.')).toBeTruthy();
  expect(screen.getByText('Acaba em ~3 dias')).toBeTruthy();
});

test('WavyRing e LinearProgress expõem o valor e aceitam 0 %, 98 % e 100 %', () => {
  wrap(
    <>
      <WavyRing percent={0} size={80} />
      <WavyRing percent={98} size={80} />
      <LinearProgress percent={98} />
      <LinearProgress percent={100} wavy />
    </>,
  );
  const bars = screen.getAllByRole('progressbar');
  expect(bars).toHaveLength(4);
  expect(bars[1]!.props.accessibilityValue.now).toBe(98);
});

test('appStyle: em tema escuro o gráfico usa tons claros e o fundo do ícone mantém-se', () => {
  const light = appStyle('x.y.z', 0);
  const dark = appStyle('x.y.z', 0, true);
  expect(dark.bg).toBe(light.bg);
  expect(dark.chart).not.toBe(light.chart);
  expect(appStyle('com.whatsapp', 0, true).chart).toBe(appStyle('com.whatsapp', 0).chart);
});

test('Início personalizável: normaliza o guardado, reordena, esconde e repõe', () => {
  expect(normalizeLayout(null).order[0]).toBe('topApps'); // Top apps logo a seguir ao anel
  const n = normalizeLayout({ order: ['month', 'lixo', 'month', 'total'], hidden: ['pace', 'x'] });
  expect(n.order.slice(0, 2)).toEqual(['month', 'total']);
  expect(new Set(n.order).size).toBe(5);
  expect(n.hidden).toEqual(['pace']);
  const s = useHomeLayout.getState();
  s.reset();
  s.move('topApps', 1);
  expect(useHomeLayout.getState().order.slice(0, 2)).toEqual(['pace', 'topApps']);
  s.move('pace', -1); // já é o primeiro: não faz nada
  expect(useHomeLayout.getState().order[0]).toBe('pace');
  s.toggle('insights');
  expect(useHomeLayout.getState().hidden).toEqual(['insights']);
  s.reset();
  expect(useHomeLayout.getState().hidden).toEqual([]);
});

test('Háptica: respeita a definição «Vibração» e nunca lança', async () => {
  const spy = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
  const os = Platform.OS;
  (Platform as { OS: string }).OS = 'android';
  try {
    await setHapticsEnabled(true);
    haptics.tap();
    haptics.success();
    haptics.warning();
    expect(spy).toHaveBeenCalledTimes(3);
    await setHapticsEnabled(false);
    haptics.tap();
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockImplementation(() => {
      throw new Error('sem vibrador');
    });
    await setHapticsEnabled(true);
    expect(() => haptics.tap()).not.toThrow();
  } finally {
    (Platform as { OS: string }).OS = os;
    spy.mockRestore();
    await setHapticsEnabled(true);
  }
});
