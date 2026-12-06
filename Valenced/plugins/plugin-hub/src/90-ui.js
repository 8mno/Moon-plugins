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
