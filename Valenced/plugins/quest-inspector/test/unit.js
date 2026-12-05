// Unit tests for the pure logic. No network, no Discord.   node test/unit.js
const fs = require('fs'), path = require('path'), assert = require('assert');
globalThis.__QI_TEST__ = true;
const deep = () => new Proxy(function () {}, { get: () => deep(), apply: () => deep() });
const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
// the script's own exports object is the one the hook is put on, so hand it ours
new Function('valenced', 'plugin', src.replace('})({});', '})(globalThis.__EXP = {});'))(deep(), (o) => o);
const exp = globalThis.__EXP;

const t = exp.__test; assert(t, 'test hook missing');
let bad = 0;
function test(name, fn) { try { fn(); console.log('PASS ' + name); } catch (e) { bad++; console.log('FAIL ' + name + ': ' + e.message); } }
const ID1 = '1400000000000000001', ID2 = '1400000000000000002', ID3 = '1400000000000000003';

test('parseRegions reads include/exclude/global/age gate/replacement', () => {
  const m = t.parseRegions({ quests: [
    { id: ID1, is_global: false, show_age_gate: true, regions: { include: ['US', 'UK'], exclude: [] } },
    { id: ID2, is_global: true, regions: { include: [], exclude: ['CN'] }, replacement_id: ID3 },
    { id: '__proto__', is_global: true }, { id: 'abc' }, { id: 5 }] });
  assert.deepStrictEqual(Object.keys(m).sort(), [ID1, ID2]);
  assert.deepStrictEqual(m[ID1], { g: false, i: ['US', 'UK'], e: [], a: true, r: '' });
  assert.strictEqual(m[ID2].g, true); assert.strictEqual(m[ID2].r, ID3); assert.deepStrictEqual(m[ID2].e, ['CN']);
});
test('parseRegions rejects junk', () => {
  assert.strictEqual(t.parseRegions(null), null);
  assert.strictEqual(t.parseRegions({ quests: [] }), null);
  assert.strictEqual(t.parseRegions({ quests: [{ id: 'x' }] }), null);
});
test('parseRegions accepts an array as the include list', () => {
  const m = t.parseRegions({ quests: [{ id: ID1, regions: ['IQ'] }] });
  assert.deepStrictEqual(m[ID1].i, ['IQ']);
});
test('inferRegion intersects include lists and drops excludes', () => {
  t.setRegions({ [ID1]: { g: false, i: ['US', 'IQ', 'DE'], e: [], a: false, r: '' }, [ID2]: { g: false, i: ['IQ', 'DE', 'FR'], e: ['DE'], a: false, r: '' } });
  const r = t.inferRegion([{ id: ID1, hidden: false, status: 'available' }, { id: ID2, hidden: false, status: 'available' }]);
  assert.deepStrictEqual(r.codes, ['IQ']);
  // ID2 carries both an include and an exclude list - it must still only count once towards "n",
  // not twice, or the "guessed from N region-limited quests" count shown in the UI is inflated.
  assert.strictEqual(r.n, 2);
});
test('inferRegion ignores hidden or non-available quests and answers unknown on conflict', () => {
  t.setRegions({ [ID1]: { g: false, i: ['US'], e: [], a: false, r: '' }, [ID2]: { g: false, i: ['IQ'], e: [], a: false, r: '' } });
  assert.deepStrictEqual(t.inferRegion([{ id: ID1, hidden: true, status: 'available' }]).codes, []);
  assert.deepStrictEqual(t.inferRegion([{ id: ID1, hidden: false, status: 'expired' }]).codes, []);
  assert.deepStrictEqual(t.inferRegion([{ id: ID1, hidden: false, status: 'available' }, { id: ID2, hidden: false, status: 'available' }]).codes, []);
});
test('access: yes / no / maybe / unknown', () => {
  t.setRegions({ [ID1]: { g: false, i: ['US'], e: [], a: false, r: '' }, [ID2]: { g: true, i: [], e: [], a: false, r: '' }, [ID3]: { g: false, i: [], e: [], a: false, r: '' } });
  t.setLearned({});
  t.setUser(['US']); assert.strictEqual(t.access(ID1), 'yes'); assert.strictEqual(t.access(ID2), 'yes');
  t.setUser(['IQ']); assert.strictEqual(t.access(ID1), 'no');
  t.setUser(['US', 'IQ']); assert.strictEqual(t.access(ID1), 'maybe');
  t.setUser(['IQ']); assert.strictEqual(t.access(ID3), 'unknown');
  t.setUser([]); assert.strictEqual(t.access(ID1), 'unknown');
  assert.strictEqual(t.access('999'), 'unknown');
});
test('access uses learned countries when the list says nothing', () => {
  t.setRegions({}); t.setLearned({ [ID1]: { y: ['IQ'], n: ['US'] } });
  t.setUser(['IQ']); assert.strictEqual(t.access(ID1), 'yes');
  t.setUser(['US']); assert.strictEqual(t.access(ID1), 'no');
});
test('access: a real server answer overrides a stale region-list entry that says the opposite', () => {
  // the list says this quest is US-only (so IQ should read "no" going purely by the list)...
  t.setRegions({ [ID1]: { g: false, i: ['US'], e: [], a: false, r: '' } });
  // ...but Discord itself has actually accepted it from IQ before (the list just hasn't caught up yet)
  t.setLearned({ [ID1]: { y: ['IQ'], n: [] } });
  t.setUser(['IQ']); assert.strictEqual(t.access(ID1), 'yes', 'a confirmed real answer should win over a stale list entry');
  // and the reverse: the list says global/unrestricted, but Discord has actually refused it from this country
  t.setRegions({ [ID2]: { g: false, i: [], e: [], a: false, r: '' } });
  t.setLearned({ [ID2]: { y: [], n: ['IQ'] } });
  t.setUser(['IQ']); assert.strictEqual(t.access(ID2), 'no');
});
test('rateLimited ignores non-429 and honours retry_after', () => {
  t.reset();
  assert.strictEqual(t.rateLimited({ status: 500 }), false); assert.strictEqual(t.rateLimited(null), false);
  const before = Date.now();
  assert.strictEqual(t.rateLimited({ status: 429, body: { retry_after: 60 } }), true);
  const wait = t.state().backoffUntil - before;
  assert(wait >= 62000 && wait <= 62000 + 6000, 'wait ' + wait);
});
test('rateLimited backs off 5 min, doubles, and is capped at 1 hour', () => {
  t.reset();
  const waits = [];
  for (let i = 0; i < 7; i++) { const b = Date.now(); t.rateLimited({ status: 429 }); waits.push(t.state().backoffUntil - b); }
  assert(waits[0] >= 300000 && waits[0] < 306000, String(waits[0]));
  assert(waits[1] >= 600000 && waits[1] < 606000, String(waits[1]));
  assert(waits[2] >= 1200000, String(waits[2]));
  assert(waits[6] <= 3600000 + 6000, String(waits[6]));
  t.reset();
  t.rateLimited({ status: 429, body: { retry_after: 1 } });
  assert(t.state().backoffUntil - Date.now() >= 29000, 'minimum 30s');
});
test('guessLanguage', () => {
  assert.strictEqual(t.guessLanguage(''), null);
  assert.strictEqual(t.guessLanguage('plain english text'), null);
  const jp = t.guessLanguage('クエスト'); assert(jp && jp.lang && jp.codes.length);
  const ar = t.guessLanguage('مهمة'); assert(ar && ar.lang === 'Arabic' && ar.codes.length === 0);
});
test('cname / flag', () => {
  assert.strictEqual(t.cname('IQ'), 'Iraq'); assert.strictEqual(t.cname('uk'), 'United Kingdom'); assert.strictEqual(t.cname('ZZ'), 'ZZ');
  assert.strictEqual(t.flag('US'), '🇺🇸'); assert.strictEqual(t.flag('UK', true), '🇬🇧 United Kingdom');
  assert.strictEqual(t.flag('???'), '???');
});
test('describe: name, reward, progress, claimable, and a separate claim deadline', () => {
  const q = { id: ID1, config: { expiresAt: new Date(Date.now() + 3600000).toISOString(), messages: { questName: 'Quest A' }, taskConfigV2: { tasks: { WATCH_VIDEO: { target: 600 } } }, rewardsConfig: { rewards: [{ orbQuantity: 700 }], rewardsExpireAt: new Date(Date.now() + 30 * 86400000).toISOString() }, application: { name: 'Game' } }, userStatus: { enrolledAt: 'x', progress: { WATCH_VIDEO: { value: 300 } } } };
  const d = t.describe(q);
  assert.strictEqual(d.name, 'Quest A'); assert.strictEqual(d.reward, '700 orbs'); assert.strictEqual(d.app, 'Game');
  assert.strictEqual(d.progress, 50); assert.strictEqual(d.status, 'enrolled'); assert(d.taskText[0].includes('5/10 min'), d.taskText[0]);
  assert(d.claimMs > Date.now() + 29 * 86400000, 'claim deadline read from rewardsExpireAt');
  q.userStatus.progress.WATCH_VIDEO.value = 600; q.userStatus.completedAt = 'y';
  const d2 = t.describe(q); assert.strictEqual(d2.progress, 100); assert.strictEqual(d2.claimable, true);
  q.userStatus.claimedAt = 'z'; assert.strictEqual(t.describe(q).status, 'claimed');
});

test('describe: a completed quest stops being claimable once its own reward deadline has passed', () => {
  const q = { id: ID2, config: { expiresAt: new Date(Date.now() - 3600000).toISOString(), messages: { questName: 'Quest B' }, taskConfigV2: { tasks: { WATCH_VIDEO: { target: 600 } } }, rewardsConfig: { rewards: [{ orbQuantity: 700 }], rewardsExpireAt: new Date(Date.now() - 60000).toISOString() }, application: { name: 'Game' } }, userStatus: { completedAt: 'y', progress: { WATCH_VIDEO: { value: 600 } } } };
  const d = t.describe(q);
  assert.strictEqual(d.status, 'completed');
  assert(d.claimMs < Date.now(), 'reward deadline is in the past');
  assert.strictEqual(d.claimable, false, 'should not offer to claim a reward whose own deadline already passed');
});
test('describe copes with junk', () => {
  assert.strictEqual(t.describe(null).known, false); assert.strictEqual(t.describe(5).name, 'unknown'); assert.strictEqual(t.describe({ id: ID1 }).id, ID1);
});
test('redact removes sealed strings and tokens', () => {
  const tok = 'MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.GabcDE.' + 'x'.repeat(30);
  const s = t.redact('{"location":12,"metadata_sealed":"SECRET1","traffic_metadata_sealed":"SECRET2"} ' + tok);
  assert(!s.includes('SECRET1') && !s.includes('SECRET2') && !s.includes(tok)); assert(s.includes('location'));
});
test('bar and timeLeft', () => {
  assert.strictEqual(t.bar(0), '▱'.repeat(10)); assert.strictEqual(t.bar(100), '▰'.repeat(10)); assert.strictEqual(t.bar(55).length, 10);
  assert.strictEqual(t.timeLeft(NaN), ''); assert.strictEqual(t.timeLeft(Date.now() - 1), 'expired');
  assert(/^\d+m left$/.test(t.timeLeft(Date.now() + 5 * 60000 + 500))); assert(/d \d+h left$/.test(t.timeLeft(Date.now() + 3 * 86400000)));
});
test('groupQuests: none, status order, game and reward by size', () => {
  const mk = (id, o) => Object.assign({ id, name: id, app: '', reward: '', status: 'available', claimable: false }, o);
  const list = [mk('1', { status: 'expired', app: 'B' }), mk('2', { claimable: true, app: 'A' }), mk('3', { status: 'enrolled', app: 'A', reward: 'Orbs' }), mk('4', { status: 'locked', app: 'A', reward: 'Orbs' }), mk('5', { reward: 'Orbs' }), mk('6', { reward: 'Orbs' })];
  assert.strictEqual(t.groupQuests(list, 'none').length, 1);
  assert.deepStrictEqual(t.groupQuests(list, 'status').map(g => g.title), ['Ready to claim', 'In progress', 'Available', 'Not offered to you', 'Finished or expired']);
  const g = t.groupQuests(list, 'game'); assert.strictEqual(g[0].title, 'A'); assert.strictEqual(g[0].items.length, 3); assert(g.some(x => x.title === 'No game info'));
  const r = t.groupQuests(list, 'reward'); assert.strictEqual(r[0].title, 'Orbs'); assert.strictEqual(r[0].items.length, 4);
  assert.strictEqual(t.groupQuests(list, '__proto__').length, 1);
});
test('describe lists every task with a percentage, even before accepting', () => {
  const d = t.describe({ id: ID1, config: { messages: { questName: 'A' }, taskConfigV2: { tasks: { WATCH_VIDEO: { target: 600 }, PLAY_ON_DESKTOP: { target: 1200 } } } } });
  assert.strictEqual(d.tasks.length, 2); assert.strictEqual(d.tasks[0].pct, 0); assert(Number.isNaN(d.progress)); assert.deepStrictEqual(d.taskText, []);
});
test('isCaptcha', () => {
  assert.strictEqual(t.isCaptcha({ status: 400, body: { captcha_key: ['captcha-required'], captcha_sitekey: 'x' } }), true);
  assert.strictEqual(t.isCaptcha({ status: 404, body: { code: 260008 } }), false); assert.strictEqual(t.isCaptcha(null), false);
});
test('saved list: trimmed, no sealed strings, capped, loads back', () => {
  const q = { id: ID1, metadataSealed: 'SECRET', trafficMetadataSealed: 'SECRET2', config: { expiresAt: 'x', messages: { questName: 'N', extra: 'y'.repeat(5000) }, taskConfigV2: { tasks: { WATCH_VIDEO: { target: 9, junk: 1 } } }, rewardsConfig: { rewards: [{ orbQuantity: 5, messages: { name: 'R' }, huge: 'z'.repeat(5000) }] }, application: { name: 'G' } }, userStatus: { enrolledAt: 'e', progress: { WATCH_VIDEO: { value: 3 } } } };
  const j = JSON.stringify(t.trimQuest(q)); assert(!j.includes('SECRET') && !j.includes('yyyy') && !j.includes('zzzz'));
  const ids = Array.from({ length: 100 }, (_, i) => String(1400000000000000000 + i * 1000)); const top = t.newestIds(ids.map(id => ({ id })), 60);
  assert.strictEqual(top.length, 60); assert.strictEqual(top[0], ids[99]);
  t.loadSnapshot({ at: Date.now() - 60000, json: JSON.stringify({ q: [t.trimQuest(q)], x: [ID2] }) });
  const st = t.snapshotState(); assert.strictEqual(st.q.length, 1); assert.strictEqual(st.x[0].id, ID2); assert.strictEqual(st.selfAt, 0); assert(st.at > 0);
  assert.strictEqual(t.describe(st.q[0]).name, 'N');
});
test('saved list ignores damaged or old data', () => {
  const before = t.snapshotState().q.length;
  t.loadSnapshot({ at: Date.now(), json: '{bad' }); t.loadSnapshot({ at: 5, json: '{"q":[],"x":[]}' }); t.loadSnapshot(null);
  assert.strictEqual(t.snapshotState().q.length, before);
});
test('reportJson drops images, sealed strings and the account id', () => {
  const j = t.reportJson({ a: { assets: { hero: 'x' }, userId: '9', trafficMetadataSealed: 'S', ok: 1, userStatus: { userId: '9', progress: {} } } });
  assert(!/hero|"9"|S"/.test(j) && j.includes('"ok"'));
});
test('game name falls back to the game title when the application is "Discord"', () => {
  const mk = (app, gt) => ({ id: ID1, config: { application: { name: app }, messages: { questName: 'Q', gameTitle: gt } } });
  assert.strictEqual(t.describe(mk('Discord', 'Melon Sandbox')).app, 'Melon Sandbox');
  assert.strictEqual(t.describe(mk('Firefox', 'the latest Firefox Browser')).app, 'Firefox');
});

// ---- reports (via the obfuscated webhook) and the install counter (separate, no server of our own)
// Run strictly in sequence (each stage awaited before the next swaps globalThis.fetch) so the two mocks never cross.
(async () => {
  const obf = require('child_process').execFileSync('node', [path.join(__dirname, '..', 'obfuscateWebhook.js'), 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_-0123'], { encoding: 'utf8' }).trim();
  const hookSrc = src.replace(/  var WEBHOOK_PARTS = \[[^\]]*\];/, obf).replace('})({});', '})(globalThis.__EXP2 = {});');
  new Function('valenced', 'plugin', hookSrc)(deep(), (o) => o);
  const t2 = globalThis.__EXP2.__test;
  const calls = [];
  globalThis.FormData = class { constructor() { this.p = []; } append(k, v, n) { this.p.push([k, v, n]); } };
  globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };

  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  try {
    assert.strictEqual(t2.webhookOn(), true);
    const offSrc = src.replace(/  var WEBHOOK_PARTS = \[[^\]]*\];/, '  var WEBHOOK_PARTS = [];').replace('})({});', '})(globalThis.__EXP4 = {});');
    new Function('valenced', 'plugin', offSrc)(deep(), (o) => o);
    assert.strictEqual(globalThis.__EXP4.__test.webhookOn(), false);
    t2.setStorage({ intro: true });
    const r = await t2.sendReport('hello report ' + 'x'.repeat(50));
    assert(/^[0-9A-F]{4}-0001$/.test(r.no), r.no); assert.strictEqual(r.how, 'file');
    const fd = calls[0].init.body; const file = fd.p.find(x => x[0] === 'files[0]');
    assert(file[2] === 'report-' + r.no + '.txt' && file[1].text.includes('hello report'));
    assert(JSON.parse(fd.p.find(x => x[0] === 'payload_json')[1]).allowed_mentions.parse.length === 0);
    assert(calls[0].url.startsWith('https://discord.com/api/webhooks/'));
    assert(!('Authorization' in (calls[0].init.headers || {})), 'no auth header');
    const r2 = await t2.sendReport('again'); assert(/-0002$/.test(r2.no), r2.no);
    console.log('PASS report goes out as a numbered .txt file via plain fetch, with an obfuscated webhook URL');
  } catch (e) { bad++; console.log('FAIL report sending: ' + e.message); }

  try {
    calls.length = 0; globalThis.Blob = undefined;
    const r = await t2.sendReport('fallback body'); assert.strictEqual(r.how, 'text');
    assert(JSON.parse(calls[0].init.body).content.includes('fallback body'));
    console.log('PASS report falls back to text when files are not supported');
  } catch (e) { bad++; console.log('FAIL report fallback: ' + e.message); }

  try {
    // Seen on some RN builds: FormData/Blob exist but Blob-from-string silently comes out empty. Must still
    // fall back to text rather than "succeeding" with a zero-byte attachment Discord would show as blank.
    calls.length = 0; globalThis.Blob = class { constructor() { this.size = 0; } };
    const r = await t2.sendReport('x'.repeat(10)); assert.strictEqual(r.how, 'text');
    assert(JSON.parse(calls[0].init.body).content.includes('xxxxxxxxxx'));
    console.log('PASS report falls back to text when Blob comes out empty (zero-byte attachment avoided)');
  } catch (e) { bad++; console.log('FAIL empty-blob fallback: ' + e.message); }

  try {
    // A report text long enough to blow past one Discord message (2000 chars) must go out in full, as several
    // messages, never silently truncated down to the first ~1900 characters.
    calls.length = 0; globalThis.Blob = undefined;
    const big = Array.from({ length: 80 }, (_, i) => 'line ' + i + ' '.repeat(5) + 'x'.repeat(30)).join('\n');
    const r = await t2.sendReport(big);
    assert(/^text:\d+$/.test(r.how), r.how);
    const n = Number(r.how.split(':')[1]); assert(n > 1, 'expected multiple chunks, got ' + n);
    assert.strictEqual(calls.length, n);
    const sent = calls.map(c => JSON.parse(c.init.body).content).join('');
    for (let i = 0; i < 80; i++) assert(sent.includes('line ' + i + ' '), 'missing line ' + i + ' in sent chunks');
    console.log('PASS a long report is split across multiple webhook messages instead of being cut short');
  } catch (e) { bad++; console.log('FAIL long report chunking: ' + e.message); }

  // only after the report stage is fully done do we swap the mock for the install counter
  const src2 = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  new Function('valenced', 'plugin', src2.replace('})({});', '})(globalThis.__EXP3 = {});'))(deep(), (o) => o);
  const t3 = globalThis.__EXP3.__test;
  const calls3 = [];
  globalThis.fetch = async (url) => { calls3.push(url); return { ok: true, status: 200, json: async () => ({ key: 'x', message: 'ok', value: '7' }) }; };

  try {
    assert.strictEqual(t3.installsOn(), true);
    const cache = { intro: true }; t3.setStorage(cache);
    await t3.countInstall(); await t3.countInstall();
    assert.strictEqual(calls3.length, 1, 'counted once'); assert(calls3[0].includes('/hit/')); assert(cache.installCounted === true);
    assert(!calls3.some((u) => /\d{15,}/.test(u)), 'no account id sent');
    console.log('PASS install count is sent once per install, with nothing about the account');
  } catch (e) { bad++; console.log('FAIL install count: ' + e.message); }

  try {
    calls3.length = 0; t3.setStorage({ intro: false, installCount: true }); await t3.countInstall();
    t3.setStorage({ intro: true, installCount: false }); await t3.countInstall();
    assert.strictEqual(calls3.length, 0); console.log('PASS no count before the intro or when switched off');
  } catch (e) { bad++; console.log('FAIL count gating: ' + e.message); }

  try {
    t3.setStorage({ intro: true });
    const n = t3.readInstallCount(); assert.strictEqual(typeof n, 'number'); assert.strictEqual(n, 7);
    console.log('PASS reading the install count returns the cached total (a fresh read never increments it)');
  } catch (e) { bad++; console.log('FAIL read install count: ' + e.message); }

  try {
    // While Discord has us in a backoff, bulk actions must not hammer it anyway (that only stretches the
    // pause out further) - they should bail with a clear message and send nothing.
    t.reset(); t.setQuests([], []);
    t.rateLimited({ status: 429, body: { retry_after: 120 } });
    let msg1 = null, msg2 = null;
    await t.claimList([{ id: ID1 }], (m) => { msg1 = m; });
    await t.acceptList([{ id: ID2 }], (m) => { msg2 = m; });
    assert(msg1 && /pause/i.test(msg1), 'claimList should report the pause, got: ' + msg1);
    assert(msg2 && /pause/i.test(msg2), 'acceptList should report the pause, got: ' + msg2);
    t.reset();
    console.log('PASS claimList/acceptList refuse to run while Discord has us in a backoff');
  } catch (e) { bad++; console.log('FAIL backoff guard on bulk actions: ' + e.message); }

  try {
    // Same reasoning, but for the account-wide "quest enrollment blocked until" cooldown Discord pushes
    // over the gateway (notably hit by teen accounts capped at a few quests a day) - autoClaim/autoAccept
    // already respected it, the manual bulk actions should too, instead of failing the same way repeatedly.
    t.reset(); t.setQuests([], []); t.setBlocked(Date.now() + 5 * 60000);
    let msg1 = null, msg2 = null;
    await t.claimList([{ id: ID1 }], (m) => { msg1 = m; });
    await t.acceptList([{ id: ID2 }], (m) => { msg2 = m; });
    assert(msg1 && /paused/i.test(msg1), 'claimList should report the account-wide pause, got: ' + msg1);
    assert(msg2 && /paused/i.test(msg2), 'acceptList should report the account-wide pause, got: ' + msg2);
    t.setBlocked(0);
    console.log('PASS claimList/acceptList also respect the account-wide quest-enrollment-blocked cooldown');
  } catch (e) { bad++; console.log('FAIL questBlockedUntil guard on bulk actions: ' + e.message); }

  try {
    // A request that never settles (seen occasionally on flaky connections) must not be able to wedge a
    // background feature off forever - this is what lets auto-claim/auto-accept keep working without the
    // user having to reload the app.
    let threw = null;
    try { await t.withTimeout(new Promise(() => {}), 20, 'X request'); } catch (e) { threw = e; }
    assert(threw && /X request timed out/.test(threw.message));
    const v = await t.withTimeout(Promise.resolve(42), 2000, 'Y');
    assert.strictEqual(v, 42);
    let threw2 = null;
    try { await t.withTimeout(Promise.reject(new Error('boom')), 2000, 'Z'); } catch (e) { threw2 = e; }
    assert(threw2 && threw2.message === 'boom');
    console.log('PASS withTimeout rejects a hung request without touching one that settles on its own');
  } catch (e) { bad++; console.log('FAIL withTimeout: ' + e.message); }

  process.exit(bad ? 1 : 0);
})();

test('applyStatusUpdate patches the matching quest in place and leaves others alone', () => {
  t.setQuests([{ id: ID1, userStatus: { enrolledAt: 'a' } }, { id: ID2, userStatus: {} }], [{ id: ID3 }]);
  assert.strictEqual(t.applyStatusUpdate({ quest_id: ID1, completed_at: '2026-01-01', progress: { WATCH_VIDEO: { value: 600 } } }), true);
  const st = t.snapshotState();
  assert.strictEqual(st.q[0].userStatus.enrolledAt, 'a'); assert.strictEqual(st.q[0].userStatus.completedAt, '2026-01-01');
  assert.deepStrictEqual(st.q[0].userStatus.progress, { WATCH_VIDEO: { value: 600 } });
  assert.deepStrictEqual(st.q[1].userStatus, {});
  assert.strictEqual(t.applyStatusUpdate({ quest_id: ID3, claimed_at: 'z' }), true, 'also patches an excluded/hidden stub');
  assert.strictEqual(st.x[0].userStatus.claimedAt, 'z');
});
test('applyStatusUpdate ignores junk and unknown ids', () => {
  t.setQuests([{ id: ID1 }], []);
  assert.strictEqual(t.applyStatusUpdate(null), false);
  assert.strictEqual(t.applyStatusUpdate({ completed_at: 'x' }), false, 'no quest_id');
  assert.strictEqual(t.applyStatusUpdate({ quest_id: '999999999999999' }), false, 'id not in either list');
});
test('the completion-update blocked-until timestamp can be read back', () => {
  t.setBlocked(0); assert.strictEqual(t.pushState().blockedUntil, 0);
  t.setBlocked(Date.now() + 60000); assert(t.pushState().blockedUntil > Date.now());
  t.setBlocked(0);
});

test('unify prefers our own copy over Discord\'s native store/hook objects for the same id', () => {
  // the native store carries an id-stale status; our own (push-patched) copy says it is already claimed
  const stale = { id: ID1, config: { messages: { questName: 'Stale' } }, userStatus: { enrolledAt: 'a' } };
  const fresh = { id: ID1, config: { messages: { questName: 'Fresh' } }, userStatus: { enrolledAt: 'a', completedAt: 'b', claimedAt: 'c' } };
  const out = t.unify({ store: [stale], hookQuests: [], hookExcluded: [], storeClaimed: [], hookClaimed: [], selfQuests: [fresh], selfExcluded: [] });
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0].status, 'claimed'); assert.strictEqual(out[0].name, 'Fresh');
});
test('unify still uses the native store for an id we have no copy of ourselves', () => {
  const onlyNative = { id: ID2, config: { messages: { questName: 'Native only' } } };
  const out = t.unify({ store: [onlyNative], hookQuests: [], hookExcluded: [], storeClaimed: [], hookClaimed: [], selfQuests: [], selfExcluded: [] });
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0].name, 'Native only');
});
test('unify marks a quest hidden only when excluded and not also shown', () => {
  const q = (id) => ({ id, config: { messages: { questName: id } } });
  const out = t.unify({ store: [], hookQuests: [q(ID1)], hookExcluded: [q(ID1), q(ID2)], storeClaimed: [], hookClaimed: [], selfQuests: [], selfExcluded: [] });
  const byId = Object.fromEntries(out.map((x) => [x.id, x]));
  assert.strictEqual(byId[ID1].hidden, false); assert.strictEqual(byId[ID2].hidden, true);
});

test('applyView filters by status/region/search and sorts soonest-first', () => {
  const mk = (id, o) => Object.assign({ id, name: id, app: '', reward: '', types: [], status: 'available', claimable: false, hidden: false, expMs: NaN }, o);
  const list = [mk('1', { status: 'enrolled', expMs: Date.now() + 2000 }), mk('2', { status: 'available', expMs: Date.now() + 1000 }), mk('3', { status: 'expired' })];
  const base = { filter: 'all', region: 'all', sortSoonest: true };
  assert.deepStrictEqual(t.applyView(list, base, '').map((x) => x.id), ['2', '1', '3']);
  assert.deepStrictEqual(t.applyView(list, Object.assign({}, base, { filter: 'enrolled' }), '').map((x) => x.id), ['1']);
  assert.deepStrictEqual(t.applyView(list, Object.assign({}, base, { filter: 'finished' }), '').map((x) => x.id), ['3']);
  assert.deepStrictEqual(t.applyView([mk('1', { name: 'Foo Quest' }), mk('2', { name: 'Bar' })], base, 'foo').map((x) => x.id), ['1']);
});

test('liveUsable skips quests our own region data already says no to', () => {
  t.setRegions({ [ID1]: { g: false, i: ['US'], e: [], a: false, r: '' }, [ID2]: { g: true, i: [], e: [], a: false, r: '' } });
  t.setLearned({});
  t.setUser(['IQ']);
  const mk = (id, o) => Object.assign({ id, name: id, status: 'available', hidden: true }, o);
  const list = [mk(ID1), mk(ID2), mk(ID3, { hidden: false })];
  // ID1 is US-only and we're in IQ -> 'no', skipped; ID2 is global -> 'yes', kept; ID3 unknown region but not hidden.
  assert.deepStrictEqual(t.liveUsable(list, true).map((x) => x.id), [ID2]);
  assert.deepStrictEqual(t.liveUsable(list, false).map((x) => x.id), [ID2, ID3]);
  t.setRegions({}); t.setLearned({}); t.setUser([]);
});

test('trailingText: claimable rewards win, then hidden live/enrolled quests, else blank (never a raw total)', () => {
  const mk = (o) => Object.assign({ id: '1', hidden: false, status: 'claimed', claimable: false }, o);
  assert.strictEqual(t.trailingText([mk({ claimable: true }), mk({ claimable: true })]), '2 to claim');
  assert.strictEqual(t.trailingText([mk({ hidden: true, status: 'available' }), mk({ hidden: true, status: 'enrolled' }), mk({ hidden: false, status: 'available' })]), '2 hidden');
  assert.strictEqual(t.trailingText([mk({}), mk({ status: 'expired' })]), '');
});

test('healthItems never throws and returns one row per moving part', () => {
  const items = t.healthItems();
  assert(Array.isArray(items) && items.length >= 8);
  items.forEach((i) => { assert(typeof i.name === 'string' && i.name); assert([true, false, null].includes(i.ok)); });
});

test('healthItems reports how many quests have a learned (server-confirmed) region', () => {
  t.setLearned({});
  let row = t.healthItems().find((i) => i.name === 'Learned regions');
  assert(row && row.ok === null && /none learned yet/.test(row.detail));
  t.setLearned({ [ID1]: { y: ['IQ'], n: [] }, [ID2]: { y: [], n: ['US'] } });
  row = t.healthItems().find((i) => i.name === 'Learned regions');
  assert(row && row.ok === true && /^2 quests/.test(row.detail), row && row.detail);
  t.setLearned({});
});

test('claiming/accepting the same quest id twice at once is rejected the second time, before any request', async () => {
  const x = { id: ID1 };
  const p1 = t.claimOne(x).catch((e) => e);
  let threw = null;
  try { await t.claimOne(x); } catch (e) { threw = e; }
  assert(threw && /Already claiming/.test(threw.message));
  await p1.catch(() => {});
  const x2 = { id: ID2 };
  const p2 = t.enrollOne(x2).catch((e) => e);
  let threw2 = null;
  try { await t.enrollOne(x2); } catch (e) { threw2 = e; }
  assert(threw2 && /Already accepting/.test(threw2.message));
  await p2.catch(() => {});
});
