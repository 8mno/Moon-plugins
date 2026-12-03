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
