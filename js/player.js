'use strict';
/* Reproductor de Aurora Móvil.
   - 'html': <video> nativo (HLS en vivo y MP4 en iPhone; en la PC el HLS usa hls.js)
   - 'mse' : modo compatible para .mkv (Safari no abre MKV): se convierte a MP4 en el teléfono
   Reintentos automáticos, pistas de audio/subtítulos y subtítulos externos. */

var Player = {
  video: null,
  mode: 'html',
  mse: null,
  hls: null,
  url: null,
  opts: {},
  state: 'idle',            // idle | loading | playing | paused | ended | error
  buffering: false,
  attempts: 0,
  maxAttempts: 4,
  token: 0,
  retryTimer: null,
  lastTime: 0,
  lastProgressAt: 0,
  bufferStart: 0,
  loadStart: 0,
  listener: {},
  sel: { audio: null, text: null },
  textMode: 'off',
  externalName: '',
  seekable: true,

  init: function (video) {
    this.video = video;
    var self = this;
    setInterval(function () { self.watchdog(); }, 2000);
  },

  setListener: function (l) { this.listener = l || {}; },
  emit: function (name, a, b) { var fn = this.listener[name]; if (fn) { try { fn(a, b); } catch (e) { console.error(e); } } },
  setState: function (s) { this.state = s; this.emit('onState', s); },
  status: function (m) { this.emit('onStatus', m || ''); },
  isActive: function () { return this.state !== 'idle' && this.state !== 'error'; },

  play: function (url, opts) {
    this.stop();
    this.url = url;
    this.opts = opts || {};
    this.attempts = 0;
    this.lastTime = 0;
    this.sel = { audio: null, text: null };
    this.textMode = 'off';
    this.externalName = '';
    this.mode = 'html';
    this.seekable = !this.opts.live;
    Subs.disableExternal();
    var self = this, token = ++this.token;
    this.setState('loading');
    this.loadStart = Date.now();
    /* formatos que Safari no abre (MKV, AVI): si fallan, se ofrecen alternativas en vez de reintentar */
    /* Formatos de película/serie que Safari no reproduce como archivo: MKV, AVI (DivX/Xvid), TS suelto y otros antiguos.
       (La TV en vivo en .ts/.m3u8 no entra aquí: se reproduce por HLS.) */
    this.isMkvUrl = !this.opts.live && /\.(mkv|avi|ts|wmv|flv|mpg|mpeg|divx|xvid|3gp)(\?|$)/i.test(url.split('#')[0]);
    this.hasPlayed = false;
    clearTimeout(this.mkvTimer);
    this.detectMkv(url).then(function (kind) {
      if (token !== self.token) return;
      /* 'mkv': se puede leer y convertir (modo compatible)
         'blocked': el servidor no deja leerlo desde la página: se intenta igual con el reproductor nativo
         (a veces el ".mkv" es en realidad un MP4); si falla, se ofrecen alternativas */
      if (kind === 'mkv' && Settings.get('compatMode') && MsePlayer.supported()) self.mode = 'mse';
      self.open(self.opts.startAt || 0);
    });
  },

  /* ¿Es realmente un MKV? Se mira la firma del archivo (no el nombre).
     Devuelve 'mkv', 'other' (otro formato) o 'blocked' (no se puede leer por CORS o red). */
  detectMkv: function (url) {
    /* solo los .mkv pueden ser en realidad MP4 disfrazados o convertirse en el teléfono */
    if (!this.isMkvUrl || !/\.mkv(\?|$)/i.test(url.split('#')[0])) return Promise.resolve('other');
    return new Promise(function (resolve) {
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      /* texto "binario": permite leer los primeros bytes mientras descarga y cortar enseguida.
         Sin cabecera Range, para no provocar el preflight de CORS. */
      x.overrideMimeType('text/plain; charset=x-user-defined');
      x.timeout = 15000;
      var done = false;
      function check() {
        if (done) return;
        var s = x.responseText || '';
        if (s.length < 4) return;
        done = true;
        var ok = (s.charCodeAt(0) & 255) === 0x1A && (s.charCodeAt(1) & 255) === 0x45 && (s.charCodeAt(2) & 255) === 0xDF && (s.charCodeAt(3) & 255) === 0xA3;
        try { x.abort(); } catch (e) {}
        resolve(ok ? 'mkv' : 'other');
      }
      x.onprogress = check;
      x.onload = check;
      x.onerror = x.ontimeout = function () { if (!done) { done = true; resolve('blocked'); } };
      x.send();
      setTimeout(function () { if (!done) { done = true; try { x.abort(); } catch (e) {} resolve('blocked'); } }, 8000);
    });
  },

  open: function (startAt) {
    this.loadStart = Date.now();
    this.lastProgressAt = Date.now();
    this.buffering = true;
    this.bufferStart = Date.now();
    this.setState('loading');
    if (this.mode === 'mse') this.openMse(startAt); else this.openHtml(startAt);
  },

  bindVideo: function (token) {
    var v = this.video, self = this;
    v.onplaying = function () {
      if (token !== self.token) return;
      self.buffering = false; self.emit('onBuffering', false);
      if (self.state === 'loading') self.onStarted(); else if (self.state !== 'paused') self.setState('playing');
    };
    v.onwaiting = function () { if (token !== self.token) return; self.buffering = true; self.bufferStart = Date.now(); self.emit('onBuffering', true); };
    v.ontimeupdate = function () { if (token === self.token) self.onTime(v.currentTime * 1000); };
    v.onpause = function () { if (token === self.token && self.state === 'playing' && !v.ended) self.setState('paused'); };
    v.onplay = function () { if (token === self.token && self.state === 'paused') self.setState('playing'); };
    v.onended = function () { if (token === self.token) self.onEnded(); };
    v.onerror = function () {
      if (token !== self.token) return;
      var code = v.error && v.error.code;
      /* MKV que el navegador no sabe abrir: no tiene sentido reintentar, se ofrecen alternativas */
      if (self.isMkvUrl && self.mode === 'html' && (code === 3 || code === 4)) { self.mkvUnplayable(); return; }
      self.fail('video:' + code);
    };
    v.onloadedmetadata = function () { if (token === self.token) self.emit('onTracks', self.tracks()); };
    return v;
  },

  openHtml: function (startAt) {
    var self = this, token = ++this.token;
    var v = this.bindVideo(token);
    var url = this.url;
    var start = function () {
      if (token === self.token && startAt > 1 && !self.opts.live) { try { v.currentTime = startAt; } catch (e) {} }
    };
    v.addEventListener('loadedmetadata', start, { once: true });
    var nativeHls = v.canPlayType('application/vnd.apple.mpegurl');
    if (/\.m3u8(\?|$)/i.test(url) && !nativeHls) {
      /* PC sin HLS nativo: hls.js */
      this.loadHlsJs().then(function () {
        if (token !== self.token) return;
        var hls = self.hls = new Hls(DEV_PROXY ? { xhrSetup: function (xhr, u) { xhr.open('GET', U.proxied(u), true); } } : {});
        hls.on(Hls.Events.ERROR, function (e, d) { if (d.fatal && token === self.token) self.fail('hls:' + d.details); });
        hls.loadSource(url);
        hls.attachMedia(v);
        self.tryPlay();
      }).catch(function () { if (token === self.token) self.fail('hls.js'); });
      return;
    }
    v.src = url;
    this.tryPlay();
    /* Un MKV/AVI que no arranca en 10 s: Safari a veces se queda "cargando" sin dar error */
    if (this.isMkvUrl && !this.hasPlayed) {
      clearTimeout(this.mkvTimer);
      this.mkvTimer = setTimeout(function () {
        if (token === self.token && !self.hasPlayed && self.state === 'loading') self.mkvUnplayable();
      }, 10000);
    }
  },

  openMse: function (startAt) {
    var self = this, token = ++this.token;
    var v = this.bindVideo(token);
    var mse = this.mse = new MsePlayer(v, this.url, { onError: function (m) { if (token === self.token) self.fail('mse:' + m); } });
    mse.open(startAt).then(function () {
      if (token !== self.token) return;
      self.tryPlay();
    }).catch(function (e) {
      if (token !== self.token) return;
      console.warn('Modo compatible:', e && e.message);
      self.mkvUnplayable();
    });
  },

  mkvUnplayable: function () {
    clearTimeout(this.mkvTimer);
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.closeBackend();
    this.setState('error');
    this.emit('onMkvBlocked', this.url);
  },

  tryPlay: function () {
    var p = this.video.play();
    var self = this;
    if (p && p.catch) p.catch(function (e) {
      /* iOS puede exigir un toque del usuario para reproducir con sonido */
      if (e && e.name === 'NotAllowedError') { self.setState('paused'); self.emit('onNeedTap'); }
    });
  },

  loadHlsJs: function () {
    if (window.Hls) return Promise.resolve();
    if (this._hls) return this._hls;
    this._hls = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    return this._hls;
  },

  onStarted: function () {
    this.hasPlayed = true;
    clearTimeout(this.mkvTimer);
    this.lastProgressAt = Date.now();
    this.setState('playing');
    var self = this;
    setTimeout(function () { if (self.isActive()) self.applyTracks(); }, 800);
  },

  onTime: function (ms) {
    var advancing = ms !== this.lastTime;
    if (advancing) this.lastProgressAt = Date.now();
    this.lastTime = ms;
    if (this.buffering && advancing && !this.video.paused) { this.buffering = false; this.emit('onBuffering', false); }
    if (this.state === 'loading' && advancing) this.onStarted();
    Subs.tick(ms / 1000);
    this.emit('onTime', ms / 1000);
  },

  onEnded: function () {
    if (this.opts.live) { this.fail('live-ended'); return; }
    this.setState('ended');
    Subs.clear();
    this.emit('onEnded');
  },

  fail: function (reason) {
    if (this.state === 'idle' || this.retryTimer) return;
    console.warn('Player fail:', reason);
    /* MKV/AVI que nunca llegó a reproducirse: reintentar no sirve, se ofrecen alternativas (VLC, MP4) */
    if (this.isMkvUrl && this.mode === 'html' && !this.hasPlayed) { this.mkvUnplayable(); return; }
    var pos = this.opts.live ? 0 : (this.lastTime / 1000 || this.opts.startAt || 0);
    this.closeBackend();
    if (this.attempts >= this.maxAttempts) {
      this.setState('error');
      this.status('');
      this.emit('onError', 'No se pudo reproducir (' + this.explain(reason) + ').');
      return;
    }
    this.attempts++;
    this.status('Reconectando… (' + this.attempts + '/' + this.maxAttempts + ')');
    this.setState('loading');
    var self = this;
    this.retryTimer = setTimeout(function () {
      self.retryTimer = null;
      if (self.state === 'idle') return;
      self.open(pos);
    }, [1000, 2500, 5000, 9000][this.attempts - 1] || 9000);
  },

  /* Traduce el motivo técnico a algo legible (para diagnosticar desde una captura) */
  explain: function (reason) {
    var m = /^video:(\d)/.exec(reason || '');
    if (m) return { 1: 'carga cancelada', 2: 'error de red', 3: 'error al decodificar', 4: 'formato no soportado o sin acceso' }[m[1]] + ', código ' + m[1];
    if (/timeout-carga/.test(reason)) return 'el servidor no respondió a tiempo';
    if (/buffer-atascado|congelado/.test(reason)) return 'el video se quedó sin datos';
    if (/^hls/.test(reason)) return 'error de transmisión HLS';
    return reason || 'motivo desconocido';
  },

  watchdog: function () {
    if ((this.state !== 'loading' && this.state !== 'playing') || this.retryTimer) return;
    var now = Date.now();
    if (this.state === 'loading') { if (now - this.loadStart > 40000) this.fail('timeout-carga'); return; }
    if (this.buffering) { if (now - this.bufferStart > 30000) this.fail('buffer-atascado'); }
    else if (!this.video.paused && now - this.lastProgressAt > 20000) this.fail('video-congelado');
  },

  closeBackend: function () {
    this.token++;
    if (this.mse) { try { this.mse.destroy(); } catch (e) {} this.mse = null; }
    if (this.hls) { try { this.hls.destroy(); } catch (e) {} this.hls = null; }
    var v = this.video;
    if (!v) return;
    v.onplaying = v.onwaiting = v.ontimeupdate = v.onended = v.onerror = v.onloadedmetadata = v.onpause = v.onplay = null;
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
  },

  stop: function () {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.state !== 'idle') this.closeBackend();
    this.state = 'idle';
    this.buffering = false;
    Subs.disableExternal();
    this.status('');
  },

  pause: function () { try { this.video.pause(); } catch (e) {} if (this.state === 'playing') this.setState('paused'); },
  resume: function () {
    if (this.state === 'error' || this.state === 'ended') { this.attempts = 0; this.open(this.state === 'ended' || this.opts.live ? 0 : this.lastTime / 1000); return; }
    this.tryPlay();
    this.lastProgressAt = Date.now();
    if (this.state === 'paused') this.setState('playing');
  },
  toggle: function () { if (this.video.paused) this.resume(); else this.pause(); },

  time: function () { return this.lastTime / 1000; },
  duration: function () {
    if (this.mse && this.mse.duration) return this.mse.duration;
    var d = this.video ? this.video.duration : 0;
    return isFinite(d) ? d : 0;
  },

  seekTo: function (sec) {
    if (this.opts.live) return;
    var dur = this.duration();
    sec = Math.max(0, dur ? Math.min(sec, dur - 2) : sec);
    this.lastTime = sec * 1000;
    this.lastProgressAt = Date.now();
    Subs.clear();
    if (this.mode === 'mse') { if (this.mse && this.mse.h) this.mse.seekTo(sec); return; }
    try { this.video.currentTime = sec; } catch (e) {}
  },

  /* ---------- Pistas ---------- */
  tracks: function () {
    var out = { audio: [], text: [] }, self = this, v = this.video;
    if (this.mode === 'mse') {
      if (!this.mse || !this.mse.h) return out;
      out.audio = this.mse.audioTracks();
      out.text = this.mse.textTracks();
      out.text.forEach(function (x) { x.active = self.textMode === 'embedded' && self.sel.text === x.index; });
      return out;
    }
    if (v && v.audioTracks) {
      for (var i = 0; i < v.audioTracks.length; i++) {
        var a = v.audioTracks[i];
        out.audio.push({ index: i, lang: a.language, label: a.label || U.langName(a.language) || ('Pista ' + (i + 1)), active: a.enabled });
      }
    }
    if (v && v.textTracks) {
      for (var j = 0; j < v.textTracks.length; j++) {
        var t = v.textTracks[j];
        if (t.kind !== 'subtitles' && t.kind !== 'captions') continue;
        out.text.push({ index: j, lang: t.language, label: t.label || U.langName(t.language) || ('Subtítulos ' + (j + 1)), active: t.mode === 'showing' });
      }
    }
    return out;
  },

  setAudio: function (index) {
    this.sel.audio = index;
    if (this.mode === 'mse') { if (this.mse) this.mse.setAudio(index); return; }
    var at = this.video.audioTracks;
    if (!at) return;
    for (var i = 0; i < at.length; i++) at[i].enabled = i === index;
  },

  setText: function (index, remember) {
    if (remember !== false) this.sel.text = index;
    if (index == null || index < 0) { this.subtitlesOff(); return; }
    Subs.disableExternal();
    this.textMode = 'embedded';
    if (this.mode === 'mse') { if (this.mse) Subs.setExternal(this.mse.subCues(index)); return; }
    var tt = this.video.textTracks;
    for (var i = 0; i < tt.length; i++) tt[i].mode = i === index ? 'showing' : 'disabled';
  },

  setExternal: function (cues, name) {
    this.hideNativeText();
    Subs.setExternal(cues);
    this.textMode = 'external';
    this.externalName = name || 'Archivo externo';
    this.sel.text = -2;
  },

  hideNativeText: function () {
    var tt = this.video && this.video.textTracks;
    if (tt) for (var i = 0; i < tt.length; i++) tt[i].mode = 'disabled';
  },

  subtitlesOff: function () {
    this.sel.text = -1;
    this.textMode = 'off';
    this.hideNativeText();
    Subs.disableExternal();
  },

  applyTracks: function () {
    var t = this.tracks();
    if (this.sel.audio != null) this.setAudio(this.sel.audio);
    else if (this.mode !== 'mse') {
      var pref = Settings.get('audioLang');
      var a = pref !== 'orig' && t.audio.filter(function (x) { return U.langMatch(x.lang, pref); })[0];
      if (a && !a.active) this.setAudio(a.index);
    }
    if (this.textMode === 'external') this.hideNativeText();
    else if (this.sel.text != null) { if (this.sel.text >= 0) this.setText(this.sel.text, false); else this.subtitlesOff(); }
    else if (Settings.get('subsDefault') && t.text.length) {
      var sl = Settings.get('subsLang');
      var m = t.text.filter(function (x) { return U.langMatch(x.lang, sl); })[0] || t.text[0];
      this.setText(m.index, false);
    } else this.hideNativeText();
    this.emit('onTracks', this.tracks());
  }
};
