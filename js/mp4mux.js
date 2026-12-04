'use strict';
/* Conversor a MP4 fragmentado (fMP4) para Media Source Extensions.
   Toma los frames leídos del .mkv (H.264, E-AC3, AC3, AAC) y genera:
   - un segmento de inicio (moov) por pista
   - fragmentos (moof + mdat) con los frames */

var MP4 = (function () {
  function u8(n) { return new Uint8Array(n); }
  function u32(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
  function u16(v) { return [(v >>> 8) & 255, v & 255]; }
  function u64(v) { var hi = Math.floor(v / 4294967296), lo = v >>> 0; return u32(hi).concat(u32(lo)); }
  function ascii(s) { return [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]; }

  function concat(parts) {
    var len = 0, i;
    for (i = 0; i < parts.length; i++) len += parts[i].length;
    var out = u8(len), p = 0;
    for (i = 0; i < parts.length; i++) { var x = parts[i]; out.set(x instanceof Uint8Array ? x : new Uint8Array(x), p); p += x.length; }
    return out;
  }
  function box(type) {
    var parts = [], len = 8;
    for (var i = 1; i < arguments.length; i++) {
      var a = arguments[i];
      var x = a instanceof Uint8Array ? a : new Uint8Array(a);
      parts.push(x); len += x.length;
    }
    return concat([new Uint8Array(u32(len).concat(ascii(type)))].concat(parts));
  }
  function fullbox(type, version, flags) {
    var head = [version].concat(u32(flags).slice(1));
    var args = [type, head];
    for (var i = 3; i < arguments.length; i++) args.push(arguments[i]);
    return box.apply(null, args);
  }

  /* matriz identidad (9 valores de 32 bits = 36 bytes) */
  var MATRIX = [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0,
                0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0, 0];

  /* ---------- Cabeceras de audio Dolby ---------- */
  function BitReader(b) { this.b = b; this.p = 0; }
  BitReader.prototype.r = function (n) {
    var v = 0;
    for (var i = 0; i < n; i++) { var byte = this.b[this.p >> 3]; v = (v << 1) | ((byte >> (7 - (this.p & 7))) & 1); this.p++; }
    return v;
  };
  function BitWriter() { this.bits = []; }
  BitWriter.prototype.w = function (v, n) { for (var i = n - 1; i >= 0; i--) this.bits.push((v >> i) & 1); };
  BitWriter.prototype.bytes = function () {
    var out = [];
    for (var i = 0; i < this.bits.length; i += 8) { var v = 0; for (var j = 0; j < 8; j++) v = (v << 1) | (this.bits[i + j] || 0); out.push(v); }
    return out;
  };

  function dec3(frame) {
    var r = new BitReader(frame);
    if (r.r(16) !== 0x0B77) return null;
    r.r(2); r.r(3); /* strmtyp, substreamid */
    var frmsiz = r.r(11);
    var fscod = r.r(2), numblkscod = 3;
    if (fscod === 3) r.r(2); else numblkscod = r.r(2);
    var acmod = r.r(3), lfeon = r.r(1), bsid = r.r(5);
    var blocks = [1, 2, 3, 6][numblkscod];
    var rate = [48000, 44100, 32000][fscod] || 48000;
    var dataRate = Math.round(((frmsiz + 1) * 2 * 8 * rate) / (blocks * 256) / 1000);
    var w = new BitWriter();
    w.w(dataRate, 13); w.w(0, 3);                 /* data_rate, num_ind_sub = 0 (1 subflujo) */
    w.w(fscod === 3 ? 0 : fscod, 2); w.w(bsid, 5); w.w(0, 1); w.w(0, 1); w.w(0, 3); /* reserved, asvc, bsmod */
    w.w(acmod, 3); w.w(lfeon, 1); w.w(0, 3); w.w(0, 4); w.w(0, 1); /* reserved, num_dep_sub, reserved */
    return { box: box('dec3', w.bytes()), rate: rate, channels: [2, 1, 2, 3, 3, 4, 4, 5][acmod] + lfeon };
  }

  function dac3(frame) {
    var r = new BitReader(frame);
    if (r.r(16) !== 0x0B77) return null;
    r.r(16); /* crc1 */
    var fscod = r.r(2), frmsizecod = r.r(6), bsid = r.r(5), bsmod = r.r(3), acmod = r.r(3);
    if ((acmod & 1) && acmod !== 1) r.r(2);
    if (acmod & 4) r.r(2);
    if (acmod === 2) r.r(2);
    var lfeon = r.r(1);
    var w = new BitWriter();
    w.w(fscod, 2); w.w(bsid, 5); w.w(bsmod, 3); w.w(acmod, 3); w.w(lfeon, 1); w.w(frmsizecod >> 1, 5); w.w(0, 5);
    return { box: box('dac3', w.bytes()), rate: [48000, 44100, 32000][fscod] || 48000, channels: [2, 1, 2, 3, 3, 4, 4, 5][acmod] + lfeon };
  }

  function esds(asc) {
    function desc(tag, payload) { return [tag, payload.length].concat(payload); }
    var dsi = desc(0x05, Array.prototype.slice.call(asc));
    var dcd = desc(0x04, [0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].concat(dsi));
    var es = desc(0x03, [0, 1, 0].concat(dcd).concat(desc(0x06, [0x02])));
    return fullbox('esds', 0, 0, es);
  }

  /* ---------- Segmento de inicio ---------- */
  /* info: { kind: 'video'|'audio', id, timescale, codec, width, height, avcC | (audioBox, rate, channels, entry) } */
  function init(info) {
    var isV = info.kind === 'video';
    var entry;
    if (isV) {
      entry = box('avc1', [0, 0, 0, 0, 0, 0, 0, 1], u8(16), u16(info.width), u16(info.height),
        [0, 0x48, 0, 0, 0, 0x48, 0, 0], u32(0), u16(1), u8(32), u16(0x18), [0xFF, 0xFF], box('avcC', info.avcC));
    } else {
      entry = box(info.entry, [0, 0, 0, 0, 0, 0, 0, 1], u8(8), u16(info.channels || 2), u16(16), u8(4),
        u16(Math.min(info.rate, 65535)), [0, 0], info.audioBox);
    }
    var stbl = box('stbl',
      fullbox('stsd', 0, 0, u32(1), entry),
      fullbox('stts', 0, 0, u32(0)), fullbox('stsc', 0, 0, u32(0)),
      fullbox('stsz', 0, 0, u32(0), u32(0)), fullbox('stco', 0, 0, u32(0)));
    var dinf = box('dinf', fullbox('dref', 0, 0, u32(1), fullbox('url ', 0, 1)));
    var mhd = isV ? fullbox('vmhd', 0, 1, u8(8)) : fullbox('smhd', 0, 0, u8(4));
    var minf = box('minf', mhd, dinf, stbl);
    var hdlr = fullbox('hdlr', 0, 0, u32(0), ascii(isV ? 'vide' : 'soun'), u8(12), [0x41, 0x75, 0x72, 0x6F, 0x72, 0x61, 0]);
    var mdhd = fullbox('mdhd', 0, 0, u32(0), u32(0), u32(info.timescale), u32(0), [0x55, 0xC4], [0, 0]);
    var mdia = box('mdia', mdhd, hdlr, minf);
    var tkhd = fullbox('tkhd', 0, 3, u32(0), u32(0), u32(info.id), u32(0), u32(0), u8(8), u16(0), u16(0),
      u16(isV ? 0 : 0x0100), [0, 0], MATRIX, u32(isV ? info.width << 16 : 0), u32(isV ? info.height << 16 : 0));
    var trak = box('trak', tkhd, mdia);
    var mvhd = fullbox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x00010000), u16(0x0100), [0, 0], u8(8), MATRIX, u8(24), u32(info.id + 1));
    var mvex = box('mvex', fullbox('trex', 0, 0, u32(info.id), u32(1), u32(0), u32(0), u32(0)));
    var ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isom'), ascii('iso6'), ascii('mp41'), ascii(isV ? 'avc1' : 'dash'));
    return concat([ftyp, box('moov', mvhd, trak, mvex)]);
  }

  /* ---------- Fragmento ----------
     samples: [{ dts, cto, dur, size, key }] en unidades de timescale; datas: Uint8Array[] */
  var seq = 1;
  function fragment(trackId, baseDts, samples, datas) {
    var n = samples.length;
    var trunBody = [];
    var flags = 0x000001 | 0x000100 | 0x000200 | 0x000400 | 0x000800;
    for (var i = 0; i < n; i++) {
      var s = samples[i];
      trunBody = trunBody.concat(u32(Math.max(0, Math.round(s.dur))), u32(s.size),
        u32(s.key ? 0x02000000 : 0x01010000), u32(Math.round(s.cto) | 0));
    }
    var mfhd = fullbox('mfhd', 0, 0, u32(seq++));
    var tfhd = fullbox('tfhd', 0, 0x020000, u32(trackId));
    var tfdt = fullbox('tfdt', 1, 0, u64(Math.max(0, Math.round(baseDts))));
    /* data_offset provisional; se corrige cuando se conoce el tamaño del moof */
    var trun = fullbox('trun', 1, flags, u32(n), u32(0), trunBody);
    var traf = box('traf', tfhd, tfdt, trun);
    var moof = box('moof', mfhd, traf);
    var dataOffset = moof.length + 8;
    /* posición del data_offset dentro del moof: moof(8) + mfhd(16) + traf(8) + tfhd(16) + tfdt(20) + trun header(8+4+4) */
    var off = 8 + mfhd.length + 8 + tfhd.length + tfdt.length + 16;
    moof.set(u32(dataOffset), off);
    var total = 0;
    for (var j = 0; j < datas.length; j++) total += datas[j].length;
    var mdat = u8(8 + total);
    mdat.set(u32(8 + total), 0); mdat.set(ascii('mdat'), 4);
    var p = 8;
    for (var k = 0; k < datas.length; k++) { mdat.set(datas[k], p); p += datas[k].length; }
    return concat([moof, mdat]);
  }

  function avcCodec(avcC) {
    function h(x) { return (x < 16 ? '0' : '') + x.toString(16); }
    return 'avc1.' + h(avcC[1]) + h(avcC[2]) + h(avcC[3]);
  }

  return { init: init, fragment: fragment, dec3: dec3, dac3: dac3, esds: esds, avcCodec: avcCodec, concat: concat };
})();

if (typeof module !== 'undefined') module.exports = MP4;
