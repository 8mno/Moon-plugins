  // ---------- plugin ----------
  if (typeof globalThis !== 'undefined' && globalThis.__PH_TEST__) {
    exports.__test = {
      sha256: sha256, inflate: inflate, zipList: zipList, zipRead: zipRead, scanSource: scanSource, scanArchive: scanArchive, capDiff: capDiff, finalizeScan: finalizeScan,
      listEntries: listEntries, annotate: annotate, selectEntries: selectEntries, updateSnaps: updateSnaps, cleanAuthor: cleanAuthor, cmpVersion: cmpVersion, cleanCatalog: cleanCatalog,
      hub: hub, repoStore: repoStore, orderedRepoUrls: orderedRepoUrls, catalogRepos: function () { return catalogRepos; }, refreshAll: refreshAll, allEntries: allEntries, availableUpdates: availableUpdates, installEntry: installEntry, updatePlugins: updatePlugins,
      setStorage: function (s) { storageRef = s; }, Hub: Hub, readState: readState, vetBeforeInstall: vetBeforeInstall, scanMany: scanMany, lastScans: lastScans, loadRepo: loadRepo,
      toggleMany: toggleMany, uninstallPlugins: uninstallPlugins, installMany: installMany, putRepo: putRepo, trackedUrls: trackedUrls
    };
  }
  exports.default = plugin({
    jsonStorage: { load: true, default: DEFAULTS },
    start: function (ctx) {
      var cleanup = ctx.cleanup;
      storageRef = ctx.jsonStorage;
      // Enabling without restarting the app is a late start. Nothing here depends on init-time module state,
      // so the background loop can run straight away; Valenced is still told a reload would be welcome.
      if (ctx.plugin.startedLate) { try { ctx.plugin.requireReload(); } catch (e) {} }

      var timer = null, first = null;
      Promise.resolve(ctx.jsonStorage.get()).catch(function () {}).then(function () {
        // the first pass waits a little so the app finishes starting
        first = setTimeout(function () { refreshAll(false); }, 4000);
        timer = setInterval(function () { try { if (RN.AppState.currentState === 'active') refreshAll(false); } catch (e) {} }, POLL_MS);
      });
      var appSub = null;
      try {
        appSub = RN.AppState.addEventListener('change', function (next) { if (next === 'active' && hub.refreshedAt && Date.now() - hub.refreshedAt > POLL_MS) refreshAll(false); });
      } catch (e) {}
      cleanup(function () { if (timer) clearInterval(timer); if (first) clearTimeout(first); try { if (appSub && appSub.remove) appSub.remove(); } catch (e) {} });

      // a row of its own in Valenced's settings list
      try {
        var S = V.discord.modules.settings, ROW = 'moon.plugin-hub.row', offs = [];
        cleanup(function () { offs.forEach(function (f) { try { f(); } catch (e) {} }); });
        var HubScreen = function (sp) {
          React.useLayoutEffect(function () { try { sp.navigation.setOptions({ title: 'Plugin Hub' }); } catch (e) {} }, []);
          return h(Hub, { api: { jsonStorage: ctx.jsonStorage }, navigation: sp.navigation });
        };
        var useTrailing = function () {
          var t = React.useState(0);
          React.useEffect(function () { return subscribe(function () { t[1](function (n) { return n + 1; }); }); }, []);
          var u = availableUpdates.size;
          return u ? String(u) : '';
        };
        var register = function () {
          offs.push(S.registerSettingsItem(ROW, {
            parent: null, type: 'route',
            IconComponent: function () { return h(V.components.TableRowAssetIcon, { name: 'ic_browse_channel' }); },
            useTitle: function () { return 'Plugin Hub'; },
            useTrailing: useTrailing,
            screen: { route: ROW, getComponent: function () { return HubScreen; } }
          }));
          offs.push(S.addSettingsItemToSection('VALENCED', ROW, -1));
          if (typeof S.refreshSettings === 'function') S.refreshSettings();
        };
        cleanup(S.onSettingsModulesLoaded(register));
      } catch (e) { ctx.plugin.reportError(e); }
    },
    SettingsComponent: Hub
  });
