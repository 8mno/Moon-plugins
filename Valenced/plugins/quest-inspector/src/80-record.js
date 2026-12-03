  // ---------- record what the server says to every accept (ours and Discord's own button) ----------
  var enrollLog = [];       // newest last, capped
  var viaPlugin = 0;        // > 0 while the plugin itself is sending an accept
  function recordEnroll(id, ok, text, src, sent) {
    enrollLog.push({ id: id, ok: ok, text: String(text).slice(0, 300), src: src, sent: sent || '', at: Date.now() });
    if (enrollLog.length > 12) enrollLog.shift();
  }
  // Remember a refusal so the quest leaves the live list: expired for a day, "not offered" for 30 minutes
  function markRefused(id, e) {
    var kind = refusalKind(e);
    if (!kind) return;
    (kind === 'gone' ? goneMap : lockedMap)[id] = Date.now();
    if (kind === 'locked') learn(id, false);
    // Full map, same reasoning as elsewhere: storage replaces "gone"/"locked" outright, and this path
    // (a refusal hit during a live accept/claim, not the batch prober) was overwriting whatever the
    // batch prober had just correctly saved down to this one quest.
    try { if (storageRef) storageRef.set(kind === 'gone' ? { gone: goneMap } : { locked: lockedMap }).catch(function () {}); } catch (e2) {}
  }
  function bodyPreview(b) { try { return JSON.stringify(b).slice(0, 200); } catch (e) { return ''; } }

