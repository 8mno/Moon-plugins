  // ---------- ZIP reading: just enough to look inside a plugin archive without installing it ----------
  // inflate (RFC 1951), written after the "puff" reference decoder. maxOut stops a decompression bomb early.
  var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function huff(lengths, n) {
    var count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16), i;
    for (i = 0; i < n; i++) count[lengths[i]]++;
    for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    for (i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    return { count: count, symbol: symbol };
  }
  var FIXED = null;
  function fixedTables() {
    if (FIXED) return FIXED;
    var l = new Uint8Array(288), i;
    for (i = 0; i < 144; i++) l[i] = 8;
    for (; i < 256; i++) l[i] = 9;
    for (; i < 280; i++) l[i] = 7;
    for (; i < 288; i++) l[i] = 8;
    var d = new Uint8Array(30).fill(5);
    FIXED = { lit: huff(l, 288), dist: huff(d, 30) };
    return FIXED;
  }
  function inflate(src, maxOut) {
    var pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(Math.min(Math.max(src.length * 4, 4096), maxOut)), op = 0;
    function bits(need) {
      var v = bitBuf;
      while (bitCnt < need) {
        if (pos >= src.length) throw new Error('Unexpected end of compressed data');
        v |= src[pos++] << bitCnt; bitCnt += 8;
      }
      bitBuf = v >>> need; bitCnt -= need;
      return v & ((1 << need) - 1);
    }
    function decode(t) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len <= 15; len++) {
        code |= bits(1);
        var c = t.count[len];
        if (code - c < first) return t.symbol[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error('Bad compressed data');
    }
    function put(b) {
      if (op >= out.length) {
        if (op >= maxOut) throw new Error('Unpacks to more than allowed');
        var bigger = new Uint8Array(Math.min(out.length * 2, maxOut));
        bigger.set(out); out = bigger;
      }
      out[op++] = b;
    }
    var last;
    do {
      last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        if (pos + 4 > src.length) throw new Error('Unexpected end of compressed data');
        var len = src[pos] | (src[pos + 1] << 8);
        if ((len ^ (src[pos + 2] | (src[pos + 3] << 8))) !== 0xffff) throw new Error('Bad stored block');
        pos += 4;
        if (pos + len > src.length) throw new Error('Unexpected end of compressed data');
        for (var k = 0; k < len; k++) put(src[pos++]);
      } else if (type === 1 || type === 2) {
        var lit, dist;
        if (type === 1) { var f = fixedTables(); lit = f.lit; dist = f.dist; }
        else {
          var nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
          if (nlen > 286 || ndist > 30) throw new Error('Bad table sizes');
          var lens = new Uint8Array(320), idx;
          for (idx = 0; idx < ncode; idx++) lens[CLORD[idx]] = bits(3);
          var cl = new Uint8Array(19);
          for (idx = 0; idx < 19; idx++) cl[idx] = lens[idx];
          var clt = huff(cl, 19);
          lens = new Uint8Array(320); idx = 0;
          while (idx < nlen + ndist) {
            var sym = decode(clt);
            if (sym < 16) lens[idx++] = sym;
            else {
              var prev = 0, rep;
              if (sym === 16) { if (!idx) throw new Error('Bad repeat'); prev = lens[idx - 1]; rep = 3 + bits(2); }
              else if (sym === 17) rep = 3 + bits(3);
              else rep = 11 + bits(7);
              if (idx + rep > nlen + ndist) throw new Error('Bad repeat');
              while (rep--) lens[idx++] = prev;
            }
          }
          lit = huff(lens.subarray(0, nlen), nlen);
          dist = huff(lens.subarray(nlen, nlen + ndist), ndist);
        }
        for (;;) {
          var s = decode(lit);
          if (s < 256) put(s);
          else if (s === 256) break;
          else {
            s -= 257;
            if (s >= 29) throw new Error('Bad length symbol');
            var ln = LBASE[s] + bits(LEXT[s]), ds = decode(dist);
            if (ds >= 30) throw new Error('Bad distance symbol');
            var dd = DBASE[ds] + bits(DEXT[ds]);
            if (dd > op) throw new Error('Bad distance');
            while (ln--) put(out[op - dd]);
          }
        }
      } else throw new Error('Bad block type');
    } while (!last);
    return out.subarray(0, op);
  }

  var U8 = typeof Uint8Array !== 'undefined' ? Uint8Array : null;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function utf8(bytes) {
    var s = '', i = 0, n = bytes.length;
    while (i < n) {
      var c = bytes[i++];
      if (c < 128) s += String.fromCharCode(c);
      else if (c < 224) s += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
      else if (c < 240) { s += String.fromCharCode(((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)); }
      else {
        var cp = ((c & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        cp -= 0x10000; s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
      }
    }
    return s;
  }
  // The central directory. Returns { entries: [{ name, method, flags, csize, usize, offset }], problems: [] }
  function zipList(bytes) {
    var problems = [], entries = [];
    var end = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { end = i; break; }
    }
    if (end < 0) throw new Error('Not a ZIP file');
    var count = u16(bytes, end + 10), dir = u32(bytes, end + 16);
    if (count > 2000) throw new Error('ZIP has too many files');
    var p = dir;
    for (var n = 0; n < count; n++) {
      if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new Error('ZIP directory is damaged');
      var nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), cmtLen = u16(bytes, p + 32);
      entries.push({
        flags: u16(bytes, p + 8), method: u16(bytes, p + 10), csize: u32(bytes, p + 20), usize: u32(bytes, p + 24),
        offset: u32(bytes, p + 42), name: utf8(bytes.subarray(p + 46, p + 46 + nameLen))
      });
      p += 46 + nameLen + extraLen + cmtLen;
    }
    return { entries: entries, problems: problems };
  }
  function zipRead(bytes, e) {
    var o = e.offset;
    if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50) throw new Error('ZIP entry is damaged');
    var start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
    var data = bytes.subarray(start, start + e.csize);
    if (data.length !== e.csize) throw new Error('ZIP entry is cut off');
    if (e.method === 0) return data;
    if (e.method === 8) return inflate(data, FILE_MAX + 1);
    throw new Error('Unsupported compression ' + e.method);
  }
