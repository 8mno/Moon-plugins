(function (exports) {
  var V = valenced;

  // ==================== EDIT HERE: the plugin's own details, shown on the info page ====================
  var AUTHOR_NAME = 'Moon';
  var AUTHOR_URL = 'https://github.com/8mno';
  var SOURCE_URL = 'https://github.com/8mno/Moon-plugins/tree/main/Valenced/plugins/plugin-hub';
  var SUBMIT_URL = 'https://github.com/8mno/Moon-plugins/issues/new';
  // Optional: an online list shaped like src/repos.json, merged with the built-in one. Leave empty to turn it off.
  var CATALOG_URL = '';
  // =====================================================================================================

  // The repositories offered to everyone, written in src/repos.json and put here by build.js.
  var BUNDLED_REPOS = {"_help":"Add one object per repository. Required: url. Optional: name, description, source (GitHub page, used for the avatar), avatar (image link), badges (OFFICIAL, TRUSTED, DEVELOPER, POPULAR, UTILITY, PORTS, THEMES, ICONS, ...), kinds ({ \"plugin.id\": \"themes\" | \"icons\" } for repositories whose index does not mark themes or icons). Then run: node build.js","repos":[{"url":"https://8mno.github.io/Moon-plugins/Valenced/","name":"Moon's Plugins","description":"Moon's plugins for Valenced.","source":"https://github.com/8mno/Moon-plugins","badges":["Developer"]}]};

  // Valenced evaluates this script before Discord's modules are ready (preInit), so nothing from the
  // valenced API is read while this file loads: every API object is resolved on first use.
  function lazy(get) {
    return new Proxy({}, { get: function (_, key) { return get()[key]; } });
  }
  var React = lazy(function () { return V.react.React; });
  var RN = lazy(function () { return V.react.ReactNative; });
  var Design = lazy(function () { return V.discord.design.Design; });
  function h() { return React.createElement.apply(null, arguments); }

  var PLUGIN_VERSION = '0.1.1';
  var SELF_ID = 'moon.plugin-hub';
  var BUILT_IN_URL = 'https://community.valenced.app/index.json';

  var DEFAULTS = {
    favorites: {},          // "repoUrl|id" -> 1
    snaps: {},              // repoUrl -> { id: [version, changedAt, firstSeenAt] }, kept locally to know what is new
    savedRepos: [],         // repositories kept in the list without being added to Valenced
    alertMode: 'all',       // all | new | updates | off
    haptics: true,
    compact: false,
    scanBeforeInstall: true,   // scan every plugin from a repository that is not built in, before it is installed
    warnDuplicates: true,      // say when the same plugin exists in more than one repository
    sort: 'default',        // default | name | updated | new | installed
    kind: 'plugins',        // plugins | themes | icons
    noticeHidden: false,
    seenUpdates: [],        // "id@version" already announced
    seenNew: [],            // "repoUrl|id" already announced
    seeded: false,
    intro: false,
    useCatalog: true
  };
  var SORTS = ['default', 'name', 'updated', 'new', 'installed'];
  var KINDS = ['plugins', 'themes', 'icons'];
  var KIND_LABEL = { plugins: 'Plugins', themes: 'Themes', icons: 'Icons' };
  var ALERT_MODES = ['all', 'new', 'updates', 'off'];
  var SORT_LABEL = { 'default': 'Default', name: 'A-Z', updated: 'Recently updated', 'new': 'Newest', installed: 'Installed first' };
  var ALERT_LABEL = { all: 'new and updated', 'new': 'new only', updates: 'updates only', off: 'off' };
  var WEEK = 7 * 86400000;
  var INDEX_MAX = 6 * 1024 * 1024;
  var ZIP_MAX = 5 * 1024 * 1024;
  var FILE_MAX = 3 * 1024 * 1024;
  var UNPACKED_MAX = 24 * 1024 * 1024;
  var PAGE_SIZE = 30;
  var POLL_MS = 30 * 60 * 1000;
  // ---------- helpers ----------
  function isObj(x) { return typeof x === 'object' && x !== null; }
  function own(o, k) { return isObj(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function errText(e) { return (e && e.message) ? String(e.message) : String(e); }
  function str(v, max) { return (typeof v === 'string' || typeof v === 'number') ? String(v).slice(0, max) : ''; }
  function withTimeout(p, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error((label || 'Request') + ' timed out.')); } }, ms);
      Promise.resolve(p).then(
        function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  // a repository address is either a folder that holds index.json or the index.json itself
  function isIndexFile(u) { return /\.json\/*(\?.*)?$/i.test(u); }
  function slash(u) { return isIndexFile(u) ? u.replace(/(\.json)\/+(?=\?|$)/i, '$1') : u.replace(/\/*$/, '/'); }
  function indexUrl(u) { return isIndexFile(u) ? u : slash(u) + 'index.json'; }
  function hostOf(u) { var m = /^https:\/\/([^/?#]+)/i.exec(String(u)); return m ? m[1].toLowerCase() : ''; }
  function sameRepo(a, b) { return slash(a) === slash(b); }
  function validRepoUrl(u) { return typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/i.test(u.trim()) && u.length < 300; }

  // versions: 1.2.3, 1.2.3-beta1. A labeled version sorts before its bare version.
  function parseVersion(v) {
    var m = /^v?([0-9]+(?:\.[0-9]+)*)(?:-([0-9A-Za-z.]+))?$/.exec(String(v == null ? '' : v).trim());
    if (!m) return null;
    return { nums: m[1].split('.').map(Number), pre: m[2] || '' };
  }
  function cmpVersion(a, b) {
    var x = parseVersion(a), y = parseVersion(b);
    if (!x || !y) { if (x) return 1; if (y) return -1; return String(a).localeCompare(String(b)); }
    var n = Math.max(x.nums.length, y.nums.length);
    for (var i = 0; i < n; i++) { var d = (x.nums[i] || 0) - (y.nums[i] || 0); if (d) return d < 0 ? -1 : 1; }
    if (x.pre === y.pre) return 0;
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    return x.pre < y.pre ? -1 : 1;
  }
  function formatBytes(n) {
    if (!Number.isFinite(n)) return '';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function ago(ms) {
    if (!ms) return '';
    var s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  var storageRef = null;
  function cfgNow() { return Object.assign({}, DEFAULTS, storageRef && storageRef.cache); }
  function saveCfg(p) { return storageRef ? Promise.resolve(storageRef.set(p)).catch(function () {}) : Promise.resolve(); }

  // ---------- UI helpers: toast, popup, confirm, clipboard, haptics ----------
  var iconCache = {};
  function icon(names) {
    var key = names.join('|');
    if (Object.prototype.hasOwnProperty.call(iconCache, key)) return iconCache[key];
    var found;
    for (var i = 0; i < names.length && !found; i++) {
      try { found = V.utils.discord.lookupGeneratedIconComponent(names[i]); } catch (e) { found = undefined; }
    }
    if (found) iconCache[key] = found;
    return found;
  }
  var TOAST_ICONS = { ok: ['CircleCheckIcon'], bad: ['CircleXIcon', 'FileWarningIcon'], copy: ['CopyIcon'], 'new': ['PuzzlePieceIcon', 'GiftIcon'], update: ['DownloadIcon', 'ArrowAngleUpRightIcon'] };
  function toast(key, text, bad, kind) {
    try {
      var o = { text: text };
      if (bad) o.variant = 'critical';
      var ic = icon(TOAST_ICONS[kind || (bad ? 'bad' : 'ok')] || []);
      if (ic) o.icon = ic;
      V.discord.actions.ToastActionCreators.open(key, o);
    } catch (e) {}
  }
  function tap() {
    try { if (cfgNow().haptics && RN.Platform.OS === 'android') RN.Vibration.vibrate(12); } catch (e) {}
  }
  var popupSeq = 0;
  // buttons: [{ text, style: 'cancel' | 'destructive', onPress }]. The first other button is the main one.
  function popup(title, message, buttons, onDismiss) {
    var list = Array.isArray(buttons) && buttons.length ? buttons : [{ text: 'Close', style: 'cancel' }];
    try {
      var D = Design, AC = V.discord.actions.AlertActionCreators;
      if (!D.AlertModal || !D.AlertActionButton || !D.Text || !AC || typeof AC.openAlert !== 'function') throw new Error('no alert modal');
      var key = 'PH_POPUP_' + (++popupSeq), mainDone = false;
      var actions = list.map(function (b, i) {
        var variant = b.style === 'cancel' ? 'secondary' : b.style === 'destructive' ? 'destructive' : (!mainDone && (mainDone = true)) ? 'primary' : 'secondary';
        return h(D.AlertActionButton, { key: i, variant: variant, text: b.text, onPress: function () { if (b.onPress) { try { b.onPress(); } catch (e) {} } } });
      });
      AC.openAlert(key, h(D.AlertModal, { title: String(title), content: h(D.Text, { variant: 'text-md/medium', color: 'text-default' }, String(message || '')), actions: h(React.Fragment, null, actions) }), onDismiss);
    } catch (e) {
      RN.Alert.alert(String(title), String(message || ''), list.map(function (b) { return { text: b.text, style: b.style, onPress: b.onPress }; }));
    }
  }
  function confirm(title, text, label, style) {
    return new Promise(function (done) {
      popup(title, text, [
        { text: label || 'Continue', style: style, onPress: function () { done(true); } },
        { text: 'Cancel', style: 'cancel', onPress: function () { done(false); } }
      ], function () { done(false); });
    });
  }
  function copyText(text, setMsg) {
    try {
      V.externals.ReactNativeClipboard.Clipboard.setString(text);
      if (setMsg) setMsg('Copied ' + text.length + ' characters.');
      toast('PH_COPIED', 'Copied to clipboard', false, 'copy');
      return;
    } catch (e) {}
    try { RN.Share.share({ message: text }); } catch (e2) { if (setMsg) setMsg('Could not copy or share.'); }
  }

  // ---------- the native bridge ----------
  var wrapped = false, probed = false;
  function callNative(name, args) {
    var m = V.modules && V.modules.native;
    if (!m || typeof m.callNativeMethod !== 'function') return Promise.reject(new Error('Valenced native bridge not found'));
    return Promise.resolve(m.callNativeMethod(name, args || [])).then(function (reply) {
      probed = true;
      var keys = isObj(reply) && !Array.isArray(reply) ? Object.keys(reply) : [];
      if (keys.length === 1 && keys[0] === 'result') { wrapped = true; return reply.result; }
      if (keys.length === 1 && keys[0] === 'error') {
        wrapped = true;
        var er = reply.error || {};
        throw Object.assign(new Error(er.message || er.code || 'Unknown error'), { code: er.code, details: er.details, host: true });
      }
      return reply;
    });
  }
  // the reply shape is only known after the first call
  function usesEnvelope() {
    if (probed) return Promise.resolve(wrapped);
    return callNative('valenced.plugins.repos.list').catch(function () {}).then(function () { return wrapped; });
  }
  // ---------- SHA-256 (the download is checked against the hash in the repository index) ----------
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256(bytes) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var len = bytes.length, total = (((len + 9 + 63) >> 6) << 6);
    var buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    var bits = len * 8, hi = Math.floor(bits / 4294967296), lo = bits >>> 0;
    buf[total - 8] = hi >>> 24; buf[total - 7] = hi >>> 16; buf[total - 6] = hi >>> 8; buf[total - 5] = hi;
    buf[total - 4] = lo >>> 24; buf[total - 3] = lo >>> 16; buf[total - 2] = lo >>> 8; buf[total - 1] = lo;
    var w = new Array(64);
    for (var off = 0; off < total; off += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = ((buf[off + i * 4] << 24) | (buf[off + i * 4 + 1] << 16) | (buf[off + i * 4 + 2] << 8) | buf[off + i * 4 + 3]) | 0;
      for (i = 16; i < 64; i++) {
        var a15 = w[i - 15], a2 = w[i - 2];
        var s0 = ((a15 >>> 7) | (a15 << 25)) ^ ((a15 >>> 18) | (a15 << 14)) ^ (a15 >>> 3);
        var s1 = ((a2 >>> 17) | (a2 << 15)) ^ ((a2 >>> 19) | (a2 << 13)) ^ (a2 >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + SHA_K[i] + w[i]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + hh) | 0;
    }
    return H.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }
  // ---------- ZIP reading: just enough to look inside a plugin archive without installing it ----------
  // inflate (RFC 1951), written after the "puff" reference decoder. maxOut stops a decompression bomb early.
  var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function huff(lengths, n) {
    var count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16), i;
    for (i = 0; i < n; i++) count[lengths[i]]++;
    for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    for (i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    return { count: count, symbol: symbol };
  }
  var FIXED = null;
  function fixedTables() {
    if (FIXED) return FIXED;
    var l = new Uint8Array(288), i;
    for (i = 0; i < 144; i++) l[i] = 8;
    for (; i < 256; i++) l[i] = 9;
    for (; i < 280; i++) l[i] = 7;
    for (; i < 288; i++) l[i] = 8;
    var d = new Uint8Array(30).fill(5);
    FIXED = { lit: huff(l, 288), dist: huff(d, 30) };
    return FIXED;
  }
  function inflate(src, maxOut) {
    var pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(Math.min(Math.max(src.length * 4, 4096), maxOut)), op = 0;
    function bits(need) {
      var v = bitBuf;
      while (bitCnt < need) {
        if (pos >= src.length) throw new Error('Unexpected end of compressed data');
        v |= src[pos++] << bitCnt; bitCnt += 8;
      }
      bitBuf = v >>> need; bitCnt -= need;
      return v & ((1 << need) - 1);
    }
    function decode(t) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len <= 15; len++) {
        code |= bits(1);
        var c = t.count[len];
        if (code - c < first) return t.symbol[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error('Bad compressed data');
    }
    function put(b) {
      if (op >= out.length) {
        if (op >= maxOut) throw new Error('Unpacks to more than allowed');
        var bigger = new Uint8Array(Math.min(out.length * 2, maxOut));
        bigger.set(out); out = bigger;
      }
      out[op++] = b;
    }
    var last;
    do {
      last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        if (pos + 4 > src.length) throw new Error('Unexpected end of compressed data');
        var len = src[pos] | (src[pos + 1] << 8);
        if ((len ^ (src[pos + 2] | (src[pos + 3] << 8))) !== 0xffff) throw new Error('Bad stored block');
        pos += 4;
        if (pos + len > src.length) throw new Error('Unexpected end of compressed data');
        for (var k = 0; k < len; k++) put(src[pos++]);
      } else if (type === 1 || type === 2) {
        var lit, dist;
        if (type === 1) { var f = fixedTables(); lit = f.lit; dist = f.dist; }
        else {
          var nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
          if (nlen > 286 || ndist > 30) throw new Error('Bad table sizes');
          var lens = new Uint8Array(320), idx;
          for (idx = 0; idx < ncode; idx++) lens[CLORD[idx]] = bits(3);
          var cl = new Uint8Array(19);
          for (idx = 0; idx < 19; idx++) cl[idx] = lens[idx];
          var clt = huff(cl, 19);
          lens = new Uint8Array(320); idx = 0;
          while (idx < nlen + ndist) {
            var sym = decode(clt);
            if (sym < 16) lens[idx++] = sym;
            else {
              var prev = 0, rep;
              if (sym === 16) { if (!idx) throw new Error('Bad repeat'); prev = lens[idx - 1]; rep = 3 + bits(2); }
              else if (sym === 17) rep = 3 + bits(3);
              else rep = 11 + bits(7);
              if (idx + rep > nlen + ndist) throw new Error('Bad repeat');
              while (rep--) lens[idx++] = prev;
            }
          }
          lit = huff(lens.subarray(0, nlen), nlen);
          dist = huff(lens.subarray(nlen, nlen + ndist), ndist);
        }
        for (;;) {
          var s = decode(lit);
          if (s < 256) put(s);
          else if (s === 256) break;
          else {
            s -= 257;
            if (s >= 29) throw new Error('Bad length symbol');
            var ln = LBASE[s] + bits(LEXT[s]), ds = decode(dist);
            if (ds >= 30) throw new Error('Bad distance symbol');
            var dd = DBASE[ds] + bits(DEXT[ds]);
            if (dd > op) throw new Error('Bad distance');
            while (ln--) put(out[op - dd]);
          }
        }
      } else throw new Error('Bad block type');
    } while (!last);
    return out.subarray(0, op);
  }

  var U8 = typeof Uint8Array !== 'undefined' ? Uint8Array : null;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function utf8(bytes) {
    var s = '', i = 0, n = bytes.length;
    while (i < n) {
      var c = bytes[i++];
      if (c < 128) s += String.fromCharCode(c);
      else if (c < 224) s += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
      else if (c < 240) { s += String.fromCharCode(((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)); }
      else {
        var cp = ((c & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        cp -= 0x10000; s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
      }
    }
    return s;
  }
  // The central directory. Returns { entries: [{ name, method, flags, csize, usize, offset }], problems: [] }
  function zipList(bytes) {
    var problems = [], entries = [];
    var end = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { end = i; break; }
    }
    if (end < 0) throw new Error('Not a ZIP file');
    var count = u16(bytes, end + 10), dir = u32(bytes, end + 16);
    if (count > 2000) throw new Error('ZIP has too many files');
    var p = dir;
    for (var n = 0; n < count; n++) {
      if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new Error('ZIP directory is damaged');
      var nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), cmtLen = u16(bytes, p + 32);
      entries.push({
        flags: u16(bytes, p + 8), method: u16(bytes, p + 10), csize: u32(bytes, p + 20), usize: u32(bytes, p + 24),
        offset: u32(bytes, p + 42), name: utf8(bytes.subarray(p + 46, p + 46 + nameLen))
      });
      p += 46 + nameLen + extraLen + cmtLen;
    }
    return { entries: entries, problems: problems };
  }
  function zipRead(bytes, e) {
    var o = e.offset;
    if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50) throw new Error('ZIP entry is damaged');
    var start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
    var data = bytes.subarray(start, start + e.csize);
    if (data.length !== e.csize) throw new Error('ZIP entry is cut off');
    if (e.method === 0) return data;
    if (e.method === 8) return inflate(data, FILE_MAX + 1);
    throw new Error('Unsupported compression ' + e.method);
  }
  // ---------- safety scanner ----------
  // A static check of a plugin archive. It looks at the download itself (is it what the index promised?),
  // at what is inside (programs, odd paths, bombs) and at the code (what it can do, where it talks to).
  // It cannot prove a plugin is safe, only point at things worth a look.
  var SEV_RANK = { high: 0, medium: 1, low: 2, info: 3 };
  var SEV_POINTS = { high: 40, medium: 10, low: 2, info: 0 };
  var CAP_POINTS = { medium: 3, low: 0, info: 0 };
  var EXECUTABLE = /\.(exe|bat|cmd|sh|apk|scr|dll|vbs|ps1|msi|com|jar|dex|so|dylib)$/i;
  var NESTED_ARCHIVE = /\.(zip|gz|tgz|7z|rar|tar|bz2|xz)$/i;
  var SCRIPT_FILE = /\.(js|mjs|cjs|html?)$/i;
  // hosts the plugin may talk to without it being worth mentioning
  var TRUSTED_HOST = /(^|\.)(discord\.com|discordapp\.com|discordapp\.net|discord\.gg|discord\.media|discordstatic\.com|valenced\.app|gstatic\.com|googleapis\.com|example\.(?:com|org|net))$/i;
  // places code is commonly hosted: reading from them is normal, running what they return is not
  var CODE_HOST = /(^|\.)(github\.com|githubusercontent\.com|github\.io|gitlab\.com|gitlab\.io|jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|codeberg\.org|pages\.dev|netlify\.app|vercel\.app)$/i;
  var URL_HOST = /https?:\/\/((?:[a-z0-9-]+\.)+[a-z0-9-]+)/gi;
  var SCRAMBLED = /_0x[0-9a-f]{4,6}\b/g;
  var HEX_ESC = /\\x[0-9a-fA-F]{2}/g;
  var EXCERPT = 50;
  var TOKEN_REASON = 'Touches your login token';

  // Findings: things that deserve a look. A rule may only report once per file.
  var RULES = [
    { sev: 'high', code: 'webhook', reason: 'Discord webhook address', test: /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+/i, ev: function () { return 'webhook address'; } },
    { sev: 'high', code: 'telegram', reason: 'Telegram bot address', test: /api\.telegram\.org\/bot/i, ev: function () { return 'bot address'; } },
    { sev: 'high', code: 'tokenlike', reason: 'Text that looks like a login token', test: /mfa\.[\w-]{80,}|[\w-]{24,28}\.[\w-]{6,7}\.[\w-]{27,38}/, ev: function (m) { return m.slice(0, 6) + '...'; } },
    { sev: 'high', code: 'iplogger', reason: 'IP logger address', test: /grabify\.link|iplogger\.(?:org|com|ru)|2no\.co|yip\.su|leancoding\.co|stopify\.co|joinmy\.site|catsnthings\.fun/i },
    // character classes keep this scanner's own code from matching its own rules
    { sev: 'high', code: 'logins', reason: 'Looks for stored logins', test: /Local[ ]Storage[\\/]+level[d]b|discord_desktop_cor[e]|Login[ ]Dat[a]/ },
    { sev: 'high', code: 'hiddenchars', reason: 'Invisible or direction-changing characters in code', test: /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]/, ev: function (m) { return 'U+' + ('0000' + m.charCodeAt(0).toString(16).toUpperCase()).slice(-4); } },
    { sev: 'medium', code: 'shortener', reason: 'Link shortener', test: /\b(?:bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|rb\.gy|shorturl\.at)\//i },
    { sev: 'medium', code: 'rawip', reason: 'Talks to a raw IP address', test: /https?:\/\/(?:\d{1,3}\.){3}\d{1,3}/ },
    { sev: 'medium', code: 'tunnel', reason: 'Tunnel or paste site', test: /ngrok(?:-free)?\.(?:io|app|dev)|trycloudflare\.com|pastebin\.com\/raw|hastebin\.com\/raw|rentry\.co\/\w+\/raw|serveo\.net|loca\.lt|request[b]in|pipedream\.net|webhook\.site/i },
    { sev: 'medium', code: 'charcode', reason: 'Builds text from character codes with math', test: /fromCharCode\s*\([^)]{0,160}\^/ , ev: function () { return 'decoded at run time'; } },
    { sev: 'medium', code: 'bigblob', reason: 'Large encoded blob', test: /['"`][A-Za-z0-9+\/]{400,}={0,2}['"`]/, ev: function (m) { return m.length + ' characters'; } }
  ];

  // Capabilities: what the code can do. Shown as a list, and compared between an installed version and an update.
  var CAPS = [
    { id: 'token', sev: 'medium', label: 'Reads your login token', test: /\b(?:get|set)Token\s*\(|\bloginToken\s*\(|Token[M]anager|Authentication[S]tore/ },
    { id: 'clipboard', sev: 'medium', label: 'Reads your clipboard', test: /Clipboard\.getString/ },
    { id: 'send', sev: 'medium', label: 'Sends messages as you', test: /\b(?:sendMessage|sendBotMessage|sendClydeMessage)\s*\(|MessageActionCreators/ },
    { id: 'invites', sev: 'medium', label: 'Joins servers or accepts invites', test: /\b(?:joinGuild|acceptInvite|resolveInvite)\b|\/invites\// },
    { id: 'account', sev: 'medium', label: 'Changes account settings', test: /\/users\/@me\/(?:settings|profile|relationships)|\bsaveAccountChanges\b|\bupdateAccount\b/ },
    { id: 'plugins', sev: 'medium', label: 'Installs or removes other plugins', test: /valenced\.plugins\.(?:install|uninstall|repos\.set)/ },
    { id: 'eval', sev: 'medium', label: 'Runs text as code', test: /\beval\s*\(|new\s+Function\s*\(/ },
    { id: 'http', sev: 'low', label: 'Makes network requests', test: /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket\s*\(/ },
    { id: 'post', sev: 'low', label: 'Uploads data (POST)', test: /method\s*:\s*['"]POST['"]/ },
    { id: 'native', sev: 'low', label: 'Calls the Valenced app directly', test: /callNativeMethod/ },
    { id: 'patch', sev: 'info', label: 'Changes how Discord code behaves', test: /patcher\.(?:before|after|instead)/ },
    { id: 'b64', sev: 'info', label: 'Decodes base64 text', test: /\batob\s*\(/ }
  ];
  var CAP_BY_ID = {};
  CAPS.forEach(function (c) { CAP_BY_ID[c.id] = c; });

  function lineOf(source, index) {
    var line = 1;
    for (var at = source.indexOf('\n'); at !== -1 && at < index; at = source.indexOf('\n', at + 1)) line++;
    return line;
  }
  function excerpt(source, index, matched, shown) {
    var end = index + matched.length;
    var code = source.slice(Math.max(0, index - EXCERPT), index) + shown + source.slice(end, end + EXCERPT);
    return (index > EXCERPT ? '...' : '') + code.replace(/\s+/g, ' ').trim() + (end + EXCERPT < source.length ? '...' : '');
  }
  // eval that may be fed by a download: a network call close to it. Global-object polyfills are ignored.
  function remoteEval(source) {
    var s = source.replace(/Function\s*\(\s*['"]return this['"]\s*\)/g, '');
    var re = /\beval\s*\(|new\s+Function\s*\(|\.then\s*\(\s*eval\b/g, m;
    while ((m = re.exec(s))) {
      var near = s.slice(Math.max(0, m.index - 600), m.index + 600);
      if (/\bfetch\s*\(|XMLHttpRequest|responseText|\.text\s*\(\)/.test(near)) return { index: m.index, text: m[0] };
    }
    return null;
  }

  // -> { findings, caps: {id:true}, hosts: [outside hosts], codeHosts: [] }
  function scanSource(source, ownHost, file) {
    var findings = [], caps = {};
    function add(f) { f.where = file ? (f.where || file) : f.where; findings.push(f); }
    RULES.forEach(function (rule) {
      var m = rule.test.exec(source);
      if (!m) return;
      var shown = rule.ev ? rule.ev(m[0]) : m[0].slice(0, 48);
      add({ severity: rule.sev, code: rule.code, reason: rule.reason, evidence: shown, where: file ? file + ':' + lineOf(source, m.index) : undefined, snippet: excerpt(source, m.index, m[0], shown) });
    });
    var scrambled = (source.match(SCRAMBLED) || []).length, escapes = (source.match(HEX_ESC) || []).length;
    if (scrambled >= 20 || escapes >= 40) add({ severity: 'medium', code: 'obfuscated', reason: 'Obfuscated code', evidence: scrambled >= 20 ? scrambled + ' scrambled names' : escapes + ' hex escapes' });
    var longest = 0;
    source.split('\n').forEach(function (l) { if (l.length > longest) longest = l.length; });
    CAPS.forEach(function (c) { if (c.test.test(source)) caps[c.id] = true; });
    var remote = remoteEval(source);
    if (remote) add({ severity: 'high', code: 'remotecode', reason: 'Runs code that it downloads', evidence: remote.text, where: file ? file + ':' + lineOf(source, remote.index) : undefined, snippet: excerpt(source, remote.index, remote.text, remote.text) });
    var seen = {}, outside = [], codeHosts = [], m;
    URL_HOST.lastIndex = 0;
    while ((m = URL_HOST.exec(source))) {
      var host = m[1].toLowerCase().replace(/\.$/, '');
      if (seen[host]) continue; seen[host] = true;
      if (host === ownHost || TRUSTED_HOST.test(host)) continue;
      (CODE_HOST.test(host) ? codeHosts : outside).push(host);
    }
    var has = function (code) { return findings.some(function (f) { return f.code === code; }); };
    var hidden = has('obfuscated') || has('charcode');
    var combos = [
      [caps.token, 'Token + outside servers'], [caps.clipboard, 'Clipboard + outside servers'],
      [hidden, 'Hidden code + outside servers'],
      [caps.send && caps.post, 'Sends messages + uploads data']
    ];
    combos.forEach(function (c) {
      if (!c[0] || !(outside.length || (c[1] === 'Sends messages + uploads data' && codeHosts.length))) return;
      add({ severity: 'high', code: 'combo:' + c[1], reason: c[1], evidence: (outside.length ? outside : codeHosts).slice(0, 3).join(', ') });
    });
    if (outside.length && caps.post && !findings.some(function (f) { return f.code.indexOf('combo:') === 0; })) {
      add({ severity: 'medium', code: 'upload', reason: 'Uploads data to outside servers', evidence: outside.slice(0, 3).join(', ') });
    }
    if (longest > 100000 && !has('obfuscated')) add({ severity: 'low', code: 'minified', reason: 'One very long line (minified)', evidence: longest + ' characters' });
    return { findings: findings, caps: caps, hosts: outside, codeHosts: codeHosts };
  }

  // bytes: the downloaded archive. expected: { id, version, size, sha256, ownHost }
  function scanArchive(bytes, expected) {
    var findings = [], caps = {}, hostSet = {}, codeSet = {}, files = [];
    var actual = sha256(bytes);
    if (expected.sha256) {
      if (String(expected.sha256).toLowerCase() !== actual) findings.push({ severity: 'high', code: 'hash', reason: 'Download does not match the hash in the index', evidence: actual.slice(0, 12) + '... instead of ' + String(expected.sha256).slice(0, 12) + '...' });
    } else findings.push({ severity: 'low', code: 'nohash', reason: 'The index has no hash, so the download cannot be verified' });
    if (Number.isFinite(expected.size) && expected.size !== bytes.length) findings.push({ severity: 'medium', code: 'size', reason: 'Size differs from the index', evidence: bytes.length + ' instead of ' + expected.size + ' bytes' });

    var list;
    try { list = zipList(bytes); } catch (err0) {
      findings.push({ severity: 'high', code: 'badzip', reason: 'Not a readable ZIP archive', evidence: errText(err0).slice(0, 60) });
      return finalizeScan({ findings: findings, caps: caps, hosts: [], codeHosts: [], files: files, sha: actual, size: bytes.length, version: null });
    }
    var entries = list.entries, unpacked = 0, manifest = null;
    if (entries.length > 300) findings.push({ severity: 'low', code: 'many', reason: 'Many files in the archive', evidence: String(entries.length) });
    entries.forEach(function (e) {
      files.push(e.name);
      if (/(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[A-Za-z]:/.test(e.name)) findings.push({ severity: 'high', code: 'path', reason: 'File path leaves the plugin folder', evidence: e.name.slice(0, 60) });
      if (e.flags & 1) findings.push({ severity: 'medium', code: 'encrypted', reason: 'Password-protected file in archive', evidence: e.name });
      if (EXECUTABLE.test(e.name)) findings.push({ severity: /\.(jar|dex|so|dylib)$/i.test(e.name) ? 'medium' : 'high', code: 'program:' + e.name, reason: 'Program file in archive', evidence: e.name });
      else if (NESTED_ARCHIVE.test(e.name)) findings.push({ severity: 'medium', code: 'nested:' + e.name, reason: 'Archive inside the archive', evidence: e.name });
      if (e.usize > 1048576 && e.csize && e.usize / e.csize > 200) findings.push({ severity: 'medium', code: 'bomb:' + e.name, reason: 'Unpacks to far more than its size', evidence: e.name });
    });
    entries.forEach(function (e) {
      if (/\/$/.test(e.name)) return;
      var wantRead = e.name === 'manifest.json' || SCRIPT_FILE.test(e.name);
      if (!wantRead) return;
      if (e.usize > FILE_MAX || (unpacked += e.usize) > UNPACKED_MAX) { findings.push({ severity: 'low', code: 'big:' + e.name, reason: 'Too large to read', evidence: e.name }); return; }
      var data;
      try { data = zipRead(bytes, e); } catch (err) { findings.push({ severity: 'medium', code: 'unreadable:' + e.name, reason: 'File could not be unpacked', evidence: e.name + ': ' + errText(err).slice(0, 60) }); return; }
      if (data.length !== e.usize) findings.push({ severity: 'medium', code: 'lying:' + e.name, reason: 'File size in archive does not match its content', evidence: e.name });
      var text = utf8(data);
      if (e.name === 'manifest.json') { try { manifest = JSON.parse(text); } catch (err2) { findings.push({ severity: 'medium', code: 'badmanifest', reason: 'manifest.json is not valid JSON' }); } return; }
      var r = scanSource(text, expected.ownHost || '', e.name);
      r.findings.forEach(function (f) { findings.push(f); });
      Object.keys(r.caps).forEach(function (k) { caps[k] = true; });
      r.hosts.forEach(function (x) { hostSet[x] = true; });
      r.codeHosts.forEach(function (x) { codeSet[x] = true; });
    });
    if (!manifest) { if (!findings.some(function (f) { return f.code === 'badmanifest'; })) findings.push({ severity: 'medium', code: 'nomanifest', reason: 'No manifest.json' }); }
    else {
      if (expected.id && manifest.id !== expected.id) findings.push({ severity: 'medium', code: 'manifestid', reason: 'Manifest id differs from the index', evidence: str(manifest.id, 60) });
      if (expected.version && String(manifest.version) !== String(expected.version)) findings.push({ severity: 'medium', code: 'manifestver', reason: 'Manifest version differs from the index', evidence: str(manifest.version, 30) + ' instead of ' + expected.version });
      var script = manifest.dist && manifest.dist.script;
      if (script && files.indexOf(script) < 0) findings.push({ severity: 'medium', code: 'noscript', reason: 'The script named in the manifest is not in the archive', evidence: str(script, 60) });
    }
    return finalizeScan({ findings: findings, caps: caps, hosts: Object.keys(hostSet), codeHosts: Object.keys(codeSet), files: files, sha: actual, size: bytes.length, version: manifest && manifest.version });
  }

  // one finding per reason, strongest first, a risk score and a verdict
  function finalizeScan(scan) {
    var byCode = {}, out = [];
    scan.findings.forEach(function (f) { if (!byCode[f.code]) { byCode[f.code] = true; out.push(f); } });
    out.sort(function (a, b) { return SEV_RANK[a.severity] - SEV_RANK[b.severity]; });
    var points = 0;
    out.forEach(function (f) { points += SEV_POINTS[f.severity] || 0; });
    Object.keys(scan.caps).forEach(function (k) { points += CAP_POINTS[CAP_BY_ID[k].sev] || 0; });
    scan.findings = out;
    scan.score = Math.min(100, points);
    scan.verdict = out.some(function (f) { return f.severity === 'high'; }) ? 'dangerous' : points >= 10 ? 'suspicious' : 'clean';
    return scan;
  }
  var VERDICT_LABEL = { clean: 'No red flags found', suspicious: 'Worth a closer look', dangerous: 'Dangerous', unknown: 'Could not be scanned' };
  var VERDICT_ICON = { clean: '✅', suspicious: '⚠️', dangerous: '⛔', unknown: '❓' };

  function capLabels(caps) {
    return CAPS.filter(function (c) { return caps[c.id] && c.sev !== 'info'; }).map(function (c) { return c.label; });
  }
  // What an update can do that the installed version could not. oldSource: the installed script text.
  function capDiff(oldSource, newScan, ownHost) {
    var old = scanSource(oldSource || '', ownHost || '');
    var added = CAPS.filter(function (c) { return newScan.caps[c.id] && !old.caps[c.id] && c.sev !== 'info'; }).map(function (c) { return c.label; });
    var oldHosts = {};
    old.hosts.concat(old.codeHosts).forEach(function (x) { oldHosts[x] = true; });
    var addedHosts = newScan.hosts.concat(newScan.codeHosts).filter(function (x) { return !oldHosts[x]; });
    var oldHigh = {};
    old.findings.forEach(function (f) { oldHigh[f.code] = true; });
    var newFlags = newScan.findings.filter(function (f) { return f.severity !== 'low' && !oldHigh[f.code]; });
    return { added: added, addedHosts: addedHosts, newFlags: newFlags };
  }
  function findingText(f) { return '[' + f.severity.toUpperCase() + '] ' + f.reason + (f.evidence ? ' (' + f.evidence + ')' : '') + (f.where ? ' in ' + f.where : ''); }
  // ---------- repositories: download, clean up, cache ----------
  var repoStore = new Map();      // slash(url) -> { url, at, status, error, name, description, entries }
  var inFlight = new Map();
  var queue = [];
  var active = 0;
  var MAX_PARALLEL = 3;
  var INDEX_TTL = 10 * 60 * 1000;
  var catalogRepos = [];          // the repositories offered to everyone: src/repos.json, plus the optional online list
  var catalogAt = 0;

  function takeSlot() {
    return new Promise(function (go) {
      var run = function () { active++; go(); };
      if (active < MAX_PARALLEL) run(); else queue.push(run);
    });
  }
  function freeSlot() { active--; var n = queue.shift(); if (n) n(); }

  function fetchIndexOnce(url, attempt, timeout) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, timeout);
    var target = indexUrl(url);
    // the second attempt goes without ?t= in case the host dislikes query strings
    var u = attempt === 1 ? target : target + (target.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
    return fetch(u, ctl ? { signal: ctl.signal } : undefined).then(function (res) {
      if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { permanent: res.status < 500 && res.status !== 429 });
      var len = Number(res.headers && res.headers.get && res.headers.get('content-length'));
      if (len > INDEX_MAX) throw Object.assign(new Error('Index is larger than ' + formatBytes(INDEX_MAX)), { permanent: true });
      return res.text();
    }).then(function (body) {
      if (body.length > INDEX_MAX) throw Object.assign(new Error('Index is larger than ' + formatBytes(INDEX_MAX)), { permanent: true });
      var json;
      try { json = JSON.parse(body); } catch (e) { throw Object.assign(new Error('Not valid JSON'), { permanent: true }); }
      if (!isObj(json) || !isObj(json.plugins) || Array.isArray(json.plugins)) throw Object.assign(new Error('Not a Valenced repository'), { permanent: true });
      return json;
    }).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }
  function fetchIndexRetry(url) {
    var deadline = Date.now() + 45000, attempt = 0, last;
    function next() {
      if (attempt >= 3) return Promise.reject(last);
      var n = attempt++;
      return fetchIndexOnce(url, n, Math.max(2000, Math.min(15000, deadline - Date.now()))).catch(function (e) {
        last = e;
        if ((e && e.permanent) || Date.now() >= deadline) throw e;
        return sleep(500 * (n + 1)).then(next);
      });
    }
    return next();
  }

  // "Name <123456> (https://link "GitHub")" -> "Name"
  function cleanAuthor(a) {
    return str(a, 600).replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim() || str(a, 80);
  }
  var KIND_WORDS = { theme: 'themes', themes: 'themes', icon: 'icons', icons: 'icons', iconpack: 'icons', plugin: 'plugins', plugins: 'plugins' };
  function pickBuild(p) {
    var ch = isObj(p.channels) ? p.channels : {};
    var version = typeof ch.latest === 'string' ? ch.latest : (Object.keys(isObj(p.versions) ? p.versions : {}).sort(cmpVersion).pop() || '');
    var build = own(p.versions, version) || {};
    return { version: version, build: build };
  }
  function listEntries(json, repoUrl, repoName, kinds) {
    var out = [];
    Object.keys(json.plugins).forEach(function (id) {
      var p = json.plugins[id];
      if (!isObj(p) || out.length >= 400 || !id || id.length > 100) return;
      var pb = pickBuild(p), versions = Object.keys(isObj(p.versions) ? p.versions : {}).sort(cmpVersion).reverse().slice(0, 60);
      var deps = isObj(pb.build.dependencies) ? pb.build.dependencies : {};
      var kindWord = KIND_WORDS[String(p.kind || p.type || '').toLowerCase()] || KIND_WORDS[own(kinds || {}, id)] || 'plugins';
      out.push({
        key: slash(repoUrl) + '|' + id, id: id, repo: slash(repoUrl), repoName: repoName,
        name: str(p.name, 80) || id, description: str(p.description, 400), author: cleanAuthor(p.author),
        version: pb.version, versions: versions, channels: isObj(p.channels) ? Object.keys(p.channels).slice(0, 8) : [],
        size: typeof pb.build.size === 'number' ? pb.build.size : NaN, sha256: str(pb.build.sha256, 80), zipUrl: str(pb.build.url, 400),
        requires: Object.keys(deps).slice(0, 20).map(function (d) { var i = deps[d]; return d + (isObj(i) && i.version && i.version !== '*' ? ' ' + str(i.version, 30) : '') + (isObj(i) && i.optional ? ' (optional)' : ''); }),
        kind: kindWord, contributors: Array.isArray(p.contributors) ? p.contributors.slice(0, 10).map(function (c) { return cleanAuthor(c); }) : []
      });
    });
    return out;
  }

  // -> Promise<repo record>. A failed repository keeps its last good list and says what went wrong.
  function loadRepo(url, force, kinds) {
    var key = slash(url), cur = repoStore.get(key);
    if (!force && cur && cur.status === 'ok' && Date.now() - cur.at < INDEX_TTL) return Promise.resolve(cur);
    if (inFlight.has(key)) return inFlight.get(key);
    var job = takeSlot().then(function () {
      return fetchIndexRetry(url).then(function (json) {
        var rec = { url: key, at: Date.now(), status: 'ok', error: '', name: str(json.name, 80) || hostOf(key), description: str(json.description, 300), entries: [] };
        rec.entries = listEntries(json, key, rec.name, kinds);
        repoStore.set(key, rec);
        return rec;
      }, function (e) {
        var rec = Object.assign({ url: key, at: 0, name: hostOf(key), description: '', entries: [] }, cur, { status: 'error', error: errText(e).split('\n')[0] });
        repoStore.set(key, rec);
        return rec;
      });
    }).then(function (r) { freeSlot(); inFlight.delete(key); return r; }, function (e) { freeSlot(); inFlight.delete(key); throw e; });
    inFlight.set(key, job);
    return job;
  }

  // ---------- the catalog of known repositories ----------
  var BUILT_IN_REPOS = [
    { url: slash(BUILT_IN_URL), name: 'Valenced community plugins', badges: ['Built in'], builtIn: true }
  ];
  function cleanCatalog(json) {
    var list = isObj(json) && Array.isArray(json.repos) ? json.repos : [];
    var out = [];
    list.forEach(function (r) {
      if (!isObj(r) || out.length >= 100 || !validRepoUrl(r.url)) return;
      var kinds = {};
      if (isObj(r.kinds)) Object.keys(r.kinds).slice(0, 200).forEach(function (id) { if (KIND_WORDS[r.kinds[id]]) kinds[id.slice(0, 100)] = KIND_WORDS[r.kinds[id]]; });
      out.push({ url: slash(r.url.trim()), name: str(r.name, 80), description: str(r.description, 200), source: /^https:\/\//.test(r.source || '') ? str(r.source, 300) : '', avatar: /^https:\/\//.test(r.avatar || '') ? str(r.avatar, 300) : '', badges: Array.isArray(r.badges) ? r.badges.slice(0, 4).map(function (b) { return str(b, 24); }).filter(Boolean) : [], kinds: kinds });
    });
    return out;
  }
  catalogRepos = cleanCatalog(BUNDLED_REPOS);
  var bundledCount = catalogRepos.length;
  function loadCatalog(force) {
    if (!CATALOG_URL || !cfgNow().useCatalog) return Promise.resolve(catalogRepos);
    if (!force && catalogAt && Date.now() - catalogAt < 6 * 3600000) return Promise.resolve(catalogRepos);
    return withTimeout(fetch(CATALOG_URL).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }), 15000, 'Catalog').then(function (body) {
      if (body.length > 300000) throw new Error('Catalog too large');
      var online = cleanCatalog(JSON.parse(body));
      var base = catalogRepos.slice(0, bundledCount);
      online.forEach(function (r) { if (!base.some(function (b) { return sameRepo(b.url, r.url); })) base.push(r); });
      catalogRepos = base;
      catalogAt = Date.now();
      return catalogRepos;
    }).catch(function () { catalogAt = Date.now() - 6 * 3600000 + 5 * 60000; return catalogRepos; });
  }

  // ---------- downloading an archive (XMLHttpRequest so it can be cut off at the size limit) ----------
  function aborted(msg) { return Object.assign(new Error(msg), { name: 'AbortError' }); }
  function download(url, signal) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var stop = function (e) { try { xhr.abort(); } catch (x) {} reject(e); };
      xhr.responseType = 'arraybuffer';
      xhr.timeout = 20000;
      xhr.onprogress = function (ev) { if (ev.loaded > ZIP_MAX) stop(new Error('Larger than ' + formatBytes(ZIP_MAX))); };
      xhr.onload = function () {
        if (xhr.status < 200 || xhr.status >= 300) reject(new Error('HTTP ' + xhr.status));
        else if (xhr.response.byteLength > ZIP_MAX) reject(new Error('Larger than ' + formatBytes(ZIP_MAX)));
        else resolve(new Uint8Array(xhr.response));
      };
      xhr.onerror = function () { reject(new Error('Network request failed')); };
      xhr.ontimeout = function () { reject(aborted('Download timed out')); };
      if (signal) signal.addEventListener('abort', function () { stop(aborted('Scan cancelled')); });
      xhr.open('GET', url);
      xhr.send();
    });
  }
  // ---------- the combined list: duplicates, what is new, search, sort, filter ----------
  // Remembers, per repository, which version of each plugin was last seen and when it changed, so "new" and
  // "recently updated" work although the indexes carry no dates. The first time a repository is seen it only
  // sets the baseline: nothing in it counts as new.
  function updateSnaps(rec, snaps, now) {
    var prev = isObj(snaps[rec.url]) ? snaps[rec.url] : null, next = {}, fresh = [], updated = [];
    rec.entries.forEach(function (e) {
      var old = prev && prev[e.id];
      if (!prev) next[e.id] = [e.version, 0, 0];
      else if (!old) { next[e.id] = [e.version, now, now]; fresh.push(e); }
      else if (old[0] !== e.version) { next[e.id] = [e.version, now, old[2] || 0]; updated.push(e); }
      else next[e.id] = old;
    });
    return { snap: next, fresh: fresh, updated: updated, baseline: !prev };
  }
  function trimSnaps(snaps) {
    var keys = Object.keys(snaps), total = 0;
    keys.forEach(function (k) { total += Object.keys(snaps[k]).length; });
    if (total <= 2500) return snaps;
    var out = {}, used = 0;
    keys.forEach(function (k) { var n = Object.keys(snaps[k]).length; if (used + n <= 2500) { out[k] = snaps[k]; used += n; } });
    return out;
  }
  function stamp(e, snaps) {
    var s = isObj(snaps[e.repo]) ? snaps[e.repo][e.id] : null;
    return { changedAt: s ? s[1] || 0 : 0, firstAt: s ? s[2] || 0 : 0 };
  }
  function normName(n) { return String(n).toLowerCase().replace(/[^a-z0-9]+/g, ''); }

  // entries: every entry of every loaded repository. ctx: { installed: Map(id -> {version, repo, enabled}), favorites, snaps }
  function annotate(entries, ctx) {
    var byId = {}, byName = {};
    entries.forEach(function (e) {
      (byId[e.id] = byId[e.id] || []).push(e);
      var nn = normName(e.name);
      if (nn.length > 3) (byName[nn] = byName[nn] || []).push(e);
    });
    return entries.map(function (e) {
      var inst = ctx.installed.get(e.id), group = byId[e.id], st = stamp(e, ctx.snaps), badges = [];
      var newest = group.reduce(function (a, b) { return cmpVersion(b.version, a.version) > 0 ? b : a; }, group[0]);
      var copies = group.length, dup = '';
      if (copies > 1) {
        var best = newest.version;
        dup = cmpVersion(e.version, best) >= 0 ? 'latest of ' + copies + ' copies' : 'newer on ' + newest.repoName;
      }
      var lookalike = null;
      (byName[normName(e.name)] || []).forEach(function (o) { if (o.id !== e.id && o.repo !== e.repo && !lookalike) lookalike = o; });
      var out = Object.assign({}, e, {
        installed: !!inst, installedVersion: inst ? inst.version : '', installedRepo: inst ? inst.repo : null, enabled: inst ? !!inst.enabled : false, held: inst ? !!inst.held : false,
        update: !!inst && cmpVersion(e.version, inst.version) > 0 && (!inst.repo || sameRepo(inst.repo, e.repo)),
        favorite: !!ctx.favorites[e.key], dup: dup, copies: copies, newestRepo: newest.repoName, lookalike: lookalike,
        changedAt: st.changedAt, firstAt: st.firstAt,
        isNew: st.firstAt > 0 && Date.now() - st.firstAt < WEEK, isRecent: st.changedAt > 0 && Date.now() - st.changedAt < WEEK
      });
      return out;
    });
  }

  // tokens must all match somewhere; name and id count most. A loose in-order match catches typos like "qst insp".
  function score(e, tokens) {
    var name = e.name.toLowerCase(), id = e.id.toLowerCase(), author = e.author.toLowerCase(), desc = e.description.toLowerCase(), repo = e.repoName.toLowerCase();
    var total = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i], s = 0;
      if (name === t) s = 100;
      else if (name.indexOf(t) === 0) s = 80;
      else if (name.indexOf(t) >= 0) s = 60;
      else if (id.indexOf(t) >= 0) s = 50;
      else if (author.indexOf(t) >= 0) s = 35;
      else if (repo.indexOf(t) >= 0) s = 25;
      else if (desc.indexOf(t) >= 0) s = 15;
      else if (t.length >= 3 && inOrder(name, t)) s = 8;
      if (!s) return 0;
      total += s;
    }
    return total;
  }
  function inOrder(hay, needle) {
    var j = 0;
    for (var i = 0; i < hay.length && j < needle.length; i++) if (hay[i] === needle[j]) j++;
    return j === needle.length;
  }
  var SORTERS = {
    'default': function (a, b) { return a.name.localeCompare(b.name); },
    installed: function (a, b) { return (b.installed ? 1 : 0) - (a.installed ? 1 : 0) || a.name.localeCompare(b.name); },
    updated: function (a, b) { return (b.changedAt || b.firstAt) - (a.changedAt || a.firstAt) || a.name.localeCompare(b.name); },
    'new': function (a, b) { return b.firstAt - a.firstAt || a.name.localeCompare(b.name); },
    name: function (a, b) { return a.name.localeCompare(b.name); },
    size: function (a, b) { return (Number.isFinite(a.size) ? a.size : 1e12) - (Number.isFinite(b.size) ? b.size : 1e12) || a.name.localeCompare(b.name); },
    repo: function (a, b) { return a.repoName.localeCompare(b.repoName) || a.name.localeCompare(b.name); }
  };
  // opts: { q, filter, kind, repo, sort }. A search sorts by best match unless a sort was picked on purpose.
  function selectEntries(list, opts) {
    var tokens = String(opts.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    var rows = list.filter(function (e) {
      if (opts.kind && opts.kind !== 'all' && e.kind !== opts.kind) return false;
      if (opts.repo && opts.repo !== 'all' && e.repo !== opts.repo) return false;
      switch (opts.filter) {
        case 'notInstalled': if (e.installed) return false; break;
        case 'installed': if (!e.installed) return false; break;
        case 'updates': if (!e.update) return false; break;
        case 'favorites': if (!e.favorite) return false; break;
        case 'recent': if (!e.isNew && !e.isRecent) return false; break;
      }
      return true;
    });
    if (tokens.length) {
      rows = rows.map(function (e) { return { e: e, s: score(e, tokens) }; }).filter(function (x) { return x.s > 0; });
      var sorter = opts.sort && opts.sort !== 'relevance' && opts.sort !== 'default' ? SORTERS[opts.sort] : null;
      rows.sort(function (a, b) { return b.s - a.s || (sorter ? sorter(a.e, b.e) : a.e.name.localeCompare(b.e.name)); });
      return rows.map(function (x) { return x.e; });
    }
    return rows.sort(SORTERS[opts.sort] || SORTERS.updated);
  }
  function badgesOf(e) {
    var b = [];
    if (e.update) b.push('UPDATE ' + e.installedVersion + ' → ' + e.version);
    else if (e.installed) b.push(e.enabled ? 'INSTALLED' : 'INSTALLED · OFF');
    if (e.isNew) b.push('NEW');
    else if (e.isRecent) b.push('UPDATED');
    if (e.dup) b.push(e.dup.toUpperCase());
    if (e.favorite) b.push('★');
    return b;
  }
  // ---------- talking to Valenced: state, install, update, remove, enable, pin ----------
  var availableUpdates = new Map();   // id -> { id, installed, available, channel, repo }
  var blockedUpdates = new Map();     // id -> { repo, text }
  var pendingReload = new Set();
  var updatesCheckedAt = 0;
  var installedScripts = new Map();   // id -> installed script text, for comparing an update with what runs now

  function repoList() { return callNative('valenced.plugins.repos.list').then(function (l) { return l || []; }); }
  function planTarget(id, repo, target) { var t = { repo: repo }; if (target) Object.assign(t, target); var o = {}; o[id] = t; return { targets: o }; }
  function warningMessages(plan) {
    return ((plan && plan.warnings) || []).filter(function (w) { return !w || w.type !== 'upToDate'; })
      .map(function (w) { return typeof w === 'string' ? w : w && w.message; }).filter(Boolean);
  }
  function versionText(v) {
    if (typeof v === 'string') return v;
    if (isObj(v) && Array.isArray(v.nums)) return v.nums.join('.') + (v.pre ? '-' + v.pre : '');
    try { return V.plugins.utils.formatVersion(v); } catch (e) { return String(v); }
  }

  // -> { repos, installed: Map(id -> {version, repo, enabled, held, name, hasSettings}), discord }
  function readState() {
    return usesEnvelope().then(function (envelope) {
      return Promise.all([
        repoList(), callNative('valenced.plugins.list'), callNative('valenced.plugins.states.read'),
        envelope ? callNative('valenced.plugins.states.getSlots').catch(function () { return null; }) : null
      ]).then(function (r) {
        var repos = r[0], plugins = r[1] || [], saved = r[2], slots = r[3];
        var enabled = envelope ? (isObj(saved) && slots && isObj(saved[slots.active]) ? saved[slots.active] : {}) : ((saved && saved.states) || {});
        var installed = new Map(), discord = '';
        plugins.forEach(function (p) {
          if (!p || !p.manifest) return;
          if (p.manifest.id === 'discord') discord = versionText(p.manifest.version);
          if (p.internal) return;
          var src = p.source || null;
          installedScripts.set(p.manifest.id, typeof p.script === 'string' ? p.script : '');
          installed.set(p.manifest.id, {
            id: p.manifest.id, name: str(p.manifest.name, 80) || p.manifest.id, version: versionText(p.manifest.version), repo: src && src.repo ? src.repo : null,
            channel: src && src.channel ? src.channel : 'latest', held: !!(src && src.held), enabled: !!(enabled[p.manifest.id] && enabled[p.manifest.id].enabled),
            hasSettings: typeof p.script === 'string' && p.script.indexOf('SettingsComponent') >= 0
          });
        });
        return { repos: repos, installed: installed, enabled: enabled, discord: discord };
      });
    });
  }

  // asks Valenced which installed plugins have a newer version in the repositories added to it
  function refreshUpdates(repoUrls) {
    return repoList().then(function (added) {
      var active = repoUrls.filter(function (u) { return added.some(function (a) { return !a.internal && a.enabled && sameRepo(a.url, u); }); });
      var chunks = [];
      for (var i = 0; i < active.length; i += 4) chunks.push(active.slice(i, i + 4));
      // Valenced plans updates from its own cached copy of each index, so refresh that first
      return chunks.reduce(function (p, group) {
        return p.then(function () { return Promise.all(group.map(function (u) { return callNative('valenced.plugins.repos.refresh', [u]).catch(function () {}); })); });
      }, Promise.resolve()).then(function () { return usesEnvelope(); }).then(function (envelope) {
        var found = [], blockedNow = new Map(), checked = new Set();
        if (envelope) {
          return callNative('valenced.plugins.listUpdates').then(function (updates) {
            return callNative('valenced.plugins.list').then(function (plugins) {
              var names = new Map((plugins || []).map(function (p) { return [p.manifest.id, p.manifest.name]; }));
              active.forEach(function (u) {
                checked.add(u);
                (updates || []).forEach(function (up) {
                  if (!sameRepo(up.repo || '', u)) return;
                  if (up.blocker) blockedNow.set(up.id, { repo: u, text: describeIssue(up.blocker, names) });
                  else found.push(Object.assign({}, up, { repo: u }));
                });
              });
            });
          }).catch(function () {}).then(function () { return { found: found, blockedNow: blockedNow, checked: checked, active: active }; });
        }
        return Promise.all(active.map(function (u) {
          return callNative('valenced.plugins.repos.listUpdates', [u]).then(function (list) { (list || []).forEach(function (up) { found.push(Object.assign({}, up, { repo: u })); }); checked.add(u); }).catch(function () {});
        })).then(function () { return { found: found, blockedNow: blockedNow, checked: checked, active: active }; });
      });
    }).then(function (r) {
      availableUpdates.forEach(function (info, id) { if (r.checked.has(info.repo) || !repoUrls.some(function (u) { return sameRepo(u, info.repo); })) availableUpdates.delete(id); });
      blockedUpdates.forEach(function (info, id) { if (r.checked.has(info.repo) || !repoUrls.some(function (u) { return sameRepo(u, info.repo); })) blockedUpdates.delete(id); });
      r.blockedNow.forEach(function (v, k) { blockedUpdates.set(k, v); });
      r.found.forEach(function (info) { availableUpdates.set(info.id, info); });
      updatesCheckedAt = Date.now();
      return r;
    });
  }
  function describeIssue(issue, names) {
    var nameOf = function (id) { return names.get(id) || id; };
    switch (issue.type) {
      case 'breaks': return 'Breaks ' + nameOf(issue.dependent) + ', which needs ' + nameOf(issue.id) + ' ' + issue.range + '.' + (issue.fixedBy ? ' Select its update to fix this.' : '');
      case 'conflict': return nameOf(issue.dependent) + ' v' + issue.dependentVersion + ' needs ' + nameOf(issue.id) + ' ' + issue.range + ', but gets v' + issue.version + '.';
      case 'unresolved': return 'No version of ' + nameOf(issue.id) + ' matching ' + issue.range + ' is available' + (issue.reason === 'held' ? ' (its updates are paused)' : '');
      case 'held': return 'Updates are paused at v' + issue.version + '.';
      case 'downgrade': return 'Would go from v' + issue.from + ' down to v' + issue.to + '.';
      default: return issue.version ? 'Version ' + issue.version + ' is not available' : 'Not available from its repository';
    }
  }

  // ---------- repositories ----------
  var repoWrites = Promise.resolve();
  function writeRepos(url, enabled, remove) {
    return repoList().then(function (list) {
      var next = list.filter(function (r) { return !r.internal; }).map(function (r) { return { url: r.url, enabled: sameRepo(r.url, url) ? enabled : r.enabled }; });
      if (remove) next = next.filter(function (r) { return !sameRepo(r.url, url); });
      else if (!next.some(function (r) { return sameRepo(r.url, url); })) next.push({ url: url, enabled: enabled });
      return callNative('valenced.plugins.repos.set', [next]);
    }).then(function () { return remove ? null : callNative('valenced.plugins.repos.refresh', [url]).catch(function () {}); });
  }
  function putRepo(url, enabled, remove) {
    var job = repoWrites.then(function () { return writeRepos(url, enabled, remove); });
    repoWrites = job.catch(function () {});
    return job;
  }
  function isBuiltIn(url) { return sameRepo(url, BUILT_IN_URL); }
  var UNOFFICIAL = 'Repositories and plugins listed here are made by the community, not by Valenced or Discord. A plugin runs inside this app and can reach your account. Only add sources you trust.';
  function addRepoToValenced(url) {
    var go = isBuiltIn(url) ? Promise.resolve(true) : confirm('Add unofficial repository?', 'Adding: ' + hostOf(url) + '\n\n' + UNOFFICIAL, 'I understand', 'destructive');
    return go.then(function (ok) { if (!ok) return false; return putRepo(slash(url), true).then(function () { tap(); return true; }); })
      .catch(function (e) { fail(e, 'add the repository'); return false; });
  }
  function removeRepoFromValenced(url) {
    return confirm('Remove repository?', 'Plugins you already installed from ' + hostOf(url) + ' stay installed, but they will no longer get updates from it.', 'Remove', 'destructive')
      .then(function (ok) { if (!ok) return false; return putRepo(slash(url), false, true).then(function () { tap(); return true; }); })
      .catch(function (e) { fail(e, 'remove the repository'); return false; });
  }

  // ---------- errors ----------
  var problemLog = [];
  function logProblem(action, text) {
    if (problemLog.some(function (p) { return p.action === action && p.text === text && Date.now() - p.at < 600000; })) return;
    problemLog.unshift({ at: Date.now(), action: action, text: text });
    if (problemLog.length > 30) problemLog.pop();
  }
  function fail(e, action, info) {
    var text = errText(e).split('\n')[0];
    problemLog.unshift({ at: Date.now(), action: action || '', text: text });
    if (problemLog.length > 30) problemLog.pop();
    var details = ['Action: ' + (action || 'unknown'), 'Error: ' + errText(e)].concat(info || []).join('\n');
    popup(action ? 'Couldn’t ' + action : 'Plugin Hub', text, [
      { text: 'OK', style: 'cancel' }, { text: 'Copy details', onPress: function () { copyText(details); } }]);
  }

  // ---------- reload bookkeeping ----------
  function askReload(text) {
    popup('Reload required', text, [{ text: 'Reload', onPress: function () { callNative('valenced.app.reload').catch(function () {}); } }, { text: 'Later', style: 'cancel' }]);
  }
  function trackReload(items) {
    if (!items.length) return Promise.resolve([]);
    return readState().catch(function () { return null; }).then(function (st) {
      var flagged = items.filter(function (i) { return st && st.enabled[i.id] && st.enabled[i.id].pendingReload; });
      flagged.forEach(function (i) { pendingReload.add(i.id); });
      return flagged;
    });
  }
  function askReloadFor(flagged) {
    if (flagged.length) askReload(flagged.map(function (i) { return i.name; }).join(', ') + (flagged.length === 1 ? ' needs' : ' need') + ' a reload to apply.');
  }

  // ---------- enable / disable ----------
  function writeEnabled(id, on) {
    return callNative('valenced.plugins.setEnabled', [id, on, on]).then(function (res) {
      if (res && res.code) {
        var msg = (res.problems || []).map(function (p) { return p.id + ' (' + p.required + ')'; }).join(', ') || res.code;
        throw Object.assign(new Error(msg), { code: res.code, details: { problems: res.problems } });
      }
    });
  }
  function setEnabled(id, on) {
    return writeEnabled(id, on).catch(function (e) {
      var disabled = on ? ((e && e.details && e.details.problems) || []).filter(function (p) { return p.installed && !p.enabled; }) : [];
      if (!disabled.length) throw e;
      return disabled.reduce(function (p, d) { return p.then(function () { return callNative('valenced.plugins.setEnabled', [d.id, true, false]); }); }, Promise.resolve()).then(function () { return writeEnabled(id, on); });
    });
  }
  // plugins that depend on each other can refuse to go first, so what failed is tried again once the rest is done
  function toggleMany(ids, on, nameOf) {
    var done = [], waiting = ids.slice(), lastError = null, pass = 0;
    nameOf = nameOf || function (id) { return id; };
    function round() {
      if (pass++ >= 3 || !waiting.length) return Promise.resolve();
      var failed = [];
      return waiting.reduce(function (p, id) {
        return p.then(function () { return setEnabled(id, on).then(function () { done.push(id); }, function (e) { failed.push(id); lastError = e; }); });
      }, Promise.resolve()).then(function () {
        if (failed.length === waiting.length) return;
        waiting = failed; return round();
      });
    }
    return round().then(function () {
      var failed = ids.filter(function (id) { return done.indexOf(id) < 0; });
      var after = done.length ? trackReload(done.map(function (id) { return { id: id, name: nameOf(id) }; })) : Promise.resolve([]);
      return after.then(function (flagged) {
        if (done.length) { tap(); if (on) askReloadFor(flagged); }
        if (lastError && failed.length) fail(lastError, (on ? 'enable' : 'disable') + ' plugins', ['Changed ' + done.length + ' of ' + ids.length, 'Failed: ' + failed.map(nameOf).join(', ')]);
        return done;
      });
    });
  }
  function toggle(id, on, name) {
    return setEnabled(id, on).then(function () { tap(); return trackReload([{ id: id, name: name || id }]); }).then(function (f) { if (on) askReloadFor(f); return true; }, function (e) { fail(e, (on ? 'enable ' : 'disable ') + (name || id)); return false; });
  }
  function setHeld(id, held) { return callNative('valenced.plugins.setHeld', [id, held]).then(function (r) { tap(); return r; }); }

  // ---------- install ----------
  function enableInstalled(items) {
    if (!items.length) return Promise.resolve();
    return readState().catch(function () { return null; }).then(function (st) {
      var failed = [];
      return items.filter(function (i) { return !(st && st.enabled[i.id] && st.enabled[i.id].enabled); }).reduce(function (p, i) {
        return p.then(function () { return setEnabled(i.id, true).catch(function (e) { failed.push({ name: i.name, error: e }); }); });
      }, Promise.resolve()).then(function () {
        if (failed.length) fail(failed[0].error, failed.length === 1 ? 'enable ' + failed[0].name : 'enable ' + failed.length + ' plugins');
      });
    });
  }
  function ensureRepoAdded(url) {
    return repoList().then(function (list) {
      var known = list.find(function (r) { return sameRepo(r.url, url); });
      if (known && known.enabled) return known;
      if (isBuiltIn(url)) return putRepo(url, true).then(repoList).then(function (l2) { return l2.find(function (r) { return sameRepo(r.url, url); }); });
      return null;
    });
  }
  // ref: undefined (latest of its channel) | { channel } | { version }
  function installEntry(entry, ref) {
    return ensureRepoAdded(entry.repo).then(function (known) {
      if (!known || !known.enabled) { popup('Add the repository first', 'Add ' + entry.repoName + ' to Valenced, then install ' + entry.name + '.'); return false; }
      return usesEnvelope().then(function (envelope) {
        var target = ref && ref.version ? { version: ref.version } : ref && ref.channel ? { channel: ref.channel } : undefined;
        return callNative('valenced.plugins.planInstall', envelope ? [entry.id, planTarget(entry.id, known.url, target)] : [entry.id, null, null, [known.url]]).then(function (plan) {
          var others = plan.actions.filter(function (a) { return a.id !== entry.id; }).map(function (a) { return a.id + ' ' + a.version; });
          var mine = plan.actions.find(function (a) { return a.id === entry.id; });
          var lines = [entry.name + ' ' + (mine ? mine.version : entry.version) + '\nFrom ' + entry.repoName];
          if (others.length) lines.push('Also installs: ' + others.join(', '));
          var warnings = warningMessages(plan);
          if (warnings.length) lines.push(warnings.join('\n'));
          if (ref && ref.version) lines.push('Updates will be paused to stay on this version.');
          return warnOverlap([entry]).then(function (ok) { return ok && vetBeforeInstall([entry], ref); }).then(function (ok) {
            if (!ok) return false;
            return confirm('Install plugin?', lines.join('\n\n'), 'Install').then(function (yes) {
              if (!yes) return false;
              return callNative('valenced.plugins.install', [plan]).then(function () { return enableInstalled([{ id: entry.id, name: entry.name }]); }).then(function () {
                tap();
                return trackReload(plan.actions.map(function (a) { return { id: a.id, name: a.id === entry.id ? entry.name : a.id }; }));
              }).then(function (f) { askReloadFor(f); return true; });
            });
          });
        });
      });
    }).catch(function (e) { fail(e, 'install ' + entry.name, [entry.id + '@' + entry.version, 'Repository: ' + entry.repo]); return false; });
  }
  // the same plugin in several repositories: say which copy is about to be installed
  function warnOverlap(entries) {
    var c = cfgNow();
    if (!c.warnDuplicates) return Promise.resolve(true);
    var lines = [];
    entries.forEach(function (e) {
      if (e.copies > 1 && e.dup && e.dup.indexOf('newer on') === 0) lines.push(e.name + ': a newer copy is in ' + e.newestRepo + '.');
      if (e.lookalike) lines.push(e.name + ': another plugin with the same name but a different id exists in ' + e.lookalike.repoName + '. Make sure this is the one you want.');
    });
    if (!lines.length) return Promise.resolve(true);
    return confirm('Check the source', lines.join('\n'), 'Install this one anyway');
  }

  function installMany(entries) {
    var done = [];
    return repoList().then(function (list) {
      var enabledRepos = list.filter(function (r) { return r.enabled; }).map(function (r) { return slash(r.url); });
      var toAdd = entries.map(function (e) { return e.repo; }).filter(function (u, i, a) { return a.indexOf(u) === i && enabledRepos.indexOf(slash(u)) < 0; });
      var unofficial = toAdd.filter(function (u) { return !isBuiltIn(u); });
      return (unofficial.length ? confirm('Add unofficial repositories?', 'Adding: ' + unofficial.map(hostOf).join(', ') + '\n\n' + UNOFFICIAL, 'I understand', 'destructive') : Promise.resolve(true)).then(function (ok) {
        if (!ok) return false;
        return toAdd.reduce(function (p, u) { return p.then(function () { return putRepo(u, true); }); }, Promise.resolve()).then(repoList).then(function (repos) {
          var urlOf = function (u) { var r = repos.find(function (x) { return sameRepo(x.url, u); }); return r ? r.url : u; };
          return usesEnvelope().then(function (envelope) {
            var planned = [], plans = [], skipped = [];
            return entries.reduce(function (p, e) {
              return p.then(function () {
                var repo = urlOf(e.repo);
                return callNative('valenced.plugins.planInstall', envelope ? [e.id, planTarget(e.id, repo)] : [e.id, null, null, [repo]]).then(function (plan) { plans.push(plan); planned.push(e); }, function (err) { skipped.push(e.name + ': ' + errText(err).split('\n')[0]); });
              });
            }, Promise.resolve()).then(function () {
              if (!plans.length) { fail(new Error(skipped.join('\n') || 'Nothing to install'), 'install plugins'); return false; }
              return warnOverlap(planned).then(function (ok2) { return ok2 && vetBeforeInstall(planned); }).then(function (ok3) {
                if (!ok3) return false;
                var extras = [];
                plans.forEach(function (pl) { pl.actions.forEach(function (a) { if (!planned.some(function (x) { return x.id === a.id; }) && extras.indexOf(a.id) < 0) extras.push(a.id); }); });
                var more = [];
                if (skipped.length) more.push('Skipped:\n' + skipped.join('\n'));
                if (extras.length) more.push('Also installs: ' + extras.join(', '));
                more.push('Install ' + plural(planned.length, 'plugin') + '?');
                return confirm('Before installing', more.join('\n\n'), 'Install').then(function (yes) {
                  if (!yes) return false;
                  var handled = {};
                  return plans.reduce(function (p, plan, i) {
                    return p.then(function () {
                      if (!handled[planned[i].id]) return callNative('valenced.plugins.install', [plan]).then(function () { plan.actions.forEach(function (a) { handled[a.id] = true; }); });
                    }).then(function () { done.push(planned[i].id); });
                  }, Promise.resolve()).then(function () {
                    return enableInstalled(done.map(function (id) { return { id: id, name: nameFor(entries, id) }; }));
                  }).then(function () { tap(); return trackReload(Object.keys(handled).map(function (id) { return { id: id, name: nameFor(entries, id) }; })); }).then(function (f) { askReloadFor(f); return true; });
                });
              });
            });
          });
        });
      });
    }).catch(function (e) {
      var finished = done.map(function (id) { return { id: id, name: nameFor(entries, id) }; });
      return enableInstalled(finished).then(function () { return trackReload(finished); }).then(function () {
        fail(e, 'install plugins', ['Installed ' + done.length + ' of ' + entries.length]); return false;
      });
    });
  }
  function nameFor(entries, id) { var e = entries.find(function (x) { return x.id === id; }); return e ? e.name : id; }

  // ---------- update / uninstall ----------
  function updatePlugins(items) {
    // items: [{ id, name, installed, available, channel, repo }]
    var done = [], before = null;
    return usesEnvelope().then(function (envelope) {
      var plans = [];
      return items.reduce(function (p, it) {
        return p.then(function () { return callNative('valenced.plugins.planInstall', envelope ? [it.id, { skipMissingOptionals: true }] : [it.id, null, it.channel, null]).then(function (pl) { plans.push(pl); }); });
      }, Promise.resolve()).then(function () {
        var lines = items.map(function (i) { return i.name + ' ' + i.installed + ' → ' + i.available; });
        var warnings = [];
        plans.forEach(function (pl) { warnings = warnings.concat(warningMessages(pl)); });
        if (warnings.length) lines.push(warnings.join('\n'));
        return vetUpdates(items).then(function (ok) {
          if (!ok) return false;
          return confirm(items.length === 1 ? 'Update plugin?' : 'Update ' + items.length + ' plugins?', lines.join('\n'), 'Update').then(function (yes) {
            if (!yes) return false;
            return readState().catch(function () { return null; }).then(function (st) {
              before = st;
              return plans.reduce(function (p, plan, i) {
                return p.then(function () { return callNative('valenced.plugins.install', [plan]); }).then(function () { pendingReload.add(items[i].id); done.push(items[i]); });
              }, Promise.resolve());
            }).then(function () { tap(); return trackReload(done); }).then(function (flagged) {
              var running = done.filter(function (i) { return before && before.enabled[i.id] && before.enabled[i.id].enabled && !flagged.some(function (f) { return f.id === i.id; }); });
              askReloadFor(flagged.concat(running));
              done.forEach(function (i) { availableUpdates.delete(i.id); });
              return true;
            });
          });
        });
      });
    }).catch(function (e) { fail(e, 'update', ['Updated ' + done.length + ' of ' + items.length]); return false; });
  }
  function uninstallPlugins(items) {
    var done = [];
    var names = items.map(function (i) { return i.name; }).join(', ');
    return confirm(items.length === 1 ? 'Uninstall plugin?' : 'Uninstall ' + items.length + ' plugins?', names + ' and all of ' + (items.length === 1 ? 'its' : 'their') + ' data will be removed. This cannot be undone.', 'Uninstall', 'destructive').then(function (ok) {
      if (!ok) return false;
      return items.reduce(function (p, i) { return p.then(function () { return callNative('valenced.plugins.setEnabled', [i.id, false, false]).catch(function () {}); }); }, Promise.resolve())
        .then(function () { return trackReload(items); })
        .then(function () { return items.reduce(function (p, i) { return p.then(function () { return callNative('valenced.plugins.uninstall', [i.id]); }).then(function () { done.push(i.id); installedScripts.delete(i.id); }); }, Promise.resolve()); })
        .then(function () { tap(); return true; });
    }).catch(function (e) { fail(e, 'uninstall', ['Removed ' + done.length + ' of ' + items.length]); return false; });
  }
  function openPluginSettings(id, name) {
    try {
      var nav = V.discord.modules.main_tabs_v2.RootNavigationRef.getRootNavigationRef();
      if (!nav.isReady()) return;
      nav.navigate(id);
      setTimeout(function () {
        var route = nav.getCurrentRoute && nav.getCurrentRoute();
        if (route && route.name !== id) askReload((name || 'This plugin') + '’s settings open once it is running, a reload starts it.');
      }, 400);
    } catch (e) {}
  }
  // ---------- running scans: one plugin, a repository, everything; and checks before install / update ----------
  var scanCache = new Map();   // repo|id|sha -> { at, scan }
  var SCAN_TTL = 10 * 60 * 1000;
  var lastScans = new Map();   // entry key -> { at, result }
  var lastRepoScans = new Map(); // repo url -> { at, results }

  // -> { entry, scan | null, skipped: string }
  function scanEntryRemote(entry, signal) {
    var res = { entry: entry, scan: null, skipped: '' };
    if (!/^https:\/\//.test(entry.zipUrl || '')) { res.skipped = 'No download address in the index'; return Promise.resolve(res); }
    var key = [entry.repo, entry.id, entry.version, entry.sha256, entry.size].join('|');
    var hit = entry.sha256 && scanCache.get(key);
    if (hit && Date.now() - hit.at < SCAN_TTL) { res.scan = hit.scan; lastScans.set(entry.key, { at: hit.at, result: res }); return Promise.resolve(res); }
    return download(entry.zipUrl, signal).then(function (bytes) {
      var scan = scanArchive(bytes, { id: entry.id, version: entry.version, size: entry.size, sha256: entry.sha256, ownHost: hostOf(entry.repo) });
      if (/^(valenced|revenge)\./.test(entry.id) && !/valenced\.app$/.test(hostOf(entry.repo))) {
        scan.findings.push({ severity: 'medium', code: 'mimic', reason: 'Id looks like an official Valenced plugin', evidence: entry.id });
        finalizeScan(scan);
      }
      // a download that did not match the index is never remembered: the next try may get the right file
      if (entry.sha256 && !scan.findings.some(function (f) { return f.code === 'hash' || f.code === 'badzip'; })) scanCache.set(key, { at: Date.now(), scan: scan });
      res.scan = scan;
      lastScans.set(entry.key, { at: Date.now(), result: res });
      return res;
    }).catch(function (e) { res.skipped = errText(e).split('\n')[0]; return res; });
  }
  // two at a time keeps memory low: an archive can unpack to many MB
  function scanMany(entries, signal, onProgress) {
    var out = [], next = 0;
    function worker() {
      if (next >= entries.length || (signal && signal.aborted)) return Promise.resolve();
      var e = entries[next++];
      return scanEntryRemote(e, signal).then(function (r) { out.push(r); if (onProgress) onProgress(out.length, entries.length); return worker(); });
    }
    return Promise.all([worker(), worker()]).then(function () {
      if (signal && signal.aborted) throw aborted('Scan cancelled');
      out.sort(function (a, b) { return a.entry.name.localeCompare(b.entry.name); });
      return out;
    });
  }
  function worstVerdict(results) {
    var scanned = results.filter(function (r) { return r.scan; });
    if (!scanned.length) return 'unknown';
    if (scanned.some(function (r) { return r.scan.verdict === 'dangerous'; })) return 'dangerous';
    if (scanned.some(function (r) { return r.scan.verdict === 'suspicious'; })) return 'suspicious';
    return 'clean';
  }
  function resultSummary(r) {
    if (!r.scan) return r.entry.name + ': not scanned (' + r.skipped + ')';
    var top = r.scan.findings.filter(function (f) { return f.severity !== 'low'; }).slice(0, 4).map(findingText);
    return VERDICT_ICON[r.scan.verdict] + ' ' + r.entry.name + ' ' + r.entry.version + ' — risk ' + r.scan.score + '/100' + (top.length ? '\n   ' + top.join('\n   ') : '');
  }
  // before installing from a repository that is not built in. Resolves true to go on.
  function vetBeforeInstall(entries) {
    if (!cfgNow().scanBeforeInstall) return Promise.resolve(true);
    var todo = entries.filter(function (e) { return !isBuiltIn(e.repo); });
    if (!todo.length) return Promise.resolve(true);
    toast('PH_SCANNING', 'Scanning ' + plural(todo.length, 'plugin') + '…', false, 'ok');
    return scanMany(todo).then(function (results) {
      var bad = results.filter(function (r) { return !r.scan || r.scan.verdict !== 'clean'; });
      if (!bad.length) { toast('PH_SCAN_OK', 'Scan: no red flags', false, 'ok'); return true; }
      var dangerous = results.some(function (r) { return r.scan && r.scan.verdict === 'dangerous'; });
      return confirm(dangerous ? 'Dangerous code found' : 'Scan found something', bad.map(resultSummary).join('\n\n') + '\n\nA scan is a basic check and can miss things.', dangerous ? 'Install anyway' : 'Continue', dangerous ? 'destructive' : undefined);
    }).catch(function (e) { return confirm('Could not scan', errText(e) + '\n\nInstall without a scan?', 'Install anyway', 'destructive'); });
  }
  // updates: scan the new version and say what it can do that the installed one could not
  function vetUpdates(items) {
    if (!cfgNow().scanBeforeInstall) return Promise.resolve(true);
    var targets = items.filter(function (i) { return !isBuiltIn(i.repo); });
    if (!targets.length) return Promise.resolve(true);
    var entries = targets.map(function (i) {
      var rec = repoStore.get(slash(i.repo)), e = rec && rec.entries.find(function (x) { return x.id === i.id; });
      return e ? Object.assign({}, e) : null;
    });
    if (entries.some(function (e) { return !e; })) return Promise.resolve(true);
    return scanMany(entries).then(function (results) {
      var notes = [];
      var dangerous = false;
      results.forEach(function (r) {
        if (!r.scan) { notes.push(r.entry.name + ': not scanned (' + r.skipped + ')'); return; }
        var diff = capDiff(installedScripts.get(r.entry.id), r.scan, hostOf(r.entry.repo));
        var lines = [];
        if (r.scan.verdict === 'dangerous') dangerous = true;
        diff.newFlags.forEach(function (f) { lines.push(findingText(f)); });
        if (diff.added.length) lines.push('Can now: ' + diff.added.join(', '));
        if (diff.addedHosts.length) lines.push('New servers: ' + diff.addedHosts.slice(0, 5).join(', '));
        if (lines.length) notes.push(r.entry.name + ' ' + r.entry.version + ':\n   ' + lines.join('\n   '));
      });
      if (!notes.length) return true;
      return confirm(dangerous ? 'Dangerous update' : 'This update changes what the plugin can do', notes.join('\n\n'), 'Update anyway', dangerous ? 'destructive' : undefined);
    }).catch(function () { return true; });
  }
  // ---------- the shared state behind the screen: what is installed, what each repository offers ----------
  var hub = { state: null, ver: 0, job: null, refreshedAt: 0, error: '' };
  var subs = [];
  var entriesMemo = { ver: -1, list: [] };
  function bump() { hub.ver++; subs.slice().forEach(function (f) { try { f(); } catch (e) {} }); }
  function subscribe(f) { subs.push(f); return function () { subs = subs.filter(function (x) { return x !== f; }); }; }

  function valencedRepoUrls() {
    return hub.state ? hub.state.repos.filter(function (r) { return !r.internal && r.enabled; }).map(function (r) { return slash(r.url); }) : [];
  }
  function trackedUrls() {
    var urls = [];
    var add = function (u) { if (validRepoUrl(u) && !urls.some(function (x) { return sameRepo(x, u); })) urls.push(slash(u)); };
    add(BUILT_IN_URL);
    if (hub.state) hub.state.repos.forEach(function (r) { if (!r.internal) add(r.url); });
    (cfgNow().savedRepos || []).forEach(add);
    catalogRepos.forEach(function (r) { add(r.url); });
    return urls;
  }
  // the order of the main list: the repositories in repos.json as written, then the others, the built in one last
  function orderedRepoUrls() {
    var urls = trackedUrls(), out = [];
    catalogRepos.forEach(function (r) { if (!isBuiltIn(r.url) && urls.some(function (u) { return sameRepo(u, r.url); })) out.push(slash(r.url)); });
    urls.forEach(function (u) { if (!isBuiltIn(u) && !out.some(function (o) { return sameRepo(o, u); })) out.push(u); });
    out.push(slash(BUILT_IN_URL));
    return out;
  }
  function catalogInfo(url) { return catalogRepos.find(function (r) { return sameRepo(r.url, url); }) || null; }
  function kindsFor(url) {
    var found = catalogRepos.find(function (r) { return sameRepo(r.url, url); });
    return found ? found.kinds : {};
  }
  // every entry of every tracked repository, with what is installed and what is new worked out
  function allEntries() {
    if (entriesMemo.ver === hub.ver) return entriesMemo.list;
    var c = cfgNow(), flat = [];
    trackedUrls().forEach(function (u) { var rec = repoStore.get(slash(u)); if (rec) rec.entries.forEach(function (e) { flat.push(e); }); });
    entriesMemo = { ver: hub.ver, list: annotate(flat, { installed: hub.state ? hub.state.installed : new Map(), favorites: c.favorites || {}, snaps: c.snaps || {} }) };
    return entriesMemo.list;
  }
  // repositories that were only looked at (not tracked) are still browsable, but stay out of Discover
  var browsedMemo = { ver: -1, list: [] };
  function browsedEntries() {
    if (browsedMemo.ver === hub.ver) return browsedMemo.list;
    var c = cfgNow(), tracked = trackedUrls(), flat = [];
    repoStore.forEach(function (rec, url) { if (!tracked.some(function (u) { return sameRepo(u, url); })) rec.entries.forEach(function (e) { flat.push(e); }); });
    browsedMemo = { ver: hub.ver, list: annotate(flat, { installed: hub.state ? hub.state.installed : new Map(), favorites: c.favorites || {}, snaps: c.snaps || {} }) };
    return browsedMemo.list;
  }
  function repoName(url) {
    var rec = repoStore.get(slash(url)), cat = catalogRepos.find(function (r) { return sameRepo(r.url, url); });
    if (isBuiltIn(url)) return 'Valenced community plugins';
    return (rec && rec.name && rec.name !== hostOf(url) ? rec.name : '') || (cat && cat.name) || hostOf(url);
  }
  function counts() {
    var list = allEntries(), urls = trackedUrls();
    var u = 0;
    availableUpdates.forEach(function () { u++; });
    return {
      repos: urls.length, plugins: list.filter(function (e) { return e.kind === 'plugins'; }).length, themes: list.filter(function (e) { return e.kind === 'themes'; }).length,
      icons: list.filter(function (e) { return e.kind === 'icons'; }).length, installed: hub.state ? hub.state.installed.size : 0, updates: u,
      favorites: list.filter(function (e) { return e.favorite; }).length, recent: list.filter(function (e) { return e.isNew || e.isRecent; }).length
    };
  }

  // reads Valenced's state, loads every repository, works out what is new and announces it. Only one runs at a time.
  function refreshAll(force) {
    if (hub.job) return hub.job;
    var job = readState().then(function (st) { hub.state = st; bump(); }, function (e) { hub.error = errText(e); })
      .then(function () { return loadCatalog(false); })
      .then(function () {
        var urls = trackedUrls();
        return Promise.all(urls.map(function (u) { return loadRepo(u, force, kindsFor(u)); }));
      }).then(function (recs) {
        var c = cfgNow(), snaps = Object.assign({}, c.snaps), fresh = [], touched = false, watched = valencedRepoUrls().concat(c.savedRepos || []);
        recs.forEach(function (rec) {
          if (rec.status === 'error') logProblem('load ' + hostOf(rec.url), rec.error);
          if (rec.status !== 'ok' || !rec.at) return;
          var u = updateSnaps(rec, snaps, Date.now());
          snaps[rec.url] = u.snap;
          if (u.baseline || u.fresh.length || u.updated.length) touched = true;
          if (!u.baseline && watched.some(function (w) { return sameRepo(w, rec.url); })) u.fresh.forEach(function (e) { fresh.push(e); });
        });
        if (touched) saveCfg({ snaps: trimSnaps(snaps) });
        hub.error = '';
        bump();
        return refreshUpdates(valencedRepoUrls()).catch(function () {}).then(function () { announce(fresh); });
      }).then(function () { hub.refreshedAt = Date.now(); bump(); }, function (e) { hub.error = errText(e); bump(); })
      .then(function () { hub.job = null; });
    hub.job = job;
    return job;
  }

  function announce(fresh) {
    var c = cfgNow();
    try { if (RN.AppState.currentState !== 'active') return; } catch (e) {}
    var seenNew = (c.seenNew || []).slice(), seenUp = (c.seenUpdates || []).slice(), patch = {};
    if (!c.seeded) {
      // the first pass only records what exists, or everything would be announced as new
      fresh = [];
      availableUpdates.forEach(function (u) { seenUp.push(u.id + '@' + u.available); });
      patch.seeded = true;
    }
    if (c.alertMode === 'all' || c.alertMode === 'new') {
      var news = fresh.filter(function (e) { return seenNew.indexOf(e.key) < 0; });
      news.slice(0, 3).forEach(function (e) { toast('PH_NEW_' + e.key, 'New in ' + e.repoName + ': ' + e.name, false, 'new'); });
      if (news.length > 3) toast('PH_NEW_MORE', '+' + (news.length - 3) + ' more new plugins', false, 'new');
      news.forEach(function (e) { seenNew.push(e.key); });
    }
    if (c.alertMode === 'all' || c.alertMode === 'updates') {
      var ups = [];
      availableUpdates.forEach(function (u) { if (seenUp.indexOf(u.id + '@' + u.available) < 0) ups.push(u); });
      ups.slice(0, 3).forEach(function (u) {
        var nm = hub.state && hub.state.installed.get(u.id);
        toast('PH_UP_' + u.id, 'Update: ' + (nm ? nm.name : u.id) + ' ' + u.installed + ' → ' + u.available, false, 'update');
      });
      if (ups.length > 3) toast('PH_UP_MORE', '+' + (ups.length - 3) + ' more updates', false, 'update');
      ups.forEach(function (u) { seenUp.push(u.id + '@' + u.available); });
    }
    patch.seenNew = seenNew.slice(-400); patch.seenUpdates = seenUp.slice(-400);
    saveCfg(patch);
  }
  // ---------- building blocks for the main screen ----------
  function asset(name) {
    try { var f = V.assets && V.assets.getAssetIdByName; return f ? f(name) : undefined; } catch (e) { return undefined; }
  }
  function iconEl(names) {
    var C = icon(names);
    return C ? h(C) : undefined;
  }
  // an icon button; if the icon cannot be found it falls back to a small text button
  function iconBtn(assetName, fallback, props) {
    var id = asset(assetName);
    if (id !== undefined && Design.IconButton) return h(Design.IconButton, Object.assign({ size: 'md', variant: 'secondary', icon: id }, props));
    return h(Design.Button, Object.assign({ text: fallback, size: 'md', variant: 'secondary' }, props));
  }
  function ghAvatar(u) {
    var m = /^https:\/\/github\.com\/([^/?#]+)/i.exec(u || '') || /^https:\/\/([a-z0-9-]+)\.github\.io/i.exec(u || '');
    return m ? 'https://github.com/' + m[1] + '.png?size=96' : '';
  }
  var AVATAR = 40;
  function RepoAvatar(props) {
    var bad = React.useState(0);
    var list = [props.avatar, ghAvatar(props.source), ghAvatar(props.url)].filter(function (u, i, a) { return u && a.indexOf(u) === i; });
    var frame = function (child) { return h(RN.View, { style: { width: AVATAR, height: AVATAR, alignItems: 'center', justifyContent: 'center' } }, child); };
    if (bad[0] >= list.length) {
      return frame(h(RN.View, { style: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: '#4E5058', alignItems: 'center', justifyContent: 'center' } },
        h(Design.Text, { variant: 'text-md/bold', style: { color: '#FFFFFF' } }, (props.name || '?').trim().charAt(0).toUpperCase())));
    }
    return frame(h(RN.Image, { key: list[bad[0]], source: { uri: list[bad[0]] }, style: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: '#4E5058' }, onError: function () { bad[1](function (n) { return n + 1; }); } }));
  }

  // badges: a coloured pill with a small shape, by how much the label says about trust
  var COMMON = { fill: '#242426', border: '#64656A', text: '#FFFFFF', shape: 'circle' };
  var RARE = { fill: '#15183B', border: '#4A53C0', text: '#FFFFFF', shape: 'triangle' };
  var EPIC = { fill: '#25153A', border: '#E255C0', text: '#FFFFFF', shape: 'diamond' };
  var MYTHIC = { fill: '#3D1A04', border: '#C78F66', text: '#F8C29C', shape: 'star' };
  var WARN = { fill: '#DA373C', border: '#DA373C', text: '#FFFFFF' };
  var PLAIN = { fill: '#FFFFFF', border: '#FFFFFF', text: '#3A3B3D' };
  var BADGE_TONE = {
    ports: COMMON, themes: COMMON, icons: COMMON, utility: COMMON, fonts: PLAIN,
    popular: RARE, active: RARE, 'new': RARE, trusted: RARE, maintainer: RARE,
    developer: EPIC, reviewed: EPIC, contributor: EPIC,
    official: MYTHIC, verified: MYTHIC,
    unmaintained: WARN, deprecated: WARN, caution: WARN, archived: WARN, unsafe: WARN
  };
  function BadgeShape(props) {
    var gap = { marginRight: 4 }, c = props.color;
    if (props.shape === 'circle') return h(RN.View, { style: Object.assign({ width: 7, height: 7, borderRadius: 4, backgroundColor: c }, gap) });
    if (props.shape === 'triangle') return h(RN.View, { style: Object.assign({ width: 0, height: 0, borderLeftWidth: 4, borderRightWidth: 4, borderBottomWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: c }, gap) });
    if (props.shape === 'diamond') return h(RN.View, { style: Object.assign({ width: 6, height: 6, backgroundColor: c, transform: [{ rotate: '45deg' }] }, gap) });
    var star = asset('StarIcon');
    return star ? h(RN.Image, { source: star, style: Object.assign({ width: 9, height: 9, tintColor: c }, gap) }) : null;
  }
  function Badge(props) {
    var tone = props.tone || BADGE_TONE[String(props.label).toLowerCase()] || PLAIN;
    return h(RN.View, { style: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.fill, marginRight: 4, marginBottom: 3 } },
      tone.shape ? h(BadgeShape, { shape: tone.shape, color: tone.text }) : null,
      h(Design.Text, { variant: 'text-xs/bold', numberOfLines: 1, style: { color: tone.text, fontSize: 10, lineHeight: 13 } }, String(props.label).toUpperCase()));
  }
  function Badges(props) {
    return h(RN.View, { style: { flexDirection: 'row', flexWrap: 'wrap' } }, props.labels.slice(0, 6).map(function (l) { return h(Badge, { key: l, label: l }); }));
  }

  // the four numbers under the notice
  function StatsCard(props) {
    var stat = function (value, label) {
      return h(RN.View, { key: label, style: { flexDirection: 'row', alignItems: 'baseline' } },
        h(Design.Text, { variant: 'text-md/semibold' }, String(value)), h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted', style: { marginLeft: 4 } }, label));
    };
    return h(Design.Card, { border: 'strong', style: { paddingVertical: 8, paddingHorizontal: 12 } },
      h(RN.View, { style: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between' } }, props.items.map(function (i) { return stat(i[0], i[1]); })));
  }
  function NoticeCard(props) {
    return h(Design.Card, { border: 'strong', style: { paddingVertical: 14, paddingHorizontal: 16 } },
      h(RN.View, { style: { flexDirection: 'row', alignItems: 'center' } },
        h(RN.View, { style: { flex: 1 } },
          h(Design.Text, { variant: 'heading-md/semibold' }, 'Unofficial plugins and repositories'),
          h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted', style: { marginTop: 4 } }, 'Plugins from unofficial sources run code inside this app without you noticing. Check the source first, and use them at your own risk.')),
        h(RN.View, { style: { marginLeft: 12 } }, iconBtn('CircleInformationIcon', 'i', { size: 'sm', onPress: props.onInfo }))),
      h(RN.View, { style: { alignSelf: 'flex-start', marginTop: 12 } }, h(Design.Button, { text: 'Don’t show again', size: 'sm', variant: 'secondary', onPress: props.onHide })));
  }
  function SectionTitle(props) {
    return h(Design.Text, { key: props.key, variant: 'text-md/medium', color: 'text-muted', style: { marginTop: 4 } }, props.text);
  }
  function Segmented(props) {
    // Discord's own tab control when it is there, a plain one otherwise
    if (props.state) return h(Design.SegmentedControl, { state: props.state });
    return h(RN.View, { style: { flexDirection: 'row', borderRadius: 10, padding: 3, backgroundColor: 'rgba(128,128,128,0.18)' } },
      props.items.map(function (it) {
        var on = it.id === props.active;
        return h(RN.Pressable, { key: it.id, onPress: function () { props.onPick(it.id); }, style: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8, backgroundColor: on ? 'rgba(128,128,128,0.35)' : 'transparent' } },
          h(Design.Text, { variant: 'text-md/semibold', color: on ? undefined : 'text-muted' }, it.label));
      }));
  }
  // ---------- the screen ----------
  function cycle(list, cur) { return list[(list.indexOf(cur) + 1) % list.length]; }
  function row(label, sub, onPress, extra) {
    var p = { label: label };
    if (sub) p.subLabel = sub;
    if (onPress) { p.onPress = onPress; p.arrow = true; }
    return h(Design.TableRow, Object.assign(p, extra || {}));
  }
  function sw(key, label, sub, value, onChange) {
    return h(Design.TableSwitchRow, { key: key, label: label, subLabel: sub, value: !!value, onValueChange: onChange });
  }
  var KIND_NAME = { plugins: 'plugins', themes: 'themes', icons: 'icon packs' };
  function entrySub(e, compact) {
    var parts = [];
    var b = badgesOf(e);
    if (b.length) parts.push(b.join(' · '));
    var meta = [];
    if (!compact && e.author) meta.push(e.author);
    if (e.version) meta.push('v' + e.version);
    if (!compact && Number.isFinite(e.size)) meta.push(formatBytes(e.size));
    if (!compact) meta.push(e.repoName);
    if (e.kind !== 'plugins') meta.push(e.kind === 'themes' ? 'theme' : 'icons');
    if (meta.length) parts.push(meta.join(' · '));
    return parts.join('\n');
  }
  function reportText(r) {
    var s = r.scan;
    if (!s) return r.entry.name + ' could not be scanned: ' + r.skipped;
    var lines = [r.entry.name + ' ' + r.entry.version + ' from ' + r.entry.repo, 'Verdict: ' + VERDICT_LABEL[s.verdict] + ', risk ' + s.score + '/100', 'sha256 ' + s.sha + ', ' + s.size + ' bytes'];
    if (capLabels(s.caps).length) lines.push('Can: ' + capLabels(s.caps).join('; '));
    if (s.hosts.length) lines.push('Servers: ' + s.hosts.join(', '));
    s.findings.forEach(function (f) { lines.push(findingText(f)); if (f.snippet) lines.push('    ' + f.snippet); });
    return lines.join('\n');
  }

  function Hub(props) {
    var storage = props && props.api && props.api.jsonStorage;
    if (storage && !storageRef) storageRef = storage;
    var stored = storage ? storage.use() : null;
    var c = Object.assign({}, DEFAULTS, stored);
    var navS = React.useState([{ page: 'home' }]);
    var tickS = React.useState(0);
    var qS = React.useState('');
    var msgS = React.useState('');
    var selS = React.useState({});
    var selModeS = React.useState(false);
    var limitS = React.useState(PAGE_SIZE);
    var busyS = React.useState('');
    var addS = React.useState('');
    var verS = React.useState(0);
    var setMsg = msgS[1];
    function set(p) { if (storage) Promise.resolve(storage.set(p)).catch(function () { setMsg('Could not save the setting.'); }); }

    React.useEffect(function () {
      var off = subscribe(function () { tickS[1](function (t) { return t + 1; }); });
      if (!hub.refreshedAt) refreshAll(false);
      if (storage && !c.intro) { set({ intro: true }); setTimeout(howTo, 400); }
      return off;
    }, []);

    var nav = navS[0], cur = nav[nav.length - 1];
    function resetView() { qS[1](''); selS[1]({}); selModeS[1](false); limitS[1](PAGE_SIZE); setMsg(''); }
    function go(page, params) { navS[1](function (n) { return n.concat([Object.assign({ page: page }, params || {})]); }); resetView(); }
    function back() { navS[1](function (n) { return n.length > 1 ? n.slice(0, -1) : n; }); resetView(); }
    var navigation = props && props.navigation;
    React.useEffect(function () {
      if (!navigation || !navigation.setOptions) return undefined;
      try { navigation.setOptions({ headerRight: function () { return iconBtn('SettingsIcon', '\u2699', { variant: 'tertiary', accessibilityLabel: 'Settings', onPress: function () { go('settings'); } }); } }); } catch (e) {}
      return function () { try { navigation.setOptions({ headerRight: undefined }); } catch (e) {} };
    }, []);
    var winWidth = 0;
    try { winWidth = RN.Dimensions.get('window').width; } catch (e) {}
    // Discord's own tab control, when this version has it
    var segState = Design.useSegmentedControlState ? Design.useSegmentedControlState({
      items: KINDS.map(function (k) { return { id: k, label: KIND_LABEL[k], page: null }; }), pageWidth: winWidth, defaultIndex: Math.max(0, KINDS.indexOf(c.kind)),
      onSetActiveIndex: function (i) { set({ kind: KINDS[i] }); }, onPageChange: function (i) { set({ kind: KINDS[i] }); }
    }) : null;
    function backRow() { return nav.length > 1 ? row('← Back', null, back) : null; }
    function runBusy(label, fn) {
      if (busyS[0]) { setMsg('Please wait, ' + busyS[0] + ' is still running.'); return Promise.resolve(); }
      busyS[1](label); setMsg(label + '…');
      return Promise.resolve().then(fn).catch(function (e) { fail(e, label.toLowerCase()); }).then(function () { busyS[1](''); setMsg(''); return refreshAll(false); });
    }
    function howTo() {
      popup('How Plugin Hub works', 'The main screen lists repositories with their plugins, themes and icon packs. Add a repository with one tap, then open it to install from it. Search looks through repositories and plugins at once.\n\nOpen any plugin to install it, update it, pin its version or scan it. Before installing from a repository that is not built in, the plugin is downloaded, checked against the hash in the index and scanned.\n\nA scan is a basic check. A clean result does not prove a plugin is safe.');
    }
    function toggleFav(e) {
      var f = Object.assign({}, c.favorites);
      if (f[e.key]) delete f[e.key]; else f[e.key] = 1;
      set({ favorites: f }); bump();
    }
    function startScan(entries, title, openAs) {
      return runBusy('Scanning', function () {
        var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        return scanMany(entries, ctl && ctl.signal, function (d, t) { setMsg('Scanning ' + d + ' of ' + t + '…'); }).then(function (results) {
          if (openAs === 'one' && results.length === 1) go('scanDetail', { key: results[0].entry.key });
          else go('scan', { title: title, keys: results.map(function (r) { return r.entry.key; }) });
        });
      });
    }

    var all = allEntries(), n = counts();
    var entryByKey = {};
    all.forEach(function (e) { entryByKey[e.key] = e; });
    var browsed = browsedEntries();
    browsed.forEach(function (e) { entryByKey[e.key] = e; });

    function entryRow(e, selectable) {
      var picked = !!selS[0][e.key];
      return h(Design.TableRow, {
        key: e.key, label: (selectable && selModeS[0] ? (picked ? '☑ ' : '☐ ') : '') + e.name, subLabel: entrySub(e, c.compact), arrow: !selModeS[0],
        onPress: function () {
          if (selectable && selModeS[0]) { var s = Object.assign({}, selS[0]); if (picked) delete s[e.key]; else s[e.key] = 1; selS[1](s); }
          else go('plugin', { key: e.key });
        }
      });
    }
    function searchBox() {
      var TI = V.components.SearchInput || Design.TextInput || RN.TextInput;
      return h(TI, { value: qS[0], placeholder: 'Search by name, id, author or repository', onChange: function (x) { qS[1](typeof x === 'string' ? x : ((x && x.nativeEvent && x.nativeEvent.text) || '')); limitS[1](PAGE_SIZE); }, onChangeText: function (x) { qS[1](String(x || '')); limitS[1](PAGE_SIZE); }, autoCapitalize: 'none', autoCorrect: false });
    }
    // a list of entries with optional select mode and bulk actions
    function listGroup(title, list, opts) {
      opts = opts || {};
      var shown = list.slice(0, limitS[0]);
      var picked = list.filter(function (e) { return selS[0][e.key]; });
      var toInstall = picked.filter(function (e) { return !e.installed; }), toRemove = picked.filter(function (e) { return e.installed && e.id !== SELF_ID; });
      return [
        h(Design.TableRowGroup, { key: 'list', title: title + ' (' + list.length + ')' },
          opts.selectable && list.length > 0 && row(selModeS[0] ? 'Done selecting' : 'Select several', selModeS[0] ? picked.length + ' selected' : 'Install or remove many at once', function () { selModeS[1](!selModeS[0]); selS[1]({}); }),
          selModeS[0] && list.length > 0 && row('Select all shown', null, function () { var s = {}; shown.forEach(function (e) { s[e.key] = 1; }); selS[1](s); }),
          shown.length === 0 ? row(qS[0] ? 'No match for “' + qS[0] + '”' : (opts.empty || 'Nothing here'), qS[0] ? 'Try fewer words, or change the filter.' : null) : shown.map(function (e) { return entryRow(e, opts.selectable); }),
          list.length > shown.length && row('Show more (' + (list.length - shown.length) + ' left)', null, function () { limitS[1](limitS[0] + PAGE_SIZE); })),
        selModeS[0] && picked.length > 0 && h(Design.TableRowGroup, { key: 'bulk', title: 'Selected (' + picked.length + ')' },
          toInstall.length > 0 && row('Install ' + plural(toInstall.length, 'plugin'), 'Scanned first when the repository is not built in', function () { runBusy('Installing', function () { return installMany(toInstall).then(function () { selS[1]({}); selModeS[1](false); }); }); }),
          toRemove.length > 0 && row('Uninstall ' + toRemove.length, null, function () { runBusy('Uninstalling', function () { return uninstallPlugins(toRemove.map(function (e) { return { id: e.id, name: e.name }; })).then(function () { selS[1]({}); selModeS[1](false); }); }); }),
          toRemove.length > 0 && row('Enable ' + toRemove.length, null, function () { runBusy('Enabling', function () { return toggleMany(toRemove.map(function (e) { return e.id; }), true, function (id) { return nameFor(all, id); }); }); }),
          toRemove.length > 0 && row('Disable ' + toRemove.length, null, function () { runBusy('Disabling', function () { return toggleMany(toRemove.map(function (e) { return e.id; }), false, function (id) { return nameFor(all, id); }); }); }),
          row('Scan ' + picked.length, 'Downloads and checks each one', function () { startScan(picked, 'Scan of ' + plural(picked.length, 'plugin')); }))
      ];
    }
    function statusRow() {
      if (busyS[0]) return row(msgS[0] || busyS[0] + '…');
      if (msgS[0]) return row(msgS[0], 'Tap to dismiss.', function () { setMsg(''); });
      return null;
    }

    // ----- pages -----
    var kindCounts = {};
    all.forEach(function (e) { var k = e.repo + '|' + e.kind; kindCounts[k] = (kindCounts[k] || 0) + 1; });
    function kindCount(url, kind) { return kindCounts[slash(url) + '|' + kind] || 0; }
    function sortMenu() {
      if (!Design.ContextMenu) return iconBtn('FiltersHorizontalIcon', 'Sort', { onPress: function () { set({ sort: cycle(SORTS, c.sort) }); } });
      return h(Design.ContextMenu, { title: 'Sort by', items: [SORTS.map(function (k) { return { label: SORT_LABEL[k], IconComponent: k === c.sort ? function () { return iconEl(['CheckmarkLargeIcon', 'CheckIcon']); } : undefined, action: function () { set({ sort: k }); limitS[1](PAGE_SIZE); } }; })] },
        function (p) { return iconBtn('FiltersHorizontalIcon', 'Sort', Object.assign({}, p, { variant: c.sort !== 'default' ? 'primary' : 'secondary' })); });
    }
    // search box with refresh, info and sort next to it
    function controls(placeholder) {
      var TI = V.components.SearchInput || Design.TextInput || RN.TextInput;
      return h(RN.View, { key: 'controls', style: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 } },
        h(RN.View, { style: { flex: 1 } }, h(TI, { value: qS[0], placeholder: placeholder, isClearable: true, onChange: function (x) { qS[1](typeof x === 'string' ? x : ((x && x.nativeEvent && x.nativeEvent.text) || '')); limitS[1](PAGE_SIZE); }, onChangeText: function (x) { qS[1](String(x || '')); limitS[1](PAGE_SIZE); }, autoCapitalize: 'none', autoCorrect: false })),
        h(RN.View, { style: { marginLeft: 8 } }, iconBtn('RetryIcon', '↻', { loading: !!hub.job, disabled: !!hub.job, onPress: function () { refreshAll(true); } })),
        h(RN.View, { style: { marginLeft: 8 } }, iconBtn('CircleInformationIcon', 'i', { onPress: function () { go('about'); } })),
        h(RN.View, { style: { marginLeft: 8 } }, sortMenu()));
    }
    function repoStamp(url, field) {
      var m = 0;
      all.forEach(function (e) { if (e.repo === slash(url) && e[field] > m) m = e[field]; });
      return m;
    }
    function repoRow(url, kind) {
      var rec = repoStore.get(slash(url)), cat = catalogInfo(url), inV = isBuiltIn(url) || valencedRepoUrls().some(function (a) { return sameRepo(a, url); });
      var failed = rec && rec.status === 'error';
      var total = kind ? kindCount(url, kind) : (rec ? rec.entries.length : 0);
      var desc = '';
      if (failed) desc = 'Couldn’t refresh (' + rec.error + ')' + (rec.entries.length ? '. Showing the copy from ' + ago(rec.at) : '');
      else if (rec) desc = rec.description || (cat && cat.description) || '';
      else desc = 'Loading…';
      var labels = (cat ? cat.badges : []).slice();
      ['themes', 'icons'].forEach(function (k) { if (kindCount(url, k) > 0 && !labels.some(function (l) { return l.toLowerCase() === k; })) labels.push(k.charAt(0).toUpperCase() + k.slice(1)); });
      var name = repoName(url);
      var trailing = failed ? h(Design.Button, { text: 'Retry', size: 'sm', variant: 'secondary', onPress: function () { loadRepo(url, true, kindsFor(url)).then(bump); } })
        : rec ? h(RN.View, { style: { flexDirection: 'row', alignItems: 'center' } },
          !inV && h(RN.View, { style: { marginRight: 10 } }, h(Design.Button, { text: 'Add', size: 'sm', variant: 'primary', onPress: function () { addRepoToValenced(url).then(function (ok) { if (ok) refreshAll(true); }); } })),
          h(RN.View, { style: { alignItems: 'flex-end', flexShrink: 0 } }, h(Design.Text, { variant: 'text-md/semibold' }, String(total)), h(Design.Text, { variant: 'text-xs/medium', color: 'text-muted' }, kind ? KIND_LABEL[kind] : 'listed'))) : undefined;
      var details = labels.length ? h(RN.View, null, desc ? h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted', numberOfLines: 3 }, desc) : null, h(RN.View, { style: { marginTop: desc ? 6 : 2 } }, h(Badges, { labels: labels }))) : desc || undefined;
      return h(RN.Pressable, { key: url, onPress: function () { go('repo', { url: url }); } },
        h(Design.TableRow, {
          icon: h(RepoAvatar, { name: name, url: url, source: cat && cat.source, avatar: cat && cat.avatar }),
          label: inV ? h(Design.Text, { variant: 'text-md/semibold', numberOfLines: 1, style: { color: '#4ADE80' } }, name) : name,
          subLabel: details, labelLineClamp: 1, subLabelLineClamp: 3, trailing: trailing, arrow: true
        }));
    }
    function orderedForTab(kind) {
      var urls = orderedRepoUrls().filter(function (u) { var r = repoStore.get(slash(u)); return !r || r.status === 'error' || kindCount(u, kind) > 0; });
      var builtIn = urls.filter(isBuiltIn), rest = urls.filter(function (u) { return !isBuiltIn(u); });
      if (c.sort === 'name') rest.sort(function (a, b) { return repoName(a).localeCompare(repoName(b)); });
      else if (c.sort === 'updated') rest.sort(function (a, b) { return repoStamp(b, 'changedAt') - repoStamp(a, 'changedAt'); });
      else if (c.sort === 'new') rest.sort(function (a, b) { return repoStamp(b, 'firstAt') - repoStamp(a, 'firstAt'); });
      else if (c.sort === 'installed') rest.sort(function (a, b) { return all.filter(function (e) { return e.repo === slash(b) && e.installed; }).length - all.filter(function (e) { return e.repo === slash(a) && e.installed; }).length; });
      return rest.concat(builtIn);
    }
    function homePage() {
      if (qS[0]) return searchPage();
      var repos = orderedForTab(c.kind);
      var loadingN = trackedUrls().filter(function (u) { return !repoStore.get(slash(u)); }).length;
      return [
        controls('Search plugins and repositories'),
        h(Segmented, { key: 'tabs', state: segState, items: KINDS.map(function (k) { return { id: k, label: KIND_LABEL[k] }; }), active: c.kind, onPick: function (k) { set({ kind: k }); } }),
        !c.noticeHidden && h(NoticeCard, { key: 'notice', onInfo: function () { popup('Unofficial sources', UNOFFICIAL); }, onHide: function () { confirm('Hide this warning?', 'It will not be shown again.', 'Hide').then(function (ok) { if (ok) set({ noticeHidden: true }); }); } }),
        h(StatsCard, { key: 'stats', items: [[n.repos, n.repos === 1 ? 'Repository' : 'Repositories'], [n.plugins, 'Plugins'], [n.themes, 'Themes'], [n.icons, 'Icons']] }),
        loadingN > 0 && h(Design.Text, { key: 'loading', variant: 'text-xs/medium', color: 'text-muted' }, 'Loading ' + loadingN + ' more…'),
        statusRow() && h(Design.TableRowGroup, { key: 's' }, statusRow()),
        h(Design.TableRowGroup, { key: 'mine' },
          h(Design.TableRow, { label: 'Recently updated', subLabel: n.recent + ' updated', icon: iconEl(['BellIcon', 'NotificationBellIcon']), arrow: true, onPress: function () { go('list', { title: 'Recently updated', filter: 'recent' }); } }),
          h(Design.TableRow, { label: 'Updates' + (n.updates ? ' (' + n.updates + ')' : ''), subLabel: n.updates ? 'Review what each update changes' : 'Everything is up to date', icon: iconEl(['DownloadIcon']), arrow: true, onPress: function () { go('updates'); } }),
          h(Design.TableRow, { label: 'Installed (' + n.installed + ')', subLabel: 'Enable, disable, remove, pin versions', icon: iconEl(['PuzzlePieceIcon']), arrow: true, onPress: function () { go('installed'); } }),
          h(Design.TableRow, { label: 'Favorites (' + n.favorites + ')', icon: iconEl(['StarIcon']), arrow: true, onPress: function () { go('list', { title: 'Favorites', filter: 'favorites' }); } })),
        h(SectionTitle, { key: 'rt', text: 'Repositories' }),
        h(Design.TableRowGroup, { key: 'repos' }, repos.length === 0 ? row(hub.job ? 'Loading repositories…' : 'No repositories with ' + KIND_LABEL[c.kind].toLowerCase() + ' yet') : repos.map(function (u) { return repoRow(u, c.kind); })),
        h(SectionTitle, { key: 'at', text: 'Add your own' }),
        h(Design.TableRowGroup, { key: 'add' },
          h((V.components.SearchInput || Design.TextInput || RN.TextInput), { value: addS[0], placeholder: 'https://name.github.io/repo/', onChange: function (x) { addS[1](typeof x === 'string' ? x : ((x && x.nativeEvent && x.nativeEvent.text) || '')); }, onChangeText: function (x) { addS[1](String(x || '')); }, autoCapitalize: 'none', autoCorrect: false }),
          row('Look up this address', 'Loads it so you can see what it has before adding it', function () {
            var u = addS[0].trim();
            if (!validRepoUrl(u)) { setMsg('Enter a full https:// address.'); return; }
            runBusy('Loading repository', function () { return loadRepo(u, true, {}).then(function (rec) { if (rec.status !== 'ok') throw new Error(rec.error || 'Could not load it'); var sv = (cfgNow().savedRepos || []).filter(function (x) { return !sameRepo(x, u); }).concat([slash(u)]); saveCfg({ savedRepos: sv.slice(-40) }); addS[1](''); go('repo', { url: slash(u) }); }); });
          })),
        h(SectionTitle, { key: 'dt', text: 'Diagnostics' }),
        h(Design.TableRowGroup, { key: 'diag' },
          h(Design.TableRow, { label: 'Recent problems (' + problemLog.length + ')', subLabel: 'Copy them to share when something breaks', arrow: true, onPress: function () { copyText(problemLog.length ? problemLog.map(function (p) { return new Date(p.at).toISOString() + ' ' + p.action + ': ' + p.text; }).join('\n') : 'No problems', setMsg); } }))
      ];
    }
    function searchPage() {
      var tokens = qS[0].toLowerCase().split(/\s+/).filter(Boolean);
      var matchRepos = orderedRepoUrls().filter(function (u) {
        var cat = catalogInfo(u), hay = (repoName(u) + ' ' + hostOf(u) + ' ' + (cat ? cat.description + ' ' + cat.badges.join(' ') : '')).toLowerCase();
        return tokens.every(function (t) { return hay.indexOf(t) >= 0; });
      });
      var list = selectEntries(all, { q: qS[0], filter: 'all', kind: 'all', repo: 'all', sort: c.sort === 'default' ? 'relevance' : c.sort });
      return [controls('Search plugins and repositories')].concat(
        matchRepos.length ? [h(SectionTitle, { key: 'rt', text: 'Repositories (' + matchRepos.length + ')' }), h(Design.TableRowGroup, { key: 'repos' }, matchRepos.slice(0, 8).map(function (u) { return repoRow(u, null); }))] : [],
        listGroup('Plugins', list, { selectable: true, empty: 'Nothing matches' }));
    }
    function listPage() {
      var list = selectEntries(all, { q: qS[0], filter: cur.filter, kind: 'all', repo: 'all', sort: qS[0] && c.sort === 'default' ? 'relevance' : c.sort });
      return [h(Design.TableRowGroup, { key: 'top', title: cur.title }, backRow()), controls('Search this list')].concat(listGroup('Items', list, { selectable: true, empty: cur.filter === 'favorites' ? 'Open a plugin and turn on Favorite' : 'Nothing new this week' }));
    }
    function aboutPage() {
      var open = function (u) { RN.Linking.openURL(u).catch(function () { setMsg('Could not open ' + u); }); };
      var stat = function (v, l) { return h(RN.View, { key: l, style: { width: '33%', alignItems: 'center', paddingVertical: 8 } }, h(Design.Text, { variant: 'heading-lg/semibold' }, String(v)), h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted' }, l)); };
      return [
        h(Design.TableRowGroup, { key: 'top', title: 'Plugin Hub ' + PLUGIN_VERSION }, backRow(),
          h(Design.TableRow, { label: AUTHOR_NAME, subLabel: 'Author', arrow: true, onPress: function () { open(AUTHOR_URL); } }),
          h(Design.TableRow, { label: 'Source', subLabel: SOURCE_URL, arrow: true, onPress: function () { open(SOURCE_URL); } })),
        h(Design.Card, { key: 'ov', border: 'strong', style: { paddingVertical: 8, paddingHorizontal: 12 } },
          h(Design.Text, { variant: 'heading-md/semibold', style: { marginBottom: 4 } }, 'Overview'),
          h(RN.View, { style: { flexDirection: 'row', flexWrap: 'wrap' } }, [stat(n.repos, 'Repositories'), stat(n.plugins, 'Plugins'), stat(n.themes, 'Themes'), stat(n.icons, 'Icons'), stat(n.installed, 'Installed'), stat(n.updates, 'Updates')])),
        h(Design.Card, { key: 'sub', border: 'strong', style: { paddingVertical: 14, paddingHorizontal: 16, marginTop: 12 } },
          h(Design.Text, { variant: 'heading-md/semibold' }, 'Want your repository in the list?'),
          h(Design.Text, { variant: 'text-md/medium', color: 'text-muted', style: { marginTop: 4, marginBottom: 12 } }, 'Open an issue with the link and it will be added in the next update.'),
          h(RN.View, { style: { flexDirection: 'row' } },
            h(RN.View, { style: { flex: 1, marginRight: 8 } }, h(Design.Button, { text: 'Open GitHub', variant: 'primary', size: 'md', onPress: function () { open(SUBMIT_URL); } })),
            h(RN.View, { style: { flex: 1 } }, h(Design.Button, { text: 'Copy link', variant: 'secondary', size: 'md', onPress: function () { copyText(SUBMIT_URL, setMsg); } })))),
        !!msgS[0] && h(Design.TableRowGroup, { key: 'm' }, statusRow())
      ];
    }
    function repoPage() {
      var url = cur.url, rec = repoStore.get(slash(url)), inV = isBuiltIn(url) || valencedRepoUrls().some(function (a) { return sameRepo(a, url); });
      var saved = (c.savedRepos || []).some(function (x) { return sameRepo(x, url); });
      var list = selectEntries(all.concat(browsed).filter(function (e) { return e.repo === slash(url); }), { q: qS[0], filter: 'all', kind: 'all', sort: qS[0] && c.sort === 'default' ? 'relevance' : c.sort });
      return [
        controls('Search this repository'),
        h(Design.TableRowGroup, { key: 'top', title: repoName(url) }, backRow(),
          row(url.replace(/^https:\/\//, ''), 'Tap to copy the address', function () { copyText(url, setMsg); }),
          rec && rec.description && row(rec.description),
          row(rec && rec.status === 'error' ? 'Did not load: ' + rec.error : plural(rec ? rec.entries.length : 0, 'item') + (rec && rec.at ? ', loaded ' + ago(rec.at) : ''), 'Tap to reload', function () { runBusy('Loading repository', function () { return loadRepo(url, true, kindsFor(url)); }); }),
          !isBuiltIn(url) && sw('inv', 'Added to Valenced', inV ? 'Plugins from it can be installed and updated' : 'Needed before you can install from it', inV, function (v) { (v ? addRepoToValenced(url) : removeRepoFromValenced(url)).then(function () { return refreshAll(true); }); }),
          !isBuiltIn(url) && !inV && sw('saved', 'Keep in my list', 'Browse it here without adding it to Valenced', saved, function (v) { var s = (c.savedRepos || []).filter(function (x) { return !sameRepo(x, url); }); if (v) s.push(slash(url)); set({ savedRepos: s }); setTimeout(function () { bump(); }, 0); }),
          rec && rec.entries.length > 0 && row('Scan this whole repository', 'Downloads every plugin once and checks it', function () { startScan(all.concat(browsed).filter(function (e) { return e.repo === slash(url); }), 'Scan of ' + repoName(url)); }),
          statusRow()),
        listGroup('Items', list, { selectable: true, empty: rec && rec.status === 'error' ? 'This repository could not be loaded' : 'Nothing here' })
      ];
    }
    function installedPage() {
      var st = hub.state, items = [];
      if (st) st.installed.forEach(function (v) { items.push(v); });
      var q = qS[0].toLowerCase();
      items = items.filter(function (v) { return !q || v.name.toLowerCase().indexOf(q) >= 0 || v.id.toLowerCase().indexOf(q) >= 0; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      var manageable = items.filter(function (v) { return v.id !== SELF_ID && v.id.indexOf('valenced.') !== 0; });
      return [
        h(Design.TableRowGroup, { key: 'top', title: 'Installed (' + items.length + ')' }, backRow(), searchBox(),
          manageable.length > 0 && row('Enable all', 'Plugin Hub and Valenced’s own plugins are left alone', function () { runBusy('Enabling', function () { return toggleMany(manageable.filter(function (v) { return !v.enabled; }).map(function (v) { return v.id; }), true, function (id) { return st.installed.get(id).name; }); }); }),
          manageable.length > 0 && row('Disable all', null, function () { confirm('Disable ' + plural(manageable.length, 'plugin') + '?', 'They stay installed. Plugin Hub and Valenced’s own plugins are left alone.', 'Disable').then(function (ok) { if (ok) runBusy('Disabling', function () { return toggleMany(manageable.filter(function (v) { return v.enabled; }).map(function (v) { return v.id; }), false, function (id) { return st.installed.get(id).name; }); }); }); }),
          statusRow()),
        h(Design.TableRowGroup, { key: 'list', title: 'Plugins' },
          items.length === 0 ? row(hub.state ? 'Nothing installed' : 'Loading…') : items.map(function (v) {
            var up = availableUpdates.get(v.id), known = all.find(function (e) { return e.id === v.id && (!v.repo || sameRepo(v.repo, e.repo)); }) || all.find(function (e) { return e.id === v.id; });
            var parts = ['v' + v.version, v.enabled ? 'on' : 'off'];
            if (up) parts.unshift('UPDATE → ' + up.available);
            if (v.held) parts.push('pinned');
            if (v.repo) parts.push(repoName(v.repo));
            return h(Design.TableRow, { key: v.id, label: (v.enabled ? '' : '⏸ ') + v.name, subLabel: parts.join(' · '), arrow: true, onPress: function () { if (known) go('plugin', { key: known.key }); else go('local', { id: v.id }); } });
          }))
      ];
    }
    function localPage() {
      var v = hub.state && hub.state.installed.get(cur.id);
      if (!v) return [h(Design.TableRowGroup, { key: 'x', title: 'Plugin' }, backRow(), row('Not installed'))];
      return [h(Design.TableRowGroup, { key: 'x', title: v.name }, backRow(),
        row('v' + v.version + (v.repo ? ' from ' + repoName(v.repo) : ' (installed by hand)'), v.id),
        v.id !== SELF_ID && sw('on', 'Enabled', null, v.enabled, function (on) { toggle(v.id, on, v.name).then(function () { return refreshAll(false); }); }),
        v.hasSettings && v.enabled && row('Open its settings', null, function () { openPluginSettings(v.id, v.name); }),
        v.id !== SELF_ID && row('Uninstall', null, function () { runBusy('Uninstalling', function () { return uninstallPlugins([{ id: v.id, name: v.name }]).then(function (ok) { if (ok) back(); }); }); }, { variant: 'danger' }),
        statusRow())];
    }
    function updatesPage() {
      var items = [];
      availableUpdates.forEach(function (u) { var inst = hub.state && hub.state.installed.get(u.id); items.push({ id: u.id, name: inst ? inst.name : u.id, installed: u.installed, available: u.available, channel: u.channel, repo: u.repo }); });
      items.sort(function (a, b) { return a.name.localeCompare(b.name); });
      var blockedList = [];
      blockedUpdates.forEach(function (b, id) { blockedList.push({ id: id, text: b.text }); });
      return [
        h(Design.TableRowGroup, { key: 'top', title: 'Updates (' + items.length + ')' }, backRow(),
          row('Check now', updatesCheckedAt ? 'Last checked ' + ago(updatesCheckedAt) : null, function () { runBusy('Checking for updates', function () { return refreshAll(true); }); }),
          items.length > 1 && row('Update all (' + items.length + ')', 'Each new version is scanned and compared with what is installed', function () { runBusy('Updating', function () { return updatePlugins(items); }); }),
          statusRow()),
        h(Design.TableRowGroup, { key: 'list', title: 'Available' },
          items.length === 0 ? row('Everything is up to date') : items.map(function (u) {
            var e = all.find(function (x) { return x.id === u.id && sameRepo(x.repo, u.repo); });
            return h(Design.TableRow, { key: u.id, label: u.name, subLabel: u.installed + ' → ' + u.available + ' · ' + repoName(u.repo) + '\nTap to update this one', arrow: true, onPress: function () { runBusy('Updating', function () { return updatePlugins([u]); }); }, onLongPress: e ? function () { go('plugin', { key: e.key }); } : undefined });
          })),
        !!blockedList.length && h(Design.TableRowGroup, { key: 'blocked', title: 'Blocked updates' }, blockedList.map(function (b) { return row(b.id, b.text); }))
      ];
    }
    function pluginPage() {
      var e = entryByKey[cur.key];
      if (!e) return [h(Design.TableRowGroup, { key: 'x', title: 'Plugin' }, backRow(), row('Not available any more', 'The repository no longer lists it.'))];
      var pick = cur.version || '';
      var others = all.concat(browsed).filter(function (x) { return x.id === e.id && x.key !== e.key; });
      var last = lastScans.get(e.key);
      var inst = hub.state && hub.state.installed.get(e.id);
      var versionList = e.versions.length ? e.versions : [e.version];
      function setPick(v) { navS[1](nav.slice(0, -1).concat([Object.assign({}, cur, { version: v })])); }
      return [
        h(Design.TableRowGroup, { key: 'top', title: e.name }, backRow(),
          row(badgesOf(e).join(' · ') || (e.installed ? 'Installed' : 'Not installed'), [e.author, 'v' + e.version, Number.isFinite(e.size) ? formatBytes(e.size) : '', e.repoName].filter(Boolean).join(' · ')),
          !!e.description && row(e.description),
          e.lookalike && row('⚠️ Same name as another plugin', e.lookalike.repoName + ' has “' + e.lookalike.name + '” with a different id (' + e.lookalike.id + '). Check you have the right one.'),
          statusRow()),
        h(Design.TableRowGroup, { key: 'act', title: 'Actions' },
          !e.installed && row('Install v' + (pick || e.version), pick && pick !== e.version ? 'Updates will be paused on this version' : 'Scanned first when the repository is not built in', function () { runBusy('Installing', function () { return installEntry(e, pick && pick !== e.version ? { version: pick } : undefined); }); }),
          e.update && row('Update to v' + e.version, 'From v' + e.installedVersion + '. Compared with the installed code first', function () { runBusy('Updating', function () { var u = availableUpdates.get(e.id); return updatePlugins([{ id: e.id, name: e.name, installed: e.installedVersion, available: e.version, channel: u ? u.channel : 'latest', repo: e.repo }]); }); }),
          e.installed && e.installedRepo && !sameRepo(e.installedRepo, e.repo) && row('Installed from another repository', repoName(e.installedRepo)),
          e.installed && e.id !== SELF_ID && sw('on', 'Enabled', null, e.enabled, function (on) { toggle(e.id, on, e.name).then(function () { return refreshAll(false); }); }),
          e.installed && inst && inst.hasSettings && inst.enabled && row('Open its settings', null, function () { openPluginSettings(e.id, e.name); }),
          e.installed && e.id !== SELF_ID && sw('pin', 'Pin this version', 'Skip updates and stay on v' + e.installedVersion, e.held, function (v) { setHeld(e.id, v).then(function () { return refreshAll(false); }, function (er) { fail(er, 'change pinning'); }); }),
          e.installed && e.id !== SELF_ID && row('Uninstall', null, function () { runBusy('Uninstalling', function () { return uninstallPlugins([{ id: e.id, name: e.name }]); }); }),
          sw('fav', 'Favorite', null, e.favorite, function () { toggleFav(e); })),
        versionList.length > 1 && !e.installed && h(Design.TableRowGroup, { key: 'ver', title: 'Version' },
          row('Version: ' + (pick || e.version + ' (latest)'), 'Tap to cycle through ' + versionList.length + ' versions', function () { var i = versionList.indexOf(pick || e.version); setPick(versionList[(i + 1) % versionList.length]); })),
        h(Design.TableRowGroup, { key: 'safe', title: 'Safety' },
          row(last ? VERDICT_ICON[last.result.scan ? last.result.scan.verdict : 'unknown'] + ' ' + (last.result.scan ? VERDICT_LABEL[last.result.scan.verdict] + ', risk ' + last.result.scan.score + '/100' : 'Not scanned: ' + last.result.skipped) : 'Not scanned yet', last ? 'Scanned ' + ago(last.at) + '. Tap for details' : null, last ? function () { go('scanDetail', { key: e.key }); } : null),
          row(last ? 'Scan again' : 'Scan this plugin', 'Downloads it, checks it against the index hash and reads the code', function () { startScan([e], 'Scan of ' + e.name, 'one'); })),
        !!others.length && h(Design.TableRowGroup, { key: 'oth', title: 'Also in other repositories' }, others.map(function (o) { return row(o.repoName, 'v' + o.version + (cmpVersion(o.version, e.version) > 0 ? ' (newer)' : cmpVersion(o.version, e.version) < 0 ? ' (older)' : ''), function () { go('plugin', { key: o.key }); }); })),
        h(Design.TableRowGroup, { key: 'info', title: 'Details' },
          row('Id: ' + e.id, 'Tap to copy', function () { copyText(e.id, setMsg); }),
          !!e.requires.length && row('Needs: ' + e.requires.join(', ')),
          !!e.contributors.length && row('Contributors: ' + e.contributors.join(', ')),
          !!e.sha256 && row('sha256 ' + e.sha256.slice(0, 16) + '…', 'Tap to copy the full hash', function () { copyText(e.sha256, setMsg); }),
          !!e.zipUrl && row('Download address', 'Tap to copy', function () { copyText(e.zipUrl, setMsg); }))
      ];
    }
    function scanPage() {
      var results = (cur.keys || []).map(function (k) { var l = lastScans.get(k); return l && l.result; }).filter(Boolean);
      var verdict = worstVerdict(results), skipped = results.filter(function (r) { return !r.scan; }).length;
      var flagged = results.filter(function (r) { return r.scan && r.scan.verdict !== 'clean'; }).sort(function (a, b) { return b.scan.score - a.scan.score; });
      var clean = results.filter(function (r) { return r.scan && r.scan.verdict === 'clean'; });
      var rowFor = function (r) { return h(Design.TableRow, { key: r.entry.key, label: (r.scan ? VERDICT_ICON[r.scan.verdict] : '❓') + ' ' + r.entry.name, subLabel: r.scan ? 'v' + r.entry.version + ' · risk ' + r.scan.score + '/100' + (r.scan.findings.length ? ' · ' + plural(r.scan.findings.length, 'finding') : '') : 'Not scanned: ' + r.skipped, arrow: true, onPress: function () { go('scanDetail', { key: r.entry.key }); } }); };
      return [
        h(Design.TableRowGroup, { key: 'top', title: cur.title || 'Scan' }, backRow(),
          row(VERDICT_ICON[verdict] + ' ' + VERDICT_LABEL[verdict], plural(results.length, 'plugin') + ' checked' + (skipped ? ', ' + skipped + ' could not be scanned' : '') + '. A scan is a basic check; a clean result is not a guarantee.'),
          row('Copy report', null, function () { copyText(results.map(reportText).join('\n\n'), setMsg); }), statusRow()),
        !!flagged.length && h(Design.TableRowGroup, { key: 'flag', title: 'Worth a look (' + flagged.length + ')' }, flagged.map(rowFor)),
        !!clean.length && h(Design.TableRowGroup, { key: 'clean', title: 'No red flags (' + clean.length + ')' }, clean.map(rowFor)),
        skipped > 0 && h(Design.TableRowGroup, { key: 'skip', title: 'Not scanned' }, results.filter(function (r) { return !r.scan; }).map(rowFor))
      ];
    }
    function scanDetailPage() {
      var l = lastScans.get(cur.key), r = l && l.result;
      if (!r) return [h(Design.TableRowGroup, { key: 'x', title: 'Scan' }, backRow(), row('No scan yet'))];
      var s = r.scan;
      if (!s) return [h(Design.TableRowGroup, { key: 'x', title: r.entry.name }, backRow(), row('Could not be scanned', r.skipped))];
      var caps = capLabels(s.caps);
      var inst = hub.state && hub.state.installed.get(r.entry.id), diff = inst && installedScripts.get(r.entry.id) ? capDiff(installedScripts.get(r.entry.id), s, hostOf(r.entry.repo)) : null;
      return [
        h(Design.TableRowGroup, { key: 'top', title: r.entry.name + ' ' + r.entry.version }, backRow(),
          row(VERDICT_ICON[s.verdict] + ' ' + VERDICT_LABEL[s.verdict], 'Risk ' + s.score + '/100 · scanned ' + ago(l.at) + '. A scan is a basic check, not a guarantee.'),
          row('Copy full report', null, function () { copyText(reportText(r), setMsg); }), statusRow()),
        h(Design.TableRowGroup, { key: 'find', title: 'Findings (' + s.findings.length + ')' },
          s.findings.length === 0 ? row('Nothing suspicious found') : s.findings.map(function (f, i) { return h(Design.TableRow, { key: i, label: (f.severity === 'high' ? '⛔ ' : f.severity === 'medium' ? '⚠️ ' : 'ℹ️ ') + f.reason, subLabel: [f.evidence, f.where, f.snippet].filter(Boolean).join('\n'), onPress: function () { copyText(findingText(f) + (f.snippet ? '\n' + f.snippet : ''), setMsg); } }); })),
        h(Design.TableRowGroup, { key: 'caps', title: 'What it can do' },
          caps.length === 0 ? row('Nothing sensitive detected') : caps.map(function (x) { return row(x); }),
          s.hosts.length > 0 && row('Talks to: ' + s.hosts.slice(0, 6).join(', '), s.hosts.length > 6 ? 'and ' + (s.hosts.length - 6) + ' more' : null),
          s.codeHosts.length > 0 && row('Reads from: ' + s.codeHosts.slice(0, 6).join(', '))),
        diff && (diff.added.length || diff.addedHosts.length) && h(Design.TableRowGroup, { key: 'diff', title: 'Compared with the installed version' },
          diff.added.map(function (x) { return row('Now can: ' + x); }), diff.addedHosts.map(function (x) { return row('New server: ' + x); })),
        h(Design.TableRowGroup, { key: 'file', title: 'The download' },
          row('sha256 ' + s.sha.slice(0, 16) + '…', 'Tap to copy', function () { copyText(s.sha, setMsg); }),
          row(formatBytes(s.size) + ', ' + plural(s.files.length, 'file'), s.files.slice(0, 12).join(', ')))
      ];
    }
    function settingsPage() {
      return [
        h(Design.TableRowGroup, { key: 'alerts', title: 'Alerts' }, backRow(),
          row('Tell me about: ' + ALERT_LABEL[c.alertMode], 'Tap to change. Next: ' + ALERT_LABEL[cycle(ALERT_MODES, c.alertMode)], function () { set({ alertMode: cycle(ALERT_MODES, c.alertMode) }); })),
        h(Design.TableRowGroup, { key: 'safe', title: 'Safety' },
          sw('scan', 'Scan before installing or updating', 'For every repository that is not built in. Checks the download against the index hash and reads the code.', c.scanBeforeInstall, function (v) { set({ scanBeforeInstall: v }); }),
          sw('dup', 'Warn about other copies', 'Say when a newer copy, or a plugin with the same name but another id, exists elsewhere.', c.warnDuplicates, function (v) { set({ warnDuplicates: v }); }),
          row('Clear scan results', scanCache.size + ' remembered', function () { scanCache.clear(); lastScans.clear(); setMsg('Cleared.'); })),
        h(Design.TableRowGroup, { key: 'look', title: 'Display' },
          sw('compact', 'Compact cards', 'Hide author, size and repository in lists.', c.compact, function (v) { set({ compact: v }); }),
          sw('hap', 'Vibrate on success', 'Android only.', c.haptics, function (v) { set({ haptics: v }); }),
          sw('cat', 'Suggest repositories from the online list', CATALOG_URL ? hostOf(CATALOG_URL) : 'Not set up in this build.', c.useCatalog, function (v) { set({ useCatalog: v }); if (v) loadCatalog(true).then(bump); })),
        h(Design.TableRowGroup, { key: 'tools', title: 'Tools' },
          row('Refresh everything', null, function () { setMsg('Refreshing…'); refreshAll(true).then(function () { setMsg('Refreshed.'); }); }),
          row('Problems (' + problemLog.length + ')', problemLog.length ? 'Tap to copy' : 'None', problemLog.length ? function () { copyText(problemLog.map(function (p) { return new Date(p.at).toISOString() + ' ' + p.action + ': ' + p.text; }).join('\n'), setMsg); } : null),
          row('How it works', null, howTo),
          row('Plugin Hub ' + PLUGIN_VERSION, 'By Moon'),
          statusRow())
      ];
    }
    var pages = { home: homePage, list: listPage, about: aboutPage, repo: repoPage, installed: installedPage, local: localPage, updates: updatesPage, plugin: pluginPage, scan: scanPage, scanDetail: scanDetailPage, settings: settingsPage };
    var body;
    try { body = (pages[cur.page] || homePage)(); }
    catch (err) { body = [h(Design.TableRowGroup, { key: 'err', title: 'Something went wrong' }, backRow(), row('This page could not be drawn', errText(err).slice(0, 200)), row('Copy error', null, function () { copyText(String(err && err.stack || err), setMsg); }))]; }
    return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 24 }, keyboardShouldPersistTaps: 'handled' },
      h(V.components.Page, null, body));
  }
  // ---------- plugin ----------
  if (typeof globalThis !== 'undefined' && globalThis.__PH_TEST__) {
    exports.__test = {
      sha256: sha256, inflate: inflate, zipList: zipList, zipRead: zipRead, scanSource: scanSource, scanArchive: scanArchive, capDiff: capDiff, finalizeScan: finalizeScan,
      listEntries: listEntries, annotate: annotate, selectEntries: selectEntries, updateSnaps: updateSnaps, cleanAuthor: cleanAuthor, cmpVersion: cmpVersion, cleanCatalog: cleanCatalog,
      hub: hub, repoStore: repoStore, orderedRepoUrls: orderedRepoUrls, catalogRepos: function () { return catalogRepos; }, refreshAll: refreshAll, allEntries: allEntries, availableUpdates: availableUpdates, installEntry: installEntry, updatePlugins: updatePlugins,
      setStorage: function (s) { storageRef = s; }, Hub: Hub, readState: readState, vetBeforeInstall: vetBeforeInstall, scanMany: scanMany, lastScans: lastScans, loadRepo: loadRepo,
      toggleMany: toggleMany, uninstallPlugins: uninstallPlugins, installMany: installMany, putRepo: putRepo, trackedUrls: trackedUrls
    };
  }
  exports.default = plugin({
    jsonStorage: { load: true, default: DEFAULTS },
    start: function (ctx) {
      var cleanup = ctx.cleanup;
      storageRef = ctx.jsonStorage;
      // Enabling without restarting the app is a late start. Nothing here depends on init-time module state,
      // so the background loop can run straight away; Valenced is still told a reload would be welcome.
      if (ctx.plugin.startedLate) { try { ctx.plugin.requireReload(); } catch (e) {} }

      var timer = null, first = null;
      Promise.resolve(ctx.jsonStorage.get()).catch(function () {}).then(function () {
        // the first pass waits a little so the app finishes starting
        first = setTimeout(function () { refreshAll(false); }, 4000);
        timer = setInterval(function () { try { if (RN.AppState.currentState === 'active') refreshAll(false); } catch (e) {} }, POLL_MS);
      });
      var appSub = null;
      try {
        appSub = RN.AppState.addEventListener('change', function (next) { if (next === 'active' && hub.refreshedAt && Date.now() - hub.refreshedAt > POLL_MS) refreshAll(false); });
      } catch (e) {}
      cleanup(function () { if (timer) clearInterval(timer); if (first) clearTimeout(first); try { if (appSub && appSub.remove) appSub.remove(); } catch (e) {} });

      // a row of its own in Valenced's settings list
      try {
        var S = V.discord.modules.settings, ROW = 'moon.plugin-hub.row', offs = [];
        cleanup(function () { offs.forEach(function (f) { try { f(); } catch (e) {} }); });
        var HubScreen = function (sp) {
          React.useLayoutEffect(function () { try { sp.navigation.setOptions({ title: 'Plugin Hub' }); } catch (e) {} }, []);
          return h(Hub, { api: { jsonStorage: ctx.jsonStorage }, navigation: sp.navigation });
        };
        var useTrailing = function () {
          var t = React.useState(0);
          React.useEffect(function () { return subscribe(function () { t[1](function (n) { return n + 1; }); }); }, []);
          var u = availableUpdates.size;
          return u ? String(u) : '';
        };
        var register = function () {
          offs.push(S.registerSettingsItem(ROW, {
            parent: null, type: 'route',
            IconComponent: function () { return h(V.components.TableRowAssetIcon, { name: 'ic_browse_channel' }); },
            useTitle: function () { return 'Plugin Hub'; },
            useTrailing: useTrailing,
            screen: { route: ROW, getComponent: function () { return HubScreen; } }
          }));
          offs.push(S.addSettingsItemToSection('VALENCED', ROW, -1));
          if (typeof S.refreshSettings === 'function') S.refreshSettings();
        };
        cleanup(S.onSettingsModulesLoaded(register));
      } catch (e) { ctx.plugin.reportError(e); }
    },
    SettingsComponent: Hub
  });
  return exports;
})({});
