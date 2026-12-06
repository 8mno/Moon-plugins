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
