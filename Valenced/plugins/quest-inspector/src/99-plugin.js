  // ---------- plugin ----------
  // Test hook: only exists when a test sets globalThis.__QI_TEST__ before loading the script.
  if (typeof globalThis !== 'undefined' && globalThis.__QI_TEST__) {
    exports.__test = {
      parseRegions: parseRegions, inferRegion: inferRegion, access: access, rateLimited: rateLimited, guessLanguage: guessLanguage,
      groupQuests: groupQuests, reportJson: reportJson, sendReport: sendReport, countInstall: countInstall, readInstallCount: readInstallCount, installsOn: installsOn, setStorage: function (cache) { storageRef = { cache: cache, set: function (p) { Object.assign(cache, p); return Promise.resolve(); } }; }, webhookOn: webhookOn, nextReportNo: nextReportNo, isCaptcha: isCaptcha, trimQuest: trimQuest, newestIds: newestIds, loadSnapshot: loadSnapshot,
      snapshotState: function () { return { at: snapshotAt, q: selfQuests, x: selfExcluded, selfAt: selfAt }; }, cname: cname, flag: flag, describe: describe, redact: redact, bar: bar, timeLeft: timeLeft, regionLabel: regionLabel,
      withTimeout: withTimeout,
      state: function () { return { backoffUntil: backoffUntil, backoffLevel: backoffLevel }; },
      reset: function () { backoffUntil = 0; backoffLevel = 0; lastLimitAt = 0; },
      setRegions: function (m) { regionMap = m; replacedBy = {}; },
      setUser: function (codes) { userRegion = { codes: codes, n: codes.length, from: 'ip', guess: [] }; },
      setLearned: function (m) { learnedMap = m; }, applyStatusUpdate: applyStatusUpdate,
      setQuests: function (q, x) { selfQuests = q; selfExcluded = x || []; selfAt = Date.now(); },
      pushState: function () { return { hooked: pushHooked, seen: pushSeen, blockedUntil: questBlockedUntil }; },
      setBlocked: function (t) { questBlockedUntil = t; }, unify: unify, applyView: applyView, healthItems: healthItems,
      liveUsable: liveUsable, trailingText: trailingText,
      claimOne: claimOne, enrollOne: enrollOne, claimList: claimList, acceptList: acceptList
    };
  }
  exports.default = plugin({
    jsonStorage: { load: true, default: DEFAULTS },
    start: function (ctx) {
      var cleanup = ctx.cleanup;
      storageRef = ctx.jsonStorage;
      // Enabling the plugin without restarting the app counts as a late start. We used to stop here and make
      // Valenced ask for a reload before anything ran, which meant auto-claim/auto-accept (and everything else)
      // stayed off until the user did that manually. Nothing below depends on init-time module state - the
      // Discord API access is all resolved lazily, the HTTP/gateway patches apply whenever they're installed - so
      // a late start can safely run the background loop right away. Still tell Valenced a reload would be welcome,
      // in case it wants to show its own notice about it, but don't block on it.
      if (ctx.plugin.startedLate) { try { ctx.plugin.requireReload(); } catch (e) {} }

      // Discord's Quests screen can be left showing an old (empty) answer after the connection changes.
      // When it shows no quests but our own fresh copy has some, ask Discord to reload its list (at most every 30 s).
      var lastKick = 0;
      function kickIfStale(res) {
        try {
          if (!isObj(res) || (Array.isArray(res.quests) && res.quests.length) || !selfQuests.length || Date.now() - lastKick < 30000) return;
          lastKick = Date.now();
          var m = enrollModule();
          if (m) setTimeout(function () { try { Promise.resolve(m.fetchCurrentQuests()).catch(function () {}); } catch (e) {} }, 0);
        } catch (e) { /* never break the screen */ }
      }

      // Discord pushes quest changes over the gateway as they happen; apply them straight to our cache instead
      // of waiting for the next poll. This is additive only: a brand new quest still needs a real GET, so polling
      // keeps running underneath as the safety net (and the only thing that notices a quest appearing or vanishing).
      try {
        if (typeof flux.onFluxEventDispatched === 'function') {
          cleanup(flux.onFluxEventDispatched('QUESTS_USER_STATUS_UPDATE', function (payload) {
            try { applyStatusUpdate(payload && payload.user_status); } catch (e) {}
            return payload;
          }));
          cleanup(flux.onFluxEventDispatched('QUESTS_USER_COMPLETION_UPDATE', function (payload) {
            try { var t = Date.parse(payload && payload.quest_enrollment_blocked_until); if (Number.isFinite(t)) questBlockedUntil = t; } catch (e) {}
            return payload;
          }));
          pushHooked = true;
        }
      } catch (e) { pushHooked = false; }

      // observe Discord's quest hooks; optionally merge hidden quests into the native list
      cleanup(finders.getModules(
        finders.filters.withProps('useFilteredQuests', 'useClaimedQuests'),
        function (mod) {
          ['useFilteredQuests', 'useClaimedQuests'].forEach(function (name) {
            cleanup(V.patcher.instead(mod, name, function (args, orig) {
              var res = Reflect.apply(orig, this, args);
              lastHook[name] = res; lastHookAt = Date.now();
              if (name === 'useFilteredQuests') kickIfStale(res);
              if (name === 'useFilteredQuests' && cfgNow().showHidden) {
                try { return mergeHidden(res); } catch (e) { ctx.plugin.reportError(e); }
              }
              return res;
            }));
          });
        },
        { max: Infinity }
      ));

      // Watch accept requests (read-only: the original call always runs unchanged and its result is returned as is)
      var httpPatched = false;
      function patchHttp() {
        if (httpPatched) return;
        try {
          var http = httpModule();
          if (!http) return;
          httpPatched = true;
          cleanup(V.patcher.instead(http, 'post', function (args, orig) {
            var p = Reflect.apply(orig, this, args);
            try {
              var o = args[0];
              var m = isObj(o) && typeof o.url === 'string' ? /\/quests\/(\d{5,25})\/enroll\b/.exec(o.url) : null;
              if (m) {
                var id = m[1], src = viaPlugin > 0 ? 'plugin' : 'Discord', sent = bodyPreview(o.body);
                Promise.resolve(p).then(function (r) {
                  recordEnroll(id, true, 'HTTP ' + (isObj(r) && r.status ? r.status : 'ok') + ' ' + bodyPreview(isObj(r) ? r.body : ''), src, sent);
                }, function (e) { recordEnroll(id, false, errText(e), src, sent); markRefused(id, e); });
              }
            } catch (e) { /* never let logging break a request */ }
            return p;
          }));
        } catch (e) { ctx.plugin.reportError(e); }
      }
      patchHttp();

      // new-quest alerts
      var seenMemo = null, startedAt = Date.now();
      function check() {
        try {
          if (RN.AppState.currentState !== 'active') return;
          var c = cfgNow();
          // the first pass only records what already exists, so wait until our own full list is in
          // (or two minutes have passed), or every already-hidden quest would be announced as new
          if (!c.seeded && !selfAt && Date.now() - startedAt < 120000) return;
          var quests = unify(collect());
          if (quests.length === 0) return;
          if (!seenMemo) seenMemo = new Set(c.seen);
          var fresh = quests.filter(function (x) { return !seenMemo.has(x.id); });
          if (fresh.length === 0) return;
          fresh.forEach(function (x) { seenMemo.add(x.id); });
          // Tracking which ids are new runs regardless of the toast switch below, because the native-store
          // kick that follows must not depend on it - "Alert me about new quests" is only about the toast.
          if (c.seeded) {
            if (c.alertNew) {
              var shown = 0;
              fresh.forEach(function (d) {
                if (['expired', 'claimed', 'completed'].indexOf(d.status) >= 0) return;
                var rl = regionLabel(d.id);
                if (shown++ < 3) toast('QI_NEW_' + d.id, (d.hidden ? 'New hidden quest: ' : 'New quest: ') + (d.known ? d.name : 'no details yet') + (d.reward ? ' (' + d.reward + ')' : '') + (rl ? ' ' + rl : ''));
              });
              if (shown > 3) toast('QI_NEW_MORE', '+' + (shown - 3) + ' more new quests');
            }
            // A quest id that never existed before just turned up in our own copy (fetchSelf's background
            // poll): nudge Discord's own store too, not only ours, so its native Quests screen - and
            // anything tied to it, like its own quest badge/counter - picks the new quest up right away
            // instead of only once the user happens to open that screen by hand.
            var m = enrollModule();
            if (m) setTimeout(function () { try { Promise.resolve(m.fetchCurrentQuests()).catch(function () {}); } catch (e) {} }, 0);
          }
          ctx.jsonStorage.set({ seeded: true, seen: Array.from(seenMemo).slice(-500) }).catch(function () {});
        } catch (e) { ctx.plugin.reportError(e); }
      }
      var remMemo = null;
      function remind() {
        try {
          if (RN.AppState.currentState !== 'active') return;
          var c = cfgNow();
          if (!c.remind) return;
          if (!remMemo) remMemo = new Set(c.reminded);
          var changed = false;
          unify(collect()).forEach(function (x) {
            if (x.status === 'enrolled' && Number.isFinite(x.expMs)) {
              var left = x.expMs - Date.now();
              if (left > 0 && left <= 24 * 3600000) {
                var tier = left <= 3 * 3600000 ? '3' : '24', key = x.id + ':' + tier;
                if (!remMemo.has(key)) {
                  remMemo.add(key); remMemo.add(x.id + ':24'); changed = true;
                  toast('QI_EXP_' + key, (x.known ? x.name : 'A quest') + ' expires in ' + timeLeft(x.expMs).replace(' left', '') + (Number.isFinite(x.progress) ? ' (' + x.progress + '% done)' : ''), false, 'clock');
                }
              }
            }
            // The reward's own, separate deadline (claimMs): if autoClaim is off, stuck in a backoff/cooldown,
            // or has already used up its retry attempts for this quest, a finished reward can otherwise expire
            // unclaimed with no warning at all.
            if (x.claimable && Number.isFinite(x.claimMs)) {
              var leftC = x.claimMs - Date.now();
              if (leftC > 0 && leftC <= 24 * 3600000) {
                var tierC = leftC <= 3 * 3600000 ? 'c3' : 'c24', keyC = x.id + ':' + tierC;
                if (!remMemo.has(keyC)) {
                  remMemo.add(keyC); remMemo.add(x.id + ':c24'); changed = true;
                  toast('QI_CLAIMEXP_' + keyC, (x.known ? x.name : 'A quest') + '’s reward can still be claimed for ' + timeLeft(x.claimMs).replace(' left', '') + ' — claim it before it expires' + (x.reward ? ' (' + x.reward + ')' : ''), true, 'clock');
                }
              }
            }
          });
          if (changed) ctx.jsonStorage.set({ reminded: Array.from(remMemo).slice(-300) }).catch(function () {});
        } catch (e) { ctx.plugin.reportError(e); }
      }
      var timer = null;
      Promise.resolve(ctx.jsonStorage.get()).catch(function () {}).then(function () {
        var cs = cfgNow();
        if (isObj(cs.regions) && Object.keys(cs.regions).length) setRegions(cs.regions, Number(cs.regionsAt) || 0);
        if (isObj(cs.meta) && Object.keys(cs.meta).length) setMeta(cs.meta, Number(cs.metaAt) || 0);
        if (isObj(cs.gone)) Object.keys(cs.gone).forEach(function (k) { if (/^\d{5,25}$/.test(k) && typeof cs.gone[k] === 'number' && cs.gone[k] > (Number(cs.goneClearedAt) || 0)) goneMap[k] = cs.gone[k]; });
        if (isObj(cs.locked)) Object.keys(cs.locked).forEach(function (k) { if (/^\d{5,25}$/.test(k) && typeof cs.locked[k] === 'number' && cs.locked[k] > (Number(cs.lockedClearedAt) || 0)) lockedMap[k] = cs.locked[k]; });
        if (isObj(cs.learned)) Object.keys(cs.learned).forEach(function (k) { var r = cs.learned[k]; if (/^\d{5,25}$/.test(k) && isObj(r) && Array.isArray(r.y) && Array.isArray(r.n)) learnedMap[k] = { y: codeList(r.y), n: codeList(r.n) }; });
        loadSnapshot(cs.snapshot);
        loadRegions(false);
        if (cs.detectIp) detectCountry(true);
        // Nudge Discord's own fetchCurrentQuests() here too, not just our own GET - the same combo
        // reloadQuests(true) already uses everywhere else. Without this, a cold start that never visits
        // Discord's native Quests screen can leave whatever that screen's own load path sets up undone,
        // and the plugin depends on the user opening that screen by hand before quests show up at all.
        if (!(snapshotAt && Date.now() - snapshotAt < SNAPSHOT_FRESH)) reloadQuests(true).catch(function () {});
        probeNextAt = Date.now() + 60000;   // no live-check burst while the app is still starting
        // one pass every 8 s; each step decides for itself whether it is due, so most passes send nothing
        function tickOnce() {
          patchHttp();
          if (RN.AppState.currentState === 'active') {
            var c = cfgNow();
            if (c.detectIp) detectCountry(false);
            fetchSelf(false); maybeMeta(); maybeProbe(); remind();
            if (c.autoClaim) autoClaim().catch(function (e) { ctx.plugin.reportError(e); });
            countInstall().catch(function () {});
            if (c.autoAccept) autoAccept(function () { ctx.jsonStorage.set({ autoAccept: false }).catch(function () {}); }).catch(function (e) { ctx.plugin.reportError(e); });
          }
          check();
        }
        timer = setInterval(tickOnce, 8000);
        check();
      });
      cleanup(function () { if (timer) clearInterval(timer); });

      // a row of its own in Valenced's settings list (next to Plugins, Themes, Developer ...)
      try {
        var S = V.discord.modules.settings, ROW = 'moon.quest-inspector.row', offs = [];
        cleanup(function () { offs.forEach(function (f) { try { f(); } catch (e) {} }); });
        var QuestScreen = function (sp) {
          React.useLayoutEffect(function () { try { sp.navigation.setOptions({ title: 'Quest Inspector' }); } catch (e) {} }, []);
          return h(Inspector, { api: { jsonStorage: ctx.jsonStorage } });
        };
        var useTrailing = function () {
          var t = React.useState(0);
          React.useEffect(function () { var i = setInterval(function () { t[1](function (n) { return n + 1; }); }, 6000); return function () { clearInterval(i); }; }, []);
          try { return trailingText(unify(collect())); } catch (e) { return ''; }
        };
        var register = function () {
          offs.push(S.registerSettingsItem(ROW, {
            parent: null, type: 'route',
            IconComponent: function () { return h(V.components.TableRowAssetIcon, { name: 'QuestsIcon' }); },
            useTitle: function () { return 'Quest Inspector'; },
            useTrailing: useTrailing,
            screen: { route: ROW, getComponent: function () { return QuestScreen; } }
          }));
          offs.push(S.addSettingsItemToSection('VALENCED', ROW, -1));
          rowRegistered = true;
          if (typeof S.refreshSettings === 'function') S.refreshSettings();
        };
        cleanup(S.onSettingsModulesLoaded(register));
      } catch (e) { ctx.plugin.reportError(e); }
    },
    SettingsComponent: Inspector
  });
