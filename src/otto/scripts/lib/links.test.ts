// node --test src/otto/scripts/lib/links.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showsLink } from './links.ts';

const at = (path: string) => `https://example.com${path}`;

test('the same address shows the link', () => {
  assert.ok(showsLink(at('/blog/'), at('/blog/')));
});

test('a page that adds a query or a hash once it has opened still shows the link', () => {
  assert.ok(showsLink(at('/sv/blog/?posts=30'), at('/sv/blog/')));
  assert.ok(showsLink(at('/list?page=2&sort=new'), at('/list?page=2')));
  assert.ok(showsLink(at('/docs#intro'), at('/docs')));
});

test('another path or origin does not', () => {
  assert.ok(!showsLink(at('/'), at('/blog/')));
  assert.ok(!showsLink(at('/blog'), at('/blog/')));
  assert.ok(!showsLink('https://example.org/blog/', at('/blog/')));
});

test('a query parameter of the link that is missing or has another value does not', () => {
  assert.ok(!showsLink(at('/list?page=1'), at('/list?page=2')));
  assert.ok(!showsLink(at('/list'), at('/list?page=2')));
});

test("the link's hash has to be there when the link has one", () => {
  assert.ok(!showsLink(at('/page'), at('/page#section')));
  assert.ok(!showsLink(at('/page#other'), at('/page#section')));
  assert.ok(showsLink(at('/page?tab=1#section'), at('/page#section')));
});
