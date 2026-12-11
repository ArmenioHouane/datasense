/** Exportação para Excel e leitura de volumes escritos pelo utilizador. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildXlsx, colName, crc32, parseCsv, toBase64, zip } from '../export/xlsx';
import { parseVolumeInput } from '../domain/format';

test('crc32 e base64 conhecidos', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(toBase64(new TextEncoder().encode('Man')), 'TWFu');
  assert.equal(toBase64(new TextEncoder().encode('Ma')), 'TWE=');
  assert.equal(toBase64(new TextEncoder().encode('M')), 'TQ==');
});

test('colunas A…Z, AA', () => {
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(colName), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
});

test('zip: assinaturas, número de entradas e fim do diretório', () => {
  const z = zip([{ name: 'a.txt', data: new TextEncoder().encode('olá') }, { name: 'b.txt', data: new Uint8Array(0) }]);
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint32(z.length - 22, true), 0x06054b50);
  assert.equal(dv.getUint16(z.length - 22 + 10, true), 2);
});

test('xlsx: contém as folhas e escapa XML', () => {
  const x = buildXlsx([{ name: 'Pacotes', rows: [['a', 'b'], ['<&>', 1.5]] }, { name: 'Wi-Fi', rows: [['x']] }]);
  const text = new TextDecoder('latin1').decode(x);
  for (const part of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/styles.xml']) assert.ok(text.includes(part), part);
  assert.ok(text.includes('&lt;&amp;&gt;'));
  assert.ok(text.includes('<v>1.5</v>'));
  assert.ok(text.includes('name="Wi-Fi"'));
});

test('csv do servidor: aspas, separador, números e proteção de fórmulas', () => {
  const rows = parseCsv('\uFEFFid;pacote;preco\r\nabc;"Diário; ""X""";50\r\nq;"\'-5";0012\r\n');
  assert.deepEqual(rows, [['id', 'pacote', 'preco'], ['abc', 'Diário; "X"', 50], ['q', -5, '0012']]);
});

test('volume escrito: GB, MB, KB e bytes', () => {
  const gb = (s: string) => parseVolumeInput(s);
  assert.equal(gb('2,5'), 2.5);
  assert.equal(gb('2.5 GB'), 2.5);
  assert.equal(gb('800 MB'), 800 / 1024);
  assert.equal(gb('512kb'), 512 / 1024 ** 2);
  assert.equal(gb('1073741824 bytes'), 1);
  assert.equal(gb('1.073.741.824 bytes'), 1);
  assert.equal(gb('1 536 MB'), 1.5);
  assert.equal(gb('abc'), null);
  assert.equal(gb(''), null);
});
