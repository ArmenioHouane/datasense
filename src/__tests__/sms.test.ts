/**
 * Interpretação de SMS das operadoras.
 *
 * As mensagens abaixo são formatos plausíveis (variações de redação, maiúsculas, acentos,
 * “activ/ativ”, MB com milhares, datas com e sem ano, inglês) — não cópias de SMS reais.
 * O objetivo é garantir que o leitor depende de palavras-chave e do catálogo, não de um formato fixo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import CATALOG from './fixtures/catalog.json';
import type { DataPackage, Operator, PackageRecord } from '../api/types';
import { buildDetections, smsKey } from '../sms/detect';
import { safeSender, sanitizeSms } from '../sms/sanitize';
import { analyzeSms, extractCharged, extractVolumes, extractValidUntil, isOperatorShapedSender, looksLikeOperatorSms, norm, type SmsInput } from '../sms/parse';

const cat = CATALOG as unknown as { packages: DataPackage[]; operators: Operator[] };
const T = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const NOW = T(2026, 12, 10, 20, 41);
const a = (body: string, sender: string | null = null, date: number | null = NOW) => analyzeSms({ body, sender, date } as SmsInput, cat, { now: NOW });

test('normalização: acentos, “activ”, espaços', () => {
  assert.equal(norm('Pacote  ACTIVADO com Sucesso — Diário'), 'pacote ativado com sucesso — diario');
});

test('volumes: decimais, vírgula, milhares, kb, bónus', () => {
  const mbs = (s: string) => extractVolumes(s).map((v) => Math.round(v.mb));
  assert.deepEqual(mbs('6.5GB'), [6656]);
  assert.deepEqual(mbs('6,50 GB'), [6656]);
  assert.deepEqual(mbs('16 589 MB'), [16589]);
  assert.deepEqual(mbs('1.536MB'), [1536]);
  assert.deepEqual(mbs('16589MB e 1.63 GB'), [16589, 1669]);
  assert.deepEqual(mbs('800 Mb'), [800]);
  const b = extractVolumes('Recebeste 800MB + 800MB de bónus (18h-6h)');
  assert.deepEqual(b.map((v) => v.bonus), [false, true]);
});

test('volumes em bytes, KB e extenso', () => {
  const mbs = (s: string) => extractVolumes(s).map((v) => v.mb);
  assert.deepEqual(mbs('Restam 1073741824 bytes'), [1024]);
  assert.deepEqual(mbs('Restam 1.073.741.824 bytes'), [1024]);
  assert.deepEqual(mbs('Saldo: 536 870 912 Bytes'), [512]);
  assert.deepEqual(mbs('Tem 512 KB'), [0.5]);
  assert.deepEqual(mbs('Tem 2048 kbytes'), [2]);
  assert.deepEqual(mbs('Tem 300 megabytes e 1 gigabyte'), [300, 1024]);
  assert.deepEqual(mbs('Tem 3 MBytes'), [3]);
});

test('validade: data completa, sem ano, “às 23h59”, hoje/amanhã', () => {
  assert.equal(extractValidUntil(norm('válido até 17/12/2026 23:59'), NOW)!.at, T(2026, 12, 17, 23, 59));
  assert.equal(extractValidUntil(norm('Expira a 17-12 às 23h59'), NOW)!.at, T(2026, 12, 17, 23, 59));
  assert.equal(extractValidUntil(norm('validos ate 05/01'), T(2026, 12, 30, 10))!.at, T(2027, 1, 5, 23, 59), 'passagem de ano');
  assert.equal(extractValidUntil(norm('válido até amanhã às 20:41'), NOW)!.at, T(2026, 12, 11, 20, 41));
});

/* -------- Vodacom -------- */

test('Vodacom: nome do pacote + validade → pacote e hora de ativação exatos', () => {
  const r = a('Caro cliente, o pacote Semanal 200 foi activado com sucesso. Tem 6.5GB válidos até 17/12/2026 20:41. Vodacom', 'Vodacom');
  assert.equal(r.kind, 'activation');
  assert.equal(r.packageId, 'v-semanal200');
  assert.equal(r.matchedBy, 'name');
  assert.equal(r.operator, 'vodacom');
  assert.equal(r.validUntil, T(2026, 12, 17, 20, 41));
  assert.equal(r.activatedAt, T(2026, 12, 10, 20, 41));
  assert.deepEqual(r.fields.map((f) => f.field), ['Pacote', 'Volume', 'Expira']);
});

test('Vodacom: variações de redação e formato', () => {
  const cases: [string, string, string | null][] = [
    ['Compraste Diário 20: 680MB por 20MT, válido 1 dia. Obrigado por escolheres a Vodacom', 'v-diario20', 'VODACOM'],
    ['PACOTE SEMANAL200 ACTIVADO COM SUCESSO. 6,50GB', 'v-semanal200', 'VM'],
    ['O pacote Infinito 100 foi activado. 1946MB sem validade.', 'v-infinito100', 'Vodacom'],
    ['Pacote Hora 5 ativado: 175MB válidos por 6 horas.', 'v-hora5', 'Vodacom'],
    ['Mensal 1000 activado: 32.50GB válidos por 30 dias.', 'v-mensal1000', 'Vodacom'],
    ['Mensal 100 activado: 3GB válidos por 30 dias.', 'v-mensal100', 'Vodacom'],
    ['Subscreveste a oferta WhatsApp & Facebook 10. Tens 333MB para WhatsApp e Facebook válidos até 11/12 20:41.', 'v-whatsappfacebook10', 'Vodacom'],
    ['WhatsApp e Facebook 5 activado com sucesso: 172MB.', 'v-whatsappfacebook5', 'Vodacom'],
    ['WFTTI+ 20 activado. 614MB válidos 7 dias para WhatsApp, Facebook, X, TikTok e Instagram.', 'v-wftti20', 'Vodacom'],
    ['YouTube 10 ativado com sucesso! 345MB para o YouTube durante 1 dia.', 'v-youtube10', 'Vodacom'],
  ];
  for (const [body, id, sender] of cases) {
    const r = a(body, sender);
    assert.equal(r.kind, 'activation', body);
    assert.equal(r.packageId, id, `${body} → ${r.reasons.join('; ')}`);
  }
});

test('Vodacom: sem nome do pacote → preço + volume + validade', () => {
  const cases: [string, string][] = [
    ['Activaste com sucesso 1.63GB por 50MT válidos por 24h.', 'v-diario50'],
    ['Activaste o pacote de 16 589 MB por 500MT, válido 30 dias.', 'v-mensal500'],
    ['Sucesso! Recebeste 3.20GB por 100MT, validade 7 dias.', 'v-semanal100'],
    ['Activaste 172MB para WhatsApp por 5MT, válido 1 dia.', 'v-whatsapp5'],
    ['Activaste 172MB por 5MT para usar no WFTTI durante 1 dia.', 'v-wftti5'],
    ['You have successfully subscribed: 680MB valid for 1 day.', 'v-diario20'],
  ];
  for (const [body, id] of cases) {
    const r = a(body, 'Vodacom');
    assert.equal(r.packageId, id, `${body} → ${r.reasons.join('; ')}`);
    assert.equal(r.matchedBy, 'attributes');
  }
});

test('ambíguo: mostra as opções em vez de adivinhar', () => {
  const r = a('Activaste 172MB por 5MT com sucesso, válido 1 dia.', 'Vodacom');
  assert.equal(r.kind, 'activation');
  assert.equal(r.packageId, null);
  assert.ok(r.candidates.length >= 2, r.reasons.join('; '));
});

/* -------- Tmcel NetGiro -------- */

test('Tmcel NetGiro: nome, bónus noturno, atributos', () => {
  const r = a('NetGiro: Compra efectuada com sucesso. Recebeste 800MB + 800MB bónus (18h-6h). Válido até 11/12/2026 20:41.', 'Tmcel');
  assert.equal(r.kind, 'activation');
  assert.equal(r.packageId, 't-netgirodiario20', r.reasons.join('; '));
  assert.equal(r.bonusMb, 800);
  assert.equal(r.activatedAt, T(2026, 12, 10, 20, 41));

  const r2 = a('Parabens! Adquiriu o pacote NetGiro de 100MT: 3800MB validos por 7 dias.', 'tmcel');
  assert.equal(r2.packageId, 't-netgirosemanal100', r2.reasons.join('; '));

  const r3 = a('Adquiriu NetGiro Sem Validade 50: 1600MB que nao expiram.', 'Tmcel');
  assert.equal(r3.packageId, 't-netgirosemvalidade50');

  const r4 = a('Pacote NetGiro Mensal 1000 ativado. 37888MB validos 30 dias.', 'mcel');
  assert.equal(r4.packageId, 't-netgiromensal1000');
});

test('o remetente decide a operadora (Diário 20 Vodacom ≠ NetGiro Diário 20)', () => {
  assert.equal(a('Compraste o pacote diario de 20MT: 680MB por 1 dia.', 'Vodacom').packageId, 'v-diario20');
  assert.equal(a('Compraste o pacote diario de 20MT: 800MB por 1 dia.', 'Tmcel').packageId, 't-netgirodiario20');
});

/* -------- saldo, expiração, falhas, publicidade, dinheiro -------- */

test('SMS de saldo: volume restante (sem contar o crédito em MT nem o bónus)', () => {
  const r = a('Saldo de dados: 2.70GB válido até 17/12/2026 23:59. Saldo: 15MT', 'Vodacom');
  assert.equal(r.kind, 'balance');
  assert.equal(Math.round(r.remainingMb!), 2765);
  assert.equal(r.priceMt, null);

  const t = a('NetGiro: O seu saldo e 1.2GB. Bonus noturno: 300MB. Validade 12/12/2026 23:59', 'Tmcel');
  assert.equal(t.kind, 'balance');
  assert.equal(Math.round(t.remainingMb!), 1229);

  const e = a('O teu pacote Semanal 200 expira hoje às 23:59. Restam 500MB.', 'Vodacom');
  assert.equal(e.kind, 'balance');
  assert.equal(e.remainingMb, 500);
  assert.equal(e.packageId, 'v-semanal200', 'identifica o pacote do saldo');
});

test('não regista: falhas, avisos, publicidade, M-Pesa, mensagens pessoais', () => {
  assert.equal(a('Saldo insuficiente para activar o pacote Diário 20. Carregue e tente novamente.', 'Vodacom').kind, 'failure');
  assert.equal(a('Nao foi possivel activar o pacote Semanal 200: 6.5GB. Tenta mais tarde.', 'Vodacom').kind, 'failure');
  assert.equal(a('O teu pacote de internet expira amanhã. Renova com *111#', 'Vodacom').kind, 'expiry');
  assert.equal(a('Aproveita! Semanal 200: 6.5GB por 200MT. Marca *111# opção 5.', 'Vodacom').kind, 'other');
  assert.equal(a('Confirmado ABC123. Transferiste 200.00MT para 841234567 - JOAO. M-Pesa', 'M-PESA').kind, 'other');
  assert.equal(a('O teu código de verificação é 482913', 'Vodacom').kind, 'other');
  assert.equal(looksLikeOperatorSms({ body: 'Tens 2GB para me passar?', sender: '+258841234567' }, cat.operators), false);
  assert.equal(looksLikeOperatorSms({ body: 'Pacote Semanal 200 ativado: 6.5GB', sender: 'VODACOM' }, cat.operators), true);
  assert.equal(looksLikeOperatorSms({ body: 'Recebeste 800MB NetGiro', sender: 'Tmcel' }, cat.operators), true);
});

test('privacidade: só remetentes de operadora (nome ou código curto); pessoas e sem remetente nunca', () => {
  const ops = cat.operators;
  // números de telemóvel normais, em qualquer formato, mesmo com texto «de operadora»
  for (const s of ['+258841234567', '841234567', '258821234567', '+258 84 123 4567', '00258861234567']) {
    assert.equal(looksLikeOperatorSms({ body: 'Pacote Semanal 200 ativado: 6.5GB. Saldo de dados 2GB', sender: s }, ops), false, s);
  }
  assert.equal(looksLikeOperatorSms({ body: 'Pacote ativado: 6.5GB', sender: null }, ops), false);
  assert.equal(looksLikeOperatorSms({ body: 'Pacote ativado: 6.5GB', sender: '' }, ops), false);
  // sem o remetente na lista, o antigo fallback por palavras-chave já não chega: exige remetente com forma de operadora
  assert.equal(looksLikeOperatorSms({ body: 'O teu pacote de dados: 2GB', sender: 'ZZ-Promo' }, ops), true);
  assert.equal(looksLikeOperatorSms({ body: 'Olá, quando passas aí? 2GB de fotos', sender: 'ZZ-Promo' }, ops), false);
  assert.equal(looksLikeOperatorSms({ body: 'Saldo de dados 1GB', sender: 'a@b.com' }, ops), false);
  // códigos curtos conhecidos e desconhecidos
  assert.equal(looksLikeOperatorSms({ body: 'Saldo: 1GB', sender: '111' }, ops), true);
  assert.equal(isOperatorShapedSender('84100'), true);
  assert.equal(isOperatorShapedSender('Vodacom'), true);
  assert.equal(isOperatorShapedSender('+258841234567'), false);
  assert.equal(isOperatorShapedSender('1234567890'), false);
});

test('custo pelas SMS: «debitado/cobrado/custo/pagaste» → chargedMt, só de remetente de operadora', () => {
  assert.equal(extractCharged('Foi debitado o valor de 20,00MT do seu saldo.'), 20);
  assert.equal(extractCharged('Cobrado 45 MT pelo pacote.'), 45);
  assert.equal(extractCharged('Custo: 100MT. Valido 7 dias.'), 100);
  assert.equal(extractCharged('Pagaste 50MT pelo Diario 50'), 50);
  assert.equal(extractCharged('Pagamento de 200 MT efetuado'), 200);
  assert.equal(extractCharged('Pacote ativado. Saldo: 15MT'), null, 'saldo de crédito não é custo');
  assert.equal(extractCharged('Foi debitado. Saldo: 15MT'), null, 'a frase seguinte não conta');
  assert.equal(extractCharged('Debitado do saldo restante de 15MT'), null);
  const v = a('Pacote Diário 20 ativado com sucesso. Foi debitado 18MT do seu saldo. Tem 680MB válidos por 1 dia.', 'Vodacom');
  assert.equal(v.kind, 'activation');
  assert.equal(v.chargedMt, 18);
  assert.equal(a('Pacote Diário 20 ativado com sucesso. Foi debitado 18MT. 680MB 1 dia.', 'ZZ-Promo').chargedMt, null, 'remetente desconhecido');
  assert.equal(a('Saldo de dados: 2.70GB. Debitado 5MT', 'Vodacom').chargedMt, null, 'só ativações');
});

test('hora de ativação: SMS colada (sem data) usa a validade; com data incoerente usa a data da SMS', () => {
  const pasted = analyzeSms({ body: 'Semanal 200 activado. 6.5GB válidos até 17/12/2026 23:59.' }, cat, { now: NOW });
  assert.equal(pasted.activatedAt, T(2026, 12, 10, 23, 59) > NOW ? NOW : T(2026, 12, 10, 23, 59));
  const late = a('Semanal 200 activado. 6.5GB válidos até 20/12/2026 23:59.', 'Vodacom', T(2026, 12, 9, 8, 0));
  assert.equal(late.activatedAt, T(2026, 12, 9, 8, 0));
});

test('pacotes retirados ou de outra operadora nunca são escolhidos', () => {
  const r = a('Ilimitado 200 ativado: 5GB por 200MT, 7 dias.', 'Tmcel');
  assert.notEqual(r.packageId, 't-ilimitado200');
  const m = a('Movitel: Pacote M500 ativado. 6GB válidos por 30 dias.', 'Movitel');
  assert.equal(m.operator, 'movitel');
  // Sem nome conhecido, só pode casar por atributos e sempre com um pacote vendável da própria Movitel.
  assert.ok(m.packageId === null || m.packageId.startsWith('m-'), 'nunca de outra operadora');
  if (m.packageId) assert.equal(m.matchedBy, 'attributes');
});

test('Movitel: o remetente decide a operadora quando o pacote existe em mais do que uma', () => {
  // «Diário 20 · 680 MB · 1 dia» existe na Vodacom e na Movitel (tabela do *155#).
  const r = a('Pacote Diário 20 ativado com sucesso. 680MB válidos 1 dia.', 'Movitel');
  assert.equal(r.operator, 'movitel');
  assert.equal(r.packageId, 'm-diario20');
  const h = a('Hora 5 ativado: 175MB válidos por 6 horas.', 'Movitel');
  assert.equal(h.packageId, 'm-hora5');
});

/* -------- deteção na caixa de entrada -------- */


const rec = (over: Partial<PackageRecord>): PackageRecord => ({
  id: 'r1', packageId: 'v-semanal200', activatedAt: T(2026, 12, 8, 10), usedGb: 1, source: 'catalog', replacedBy: null, createdAt: 0, updatedAt: 0,
  expiresAt: T(2026, 12, 15, 10), status: 'active', freeGb: 5.5, lostGb: 0, lostMzn: 0, costPerUsedGb: null, ...over,
});

test('caixa de entrada: ativações por registar, saldos por atualizar, ignorando o resto', () => {
  const inbox = [
    { id: 1, sender: 'Vodacom', body: 'Pacote Diário 20 activado com sucesso. 680MB válidos 1 dia.', date: T(2026, 12, 10, 9, 0) },
    { id: 2, sender: 'Vodacom', body: 'Bem-vindo! Pacote Diário 20 activado com sucesso: 680MB.', date: T(2026, 12, 10, 9, 1) }, // 2.ª SMS da mesma ativação
    { id: 3, sender: 'Vodacom', body: 'Saldo de dados: 2.70GB. Saldo: 15MT', date: T(2026, 12, 10, 12, 0) },
    { id: 4, sender: 'Vodacom', body: 'Saldo de dados: 3.10GB.', date: T(2026, 12, 10, 11, 0) }, // mais antiga → ignorada
    { id: 5, sender: 'Vodacom', body: 'Pacote Semanal 200 activado com sucesso. 6.5GB', date: T(2026, 12, 8, 10, 5) }, // já registado (r1)
    { id: 6, sender: '+258841234567', body: 'manda 1GB pf', date: T(2026, 12, 10, 13) },
    { id: 7, sender: 'M-PESA', body: 'Confirmado. Transferiste 200.00MT. M-Pesa', date: T(2026, 12, 10, 14) },
    { id: 8, sender: 'Vodacom', body: 'Pacote Diário 10 activado. 340MB', date: T(2026, 10, 1, 10) }, // > 30 dias
    { id: 9, sender: 'Vodacom', body: 'Saldo insuficiente para activar o Semanal 100.', date: T(2026, 12, 10, 15) },
  ];
  const d = buildDetections(inbox, cat, [rec({})], { handled: new Set(), operator: 'vodacom', now: NOW });
  assert.deepEqual(d.map((x) => [x.kind, x.packageId, x.sms.id]), [
    ['balance', 'v-semanal200', 3],
    ['activation', 'v-diario20', 1],
  ]);
  assert.equal(d[0]!.recordId, 'r1');
  assert.equal(d[0]!.remainingGb, 2.7);
  assert.equal(d[1]!.activatedAt, T(2026, 12, 10, 9, 0));
  // Tratadas não voltam a aparecer
  const again = buildDetections(inbox, cat, [rec({})], { handled: new Set([smsKey(inbox[0]!), smsKey(inbox[2]!)]), operator: 'vodacom', now: NOW });
  assert.deepEqual(again.map((x) => x.sms.id), [2], 'a 2.ª SMS só aparece se a 1.ª foi ignorada e não registada');
  // Depois de registar, desaparece mesmo sem marcar como tratada
  const after = buildDetections(inbox, cat, [rec({}), rec({ id: 'r2', packageId: 'v-diario20', activatedAt: T(2026, 12, 10, 9, 0), expiresAt: T(2026, 12, 11, 9, 0) })], { handled: new Set(), operator: 'vodacom', now: NOW });
  assert.ok(!after.some((x) => x.kind === 'activation'));
});

test('caixa de entrada: saldo sem nome com dois pacotes ativos da mesma operadora fica por atribuir', () => {
  const inbox = [{ id: 1, sender: 'Vodacom', body: 'Saldo de dados: 2.70GB.', date: T(2026, 12, 10, 12) }];
  const two = [rec({}), rec({ id: 'r2', packageId: 'v-diario50', activatedAt: T(2026, 12, 10, 8), expiresAt: T(2026, 12, 11, 8) })];
  assert.equal(buildDetections(inbox, cat, two, { handled: new Set(), operator: 'vodacom', now: NOW }).length, 0);
});

test('SMS colada sem remetente nem nome da operadora: se não bater com a operadora da conta, procura nas outras', () => {
  const r = analyzeSms({ body: 'Activaste 6.5GB por 200MT com sucesso, válido 7 dias.' }, cat, { defaultOperator: 'tmcel', now: NOW });
  assert.equal(r.packageId, 'v-semanal200');
  // «680 MB · 20 MT · 1 dia» existe na Vodacom e na Movitel: sem remetente é ambíguo (o utilizador escolhe)…
  const amb = analyzeSms({ body: 'Activaste 680MB por 20MT com sucesso, válido 1 dia.' }, cat, { defaultOperator: 'tmcel', now: NOW });
  assert.equal(amb.packageId, null);
  assert.deepEqual([...amb.candidates].sort(), ['m-diario20', 'v-diario20']);
  // …e com a conta na Movitel, a operadora da conta desempata.
  const mine = analyzeSms({ body: 'Activaste 680MB por 20MT com sucesso, válido 1 dia.' }, cat, { defaultOperator: 'movitel', now: NOW });
  assert.equal(mine.packageId, 'm-diario20');
  const own = analyzeSms({ body: 'Compraste 800MB por 20MT, válido 1 dia.' }, cat, { defaultOperator: 'tmcel', now: NOW });
  assert.equal(own.packageId, 't-netgirodiario20');
});

/* -------- limpeza de SMS antes de sair do ecrã -------- */

test('sanitizeSms: tira nomes, números, códigos e e-mails; mantém pacote, volumes e preços', () => {
  const out = sanitizeSms('Caro Armenio, o pacote Diário 20 (680MB, 20MT) foi ativado. Ref: AB12CD34. Tel 84 123 4567 / 258841234567. a@b.co.mz');
  assert.match(out, /Caro \[nome\]/);
  assert.match(out, /Diário 20 \(680MB, 20MT\)/);
  assert.doesNotMatch(out, /Armenio|AB12CD34|123 4567|258841234567|a@b/);
  assert.match(out, /\[código\]/);
  assert.match(out, /\[número\]/);
  assert.match(out, /\[email\]/);
});

test('sanitizeSms: volumes em bytes e palavras comuns não são apagados', () => {
  assert.match(sanitizeSms('Restam 536870912 bytes.'), /536870912 bytes/);
  assert.equal(sanitizeSms('Olá a todos. Caro cliente, saldo 1.5GB'), 'Olá a todos. Caro cliente, saldo 1.5GB');
  assert.ok(sanitizeSms('x'.repeat(2000)).length <= 400);
});

test('safeSender: remetentes de pessoas não se partilham, os das operadoras sim', () => {
  assert.equal(safeSender('+258 84 123 4567'), null);
  assert.equal(safeSender('841234567'), null);
  assert.equal(safeSender('Movitel'), 'Movitel');
  assert.equal(safeSender('155'), '155');
});

test('caixa de entrada: ativações de pacotes que já expiraram são descartadas', () => {
  const inbox = [
    { id: 1, sender: 'Vodacom', body: 'Pacote Diário 20 activado com sucesso. 680MB válidos 1 dia.', date: T(2026, 12, 8, 9, 0) }, // expirou a 9/12
    { id: 2, sender: 'Vodacom', body: 'Pacote Semanal 200 activado com sucesso. 6.5GB', date: T(2026, 12, 2, 10, 0) }, // expirou a 9/12
    { id: 3, sender: 'Vodacom', body: 'Pacote Diário 20 activado com sucesso. 680MB válidos 1 dia.', date: T(2026, 12, 10, 18, 0) }, // ainda vale
  ];
  const d = buildDetections(inbox, cat, [], { handled: new Set(), operator: 'vodacom', now: NOW });
  assert.deepEqual(d.map((x) => x.sms.id), [3]);
});
