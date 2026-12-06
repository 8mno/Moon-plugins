  // ---------- talking to Valenced: state, install, update, remove, enable, pin ----------
  var availableUpdates = new Map();   // id -> { id, installed, available, channel, repo }
  var blockedUpdates = new Map();     // id -> { repo, text }
  var pendingReload = new Set();
  var updatesCheckedAt = 0;
  var installedScripts = new Map();   // id -> installed script text, for comparing an update with what runs now

  function repoList() { return callNative('valenced.plugins.repos.list').then(function (l) { return l || []; }); }
  function planTarget(id, repo, target) { var t = { repo: repo }; if (target) Object.assign(t, target); var o = {}; o[id] = t; return { targets: o }; }
  function warningMessages(plan) {
    return ((plan && plan.warnings) || []).filter(function (w) { return !w || w.type !== 'upToDate'; })
      .map(function (w) { return typeof w === 'string' ? w : w && w.message; }).filter(Boolean);
  }
  function versionText(v) {
    if (typeof v === 'string') return v;
    if (isObj(v) && Array.isArray(v.nums)) return v.nums.join('.') + (v.pre ? '-' + v.pre : '');
    try { return V.plugins.utils.formatVersion(v); } catch (e) { return String(v); }
  }

  // -> { repos, installed: Map(id -> {version, repo, enabled, held, name, hasSettings}), discord }
  function readState() {
    return usesEnvelope().then(function (envelope) {
      return Promise.all([
        repoList(), callNative('valenced.plugins.list'), callNative('valenced.plugins.states.read'),
        envelope ? callNative('valenced.plugins.states.getSlots').catch(function () { return null; }) : null
      ]).then(function (r) {
        var repos = r[0], plugins = r[1] || [], saved = r[2], slots = r[3];
        var enabled = envelope ? (isObj(saved) && slots && isObj(saved[slots.active]) ? saved[slots.active] : {}) : ((saved && saved.states) || {});
        var installed = new Map(), discord = '';
        plugins.forEach(function (p) {
          if (!p || !p.manifest) return;
          if (p.manifest.id === 'discord') discord = versionText(p.manifest.version);
          if (p.internal) return;
          var src = p.source || null;
          installedScripts.set(p.manifest.id, typeof p.script === 'string' ? p.script : '');
          installed.set(p.manifest.id, {
            id: p.manifest.id, name: str(p.manifest.name, 80) || p.manifest.id, version: versionText(p.manifest.version), repo: src && src.repo ? src.repo : null,
            channel: src && src.channel ? src.channel : 'latest', held: !!(src && src.held), enabled: !!(enabled[p.manifest.id] && enabled[p.manifest.id].enabled),
            hasSettings: typeof p.script === 'string' && p.script.indexOf('SettingsComponent') >= 0
          });
        });
        return { repos: repos, installed: installed, enabled: enabled, discord: discord };
      });
    });
  }

  // asks Valenced which installed plugins have a newer version in the repositories added to it
  function refreshUpdates(repoUrls) {
    return repoList().then(function (added) {
      var active = repoUrls.filter(function (u) { return added.some(function (a) { return !a.internal && a.enabled && sameRepo(a.url, u); }); });
      var chunks = [];
      for (var i = 0; i < active.length; i += 4) chunks.push(active.slice(i, i + 4));
      // Valenced plans updates from its own cached copy of each index, so refresh that first
      return chunks.reduce(function (p, group) {
        return p.then(function () { return Promise.all(group.map(function (u) { return callNative('valenced.plugins.repos.refresh', [u]).catch(function () {}); })); });
      }, Promise.resolve()).then(function () { return usesEnvelope(); }).then(function (envelope) {
        var found = [], blockedNow = new Map(), checked = new Set();
        if (envelope) {
          return callNative('valenced.plugins.listUpdates').then(function (updates) {
            return callNative('valenced.plugins.list').then(function (plugins) {
              var names = new Map((plugins || []).map(function (p) { return [p.manifest.id, p.manifest.name]; }));
              active.forEach(function (u) {
                checked.add(u);
                (updates || []).forEach(function (up) {
                  if (!sameRepo(up.repo || '', u)) return;
                  if (up.blocker) blockedNow.set(up.id, { repo: u, text: describeIssue(up.blocker, names) });
                  else found.push(Object.assign({}, up, { repo: u }));
                });
              });
            });
          }).catch(function () {}).then(function () { return { found: found, blockedNow: blockedNow, checked: checked, active: active }; });
        }
        return Promise.all(active.map(function (u) {
          return callNative('valenced.plugins.repos.listUpdates', [u]).then(function (list) { (list || []).forEach(function (up) { found.push(Object.assign({}, up, { repo: u })); }); checked.add(u); }).catch(function () {});
        })).then(function () { return { found: found, blockedNow: blockedNow, checked: checked, active: active }; });
      });
    }).then(function (r) {
      availableUpdates.forEach(function (info, id) { if (r.checked.has(info.repo) || !repoUrls.some(function (u) { return sameRepo(u, info.repo); })) availableUpdates.delete(id); });
      blockedUpdates.forEach(function (info, id) { if (r.checked.has(info.repo) || !repoUrls.some(function (u) { return sameRepo(u, info.repo); })) blockedUpdates.delete(id); });
      r.blockedNow.forEach(function (v, k) { blockedUpdates.set(k, v); });
      r.found.forEach(function (info) { availableUpdates.set(info.id, info); });
      updatesCheckedAt = Date.now();
      return r;
    });
  }
  function describeIssue(issue, names) {
    var nameOf = function (id) { return names.get(id) || id; };
    switch (issue.type) {
      case 'breaks': return 'Breaks ' + nameOf(issue.dependent) + ', which needs ' + nameOf(issue.id) + ' ' + issue.range + '.' + (issue.fixedBy ? ' Select its update to fix this.' : '');
      case 'conflict': return nameOf(issue.dependent) + ' v' + issue.dependentVersion + ' needs ' + nameOf(issue.id) + ' ' + issue.range + ', but gets v' + issue.version + '.';
      case 'unresolved': return 'No version of ' + nameOf(issue.id) + ' matching ' + issue.range + ' is available' + (issue.reason === 'held' ? ' (its updates are paused)' : '');
      case 'held': return 'Updates are paused at v' + issue.version + '.';
      case 'downgrade': return 'Would go from v' + issue.from + ' down to v' + issue.to + '.';
      default: return issue.version ? 'Version ' + issue.version + ' is not available' : 'Not available from its repository';
    }
  }

  // ---------- repositories ----------
  var repoWrites = Promise.resolve();
  function writeRepos(url, enabled, remove) {
    return repoList().then(function (list) {
      var next = list.filter(function (r) { return !r.internal; }).map(function (r) { return { url: r.url, enabled: sameRepo(r.url, url) ? enabled : r.enabled }; });
      if (remove) next = next.filter(function (r) { return !sameRepo(r.url, url); });
      else if (!next.some(function (r) { return sameRepo(r.url, url); })) next.push({ url: url, enabled: enabled });
      return callNative('valenced.plugins.repos.set', [next]);
    }).then(function () { return remove ? null : callNative('valenced.plugins.repos.refresh', [url]).catch(function () {}); });
  }
  function putRepo(url, enabled, remove) {
    var job = repoWrites.then(function () { return writeRepos(url, enabled, remove); });
    repoWrites = job.catch(function () {});
    return job;
  }
  function isBuiltIn(url) { return sameRepo(url, BUILT_IN_URL); }
  var UNOFFICIAL = 'Repositories and plugins listed here are made by the community, not by Valenced or Discord. A plugin runs inside this app and can reach your account. Only add sources you trust.';
  function addRepoToValenced(url) {
    var go = isBuiltIn(url) ? Promise.resolve(true) : confirm('Add unofficial repository?', 'Adding: ' + hostOf(url) + '\n\n' + UNOFFICIAL, 'I understand', 'destructive');
    return go.then(function (ok) { if (!ok) return false; return putRepo(slash(url), true).then(function () { tap(); return true; }); })
      .catch(function (e) { fail(e, 'add the repository'); return false; });
  }
  function removeRepoFromValenced(url) {
    return confirm('Remove repository?', 'Plugins you already installed from ' + hostOf(url) + ' stay installed, but they will no longer get updates from it.', 'Remove', 'destructive')
      .then(function (ok) { if (!ok) return false; return putRepo(slash(url), false, true).then(function () { tap(); return true; }); })
      .catch(function (e) { fail(e, 'remove the repository'); return false; });
  }

  // ---------- errors ----------
  var problemLog = [];
  function logProblem(action, text) {
    if (problemLog.some(function (p) { return p.action === action && p.text === text && Date.now() - p.at < 600000; })) return;
    problemLog.unshift({ at: Date.now(), action: action, text: text });
    if (problemLog.length > 30) problemLog.pop();
  }
  function fail(e, action, info) {
    var text = errText(e).split('\n')[0];
    problemLog.unshift({ at: Date.now(), action: action || '', text: text });
    if (problemLog.length > 30) problemLog.pop();
    var details = ['Action: ' + (action || 'unknown'), 'Error: ' + errText(e)].concat(info || []).join('\n');
    popup(action ? 'Couldn’t ' + action : 'Plugin Hub', text, [
      { text: 'OK', style: 'cancel' }, { text: 'Copy details', onPress: function () { copyText(details); } }]);
  }

  // ---------- reload bookkeeping ----------
  function askReload(text) {
    popup('Reload required', text, [{ text: 'Reload', onPress: function () { callNative('valenced.app.reload').catch(function () {}); } }, { text: 'Later', style: 'cancel' }]);
  }
  function trackReload(items) {
    if (!items.length) return Promise.resolve([]);
    return readState().catch(function () { return null; }).then(function (st) {
      var flagged = items.filter(function (i) { return st && st.enabled[i.id] && st.enabled[i.id].pendingReload; });
      flagged.forEach(function (i) { pendingReload.add(i.id); });
      return flagged;
    });
  }
  function askReloadFor(flagged) {
    if (flagged.length) askReload(flagged.map(function (i) { return i.name; }).join(', ') + (flagged.length === 1 ? ' needs' : ' need') + ' a reload to apply.');
  }

  // ---------- enable / disable ----------
  function writeEnabled(id, on) {
    return callNative('valenced.plugins.setEnabled', [id, on, on]).then(function (res) {
      if (res && res.code) {
        var msg = (res.problems || []).map(function (p) { return p.id + ' (' + p.required + ')'; }).join(', ') || res.code;
        throw Object.assign(new Error(msg), { code: res.code, details: { problems: res.problems } });
      }
    });
  }
  function setEnabled(id, on) {
    return writeEnabled(id, on).catch(function (e) {
      var disabled = on ? ((e && e.details && e.details.problems) || []).filter(function (p) { return p.installed && !p.enabled; }) : [];
      if (!disabled.length) throw e;
      return disabled.reduce(function (p, d) { return p.then(function () { return callNative('valenced.plugins.setEnabled', [d.id, true, false]); }); }, Promise.resolve()).then(function () { return writeEnabled(id, on); });
    });
  }
  // plugins that depend on each other can refuse to go first, so what failed is tried again once the rest is done
  function toggleMany(ids, on, nameOf) {
    var done = [], waiting = ids.slice(), lastError = null, pass = 0;
    nameOf = nameOf || function (id) { return id; };
    function round() {
      if (pass++ >= 3 || !waiting.length) return Promise.resolve();
      var failed = [];
      return waiting.reduce(function (p, id) {
        return p.then(function () { return setEnabled(id, on).then(function () { done.push(id); }, function (e) { failed.push(id); lastError = e; }); });
      }, Promise.resolve()).then(function () {
        if (failed.length === waiting.length) return;
        waiting = failed; return round();
      });
    }
    return round().then(function () {
      var failed = ids.filter(function (id) { return done.indexOf(id) < 0; });
      var after = done.length ? trackReload(done.map(function (id) { return { id: id, name: nameOf(id) }; })) : Promise.resolve([]);
      return after.then(function (flagged) {
        if (done.length) { tap(); if (on) askReloadFor(flagged); }
        if (lastError && failed.length) fail(lastError, (on ? 'enable' : 'disable') + ' plugins', ['Changed ' + done.length + ' of ' + ids.length, 'Failed: ' + failed.map(nameOf).join(', ')]);
        return done;
      });
    });
  }
  function toggle(id, on, name) {
    return setEnabled(id, on).then(function () { tap(); return trackReload([{ id: id, name: name || id }]); }).then(function (f) { if (on) askReloadFor(f); return true; }, function (e) { fail(e, (on ? 'enable ' : 'disable ') + (name || id)); return false; });
  }
  function setHeld(id, held) { return callNative('valenced.plugins.setHeld', [id, held]).then(function (r) { tap(); return r; }); }

  // ---------- install ----------
  function enableInstalled(items) {
    if (!items.length) return Promise.resolve();
    return readState().catch(function () { return null; }).then(function (st) {
      var failed = [];
      return items.filter(function (i) { return !(st && st.enabled[i.id] && st.enabled[i.id].enabled); }).reduce(function (p, i) {
        return p.then(function () { return setEnabled(i.id, true).catch(function (e) { failed.push({ name: i.name, error: e }); }); });
      }, Promise.resolve()).then(function () {
        if (failed.length) fail(failed[0].error, failed.length === 1 ? 'enable ' + failed[0].name : 'enable ' + failed.length + ' plugins');
      });
    });
  }
  function ensureRepoAdded(url) {
    return repoList().then(function (list) {
      var known = list.find(function (r) { return sameRepo(r.url, url); });
      if (known && known.enabled) return known;
      if (isBuiltIn(url)) return putRepo(url, true).then(repoList).then(function (l2) { return l2.find(function (r) { return sameRepo(r.url, url); }); });
      return null;
    });
  }
  // ref: undefined (latest of its channel) | { channel } | { version }
  function installEntry(entry, ref) {
    return ensureRepoAdded(entry.repo).then(function (known) {
      if (!known || !known.enabled) { popup('Add the repository first', 'Add ' + entry.repoName + ' to Valenced, then install ' + entry.name + '.'); return false; }
      return usesEnvelope().then(function (envelope) {
        var target = ref && ref.version ? { version: ref.version } : ref && ref.channel ? { channel: ref.channel } : undefined;
        return callNative('valenced.plugins.planInstall', envelope ? [entry.id, planTarget(entry.id, known.url, target)] : [entry.id, null, null, [known.url]]).then(function (plan) {
          var others = plan.actions.filter(function (a) { return a.id !== entry.id; }).map(function (a) { return a.id + ' ' + a.version; });
          var mine = plan.actions.find(function (a) { return a.id === entry.id; });
          var lines = [entry.name + ' ' + (mine ? mine.version : entry.version) + '\nFrom ' + entry.repoName];
          if (others.length) lines.push('Also installs: ' + others.join(', '));
          var warnings = warningMessages(plan);
          if (warnings.length) lines.push(warnings.join('\n'));
          if (ref && ref.version) lines.push('Updates will be paused to stay on this version.');
          return warnOverlap([entry]).then(function (ok) { return ok && vetBeforeInstall([entry], ref); }).then(function (ok) {
            if (!ok) return false;
            return confirm('Install plugin?', lines.join('\n\n'), 'Install').then(function (yes) {
              if (!yes) return false;
              return callNative('valenced.plugins.install', [plan]).then(function () { return enableInstalled([{ id: entry.id, name: entry.name }]); }).then(function () {
                tap();
                return trackReload(plan.actions.map(function (a) { return { id: a.id, name: a.id === entry.id ? entry.name : a.id }; }));
              }).then(function (f) { askReloadFor(f); return true; });
            });
          });
        });
      });
    }).catch(function (e) { fail(e, 'install ' + entry.name, [entry.id + '@' + entry.version, 'Repository: ' + entry.repo]); return false; });
  }
  // the same plugin in several repositories: say which copy is about to be installed
  function warnOverlap(entries) {
    var c = cfgNow();
    if (!c.warnDuplicates) return Promise.resolve(true);
    var lines = [];
    entries.forEach(function (e) {
      if (e.copies > 1 && e.dup && e.dup.indexOf('newer on') === 0) lines.push(e.name + ': a newer copy is in ' + e.newestRepo + '.');
      if (e.lookalike) lines.push(e.name + ': another plugin with the same name but a different id exists in ' + e.lookalike.repoName + '. Make sure this is the one you want.');
    });
    if (!lines.length) return Promise.resolve(true);
    return confirm('Check the source', lines.join('\n'), 'Install this one anyway');
  }

  function installMany(entries) {
    var done = [];
    return repoList().then(function (list) {
      var enabledRepos = list.filter(function (r) { return r.enabled; }).map(function (r) { return slash(r.url); });
      var toAdd = entries.map(function (e) { return e.repo; }).filter(function (u, i, a) { return a.indexOf(u) === i && enabledRepos.indexOf(slash(u)) < 0; });
      var unofficial = toAdd.filter(function (u) { return !isBuiltIn(u); });
      return (unofficial.length ? confirm('Add unofficial repositories?', 'Adding: ' + unofficial.map(hostOf).join(', ') + '\n\n' + UNOFFICIAL, 'I understand', 'destructive') : Promise.resolve(true)).then(function (ok) {
        if (!ok) return false;
        return toAdd.reduce(function (p, u) { return p.then(function () { return putRepo(u, true); }); }, Promise.resolve()).then(repoList).then(function (repos) {
          var urlOf = function (u) { var r = repos.find(function (x) { return sameRepo(x.url, u); }); return r ? r.url : u; };
          return usesEnvelope().then(function (envelope) {
            var planned = [], plans = [], skipped = [];
            return entries.reduce(function (p, e) {
              return p.then(function () {
                var repo = urlOf(e.repo);
                return callNative('valenced.plugins.planInstall', envelope ? [e.id, planTarget(e.id, repo)] : [e.id, null, null, [repo]]).then(function (plan) { plans.push(plan); planned.push(e); }, function (err) { skipped.push(e.name + ': ' + errText(err).split('\n')[0]); });
              });
            }, Promise.resolve()).then(function () {
              if (!plans.length) { fail(new Error(skipped.join('\n') || 'Nothing to install'), 'install plugins'); return false; }
              return warnOverlap(planned).then(function (ok2) { return ok2 && vetBeforeInstall(planned); }).then(function (ok3) {
                if (!ok3) return false;
                var extras = [];
                plans.forEach(function (pl) { pl.actions.forEach(function (a) { if (!planned.some(function (x) { return x.id === a.id; }) && extras.indexOf(a.id) < 0) extras.push(a.id); }); });
                var more = [];
                if (skipped.length) more.push('Skipped:\n' + skipped.join('\n'));
                if (extras.length) more.push('Also installs: ' + extras.join(', '));
                more.push('Install ' + plural(planned.length, 'plugin') + '?');
                return confirm('Before installing', more.join('\n\n'), 'Install').then(function (yes) {
                  if (!yes) return false;
                  var handled = {};
                  return plans.reduce(function (p, plan, i) {
                    return p.then(function () {
                      if (!handled[planned[i].id]) return callNative('valenced.plugins.install', [plan]).then(function () { plan.actions.forEach(function (a) { handled[a.id] = true; }); });
                    }).then(function () { done.push(planned[i].id); });
                  }, Promise.resolve()).then(function () {
                    return enableInstalled(done.map(function (id) { return { id: id, name: nameFor(entries, id) }; }));
                  }).then(function () { tap(); return trackReload(Object.keys(handled).map(function (id) { return { id: id, name: nameFor(entries, id) }; })); }).then(function (f) { askReloadFor(f); return true; });
                });
              });
            });
          });
        });
      });
    }).catch(function (e) {
      var finished = done.map(function (id) { return { id: id, name: nameFor(entries, id) }; });
      return enableInstalled(finished).then(function () { return trackReload(finished); }).then(function () {
        fail(e, 'install plugins', ['Installed ' + done.length + ' of ' + entries.length]); return false;
      });
    });
  }
  function nameFor(entries, id) { var e = entries.find(function (x) { return x.id === id; }); return e ? e.name : id; }

  // ---------- update / uninstall ----------
  function updatePlugins(items) {
    // items: [{ id, name, installed, available, channel, repo }]
    var done = [], before = null;
    return usesEnvelope().then(function (envelope) {
      var plans = [];
      return items.reduce(function (p, it) {
        return p.then(function () { return callNative('valenced.plugins.planInstall', envelope ? [it.id, { skipMissingOptionals: true }] : [it.id, null, it.channel, null]).then(function (pl) { plans.push(pl); }); });
      }, Promise.resolve()).then(function () {
        var lines = items.map(function (i) { return i.name + ' ' + i.installed + ' → ' + i.available; });
        var warnings = [];
        plans.forEach(function (pl) { warnings = warnings.concat(warningMessages(pl)); });
        if (warnings.length) lines.push(warnings.join('\n'));
        return vetUpdates(items).then(function (ok) {
          if (!ok) return false;
          return confirm(items.length === 1 ? 'Update plugin?' : 'Update ' + items.length + ' plugins?', lines.join('\n'), 'Update').then(function (yes) {
            if (!yes) return false;
            return readState().catch(function () { return null; }).then(function (st) {
              before = st;
              return plans.reduce(function (p, plan, i) {
                return p.then(function () { return callNative('valenced.plugins.install', [plan]); }).then(function () { pendingReload.add(items[i].id); done.push(items[i]); });
              }, Promise.resolve());
            }).then(function () { tap(); return trackReload(done); }).then(function (flagged) {
              var running = done.filter(function (i) { return before && before.enabled[i.id] && before.enabled[i.id].enabled && !flagged.some(function (f) { return f.id === i.id; }); });
              askReloadFor(flagged.concat(running));
              done.forEach(function (i) { availableUpdates.delete(i.id); });
              return true;
            });
          });
        });
      });
    }).catch(function (e) { fail(e, 'update', ['Updated ' + done.length + ' of ' + items.length]); return false; });
  }
  function uninstallPlugins(items) {
    var done = [];
    var names = items.map(function (i) { return i.name; }).join(', ');
    return confirm(items.length === 1 ? 'Uninstall plugin?' : 'Uninstall ' + items.length + ' plugins?', names + ' and all of ' + (items.length === 1 ? 'its' : 'their') + ' data will be removed. This cannot be undone.', 'Uninstall', 'destructive').then(function (ok) {
      if (!ok) return false;
      return items.reduce(function (p, i) { return p.then(function () { return callNative('valenced.plugins.setEnabled', [i.id, false, false]).catch(function () {}); }); }, Promise.resolve())
        .then(function () { return trackReload(items); })
        .then(function () { return items.reduce(function (p, i) { return p.then(function () { return callNative('valenced.plugins.uninstall', [i.id]); }).then(function () { done.push(i.id); installedScripts.delete(i.id); }); }, Promise.resolve()); })
        .then(function () { tap(); return true; });
    }).catch(function (e) { fail(e, 'uninstall', ['Removed ' + done.length + ' of ' + items.length]); return false; });
  }
  function openPluginSettings(id, name) {
    try {
      var nav = V.discord.modules.main_tabs_v2.RootNavigationRef.getRootNavigationRef();
      if (!nav.isReady()) return;
      nav.navigate(id);
      setTimeout(function () {
        var route = nav.getCurrentRoute && nav.getCurrentRoute();
        if (route && route.name !== id) askReload((name || 'This plugin') + '’s settings open once it is running, a reload starts it.');
      }, 400);
    } catch (e) {}
  }
