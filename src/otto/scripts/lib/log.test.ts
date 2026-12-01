// node --test src/otto/scripts/lib/log.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oneLine } from './log.ts';

test('a text from outside cannot start a log line of its own', () => {
  assert.equal(oneLine('HTTP 500\nok    mouse input: clicks reach a new tab'), 'HTTP 500 ok    mouse input: clicks reach a new tab');
  assert.equal(oneLine('first\r\n   second\rthird'), 'first secondthird');
});

test('control characters go, so a text cannot recolour or clear the terminal', () => {
  assert.equal(oneLine('\u001b[2J\u001b[31mFAIL\u0007'), '[2J[31mFAIL');
});

test('ordinary text stays as it is, tabs and non-ASCII letters included', () => {
  assert.equal(oneLine('Näytöt\t12 kpl: "ok" <b>'), 'Näytöt\t12 kpl: "ok" <b>');
});
