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
