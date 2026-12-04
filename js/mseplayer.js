'use strict';
/* "Modo compatible": reproduce .mkv que el reproductor de Samsung no puede adelantar.
   Descarga el archivo por partes (HTTP Range), convierte .mkv → mp4 fragmentado en la TV
   y lo entrega al <video> mediante Media Source Extensions. Usa el índice (Cues) aunque esté
   al final del archivo para saltar a cualquier minuto. */

function MsePlayer(video, url, cb) {
  this.video = video;
  this.url = url;
  this.cb = cb || {};
  this.gen = 0;
  this.queues = { v: [], a: [] };
  this.subs = {};
  this.ended = false;
}

MsePlayer.CHUNK = 2 * 1024 * 1024;
MsePlayer.AHEAD = 40;     /* segundos de video a tener cargados por delante */
MsePlayer.BEHIND = 20;    /* segundos que se conservan por detrás */

/* En iPhone (iOS 17.1+) se usa ManagedMediaSource, la versión de Apple de Media Source Extensions */
MsePlayer.MS = window.ManagedMediaSource || window.MediaSource || null;

MsePlayer.supported = function () {
  try { return !!MsePlayer.MS && MsePlayer.MS.isTypeSupported('video/mp4; codecs="avc1.640028"'); }
  catch (e) { return false; }
};

/* Sigue la redirección del proveedor (suele mandar a otra dirección con token) y obtiene el tamaño
   sin cabeceras especiales, para no provocar la petición previa (preflight) de CORS. */
MsePlayer.prototype.resolve = function () {
  var self = this;
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest();
    x.open('GET', self.url, true);
    x.timeout = 20000;
    var done = false;
    x.onreadystatechange = function () {
      if (x.readyState === 2 && !done) {
        done = true;
        if (x.status >= 400 || x.status === 0) { x.abort(); return reject(new Error('El servidor respondió ' + x.status)); }
        if (x.responseURL) self.url = x.responseURL;
        var len = parseInt(x.getResponseHeader('Content-Length'), 10);
        if (len > 0) self.size = len;
        x.abort();
        resolve();
      }
    };
    x.onerror = function () { if (!done) { done = true; reject(new Error('Sin acceso al archivo (red o CORS)')); } };
    x.ontimeout = function () { if (!done) { done = true; reject(new Error('Tiempo agotado')); } };
    x.send();
  });
};

/* ---------- Descarga por rangos ---------- */
MsePlayer.prototype.get = function (start, end, gen) {
  var self = this;
  return new Promise(function (resolve, reject) {
    var tries = 0;
    function go() {
      var x = new XMLHttpRequest();
      self.xhr = x;
      x.open('GET', self.url, true);
      x.setRequestHeader('Range', 'bytes=' + start + '-' + (end != null ? end : ''));
      x.responseType = 'arraybuffer';
      x.timeout = 30000;
      x.onreadystatechange = function () {
        /* si el servidor ignora el rango (200) en una parte que no es el inicio, se descargaría todo el archivo */
        if (x.readyState === 2 && x.status === 200 && start > 0) { x.onabort = null; x.abort(); reject(new Error('El servidor no permite descargas por partes')); }
      };
      x.onload = function () {
        if (gen != null && gen !== self.gen) return reject(new Error('cancelado'));
        if (x.status !== 206 && x.status !== 200) return retry('HTTP ' + x.status);
        var cr = x.getResponseHeader('Content-Range');
        if (cr && !self.size) self.size = parseInt(cr.split('/')[1], 10);
        var data = new Uint8Array(x.response);
        /* si no se pudo leer el tamaño total y la respuesta vino corta, es el final del archivo */
        if (!self.size && end != null && data.length < end - start + 1) self.size = start + data.length;
        resolve(data);
      };
      x.onerror = function () { retry('red'); };
      x.ontimeout = function () { retry('tiempo agotado'); };
      x.onabort = function () { reject(new Error('cancelado')); };
      x.send();
    }
    function retry(why) {
      if (gen != null && gen !== self.gen) return reject(new Error('cancelado'));
      if (++tries > 4) return reject(new Error('No se pudo descargar (' + why + ')'));
      setTimeout(go, 800 * tries);
    }
    go();
  });
};

/* ---------- Apertura ---------- */
MsePlayer.prototype.open = function (startSec) {
  var self = this;
  return this.resolve().then(function () {
    return self.get(0, 2 * 1024 * 1024 - 1);
  }).then(function (head) {
    var h;
    try { h = MKV.parseHeader(head); }
    catch (e) {
      if (/incompleta/.test(e.message)) return self.get(0, 8 * 1024 * 1024 - 1).then(function (more) { return { head: more, h: MKV.parseHeader(more) }; });
      throw e;
    }
    return { head: head, h: h };
  }).then(function (r) {
    var h = self.h = r.h;
    var v = h.tracks.filter(function (t) { return t.type === 1 && t.codec === 'V_MPEG4/ISO/AVC' && t.priv; })[0];
    if (!v) throw new Error('Video no compatible con el modo compatible');
    if (v.unsupportedCompression) throw new Error('Compresión de pista no soportada');
    self.vt = v;
    self.audios = h.tracks.filter(function (t) { return t.type === 2 && /^A_(EAC3|AC3|AAC)/.test(t.codec) && !t.unsupportedCompression; });
    self.texts = h.tracks.filter(function (t) { return t.type === 17 && t.codec === 'S_TEXT/UTF8'; });
    self.audios.forEach(function (t) {
      var spf = /AAC/.test(t.codec) ? 1024 : 1536;
      t.frameMs = spf / (t.rate || 48000) * 1000;
    });
    /* Primeros frames de cada pista de audio: se necesitan para describir el códec (dec3/dac3) */
    var rd = new MKV.ClusterReader(h, h.firstCluster);
    var frames = rd.push(r.head.subarray(h.firstCluster));
    self.audios.forEach(function (t) {
      var f = frames.filter(function (x) { return x.track === t.number; })[0];
      self.describeAudio(t, f ? f.data : null);
    });
    self.audios = self.audios.filter(function (t) { return t.mime; });
    var pref = Settings.get('audioLang');
    var pick = self.audios.filter(function (t) { return pref !== 'orig' && (U.langMatch(t.lang, pref) || U.langMatch(t.langIetf, pref) || (pref === 'spa' && /espa|latino|castell/i.test(t.name)) || (pref === 'eng' && /ingl|english/i.test(t.name))); })[0];
    self.at = pick || self.audios.filter(function (t) { return t.def; })[0] || self.audios[0] || null;
    return self.loadCues();
  }).then(function () {
    self.duration = self.h.duration || (self.cues ? self.cues[self.cues.length - 1].t : 0);
    return self.setupMse();
  }).then(function () {
    self.seekTo(startSec || 0);
  });
};

MsePlayer.prototype.describeAudio = function (t, frame) {
  if (/EAC3/.test(t.codec)) {
    var d = frame && MP4.dec3(frame);
    if (!d || !MsePlayer.MS.isTypeSupported('audio/mp4; codecs="ec-3"')) return;
    t.entry = 'ec-3'; t.audioBox = d.box; t.channels = d.channels; t.rate = d.rate; t.mime = 'audio/mp4; codecs="ec-3"';
  } else if (/AC3/.test(t.codec)) {
    var c = frame && MP4.dac3(frame);
    if (!c || !MsePlayer.MS.isTypeSupported('audio/mp4; codecs="ac-3"')) return;
    t.entry = 'ac-3'; t.audioBox = c.box; t.channels = c.channels; t.rate = c.rate; t.mime = 'audio/mp4; codecs="ac-3"';
  } else if (/AAC/.test(t.codec) && t.priv) {
    var ot = t.priv[0] >> 3;
    t.entry = 'mp4a'; t.audioBox = MP4.esds(t.priv); t.mime = 'audio/mp4; codecs="mp4a.40.' + ot + '"';
    if (!MsePlayer.MS.isTypeSupported(t.mime)) t.mime = null;
  }
};

MsePlayer.prototype.loadCues = function () {
  var self = this, h = this.h;
  function fromTail() {
    var len = Math.min(16 * 1024 * 1024, self.size || 0);
    if (!len) return null;
    return self.get(self.size - len, self.size - 1).then(function (tail) {
      self.cues = MKV.findCues(tail, h.segStart, h.timecodeScale);
    });
  }
  if (h.cuesPos >= 0) {
    return this.get(h.cuesPos, h.cuesPos + 4 * 1024 * 1024 - 1).then(function (b) {
      self.cues = MKV.parseCuesAt(b, 0, h.segStart, h.timecodeScale);
      if (!self.cues) return fromTail();
    }).catch(fromTail);
  }
  return Promise.resolve(fromTail()).catch(function () { self.cues = null; });
};

MsePlayer.prototype.setupMse = function () {
  var self = this;
  return new Promise(function (resolve, reject) {
    var ms = self.ms = new MsePlayer.MS();
    /* ManagedMediaSource (iPhone) exige desactivar AirPlay para este video */
    if (window.ManagedMediaSource && ms instanceof window.ManagedMediaSource) self.video.disableRemotePlayback = true;
    ms.addEventListener('sourceopen', function () {
      try {
        if (self.duration) ms.duration = self.duration;
        self.vMime = 'video/mp4; codecs="' + MP4.avcCodec(self.vt.priv) + '"';
        self.sbV = ms.addSourceBuffer(self.vMime);
        if (self.at) self.sbA = ms.addSourceBuffer(self.at.mime);
        [['v', self.sbV], ['a', self.sbA]].forEach(function (p) {
          if (!p[1]) return;
          p[1].addEventListener('updateend', function () { self.pump(p[0]); });
          p[1].addEventListener('error', function () { console.warn('SourceBuffer error', p[0]); });
        });
        resolve();
      } catch (e) { reject(e); }
    }, { once: true });
    self.objectUrl = URL.createObjectURL(ms);
    self.video.src = self.objectUrl;
  });
};

MsePlayer.prototype.initSegments = function () {
  var vt = this.vt;
  this.queues.v.push(MP4.init({ kind: 'video', id: 1, timescale: 90000, width: vt.width || 1920, height: vt.height || 1080, avcC: vt.priv }));
  if (this.at && this.sbA) {
    this.queues.a.push(MP4.init({ kind: 'audio', id: 1, timescale: Math.round(this.at.rate || 48000), entry: this.at.entry, audioBox: this.at.audioBox, rate: Math.round(this.at.rate || 48000), channels: this.at.channels }));
  }
};

/* ---------- Cola de anexado a los SourceBuffer ---------- */
MsePlayer.prototype.sb = function (k) { return k === 'v' ? this.sbV : this.sbA; };

MsePlayer.prototype.pump = function (k) {
  var sb = this.sb(k), q = this.queues[k];
  if (!sb || sb.updating || !q.length) { this.maybeEnd(); return; }
  var item = q[0];
  try {
    if (item.remove) { q.shift(); sb.remove(item.from, item.to); return; }
    sb.appendBuffer(item);
    q.shift();
  } catch (e) {
    if (e.name === 'QuotaExceededError') {
      /* memoria llena: liberar lo ya visto y reintentar */
      var t = this.video.currentTime;
      if (t > 5) { try { sb.remove(0, Math.max(0, t - 5)); } catch (e2) {} }
      else setTimeout(this.pump.bind(this, k), 500);
    } else {
      console.warn('append', e);
      q.shift();
    }
  }
};

MsePlayer.prototype.push = function (k, data) {
  if (!this.sb(k)) return;
  this.queues[k].push(data);
  this.pump(k);
};

MsePlayer.prototype.pending = function () {
  return this.queues.v.length + this.queues.a.length + ((this.sbV && this.sbV.updating) ? 1 : 0) + ((this.sbA && this.sbA.updating) ? 1 : 0);
};

MsePlayer.prototype.bufferedAhead = function () {
  var v = this.video, t = v.currentTime, b = v.buffered;
  for (var i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i) - t;
  return 0;
};

/* ---------- Búsqueda ---------- */
MsePlayer.prototype.seekTo = function (t) {
  var self = this;
  var gen = ++this.gen;
  if (this.xhr) { try { this.xhr.abort(); } catch (e) {} }
  t = Math.max(0, Math.min(t, (this.duration || t + 1) - 2));
  var pos = this.h.firstCluster, cueT = 0;
  if (this.cues) {
    var lo = 0, hi = this.cues.length - 1, best = 0;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (this.cues[mid].t <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    pos = this.cues[best].pos; cueT = this.cues[best].t;
  } else if (this.duration && this.size && t > 0) {
    /* sin índice: estimación por posición en el archivo; el lector busca el siguiente Cluster */
    pos = Math.max(this.h.firstCluster, Math.floor(this.h.segStart + (t / this.duration) * (this.size - this.h.segStart)) - 4 * 1024 * 1024);
    this.approx = t;
  }
  this.reader = new MKV.ClusterReader(this.h, pos);
  if (!this.cues || t === 0) this.reader.synced = pos === this.h.firstCluster;
  else this.reader.synced = true;
  this.fetchPos = pos;
  this.gop = []; this.aq = []; this.needKey = true; this.ended = false; this.lastADts = null;
  this.queues.v = []; this.queues.a = [];
  ['v', 'a'].forEach(function (k) {
    var sb = self.sb(k);
    if (!sb) return;
    try { if (sb.updating) sb.abort(); } catch (e) {}
  });
  /* vaciar lo cargado y volver a anexar los segmentos de inicio */
  var dur = this.ms && this.ms.duration > 0 ? this.ms.duration : 1e6;
  this.queues.v.push({ remove: true, from: 0, to: dur });
  if (this.sbA) this.queues.a.push({ remove: true, from: 0, to: dur });
  this.initSegments();
  this.pump('v'); this.pump('a');
  this.seekTarget = t;
  try { this.video.currentTime = this.cues ? t : t; } catch (e) {}
  this.loop(gen);
  return cueT;
};

/* ---------- Bucle de descarga y conversión ---------- */
MsePlayer.prototype.loop = function (gen) {
  var self = this;
  if (gen !== this.gen || this.destroyed) return;
  if (this.size && this.fetchPos >= this.size) {
    this.flushGop(); this.flushAudio();
    this.ended = true; this.maybeEnd();
    return;
  }
  if (this.bufferedAhead() > MsePlayer.AHEAD || this.pending() > 6) {
    this.cleanup();
    setTimeout(function () { self.loop(gen); }, 700);
    return;
  }
  var end = this.fetchPos + MsePlayer.CHUNK - 1;
  if (this.size) end = Math.min(end, this.size - 1);
  this.get(this.fetchPos, end, gen).then(function (chunk) {
    if (gen !== self.gen || self.destroyed) return;
    self.fetchPos += chunk.length;
    var frames = self.reader.push(chunk);
    self.handle(frames);
    self.flushAudio();
    self.loop(gen);
  }).catch(function (e) {
    if (gen !== self.gen || self.destroyed || /cancelado/.test(e.message)) return;
    if (self.cb.onError) self.cb.onError(e.message);
  });
};

MsePlayer.prototype.handle = function (frames) {
  var vt = this.vt.number, at = this.at ? this.at.number : -1;
  for (var i = 0; i < frames.length; i++) {
    var f = frames[i];
    if (f.track === vt) {
      if (this.needKey) {
        if (!f.key) continue;
        this.needKey = false;
        /* Sin índice: el video empieza donde caiga el primer fotograma clave */
        if (this.approx != null) {
          var start = f.pts / 1000;
          if (start > this.approx) { try { this.video.currentTime = start; } catch (e) {} }
          this.approx = null;
        }
      }
      if (f.key && this.gop.length) this.flushGop();
      this.gop.push(f);
    } else if (f.track === at) {
      if (this.needKey) continue;
      this.aq.push(f);
    } else if (f.type === 17 && this.subs) {
      this.addSub(f);
    }
  }
};

/* Un GOP (desde un fotograma clave hasta el siguiente) = un fragmento de video */
MsePlayer.prototype.flushGop = function () {
  var gop = this.gop;
  if (!gop.length) return;
  this.gop = [];
  var sorted = gop.map(function (f) { return f.pts; }).sort(function (a, b) { return a - b; });
  var dts = sorted.map(function (p) { return Math.round(p * 90); });
  var fd = this.vt.defaultDurationNs ? Math.round(this.vt.defaultDurationNs / 1e6 * 90) : (dts.length > 1 ? dts[1] - dts[0] : 3003);
  var samples = gop.map(function (f, i) {
    return { cto: Math.round(f.pts * 90) - dts[i], dur: i < gop.length - 1 ? dts[i + 1] - dts[i] : fd, size: f.data.length, key: f.key };
  });
  this.push('v', MP4.fragment(1, dts[0], samples, gop.map(function (f) { return f.data; })));
};

MsePlayer.prototype.flushAudio = function () {
  var aq = this.aq;
  if (!aq || !aq.length || !this.at) return;
  this.aq = [];
  var rate = Math.round(this.at.rate || 48000), spf = Math.round(this.at.frameMs * rate / 1000);
  var self = this;
  var samples = aq.map(function (f, i) {
    var t = Math.round(f.pts * rate / 1000);
    var n = i < aq.length - 1 ? Math.round(aq[i + 1].pts * rate / 1000) : t + spf;
    return { t: t, cto: 0, dur: n - t, size: f.data.length, key: true };
  });
  this.push('a', MP4.fragment(1, samples[0].t, samples, aq.map(function (f) { return f.data; })));
};

MsePlayer.prototype.addSub = function (f) {
  var list = this.subs[f.track] = this.subs[f.track] || [];
  var s = f.pts / 1000, e = s + (f.dur != null ? f.dur / 1000 : 3);
  var text;
  try { text = new TextDecoder('utf-8').decode(f.data); } catch (x) { return; }
  /* insertar ordenado sin duplicar (al volver a leer tras una búsqueda) */
  var lo = 0, hi = list.length;
  while (lo < hi) { var m = (lo + hi) >> 1; if (list[m].s < s) lo = m + 1; else hi = m; }
  if (list[lo] && Math.abs(list[lo].s - s) < 0.001) return;
  list.splice(lo, 0, { s: s, e: e, text: text });
};

/* Libera lo que ya quedó atrás para no llenar la memoria de la TV */
MsePlayer.prototype.cleanup = function () {
  var t = this.video.currentTime;
  if (t < MsePlayer.BEHIND + 10) return;
  var self = this;
  ['v', 'a'].forEach(function (k) {
    var sb = self.sb(k);
    if (!sb || !sb.buffered.length) return;
    if (sb.buffered.start(0) < t - MsePlayer.BEHIND - 5) self.queues[k].push({ remove: true, from: 0, to: t - MsePlayer.BEHIND });
    self.pump(k);
  });
};

MsePlayer.prototype.maybeEnd = function () {
  if (!this.ended || !this.ms || this.ms.readyState !== 'open') return;
  if (this.pending()) return;
  try { this.ms.endOfStream(); } catch (e) {}
};

/* ---------- Pistas ---------- */
MsePlayer.prototype.trackLabel = function (t) {
  var lang = t.langIetf || t.lang;
  var base = lang && lang !== 'und' ? U.langName(lang) : '';
  if (t.name) {
    /* el nombre de la pista suele ser más claro ("Español Latino", "Inglés") */
    if (!base || t.name.toLowerCase().indexOf(base.toLowerCase()) >= 0) base = t.name;
    else base = base + ' · ' + t.name;
  }
  return base || ('Pista ' + t.number);
};

MsePlayer.prototype.audioTracks = function () {
  var self = this;
  return (this.audios || []).map(function (t) {
    return { index: t.number, lang: t.lang, label: self.trackLabel(t) + (t.codec === 'A_EAC3' ? ' · E-AC3' : t.codec === 'A_AC3' ? ' · AC3' : ''), active: self.at === t };
  });
};

MsePlayer.prototype.textTracks = function () {
  var self = this;
  return (this.texts || []).map(function (t) { return { index: t.number, lang: t.lang, label: self.trackLabel(t) + (t.forced ? ' (forzados)' : '') }; });
};

MsePlayer.prototype.setAudio = function (number) {
  var t = (this.audios || []).filter(function (x) { return x.number === number; })[0];
  if (!t || t === this.at || !this.sbA) return;
  if (t.mime !== this.at.mime) {
    if (this.sbA.changeType) { try { this.sbA.changeType(t.mime); } catch (e) { return; } }
    else return;
  }
  this.at = t;
  this.seekTo(this.video.currentTime);
};

MsePlayer.prototype.subCues = function (number) {
  return this.subs[number] = this.subs[number] || [];
};

MsePlayer.prototype.destroy = function () {
  this.destroyed = true;
  this.gen++;
  if (this.xhr) { try { this.xhr.abort(); } catch (e) {} }
  try { if (this.ms && this.ms.readyState === 'open') this.ms.endOfStream(); } catch (e) {}
  try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch (e) {}
  if (this.objectUrl) { try { URL.revokeObjectURL(this.objectUrl); } catch (e) {} }
};
