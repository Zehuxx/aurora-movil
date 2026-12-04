'use strict';
/* Lector de Matroska (.mkv) para el "modo compatible".
   - Lee la cabecera: pistas, duración, escala de tiempo.
   - Encuentra el índice (Cues) aunque esté al final del archivo y no esté referenciado al inicio.
   - Lee los bloques de video/audio/subtítulos de forma incremental desde cualquier punto. */

var MKV = (function () {
  var ID = {
    EBML: 0x1A45DFA3, Segment: 0x18538067, SeekHead: 0x114D9B74, Seek: 0x4DBB, SeekID: 0x53AB, SeekPosition: 0x53AC,
    Info: 0x1549A966, TimecodeScale: 0x2AD7B1, Duration: 0x4489, Tracks: 0x1654AE6B, TrackEntry: 0xAE,
    TrackNumber: 0xD7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63A2, Language: 0x22B59C, LanguageIETF: 0x22B59D,
    Name: 0x536E, FlagDefault: 0x88, FlagForced: 0x55AA, DefaultDuration: 0x23E383, Video: 0xE0, Audio: 0xE1,
    PixelWidth: 0xB0, PixelHeight: 0xBA, SamplingFrequency: 0xB5, Channels: 0x9F,
    ContentEncodings: 0x6D80, ContentEncoding: 0x6240, ContentCompression: 0x5034, ContentCompAlgo: 0x4254, ContentCompSettings: 0x4255,
    Cues: 0x1C53BB6B, CuePoint: 0xBB, CueTime: 0xB3, CueTrackPositions: 0xB7, CueTrack: 0xF7, CueClusterPosition: 0xF1,
    Cluster: 0x1F43B675, Timecode: 0xE7, SimpleBlock: 0xA3, BlockGroup: 0xA0, Block: 0xA1, BlockDuration: 0x9B, ReferenceBlock: 0xFB
  };

  /* Lee un ID EBML (incluye el marcador). Devuelve null si faltan bytes. */
  function readId(b, p) {
    if (p >= b.length) return null;
    var first = b[p], len = 0;
    for (var m = 0x80; m >= 0x10 && !(first & m); m >>= 1) len++;
    len++;
    if (len > 4 || first === 0) return { bad: true };
    if (p + len > b.length) return null;
    var v = 0;
    for (var i = 0; i < len; i++) v = v * 256 + b[p + i];
    return { id: v, len: len };
  }

  /* Lee un tamaño EBML (sin el marcador). size = -1 si es "desconocido". */
  function readSize(b, p) {
    if (p >= b.length) return null;
    var first = b[p], len = 1, m = 0x80;
    while (len <= 8 && !(first & m)) { len++; m >>= 1; }
    if (len > 8) return { bad: true };
    if (p + len > b.length) return null;
    var v = first & (m - 1), allOnes = v === m - 1;
    for (var i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xFF) allOnes = false; }
    return { size: allOnes ? -1 : v, len: len };
  }

  function uint(b, p, n) { var v = 0; for (var i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; }
  function float(b, p, n) {
    var dv = new DataView(b.buffer, b.byteOffset + p, n);
    return n === 4 ? dv.getFloat32(0) : dv.getFloat64(0);
  }
  function str(b, p, n) {
    var s = b.subarray(p, p + n);
    try { return new TextDecoder('utf-8').decode(s).replace(/\0+$/, ''); } catch (e) { return ''; }
  }

  /* Recorre los hijos de un elemento [start, end) */
  function children(b, start, end, cb) {
    var p = start;
    while (p < end) {
      var id = readId(b, p); if (!id || id.bad) return;
      var sz = readSize(b, p + id.len); if (!sz || sz.bad) return;
      var data = p + id.len + sz.len;
      var size = sz.size < 0 ? end - data : sz.size;
      if (data + size > end) size = end - data;
      if (cb(id.id, data, size) === false) return;
      p = data + size;
    }
  }

  function parseTrack(b, s, n) {
    var t = { number: 0, type: 0, codec: '', priv: null, lang: 'und', name: '', def: true, forced: false, defaultDurationNs: 0, width: 0, height: 0, rate: 0, channels: 0, strip: null };
    children(b, s, s + n, function (id, d, sz) {
      if (id === ID.TrackNumber) t.number = uint(b, d, sz);
      else if (id === ID.TrackType) t.type = uint(b, d, sz);
      else if (id === ID.CodecID) t.codec = str(b, d, sz);
      else if (id === ID.CodecPrivate) t.priv = b.slice(d, d + sz);
      else if (id === ID.Language) t.lang = str(b, d, sz);
      else if (id === ID.LanguageIETF) t.langIetf = str(b, d, sz);
      else if (id === ID.Name) t.name = str(b, d, sz);
      else if (id === ID.FlagDefault) t.def = uint(b, d, sz) === 1;
      else if (id === ID.FlagForced) t.forced = uint(b, d, sz) === 1;
      else if (id === ID.DefaultDuration) t.defaultDurationNs = uint(b, d, sz);
      else if (id === ID.Video) children(b, d, d + sz, function (i2, d2, s2) {
        if (i2 === ID.PixelWidth) t.width = uint(b, d2, s2);
        else if (i2 === ID.PixelHeight) t.height = uint(b, d2, s2);
      });
      else if (id === ID.Audio) children(b, d, d + sz, function (i2, d2, s2) {
        if (i2 === ID.SamplingFrequency) t.rate = float(b, d2, s2);
        else if (i2 === ID.Channels) t.channels = uint(b, d2, s2);
      });
      else if (id === ID.ContentEncodings) children(b, d, d + sz, function (i2, d2, s2) {
        if (i2 !== ID.ContentEncoding) return;
        children(b, d2, d2 + s2, function (i3, d3, s3) {
          if (i3 !== ID.ContentCompression) return;
          var algo = 0, settings = null;
          children(b, d3, d3 + s3, function (i4, d4, s4) {
            if (i4 === ID.ContentCompAlgo) algo = uint(b, d4, s4);
            else if (i4 === ID.ContentCompSettings) settings = b.slice(d4, d4 + s4);
          });
          if (algo === 3 && settings) t.strip = settings; /* "header stripping": hay que volver a anteponer estos bytes */
          else t.unsupportedCompression = true;
        });
      });
    });
    return t;
  }

  /* Cabecera: necesita los primeros bytes del archivo (hasta el primer Cluster) */
  function parseHeader(b) {
    var p = 0, h = { timecodeScale: 1000000, duration: 0, tracks: [], cuesPos: -1, firstCluster: -1, segStart: -1, segSize: -1 };
    var id = readId(b, p);
    if (!id || id.id !== ID.EBML) throw new Error('No es un archivo Matroska');
    var sz = readSize(b, p + id.len);
    p += id.len + sz.len + sz.size;
    id = readId(b, p);
    if (!id || id.id !== ID.Segment) throw new Error('Segmento Matroska no encontrado');
    sz = readSize(b, p + id.len);
    h.segStart = p + id.len + sz.len;
    h.segSize = sz.size;
    p = h.segStart;
    while (p < b.length) {
      id = readId(b, p); if (!id || id.bad) break;
      sz = readSize(b, p + id.len); if (!sz || sz.bad) break;
      var d = p + id.len + sz.len;
      if (id.id === ID.Cluster) { h.firstCluster = p; break; }
      if (sz.size < 0 || d + sz.size > b.length) {
        if (id.id === ID.Tracks || id.id === ID.Info) throw new Error('Cabecera incompleta');
        p = d + Math.max(0, sz.size); continue;
      }
      if (id.id === ID.Info) children(b, d, d + sz.size, function (i2, d2, s2) {
        if (i2 === ID.TimecodeScale) h.timecodeScale = uint(b, d2, s2);
        else if (i2 === ID.Duration) h.durationRaw = float(b, d2, s2);
      });
      else if (id.id === ID.Tracks) children(b, d, d + sz.size, function (i2, d2, s2) {
        if (i2 === ID.TrackEntry) h.tracks.push(parseTrack(b, d2, s2));
      });
      else if (id.id === ID.SeekHead) children(b, d, d + sz.size, function (i2, d2, s2) {
        if (i2 !== ID.Seek) return;
        var sid = 0, spos = -1;
        children(b, d2, d2 + s2, function (i3, d3, s3) {
          if (i3 === ID.SeekID) sid = uint(b, d3, s3);
          else if (i3 === ID.SeekPosition) spos = uint(b, d3, s3);
        });
        if (sid === ID.Cues && spos >= 0) h.cuesPos = h.segStart + spos;
      });
      p = d + sz.size;
    }
    if (h.durationRaw) h.duration = h.durationRaw * h.timecodeScale / 1e9;
    return h;
  }

  /* Interpreta un elemento Cues que empieza en b[p] */
  function parseCuesAt(b, p, segStart, tcScale) {
    var id = readId(b, p); if (!id || id.id !== ID.Cues) return null;
    var sz = readSize(b, p + id.len); if (!sz || sz.bad || sz.size <= 0) return null;
    var d = p + id.len + sz.len, end = Math.min(b.length, d + sz.size);
    var pts = [];
    children(b, d, end, function (i2, d2, s2) {
      if (i2 !== ID.CuePoint) return;
      var t = -1, pos = -1;
      children(b, d2, d2 + s2, function (i3, d3, s3) {
        if (i3 === ID.CueTime) t = uint(b, d3, s3);
        else if (i3 === ID.CueTrackPositions && pos < 0) children(b, d3, d3 + s3, function (i4, d4, s4) {
          if (i4 === ID.CueClusterPosition) pos = uint(b, d4, s4);
        });
      });
      if (t >= 0 && pos >= 0) pts.push({ t: t * tcScale / 1e9, pos: segStart + pos });
    });
    if (pts.length < 2) return null;
    for (var i = 1; i < pts.length; i++) if (pts[i].t < pts[i - 1].t) return null;
    return pts;
  }

  /* Busca el índice dentro de un trozo (por ejemplo los últimos MB del archivo) */
  function findCues(b, segStart, tcScale) {
    var best = null;
    for (var i = 0; i < b.length - 4; i++) {
      if (b[i] === 0x1C && b[i + 1] === 0x53 && b[i + 2] === 0xBB && b[i + 3] === 0x6B) {
        var c = parseCuesAt(b, i, segStart, tcScale);
        if (c && (!best || c.length > best.length)) best = c;
      }
    }
    return best;
  }

  /* Lector incremental de clusters: se le pasan trozos consecutivos del archivo y devuelve frames */
  function ClusterReader(header, startPos) {
    this.h = header;
    this.tracks = {};
    var self = this;
    header.tracks.forEach(function (t) { self.tracks[t.number] = t; });
    this.buf = new Uint8Array(0);
    this.pos = startPos;      /* posición absoluta del primer byte de buf */
    this.clusterTime = 0;
    this.skip = 0;            /* bytes por saltar (elementos que no interesan) */
    this.synced = false;
  }

  ClusterReader.prototype.push = function (chunk) {
    var frames = [];
    if (this.skip) {
      var s = Math.min(this.skip, chunk.length);
      this.skip -= s; this.pos += s; chunk = chunk.subarray(s);
    }
    var b;
    if (this.buf.length) { b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length); }
    else b = chunk;
    var p = 0;
    while (p < b.length) {
      if (!this.synced) {
        /* Buscar el inicio de un Cluster */
        var f = -1;
        for (var i = p; i < b.length - 4; i++) if (b[i] === 0x1F && b[i + 1] === 0x43 && b[i + 2] === 0xB6 && b[i + 3] === 0x75) { f = i; break; }
        if (f < 0) { p = Math.max(p, b.length - 4); break; }
        p = f; this.synced = true;
      }
      var id = readId(b, p);
      if (id === null) break;
      if (id.bad) { this.synced = false; p++; continue; }
      var sz = readSize(b, p + id.len);
      if (sz === null) break;
      if (sz.bad) { this.synced = false; p++; continue; }
      var d = p + id.len + sz.len;
      var e = id.id;
      if (e === ID.Cluster) { p = d; continue; }          /* entrar al cluster */
      if (e === ID.Timecode) {
        if (d + sz.size > b.length) break;
        this.clusterTime = uint(b, d, sz.size); p = d + sz.size; continue;
      }
      if (e === ID.SimpleBlock || e === ID.BlockGroup) {
        if (sz.size < 0 || sz.size > 64 * 1024 * 1024) { this.synced = false; p++; continue; }
        if (d + sz.size > b.length) break;                /* falta el resto del bloque */
        if (e === ID.SimpleBlock) this.block(b, d, sz.size, null, false, frames);
        else {
          var blk = -1, blkSize = 0, dur = null, ref = false;
          children(b, d, d + sz.size, function (i2, d2, s2) {
            if (i2 === ID.Block) { blk = d2; blkSize = s2; }
            else if (i2 === ID.BlockDuration) dur = uint(b, d2, s2);
            else if (i2 === ID.ReferenceBlock) ref = true;
          });
          if (blk >= 0) this.block(b, blk, blkSize, dur, !ref, frames, true);
        }
        p = d + sz.size; continue;
      }
      /* Cualquier otro elemento (Cues, Tags, Void, CRC...) se salta */
      if (sz.size < 0) { this.synced = false; p++; continue; }
      if (d + sz.size > b.length) { this.skip = d + sz.size - b.length; p = b.length; break; }
      p = d + sz.size;
    }
    this.pos += p;
    this.buf = b.slice(p);
    return frames;
  };

  ClusterReader.prototype.block = function (b, d, size, durTc, keyFromGroup, out, isGroup) {
    var tn = readSize(b, d); if (!tn || tn.bad) return;
    var track = this.tracks[tn.size]; if (!track) return;
    var p = d + tn.len;
    var rel = (b[p] << 8) | b[p + 1]; if (rel & 0x8000) rel -= 0x10000;
    var flags = b[p + 2];
    p += 3;
    var key = isGroup ? keyFromGroup : !!(flags & 0x80);
    var scale = this.h.timecodeScale / 1e6;                 /* a milisegundos */
    var pts = (this.clusterTime + rel) * scale;
    var end = d + size;
    var lacing = (flags >> 1) & 3;
    var sizes = [];
    if (lacing === 0) sizes.push(end - p);
    else {
      var count = b[p] + 1; p++;
      if (lacing === 1) {        /* Xiph */
        var total = 0;
        for (var i = 0; i < count - 1; i++) { var s = 0, v; do { v = b[p++]; s += v; } while (v === 255); sizes.push(s); total += s; }
        sizes.push(end - p - total);
      } else if (lacing === 2) { /* tamaño fijo */
        var each = Math.floor((end - p) / count);
        for (var j = 0; j < count; j++) sizes.push(each);
      } else {                   /* EBML */
        var first = readSize(b, p); p += first.len; sizes.push(first.size);
        var tot = first.size, last = first.size;
        for (var k = 1; k < count - 1; k++) {
          var r = readSize(b, p); var n = r.len; var raw = r.size;
          var bias = Math.pow(2, 7 * n - 1) - 1;
          last = last + (raw - bias); p += n; sizes.push(last); tot += last;
        }
        sizes.push(end - p - tot);
      }
    }
    var frameMs = track.defaultDurationNs ? track.defaultDurationNs / 1e6 : (track.frameMs || 0);
    for (var f = 0; f < sizes.length; f++) {
      var data = b.subarray(p, p + sizes[f]);
      p += sizes[f];
      if (track.strip) { var full = new Uint8Array(track.strip.length + data.length); full.set(track.strip); full.set(data, track.strip.length); data = full; }
      else data = data.slice();
      out.push({ track: track.number, type: track.type, pts: pts + f * frameMs, key: key, data: data, dur: durTc != null ? durTc * scale : null });
    }
  };

  return { ID: ID, parseHeader: parseHeader, findCues: findCues, parseCuesAt: parseCuesAt, ClusterReader: ClusterReader, readId: readId, readSize: readSize };
})();

if (typeof module !== 'undefined') module.exports = MKV;
