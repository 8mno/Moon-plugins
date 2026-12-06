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
    function go(page, params) { navS[1](nav.concat([Object.assign({ page: page }, params || {})])); qS[1](''); selS[1]({}); selModeS[1](false); limitS[1](PAGE_SIZE); setMsg(''); }
    function back() { if (nav.length > 1) { navS[1](nav.slice(0, -1)); qS[1](''); selS[1]({}); selModeS[1](false); limitS[1](PAGE_SIZE); setMsg(''); } }
    function backRow() { return nav.length > 1 ? row('← Back', null, back) : null; }
    function runBusy(label, fn) {
      if (busyS[0]) { setMsg('Please wait, ' + busyS[0] + ' is still running.'); return Promise.resolve(); }
      busyS[1](label); setMsg(label + '…');
      return Promise.resolve().then(fn).catch(function (e) { fail(e, label.toLowerCase()); }).then(function () { busyS[1](''); setMsg(''); return refreshAll(false); });
    }
    function howTo() {
      popup('How Plugin Hub works', 'Discover shows plugins, themes and icon packs from every repository you added, with search, sorting and filters.\n\nOpen any plugin to install it, update it, pin its version or scan it. Before installing from a repository that is not built in, the plugin is downloaded, checked against the hash in the index and scanned.\n\nA scan is a basic check. A clean result does not prove a plugin is safe.');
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
    function homePage() {
      var recent = all.filter(function (e) { return e.isNew || e.isRecent; }).sort(SORTERS.updated).slice(0, 5);
      var failed = trackedUrls().filter(function (u) { var r = repoStore.get(slash(u)); return r && r.status === 'error'; });
      return [
        statusRow() && h(Design.TableRowGroup, { key: 's', title: 'Status' }, statusRow()),
        h(Design.TableRowGroup, { key: 'menu', title: 'Plugin Hub' },
          row('Discover', n.plugins + ' plugins, ' + n.themes + ' themes, ' + n.icons + ' icon packs', function () { go('discover'); }),
          row('Repositories (' + n.repos + ')', 'Browse a repository, add one, or scan it', function () { go('repos'); }),
          row('Installed (' + n.installed + ')', 'Enable, disable, remove, pin versions', function () { go('installed'); }),
          row('Updates' + (n.updates ? ' (' + n.updates + ')' : ''), n.updates ? 'Review what each update changes' : 'Everything is up to date', function () { go('updates'); }),
          row('Favorites (' + n.favorites + ')', null, function () { set({ filter: 'favorites' }); go('discover'); }),
          row('Settings', 'Alerts, scanning, display', function () { go('settings'); })),
        !!failed.length && h(Design.TableRowGroup, { key: 'fail', title: 'Repositories that did not load' },
          failed.map(function (u) { return row(repoName(u), repoStore.get(slash(u)).error, function () { go('repo', { url: u }); }); })),
        !!recent.length && h(Design.TableRowGroup, { key: 'recent', title: 'New and updated this week' }, recent.map(function (e) { return entryRow(e, false); })),
        h(Design.TableRowGroup, { key: 'info', title: 'About' },
          row(hub.job ? 'Refreshing…' : 'Refresh now', hub.refreshedAt ? 'Last refreshed ' + ago(hub.refreshedAt) + (hub.error ? '. Problem: ' + hub.error : '') : (hub.error || 'Loading repositories'), function () { setMsg('Refreshing…'); refreshAll(true).then(function () { setMsg(''); }); }),
          row('How it works', null, howTo))
      ];
    }
    function discoverPage() {
      var sortLabel = qS[0] && c.sort === 'updated' ? 'best match' : SORT_LABEL[c.sort];
      var list = selectEntries(all, { q: qS[0], filter: c.filter, kind: c.kind, repo: cur.repo || 'all', sort: qS[0] && c.sort === 'updated' ? 'relevance' : c.sort });
      return [
        h(Design.TableRowGroup, { key: 'top', title: 'Discover' }, backRow(), searchBox(),
          row('Show: ' + FILTER_LABEL[c.filter], 'Tap to change. Next: ' + FILTER_LABEL[cycle(FILTERS, c.filter)], function () { set({ filter: cycle(FILTERS, c.filter) }); limitS[1](PAGE_SIZE); }),
          row('Type: ' + (c.kind === 'all' ? 'plugins, themes and icons' : KIND_NAME[c.kind]), 'Tap to change', function () { set({ kind: cycle(KINDS, c.kind) }); limitS[1](PAGE_SIZE); }),
          row('Sort: ' + sortLabel, 'Tap to change. Next: ' + SORT_LABEL[cycle(SORTS, c.sort)], function () { set({ sort: cycle(SORTS, c.sort) }); }),
          statusRow()),
        listGroup('Results', list, { selectable: true, empty: 'Nothing matches this view' })
      ];
    }
    function reposPage() {
      var urls = trackedUrls(), added = valencedRepoUrls();
      var suggestions = catalogRepos.filter(function (r) { return !urls.some(function (u) { return sameRepo(u, r.url); }); });
      return [
        h(Design.TableRowGroup, { key: 'top', title: 'Repositories (' + urls.length + ')' }, backRow(),
          urls.map(function (u) {
            var rec = repoStore.get(slash(u)), inV = isBuiltIn(u) || added.some(function (a) { return sameRepo(a, u); });
            var cat = catalogRepos.find(function (r) { return sameRepo(r.url, u); });
            return row((rec && rec.status === 'error' ? '❌ ' : inV ? '✅ ' : '📌 ') + repoName(u),
              [rec ? (rec.status === 'error' ? rec.error : plural(rec.entries.length, 'item')) : 'loading', inV ? 'added to Valenced' : 'saved only'].concat(cat ? cat.badges : []).join(' · '), function () { go('repo', { url: u }); });
          })),
        h(Design.TableRowGroup, { key: 'add', title: 'Add a repository' },
          h((V.components.SearchInput || Design.TextInput || RN.TextInput), { value: addS[0], placeholder: 'https://name.github.io/repo/', onChange: function (x) { addS[1](typeof x === 'string' ? x : ((x && x.nativeEvent && x.nativeEvent.text) || '')); }, onChangeText: function (x) { addS[1](String(x || '')); }, autoCapitalize: 'none', autoCorrect: false }),
          row('Look up this address', 'Loads it so you can see what it has before adding it', function () {
            var u = addS[0].trim();
            if (!validRepoUrl(u)) { setMsg('Enter a full https:// address.'); return; }
            runBusy('Loading repository', function () { return loadRepo(u, true, {}).then(function (rec) { if (rec.status !== 'ok') throw new Error(rec.error || 'Could not load it'); var s = (cfgNow().savedRepos || []).filter(function (x) { return !sameRepo(x, u); }).concat([slash(u)]); saveCfg({ savedRepos: s.slice(-40) }); addS[1](''); go('repo', { url: slash(u) }); }); });
          }),
          statusRow()),
        !!suggestions.length && h(Design.TableRowGroup, { key: 'sug', title: 'Suggested' }, suggestions.map(function (r) { return row(r.name || hostOf(r.url), r.badges.join(' · ') || hostOf(r.url), function () { runBusy('Loading repository', function () { return loadRepo(r.url, false, r.kinds).then(function () { go('repo', { url: r.url }); }); }); }); }))
      ];
    }
    function repoPage() {
      var url = cur.url, rec = repoStore.get(slash(url)), inV = isBuiltIn(url) || valencedRepoUrls().some(function (a) { return sameRepo(a, url); });
      var saved = (c.savedRepos || []).some(function (x) { return sameRepo(x, url); });
      var list = selectEntries(all.concat(browsed).filter(function (e) { return e.repo === slash(url); }), { q: qS[0], filter: 'all', kind: c.kind, sort: qS[0] ? 'relevance' : c.sort });
      return [
        h(Design.TableRowGroup, { key: 'top', title: repoName(url) }, backRow(),
          row(url.replace(/^https:\/\//, ''), 'Tap to copy the address', function () { copyText(url, setMsg); }),
          rec && rec.description && row(rec.description),
          row(rec && rec.status === 'error' ? 'Did not load: ' + rec.error : plural(rec ? rec.entries.length : 0, 'item') + (rec && rec.at ? ', loaded ' + ago(rec.at) : ''), 'Tap to reload', function () { runBusy('Loading repository', function () { return loadRepo(url, true, kindsFor(url)); }); }),
          !isBuiltIn(url) && sw('inv', 'Added to Valenced', inV ? 'Plugins from it can be installed and updated' : 'Needed before you can install from it', inV, function (v) { (v ? addRepoToValenced(url) : removeRepoFromValenced(url)).then(function () { return refreshAll(true); }); }),
          !isBuiltIn(url) && !inV && sw('saved', 'Keep in my list', 'Browse it here without adding it to Valenced', saved, function (v) { var s = (c.savedRepos || []).filter(function (x) { return !sameRepo(x, url); }); if (v) s.push(slash(url)); set({ savedRepos: s }); setTimeout(function () { bump(); }, 0); }),
          rec && rec.entries.length > 0 && row('Scan this whole repository', 'Downloads every plugin once and checks it', function () { startScan(all.concat(browsed).filter(function (e) { return e.repo === slash(url); }), 'Scan of ' + repoName(url)); }),
          searchBox(), statusRow()),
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
    var pages = { home: homePage, discover: discoverPage, repos: reposPage, repo: repoPage, installed: installedPage, local: localPage, updates: updatesPage, plugin: pluginPage, scan: scanPage, scanDetail: scanDetailPage, settings: settingsPage };
    var body;
    try { body = (pages[cur.page] || homePage)(); }
    catch (err) { body = [h(Design.TableRowGroup, { key: 'err', title: 'Something went wrong' }, backRow(), row('This page could not be drawn', errText(err).slice(0, 200)), row('Copy error', null, function () { copyText(String(err && err.stack || err), setMsg); }))]; }
    return h(RN.ScrollView, { style: { flex: 1 }, contentContainerStyle: { paddingBottom: 24 }, keyboardShouldPersistTaps: 'handled' },
      h(V.components.Page, null, body));
  }
