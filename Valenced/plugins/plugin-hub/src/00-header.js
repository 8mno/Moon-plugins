  // ==================== EDIT HERE: where the list of known repositories comes from ====================
  // A JSON file shaped like { "repos": [ { "url": "...", "name": "...", "badges": ["Official"], "kinds": { "id": "themes" } } ] }.
  // It is only used to suggest repositories. Leave it empty to turn it off. The plugin works without it.
  var CATALOG_URL = 'https://8mno.github.io/Moon-plugins/Valenced/catalog.json';
  // =====================================================================================================

  // Valenced evaluates this script before Discord's modules are ready (preInit), so nothing from the
  // valenced API is read while this file loads: every API object is resolved on first use.
  function lazy(get) {
    return new Proxy({}, { get: function (_, key) { return get()[key]; } });
  }
  var React = lazy(function () { return V.react.React; });
  var RN = lazy(function () { return V.react.ReactNative; });
  var Design = lazy(function () { return V.discord.design.Design; });
  function h() { return React.createElement.apply(null, arguments); }

  var PLUGIN_VERSION = '__VERSION__';
  var SELF_ID = 'moon.plugin-hub';
  var BUILT_IN_URL = 'https://community.valenced.app/index.json';

  var DEFAULTS = {
    favorites: {},          // "repoUrl|id" -> 1
    snaps: {},              // repoUrl -> { id: [version, changedAt, firstSeenAt] }, kept locally to know what is new
    savedRepos: [],         // repositories kept in the list without being added to Valenced
    alertMode: 'all',       // all | new | updates | off
    haptics: true,
    compact: false,
    scanBeforeInstall: true,   // scan every plugin from a repository that is not built in, before it is installed
    warnDuplicates: true,      // say when the same plugin exists in more than one repository
    sort: 'updated',        // updated | new | name | size | repo
    filter: 'all',          // all | notInstalled | installed | updates | favorites | recent
    kind: 'all',            // all | plugins | themes | icons
    seenUpdates: [],        // "id@version" already announced
    seenNew: [],            // "repoUrl|id" already announced
    seeded: false,
    intro: false,
    useCatalog: true
  };
  var SORTS = ['updated', 'new', 'name', 'size', 'repo'];
  var FILTERS = ['all', 'notInstalled', 'installed', 'updates', 'favorites', 'recent'];
  var KINDS = ['all', 'plugins', 'themes', 'icons'];
  var ALERT_MODES = ['all', 'new', 'updates', 'off'];
  var SORT_LABEL = { updated: 'recently updated', 'new': 'newly added', name: 'name', size: 'smallest first', repo: 'repository', relevance: 'best match' };
  var FILTER_LABEL = { all: 'everything', notInstalled: 'not installed', installed: 'installed', updates: 'has an update', favorites: 'favorites', recent: 'new or updated this week' };
  var ALERT_LABEL = { all: 'new and updated', 'new': 'new only', updates: 'updates only', off: 'off' };
  var WEEK = 7 * 86400000;
  var INDEX_MAX = 6 * 1024 * 1024;
  var ZIP_MAX = 5 * 1024 * 1024;
  var FILE_MAX = 3 * 1024 * 1024;
  var UNPACKED_MAX = 24 * 1024 * 1024;
  var PAGE_SIZE = 30;
  var POLL_MS = 30 * 60 * 1000;
