  // ---------- building blocks for the main screen ----------
  function asset(name) {
    try { var f = V.assets && V.assets.getAssetIdByName; return f ? f(name) : undefined; } catch (e) { return undefined; }
  }
  function iconEl(names) {
    var C = icon(names);
    return C ? h(C) : undefined;
  }
  // an icon button; if the icon cannot be found it falls back to a small text button
  function iconBtn(assetName, fallback, props) {
    var id = asset(assetName);
    if (id !== undefined && Design.IconButton) return h(Design.IconButton, Object.assign({ size: 'md', variant: 'secondary', icon: id }, props));
    return h(Design.Button, Object.assign({ text: fallback, size: 'md', variant: 'secondary' }, props));
  }
  function ghAvatar(u) {
    var m = /^https:\/\/github\.com\/([^/?#]+)/i.exec(u || '') || /^https:\/\/([a-z0-9-]+)\.github\.io/i.exec(u || '');
    return m ? 'https://github.com/' + m[1] + '.png?size=96' : '';
  }
  var AVATAR = 40;
  function RepoAvatar(props) {
    var bad = React.useState(0);
    var list = [props.avatar, ghAvatar(props.source), ghAvatar(props.url)].filter(function (u, i, a) { return u && a.indexOf(u) === i; });
    var frame = function (child) { return h(RN.View, { style: { width: AVATAR, height: AVATAR, alignItems: 'center', justifyContent: 'center' } }, child); };
    if (bad[0] >= list.length) {
      return frame(h(RN.View, { style: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: '#4E5058', alignItems: 'center', justifyContent: 'center' } },
        h(Design.Text, { variant: 'text-md/bold', style: { color: '#FFFFFF' } }, (props.name || '?').trim().charAt(0).toUpperCase())));
    }
    return frame(h(RN.Image, { key: list[bad[0]], source: { uri: list[bad[0]] }, style: { width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, backgroundColor: '#4E5058' }, onError: function () { bad[1](function (n) { return n + 1; }); } }));
  }

  // badges: a coloured pill with a small shape, by how much the label says about trust
  var COMMON = { fill: '#242426', border: '#64656A', text: '#FFFFFF', shape: 'circle' };
  var RARE = { fill: '#15183B', border: '#4A53C0', text: '#FFFFFF', shape: 'triangle' };
  var EPIC = { fill: '#25153A', border: '#E255C0', text: '#FFFFFF', shape: 'diamond' };
  var MYTHIC = { fill: '#3D1A04', border: '#C78F66', text: '#F8C29C', shape: 'star' };
  var WARN = { fill: '#DA373C', border: '#DA373C', text: '#FFFFFF' };
  var PLAIN = { fill: '#FFFFFF', border: '#FFFFFF', text: '#3A3B3D' };
  var BADGE_TONE = {
    ports: COMMON, themes: COMMON, icons: COMMON, utility: COMMON, fonts: PLAIN,
    popular: RARE, active: RARE, 'new': RARE, trusted: RARE, maintainer: RARE,
    developer: EPIC, reviewed: EPIC, contributor: EPIC,
    official: MYTHIC, verified: MYTHIC,
    unmaintained: WARN, deprecated: WARN, caution: WARN, archived: WARN, unsafe: WARN
  };
  function BadgeShape(props) {
    var gap = { marginRight: 4 }, c = props.color;
    if (props.shape === 'circle') return h(RN.View, { style: Object.assign({ width: 7, height: 7, borderRadius: 4, backgroundColor: c }, gap) });
    if (props.shape === 'triangle') return h(RN.View, { style: Object.assign({ width: 0, height: 0, borderLeftWidth: 4, borderRightWidth: 4, borderBottomWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: c }, gap) });
    if (props.shape === 'diamond') return h(RN.View, { style: Object.assign({ width: 6, height: 6, backgroundColor: c, transform: [{ rotate: '45deg' }] }, gap) });
    var star = asset('StarIcon');
    return star ? h(RN.Image, { source: star, style: Object.assign({ width: 9, height: 9, tintColor: c }, gap) }) : null;
  }
  function Badge(props) {
    var tone = props.tone || BADGE_TONE[String(props.label).toLowerCase()] || PLAIN;
    return h(RN.View, { style: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.fill, marginRight: 4, marginBottom: 3 } },
      tone.shape ? h(BadgeShape, { shape: tone.shape, color: tone.text }) : null,
      h(Design.Text, { variant: 'text-xs/bold', numberOfLines: 1, style: { color: tone.text, fontSize: 10, lineHeight: 13 } }, String(props.label).toUpperCase()));
  }
  function Badges(props) {
    return h(RN.View, { style: { flexDirection: 'row', flexWrap: 'wrap' } }, props.labels.slice(0, 6).map(function (l) { return h(Badge, { key: l, label: l }); }));
  }

  // the four numbers under the notice
  function StatsCard(props) {
    var stat = function (value, label) {
      return h(RN.View, { key: label, style: { flexDirection: 'row', alignItems: 'baseline' } },
        h(Design.Text, { variant: 'text-md/semibold' }, String(value)), h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted', style: { marginLeft: 4 } }, label));
    };
    return h(Design.Card, { border: 'strong', style: { paddingVertical: 8, paddingHorizontal: 12 } },
      h(RN.View, { style: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between' } }, props.items.map(function (i) { return stat(i[0], i[1]); })));
  }
  function NoticeCard(props) {
    return h(Design.Card, { border: 'strong', style: { paddingVertical: 14, paddingHorizontal: 16 } },
      h(RN.View, { style: { flexDirection: 'row', alignItems: 'center' } },
        h(RN.View, { style: { flex: 1 } },
          h(Design.Text, { variant: 'heading-md/semibold' }, 'Unofficial plugins and repositories'),
          h(Design.Text, { variant: 'text-sm/medium', color: 'text-muted', style: { marginTop: 4 } }, 'Plugins from unofficial sources run code inside this app without you noticing. Check the source first, and use them at your own risk.')),
        h(RN.View, { style: { marginLeft: 12 } }, iconBtn('CircleInformationIcon', 'i', { size: 'sm', onPress: props.onInfo }))),
      h(RN.View, { style: { alignSelf: 'flex-start', marginTop: 12 } }, h(Design.Button, { text: 'Don’t show again', size: 'sm', variant: 'secondary', onPress: props.onHide })));
  }
  function SectionTitle(props) {
    return h(Design.Text, { key: props.key, variant: 'text-md/medium', color: 'text-muted', style: { marginTop: 4 } }, props.text);
  }
  function Segmented(props) {
    // Discord's own tab control when it is there, a plain one otherwise
    if (props.state) return h(Design.SegmentedControl, { state: props.state });
    return h(RN.View, { style: { flexDirection: 'row', borderRadius: 10, padding: 3, backgroundColor: 'rgba(128,128,128,0.18)' } },
      props.items.map(function (it) {
        var on = it.id === props.active;
        return h(RN.Pressable, { key: it.id, onPress: function () { props.onPick(it.id); }, style: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8, backgroundColor: on ? 'rgba(128,128,128,0.35)' : 'transparent' } },
          h(Design.Text, { variant: 'text-md/semibold', color: on ? undefined : 'text-muted' }, it.label));
      }));
  }
