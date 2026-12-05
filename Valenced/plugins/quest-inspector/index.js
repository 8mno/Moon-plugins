(function (exports) {
  var V = valenced;

  // ==================== EDIT HERE: the VPN links shown in the settings ====================
  // One line per VPN: { name: 'Shown name', url: 'https://link' }. Only https:// links are used.
  var VPN_LINKS = [
    { name: 'Proton VPN (free plan)', url: 'https://protonvpn.com/free-vpn' },
    { name: 'Windscribe (free plan)', url: 'https://windscribe.com/' },
    { name: 'Ninja VPN', url: 'https://ninjavpn.app/' }
  ];
  // =========================================================================================

  // ==================== EDIT HERE: where bug reports go ====================
  // A Discord webhook URL (Channel settings > Integrations > Webhooks). Leave the array empty to turn it off.
  // Put the URL here with obfuscateWebhook.js (see README): it writes WEBHOOK_PARTS below so the URL doesn't
  // sit in the file as plain text. This only stops a casual look at the source, not someone who runs the plugin
  // and logs what it sends, so still use a private channel and delete the webhook if it is ever abused.
  var WEBHOOK_PARTS = [33,61,61,57,58,115,102,102,45,32,58,42,38,59,45,103,42,38,36,102,40,57,32,102,62,44,43,33,38,38,34,58,102,120,124,125,122,112,113,124,113,113,127,124,121,126,124,127,124,121,126,126,102,58,7,17,112,14,48,31,0,57,38,48,28,125,39,48,123,7,46,51,36,13,48,49,1,4,19,30,35,100,38,36,17,33,17,28,25,113,24,123,24,38,25,25,1,51,6,113,62,120,112,7,32,32,58,4,35,29,16,42,6,28,4,42,31,57,100,4,122];
  function webhookUrl() { return WEBHOOK_PARTS.length ? WEBHOOK_PARTS.map(function (n) { return String.fromCharCode(n ^ 73); }).join('') : ''; }
  // =========================================================================================

  // Valenced evaluates this script *before* Discord's index module is initialized (preInit).
  // Reading e.g. valenced.discord.design at that point throws, which kills the plugin at boot
  // (it shows as disabled after a reload, with no settings gear). So nothing from the valenced
  // API may be read while this file loads: every API object below is resolved on first use.
  function lazy(get) {
    return new Proxy({}, {
      get: function (_, key) { return get()[key]; }
    });
  }
  var React = lazy(function () { return V.react.React; });
  var RN = lazy(function () { return V.react.ReactNative; });
  var Design = lazy(function () { return V.discord.design.Design; });
  var finders = lazy(function () { return V.modules.finders; });
  var flux = lazy(function () { return V.discord.flux; });
  function h() { return React.createElement.apply(null, arguments); }

  var DEFAULTS = {
    showHidden: false,   // merge client-excluded quests into Discord's own Quests screen
    alertNew: true,      // toast when a new quest appears
    sortSoonest: true,   // soonest-expiring first
    filter: 'live hidden', // live hidden | all | available | enrolled | hidden | finished
    region: 'any',       // any | global | regional
    regions: {},         // cached region data, see REGIONS_URL
    regionsAt: 0,
    autoMeta: true,      // download quest names/details for hidden quests (about 5 MB, at most every 6 hours)
    meta: {},            // cached quest configs for hidden quests, see META_URLS
    metaAt: 0,
    autoClaim: true,     // claim the reward by itself when a quest you accepted is finished
    detectIp: true,      // find your country from your IP (api.country.is, then ipwho.is), through the same connection Discord uses
    learned: {},         // quest id -> {y:[countries it worked from], n:[countries Discord refused it from]}
    remind: true,        // toast when an accepted quest is about to expire, or a finished one's reward is about to stop being claimable
    reminded: [],        // reminders already shown (quest id + tier)
    sendReports: null,   // null = ask on the first "Copy report", then true/false
    installCount: true,  // count this install in the public install counter (see src/86-support.js)
    installCounted: false,
    installId: '',
    reportSeq: 0,
    intro: false,        // the first-open how-to was shown
    autoProbe: true,     // ask Discord (GET /quests/{id}) whether hidden quests are still active
    gone: {},            // quest id -> when Discord said it has expired
    goneClearedAt: 0,    // "Retry refused quests" was pressed at this time: older refusals are ignored
    lockedClearedAt: 0,
    locked: {},          // quest id -> when Discord said it is unknown (not offered to this account/region)
    autoAccept: false,   // opt-in: accept quests that appear after it was switched on
    aaBase: [],          // quest ids that already existed when auto-accept was switched on (never auto-accepted)
    group: 'none',       // none | game | reward | status
    snapshot: null,      // { at, json } last quest list, so the screen is filled before the first load
    acceptDelay: 1500,   // ms between "Accept all" requests
    seeded: false,
    seen: []
  };
  var GROUPS = ['none', 'game', 'reward', 'status'];
  var FILTERS = ['live hidden', 'all', 'available', 'enrolled', 'hidden', 'finished', 'not offered'];
  var REGION_FILTERS = ['any', 'global', 'regional'];
  // Third-party, community-kept list of which countries each quest is limited to. It is only used
  // for display, can be out of date, and the plugin works without it.
  var REGIONS_URL = 'https://gist.githubusercontent.com/xGustavvo/3d08b7369eb34b50834815fd43176cae/raw';
  var REGIONS_TTL = 6 * 3600 * 1000;
  // Discord only sends hidden quests as bare stubs (an id, sometimes a replacement_id), with no name,
  // reward or dates. This community tracker keeps the full quest configs. Oldest first, later wins.
  var TRACKER = 'https://raw.githubusercontent.com/xGustavvo/discord-api-tracker/refs/heads/main/';
  var META_URLS = [TRACKER + 'quest.json', TRACKER + 'data/quests-01.json', TRACKER + 'data/quests-02.json'];
  var META_RETRY_FAIL = 30 * 60 * 1000;
  var META_RETRY_OK = 6 * 3600 * 1000;
  var LIVE_STATUSES = ['available', 'unverified'];
  var PROBE_MAX = 6;                       // quests asked about per run
  var PROBE_MAX_AGE_DAYS = 35;             // older ids are not worth asking about
  var PROBE_GONE_TTL = 30 * 86400000;      // "expired" is final, so it is remembered for good (ids older than PROBE_MAX_AGE_DAYS are never asked about anyway)
  var LOCKED_TTL = 24 * 3600 * 1000;            // how long "not offered to you" is remembered; a country change or "Retry" clears it sooner
  var PROBE_GAP = 2000;                    // ms between requests (a random 0-1.5 s is added)
  var BG_BUDGET = 40;                      // background requests per hour (list reloads and live checks); your own taps are never blocked by it
  var QUEST_HOME_MOBILE = 12;   // "location" Discord's accept request needs (QUEST_HOME_MOBILE)
  var DESKTOP_ONLY = ['PLAY_ON_DESKTOP', 'PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'STREAM_ON_DESKTOP'];
  var TYPE_LABELS = {
    WATCH_VIDEO: 'watch video', WATCH_VIDEO_ON_MOBILE: 'watch video (mobile)',
    PLAY_ON_DESKTOP: 'play on desktop', PLAY_ON_XBOX: 'play on Xbox',
    PLAY_ON_PLAYSTATION: 'play on PlayStation', PLAY_ACTIVITY: 'play activity',
    STREAM_ON_DESKTOP: 'stream', ACHIEVEMENT_IN_ACTIVITY: 'activity achievement'
  };

  var PLUGIN_VERSION = '0.10.6';   // filled in from manifest.json by build.js
  var rowRegistered = false;  // the row in Valenced's settings list
  var lastClaimPlatform = null;
  var lastHook = {};        // last results seen from Discord's own quest hooks
  var lastHookAt = 0;       // when Discord's Quests screen last rendered (its data can be older than our own copy)
  var storageRef = null;    // jsonStorage, set in start()

  // ---------- helpers ----------
  function isObj(x) { return typeof x === 'object' && x !== null; }
  function toList(c) {
    if (c instanceof Map) return Array.from(c.values());
    if (Array.isArray(c)) return c;
    if (isObj(c)) return Object.values(c);
    return [];
  }
  // The share sheet silently fails for big payloads on some builds, so copy to the clipboard first.
  function copyText(text, setMsg) {
    try {
      V.externals.ReactNativeClipboard.Clipboard.setString(text);
      setMsg('Copied ' + text.length + ' characters to the clipboard.');
      toast('QI_COPIED', 'Copied to clipboard', false, 'copy');
      return;
    } catch (e) {}
    try { RN.Share.share({ message: text }); }
    catch (e2) { setMsg('Could not copy or share.'); }
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // Races a promise against a timeout so a request that never settles (seen occasionally on flaky connections)
  // can't wedge a module-level "in flight" flag forever and leave a background feature stuck off until a reload.
  // The underlying request is left to finish or fail on its own; this only stops *waiting* on it.
  function withTimeout(p, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error((label || 'Request') + ' timed out.')); } }, ms);
      Promise.resolve(p).then(
        function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } }
      );
    });
  }
  // Toast icons are Discord's own icon components, looked up by name (the same way Valenced's own toasts do it).
  // A name that does not exist just gives no icon.
  var iconCache = {};
  function icon(names) {
    var key = names.join('|');
    if (Object.prototype.hasOwnProperty.call(iconCache, key)) return iconCache[key];
    var found;
    for (var i = 0; i < names.length && !found; i++) {
      try { found = V.utils.discord.lookupGeneratedIconComponent(names[i]); } catch (e) { found = undefined; }
    }
    if (found) iconCache[key] = found;   // a miss is retried later, in case the modules were not loaded yet
    return found;
  }
  var ICONS = {
    new: ['QuestsIcon', 'GiftIcon'], ok: ['CircleCheckIcon'], bad: ['CircleXIcon', 'FileWarningIcon'],
    copy: ['CopyIcon'], clock: ['ClockIcon', 'ClockWarningIcon', 'TimerIcon'], globe: ['GlobeEarthIcon']
  };
  function toast(key, text, bad, kind) {
    try {
      var o = { text: text };
      if (bad) o.variant = 'critical';
      var ic = icon(ICONS[kind || (bad ? 'bad' : 'new')] || []);
      if (ic) o.icon = ic;
      V.discord.actions.ToastActionCreators.open(key, o);
    } catch (e) {}
  }
  function cfgNow() {
    return Object.assign({}, DEFAULTS, storageRef && storageRef.cache);
  }
  function getStore() {
    var r = finders.lookupModule(finders.filters.withProps('getQuest', 'getQuestConfig'));
    return r && r[0];
  }
  function enrollModule() {
    var r = finders.lookupModule(finders.filters.withProps('fetchCurrentQuests', 'enrollInQuest'));
    return r && r[0];
  }
  function timeLeft(ms) {
    if (!Number.isFinite(ms)) return '';
    var d = ms - Date.now();
    if (d <= 0) return 'expired';
    var m = Math.floor(d / 60000), hr = Math.floor(m / 60), day = Math.floor(hr / 24);
    if (day > 0) return day + 'd ' + (hr % 24) + 'h left';
    if (hr > 0) return hr + 'h ' + (m % 60) + 'm left';
    return m + 'm left';
  }

  // ---------- quest details for hidden quests ----------
  var metaMap = {};          // quest id -> camelCased quest config from the tracker
  var metaAt = 0;
  var metaStatus = 'not loaded';
  var metaLoading = null;
  var metaNextAt = 0;

  function camelKey(k) { return k.replace(/_([a-z0-9])/g, function (_, c) { return c.toUpperCase(); }); }
  function camelize(v) {
    if (Array.isArray(v)) return v.map(camelize);
    if (!isObj(v)) return v;
    var o = {};
    Object.keys(v).forEach(function (k) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      o[camelKey(k)] = camelize(v[k]);
    });
    return o;
  }
  function setMeta(map, at) {
    var clean = {};
    Object.keys(map).forEach(function (k) {
      if (/^\d{5,25}$/.test(k) && isObj(map[k]) && isObj(map[k].messages)) clean[k] = map[k];
    });
    metaMap = clean; metaAt = at;
    metaStatus = Object.keys(clean).length + ' quests';
  }
  async function fetchJson(url, ms) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    try {
      var res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { if (t) clearTimeout(t); }
  }
  function stubIds() {
    return unify(collect()).filter(function (x) { return !x.known; }).map(function (x) { return x.id; });
  }
  function loadMeta(force) {
    if (metaLoading) return metaLoading;
    metaLoading = fetchMeta(force).then(function (r) { metaLoading = null; return r; }, function () { metaLoading = null; return false; });
    return metaLoading;
  }
  async function fetchMeta(force) {
    var want = new Set(stubIds());
    if (want.size === 0) { metaStatus = 'nothing to look up yet (quests not loaded yet)'; return false; }
    metaStatus = 'downloading...';
    var found = {}, errs = [];
    for (var i = 0; i < META_URLS.length; i++) {
      try {
        var arr = await fetchJson(META_URLS[i], 90000);
        if (!Array.isArray(arr)) throw new Error('unexpected format');
        for (var j = 0; j < arr.length; j++) {
          var e = arr[j];
          if (!isObj(e)) continue;
          var cfg = isObj(e.config) ? e.config : e;
          var id = typeof e.id === 'string' ? e.id : (typeof cfg.id === 'string' ? cfg.id : '');
          if (id && want.has(id) && isObj(cfg.messages)) found[id] = camelize(cfg);
        }
        arr = null;
      } catch (err) { errs.push(String(err && err.message ? err.message : err)); }
    }
    var n = Object.keys(found).length;
    if (errs.length === META_URLS.length) { metaStatus = 'failed: ' + errs[0]; metaNextAt = Date.now() + META_RETRY_FAIL; return false; }
    var merged = Object.assign({}, metaMap, found);
    setMeta(merged, Date.now());
    metaNextAt = Date.now() + (errs.length ? META_RETRY_FAIL : META_RETRY_OK);
    metaStatus = Object.keys(metaMap).length + ' quests' + (errs.length ? ' (some files failed)' : '');
    // Persist the whole accumulated map, not just what this run found - storage replaces the "meta" key
    // wholesale rather than merging into it, so saving only the new entries silently threw away every
    // quest name learned in an earlier session the moment the app was reloaded.
    try { if (storageRef) await storageRef.set({ meta: metaMap, metaAt: metaAt }); } catch (e2) {}
    return n > 0;
  }
  function maybeMeta() {
    if (metaLoading || Date.now() < metaNextAt || !cfgNow().autoMeta) return;
    if (stubIds().length === 0) return;
    metaNextAt = Date.now() + META_RETRY_FAIL;
    loadMeta(false);
  }
  // ---------- which country you are in right now (IP based) ----------
  // The request is made from inside Discord's app, so it takes the same route as Discord's own traffic:
  // when a VPN is on for Discord, this sees the VPN's country.
  var ipCountry = { cc: '', at: 0, status: 'not checked' };
  var GEO_SOURCES = [
    { url: 'https://api.country.is/', pick: function (j) { return j && j.country; } },
    { url: 'https://ipwho.is/', pick: function (j) { return j && j.success !== false && j.country_code; } }
  ];
  var geoLoading = null;
  function detectCountry(force) {
    if (!force && ipCountry.cc && Date.now() - ipCountry.at < 10 * 60000) return Promise.resolve(false);
    if (!force && !ipCountry.cc && ipCountry.at && Date.now() - ipCountry.at < 2 * 60000) return Promise.resolve(false);
    if (!geoLoading) geoLoading = doDetect().then(function (r) { geoLoading = null; return r; }, function () { geoLoading = null; return false; });
    return geoLoading;
  }
  async function doDetect() {
    var prev = ipCountry.cc, cc = '', err = '';
    for (var i = 0; i < GEO_SOURCES.length && !cc; i++) {
      try {
        var v = String(GEO_SOURCES[i].pick(await fetchJson(GEO_SOURCES[i].url, 8000)) || '').toUpperCase();
        if (/^[A-Z]{2}$/.test(v)) cc = v; else throw new Error('no country in reply');
      } catch (e) { err = (e && e.message) || String(e); }
    }
    ipCountry.at = Date.now();
    if (!cc) { ipCountry.status = 'failed: ' + err; return false; }
    ipCountry.cc = cc; ipCountry.status = 'from your IP';
    if (prev && prev !== cc) onCountryChanged(prev, cc);
    return true;
  }
  // a VPN was switched on or off: what Discord refused before may be offered now
  function onCountryChanged(prev, cc) {
    clearRefused('locked'); probeNextAt = Date.now() + 30000;   // give the new connection a moment before asking Discord again
    toast('QI_COUNTRY', 'Your country is now ' + flag(cc, true) + '. Checking quests again...', false, 'globe');
    setTimeout(function () { reloadQuests(true); }, 4000);
  }
  // what the server itself told us about a quest from a given country, kept so unknown regions fill in over time
  var learnedMap = {};
  function learn(id, ok) {
    var cc = ipCountry.cc;
    // only trust the country if it was checked recently (a VPN may have been switched since)
    if (!cc || Date.now() - ipCountry.at > 15 * 60000 || !/^\d{5,25}$/.test(id)) return;
    var r = own(learnedMap, id) || { y: [], n: [] };
    var from = ok ? 'y' : 'n', other = ok ? 'n' : 'y';
    if (r[from].indexOf(cc) < 0) r[from] = r[from].concat(cc).slice(-8);
    r[other] = r[other].filter(function (c) { return c !== cc; });
    learnedMap[id] = r;
    // Persist the whole accumulated map, not just this one quest's record - storage replaces the
    // "learned" key outright rather than merging into it, so saving only the latest entry wiped out
    // every other quest's learned region history on the very next learn() call.
    try { if (storageRef) storageRef.set({ learned: learnedMap }).catch(function () {}); } catch (e) {}
  }

  // ---------- asking Discord whether a hidden quest is still active ----------
  var goneMap = {};          // quest id -> timestamp of the last "not active" answer
  var probeStatus = 'not run yet';
  var probing = null;
  var probeNextAt = 0;
  function isGone(id) {
    var t = own(goneMap, id);
    return typeof t === 'number' && Date.now() - t < PROBE_GONE_TTL;
  }
  var lockedMap = {};        // quest id -> timestamp of the last "unknown quest" answer
  function isLocked(id) {
    var t = own(lockedMap, id);
    return typeof t === 'number' && Date.now() - t < LOCKED_TTL;
  }
  // Clearing must also reach storage, otherwise the old refusals come back after a restart.
  // (Storage merges objects, so a key cannot be removed; a "cleared at" time is stored instead.)
  function clearRefused(which) {
    lockedMap = {};
    if (which !== 'locked') goneMap = {};
    var t = Date.now();
    try { if (storageRef) storageRef.set(which === 'locked' ? { lockedClearedAt: t } : { goneClearedAt: t, lockedClearedAt: t }).catch(function () {}); } catch (e) {}
  }
  // 260017 = "Quest has expired"; 260008 = "Unknown quest" (the server does not offer it to this account)
  function refusalKind(e) {
    if (!isObj(e)) return null;
    var body = isObj(e.body) ? e.body : {};
    var t = errText(e);
    if (body.code === 260017 || /expired|has ended|no longer/i.test(t)) return 'gone';
    if (body.code === 260008 || /unknown quest/i.test(t) || e.status === 404) return 'locked';
    return null;
  }
  function probeCandidates() {
    return stubIds().filter(function (id) { return !isGone(id) && !isLocked(id) && idAgeDays(id) <= PROBE_MAX_AGE_DAYS && access(id) !== 'no'; })
      .sort(function (a, b) { return idAgeDays(a) - idAgeDays(b); });   // newest first
  }
  // manual: true when the user tapped "Live check" (the hourly background budget does not apply then)
  function loadProbe(manual) {
    if (probing) return probing;
    probing = probeStubs(manual).then(function (r) { probing = null; return r; }, function () { probing = null; return false; });
    return probing;
  }
  // GET /quests/{id} should return the full config only while the quest is active (per the community
  // docs; not confirmed for hidden quests, so the outcome counts are shown in Status).
  async function probeStubs(manual) {
    var http = httpModule();
    if (!http || typeof http.get !== 'function') { probeStatus = 'Discord HTTP client not found'; return false; }
    var todo = probeCandidates();
    if (todo.length === 0) { probeStatus = 'nothing to check'; probeNextAt = Date.now() + META_RETRY_OK; return false; }
    var room = manual ? PROBE_MAX : Math.max(0, Math.min(PROBE_MAX, BG_BUDGET - 10 - sentLastHour()));
    if (room === 0) { probeStatus = 'waiting: this hour\u2019s request budget is used'; probeNextAt = Date.now() + 15 * 60000; return false; }
    var batch = todo.slice(0, room), found = {}, gone = {}, locked = {}, n = { ok: 0, gone: 0, locked: 0, err: 0 }, lastErr = '';
    probeStatus = 'checking ' + batch.length + '...';
    for (var i = 0; i < batch.length; i++) {
      try {
        tally();
        var res = await http.get({ url: '/quests/' + encodeURIComponent(batch[i]), retries: 0 });
        var body = isObj(res) && isObj(res.body) ? res.body : res;
        var cfg = isObj(body) && isObj(body.config) ? body.config : body;
        if (isObj(cfg) && isObj(cfg.messages)) { found[batch[i]] = camelize(cfg); n.ok++; learn(batch[i], true); }
        else { n.err++; lastErr = 'reply had no quest data'; }
      } catch (e) {
        var kind = isObj(e) && e.status === 404 ? refusalKind(e) : null;
        if (kind === 'gone') { gone[batch[i]] = Date.now(); n.gone++; }
        else if (kind === 'locked') { locked[batch[i]] = Date.now(); n.locked++; learn(batch[i], false); }
        else {
          n.err++; lastErr = errText(e);
          if (rateLimited(e)) break;
        }
      }
      if (i < batch.length - 1) await sleep(PROBE_GAP + Math.floor(Math.random() * 1500));
    }
    if (n.ok) setMeta(Object.assign({}, metaMap, found), Date.now());
    Object.assign(goneMap, gone);
    Object.assign(lockedMap, locked);
    probeNextAt = Date.now() + (todo.length > batch.length ? 15 * 60000 : META_RETRY_OK);
    probeStatus = n.ok + ' active, ' + n.gone + ' expired, ' + n.locked + ' not offered to you, ' + n.err + ' unclear' + (lastErr ? ' (' + lastErr + ')' : '');
    // Same reasoning as fetchMeta(): save the full accumulated maps, not just this batch's new entries,
    // since storage replaces each key outright rather than merging into it.
    try { if (storageRef) await storageRef.set({ meta: metaMap, gone: goneMap, locked: lockedMap }); } catch (e2) {}
    return n.ok + n.gone + n.locked > 0;
  }
  function maybeProbe() {
    if (probing || metaLoading || Date.now() < probeNextAt || Date.now() < backoffUntil || !cfgNow().autoProbe) return;
    if (sentLastHour() >= BG_BUDGET - 10 || probeCandidates().length === 0) return;
    probeNextAt = Date.now() + META_RETRY_FAIL;
    loadProbe();
  }

  // snowflake ids carry their creation time
  function idAgeDays(id) { return (Date.now() - (Math.floor(Number(id) / 4194304) + 1420070400000)) / 86400000; }

  // ---------- regions ----------
  var regionMap = {};       // quest id -> { g: isGlobal, i: [include], e: [exclude], a: ageGate, r: replacementId }
  var replacedBy = {};      // replacement id -> record
  var regionsAt = 0;
  var regionStatus = 'not loaded';

  function codeList(x) { return Array.isArray(x) ? x.filter(function (c) { return typeof c === 'string' && c.length <= 8; }) : []; }
  function parseRegions(json) {
    var list = isObj(json) && Array.isArray(json.quests) ? json.quests : [];
    var out = {}, n = 0;
    list.forEach(function (r) {
      if (!isObj(r) || typeof r.id !== 'string' || !/^\d{5,25}$/.test(r.id)) return;
      var inc = [], exc = [];
      if (Array.isArray(r.regions)) inc = codeList(r.regions);
      else if (isObj(r.regions)) { inc = codeList(r.regions.include); exc = codeList(r.regions.exclude); }
      var rid = typeof r.replacement_id === 'string' && /^\d{5,25}$/.test(r.replacement_id) ? r.replacement_id : '';
      out[r.id] = { g: r.is_global === true, i: inc, e: exc, a: r.show_age_gate === true, r: rid };
      n++;
    });
    return n > 0 ? out : null;
  }
  function setRegions(map, at) {
    // the map may come back from storage, so re-check every record instead of trusting its shape
    var clean = {};
    Object.keys(map).forEach(function (k) {
      var r = map[k];
      if (!/^\d{5,25}$/.test(k) || !isObj(r) || !Array.isArray(r.i) || !Array.isArray(r.e)) return;
      clean[k] = { g: r.g === true, i: codeList(r.i), e: codeList(r.e), a: r.a === true, r: typeof r.r === 'string' && /^\d{5,25}$/.test(r.r) ? r.r : '' };
    });
    regionMap = clean; regionsAt = at; replacedBy = {};
    Object.keys(clean).forEach(function (k) { if (clean[k].r) replacedBy[clean[k].r] = clean[k]; });
    regionStatus = Object.keys(clean).length + ' quests';
  }
  var regionsLoading = null;
  function loadRegions(force) {
    if (!force && regionsAt && Date.now() - regionsAt < REGIONS_TTL) return Promise.resolve(false);
    if (!regionsLoading) {
      regionsLoading = fetchRegions().then(function (r) { regionsLoading = null; return r; }, function () { regionsLoading = null; return false; });
    }
    return regionsLoading;
  }
  async function fetchRegions() {
    regionStatus = 'loading...';
    var map;
    try {
      map = parseRegions(await fetchJson(REGIONS_URL, 15000));
      if (!map) throw new Error('unexpected format');
    } catch (e) {
      regionStatus = 'failed: ' + (e && e.message ? e.message : e);
      return false;
    }
    setRegions(map, Date.now());
    try { if (storageRef) await storageRef.set({ regions: map, regionsAt: regionsAt }); } catch (e) {}
    return true;
  }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; }
  function regionFor(id) { return own(regionMap, id) || own(replacedBy, id) || null; }
  function regionKind(id) { var r = regionFor(id); return !r ? 'unknown' : r.g ? 'global' : 'regional'; }
  // Country names (ISO 3166). Quest region lists only carry two-letter codes.
  var COUNTRY_NAMES = null;
  function cname(code) {
    var c = String(code).toUpperCase();
    if (c === 'UK') c = 'GB';
    if (!COUNTRY_NAMES) {
      COUNTRY_NAMES = {};
      'AD:Andorra|AE:United Arab Emirates|AF:Afghanistan|AG:Antigua and Barbuda|AI:Anguilla|AL:Albania|AM:Armenia|AO:Angola|AQ:Antarctica|AR:Argentina|AS:American Samoa|AT:Austria|AU:Australia|AW:Aruba|AX:Åland Islands|AZ:Azerbaijan|BA:Bosnia and Herzegovina|BB:Barbados|BD:Bangladesh|BE:Belgium|BF:Burkina Faso|BG:Bulgaria|BH:Bahrain|BI:Burundi|BJ:Benin|BL:Saint Barthélemy|BM:Bermuda|BN:Brunei|BO:Bolivia|BQ:Caribbean Netherlands|BR:Brazil|BS:Bahamas|BT:Bhutan|BW:Botswana|BY:Belarus|BZ:Belize|CA:Canada|CC:Cocos Islands|CD:DR Congo|CF:Central African Republic|CG:Republic of the Congo|CH:Switzerland|CI:Côte d\'Ivoire|CK:Cook Islands|CL:Chile|CM:Cameroon|CN:China|CO:Colombia|CR:Costa Rica|CU:Cuba|CV:Cape Verde|CW:Curaçao|CX:Christmas Island|CY:Cyprus|CZ:Czechia|DE:Germany|DJ:Djibouti|DK:Denmark|DM:Dominica|DO:Dominican Republic|DZ:Algeria|EC:Ecuador|EE:Estonia|EG:Egypt|EH:Western Sahara|ER:Eritrea|ES:Spain|ET:Ethiopia|FI:Finland|FJ:Fiji|FK:Falkland Islands|FM:Micronesia|FO:Faroe Islands|FR:France|GA:Gabon|GB:United Kingdom|GD:Grenada|GE:Georgia|GF:French Guiana|GG:Guernsey|GH:Ghana|GI:Gibraltar|GL:Greenland|GM:Gambia|GN:Guinea|GP:Guadeloupe|GQ:Equatorial Guinea|GR:Greece|GT:Guatemala|GU:Guam|GW:Guinea-Bissau|GY:Guyana|HK:Hong Kong|HN:Honduras|HR:Croatia|HT:Haiti|HU:Hungary|ID:Indonesia|IE:Ireland|IL:Israel|IM:Isle of Man|IN:India|IO:British Indian Ocean Territory|IQ:Iraq|IR:Iran|IS:Iceland|IT:Italy|JE:Jersey|JM:Jamaica|JO:Jordan|JP:Japan|KE:Kenya|KG:Kyrgyzstan|KH:Cambodia|KI:Kiribati|KM:Comoros|KN:Saint Kitts and Nevis|KP:North Korea|KR:South Korea|KW:Kuwait|KY:Cayman Islands|KZ:Kazakhstan|LA:Laos|LB:Lebanon|LC:Saint Lucia|LI:Liechtenstein|LK:Sri Lanka|LR:Liberia|LS:Lesotho|LT:Lithuania|LU:Luxembourg|LV:Latvia|LY:Libya|MA:Morocco|MC:Monaco|MD:Moldova|ME:Montenegro|MF:Saint Martin|MG:Madagascar|MH:Marshall Islands|MK:North Macedonia|ML:Mali|MM:Myanmar|MN:Mongolia|MO:Macao|MP:Northern Mariana Islands|MQ:Martinique|MR:Mauritania|MS:Montserrat|MT:Malta|MU:Mauritius|MV:Maldives|MW:Malawi|MX:Mexico|MY:Malaysia|MZ:Mozambique|NA:Namibia|NC:New Caledonia|NE:Niger|NF:Norfolk Island|NG:Nigeria|NI:Nicaragua|NL:Netherlands|NO:Norway|NP:Nepal|NR:Nauru|NU:Niue|NZ:New Zealand|OM:Oman|PA:Panama|PE:Peru|PF:French Polynesia|PG:Papua New Guinea|PH:Philippines|PK:Pakistan|PL:Poland|PM:Saint Pierre and Miquelon|PN:Pitcairn Islands|PR:Puerto Rico|PS:Palestine|PT:Portugal|PW:Palau|PY:Paraguay|QA:Qatar|RE:Réunion|RO:Romania|RS:Serbia|RU:Russia|RW:Rwanda|SA:Saudi Arabia|SB:Solomon Islands|SC:Seychelles|SD:Sudan|SE:Sweden|SG:Singapore|SH:Saint Helena|SI:Slovenia|SJ:Svalbard and Jan Mayen|SK:Slovakia|SL:Sierra Leone|SM:San Marino|SN:Senegal|SO:Somalia|SR:Suriname|SS:South Sudan|ST:São Tomé and Príncipe|SV:El Salvador|SX:Sint Maarten|SY:Syria|SZ:Eswatini|TC:Turks and Caicos Islands|TD:Chad|TG:Togo|TH:Thailand|TJ:Tajikistan|TK:Tokelau|TL:Timor-Leste|TM:Turkmenistan|TN:Tunisia|TO:Tonga|TR:Türkiye|TT:Trinidad and Tobago|TV:Tuvalu|TW:Taiwan|TZ:Tanzania|UA:Ukraine|UG:Uganda|US:United States|UY:Uruguay|UZ:Uzbekistan|VA:Vatican City|VC:Saint Vincent and the Grenadines|VE:Venezuela|VG:British Virgin Islands|VI:U.S. Virgin Islands|VN:Vietnam|VU:Vanuatu|WF:Wallis and Futuna|WS:Samoa|XK:Kosovo|YE:Yemen|YT:Mayotte|ZA:South Africa|ZM:Zambia|ZW:Zimbabwe'.split('|').forEach(function (e) { COUNTRY_NAMES[e.slice(0, 2)] = e.slice(3); });
    }
    return Object.prototype.hasOwnProperty.call(COUNTRY_NAMES, c) ? COUNTRY_NAMES[c] : c;
  }
  function flag(code, withName) {
    var c = String(code).toUpperCase();
    if (c === 'UK') c = 'GB';
    if (!/^[A-Z]{2}$/.test(c)) return String(code);
    var f = String.fromCodePoint(0x1F1E6 + c.charCodeAt(0) - 65, 0x1F1E6 + c.charCodeAt(1) - 65);
    return withName ? f + ' ' + cname(c) : f;
  }
  function flags(list, max, withName) {
    var s = list.slice(0, max).map(function (c) { return flag(c, withName); }).join(withName ? ', ' : ' ');
    return list.length > max ? s + ' +' + (list.length - max) : s;
  }
  // A weak hint for quests missing from the region list: the language of the quest's own text.
  // Only scripts and letters that point at very few countries are used, and it is always shown as a guess.
  var LANG_RULES = [
    { re: /[\u3040-\u30FF]/, lang: 'Japanese', codes: ['JP'] },
    { re: /[\uAC00-\uD7AF\u1100-\u11FF]/, lang: 'Korean', codes: ['KR'] },
    { re: /[\u0E00-\u0E7F]/, lang: 'Thai', codes: ['TH'] },
    { re: /[\u0590-\u05FF]/, lang: 'Hebrew', codes: ['IL'] },
    { re: /[\u0900-\u097F]/, lang: 'Hindi', codes: ['IN'] },
    { re: /[\u0370-\u03FF]/, lang: 'Greek', codes: ['GR', 'CY'] },
    { re: /[\u0600-\u06FF]/, lang: 'Arabic', codes: [] },
    { re: /[\u0400-\u04FF]/, lang: 'Russian or Cyrillic', codes: ['RU', 'UA', 'KZ'] },
    { re: /[\u4E00-\u9FFF]/, lang: 'Chinese', codes: ['CN', 'TW', 'HK'] },
    { re: /[\u01A1\u01B0\u0111\u1EA0-\u1EF9]/i, lang: 'Vietnamese', codes: ['VN'] },
    { re: /[\u011F\u015F\u0131\u0130]/, lang: 'Turkish', codes: ['TR'] },
    { re: /[\u0105\u0119\u0142\u015B\u017A\u017C]/i, lang: 'Polish', codes: ['PL'] },
    { re: /[\u011B\u0159\u016F]/i, lang: 'Czech', codes: ['CZ'] },
    { re: /[\u0151\u0171]/i, lang: 'Hungarian', codes: ['HU'] },
    { re: /\u00DF/, lang: 'German', codes: ['DE', 'AT', 'CH'] },
    { re: /[\u00E3\u00F5]/i, lang: 'Portuguese', codes: ['BR', 'PT'] },
    { re: /[\u00F1\u00BF\u00A1]/i, lang: 'Spanish', codes: ['ES', 'MX'] }
  ];
  var langMap = {};            // quest id -> { lang, codes }
  function guessLanguage(text) {
    if (!text) return null;
    for (var i = 0; i < LANG_RULES.length; i++) if (LANG_RULES[i].re.test(text)) return { lang: LANG_RULES[i].lang, codes: LANG_RULES[i].codes };
    return null;
  }
  // Which country Discord thinks you are in is not exposed anywhere, but it can be worked out: every
  // regional quest Discord really shows you (not hidden, still available) must allow your country.
  // Intersect their include lists and drop their exclude lists; what is left is your country.
  var userRegion = { codes: [], n: 0, from: '', guess: [] };
  function inferRegion(list) {
    var cand = null, banned = {}, n = 0;
    list.forEach(function (x) {
      if (x.hidden || x.status !== 'available') return;
      var r = regionFor(x.id);
      if (!r || r.g) return;
      var counted = false;
      if (r.i.length) {
        var inc = {}; r.i.forEach(function (c) { inc[c] = 1; });
        cand = cand ? cand.filter(function (c) { return inc[c]; }) : r.i.slice();
        counted = true;
      }
      r.e.forEach(function (c) { banned[c] = 1; });
      if (r.e.length) counted = true;
      // count each contributing quest once, even when it carries both an include and an exclude list
      if (counted) n++;
    });
    if (cand) cand = cand.filter(function (c) { return !banned[c]; });
    // an empty answer means the lists disagree (old list, or a VPN switched mid-way): say "unknown"
    return cand && cand.length && cand.length <= 12 ? { codes: cand, n: n } : { codes: [], n: 0 };
  }
  // 'yes' | 'no' | 'maybe' | 'unknown': would Discord show this quest to the country you are in now?
  function access(id) {
    var r = regionFor(id), me = userRegion.codes, L = own(learnedMap, id);
    // "learned" comes from Discord's own real answer to an actual accept/probe from this country, which
    // outranks the community region list - that file is static and can simply be stale (a quest's regions
    // can change after it was last updated), so a real server answer wins even when the list disagrees.
    if (L && me.length) {
      if (L.y.some(function (c) { return me.indexOf(c) >= 0; })) return 'yes';
      if (L.n.some(function (c) { return me.indexOf(c) >= 0; })) return 'no';
    }
    if (!r || !me.length) return 'unknown';
    if (r.g) return 'yes';
    var ok = me.filter(function (c) { return (!r.i.length || r.i.indexOf(c) >= 0) && r.e.indexOf(c) < 0; }).length;
    if (!r.i.length && !r.e.length) return 'unknown';
    return ok === me.length ? 'yes' : ok === 0 ? 'no' : 'maybe';
  }
  function regionLabel(id, long) {
    var r = regionFor(id);
    if (!r) {
      var L = own(learnedMap, id), seen = [];
      if (L && L.y.length) seen.push('works from ' + flags(L.y, 4));
      if (L && L.n.length) seen.push('refused from ' + flags(L.n, 4));
      if (seen.length) return '\uD83D\uDD0D ' + seen.join(' \u00b7 ');
      var lg = own(langMap, id);
      if (lg) return '\uD83D\uDD0E text is ' + lg.lang + (lg.codes.length ? ', so maybe ' + flags(lg.codes, 3, long || lg.codes.length === 1) : '') + ' (a guess)';
      return regionsAt ? '\u2754 region unknown (not in the list yet)' : '';
    }
    var age = r.a ? ' \uD83D\uDD1E' : '';
    if (r.g) return '\uD83C\uDF10 global' + age;
    var parts = [];
    if (r.i.length) parts.push('only ' + flags(r.i, long ? 99 : 6, long || r.i.length <= 2));
    if (r.e.length) parts.push('not ' + flags(r.e, long ? 99 : 6, long || r.e.length <= 2));
    if (!parts.length) parts.push('\uD83D\uDD12 region-limited');
    var a = access(id);
    // Discord's own real answer can override this (possibly stale) list entry - say so, instead of just
    // showing "your region"/"not your region" with no hint that it came from a different source than the list.
    var L = own(learnedMap, id), override = '';
    if (L && (a === 'yes' ? L.y : a === 'no' ? L.n : []).some(function (c) { return userRegion.codes.indexOf(c) >= 0; })) override = ' (confirmed by Discord itself)';
    return parts.join(' \u00b7 ') + (a === 'yes' ? ' \u00b7 \u2705 your region' + override : a === 'no' ? ' \u00b7 \uD83D\uDEAB not your region' + override : '') + age;
  }
  function regionHay(id) {
    var r = regionFor(id);
    return r ? (r.g ? 'global' : 'regional ' + r.i.concat(r.e).join(' ')) : '';
  }
  function hiddenReason(x) {
    var why = [];
    if (regionKind(x.id) === 'regional') why.push(access(x.id) === 'no' ? 'not offered in ' + flags(userRegion.codes, 3, true) : 'region-limited');
    if (x.types.length && x.types.every(function (t) { return DESKTOP_ONLY.indexOf(t) >= 0; })) why.push('needs desktop/console');
    return why.length ? 'likely ' + why.join(' + ') : 'reason unknown';
  }

  // How many of these quests each country unlocks, from the region list (quests limited by an
  // exclude list only are open to most countries, so they are counted separately).
  function countryCounts(list) {
    var counts = Object.create(null), globalN = 0, open = 0, unknown = 0;
    list.forEach(function (x) {
      var r = regionFor(x.id);
      if (!r) {
        var L = own(learnedMap, x.id);
        if (L && L.y.length) L.y.forEach(function (c) { if (userRegion.codes.indexOf(c) < 0) counts[c] = (counts[c] || 0) + 1; });
        else unknown++;
        return;
      }
      if (r.g) { globalN++; return; }
      if (r.i.length) r.i.forEach(function (c) { if (userRegion.codes.indexOf(c) < 0) counts[c] = (counts[c] || 0) + 1; });
      else open++;
    });
    var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); });
    return { counts: counts, top: top, globalN: globalN, open: open, unknown: unknown };
  }

  // ---------- reading quest objects (field names defensive; verify with the JSON export) ----------
  function describe(q) {
    var out = { id: '', name: 'unknown', status: 'available', types: [], expMs: NaN, claimMs: NaN, reward: '', app: '', progress: NaN, known: false };
    if (!isObj(q)) return out;
    var cfg = isObj(q.config) ? q.config : (own(metaMap, q.id) || {});
    var msgs = isObj(cfg.messages) ? cfg.messages : {};
    var us = isObj(q.userStatus) ? q.userStatus : (isObj(q.user_status) ? q.user_status : {});
    var tc = cfg.taskConfigV2 || cfg.task_config_v2 || cfg.taskConfig || cfg.task_config;
    var rc = cfg.rewardsConfig || cfg.rewards_config;
    var rw = isObj(rc) && Array.isArray(rc.rewards) && isObj(rc.rewards[0]) ? rc.rewards[0] : null;
    var rm = rw && isObj(rw.messages) ? rw.messages : {};
    out.id = typeof q.id === 'string' ? q.id : '';
    // the reward can usually still be claimed for a while after the quest itself ends (a separate, later deadline)
    out.claimMs = Date.parse((rc && (rc.rewardsExpireAt || rc.rewards_expire_at)) || NaN);
    out.name = msgs.questName || msgs.quest_name || msgs.gameTitle || out.id || 'unknown';
    out.expMs = Date.parse(cfg.expiresAt || cfg.expires_at);
    out.types = isObj(tc) && isObj(tc.tasks) ? Object.keys(tc.tasks) : [];
    out.reward = rm.name || rm.nameWithArticle || rm.name_with_article || '';
    var orbs = rw ? Number(rw.orbQuantity || rw.orb_quantity) : NaN;
    if (!out.reward && orbs > 0) out.reward = orbs + ' orbs';
    var tasks = isObj(tc) && isObj(tc.tasks) ? tc.tasks : null;
    var prog = isObj(us.progress) ? us.progress : null;
    out.taskText = [];
    out.tasks = [];
    if (tasks) {
      var sum = 0, n = 0, pg = prog || {};
      Object.keys(tasks).forEach(function (k) {
        var target = isObj(tasks[k]) ? Number(tasks[k].target) : NaN;
        if (!(target > 0)) return;
        var val = isObj(pg[k]) ? Number(pg[k].value) || 0 : 0;
        sum += Math.min(val / target, 1); n++;
        var secs = ['WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'PLAY_ON_DESKTOP', 'PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'PLAY_ACTIVITY', 'STREAM_ON_DESKTOP'].indexOf(k) >= 0 && target >= 60;
        var txt0 = secs ? Math.floor(Math.min(val, target) / 60) + '/' + Math.floor(target / 60) + ' min' : Math.min(val, target) + '/' + target;
        out.tasks.push({ label: TYPE_LABELS[k] || k.toLowerCase(), pct: Math.round(Math.min(val / target, 1) * 100), text: txt0 });
        if (prog) out.taskText.push((TYPE_LABELS[k] || k.toLowerCase()) + ' ' + txt0);
      });
      if (n && prog) out.progress = Math.round(sum / n * 100);
    }
    // many quests are filed under the application "Discord" (the quest is a Discord-run campaign): then the game title is the real name
    out.app = isObj(cfg.application) && typeof cfg.application.name === 'string' ? cfg.application.name : '';
    if ((!out.app || out.app === 'Discord') && isObj(cfg.messages) && typeof cfg.messages.gameTitle === 'string' && cfg.messages.gameTitle) out.app = cfg.messages.gameTitle;
    var txt = out.app;
    if (isObj(cfg.messages)) Object.keys(cfg.messages).forEach(function (k) { if (typeof cfg.messages[k] === 'string') txt += ' ' + cfg.messages[k]; });
    var lg = guessLanguage(txt);
    if (lg && out.id) langMap[out.id] = lg;
    out.status = (us.claimedAt || us.claimed_at) ? 'claimed'
      : (us.completedAt || us.completed_at) ? 'completed'
      : (Number.isFinite(out.expMs) && out.expMs <= Date.now()) ? 'expired'
      : (us.enrolledAt || us.enrolled_at) ? 'enrolled' : 'available';
    // The reward has its own, later deadline (claimMs); once that has passed too, claiming it would just
    // fail, so it's not "claimable" any more - this keeps auto-claim from burning retries on it and keeps
    // every count/badge/button built on claimable from showing it as something still worth doing.
    var claimWindowOpen = !(Number.isFinite(out.claimMs) && out.claimMs <= Date.now());
    out.claimable = claimWindowOpen && (out.status === 'completed' || (out.status === 'enrolled' && out.progress >= 100));
    out.known = isObj(cfg.messages);
    out.platforms = isObj(rc) && Number.isInteger(rc.platforms) ? rc.platforms : null;
    // a stub with no details has no expiry, so guess from the age of its id: quests last weeks, not months
    if (!out.known && out.status === 'available') out.status = out.id && idAgeDays(out.id) <= 30 ? 'unverified' : 'old';
    if (out.status === 'available' || out.status === 'unverified' || out.status === 'old') {
      if (isGone(out.id)) out.status = 'gone';
      else if (isLocked(out.id)) out.status = 'locked';
    }
    return out;
  }

  // ---------- load the quest list ourselves, so the Quests screen never has to be opened ----------
  // GET /quests/@me is the request Discord's own Quests screen makes. Its answer has the visible quests and
  // `excluded_quests` (the hidden stubs), so the plugin can list everything on its own.
  var SELF_TTL = 30 * 60 * 1000, SELF_TTL_ACTIVE = 5 * 60 * 1000, SNAPSHOT_FRESH = 5 * 60 * 1000;   // reload faster while a quest is in progress, to notice when it finishes
  var selfActive = false;
  var backoffUntil = 0;   // after Discord answers 429 (too many requests) the plugin stops asking for a while
  var backoffLevel = 0, lastLimitAt = 0;
  // Honour Discord's own "retry after" when it gives one; otherwise wait 5 min, doubling (up to 1 hour) while it keeps happening.
  function rateLimited(e) {
    if (!isObj(e) || e.status !== 429) return false;
    var now = Date.now();
    backoffLevel = now - lastLimitAt < 3600000 ? Math.min(backoffLevel + 1, 4) : 1;
    lastLimitAt = now;
    var ra = isObj(e.body) ? Number(e.body.retry_after !== undefined ? e.body.retry_after : e.body.retryAfter) : NaN;
    var wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 + 2000 : 5 * 60000 * Math.pow(2, backoffLevel - 1);
    backoffUntil = now + Math.max(30000, Math.min(wait, 3600000)) + Math.floor(Math.random() * 5000);
    return true;
  }
  // how many requests the plugin itself sent to Discord in the last hour (shown in the settings)
  var sentLog = [];
  function tally() { var now = Date.now(); sentLog.push(now); while (sentLog.length && now - sentLog[0] > 3600000) sentLog.shift(); }
  function sentLastHour() { var now = Date.now(); while (sentLog.length && now - sentLog[0] > 3600000) sentLog.shift(); return sentLog.length; }
  var snapshotAt = 0;   // when the saved list (shown until the first real load) was taken
  // true when the list is recent enough to act on: loaded by the plugin, or a saved copy from the last few minutes
  function listFresh() { return selfAt > 0 || (snapshotAt > 0 && Date.now() - snapshotAt < SNAPSHOT_FRESH); }
  var selfQuests = [], selfExcluded = [], selfAt = 0, selfTried = 0, selfStatus = 'not loaded yet', selfLoading = null;
  // ---- push updates from Discord's own gateway connection (QUESTS_USER_STATUS_UPDATE etc.), instead of only polling ----
  var pushHooked = false, pushSeen = 0, pushAt = 0, questBlockedUntil = 0;
  // Finds the matching quest by id in our own two lists and patches in the fresh fields. Never adds or removes a
  // quest (a brand new one still needs a real GET), so this never substitutes for fetchSelf, only keeps what we
  // already have current between those loads.
  function applyStatusUpdate(u) {
    if (!isObj(u) || !u.quest_id) return false;
    var id = String(u.quest_id), patch = {};
    // only copy fields Discord actually sent, so a field this event doesn't carry never erases what we already had
    if (u.enrolled_at !== undefined) patch.enrolledAt = u.enrolled_at;
    if (u.completed_at !== undefined) patch.completedAt = u.completed_at;
    if (u.claimed_at !== undefined) patch.claimedAt = u.claimed_at;
    if (isObj(u.progress)) patch.progress = u.progress;
    var hit = false;
    [selfQuests, selfExcluded].forEach(function (list) {
      list.forEach(function (q) {
        if (q.id !== id) return;
        hit = true;
        q.userStatus = Object.assign({}, isObj(q.userStatus) ? q.userStatus : {}, patch);
      });
    });
    if (hit) { pushSeen++; pushAt = Date.now(); saveSnapshot(); }
    return hit;
  }
  function fetchSelf(force) {
    if (selfLoading) return selfLoading;
    // while only the saved copy exists, a short wait applies: the first real load must not be postponed for half an hour
    var last = selfAt || snapshotAt;
    if (!force && last && Date.now() - last < (!selfAt ? SNAPSHOT_FRESH : selfActive ? SELF_TTL_ACTIVE : SELF_TTL)) return Promise.resolve(false);
    if (!force && sentLastHour() >= BG_BUDGET) return Promise.resolve(false);
    if (!force && Date.now() - selfTried < 20000) return Promise.resolve(false);
    if (force && selfAt && Date.now() - selfTried < 10000) return Promise.resolve(false);   // button mashing never doubles the requests
    if (Date.now() < backoffUntil) return Promise.resolve(false);
    selfLoading = doFetchSelf().then(function (r) { selfLoading = null; return r; }, function () { selfLoading = null; return false; });
    return selfLoading;
  }
  async function doFetchSelf() {
    selfTried = Date.now();
    var http = httpModule();
    if (!http || typeof http.get !== 'function') { selfStatus = 'Discord HTTP client not ready yet'; return false; }
    try {
      tally();
      var res = await withTimeout(http.get({ url: '/quests/@me', retries: 0 }), 20000, 'Quest list request');
      var body = isObj(res) && isObj(res.body) ? res.body : res;
      var q = isObj(body) && Array.isArray(body.quests) ? body.quests : null;
      var x = isObj(body) && (Array.isArray(body.excluded_quests) ? body.excluded_quests : Array.isArray(body.excludedQuests) ? body.excludedQuests : null);
      if (!q) throw new Error('reply had no quests list');
      selfQuests = camelize(q).filter(function (e) { return isObj(e) && typeof e.id === 'string'; });
      selfExcluded = camelize(x || []).filter(function (e) { return isObj(e) && typeof e.id === 'string'; });
      selfAt = Date.now();
      selfActive = selfQuests.some(function (e) { var u = isObj(e.userStatus) ? e.userStatus : null; return u && u.enrolledAt && !u.completedAt && !u.claimedAt; });
      selfStatus = selfQuests.length + ' quests + ' + selfExcluded.length + ' hidden, loaded by the plugin';
      saveSnapshot();
      return true;
    } catch (e) {
      selfStatus = rateLimited(e) ? 'Discord asked us to slow down, trying again in 10 min' : 'failed: ' + errText(e);
      return false;
    }
  }
  // ---- saved copy of the list: the settings screen is filled the moment it opens, before the first request answers.
  // It is stored as one JSON string (Valenced merges stored objects and arrays key by key, so a shorter list would keep old leftovers).
  // Only what is needed to draw a row is kept, and no sealed strings. Actions never run on it: they need a fresh load (selfAt > 0).
  function trimQuest(q) {
    var c = isObj(q.config) ? q.config : null, o = { id: q.id };
    if (c) {
      var m = isObj(c.messages) ? c.messages : {}, tc = c.taskConfigV2 || c.taskConfig, rc = c.rewardsConfig, rw = isObj(rc) && Array.isArray(rc.rewards) && isObj(rc.rewards[0]) ? rc.rewards[0] : null, rm = rw && isObj(rw.messages) ? rw.messages : {};
      var tasks = {};
      if (isObj(tc) && isObj(tc.tasks)) Object.keys(tc.tasks).forEach(function (k) { tasks[k] = { target: isObj(tc.tasks[k]) ? tc.tasks[k].target : 0 }; });
      o.config = { expiresAt: c.expiresAt, messages: { questName: m.questName, gameTitle: m.gameTitle }, taskConfigV2: { tasks: tasks },
        rewardsConfig: { platforms: isObj(rc) ? rc.platforms : undefined, rewardsExpireAt: isObj(rc) ? rc.rewardsExpireAt : undefined, rewards: rw ? [{ orbQuantity: rw.orbQuantity, messages: { name: rm.name, nameWithArticle: rm.nameWithArticle } }] : [] },
        application: { name: isObj(c.application) ? c.application.name : undefined } };
    }
    var u = isObj(q.userStatus) ? q.userStatus : null;
    if (u) o.userStatus = { enrolledAt: u.enrolledAt, completedAt: u.completedAt, claimedAt: u.claimedAt, progress: u.progress };
    return o;
  }
  function newestIds(list, max) {
    return list.map(function (e) { return e.id; }).sort(function (a, b) { return a.length !== b.length ? b.length - a.length : (a < b ? 1 : -1); }).slice(0, max);
  }
  function saveSnapshot() {
    try {
      if (!storageRef) return;
      var data = { q: selfQuests.slice(0, 60).map(trimQuest), x: newestIds(selfExcluded, 60) };
      storageRef.set({ snapshot: { at: selfAt, json: JSON.stringify(data) } }).catch(function () {});
    } catch (e) { /* the saved copy is only a convenience */ }
  }
  function loadSnapshot(s) {
    try {
      if (!isObj(s) || typeof s.json !== 'string' || !(s.at > Date.now() - 14 * 86400000)) return;
      var d = JSON.parse(s.json);
      if (!isObj(d) || !Array.isArray(d.q) || !Array.isArray(d.x)) return;
      var ok = function (e) { return isObj(e) && typeof e.id === 'string' && /^\d{5,25}$/.test(e.id); };
      selfQuests = d.q.filter(ok);
      selfExcluded = d.x.filter(function (id) { return typeof id === 'string' && /^\d{5,25}$/.test(id); }).map(function (id) { return { id: id }; });
      snapshotAt = s.at;
      selfActive = selfQuests.some(function (e) { var u = isObj(e.userStatus) ? e.userStatus : null; return u && u.enrolledAt && !u.completedAt && !u.claimedAt; });
      selfStatus = 'saved list from ' + Math.max(0, Math.round((Date.now() - s.at) / 60000)) + ' min ago, refreshing';
    } catch (e) { /* ignore a damaged copy */ }
  }

  // reload both our own copy and Discord's store
  // Discord's own list updates by itself after an accept or claim (it listens to the gateway), so only ask
  // it to reload (a second request to the same endpoint) when the connection changed or the user asked.
  function reloadQuests(alsoNative) {
    var m = alsoNative ? enrollModule() : null;
    var native = m ? Promise.resolve().then(function () { return m.fetchCurrentQuests(); }).catch(function () {}) : Promise.resolve();
    return Promise.all([fetchSelf(true), native]);
  }

  function collect() {
    var s = getStore();
    var f = lastHook.useFilteredQuests;
    var c = lastHook.useClaimedQuests;
    // After a connection change Discord's own list can be an old answer. When our copy is newer than the
    // last time its screen rendered, trust ours alone for what is shown and what is hidden.
    var ours = selfAt > 0 && selfAt >= lastHookAt;
    // the saved copy only stands in until something live exists; it must never outvote Discord's own current lists
    var fromSnapshot = selfAt === 0 && snapshotAt > 0;
    var live = !!f || toList(s && s.quests).length > 0;
    var useSelf = !(fromSnapshot && live);
    return {
      fromSnapshot: fromSnapshot && !live,
      storeFound: !!s || selfAt > 0 || snapshotAt > 0,
      storeKeys: s ? Object.keys(s).slice(0, 40) : [],
      store: ours ? [] : toList(s && s.quests),
      storeClaimed: toList(s && s.claimedQuests),
      hookSeen: !!f,
      hookQuests: ours ? [] : toList(f && f.quests),
      hookExcluded: ours ? [] : toList(f && f.excludedQuests),
      hookClaimed: toList(c && (c.claimedQuests || c.quests)),
      selfQuests: useSelf ? selfQuests : [],
      selfExcluded: useSelf ? selfExcluded : [],
      hookKeys: isObj(f) ? Object.keys(f) : []
    };
  }

  // one entry per quest id, with where it was found
  function unify(d) {
    var map = new Map();
    function add(list, flag) {
      list.forEach(function (q) {
        if (!isObj(q) || typeof q.id !== 'string') return;
        var e = map.get(q.id);
        if (!e) { e = { q: q, flags: {} }; map.set(q.id, e); }
        e.flags[flag] = true;
      });
    }
    // Our own copy goes first (first-write-wins below), since it's the one applyStatusUpdate() keeps patched
    // from Discord's push events; Discord's native store/hook objects only fill in ids we don't have ourselves.
    add(d.selfQuests, 'shown'); add(d.selfExcluded, 'excluded');
    add(d.store, 'store'); add(d.hookQuests, 'shown'); add(d.hookExcluded, 'excluded');
    add(d.storeClaimed, 'claimed'); add(d.hookClaimed, 'claimed');
    var infos = Array.from(map.values()).map(function (e) {
      var info = describe(e.q);
      info.q = e.q;
      info.hidden = !!e.flags.excluded && !e.flags.shown;
      return info;
    });
    var guess = inferRegion(infos);
    userRegion = cfgNow().detectIp && ipCountry.cc ? { codes: [ipCountry.cc], n: guess.n, from: 'ip', guess: guess.codes } : { codes: guess.codes, n: guess.n, from: 'quests', guess: guess.codes };
    return infos;
  }

  // Sections for the grouped list. Status sections come in a fixed order; the others biggest first.
  var STATUS_GROUPS = ['Ready to claim', 'In progress', 'Available', 'Not offered to you', 'Finished or expired'];
  function statusGroup(x) {
    if (x.claimable) return STATUS_GROUPS[0];
    if (x.status === 'enrolled') return STATUS_GROUPS[1];
    if (LIVE_STATUSES.indexOf(x.status) >= 0) return STATUS_GROUPS[2];
    if (x.status === 'locked') return STATUS_GROUPS[3];
    return STATUS_GROUPS[4];
  }
  function groupQuests(list, mode) {
    if (mode !== 'game' && mode !== 'reward' && mode !== 'status') return [{ title: '', items: list }];
    var map = {}, order = [];
    list.forEach(function (x) {
      var key = mode === 'status' ? statusGroup(x) : mode === 'game' ? (x.app || 'No game info') : (x.reward || 'No reward info');
      if (!Object.prototype.hasOwnProperty.call(map, key)) { map[key] = []; order.push(key); }
      map[key].push(x);
    });
    if (mode === 'status') order.sort(function (a, b) { return STATUS_GROUPS.indexOf(a) - STATUS_GROUPS.indexOf(b); });
    else order.sort(function (a, b) { return map[b].length - map[a].length || a.localeCompare(b); });
    return order.map(function (k) { return { title: k, items: map[k] }; });
  }

  function applyView(list, c, query) {
    var out = list.filter(function (x) {
      var f = c.filter;
      if (f === 'available' && LIVE_STATUSES.indexOf(x.status) < 0) return false;
      if (f === 'enrolled' && x.status !== 'enrolled') return false;
      if (f === 'hidden' && !x.hidden) return false;
      if (f === 'not offered' && x.status !== 'locked') return false;
      if (f === 'live hidden' && !(x.hidden && (LIVE_STATUSES.indexOf(x.status) >= 0 || x.status === 'enrolled'))) return false;
      if (c.region === 'global' && regionKind(x.id) !== 'global') return false;
      if (c.region === 'regional' && regionKind(x.id) !== 'regional') return false;
      if (f === 'finished' && ['claimed', 'completed', 'expired', 'old', 'gone'].indexOf(x.status) < 0) return false;
      if (query) {
        var hay = (x.name + ' ' + x.id + ' ' + x.reward + ' ' + x.app + ' ' + x.types.join(' ') + ' ' + regionHay(x.id)).toLowerCase();
        if (hay.indexOf(query.toLowerCase()) < 0) return false;
      }
      return true;
    });
    out.sort(function (a, b) {
      if (c.sortSoonest) {
        var ea = Number.isFinite(a.expMs) ? a.expMs : Infinity, eb = Number.isFinite(b.expMs) ? b.expMs : Infinity;
        if (ea !== eb) return ea - eb;
      }
      return a.name.localeCompare(b.name);
    });
    return out;
  }
  // The "take all" actions (manual and background) share this: a quest with a live status but that our own
  // region data already says "no" for is not actually available to this account - attempting it anyway only
  // burns a request Discord is going to refuse, which is wasted budget that pushes the account toward a 429
  // sooner. A single quest's own "Accept"/"Try accept anyway" button bypasses this on purpose, since that is
  // an explicit, one-at-a-time choice rather than a bulk action; "Retry refused quests" also bypasses it, since
  // its whole point is to re-check quests after a region change.
  function liveUsable(list, hiddenOnly) {
    return list.filter(function (x) {
      if (LIVE_STATUSES.indexOf(x.status) < 0) return false;
      if (hiddenOnly && !x.hidden) return false;
      return access(x.id) !== 'no';
    });
  }
  // The small trailing text next to "Quest Inspector" in Valenced's own settings list. A finished quest with
  // an unclaimed reward is the most actionable thing to surface there, so it wins over everything else; a
  // plain quest-count fallback (most of it probably claimed or expired) is less useful than no badge at all.
  function trailingText(all) {
    var claimableN = all.filter(function (x) { return x.claimable; }).length;
    if (claimableN) return claimableN + ' to claim';
    var hiddenN = all.filter(function (x) { return x.hidden && (LIVE_STATUSES.indexOf(x.status) >= 0 || x.status === 'enrolled'); }).length;
    return hiddenN ? hiddenN + ' hidden' : '';
  }

  // ---------- record what the server says to every accept (ours and Discord's own button) ----------
  var enrollLog = [];       // newest last, capped
  var viaPlugin = 0;        // > 0 while the plugin itself is sending an accept
  function recordEnroll(id, ok, text, src, sent) {
    enrollLog.push({ id: id, ok: ok, text: String(text).slice(0, 300), src: src, sent: sent || '', at: Date.now() });
    if (enrollLog.length > 12) enrollLog.shift();
  }
  // Remember a refusal so the quest leaves the live list: expired for a day, "not offered" for 30 minutes
  function markRefused(id, e) {
    var kind = refusalKind(e);
    if (!kind) return;
    (kind === 'gone' ? goneMap : lockedMap)[id] = Date.now();
    if (kind === 'locked') learn(id, false);
    // Full map, same reasoning as elsewhere: storage replaces "gone"/"locked" outright, and this path
    // (a refusal hit during a live accept/claim, not the batch prober) was overwriting whatever the
    // batch prober had just correctly saved down to this one quest.
    try { if (storageRef) storageRef.set(kind === 'gone' ? { gone: goneMap } : { locked: lockedMap }).catch(function () {}); } catch (e2) {}
  }
  function bodyPreview(b) { try { return JSON.stringify(b).slice(0, 200); } catch (e) { return ''; } }

  // ---------- accepting ----------
  function httpModule() {
    var r = finders.lookupModule(finders.filters.withProps('HTTP'));
    var m = r && r[0];
    return m && isObj(m.HTTP) && typeof m.HTTP.post === 'function' ? m.HTTP : null;
  }
  function errText(e) {
    if (!isObj(e)) return 'Request failed.';
    var body = isObj(e.body) ? e.body : {};
    var st = typeof e.status === 'number' ? 'HTTP ' + e.status + ': ' : '';
    var m = typeof body.message === 'string' ? body.message : (typeof e.message === 'string' ? e.message : 'Request failed.');
    var code = typeof body.code === 'number' ? ' (code ' + body.code + ')' : '';
    return st + m + code;
  }
  // The accept request Discord's own button sends: POST /quests/{id}/enroll with a "location".
  // The server's reply carries enrolled_at, and that is the only thing counted as success.
  // look through every copy of the quest (ours and Discord's) for the sealed strings it came with
  function sealedFor(id) {
    var out = { metadataSealed: '', trafficMetadataSealed: '' };
    try {
      var d = collect();
      [d.selfQuests, d.selfExcluded, d.hookQuests, d.hookExcluded, d.store].forEach(function (list) {
        list.forEach(function (q) {
          if (!isObj(q) || q.id !== id) return;
          ['metadataSealed', 'trafficMetadataSealed'].forEach(function (k) {
            var v = q[k] !== undefined ? q[k] : q[k.replace(/[A-Z]/g, function (m) { return '_' + m.toLowerCase(); })];
            if (!out[k] && typeof v === 'string' && v && v.length < 4000) out[k] = v;
          });
        });
      });
    } catch (e) { /* send without them */ }
    return out;
  }
  // Shared with the auto-accept tick, so a quest already being accepted in the background is never accepted twice at once.
  var enrollFlight = {};
  async function enrollOne(x) {
    if (own(enrollFlight, x.id)) throw new Error('Already accepting this quest.');
    enrollFlight[x.id] = true;
    try { return await enrollOneReal(x); } finally { delete enrollFlight[x.id]; }
  }
  async function enrollOneReal(x) {
    var http = httpModule();
    if (!http) throw new Error('Discord\u2019s HTTP client was not found. Try again in a moment.');
    var res;
    // Discord's client echoes back the sealed ad-decision strings that came with the quest. The plugin does the
    // same when the quest object has them; hidden stubs do not, so for those only the location is sent.
    var body0 = { location: QUEST_HOME_MOBILE };
    var sealed = sealedFor(x.id);
    if (sealed.metadataSealed) body0.metadata_sealed = sealed.metadataSealed;
    if (sealed.trafficMetadataSealed) body0.traffic_metadata_sealed = sealed.trafficMetadataSealed;
    viaPlugin++;
    tally();
    try {
      try { res = await withTimeout(http.post({ url: '/quests/' + encodeURIComponent(x.id) + '/enroll', body: body0, retries: 0 }), 20000, 'Accept request'); }
      finally { viaPlugin--; }
      if (isObj(res) && (res.ok === false || (typeof res.status === 'number' && res.status >= 400))) throw res;
      var body = isObj(res) && isObj(res.body) ? res.body : res;
      if (!isObj(body) || !(body.enrolled_at || body.enrolledAt)) throw new Error('Server reply had no enrolled_at, so this was not confirmed.');
      learn(x.id, true);
    } catch (e) {
      // claimOneReal already does this for claims; accepts need the same thing, or a 429 here (whether the
      // request itself rejects, or resolves with a 4xx status) never gets recorded, and the backoff guards
      // acceptList()/autoAccept() check before running just stay unset.
      rateLimited(e);
      throw e;
    }
  }
  // ---------- claiming the reward of a finished quest ----------
  // POST /quests/{id}/claim-reward { location, platform, metadata_sealed?, traffic_metadata_sealed? }.
  // Success is only counted when the reply carries claimed_at and no errors.
  var claimTried = {};   // quest id -> { n: attempts, at: last attempt }
  // Shared between the background tick (autoClaim) and a manual tap (claimList), so the same quest is never
  // claimed twice at once just because both happened to run in the same moment.
  var claimFlight = {};
  async function claimOne(x) {
    if (own(claimFlight, x.id)) throw new Error('Already claiming this quest.');
    claimFlight[x.id] = true;
    try { return await claimOneReal(x); } finally { delete claimFlight[x.id]; }
  }
  async function claimOneReal(x) {
    var http = httpModule();
    if (!http) throw new Error('Discord\u2019s HTTP client was not found. Try again in a moment.');
    var sealed = sealedFor(x.id), plats = [];
    [x.platforms, 0, 4].forEach(function (pl) { if (Number.isInteger(pl) && pl >= 0 && pl <= 4 && plats.indexOf(pl) < 0) plats.push(pl); });
    var last = null;
    for (var i = 0; i < plats.length; i++) {
      var body = { location: QUEST_HOME_MOBILE, platform: plats[i] };
      if (sealed.metadataSealed) body.metadata_sealed = sealed.metadataSealed;
      if (sealed.trafficMetadataSealed) body.traffic_metadata_sealed = sealed.trafficMetadataSealed;
      try {
        viaPlugin++;
        var res;
        tally();
        try { res = await withTimeout(http.post({ url: '/quests/' + encodeURIComponent(x.id) + '/claim-reward', body: body, retries: 0 }), 20000, 'Claim request'); }
        finally { viaPlugin--; }
        var rb = isObj(res) && isObj(res.body) ? res.body : res;
        var errs = isObj(rb) && Array.isArray(rb.errors) ? rb.errors : [];
        if (isObj(res) && typeof res.status === 'number' && res.status >= 400) throw res;
        if (errs.length) throw new Error('Discord reported: ' + bodyPreview(errs));
        if (!isObj(rb) || !(rb.claimed_at || rb.claimedAt)) throw new Error('Reply had no claimed_at, so the claim was not confirmed.');
        lastClaimPlatform = plats[i];
        recordEnroll(x.id, true, 'claim platform ' + plats[i] + ' ok', 'claim', bodyPreview(body));
        return;
      } catch (e) {
        last = e;
        recordEnroll(x.id, false, 'claim platform ' + plats[i] + ': ' + errText(e), 'claim', bodyPreview(body));
        if (isObj(e) && (e.status === 429 || e.status === 401 || e.status === 403 || e.status === 404)) { rateLimited(e); break; }
      }
    }
    throw last || new Error('Claim failed');
  }
  var claimedAt = {};    // quest id -> when the plugin claimed it (a stale list must not trigger a second claim)
  function claimDue(x) {
    if (claimedAt[x.id] && Date.now() - claimedAt[x.id] < 30 * 60000) return false;
    var t = own(claimTried, x.id);
    return !t || (t.n < 3 && Date.now() - t.at > 10 * 60000);
  }
  var claiming = false;
  async function autoClaim() {
    if (claiming || !listFresh() || Date.now() < questBlockedUntil || Date.now() < backoffUntil) return;
    var todo = unify(collect()).filter(function (x) { return x.claimable && claimDue(x); });
    if (!todo.length) return;
    claiming = true;
    var any = false;
    try {
      for (var i = 0; i < todo.length; i++) {
        var x = todo[i], t = claimTried[x.id] || { n: 0, at: 0 };
        t.n++; t.at = Date.now(); claimTried[x.id] = t;
        try {
          await claimOne(x); any = true; delete claimTried[x.id]; claimedAt[x.id] = Date.now();
          toast('QI_CLAIM_' + x.id, 'Claimed: ' + (x.known ? x.name : 'a quest') + (x.reward ? ' (' + x.reward + ')' : ''), false, 'ok');
        } catch (e) {
          if (t.n === 1) toast('QI_CLAIMFAIL_' + x.id, 'Could not claim ' + (x.known ? x.name : 'a quest') + ': ' + errText(e).slice(0, 80), true, 'bad');
          if (Date.now() < backoffUntil) break;
        }
        if (i < todo.length - 1) await sleep(2000);
      }
      // Ask Discord's own store to reload too, not just ours - otherwise its native Quests screen (and
      // anything else backed by that store, like its own quest counter) stays stuck showing the claim as
      // still pending until the user happens to open that screen by hand.
      if (any) await reloadQuests(true);
    } finally { claiming = false; }
  }
  async function claimList(list, setMsg) {
    if (!listFresh()) { setMsg('Your quests are still loading. Try again in a moment.'); return; }
    // Discord already asked for a pause: sending a batch now would just fail the same way and stretch the
    // pause out further, so wait it out instead of hammering it.
    if (Date.now() < backoffUntil) { setMsg('Discord asked for a pause, resuming in ' + Math.ceil((backoffUntil - Date.now()) / 60000) + ' min. Try again after that.'); return; }
    if (Date.now() < questBlockedUntil) { setMsg('Discord has quest activity paused on this account for ' + Math.ceil((questBlockedUntil - Date.now()) / 60000) + ' min (can happen with a daily limit). Try again after that.'); return; }
    var ok = 0, fail = [], okNames = [];
    for (var i = 0; i < list.length; i++) {
      setMsg('Claiming ' + (i + 1) + '/' + list.length + ': ' + list[i].name + '...');
      try { await claimOne(list[i]); ok++; okNames.push(list[i].name); delete claimTried[list[i].id]; claimedAt[list[i].id] = Date.now(); }
      catch (e) { if (!/Already claiming/.test(String(e && e.message))) fail.push(list[i].name + ' [' + errText(e) + ']'); if (isObj(e) && e.status === 429) break; }
      if (i < list.length - 1) await sleep(2000);
    }
    await reloadQuests();
    setMsg('Claimed ' + ok + '/' + list.length + (fail.length ? '. Failed: ' + fail.join('; ') : '.'));
    toast('QI_CLAIM', ok + '/' + list.length + ' rewards claimed', ok === 0 && list.length > 0, ok === 0 && list.length > 0 ? 'bad' : 'ok');
    var lines = [];
    if (okNames.length) lines.push('Claimed:\n' + okNames.slice(0, 8).map(function (n) { return '\u2022 ' + n; }).join('\n'));
    if (fail.length) lines.push('Not claimed:\n' + fail.slice(0, 5).map(function (n) { return '\u2022 ' + n; }).join('\n'));
    popup(ok === list.length ? 'All ' + ok + ' claimed' : ok + ' of ' + list.length + ' claimed', lines.join('\n\n'));
  }

  // ---- opt-in: accept quests that appear after the switch was turned on
  var aaTried = {};        // quest id -> { n, at }: every quest is tried at most twice
  var autoAccepting = false;
  function isCaptcha(e) {
    var b = isObj(e) && isObj(e.body) ? e.body : {};
    return !!(b.captcha_key || b.captcha_sitekey || b.captcha_service || b.captchaKey);
  }
  async function autoAccept(onStop) {
    var c = cfgNow();
    // needs a list loaded by the plugin in the last 20 minutes: the saved copy is never enough
    if (!c.autoAccept || autoAccepting || selfAt <= 0 || Date.now() - selfAt > 20 * 60000 || Date.now() < backoffUntil || Date.now() < questBlockedUntil) return;
    var base = new Set(Array.isArray(c.aaBase) ? c.aaBase : []);
    // Skip anything our own region data already says "no" for: attempting it anyway just burns a request
    // Discord is going to refuse, pushing the account toward a 429 for no benefit - the same reasoning behind
    // liveUsable() for the manual "Accept all" buttons.
    var todo = liveUsable(unify(collect()), false).filter(function (x) {
      if (base.has(x.id)) return false;
      var t = own(aaTried, x.id);
      return !t || (t.n < 2 && Date.now() - t.at > 30 * 60000);
    }).slice(0, 3);
    if (!todo.length) return;
    autoAccepting = true;
    var any = false;
    try {
      for (var i = 0; i < todo.length; i++) {
        var x = todo[i], t = aaTried[x.id] || { n: 0, at: 0 };
        t.n++; t.at = Date.now(); aaTried[x.id] = t;
        try {
          await enrollOne(x); any = true; t.n = 99;
          toast('QI_AUTO_' + x.id, 'Accepted: ' + (x.known ? x.name : 'a new quest') + (x.reward ? ' (' + x.reward + ')' : ''), false, 'ok');
        } catch (e) {
          if (isCaptcha(e)) {
            // Discord wants a human check: automatic accepting must not go on
            if (onStop) onStop();
            toast('QI_AUTO_CAPTCHA', 'Auto-accept turned off: Discord asked for a captcha. Accept quests yourself.', true, 'bad');
            break;
          }
          if (t.n === 1) toast('QI_AUTOFAIL_' + x.id, 'Could not auto-accept ' + (x.known ? x.name : 'a quest') + ': ' + errText(e).slice(0, 80), true, 'bad');
          if (Date.now() < backoffUntil) break;
        }
        if (i < todo.length - 1) await sleep(c.acceptDelay);
      }
      // Same reasoning as autoClaim(): without this, Discord's own native list (and anything it drives,
      // like its own quest counter) only catches up once the user opens its Quests screen by hand.
      if (any) await reloadQuests(true);
    } finally { autoAccepting = false; }
  }
  async function acceptList(list, setMsg) {
    if (!listFresh()) { setMsg('Your quests are still loading. Try again in a moment.'); return; }
    if (Date.now() < backoffUntil) { setMsg('Discord asked for a pause, resuming in ' + Math.ceil((backoffUntil - Date.now()) / 60000) + ' min. Try again after that.'); return; }
    if (Date.now() < questBlockedUntil) { setMsg('Discord has quest activity paused on this account for ' + Math.ceil((questBlockedUntil - Date.now()) / 60000) + ' min (can happen with a daily limit). Try again after that.'); return; }
    var ok = 0, fail = [], okNames = [], lockedCount = 0, delay = cfgNow().acceptDelay;
    for (var i = 0; i < list.length; i++) {
      setMsg('Accepting ' + (i + 1) + '/' + list.length + ': ' + list[i].name + '...');
      try { await enrollOne(list[i]); ok++; okNames.push(list[i].name); }
      catch (e) {
        if (/Already accepting/.test(String(e && e.message))) continue;
        if (refusalKind(e) === 'locked') lockedCount++;
        fail.push(list[i].name + ' [' + errText(e) + ']');
        if (isObj(e) && e.status === 429) { fail.push('Rate limited, stopped.'); break; }
      }
      if (i < list.length - 1) await sleep(delay);
    }
    await reloadQuests();
    setMsg('Server confirmed ' + ok + '/' + list.length + (fail.length ? '. Failed: ' + fail.join('; ') : '.'));
    toast('QI_ACCEPT', ok + '/' + list.length + ' quests enrolled', ok === 0 && list.length > 0, ok === 0 && list.length > 0 ? 'bad' : 'ok');
    try {
      var lines = [];
      if (okNames.length) lines.push('Accepted:\n' + okNames.slice(0, 8).map(function (n) { return '\u2022 ' + n; }).join('\n'));
      if (fail.length) {
        // the same campaign can have several quest ids: show each message once with a count
        var counts = {}, order = [];
        fail.forEach(function (n) { if (!Object.prototype.hasOwnProperty.call(counts, n)) { counts[n] = 0; order.push(n); } counts[n]++; });
        lines.push('Refused (' + fail.length + '):\n' + order.slice(0, 5).map(function (n) { return '\u2022 ' + n + (counts[n] > 1 ? ' \u00d7' + counts[n] : ''); }).join('\n') + (order.length > 5 ? '\n\u2022 and ' + (order.length - 5) + ' more' : ''));
      }
      if (lockedCount) lines.push('Discord does not offer ' + (lockedCount === 1 ? 'this quest' : 'these quests') + ' in your region. Turn on a VPN in one of its countries, then tap \u201cRetry refused quests\u201d.');
      popup(ok === list.length ? 'All ' + ok + ' accepted' : ok + ' of ' + list.length + ' accepted', lines.join('\n\n'));
    } catch (e) { /* the toast and the message row already said it */ }
  }

  // ---------- health check and report ----------
  // Every moving part, as { ok, name, detail }. ok: true | false | null (null = not applicable / unknown yet).
  function healthItems() {
    var items = [], now = Date.now();
    function add(ok, name, detail) { items.push({ ok: ok, name: name, detail: detail }); }
    var all = [];
    try { all = unify(collect()); } catch (e) {}
    add(!!httpModule(), 'Discord HTTP client', httpModule() ? 'found' : 'not found: loading and accepting cannot work. Reload the app.');
    add(selfAt > 0, 'Quest list', selfAt > 0 ? selfStatus + ', ' + Math.max(0, Math.round((now - selfAt) / 60000)) + ' min ago' : selfStatus);
    add(ipCountry.cc ? true : (cfgNow().detectIp ? false : null), 'Country', ipCountry.cc ? ipCountry.cc + ' (IP)' : (cfgNow().detectIp ? 'not detected: IP check ' + ipCountry.status : 'IP check is off'));
    add(regionsAt > 0, 'Region list', regionsAt > 0 ? regionStatus + ', ' + Math.max(0, Math.round((now - regionsAt) / 3600000)) + 'h old' : regionStatus);
    var learnedN = Object.keys(learnedMap).length;
    add(learnedN > 0 ? true : null, 'Learned regions', learnedN ? learnedN + ' quest' + (learnedN === 1 ? '' : 's') + ' learned from real answers (on top of the region list)' : 'none learned yet');
    var known = all.filter(function (x) { return x.known; }).length;
    add(all.length === 0 ? null : (known === all.length ? true : (known > 0 ? null : false)), 'Quest names', known + ' of ' + all.length + ' have details (' + metaStatus + ')');
    var ic = ['new', 'ok', 'bad', 'copy', 'clock'].filter(function (k) { return !!icon(ICONS[k]); });
    add(ic.length === 5 ? true : (ic.length ? null : false), 'Toast icons', ic.length + ' of 5 found');
    add(rowRegistered, 'Settings row', rowRegistered ? 'registered in the Valenced list' : 'not registered (open the plugin from Plugins instead)');
    add(lastClaimPlatform === null ? null : true, 'Claim platform', lastClaimPlatform === null ? 'no claim made yet' : 'worked with platform ' + lastClaimPlatform);
    add(pushHooked ? true : null, 'Push updates', pushHooked ? pushSeen + ' received' + (pushAt ? ', last ' + Math.max(0, Math.round((now - pushAt) / 60000)) + ' min ago' : ' yet') : 'not hooked; the list only updates by polling');
    var paused = now < backoffUntil;
    add(!paused, 'Requests to Discord', sentLastHour() + ' in the last hour (background limit ' + BG_BUDGET + ')' + (paused ? ', paused by Discord for ' + Math.ceil((backoffUntil - now) / 60000) + ' min' : ''));
    return items;
  }
  // Remove sealed strings and anything that looks like a token from text that is copied out.
  function redact(t) {
    return String(t == null ? '' : t)
      .replace(/("(?:metadata_sealed|traffic_metadata_sealed)"\s*:\s*")[^"]*(")/g, '$1[removed]$2')
      .replace(/[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,}/g, '[token removed]');
  }
  // The raw JSON copy: images, ad data, sealed strings and the account id are left out, so it is small and safe to share.
  var DROP_KEYS = { assets: 1, preview: 1, adContext: 1, targetedContent: 1, provenanceMetadataSealed: 1, trafficMetadataSealed: 1, metadataSealed: 1, metadata_sealed: 1, traffic_metadata_sealed: 1, userId: 1, user_id: 1, redemptionInstructionsByPlatform: 1 };
  function reportJson(o) {
    var seen = new WeakSet();
    try {
      return JSON.stringify(o, function (k, v) {
        if (own(DROP_KEYS, k)) return undefined;
        if (typeof v === 'function') return undefined;
        if (v instanceof Map) return Array.from(v.values());
        if (isObj(v)) { if (seen.has(v)) return '[circular]'; seen.add(v); }
        return v;
      }, 1);
    } catch (e) { return '{"error":"could not write the data"}'; }
  }
  function buildReport() {
    var lines = ['Quest Inspector ' + PLUGIN_VERSION, 'time: ' + new Date().toISOString(), ''];
    healthItems().forEach(function (i) { lines.push((i.ok === true ? '[ok] ' : i.ok === false ? '[FAIL] ' : '[--] ') + i.name + ': ' + i.detail); });
    var c = cfgNow();
    lines.push('', 'options: ' + ['showHidden', 'detectIp', 'autoClaim', 'remind', 'alertNew', 'autoMeta', 'autoProbe', 'autoAccept'].map(function (k) { return k + '=' + (c[k] ? 'on' : 'off'); }).join(' '));
    try {
      var qs = unify(collect());
      lines.push('', 'quests (' + qs.length + '): id | status | access | region | game | name');
      qs.slice(0, 250).forEach(function (x) { lines.push('  ' + x.id + ' | ' + x.status + (x.hidden ? ' hidden' : '') + ' | ' + access(x.id) + ' | ' + (regionLabel(x.id) || '-') + ' | ' + (x.app || '-') + ' | ' + (x.known ? x.name : '-')); });
    } catch (e) { lines.push('', 'quest list failed: ' + e.message); }
    lines.push('', 'recent accepts/claims (newest last):');
    if (!enrollLog.length) lines.push('  none');
    enrollLog.slice(-10).forEach(function (z) { lines.push('  ' + (z.ok ? 'ok ' : 'FAIL ') + z.id + ' ' + z.src + ' ' + z.text + (z.sent ? ' sent ' + z.sent : '') + ' ' + Math.round((Date.now() - z.at) / 1000) + 's ago'); });
    return redact(lines.join('\n'));
  }
  // ---------- bug reports and install ping (both go to REPORT_WEBHOOK, set at the top of this file) ----------
  var WEBHOOK_RE = /^https:\/\/(?:discord|discordapp)\.com\/api(?:\/v\d+)?\/webhooks\/\d{5,25}\/[\w-]{20,}$/;
  function webhookOn() { return WEBHOOK_RE.test(webhookUrl()); }
  function randomId() {
    var s = '';
    for (var i = 0; i < 12; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }
  function reporter() {
    try {
      var r = finders.lookupModule(finders.filters.withProps('getCurrentUser', 'getUser')), u = r && r[0] && r[0].getCurrentUser();
      if (u && u.id) return { id: String(u.id), name: String(u.globalName || u.username || '') , handle: String(u.username || '') };
    } catch (e) {}
    return null;
  }
  // Splits long text into <=limit chunks, breaking on line boundaries where it can so a row is never cut in half.
  function chunkText(text, limit) {
    var lines = String(text).split('\n'), out = [], cur = '';
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      while (ln.length > limit) { if (cur) { out.push(cur); cur = ''; } out.push(ln.slice(0, limit)); ln = ln.slice(limit); }
      var next = cur ? cur + '\n' + ln : ln;
      if (next.length > limit) { out.push(cur); cur = ln; } else cur = next;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }
  async function sendWebhookText(content) {
    var url = webhookUrl();
    var r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: content, allowed_mentions: { parse: [] } }) });
    if (!r.ok) throw new Error('webhook answered ' + r.status);
  }
  // Plain fetch on purpose: it never carries the Discord token, which the Discord HTTP client adds to its own requests.
  // Tries a real file attachment first; if that isn't supported here (or the Blob it built came out empty - seen on
  // some RN builds where Blob-from-string silently produces zero bytes), falls back to the text content split across
  // as many webhook messages as it needs, so a long report is never silently cut down to one message's worth.
  async function postWebhook(content, fileName, fileText) {
    var url = webhookUrl();
    if (!webhookOn() || typeof fetch !== 'function') throw new Error('webhook not set');
    var payload = { content: String(content).slice(0, 1900), allowed_mentions: { parse: [] } };
    if (fileName && typeof FormData === 'function' && typeof Blob === 'function') {
      try {
        var blob = new Blob([fileText], { type: 'text/plain' });
        if (fileText && blob && blob.size === 0) throw new Error('empty blob, skip to text');
        var fd = new FormData();
        fd.append('payload_json', JSON.stringify(payload));
        fd.append('files[0]', blob, fileName);
        var r1 = await fetch(url, { method: 'POST', body: fd });
        if (r1.ok) return 'file';
        if (r1.status === 429 || r1.status === 404 || r1.status === 401) throw new Error('webhook answered ' + r1.status);
      } catch (e) { if (/webhook answered/.test(String(e && e.message))) throw e; /* no usable file here: send as text below */ }
    }
    var body = fileText ? String(content) + '\n```\n' + String(fileText).replace(/```/g, "'''") + '\n```' : String(content);
    var parts = chunkText(body, 1900);
    for (var i = 0; i < parts.length; i++) {
      await sendWebhookText(parts.length > 1 ? '(' + (i + 1) + '/' + parts.length + ') ' + parts[i] : parts[i]);
    }
    return parts.length > 1 ? 'text:' + parts.length : 'text';
  }
  function nextReportNo() {
    var c = cfgNow(), id = c.installId || randomId(), n = (Number(c.reportSeq) || 0) + 1;
    try { if (storageRef) storageRef.set({ installId: id, reportSeq: n }).catch(function () {}); } catch (e) {}
    return id.slice(0, 4).toUpperCase() + '-' + ('000' + n).slice(-4);
  }
  // Sends the report text as a .txt file with its number and the reporter. Returns the report number.
  async function sendReport(text) {
    var no = nextReportNo(), who = reporter();
    var head = 'Report ' + no + ' · v' + PLUGIN_VERSION + ' · from ' + (who ? who.name + ' (@' + who.handle + ', id ' + who.id + ')' : 'unknown user');
    var how = await postWebhook(head, 'report-' + no + '.txt', head + '\n\n' + text);
    return { no: no, how: how };
  }
  // ---------- install count, no server of our own ----------
  // A free public counter (countapi.mileshilliard.com, the community drop-in for the old countapi.xyz):
  // GET .../hit/<key> adds 1 and returns the new total, GET .../get/<key> reads it without adding.
  // One key per plugin so every install shares the same count; nothing about the account is sent.
  var INSTALLS_KEY = 'moon-quest-inspector/installs';
  function installsOn() { return typeof fetch === 'function'; }
  function countapi(verb) {
    return fetch('https://countapi.mileshilliard.com/api/v1/' + verb + '/' + INSTALLS_KEY, { method: 'GET' })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('counter answered ' + r.status)); })
      .then(function (b) { var n = Number(b && b.value); return Number.isFinite(n) ? n : null; });
  }
  var countedTried = false, countReadAt = 0, countCache = null;
  // Adds 1 the first time this install opens the plugin (never again, kept in storage so a reload does not double-count).
  async function countInstall() {
    var c = cfgNow();
    if (countedTried || !installsOn() || c.installCounted || c.installCount === false || !c.intro) return;
    countedTried = true;
    try { var n = await countapi('hit'); if (storageRef) await storageRef.set({ installCounted: true }); countCache = n; countReadAt = Date.now(); }
    catch (e) { countedTried = false; }
  }
  // Reads the total without adding to it, at most once every 10 minutes (the settings screen calls this, not the tick).
  function readInstallCount() {
    if (!installsOn() || Date.now() - countReadAt < 10 * 60000) return countCache;
    countReadAt = Date.now();
    countapi('get').then(function (n) { if (n != null) countCache = n; }).catch(function () {});
    return countCache;
  }
  // ---------- Discord's own Quests screen: optionally show hidden quests ----------
  // Keep the same merged object for the same hook result, so React consumers that put the
  // result in effect/memo deps don't see a brand-new object on every render.
  var mergedCache = new WeakMap();
  var skippedHidden = 0;   // hidden quests left out of the native list because a card can't render them
  function hasMessages(o) { return isObj(o) && isObj(o.messages); }
  function cardReady(q) {
    var cfg = isObj(q) && isObj(q.config) ? q.config : null;
    if (!cfg || !hasMessages(cfg)) return false;
    var rc = cfg.rewardsConfig || cfg.rewards_config;
    var rewards = isObj(rc) && Array.isArray(rc.rewards) ? rc.rewards : null;
    if (!rewards || rewards.length === 0) return false;
    for (var i = 0; i < rewards.length; i++) if (!hasMessages(rewards[i])) return false;
    return isObj(cfg.application);
  }
  // A hidden quest arrives as a stub. If the tracker has its config, build a full quest from it.
  function materialize(q) {
    if (!isObj(q)) return null;
    if (isObj(q.config) && hasMessages(q.config)) return q;
    var m = own(metaMap, q.id);
    if (!m) return null;
    return { id: q.id, config: m, userStatus: q.userStatus || q.user_status || null, preview: false, targetedContent: [] };
  }
  function mergeHidden(res) {
    if (!isObj(res) || !Array.isArray(res.quests) || !Array.isArray(res.excludedQuests) || res.excludedQuests.length === 0) return res;
    var hit = mergedCache.get(res);
    if (hit) return hit;
    var ids = new Set(res.quests.map(function (q) { return q && q.id; }));
    var skipped = 0, extra = [];
    res.excludedQuests.forEach(function (q) {
      if (!isObj(q) || ids.has(q.id)) return;
      var full = materialize(q);
      // Discord's QuestCard crashes on a quest that lacks the data it renders, so only merge complete ones
      if (!full || !cardReady(full)) { skipped++; return; }
      var st = describe(full).status;
      if (st !== 'available' && st !== 'enrolled') return;
      extra.push(full);
    });
    skippedHidden = skipped;
    if (extra.length === 0) return res;
    var merged = Object.assign({}, res, { quests: res.quests.concat(extra), excludedQuests: [] });
    mergedCache.set(res, merged);
    return merged;
  }

  // ---------- settings UI ----------
  var VPN_OK = VPN_LINKS.filter(function (v) { return v && typeof v.name === 'string' && typeof v.url === 'string' && /^https:\/\/[^\s]+$/.test(v.url); });
  // Discord-styled popup (the same AlertModal Valenced uses), with the plain system alert as a fallback.
  // buttons: [{ text, style: 'cancel' | 'destructive', onPress }]. The first non-cancel button is the main one.
  var popupSeq = 0;
  function popup(title, message, buttons) {
    var list = Array.isArray(buttons) && buttons.length ? buttons : [{ text: 'Close', style: 'cancel' }];
    try {
      var D = Design, AC = V.discord.actions.AlertActionCreators;
      if (!D.AlertModal || !D.AlertActionButton || !D.Text || !AC || typeof AC.openAlert !== 'function') throw new Error('no alert modal');
      var key = 'QI_POPUP_' + (++popupSeq), mainDone = false;
      var actions = list.map(function (b, i) {
        var variant = b.style === 'cancel' ? 'secondary' : b.style === 'destructive' ? 'destructive' : (!mainDone && (mainDone = true)) ? 'primary' : 'secondary';
        return h(D.AlertActionButton, { key: i, variant: variant, text: b.text, onPress: function () { if (b.onPress) { try { b.onPress(); } catch (e) {} } } });
      });
      AC.openAlert(key, h(D.AlertModal, {
        title: String(title),
        content: h(D.Text, { variant: 'text-md/medium', color: 'text-default' }, String(message || '')),
        actions: h(React.Fragment, null, actions)
      }));
    } catch (e) {
      RN.Alert.alert(String(title), String(message || ''), list.map(function (b) { return { text: b.text, style: b.style, onPress: b.onPress }; }));
    }
  }
  function bar(pct) { var n = Math.max(0, Math.min(10, Math.round(pct / 10))); return '\u25B0'.repeat(n) + '\u25B1'.repeat(10 - n); }
  var STATUS_ICON = { available: '\uD83D\uDFE2', unverified: '\uD83D\uDFE1', enrolled: '\u2705', completed: '\uD83C\uDFC1', claimed: '\uD83C\uDF81', expired: '\u231B', gone: '\u231B', old: '\u231B', locked: '\uD83D\uDD12' };
  var STATUS_WORD = { available: 'available', unverified: 'unverified', enrolled: 'accepted', completed: 'completed', claimed: 'claimed', expired: 'expired', gone: 'expired', old: 'probably expired', locked: 'not offered to you' };
  function statusIcon(x) { return x.claimable ? '\uD83C\uDFC6' : (STATUS_ICON[x.status] || '\u2B1C'); }
  function statusWord(x) { return x.claimable ? 'finished, ready to claim' : (STATUS_WORD[x.status] || x.status); }
  function shortList(list, max) {
    var names = list.slice(0, max).map(function (x) { return '\u2022 ' + (x.known ? x.name : 'Quest ' + String(x.id).slice(-6)) + (x.reward ? ' (' + x.reward + ')' : ''); });
    if (list.length > max) names.push('\u2026and ' + (list.length - max) + ' more');
    return names.join('\n');
  }
  function cycle(list, cur) { return list[(list.indexOf(cur) + 1) % list.length]; }

  function Inspector(props) {
    var storage = props && props.api && props.api.jsonStorage;
    var stored = storage ? storage.use() : null;
    var c = Object.assign({}, DEFAULTS, stored);
    var tick = React.useState(0);
    var msgS = React.useState('');
    var qS = React.useState('');
    var busyS = React.useState(false);
    var selS = React.useState(null);   // id of the quest whose page is open
    var setMsg = msgS[1];
    function set(p) { if (storage) storage.set(p).catch(function () { setMsg('Could not save setting.'); }); }

    React.useEffect(function () {
      if (storage && !c.intro) { set({ intro: true }); setTimeout(howTo, 400); }
    }, []);
    React.useEffect(function () {
      var i = setInterval(function () { tick[1](function (t) { return t + 1; }); }, 4000);
      return function () { clearInterval(i); };
    }, []);

    // Never let a bad quest shape (an odd region entry, an unexpected store object) take down the whole screen,
    // the way healthItems() and useTrailing() already guard the same two calls elsewhere in this plugin.
    var crashed = null, d = { storeFound: false, fromSnapshot: false }, all = [];
    try { d = collect(); all = unify(d); } catch (e) { crashed = errText(e); }
    var view = applyView(all, c, qS[0]);
    var claimable = all.filter(function (x) { return x.claimable; });
    var liveHiddenAll = all.filter(function (x) { return x.hidden && LIVE_STATUSES.indexOf(x.status) >= 0; });
    var live = liveUsable(all, false);
    var liveHidden = liveUsable(all, true);
    var hiddenCount = all.filter(function (x) { return x.hidden; }).length;
    var hasHttp = !!httpModule();
    // the country breakdown is for picking a VPN country, so it needs every hidden live quest, including the
    // ones this account cannot reach right now - those are the point of the list.
    var cc = countryCounts(liveHiddenAll);
    function showCountries() {
      var lines = cc.top.map(function (code) { return flag(code, true) + ': ' + cc.counts[code]; });
      if (cc.globalN) lines.push('\uD83C\uDF10 global: ' + cc.globalN);
      if (cc.open) lines.push('limited only by an exclude list (open to most countries): ' + cc.open);
      if (cc.unknown) lines.push('region unknown: ' + cc.unknown);
      popup('Live hidden quests by country', lines.length ? lines.join('\n') : 'Nothing to count yet.');
    }
    var lockedN = all.filter(function (x) { return x.status === 'locked'; }).length;
    var goneN = all.filter(function (x) { return x.status === 'gone'; }).length;
    var stubCount = all.filter(function (x) { return !x.known; }).length;
    var TI = V.components.SearchInput || Design.TextInput || RN.TextInput;
    function onText(x) { qS[1](typeof x === 'string' ? x : ((x && x.nativeEvent && x.nativeEvent.text) || '')); }

    function confirmAccept(list, title) {
      if (busyS[0]) { setMsg('Already accepting, please wait.'); return; }
      if (list.length === 0) {
        setMsg('Nothing to accept. ' + (lockedN ? lockedN + ' quest(s) were refused by Discord as unknown, which usually means they are not offered to your region or account. ' : '') + (goneN ? goneN + ' have expired. ' : '') + 'Tap \u201cRetry refused quests\u201d after changing region.');
        return;
      }
      popup(title, shortList(list, 8) + '\n\nEach one is only counted if Discord confirms it.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Accept', onPress: function () { runBusy(function () { return acceptList(list, setMsg); }); } }
      ]);
    }
    function openQuest(x) { selS[1](x.id); }
    function runBusy(fn) { if (busyS[0]) { setMsg('Already working, please wait.'); return; } busyS[1](true); fn().finally(function () { busyS[1](false); }); }
    // the page of one quest: everything known about it, per-task progress and the actions
    function questPage(x) {
      var types = x.types.map(function (t) { return TYPE_LABELS[t] || t.toLowerCase(); }).join(', ');
      var canAccept = LIVE_STATUSES.indexOf(x.status) >= 0 || x.status === 'locked';
      return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 24 } },
        h(V.components.Page, null,
          h(Design.TableRowGroup, { title: 'Quest' },
            h(Design.TableRow, { label: '\u2190 Back to the list', onPress: function () { selS[1](null); } }),
            h(Design.TableRow, { label: statusIcon(x) + ' ' + (x.known ? x.name : 'Quest ' + x.id), subLabel: statusWord(x) + (x.status === 'locked' ? ' (Discord says unknown quest)' : x.status === 'unverified' ? ' (no details yet)' : '') }),
            !!x.app && h(Design.TableRow, { label: 'Game: ' + x.app }),
            !!x.reward && h(Design.TableRow, { label: 'Reward: ' + x.reward }),
            !!timeLeft(x.expMs) && h(Design.TableRow, { label: 'Time: ' + timeLeft(x.expMs), subLabel: Number.isFinite(x.expMs) ? 'Ends ' + new Date(x.expMs).toLocaleString() : undefined }),
            (x.status === 'completed' || x.claimable) && Number.isFinite(x.claimMs) && h(Design.TableRow, { label: 'Claim by: ' + timeLeft(x.claimMs), subLabel: 'The reward itself can still be claimed after the quest ends, until ' + new Date(x.claimMs).toLocaleString() + '.' }),
            !!types && h(Design.TableRow, { label: 'Type: ' + types }),
            !!regionLabel(x.id, true) && h(Design.TableRow, { label: regionLabel(x.id, true), subLabel: ({ yes: 'Your country is allowed.', no: 'Your country is not allowed.', maybe: 'May work from your country.', unknown: 'Not known if your country is allowed.' })[access(x.id)] }),
            x.hidden && h(Design.TableRow, { label: 'Hidden: ' + hiddenReason(x) }),
            h(Design.TableRow, { label: 'Quest id: ' + x.id, subLabel: 'Tap to copy.', onPress: function () { copyText(x.id, setMsg); } })),
          !!x.tasks.length && h(Design.TableRowGroup, { title: 'Tasks' },
            x.tasks.map(function (t, k) { return h(Design.TableRow, { key: k, label: t.label + ': ' + t.text, subLabel: bar(t.pct) + ' ' + t.pct + '%' }); })),
          h(Design.TableRowGroup, { title: 'Actions' },
            !!x.claimable && h(Design.TableRow, { label: 'Claim reward', onPress: function () { runBusy(function () { return claimList([x], setMsg); }); } }),
            canAccept && h(Design.TableRow, { label: x.status === 'locked' ? 'Try accept anyway' : 'Accept', onPress: function () { runBusy(function () { return acceptList([x], setMsg); }); } }),
            h(Design.TableRow, { label: 'Open in Discord', onPress: function () { RN.Linking.openURL('https://discord.com/quests/' + encodeURIComponent(x.id)).catch(function () { setMsg('Could not open Discord.'); }); } }),
            h(Design.TableRow, { label: 'Copy JSON', onPress: function () { copyText(redact(reportJson(x.q)), setMsg); } }),
            !!msgS[0] && h(Design.TableRow, { label: msgS[0], subLabel: 'Tap to dismiss.', onPress: function () { setMsg(''); } }))));
    }
    var health = healthItems();
    var regionAge = regionsAt ? Math.max(0, Math.round((Date.now() - regionsAt) / 3600000)) + 'h ago' : 'never';

    // what the user should do next, in one sentence
    var lockedList = all.filter(function (x) { return x.status === 'locked' || (x.hidden && LIVE_STATUSES.indexOf(x.status) >= 0 && access(x.id) === 'no'); });
    var ccLocked = countryCounts(lockedList);
    var vpnTop = ccLocked.top.slice(0, 3);
    function vpnHelp() {
      var lines = ccLocked.top.slice(0, 8).map(function (code) { return flag(code, true) + ': unlocks ' + ccLocked.counts[code] + ' quest' + (ccLocked.counts[code] === 1 ? '' : 's'); });
      popup('Quests your region does not get', (lines.length ? lines.join('\n') + '\n\n' : '') +
        '1. Turn on a VPN app set to the country with the most quests (a split-tunnel for Discord is enough).\n2. Come back here and tap “Retry refused quests”.\n3. Tap “Accept all live hidden”.\n\nThe VPN can be turned off again after accepting.');
    }
    var next;
    if (d.fromSnapshot) next = { label: 'Showing your saved list', sub: selfStatus + '. Accepting waits for the fresh list.', press: function () { setMsg('Loading...'); reloadQuests(true).then(function () { setMsg(selfAt ? 'Loaded.' : 'Not loaded: ' + selfStatus); }); } };
    else if (!d.storeFound) next = { label: 'Loading quests...', sub: selfStatus + '. Tap to try again.', press: function () { setMsg('Loading...'); reloadQuests(true).then(function () { setMsg(selfAt ? 'Loaded.' : 'Not loaded: ' + selfStatus); }); } };
    else if (lockedN && !liveHidden.length) next = { label: lockedN + ' quest' + (lockedN === 1 ? '' : 's') + ' not offered in your region', sub: (vpnTop.length ? 'Best VPN country: ' + vpnTop.map(function (k) { return flag(k, true) + ' (' + ccLocked.counts[k] + ')'; }).join(', ') + '. ' : '') + 'Tap for the steps.', press: vpnHelp };
    else if (liveHidden.length) next = { label: liveHidden.length + ' hidden quest' + (liveHidden.length === 1 ? ' is' : 's are') + ' ready to accept', sub: 'Tap to accept them all.', press: function () { confirmAccept(liveHidden, 'Accept ' + liveHidden.length + ' hidden quests?'); } };
    else next = { label: 'Nothing hidden is live right now', sub: 'You will get an alert when a new quest appears.' };
    var q = qS[0];
    var active = all.filter(function (x) { return x.status === 'enrolled' || x.claimable; }).sort(function (a, b) { return (Number.isFinite(a.expMs) ? a.expMs : Infinity) - (Number.isFinite(b.expMs) ? b.expMs : Infinity); });
    // copy the report, and send it too unless the switch in Details and tools has been turned off
    function copyReport() {
      var text = buildReport();
      copyText(text, setMsg);
      if (!webhookOn() || c.sendReports === false) return;
      setMsg('Sending the report...');
      sendReport(text).then(function (r) {
        setMsg('Report ' + r.no + ' sent. Quote this number when you ask for help.');
        toast('QI_REPORT_' + r.no, 'Report ' + r.no + ' sent', false, 'ok');
      }, function (e) { setMsg('Copied, but sending failed: ' + errText(e)); });
    }
    function howTo() {
      popup('How to use Quest Inspector', '1. The plugin loads your quests by itself.\n2. The top row tells you the next step. Tap \u201cAccept all live hidden\u201d to accept every hidden quest that is live.\n3. If Discord refuses quests for your region, turn on a VPN in the country shown under \u201cVPN apps\u201d. The plugin notices the new country and checks again.\n4. Accepted quests show their progress at the top, and you get a reminder before they expire.');
    }

    var installCount = installsOn() ? readInstallCount() : null;
    var opened = selS[0] ? all.filter(function (z) { return z.id === selS[0]; })[0] : null;
    if (opened) return questPage(opened);
    // rows of the quest list (also used for the grouped sections)
    function questRow(x) {
      var types = x.types.map(function (t) { return TYPE_LABELS[t] || t.toLowerCase(); }).join(', ');
      var claiming2 = x.status === 'completed' || x.claimable;
      // once it's claimable the accept deadline no longer matters; the claim deadline (often ~30 days later) does
      var left = claiming2 ? (Number.isFinite(x.claimMs) ? 'claim by ' + timeLeft(x.claimMs) : '')
        : x.status === 'expired' || x.status === 'gone' || x.status === 'old' ? '' : timeLeft(x.expMs);
      return h(Design.TableRow, {
        key: x.id, label: statusIcon(x) + ' ' + (x.known ? x.name : 'Quest ' + String(x.id).slice(-8)),
        subLabel: [statusWord(x), x.reward, left, regionLabel(x.id), x.app, types, x.hidden && x.status !== 'locked' ? 'hidden' : '', Number.isFinite(x.progress) && x.status === 'enrolled' ? x.progress + '% done' : ''].filter(Boolean).join(' \u00b7 '),
        onPress: function () { openQuest(x); }
      });
    }
    var sections = c.group === 'none' ? [] : groupQuests(view, c.group);

    return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 24 } },
      h(V.components.Page, null,
        !!crashed && h(Design.TableRowGroup, { title: 'The quest list could not be built' },
          h(Design.TableRow, { label: 'Showing nothing for now', subLabel: crashed.slice(0, 200) }),
          h(Design.TableRow, { label: 'Copy report', subLabel: 'Includes this error. Please send it.', onPress: function () { copyReport(); } })),
        h(Design.TableRowGroup, { title: 'Next step' },
          h(Design.TableRow, { label: next.label, subLabel: next.sub, onPress: next.press }),
          h(Design.TableRow, { label: 'How to use', subLabel: 'A 30-second guide.', onPress: howTo }),
          !!msgS[0] && h(Design.TableRow, { label: msgS[0], onPress: function () { setMsg(''); }, subLabel: 'Tap to dismiss.' })),

        !!active.length && h(Design.TableRowGroup, { title: 'In progress (' + active.length + ')' },
          active.map(function (x) {
            var pct = Number.isFinite(x.progress) ? x.progress : 0;
            return h(Design.TableRow, {
              key: x.id, label: x.known ? x.name : 'Quest ' + String(x.id).slice(-8),
              subLabel: [bar(pct) + ' ' + pct + '%', x.taskText.join(', '), x.reward, timeLeft(x.expMs)].filter(Boolean).join(' \u00b7 '),
              onPress: function () { openQuest(x); }
            });
          })),

        h(Design.TableRowGroup, { title: 'Accept' },
          h(Design.TableRow, {
            label: 'Accept all live hidden (' + liveHidden.length + ')',
            subLabel: 'Hidden quests that are available now. Skips expired, accepted, finished, and known region-refused ones.',
            onPress: function () { confirmAccept(liveHidden, 'Accept ' + liveHidden.length + ' hidden quests?'); }
          }),
          h(Design.TableRow, {
            label: 'Accept all available (' + live.length + ')',
            subLabel: 'Every quest you have not accepted yet, hidden or not, except ones already known to be refused in your region.',
            onPress: function () { confirmAccept(live, 'Accept ' + live.length + ' quests?'); }
          }),
          !!claimable.length && h(Design.TableRow, {
            label: 'Claim finished quests (' + claimable.length + ')',
            subLabel: 'Claims the reward of every quest whose tasks are done.',
            onPress: function () { runBusy(function () { return claimList(claimable, setMsg); }); }
          }),
          h(Design.TableRow, {
            label: 'Retry refused quests' + (lockedN + goneN ? ' (' + (lockedN + goneN) + ')' : ''),
            subLabel: 'Forget what Discord refused so it is checked again, e.g. after turning a VPN on or off.',
            onPress: function () { clearRefused('all'); probeNextAt = 0; setMsg('Cleared. Refreshing...'); reloadQuests(true).then(function () { return loadProbe(true); }).then(function () { setMsg('Checked again: ' + probeStatus); }, function () { setMsg('Cleared. Pull to refresh the Quests screen.'); }); }
          }),
          !!lockedN && h(Design.TableRow, { label: 'Why are some refused?', subLabel: 'Discord does not offer them in your region. Tap for what to do.', onPress: vpnHelp })),

        // inputs go straight in the Page (like Valenced's own plugins), not inside a TableRowGroup
        h(TI, { value: q, placeholder: 'Search name, reward, game, type, country code', size: 'md', onChange: onText, onChangeText: onText }),
        h(Design.TableRowGroup, { title: 'Quests (' + view.length + ' of ' + all.length + ')' },
          h(Design.TableRow, (function () {
            if (userRegion.from === 'ip') return { label: 'Your country: ' + flag(ipCountry.cc, true) + ' (' + ipCountry.cc + ')', subLabel: 'From your IP, so it follows a VPN. ' + (userRegion.guess.length && userRegion.guess.indexOf(ipCountry.cc) < 0 ? 'The quests Discord shows you point to ' + flags(userRegion.guess, 3) + ', so Discord may see you elsewhere. ' : '') + 'Tap to check again.', onPress: function () { setMsg('Checking your country...'); detectCountry(true).then(function () { setMsg(ipCountry.cc ? 'You are in ' + ipCountry.cc + '.' : 'Country check ' + ipCountry.status); }); } };
            if (userRegion.codes.length) return { label: 'Your region: ' + flags(userRegion.codes, 4, true), subLabel: 'Guessed from the ' + userRegion.n + ' region-limited quests Discord shows you. Tap to try your IP instead.', onPress: function () { detectCountry(true).then(function () { setMsg(ipCountry.cc ? 'You are in ' + ipCountry.cc + '.' : 'Country check ' + ipCountry.status); }); } };
            return { label: 'Your country: not known yet', subLabel: (c.detectIp ? 'IP check ' + ipCountry.status + '. ' : 'IP check is off in Options. ') + 'Tap to try.', onPress: function () { detectCountry(true).then(function () { setMsg(ipCountry.cc ? 'You are in ' + ipCountry.cc + '.' : 'Country check ' + ipCountry.status); }); } };
          })()),
          h(Design.TableRow, { label: 'Show: ' + c.filter + ' (' + view.length + ')', subLabel: 'Tap to change. Next: ' + cycle(FILTERS, c.filter) + '. All options: ' + FILTERS.join(', ') + '.', onPress: function () { set({ filter: cycle(FILTERS, c.filter) }); } }),
          h(Design.TableRow, { label: 'Region: ' + c.region, subLabel: 'Tap to change: ' + REGION_FILTERS.join(' / ') + '. You can also search a country code like US or IQ.', onPress: function () { set({ region: cycle(REGION_FILTERS, c.region) }); } }),
          h(Design.TableRow, { label: 'Group by: ' + c.group, subLabel: 'Tap to change: ' + GROUPS.join(' / ') + '.', onPress: function () { set({ group: cycle(GROUPS, c.group) }); } }),
          cc.top.length > 0 && h(Design.TableRow, {
            label: 'Unlock by country: ' + cc.top.slice(0, 3).map(function (code) { return flag(code, true) + ' (' + cc.counts[code] + ')'; }).join(', '),
            subLabel: 'Live hidden quests each country would show you. Tap for the full list.',
            onPress: showCountries
          }),
          view.length === 0
            ? h(Design.TableRow, { label: q ? 'No quests match \u201c' + q + '\u201d' : 'No quests in this view', subLabel: q ? 'Clear the search or change \u201cShow\u201d.' : 'Try \u201cShow: all\u201d.' })
            : c.group === 'none' ? view.map(questRow) : null),
        c.group !== 'none' && sections.map(function (sec) {
          return h(Design.TableRowGroup, { key: sec.title, title: sec.title + ' (' + sec.items.length + ')' }, sec.items.map(questRow));
        }),

        h(Design.TableRowGroup, { title: 'VPN apps' },
          h(Design.TableRow, { label: vpnTop.length ? 'Best country now: ' + vpnTop.map(function (k) { return flag(k, true); }).join(', ') : 'Pick a country that unlocks the most quests', subLabel: 'Switch the VPN to it, and the plugin notices and re-checks by itself.', onPress: vpnHelp }),
          VPN_OK.map(function (v) { return h(Design.TableRow, { key: v.name, label: v.name, subLabel: v.url.replace(/^https:\/\//, ''), onPress: function () { RN.Linking.openURL(v.url).catch(function () { setMsg('Could not open ' + v.url); }); } }); }),
          VPN_OK.length === 0 && h(Design.TableRow, { label: 'No VPN links yet', subLabel: 'Add them in the VPN_LINKS list at the top of the plugin code.' })),

        h(Design.TableRowGroup, { title: 'Options' },
          h(Design.TableSwitchRow, { label: 'Show live hidden quests in Discord’s Quests screen', subLabel: 'Adds hidden quests that are available or accepted to the native list. Reload after changing.', value: !!c.showHidden, onValueChange: function (v) { set({ showHidden: v }); } }),
          h(Design.TableSwitchRow, { label: 'Find my country from my IP', subLabel: 'Asks api.country.is (then ipwho.is) which country your connection is in. Nothing else is sent.', value: !!c.detectIp, onValueChange: function (v) { set({ detectIp: v }); if (v) detectCountry(true); } }),
          h(Design.TableSwitchRow, { label: 'Claim rewards automatically', subLabel: 'Claims a quest\u2019s reward once all its tasks are done. Failures show in the Last accept log.', value: !!c.autoClaim, onValueChange: function (v) { set({ autoClaim: v }); } }),
          h(Design.TableSwitchRow, { label: 'Accept new quests automatically', subLabel: 'Off by default. Only quests that appear after you turn this on. Stops by itself if Discord asks for a captcha.', value: !!c.autoAccept, onValueChange: function (v) {
            if (!v) { set({ autoAccept: false }); return; }
            if (!selfAt) { setMsg('Wait until your quests have loaded, then turn this on.'); return; }
            set({ autoAccept: true, aaBase: all.map(function (z) { return z.id; }).slice(-1000) });
            setMsg('Auto-accept is on. The ' + all.length + ' quests that exist now are left alone.');
          } }),
          h(Design.TableSwitchRow, { label: 'Remind me before accepted quests expire', subLabel: 'A toast 24 hours and 3 hours before — and the same for a finished quest’s reward, if it is still unclaimed.', value: !!c.remind, onValueChange: function (v) { set({ remind: v }); } }),
          h(Design.TableSwitchRow, { label: 'Alert me about new quests', subLabel: 'Says when a new quest is a hidden one.', value: !!c.alertNew, onValueChange: function (v) { set({ alertNew: v }); } }),
          h(Design.TableSwitchRow, { label: 'Soonest-expiring first', value: !!c.sortSoonest, onValueChange: function (v) { set({ sortSoonest: v }); } }),
          h(Design.TableSwitchRow, { label: 'Download quest names automatically', subLabel: 'About 5 MB from GitHub, at most every 6 hours, only when hidden quests have no details.', value: !!c.autoMeta, onValueChange: function (v) { set({ autoMeta: v }); } }),
          h(Design.TableSwitchRow, { label: 'Check hidden quests with Discord', subLabel: 'Small, spaced-out requests that confirm a quest is still active.', value: !!c.autoProbe, onValueChange: function (v) { set({ autoProbe: v }); } }),
          h(Design.TableRow, { label: 'Delay between accepts: ' + (c.acceptDelay / 1000) + 's', subLabel: 'Tap to change: 1s / 1.5s / 3s / 5s.', onPress: function () { set({ acceptDelay: cycle([1000, 1500, 3000, 5000], c.acceptDelay) }); } })),

        h(Design.TableRowGroup, { title: 'Health check (' + health.filter(function (i) { return i.ok === false; }).length + ' problems)' },
          health.map(function (i) { return h(Design.TableRow, { key: i.name, label: (i.ok === true ? '\u2705 ' : i.ok === false ? '\u274C ' : '\u2796 ') + i.name, subLabel: i.detail }); })),

        h(Design.TableRowGroup, { title: 'Details and tools' },
          h(Design.TableRow, { label: all.length + ' quests: ' + live.length + ' available, ' + hiddenCount + ' hidden by client' + (lockedN ? ', ' + lockedN + ' not offered' : '') + (goneN ? ', ' + goneN + ' expired' : '') }),
          h(Design.TableRow, { label: 'Names: ' + (all.length - stubCount) + ' of ' + all.length + ' have details' + (stubCount ? ' (' + stubCount + ' only an id)' : ''), subLabel: 'From a community tracker (' + metaStatus + '). Quests newer than it stay as ids. Tap to download.', onPress: function () { setMsg('Downloading quest details...'); loadMeta(true).then(function (okM) { setMsg(okM ? 'Quest details updated.' : 'Quest details: ' + metaStatus); }); } }),
          h(Design.TableRow, { label: 'Regions: ' + regionStatus, subLabel: 'Updated ' + regionAge + '. Community list, may be out of date. Tap to refresh.', onPress: function () { setMsg('Updating regions...'); loadRegions(true).then(function (okR) { setMsg(okR ? 'Regions updated.' : 'Regions: ' + regionStatus); }); } }),
          h(Design.TableRow, { label: 'Requests sent to Discord in the last hour: ' + sentLastHour(), subLabel: Date.now() < backoffUntil ? 'Discord asked for a pause, resuming in ' + Math.ceil((backoffUntil - Date.now()) / 60000) + ' min.' : 'Kept low on purpose: the list reloads every 30 min (5 min while a quest is in progress), live checks stop at ' + (BG_BUDGET - 10) + ' requests an hour, and a saved list under 5 min old skips the load at start.' }),
          h(Design.TableRow, { label: 'Live check: ' + probeStatus, subLabel: 'Asks Discord if each hidden quest is still active (newest 25 at a time). Tap to run now.', onPress: function () { setMsg('Checking with Discord...'); loadProbe(true).then(function () { setMsg('Live check: ' + probeStatus); }); } }),
          h(Design.TableRow, (function () {
            var e = enrollLog[enrollLog.length - 1];
            if (!e) return { label: 'Last accept: none yet', subLabel: 'Every accept, including Discord’s own button, is recorded here with the server’s answer.' };
            var qq = all.filter(function (x) { return x.id === e.id; })[0];
            return {
              label: 'Last accept: ' + (e.ok ? 'worked' : 'refused') + ' · ' + (qq && qq.known ? qq.name : e.id) + ' · ' + e.src,
              subLabel: e.text + (e.sent ? ' (sent ' + e.sent + ')' : '') + '. Tap to copy the last ' + enrollLog.length + '.',
              onPress: function () { copyText(JSON.stringify(enrollLog.map(function (z) { return { id: z.id, ok: z.ok, by: z.src, reply: z.text, sent: z.sent, secondsAgo: Math.round((Date.now() - z.at) / 1000) }; }), null, 2), setMsg); }
            };
          })()),
          h(Design.TableRow, (function () {
            var f = lastHook.useFilteredQuests;
            if (!f) return { label: 'Discord\u2019s own Quests screen: not opened since start', subLabel: 'The plugin does not need it. This only matters for the \u201cshow hidden quests there\u201d option.' };
            var shown = Array.isArray(f.quests) ? f.quests.length : 0, hid = Array.isArray(f.excludedQuests) ? f.excludedQuests.length : 0;
            return { label: 'Discord\u2019s own Quests screen: shows ' + shown + ', hides ' + hid, subLabel: shown === 0 && selfQuests.length ? 'It is empty but the plugin found ' + selfQuests.length + '. The plugin asked Discord to reload; reopen the screen.' : 'What Discord itself got from the server last time you opened it.' };
          })()),
          !!skippedHidden && h(Design.TableRow, { label: skippedHidden + ' hidden quest(s) not added to Discord’s list', subLabel: 'No details for them yet, so Discord’s quest card could not draw them.' }),
          !hasHttp && h(Design.TableRow, { label: 'Discord HTTP client NOT found', subLabel: 'Needed to load and accept quests. Reload the app and try again.' }),
          h(Design.TableRow, {
            label: 'Refresh quests from Discord',
            subLabel: 'Quest list: ' + selfStatus + (selfAt ? ' (' + Math.max(0, Math.round((Date.now() - selfAt) / 60000)) + ' min ago)' : ''),
            onPress: function () { setMsg('Reloading...'); reloadQuests(true).then(function () { setMsg(selfAt ? 'Reloaded: ' + selfStatus : 'Reload ' + selfStatus); }); }
          }),
          h(Design.TableRow, { label: 'Copy report', subLabel: 'Version, health and recent accepts as text for a bug report. No token, no sealed data.', onPress: function () { copyReport(); } }),
          h(Design.TableRow, { label: 'Copy everything as JSON', subLabel: 'Raw quests plus store/hook keys, for bug reports.', onPress: function () { copyText(redact(reportJson(d)), setMsg); } }),
          h(Design.TableSwitchRow, { label: 'Send reports to the developer', subLabel: webhookOn() ? 'When on, "Copy report" also sends a copy with a report number and your Discord name and id. Never your token.' : 'Not set up in this build.', value: c.sendReports !== false, onValueChange: function (v) { set({ sendReports: !!v }); } }),
          installsOn() && h(Design.TableRow, { label: 'People who installed this plugin', subLabel: installCount == null ? 'loading...' : String(installCount) }))));
  }

  // ---------- plugin ----------
  // Test hook: only exists when a test sets globalThis.__QI_TEST__ before loading the script.
  if (typeof globalThis !== 'undefined' && globalThis.__QI_TEST__) {
    exports.__test = {
      parseRegions: parseRegions, inferRegion: inferRegion, access: access, rateLimited: rateLimited, guessLanguage: guessLanguage,
      groupQuests: groupQuests, reportJson: reportJson, sendReport: sendReport, countInstall: countInstall, readInstallCount: readInstallCount, installsOn: installsOn, setStorage: function (cache) { storageRef = { cache: cache, set: function (p) { Object.assign(cache, p); return Promise.resolve(); } }; }, webhookOn: webhookOn, nextReportNo: nextReportNo, isCaptcha: isCaptcha, trimQuest: trimQuest, newestIds: newestIds, loadSnapshot: loadSnapshot,
      snapshotState: function () { return { at: snapshotAt, q: selfQuests, x: selfExcluded, selfAt: selfAt }; }, cname: cname, flag: flag, describe: describe, redact: redact, bar: bar, timeLeft: timeLeft, regionLabel: regionLabel,
      withTimeout: withTimeout,
      state: function () { return { backoffUntil: backoffUntil, backoffLevel: backoffLevel }; },
      reset: function () { backoffUntil = 0; backoffLevel = 0; lastLimitAt = 0; },
      setRegions: function (m) { regionMap = m; replacedBy = {}; },
      setUser: function (codes) { userRegion = { codes: codes, n: codes.length, from: 'ip', guess: [] }; },
      setLearned: function (m) { learnedMap = m; }, applyStatusUpdate: applyStatusUpdate,
      setQuests: function (q, x) { selfQuests = q; selfExcluded = x || []; selfAt = Date.now(); },
      pushState: function () { return { hooked: pushHooked, seen: pushSeen, blockedUntil: questBlockedUntil }; },
      setBlocked: function (t) { questBlockedUntil = t; }, unify: unify, applyView: applyView, healthItems: healthItems,
      liveUsable: liveUsable, trailingText: trailingText,
      claimOne: claimOne, enrollOne: enrollOne, claimList: claimList, acceptList: acceptList
    };
  }
  exports.default = plugin({
    jsonStorage: { load: true, default: DEFAULTS },
    start: function (ctx) {
      var cleanup = ctx.cleanup;
      storageRef = ctx.jsonStorage;
      // Enabling the plugin without restarting the app counts as a late start. We used to stop here and make
      // Valenced ask for a reload before anything ran, which meant auto-claim/auto-accept (and everything else)
      // stayed off until the user did that manually. Nothing below depends on init-time module state - the
      // Discord API access is all resolved lazily, the HTTP/gateway patches apply whenever they're installed - so
      // a late start can safely run the background loop right away. Still tell Valenced a reload would be welcome,
      // in case it wants to show its own notice about it, but don't block on it.
      if (ctx.plugin.startedLate) { try { ctx.plugin.requireReload(); } catch (e) {} }

      // Discord's Quests screen can be left showing an old (empty) answer after the connection changes.
      // When it shows no quests but our own fresh copy has some, ask Discord to reload its list (at most every 30 s).
      var lastKick = 0;
      function kickIfStale(res) {
        try {
          if (!isObj(res) || (Array.isArray(res.quests) && res.quests.length) || !selfQuests.length || Date.now() - lastKick < 30000) return;
          lastKick = Date.now();
          var m = enrollModule();
          if (m) setTimeout(function () { try { Promise.resolve(m.fetchCurrentQuests()).catch(function () {}); } catch (e) {} }, 0);
        } catch (e) { /* never break the screen */ }
      }

      // Discord pushes quest changes over the gateway as they happen; apply them straight to our cache instead
      // of waiting for the next poll. This is additive only: a brand new quest still needs a real GET, so polling
      // keeps running underneath as the safety net (and the only thing that notices a quest appearing or vanishing).
      try {
        if (typeof flux.onFluxEventDispatched === 'function') {
          cleanup(flux.onFluxEventDispatched('QUESTS_USER_STATUS_UPDATE', function (payload) {
            try { applyStatusUpdate(payload && payload.user_status); } catch (e) {}
            return payload;
          }));
          cleanup(flux.onFluxEventDispatched('QUESTS_USER_COMPLETION_UPDATE', function (payload) {
            try { var t = Date.parse(payload && payload.quest_enrollment_blocked_until); if (Number.isFinite(t)) questBlockedUntil = t; } catch (e) {}
            return payload;
          }));
          pushHooked = true;
        }
      } catch (e) { pushHooked = false; }

      // observe Discord's quest hooks; optionally merge hidden quests into the native list
      cleanup(finders.getModules(
        finders.filters.withProps('useFilteredQuests', 'useClaimedQuests'),
        function (mod) {
          ['useFilteredQuests', 'useClaimedQuests'].forEach(function (name) {
            cleanup(V.patcher.instead(mod, name, function (args, orig) {
              var res = Reflect.apply(orig, this, args);
              lastHook[name] = res; lastHookAt = Date.now();
              if (name === 'useFilteredQuests') kickIfStale(res);
              if (name === 'useFilteredQuests' && cfgNow().showHidden) {
                try { return mergeHidden(res); } catch (e) { ctx.plugin.reportError(e); }
              }
              return res;
            }));
          });
        },
        { max: Infinity }
      ));

      // Watch accept requests (read-only: the original call always runs unchanged and its result is returned as is)
      var httpPatched = false;
      function patchHttp() {
        if (httpPatched) return;
        try {
          var http = httpModule();
          if (!http) return;
          httpPatched = true;
          cleanup(V.patcher.instead(http, 'post', function (args, orig) {
            var p = Reflect.apply(orig, this, args);
            try {
              var o = args[0];
              var m = isObj(o) && typeof o.url === 'string' ? /\/quests\/(\d{5,25})\/enroll\b/.exec(o.url) : null;
              if (m) {
                var id = m[1], src = viaPlugin > 0 ? 'plugin' : 'Discord', sent = bodyPreview(o.body);
                Promise.resolve(p).then(function (r) {
                  recordEnroll(id, true, 'HTTP ' + (isObj(r) && r.status ? r.status : 'ok') + ' ' + bodyPreview(isObj(r) ? r.body : ''), src, sent);
                }, function (e) { recordEnroll(id, false, errText(e), src, sent); markRefused(id, e); });
              }
            } catch (e) { /* never let logging break a request */ }
            return p;
          }));
        } catch (e) { ctx.plugin.reportError(e); }
      }
      patchHttp();

      // new-quest alerts
      var seenMemo = null, startedAt = Date.now();
      function check() {
        try {
          if (RN.AppState.currentState !== 'active') return;
          var c = cfgNow();
          // the first pass only records what already exists, so wait until our own full list is in
          // (or two minutes have passed), or every already-hidden quest would be announced as new
          if (!c.seeded && !selfAt && Date.now() - startedAt < 120000) return;
          var quests = unify(collect());
          if (quests.length === 0) return;
          if (!seenMemo) seenMemo = new Set(c.seen);
          var fresh = quests.filter(function (x) { return !seenMemo.has(x.id); });
          if (fresh.length === 0) return;
          fresh.forEach(function (x) { seenMemo.add(x.id); });
          // Tracking which ids are new runs regardless of the toast switch below, because the native-store
          // kick that follows must not depend on it - "Alert me about new quests" is only about the toast.
          if (c.seeded) {
            if (c.alertNew) {
              var shown = 0;
              fresh.forEach(function (d) {
                if (['expired', 'claimed', 'completed'].indexOf(d.status) >= 0) return;
                var rl = regionLabel(d.id);
                if (shown++ < 3) toast('QI_NEW_' + d.id, (d.hidden ? 'New hidden quest: ' : 'New quest: ') + (d.known ? d.name : 'no details yet') + (d.reward ? ' (' + d.reward + ')' : '') + (rl ? ' ' + rl : ''));
              });
              if (shown > 3) toast('QI_NEW_MORE', '+' + (shown - 3) + ' more new quests');
            }
            // A quest id that never existed before just turned up in our own copy (fetchSelf's background
            // poll): nudge Discord's own store too, not only ours, so its native Quests screen - and
            // anything tied to it, like its own quest badge/counter - picks the new quest up right away
            // instead of only once the user happens to open that screen by hand.
            var m = enrollModule();
            if (m) setTimeout(function () { try { Promise.resolve(m.fetchCurrentQuests()).catch(function () {}); } catch (e) {} }, 0);
          }
          ctx.jsonStorage.set({ seeded: true, seen: Array.from(seenMemo).slice(-500) }).catch(function () {});
        } catch (e) { ctx.plugin.reportError(e); }
      }
      var remMemo = null;
      function remind() {
        try {
          if (RN.AppState.currentState !== 'active') return;
          var c = cfgNow();
          if (!c.remind) return;
          if (!remMemo) remMemo = new Set(c.reminded);
          var changed = false;
          unify(collect()).forEach(function (x) {
            if (x.status === 'enrolled' && Number.isFinite(x.expMs)) {
              var left = x.expMs - Date.now();
              if (left > 0 && left <= 24 * 3600000) {
                var tier = left <= 3 * 3600000 ? '3' : '24', key = x.id + ':' + tier;
                if (!remMemo.has(key)) {
                  remMemo.add(key); remMemo.add(x.id + ':24'); changed = true;
                  toast('QI_EXP_' + key, (x.known ? x.name : 'A quest') + ' expires in ' + timeLeft(x.expMs).replace(' left', '') + (Number.isFinite(x.progress) ? ' (' + x.progress + '% done)' : ''), false, 'clock');
                }
              }
            }
            // The reward's own, separate deadline (claimMs): if autoClaim is off, stuck in a backoff/cooldown,
            // or has already used up its retry attempts for this quest, a finished reward can otherwise expire
            // unclaimed with no warning at all.
            if (x.claimable && Number.isFinite(x.claimMs)) {
              var leftC = x.claimMs - Date.now();
              if (leftC > 0 && leftC <= 24 * 3600000) {
                var tierC = leftC <= 3 * 3600000 ? 'c3' : 'c24', keyC = x.id + ':' + tierC;
                if (!remMemo.has(keyC)) {
                  remMemo.add(keyC); remMemo.add(x.id + ':c24'); changed = true;
                  toast('QI_CLAIMEXP_' + keyC, (x.known ? x.name : 'A quest') + '’s reward can still be claimed for ' + timeLeft(x.claimMs).replace(' left', '') + ' — claim it before it expires' + (x.reward ? ' (' + x.reward + ')' : ''), true, 'clock');
                }
              }
            }
          });
          if (changed) ctx.jsonStorage.set({ reminded: Array.from(remMemo).slice(-300) }).catch(function () {});
        } catch (e) { ctx.plugin.reportError(e); }
      }
      var timer = null;
      Promise.resolve(ctx.jsonStorage.get()).catch(function () {}).then(function () {
        var cs = cfgNow();
        if (isObj(cs.regions) && Object.keys(cs.regions).length) setRegions(cs.regions, Number(cs.regionsAt) || 0);
        if (isObj(cs.meta) && Object.keys(cs.meta).length) setMeta(cs.meta, Number(cs.metaAt) || 0);
        if (isObj(cs.gone)) Object.keys(cs.gone).forEach(function (k) { if (/^\d{5,25}$/.test(k) && typeof cs.gone[k] === 'number' && cs.gone[k] > (Number(cs.goneClearedAt) || 0)) goneMap[k] = cs.gone[k]; });
        if (isObj(cs.locked)) Object.keys(cs.locked).forEach(function (k) { if (/^\d{5,25}$/.test(k) && typeof cs.locked[k] === 'number' && cs.locked[k] > (Number(cs.lockedClearedAt) || 0)) lockedMap[k] = cs.locked[k]; });
        if (isObj(cs.learned)) Object.keys(cs.learned).forEach(function (k) { var r = cs.learned[k]; if (/^\d{5,25}$/.test(k) && isObj(r) && Array.isArray(r.y) && Array.isArray(r.n)) learnedMap[k] = { y: codeList(r.y), n: codeList(r.n) }; });
        loadSnapshot(cs.snapshot);
        loadRegions(false);
        if (cs.detectIp) detectCountry(true);
        // Nudge Discord's own fetchCurrentQuests() here too, not just our own GET - the same combo
        // reloadQuests(true) already uses everywhere else. Without this, a cold start that never visits
        // Discord's native Quests screen can leave whatever that screen's own load path sets up undone,
        // and the plugin depends on the user opening that screen by hand before quests show up at all.
        if (!(snapshotAt && Date.now() - snapshotAt < SNAPSHOT_FRESH)) reloadQuests(true).catch(function () {});
        probeNextAt = Date.now() + 60000;   // no live-check burst while the app is still starting
        // one pass every 8 s; each step decides for itself whether it is due, so most passes send nothing
        function tickOnce() {
          patchHttp();
          if (RN.AppState.currentState === 'active') {
            var c = cfgNow();
            if (c.detectIp) detectCountry(false);
            fetchSelf(false); maybeMeta(); maybeProbe(); remind();
            if (c.autoClaim) autoClaim().catch(function (e) { ctx.plugin.reportError(e); });
            countInstall().catch(function () {});
            if (c.autoAccept) autoAccept(function () { ctx.jsonStorage.set({ autoAccept: false }).catch(function () {}); }).catch(function (e) { ctx.plugin.reportError(e); });
          }
          check();
        }
        timer = setInterval(tickOnce, 8000);
        check();
      });
      cleanup(function () { if (timer) clearInterval(timer); });

      // a row of its own in Valenced's settings list (next to Plugins, Themes, Developer ...)
      try {
        var S = V.discord.modules.settings, ROW = 'moon.quest-inspector.row', offs = [];
        cleanup(function () { offs.forEach(function (f) { try { f(); } catch (e) {} }); });
        var QuestScreen = function (sp) {
          React.useLayoutEffect(function () { try { sp.navigation.setOptions({ title: 'Quest Inspector' }); } catch (e) {} }, []);
          return h(Inspector, { api: { jsonStorage: ctx.jsonStorage } });
        };
        var useTrailing = function () {
          var t = React.useState(0);
          React.useEffect(function () { var i = setInterval(function () { t[1](function (n) { return n + 1; }); }, 6000); return function () { clearInterval(i); }; }, []);
          try { return trailingText(unify(collect())); } catch (e) { return ''; }
        };
        var register = function () {
          offs.push(S.registerSettingsItem(ROW, {
            parent: null, type: 'route',
            IconComponent: function () { return h(V.components.TableRowAssetIcon, { name: 'QuestsIcon' }); },
            useTitle: function () { return 'Quest Inspector'; },
            useTrailing: useTrailing,
            screen: { route: ROW, getComponent: function () { return QuestScreen; } }
          }));
          offs.push(S.addSettingsItemToSection('VALENCED', ROW, -1));
          rowRegistered = true;
          if (typeof S.refreshSettings === 'function') S.refreshSettings();
        };
        cleanup(S.onSettingsModulesLoaded(register));
      } catch (e) { ctx.plugin.reportError(e); }
    },
    SettingsComponent: Inspector
  });
  return exports;
})({});
