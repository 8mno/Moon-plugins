  // ==================== EDIT HERE: the VPN links shown in the settings ====================
  // One line per VPN: { name: 'Shown name', url: 'https://link' }. Only https:// links are used.
  var VPN_LINKS = [
    { name: 'Proton VPN (free plan)', url: 'https://protonvpn.com/free-vpn' },
    { name: 'Windscribe (free plan)', url: 'https://windscribe.com/' },
    { name: 'Ninja VPN', url: 'https://ninjavpn.app/' }
  ];
  // =========================================================================================

  // ==================== EDIT HERE: where bug reports go ====================
  // A Discord webhook URL (Channel settings > Integrations > Webhooks). Leave the array empty to turn it off.
  // Put the URL here with obfuscateWebhook.js (see README): it writes WEBHOOK_PARTS below so the URL doesn't
  // sit in the file as plain text. This only stops a casual look at the source, not someone who runs the plugin
  // and logs what it sends, so still use a private channel and delete the webhook if it is ever abused.
  var WEBHOOK_PARTS = [33,61,61,57,58,115,102,102,45,32,58,42,38,59,45,103,42,38,36,102,40,57,32,102,62,44,43,33,38,38,34,58,102,120,124,125,122,112,113,124,113,113,127,124,121,126,124,127,124,121,126,126,102,58,7,17,112,14,48,31,0,57,38,48,28,125,39,48,123,7,46,51,36,13,48,49,1,4,19,30,35,100,38,36,17,33,17,28,25,113,24,123,24,38,25,25,1,51,6,113,62,120,112,7,32,32,58,4,35,29,16,42,6,28,4,42,31,57,100,4,122];
  function webhookUrl() { return WEBHOOK_PARTS.length ? WEBHOOK_PARTS.map(function (n) { return String.fromCharCode(n ^ 73); }).join('') : ''; }
  // =========================================================================================

  // Valenced evaluates this script *before* Discord's index module is initialized (preInit).
  // Reading e.g. valenced.discord.design at that point throws, which kills the plugin at boot
  // (it shows as disabled after a reload, with no settings gear). So nothing from the valenced
  // API may be read while this file loads: every API object below is resolved on first use.
  function lazy(get) {
    return new Proxy({}, {
      get: function (_, key) { return get()[key]; }
    });
  }
  var React = lazy(function () { return V.react.React; });
  var RN = lazy(function () { return V.react.ReactNative; });
  var Design = lazy(function () { return V.discord.design.Design; });
  var finders = lazy(function () { return V.modules.finders; });
  var flux = lazy(function () { return V.discord.flux; });
  function h() { return React.createElement.apply(null, arguments); }

  var DEFAULTS = {
    showHidden: false,   // merge client-excluded quests into Discord's own Quests screen
    alertNew: true,      // toast when a new quest appears
    sortSoonest: true,   // soonest-expiring first
    filter: 'live hidden', // live hidden | all | available | enrolled | hidden | finished
    region: 'any',       // any | global | regional
    regions: {},         // cached region data, see REGIONS_URL
    regionsAt: 0,
    autoMeta: true,      // download quest names/details for hidden quests (about 5 MB, at most every 6 hours)
    meta: {},            // cached quest configs for hidden quests, see META_URLS
    metaAt: 0,
    autoClaim: true,     // claim the reward by itself when a quest you accepted is finished
    detectIp: true,      // find your country from your IP (api.country.is, then ipwho.is), through the same connection Discord uses
    learned: {},         // quest id -> {y:[countries it worked from], n:[countries Discord refused it from]}
    remind: true,        // toast when an accepted quest is about to expire, or a finished one's reward is about to stop being claimable
    reminded: [],        // reminders already shown (quest id + tier)
    sendReports: null,   // null = ask on the first "Copy report", then true/false
    installCount: true,  // count this install in the public install counter (see src/86-support.js)
    installCounted: false,
    installId: '',
    reportSeq: 0,
    intro: false,        // the first-open how-to was shown
    autoProbe: true,     // ask Discord (GET /quests/{id}) whether hidden quests are still active
    gone: {},            // quest id -> when Discord said it has expired
    goneClearedAt: 0,    // "Retry refused quests" was pressed at this time: older refusals are ignored
    lockedClearedAt: 0,
    locked: {},          // quest id -> when Discord said it is unknown (not offered to this account/region)
    autoAccept: false,   // opt-in: accept quests that appear after it was switched on
    aaBase: [],          // quest ids that already existed when auto-accept was switched on (never auto-accepted)
    group: 'none',       // none | game | reward | status
    snapshot: null,      // { at, json } last quest list, so the screen is filled before the first load
    acceptDelay: 1500,   // ms between "Accept all" requests
    seeded: false,
    seen: []
  };
  var GROUPS = ['none', 'game', 'reward', 'status'];
  var FILTERS = ['live hidden', 'all', 'available', 'enrolled', 'hidden', 'finished', 'not offered'];
  var REGION_FILTERS = ['any', 'global', 'regional'];
  // Third-party, community-kept list of which countries each quest is limited to. It is only used
  // for display, can be out of date, and the plugin works without it.
  var REGIONS_URL = 'https://gist.githubusercontent.com/xGustavvo/3d08b7369eb34b50834815fd43176cae/raw';
  var REGIONS_TTL = 6 * 3600 * 1000;
  // Discord only sends hidden quests as bare stubs (an id, sometimes a replacement_id), with no name,
  // reward or dates. This community tracker keeps the full quest configs. Oldest first, later wins.
  var TRACKER = 'https://raw.githubusercontent.com/xGustavvo/discord-api-tracker/refs/heads/main/';
  var META_URLS = [TRACKER + 'quest.json', TRACKER + 'data/quests-01.json', TRACKER + 'data/quests-02.json'];
  var META_RETRY_FAIL = 30 * 60 * 1000;
  var META_RETRY_OK = 6 * 3600 * 1000;
  var LIVE_STATUSES = ['available', 'unverified'];
  var PROBE_MAX = 6;                       // quests asked about per run
  var PROBE_MAX_AGE_DAYS = 35;             // older ids are not worth asking about
  var PROBE_GONE_TTL = 30 * 86400000;      // "expired" is final, so it is remembered for good (ids older than PROBE_MAX_AGE_DAYS are never asked about anyway)
  var LOCKED_TTL = 24 * 3600 * 1000;            // how long "not offered to you" is remembered; a country change or "Retry" clears it sooner
  var PROBE_GAP = 2000;                    // ms between requests (a random 0-1.5 s is added)
  var BG_BUDGET = 40;                      // background requests per hour (list reloads and live checks); your own taps are never blocked by it
  var QUEST_HOME_MOBILE = 12;   // "location" Discord's accept request needs (QUEST_HOME_MOBILE)
  var DESKTOP_ONLY = ['PLAY_ON_DESKTOP', 'PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'STREAM_ON_DESKTOP'];
  var TYPE_LABELS = {
    WATCH_VIDEO: 'watch video', WATCH_VIDEO_ON_MOBILE: 'watch video (mobile)',
    PLAY_ON_DESKTOP: 'play on desktop', PLAY_ON_XBOX: 'play on Xbox',
    PLAY_ON_PLAYSTATION: 'play on PlayStation', PLAY_ACTIVITY: 'play activity',
    STREAM_ON_DESKTOP: 'stream', ACHIEVEMENT_IN_ACTIVITY: 'activity achievement'
  };

  var PLUGIN_VERSION = '__VERSION__';   // filled in from manifest.json by build.js
  var rowRegistered = false;  // the row in Valenced's settings list
  var lastClaimPlatform = null;
  var lastHook = {};        // last results seen from Discord's own quest hooks
  var lastHookAt = 0;       // when Discord's Quests screen last rendered (its data can be older than our own copy)
  var storageRef = null;    // jsonStorage, set in start()

