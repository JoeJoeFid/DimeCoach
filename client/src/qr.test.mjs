// Run with "npm test". That the codes read back as the text they were made from was checked by
// decoding them with a separate reader; what is kept here is their shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { qrCode, qrSvg } from './qr.ts';

const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
const at = (g, r0, c0) => finder.every((row, r) => [...row].every((ch, c) => g[r0 + r][c0 + c] === (ch === '1')));

test('a short text makes the smallest code, with its three corner squares', () => {
  const g = qrCode('A');
  assert.equal(g.length, 21);
  assert.ok(g.every((row) => row.length === 21));
  assert.ok(at(g, 0, 0) && at(g, 0, 14) && at(g, 14, 0));
  // The square that is always dark.
  assert.equal(g[13][8], true);
});

test('a longer text makes a larger code', () => {
  assert.equal(qrCode('https://example.com/signup/AbCdEf123456').length, 29);
  assert.equal(qrCode('w'.repeat(213)).length, 57);
});

test('the same text always makes the same code', () => {
  assert.deepEqual(qrCode('https://example.com/a'), qrCode('https://example.com/a'));
  assert.notDeepEqual(qrCode('https://example.com/a'), qrCode('https://example.com/b'));
});

test('text too long to fit is refused', () => {
  assert.throws(() => qrCode('w'.repeat(214)));
});

test('the picture has a white margin of four squares on every side', () => {
  const svg = qrSvg('A', 100);
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /M4 4h1v1h-1z/);
});
