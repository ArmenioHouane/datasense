import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreement, closedReason, packageTone } from '../domain/packageTone';

const NOW = 1_000_000_000;
const base = { status: 'active', usedGb: 0.5, freeGb: 1.5, boughtGb: 2, expiresAt: NOW + 3_600_000 };

test('cartão: azul em uso, verde intacto, âmbar quando resta pouco, vermelho encerrado', () => {
  assert.equal(packageTone(base, NOW), 'inuse');
  assert.equal(packageTone({ ...base, usedGb: 0, freeGb: 2 }, NOW), 'fresh');
  assert.equal(packageTone({ ...base, usedGb: 0.003, freeGb: 1.997 }, NOW), 'fresh'); // ruído de medição
  assert.equal(packageTone({ ...base, usedGb: 1.8, freeGb: 0.2 }, NOW), 'low');
  assert.equal(packageTone({ ...base, status: 'expired', usedGb: 1, freeGb: 0 }, NOW), 'closed');
});

test('cartão: encerra ao passar a validade mesmo antes de o servidor atualizar, e quando esgota', () => {
  assert.equal(packageTone({ ...base, expiresAt: NOW - 1 }, NOW), 'closed');
  assert.equal(closedReason({ ...base, expiresAt: NOW - 1 }, NOW), 'expired');
  const gone = { ...base, usedGb: 2, freeGb: 0 };
  assert.equal(packageTone(gone, NOW), 'closed');
  assert.equal(closedReason(gone, NOW), 'depleted');
  assert.equal(packageTone({ ...base, expiresAt: null }, NOW), 'inuse');
});

test('operadora vs telemóvel: coincide, difere ou ainda sem medição', () => {
  assert.deepEqual(agreement(1, null), { kind: 'no-measure' });
  assert.deepEqual(agreement(1, 0), { kind: 'no-measure' });
  assert.equal(agreement(1, 0.95).kind, 'match');
  const g = agreement(1.5, 1);
  assert.equal(g.kind, 'gap');
  assert.equal(g.kind === 'gap' && g.operatorHigher, true);
  assert.equal(agreement(1, 1.4).kind === 'gap' && (agreement(1, 1.4) as { operatorHigher: boolean }).operatorHigher, false);
});
