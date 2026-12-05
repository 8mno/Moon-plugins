// Runs smoke.js (the plugin against a mock Discord, no network) and checks what it did.
//   node test/check.js
const { execFileSync } = require('child_process');
const path = require('path');
const out = execFileSync('node', [path.join(__dirname, 'smoke.js')], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
const unit = (() => { try { return { out: execFileSync('node', [path.join(__dirname, 'unit.js')], { encoding: 'utf8' }), ok: true }; } catch (e) { return { out: String(e.stdout || e.message), ok: false }; } })();
if (!unit.ok) console.log(unit.out);
const rl = (() => { try { return { out: execFileSync('node', [path.join(__dirname, 'ratelimit.js')], { encoding: 'utf8' }), ok: true }; } catch (e) { return { out: String(e.stdout || e.message), ok: false }; } })();
if (!rl.ok) console.log(rl.out);
const outAA = execFileSync('node', [path.join(__dirname, 'smoke.js')], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { QI_AUTOACCEPT: '1' }) });
const outNoAlert = execFileSync('node', [path.join(__dirname, 'smoke.js')], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, { QI_NOALERT: '1' }) });
const checks = [
  ['live checks stay within the per-run limit', (o) => { const m = /probed ids: (\d+)/.exec(o); return !!m && Number(m[1]) <= 8; }],
  ['auto-accept is off by default', (o) => !/toast QI_AUTO/.test(o)],
  ['auto-accept tries new quests when switched on', () => /toast QI_AUTO(FAIL)?_\d+/.test(outAA)],
  ['unit tests pass (node test/unit.js)', () => unit.ok],
  ['a 429 on accept gets recorded as a rate limit, the same as a 429 on claim (node test/ratelimit.js)', () => rl.ok],
  ['manifest version is in index.js', () => require('fs').readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8').includes("PLUGIN_VERSION = '" + require('../manifest.json').version + "'")],
  ['health check and report rows are shown', (o) => /Copy report/.test(o) && /Discord HTTP client/.test(o)],
  ['loads the quest list without Discord\'s Quests screen', /\d+ quests: \d+ available, \d+ hidden by client/],
  ['accepts hidden quests with location 12', /\/enroll \{"location":12,"metadata_sealed":"M1","traffic_metadata_sealed":"S1"\}|\/enroll \{"location":12/],
  ['claims a finished quest exactly once', (o) => (o.match(/toast QI_CLAIM_11111/g) || []).length === 1],
  ['a background auto-claim also asks Discord\'s own store to reload, not just ours', (o) => /fetchCurrent/.test(o)],
  // Three separate things each nudge Discord's own fetchCurrentQuests() in this run: plugin startup itself,
  // a newly-noticed quest, and a successful background auto-claim. Startup used to only do our own GET, which
  // meant a cold start that never visited Discord's native Quests screen left its own store never refreshed.
  ['startup nudges Discord\'s own store too, not just our own quest list GET', (o) => (o.match(/fetchCurrent/g) || []).length >= 3],
  ['a newly-noticed quest nudges Discord\'s own store even with "alert me about new quests" off', () => !/toast QI_NEW/.test(outNoAlert) && /fetchCurrent/.test(outNoAlert)],
  ['shows the finished quest as ready to claim', /ready to claim/],
  ['warns before a finished quest\'s reward (a separate, later deadline) expires unclaimed', (o) => /toast QI_CLAIMEXP_\d+:c3/.test(o)],
  ['index.js matches src/ (run node build.js)', () => require('../build.js').bundle() === require('fs').readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8')],
  ['has no plugin errors', (o) => !/^ERR /m.test(o)],
  // Every spot that teaches the plugin something about a quest (tracker-file fetch, single-quest probe,
  // a live refusal hit during accept/claim, learning a region from a real server answer) must persist the
  // whole accumulated map, never just what that one call found - storage replaces the "meta"/"gone"/
  // "locked"/"learned" keys outright rather than merging into them, so saving only the increment quietly
  // throws away everything learned in an earlier session (or even earlier in the same one) on the next
  // write to that key.
  ['quest recognition is persisted cumulatively, not just the latest increment', () => {
    const src = require('fs').readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    const noIncremental = !/storageRef\.set\(\s*\{\s*meta:\s*found/.test(src)
      && !/\{\s*gone:\s*one\s*\}/.test(src) && !/\{\s*locked:\s*one\s*\}/.test(src)
      && !/storageRef\.set\(\s*\{\s*learned:\s*one\s*\}/.test(src);
    const savesFullMeta = (src.match(/storageRef\.set\(\s*\{\s*meta:\s*metaMap/g) || []).length === 2;
    const savesFullGone = (src.match(/gone:\s*goneMap/g) || []).length === 2;
    const savesFullLocked = (src.match(/locked:\s*lockedMap/g) || []).length === 2;
    const savesFullLearned = (src.match(/storageRef\.set\(\s*\{\s*learned:\s*learnedMap/g) || []).length === 1;
    return noIncremental && savesFullMeta && savesFullGone && savesFullLocked && savesFullLearned;
  }]
];
let bad = 0;
checks.forEach(([name, test]) => {
  const ok = typeof test === 'function' ? test(out) : test.test(out);
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) bad++;
});
process.exit(bad ? 1 : 0);
