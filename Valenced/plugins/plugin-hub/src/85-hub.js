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
