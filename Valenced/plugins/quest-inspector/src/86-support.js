  // ---------- bug reports and install ping (both go to REPORT_WEBHOOK, set at the top of this file) ----------
  var WEBHOOK_RE = /^https:\/\/(?:discord|discordapp)\.com\/api(?:\/v\d+)?\/webhooks\/\d{5,25}\/[\w-]{20,}$/;
  function webhookOn() { return WEBHOOK_RE.test(REPORT_WEBHOOK); }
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
  // Plain fetch on purpose: it never carries the Discord token, which the Discord HTTP client adds to its own requests.
  async function postWebhook(content, fileName, fileText) {
    if (!webhookOn() || typeof fetch !== 'function') throw new Error('webhook not set');
    var payload = { content: String(content).slice(0, 1900), allowed_mentions: { parse: [] } };
    var sent = false;
    if (fileName && typeof FormData === 'function' && typeof Blob === 'function') {
      try {
        var fd = new FormData();
        fd.append('payload_json', JSON.stringify(payload));
        fd.append('files[0]', new Blob([fileText], { type: 'text/plain' }), fileName);
        var r1 = await fetch(REPORT_WEBHOOK, { method: 'POST', body: fd });
        if (r1.ok) return 'file';
        if (r1.status === 429 || r1.status === 404 || r1.status === 401) throw new Error('webhook answered ' + r1.status);
      } catch (e) { if (/webhook answered/.test(String(e && e.message))) throw e; /* no file support here: send as text below */ }
    }
    if (fileText) payload.content = (String(content) + '\n```\n' + String(fileText).replace(/```/g, "'''")).slice(0, 1890) + '\n```';
    var r2 = await fetch(REPORT_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r2.ok) throw new Error('webhook answered ' + r2.status);
    return sent ? 'file' : 'text';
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
  // One anonymous ping per install: a random id and the version, nothing about the account.
  var pingTried = false;
  var installPingAt = 0;
  async function installPing() {
    var c = cfgNow();
    if (pingTried || Date.now() < installPingAt || !webhookOn() || c.installPinged || c.installPing === false || !c.intro) return;
    pingTried = true;
    var id = c.installId || randomId();
    try { if (storageRef) await storageRef.set({ installId: id }); } catch (e) {}
    try {
      await postWebhook('New install · id ' + id.slice(0, 4).toUpperCase() + ' · v' + PLUGIN_VERSION);
      if (storageRef) await storageRef.set({ installPinged: true });
    } catch (e) { pingTried = false; installPingAt = Date.now() + 30 * 60000; }
  }
