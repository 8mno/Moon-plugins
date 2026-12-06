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
