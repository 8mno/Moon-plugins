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
