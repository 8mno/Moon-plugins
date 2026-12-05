// A focused integration test for the real HTTP path (unit.js's valenced mock is a catch-all proxy that
// never actually calls into an HTTP module, so it can't exercise this). Exit code 0/1; prints PASS/FAIL lines.
//   node test/ratelimit.js
const fs = require('fs'), path = require('path'), assert = require('assert');
globalThis.__QI_TEST__ = true;
const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

let bad = 0;
async function test(name, fn) { try { await fn(); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + (e && e.message)); } }

function load(HTTP) {
  const V = {
    modules: { finders: {
      filters: { withProps: (...p) => p },
      lookupModule: (f) => (Array.isArray(f) && f.indexOf('HTTP') >= 0) ? [{ HTTP }, 0] : [],
      getModules: () => () => {}
    } },
    react: { React: {}, ReactNative: { AppState: { currentState: 'active' } } },
    discord: { design: { Design: {} }, flux: {}, modules: { settings: {} }, actions: { ToastActionCreators: { open: () => {} }, AlertActionCreators: {} } },
    patcher: { instead: () => () => {} },
    components: {}, externals: {}, utils: { discord: {} }
  };
  const bag = {};
  new Function('valenced', 'plugin', src.replace('})({});', '})(arguments[2]);'))(V, (o) => o, bag);
  return bag.__test;
}

(async () => {
  await test('a 429 that rejects the accept request still gets recorded as a rate limit', async () => {
    const HTTP = { post: async () => { const e = new Error('rate limited'); e.status = 429; e.body = { retry_after: 3 }; throw e; } };
    const t = load(HTTP);
    assert(t, 'test hook missing');
    const before = Date.now();
    await t.enrollOne({ id: '1111111111111111111' }).catch(() => {});
    assert(t.state().backoffUntil > before, 'backoffUntil should be set after a 429 on accept');
  });
  await test('a 429 returned as a resolved response (not a rejection) also gets recorded', async () => {
    const HTTP = { post: async () => ({ status: 429, body: { retry_after: 2 } }) };
    const t = load(HTTP);
    const before = Date.now();
    await t.enrollOne({ id: '2222222222222222222' }).catch(() => {});
    assert(t.state().backoffUntil > before, 'backoffUntil should be set for a resolved 429 response too');
  });
  await test('a plain non-429 failure does not set a backoff', async () => {
    const HTTP = { post: async () => { const e = new Error('nope'); e.status = 400; throw e; } };
    const t = load(HTTP);
    t.reset();
    await t.enrollOne({ id: '3333333333333333333' }).catch(() => {});
    assert.strictEqual(t.state().backoffUntil, 0);
  });
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FAIL (uncaught)', e); process.exit(1); });
