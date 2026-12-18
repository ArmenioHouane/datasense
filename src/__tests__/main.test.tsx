import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { call, createAccount, drain, renderApp, resetDevice, seedHistory, signInAs, waitForText, D, H } from './helpers';

beforeEach(() => resetDevice());
afterEach(() => drain());

test('Início: pacote ativo do servidor, alerta de expiração, renovar com Desfazer', async () => {
  const a = await createAccount('Ana Langa');
  await seedHistory(a, { usage: true });
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Ana', 10000);
  await waitForText('Semanal 200');
  await waitForText('2,7'); // GB livres (saldo lido 2,7 GB)
  expect(screen.getByTestId('expiry-banner')).toBeTruthy();
  await waitForText('TikTok'); // consumo por app vindo do servidor
  fireEvent.press(screen.getByTestId('renew'));
  await waitForText('Pacote renovado');
  await waitForText('Semanal 200 renovado', 6000);
  let list = await call('GET', '/v1/records', a.token);
  expect(list.body.records.filter((r: { status: string }) => r.status === 'active')).toHaveLength(1);
  expect(list.body.records.filter((r: { status: string }) => r.status === 'replaced')).toHaveLength(1);
  fireEvent.press(screen.getByTestId('snackbar-action'));
  await waitForText('Registo anulado');
  list = await call('GET', '/v1/records', a.token);
  expect(list.body.records).toHaveLength(4);
  expect(list.body.records.filter((r: { status: string }) => r.status === 'replaced')).toHaveLength(0);
});

test('Pacotes: filtros, totais e estado vazio calculados com os dados do servidor', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('tab-Packages'));
  await waitFor(() => expect(screen.getByTestId('sum-spent')).toHaveTextContent('800 MZN'), { timeout: 8000 });
  fireEvent.press(screen.getByTestId('hf-loss'));
  await waitFor(() => expect(screen.getByTestId('sum-spent')).toHaveTextContent('600 MZN'));
  await waitForText('≈ 240 MZN perdidos');
  fireEvent.press(screen.getByTestId('hf-active'));
  await waitFor(() => expect(screen.getByTestId('sum-spent')).toHaveTextContent('200 MZN'));
});

test('Detalhe: conciliação do servidor, saldo colado da SMS, apagar registo', async () => {
  const a = await createAccount();
  const id = await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(await screen.findByTestId('pkg-card', {}, { timeout: 8000 }));
  await waitForText('Operadora (saldo lido)', 8000);
  await waitForText(/Último saldo: 2,70 GB · SMS da operadora/);
  await Clipboard.setStringAsync('Vodacom: Tem 1,5GB de dados validos ate 10/12/2026 23:59.');
  fireEvent.press(screen.getByTestId('paste-balance'));
  await waitForText('Saldo atualizado · conciliação recalculada', 8000);
  const r = await call('GET', `/v1/records/${id}`, a.token);
  expect(r.body.record.usedGb).toBe(5.005); // 6661 MB (6,505 GB) − 1,5 GB
  await waitForText(/Último saldo: 1,50 GB/);
  // Saldo manual inválido → erro do servidor
  await Clipboard.setStringAsync('sem saldo aqui');
  fireEvent.press(screen.getByTestId('paste-balance'));
  await waitForText('Saldo de dados restante');
  fireEvent.changeText(screen.getByTestId('manual-gb'), '40');
  fireEvent.press(screen.getByTestId('manual-save'));
  await waitForText(/maior do que o pacote/, 8000);
  fireEvent.changeText(screen.getByTestId('manual-gb'), '1');
  fireEvent.press(screen.getByTestId('manual-save'));
  await waitFor(async () => expect((await call('GET', `/v1/records/${id}`, a.token)).body.record.usedGb).toBe(5.505), { timeout: 8000 }); // 6,505 − 1,0
  // Apagar
  fireEvent.press(screen.getByTestId('delete-record'));
  fireEvent.press(await screen.findByTestId('delete-ok'));
  await waitForText('Registo apagado', 8000);
  expect((await call('GET', `/v1/records/${id}`, a.token)).status).toBe(404);
});

test('Registo pelo catálogo + leitor de SMS: hora deduzida da validade, conflito do servidor, substituir', async () => {
  const a = await createAccount();
  const activeId = await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  const exp = new Date(Date.now() + 6 * D);
  const pad = (n: number) => String(n).padStart(2, '0');
  await Clipboard.setStringAsync(`Vodacom: Ativaste o pacote Mensal 500 (16.2GB) por 500MT. Valido ate ${pad(exp.getDate())}/${pad(exp.getMonth() + 1)}/${exp.getFullYear()} ${pad(exp.getHours())}:${pad(exp.getMinutes())}.`);
  fireEvent.press(screen.getByTestId('fab'));
  await waitForText('Escolher pacote');
  fireEvent.press(await screen.findByTestId('paste', {}, { timeout: 8000 }));
  await waitForText('Encontrado no catálogo: Mensal 500', 8000);
  fireEvent.press(screen.getByTestId('scan-use'));
  await waitForText('INDICA A HORA', 6000);
  await waitForText(/Faltam (6 d|5 d 23 h)/); // validade com minutos: faltam ~6 dias
  fireEvent.press(screen.getByTestId('review'));
  await waitFor(() => expect(screen.getByTestId('conflict')).toBeTruthy(), { timeout: 8000 });
  fireEvent.press(screen.getByTestId('cf-subst'));
  fireEvent.press(screen.getByTestId('confirm'));
  await waitForText('Registado · anterior substituído', 10000);
  const list = await call('GET', '/v1/records', a.token);
  const m500 = list.body.records.find((r: { packageId: string }) => r.packageId === 'v-mensal500');
  expect(m500.source).toBe('sms');
  expect(Math.abs(m500.expiresAt - exp.getTime())).toBeLessThan(60_000);
  expect(list.body.records.find((r: { id: string }) => r.id === activeId).status).toBe('replaced');
});

test('Catálogo: operadoras, categorias, pesquisa e hora no futuro recusada', async () => {
  const a = await createAccount();
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('fab'));
  fireEvent.press(await screen.findByTestId('cop-tmcel', {}, { timeout: 8000 }));
  await waitForText('NetGiro Diário 20');
  await waitForText(/\+800 MB das 18h às 6h/); // bónus Happy Hour
  fireEvent.press(screen.getByTestId('cc-MaxControle'));
  await waitForText('MaxControle 260');
  await waitForText(/Pós-pago/);
  fireEvent.press(screen.getByTestId('cop-movitel'));
  await waitForText('Hora 5'); // Movitel: pacotes lidos do menu *155#
  fireEvent.press(screen.getByTestId('cop-vodacom'));
  fireEvent.press(screen.getByTestId('cc-Sociais'));
  await waitForText('WhatsApp & Facebook 10');
  await waitForText(/Só WhatsApp e Facebook/);
  fireEvent.press(screen.getByTestId('cop-vodacom'));
  fireEvent.press(screen.getByTestId('cc-Mensal'));
  await waitForText('Mensal 3000');
  fireEvent.changeText(screen.getByTestId('cat-search'), '6,5');
  await waitForText('1 pacote para “6,5”');
  fireEvent.press(screen.getByTestId('pk-v-semanal200'));
  fireEvent.press(screen.getByTestId('cat-next'));
  await waitForText('INDICA A HORA');
  fireEvent.press(screen.getByTestId('day-0'));
  fireEvent.press(screen.getByTestId('dial-h23'));
  fireEvent.press(screen.getByTestId('dial-m55'));
  if (new Date().getHours() < 23) {
    await waitForText('A hora não pode ser no futuro');
    fireEvent.press(screen.getByTestId('review'));
    expect(screen.queryByText('Confirmar registo')).toBeNull();
  }
  void H;
});

test('Consumo, detalhe da app e mapa de horas com as medições enviadas', async () => {
  const a = await createAccount();
  await seedHistory(a, { usage: true });
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('tab-Usage'));
  await waitForText('WhatsApp', 8000);
  const tik = screen.getByTestId('app-0');
  expect(within(tik).getByText('TikTok')).toBeTruthy();
  // Rede e tráfego estão no sheet «Filtros» (o período fica em destaque no topo).
  fireEvent.press(screen.getByTestId('filters-btn'));
  fireEvent.press(await screen.findByTestId('fg-background'));
  fireEvent.press(screen.getByTestId('filters-done'));
  await waitForText(/% de /);
  fireEvent.press(screen.getByTestId('filters-btn'));
  fireEvent.press(await screen.findByTestId('fg-all'));
  fireEvent.press(screen.getByTestId('filters-done'));
  fireEvent.press(screen.getByTestId('app-0'));
  await waitForText('Dados em 2.º plano', 8000);
  await waitForText(/% desta app/);
  fireEvent.press(screen.getByTestId('back'));
  fireEvent.press(await screen.findByTestId('behav'));
  await waitForText('Toca numa célula para ver o detalhe da hora.', 8000);
  const hm = screen.getByLabelText('Mapa de horas: consumo por dia e hora');
  fireEvent(hm, 'layout', { nativeEvent: { layout: { width: 340, height: 200, x: 0, y: 0 } } });
  const day = (new Date(Date.now() - 2 * H).getDay() + 6) % 7;
  const hour = new Date(Date.now() - 2 * H).getHours();
  const names = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
  fireEvent.press(await screen.findByLabelText(`${names[day]} ${hour}h`));
  await waitForText(`${names[day]} · ${hour}:00–${hour + 1}:00`);
  await waitForText('36 MB · Total'); // 28 + 8 MB nessa hora
  fireEvent.press(screen.getByTestId('hmm-TikTok'));
  await waitForText('Toca numa célula para ver o detalhe da hora.');
});

test('Insights, pacote ideal e Perguntar respondem com os dados da conta', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('tab-Insights'));
  await waitForText('Estás a pagar por dados que não usas', 8000);
  await waitForText(/expiram em \d+ h/);
  fireEvent.press(screen.getByTestId('ideal'));
  await waitFor(() => expect(screen.getByTestId('ideal-result')).toBeTruthy(), { timeout: 8000 });
  expect(screen.getByTestId('ideal-result')).toHaveTextContent(/Poupas ~\d+ MZN\/mês/);
  fireEvent.press(screen.getByTestId('ideal-close'));
  fireEvent.press(screen.getByTestId('tab-Ask'));
  fireEvent.changeText(await screen.findByTestId('ask-input'), 'Pacotes expirados');
  fireEvent.press(screen.getByTestId('send'));
  await waitForText(/Deixaste expirar/, 8000);
  expect(screen.getByTestId('answer-calc')).toHaveTextContent('2,60 + 2,60 + 2,60 = 7,80 GB');
});
