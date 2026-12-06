  // ==================== EDIT HERE: the plugin's own details, shown on the info page ====================
  var AUTHOR_NAME = 'Moon';
  var AUTHOR_URL = 'https://github.com/8mno';
  var SOURCE_URL = 'https://github.com/8mno/Moon-plugins/tree/main/Valenced/plugins/plugin-hub';
  var SUBMIT_URL = 'https://github.com/8mno/Moon-plugins/issues/new';
  // Optional: an online list shaped like src/repos.json, merged with the built-in one. Leave empty to turn it off.
  var CATALOG_URL = '';
  // =====================================================================================================

  // The repositories offered to everyone, written in src/repos.json and put here by build.js.
  var BUNDLED_REPOS = __REPOS_JSON__;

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
    sort: 'default',        // default | name | updated | new | installed
    kind: 'plugins',        // plugins | themes | icons
    noticeHidden: false,
    seenUpdates: [],        // "id@version" already announced
    seenNew: [],            // "repoUrl|id" already announced
    seeded: false,
    intro: false,
    useCatalog: true
  };
  var SORTS = ['default', 'name', 'updated', 'new', 'installed'];
  var KINDS = ['plugins', 'themes', 'icons'];
  var KIND_LABEL = { plugins: 'Plugins', themes: 'Themes', icons: 'Icons' };
  var ALERT_MODES = ['all', 'new', 'updates', 'off'];
  var SORT_LABEL = { 'default': 'Default', name: 'A-Z', updated: 'Recently updated', 'new': 'Newest', installed: 'Installed first' };
  var ALERT_LABEL = { all: 'new and updated', 'new': 'new only', updates: 'updates only', off: 'off' };
  var WEEK = 7 * 86400000;
  var INDEX_MAX = 6 * 1024 * 1024;
  var ZIP_MAX = 5 * 1024 * 1024;
  var FILE_MAX = 3 * 1024 * 1024;
  var UNPACKED_MAX = 24 * 1024 * 1024;
  var PAGE_SIZE = 30;
  var POLL_MS = 30 * 60 * 1000;
