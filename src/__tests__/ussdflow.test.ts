import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activationOutcome, categoryRegex, packageScore, parseMenu, runUssdGoal, type UssdIO, type UssdScreenLike } from '../native/ussdFlow';

/** Operadora simulada: cada ecrã diz que resposta leva a que ecrã. */
type Node = { text: string; hasInput?: boolean; next?: Record<string, string> };
function fakeOperator(nodes: Record<string, Node>, root = 'root') {
  const sent: string[] = [];
  let cur = root;
  const view = (id: string): UssdScreenLike => ({ text: nodes[id]!.text, hasInput: nodes[id]!.hasInput ?? !!nodes[id]!.next, buttons: [] });
  const io: UssdIO = {
    start: async () => view((cur = root)),
    reply: async (t) => {
      sent.push(t);
      const to = nodes[cur]!.next?.[t];
      if (!to) throw new Error('Opção inválida');
      return view((cur = to));
    },
  };
  return { io, sent };
}

const VODACOM_BALANCE: Record<string, Node> = {
  root: { text: 'Vodacom\n1. Conta\n2. Voz\n3. SMS\n5. Internet', next: { '5': 'net' } },
  net: { text: 'Internet\n1. Comprar pacote\n2. Consultar saldo', next: { '2': 'saldo' } },
  saldo: { text: 'Saldo de dados: 1,5GB validos ate 10/12/2026 23:59. Bonus 512MB.' },
};

test('saldo: navega Internet › Saldo pelos rótulos e lê o resultado', async () => {
  const { io, sent } = fakeOperator(VODACOM_BALANCE);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'balance' } });
  assert.equal(r.status, 'done');
  assert.deepEqual(sent, ['5', '2']);
  assert.equal(r.balance?.gb, 2);
  assert.equal(r.trail.length, 3);
});

test('saldo: ordem diferente dos menus não importa (por rótulo, não por número)', async () => {
  const { io, sent } = fakeOperator({
    root: { text: '1. Internet\n2. Voz', next: { '1': 'net' } },
    net: { text: '1. Saldo\n2. Comprar', next: { '1': 'saldo' } },
    saldo: { text: 'Tem 800MB' },
  });
  const r = await runUssdGoal({ io, operator: 'movitel', goal: { kind: 'balance' } });
  assert.deepEqual(sent, ['1', '1']);
  assert.equal(r.balance?.gb, 0.781);
});

test('saldo: sem rótulo, usa o número habitual do menu (Tmcel › 2)', async () => {
  const { io, sent } = fakeOperator({
    root: { text: '1. Voz\n2. Dados e Giga\n3. SMS', next: { '2': 'n' } },
    n: { text: '1. Consulta\n2. Outro', next: { '1': 's' } },
    s: { text: 'Saldo: 3GB' },
  });
  const r = await runUssdGoal({ io, operator: 'tmcel', goal: { kind: 'balance' } });
  assert.equal(r.status, 'done');
  assert.equal(sent[0], '2');
  assert.equal(r.balance?.gb, 3);
});

const PKG = { name: 'Diário 20', priceMzn: 20, volumeMb: 680, category: 'Diário', validityDays: 1 };
const ACTIVATE: Record<string, Node> = {
  root: { text: '1. Conta\n5. Internet', next: { '5': 'net' } },
  net: { text: '1. Diário\n2. Semanal\n3. Mensal', next: { '1': 'dia' } },
  dia: { text: '1. 5MT 170MB\n2. 20MT 680MB\n3. 50MT 2GB', next: { '2': 'conf', '1': 'conf' } },
  conf: { text: 'Confirma a compra de 680MB por 20MT?\n1. Sim\n2. Não', next: { '1': 'ok', '2': 'no' } },
  ok: { text: 'Pacote ativado com sucesso. 680MB validos por 1 dia.' },
  no: { text: 'Operação cancelada.' },
};

test('ativar: valida → categoria → pacote certo → só confirma com o utilizador', async () => {
  const { io, sent } = fakeOperator(ACTIVATE);
  const asked: string[] = [];
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG }, confirm: async (t) => (asked.push(t), true) });
  assert.deepEqual(sent, ['5', '1', '2', '1']); // Internet, Diário, 20MT 680MB, Sim
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /Confirma a compra/);
  assert.equal(r.status, 'done');
  assert.equal(r.outcome, 'success');
});

test('ativar: sem callback de confirmação NUNCA confirma a compra', async () => {
  const { io, sent } = fakeOperator(ACTIVATE);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG } });
  assert.equal(r.status, 'stuck');
  assert.deepEqual(sent, ['5', '1', '2']); // pára no ecrã de confirmação
});

test('ativar: o utilizador recusa → cancelado e nada mais é enviado', async () => {
  const { io, sent } = fakeOperator(ACTIVATE);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG }, confirm: async () => false });
  assert.equal(r.status, 'cancelled');
  assert.deepEqual(sent, ['5', '1', '2']);
});

test('ativar: falha da operadora (saldo insuficiente) não é sucesso', async () => {
  const nodes = { ...ACTIVATE, ok: { text: 'Saldo insuficiente para ativar o pacote.' } };
  const { io } = fakeOperator(nodes);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG }, confirm: async () => true });
  assert.equal(r.status, 'done');
  assert.equal(r.outcome, 'failed');
});

test('ativar: empate entre pacotes não é adivinhado', async () => {
  const nodes = { ...ACTIVATE, dia: { text: '1. 20MT 680MB\n2. 20MT 680MB', next: { '1': 'conf', '2': 'conf' } } };
  const { io, sent } = fakeOperator(nodes);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG }, confirm: async () => true });
  assert.equal(r.status, 'stuck');
  assert.deepEqual(sent, ['5', '1']);
});

test('menu desconhecido: pára; com a IA avança, mas só com opções que existem', async () => {
  const nodes: Record<string, Node> = {
    root: { text: '1. Alpha\n2. Beta\n3. Gama', next: { '3': 'fim' } },
    fim: { text: 'Tem 1GB de dados' },
  };
  const a = fakeOperator(nodes);
  assert.equal((await runUssdGoal({ io: a.io, operator: 'vodacom', goal: { kind: 'balance' } })).status, 'stuck');
  const b = fakeOperator(nodes);
  const r = await runUssdGoal({ io: b.io, operator: 'vodacom', goal: { kind: 'balance' }, chooser: async () => '3' });
  assert.equal(r.status, 'done');
  assert.equal(r.balance?.gb, 1);
  const c = fakeOperator(nodes);
  const bad = await runUssdGoal({ io: c.io, operator: 'vodacom', goal: { kind: 'balance' }, chooser: async () => '99' });
  assert.equal(bad.status, 'stuck');
  assert.deepEqual(c.sent, []);
});

test('a IA nunca confirma uma compra (o «Sim» só sai pelo utilizador)', async () => {
  const { io, sent } = fakeOperator(ACTIVATE);
  const r = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'activate', pkg: PKG }, chooser: async () => '1' });
  assert.equal(r.status, 'stuck');
  assert.equal(sent.at(-1), '2');
});

test('erros da operadora e repetições não prendem o motor', async () => {
  const io: UssdIO = { start: async () => { throw new Error('A operadora não respondeu a tempo'); }, reply: async () => { throw new Error('x'); } };
  const e = await runUssdGoal({ io, operator: 'vodacom', goal: { kind: 'balance' } });
  assert.equal(e.status, 'error');
  assert.match(e.error!, /não respondeu/);
  // ecrã que se repete
  const loop: UssdIO = { start: async () => ({ text: '1. Internet\n2. Voz', hasInput: true, buttons: [] }), reply: async () => ({ text: '1. Internet\n2. Voz', hasInput: true, buttons: [] }) };
  const l = await runUssdGoal({ io: loop, operator: 'vodacom', goal: { kind: 'balance' } });
  assert.equal(l.status, 'stuck');
  // cancelado pelo sinal
  const ac = new AbortController();
  ac.abort();
  assert.equal((await runUssdGoal({ io: fakeOperator(VODACOM_BALANCE).io, operator: 'vodacom', goal: { kind: 'balance' }, signal: ac.signal })).status, 'cancelled');
});

test('parseMenu: linhas, separadores variados e menu numa só linha', () => {
  assert.deepEqual(parseMenu('Escolha:\n1. Internet\n2) Voz\n3 - SMS\n4: Ajuda').map((o) => o.key), ['1', '2', '3', '4']);
  assert.deepEqual(parseMenu('1.Diario 2.Semanal 3.Mensal').map((o) => o.label), ['Diario', 'Semanal', 'Mensal']);
  assert.deepEqual(parseMenu('1. 20MT 680MB\n2. 50MT 2GB').map((o) => o.label), ['20MT 680MB', '50MT 2GB']);
  assert.deepEqual(parseMenu('Introduza o numero'), []);
});

test('pacote e categoria: pontuação por preço, volume e nome', () => {
  assert.ok(packageScore('20MT 680MB', PKG) >= 4);
  assert.equal(packageScore('5MT 170MB', PKG), 0);
  assert.ok(packageScore('Diario 20', PKG) >= 2);
  assert.ok(categoryRegex(PKG)!.test('diario'));
  assert.ok(categoryRegex({ name: 'x', priceMzn: 1, volumeMb: 1, validityDays: 30 })!.test('mensal'));
  assert.equal(categoryRegex({ name: 'x', priceMzn: 1, volumeMb: 1 }), null);
  assert.equal(activationOutcome('Parabens! Pacote ativado'), 'success');
  assert.equal(activationOutcome('Pedido recebido'), 'unknown');
});
