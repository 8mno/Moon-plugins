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
