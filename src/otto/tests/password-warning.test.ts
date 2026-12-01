// Chrome's warning about a password found in a data breach is a dialog of its own over the page. While it is open,
// clicks don't reach the page and Chrome cancels the page's alert, confirm and prompt. MarkAllCredentialsAsLeaked
// brings it on for any password, without asking Google's leak check.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { FastDriver } from '../scripts/lib/fast-driver.ts';
import { openSession, serve, sleep, startChrome, type TestChrome, type TestServer } from './helpers.ts';

const ALL_LEAKED = '--enable-features=MarkAllCredentialsAsLeaked';
const LOGIN = `<!doctype html><body style="margin:40px"><form method="post" action="/login">
<input id="username" name="username"><input id="password" name="password" type="password">
<button id="sign-in" style="width:200px;height:50px">Sign in</button></form>`;
const APP = `<!doctype html><body style="margin:40px">
<button id="delete" style="width:200px;height:50px" onclick="out.textContent=confirm('Delete this task?')?'deleted':'kept'">Delete</button>
<div id="out"></div>`;

let server: TestServer;
before(async () => {
  server = await serve({
    '/login': (req, res) => (req.method === 'POST'
      ? res.writeHead(303, { location: '/app' }).end()
      : res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LOGIN)),
    '/app': APP,
  });
});
after(() => server?.close());

/** Has Chrome recorded this histogram? Chrome writes one when it tells the user of a leak, and one for every sign-in it saw. */
async function recorded(c: TestChrome, name: string, timeout: number) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const { histograms } = await c.cdp.send('Browser.getHistograms', { query: name });
    if (histograms.some((h: { name: string; count: number }) => h.name === name && h.count > 0)) return true;
    await sleep(100);
  }
  return false;
}
const WARNED = 'PasswordManager.LeakDetection.NotifyIsLeakedTime';
const SIGN_IN_SEEN = 'PasswordManager.AbleToSavePasswordsOnSuccessfulLogin';

async function signedIn(chrome: TestChrome) {
  const s = await openSession(chrome, server.base);
  const ui = new FastDriver(s);
  await ui.goto('/login');
  await ui.fill('#username', 'demo');
  await ui.fill('#password', 'demo123');
  await ui.click('#sign-in');
  await ui.waitFor('#delete');
  return { s, ui };
}

/** The headless shell has no password manager, so nothing warns there. */
const hasPasswordManager = async (c: TestChrome) => !/^Headless/.test((await c.cdp.send('Browser.getVersion')).product);

test('a confirm that Chrome cancels under its password warning is reported, with the cause', async (t) => {
  const chrome = await startChrome([ALL_LEAKED], { passwordWarning: true });
  try {
    if (!(await hasPasswordManager(chrome))) return t.skip('needs a full Chrome');
    const { s, ui } = await signedIn(chrome);
    assert.ok(await recorded(chrome, WARNED, 15000), 'MarkAllCredentialsAsLeaked brought the warning on');
    await ui.click('#delete');
    await sleep(300);
    assert.equal(await s.eval('out.textContent'), 'kept');
    const notes = s.dialogNotes();
    assert.equal(notes.length, 1, notes.join('\n'));
    assert.match(notes[0], /confirm\("Delete this task\?"\) by itself/);
    assert.match(notes[0], /password found in a data breach/);
    assert.match(notes[0], /Chrome's console: "/);
    assert.match(s.clickNotes().join('\n'), /never reached the page/);
  } finally {
    await chrome.close();
  }
});

test('with the warning off, as the tests start Chrome, the confirm is answered and clicks arrive', async (t) => {
  const chrome = await startChrome([ALL_LEAKED]);
  try {
    if (!(await hasPasswordManager(chrome))) return t.skip('needs a full Chrome');
    const { s, ui } = await signedIn(chrome);
    assert.ok(await recorded(chrome, SIGN_IN_SEEN, 15000), 'Chrome saw the sign-in');
    assert.equal(await recorded(chrome, WARNED, 1000), false, 'no warning');
    await ui.click('#delete');
    await sleep(300);
    assert.equal(await s.eval('out.textContent'), 'deleted');
    assert.deepEqual(s.dialogNotes(), []);
    assert.deepEqual(s.clickNotes(), []);
  } finally {
    await chrome.close();
  }
});
