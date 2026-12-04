'use strict';
/* Pantalla del reproductor (táctil) */

var PlayerView = {
  open: false,
  ignorePop: false,
  ctx: null,

  init: function () {
    var self = this;
    var pv = this.pv = document.getElementById('pv');
    this.video = pv.querySelector('video');
    this.ui = pv.querySelector('.pv-ui');
    this.$ = function (s) { return pv.querySelector(s); };
    Player.init(this.video);
    this.$('[data-a=close]').innerHTML = U.icon('close');
    this.$('[data-a=pip]').innerHTML = U.icon('pip');
    this.$('[data-a=close]').addEventListener('click', function (e) { e.stopPropagation(); self.close(); });
    this.$('[data-a=pip]').addEventListener('click', function (e) { e.stopPropagation(); self.pip(); });
    this.slider = this.$('.pv-bar input');
    this.slider.addEventListener('input', function () {
      self.dragging = true;
      var d = Player.duration();
      self.$('.pv-cur').textContent = U.fmtTime(self.slider.value / 1000 * d);
      self.paintSlider();
      self.showUI(true);
    });
    this.slider.addEventListener('change', function () {
      self.dragging = false;
      var d = Player.duration();
      if (d && !self.ctx.live) Player.seekTo(self.slider.value / 1000 * d);
      self.showUI();
    });
    /* toque: mostrar/ocultar controles; doble toque a los lados: ±10 s */
    var lastTap = 0, tapTimer = null;
    pv.addEventListener('click', function (e) {
      if (e.target.closest('.pv-top, .pv-center, .pv-bottom')) return;
      var now = Date.now(), x = e.clientX / window.innerWidth;
      if (now - lastTap < 300 && !self.ctx.live && (x < 0.35 || x > 0.65)) {
        clearTimeout(tapTimer);
        lastTap = 0;
        self.skip(x < 0.5 ? -10 : 10);
        return;
      }
      lastTap = now;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(function () { if (self.uiShown) self.hideUI(); else self.showUI(); }, 260);
    });
    setInterval(function () { if (self.open && self.ctx && self.ctx.live && self.uiShown) self.renderLiveInfo(); }, 15000);
  },

  /* ---------- Abrir ---------- */
  playLive: function (list, index) {
    this.ctx = { live: true, list: list, index: index, item: list[index] };
    this.show();
    this.start(0);
  },
  playVod: function (o) {
    this.ctx = { live: false, list: o.list || [o.item], index: o.index || 0, item: o.item, series: o.series };
    this.show();
    this.start(o.startAt || 0);
  },

  show: function () {
    if (!this.open) {
      this.open = true;
      this.pv.classList.add('show');
    }
    Player.setListener(this.listener());
    this.renderControls();
    this.showUI();
  },

  close: function (fromPop) {
    if (!this.open) return;
    this.saveProgress(true);
    Player.stop();
    this.open = false;
    this.pv.classList.remove('show');
    this.hideUI();
    Subs.raise(false);
    clearTimeout(this.zapTimer);
    var t = Nav.top();
    if (t && t.onShow) t.onShow();
  },

  start: function (startAt) {
    var it = this.ctx.item, self = this;
    this.externals = [];
    this.epg = null;
    this.lastSave = 0;
    this.renderMeta();
    Player.play(App.provider.streamUrl(it), { live: this.ctx.live, startAt: startAt || 0 });
    if (this.ctx.live) {
      UserData.addRecentLive(it);
      if (App.provider.epg) App.provider.epg(it).then(function (l) { if (self.ctx.item === it) { self.epg = l || []; self.renderLiveInfo(); } });
    } else {
      if (it.type === 'episode' && this.ctx.series) UserData.setSeriesProgress(this.ctx.series, it);
      if (it.subs) Subs.load(it.subs).then(function (cues) { self.externals.push({ name: 'Subtítulo', cues: cues }); }).catch(function () {});
    }
  },

  listener: function () {
    var self = this;
    return {
      onState: function (s) {
        self.$('.pv-spinner').classList.toggle('show', s === 'loading');
        self.renderPlayBtn();
        if (s === 'paused') self.showUI(true);
        if (s === 'playing') { self.status(''); if (self.uiShown) self.showUI(); }
      },
      onBuffering: function (b) { self.$('.pv-spinner').classList.toggle('show', b || Player.state === 'loading'); },
      onTime: function (t) { self.onTime(t); },
      onStatus: function (m) { self.status(m); },
      onError: function (m) { self.$('.pv-spinner').classList.remove('show'); self.status(m + ' Toca ▶ para reintentar.', true); self.showUI(true); },
      onEnded: function () { self.onEnded(); },
      onNeedTap: function () { self.status('Toca ▶ para reproducir'); self.showUI(true); },
      onMkvBlocked: function (url) { self.$('.pv-spinner').classList.remove('show'); self.mkvOptions(url); },
      onTracks: function () {}
    };
  },

  status: function (m, keep) {
    var s = this.$('.pv-status');
    s.textContent = m || '';
    s.classList.toggle('show', !!m);
    clearTimeout(this.stTimer);
    if (m && !keep && !/Reconectando/.test(m)) this.stTimer = setTimeout(function () { s.classList.remove('show'); }, 3500);
  },

  /* ---------- Controles ---------- */
  renderControls: function () {
    var self = this, live = this.ctx.live;
    var c = this.$('.pv-center');
    c.innerHTML = live
      ? '<button class="icon-btn" data-c="prev">' + U.icon('prev') + '</button><button class="icon-btn big" data-c="play"></button><button class="icon-btn" data-c="next">' + U.icon('next') + '</button>'
      : '<button class="icon-btn" data-c="b10">' + U.icon('back10') + '</button><button class="icon-btn big" data-c="play"></button><button class="icon-btn" data-c="f10">' + U.icon('fwd10') + '</button>';
    var acts = [['audio', 'audio', 'Audio'], ['cc', 'subs', 'Subtítulos']];
    if (live) acts.push(['list', 'channels', 'Canales'], ['info', 'guide', 'Guía']);
    else if (this.ctx.list.length > 1) acts.push(['list', 'episodes', 'Episodios']);
    acts.push([UserData.isFav(this.favTarget() || {}) ? 'heartFill' : 'heart', 'fav', 'Favorito']);
    this.$('.pv-actions').innerHTML = acts.map(function (a) { return '<button data-c="' + a[1] + '">' + U.icon(a[0]) + '<span>' + a[2] + '</span></button>'; }).join('');
    this.pv.querySelectorAll('[data-c]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); self.action(b.getAttribute('data-c')); });
    });
    this.$('.pv-live').classList.toggle('hidden', !live);
    this.slider.disabled = live;
    this.renderPlayBtn();
  },

  renderPlayBtn: function () {
    var b = this.pv.querySelector('[data-c=play]');
    if (b) b.innerHTML = U.icon(Player.state === 'playing' || Player.state === 'loading' ? 'pause' : 'play');
  },

  action: function (a) {
    this.showUI();
    if (a === 'play') { Player.toggle(); this.renderPlayBtn(); }
    else if (a === 'b10') this.skip(-10);
    else if (a === 'f10') this.skip(10);
    else if (a === 'prev') this.zap(-1);
    else if (a === 'next') this.zap(1);
    else if (a === 'audio') this.audioSheet();
    else if (a === 'subs') this.subsSheet();
    else if (a === 'channels') this.channelSheet();
    else if (a === 'guide') this.guideSheet();
    else if (a === 'episodes') this.episodeSheet();
    else if (a === 'fav') { var t = this.favTarget(); if (t) { favToast(UserData.toggleFav(t)); this.renderControls(); } }
  },

  favTarget: function () { return this.ctx && (this.ctx.item.type === 'episode' ? this.ctx.series : this.ctx.item); },

  skip: function (sec) {
    if (this.ctx.live) return;
    Player.seekTo(Player.time() + sec);
    var el = this.$(sec < 0 ? '.pv-seek.l' : '.pv-seek.r');
    el.textContent = (sec < 0 ? '« ' : '') + Math.abs(sec) + ' s' + (sec > 0 ? ' »' : '');
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('show'); }, 700);
  },

  zap: function (d) {
    var list = this.ctx.list;
    if (list.length < 2) return;
    this.ctx.index = (this.ctx.index + d + list.length) % list.length;
    this.ctx.item = list[this.ctx.index];
    this.renderMeta();
    var self = this;
    clearTimeout(this.zapTimer);
    this.zapTimer = setTimeout(function () { self.start(0); }, 300);
  },

  pip: function () {
    var v = this.video;
    try {
      if (document.pictureInPictureElement) { document.exitPictureInPicture(); return; }
      if (v.requestPictureInPicture && document.pictureInPictureEnabled) { v.requestPictureInPicture().catch(function () { U.toast('Imagen en imagen no disponible para este video'); }); return; }
      if (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture')) { v.webkitSetPresentationMode('picture-in-picture'); return; }
    } catch (e) {}
    U.toast('Imagen en imagen no disponible');
  },

  showUI: function (sticky) {
    this.uiShown = true;
    this.ui.classList.add('show');
    Subs.raise(true);
    clearTimeout(this.uiTimer);
    var self = this;
    if (!sticky) this.uiTimer = setTimeout(function () { if (Player.state === 'playing' && !self.dragging && !Sheet.current) self.hideUI(); }, 4000);
  },
  hideUI: function () { this.uiShown = false; this.ui.classList.remove('show'); Subs.raise(false); },

  /* ---------- Información ---------- */
  renderMeta: function () {
    var it = this.ctx.item, title = it.name, sub = '';
    if (it.type === 'episode') { title = it.seriesName || (this.ctx.series && this.ctx.series.name) || it.name; sub = 'T' + it.season + ':E' + it.episode + ' · ' + it.name; }
    else if (this.ctx.live) sub = 'Canal ' + (it.num || this.ctx.index + 1);
    else sub = [it.year, it._info && it._info.genre].filter(Boolean).join(' · ');
    this.$('.pv-title b').textContent = title;
    this.$('.pv-title small').textContent = sub;
    this.$('.pv-cur').textContent = this.ctx.live ? '' : '0:00';
    this.$('.pv-dur').textContent = '';
    this.slider.value = 0; this.paintSlider();
  },

  renderLiveInfo: function () {
    var now = Date.now(), list = this.epg || [];
    var p = list.filter(function (x) { return x.start <= now && x.end > now; })[0];
    var it = this.ctx.item;
    if (p) {
      var nx = list[list.indexOf(p) + 1];
      this.$('.pv-title small').textContent = p.title + (nx ? ' · Después: ' + nx.title : '');
      this.$('.pv-cur').textContent = U.fmtClock(p.start);
      this.$('.pv-dur').textContent = U.fmtClock(p.end);
      this.slider.value = Math.round((now - p.start) / (p.end - p.start) * 1000);
    } else {
      this.$('.pv-title small').textContent = 'Canal ' + (it.num || this.ctx.index + 1);
      this.$('.pv-cur').textContent = ''; this.$('.pv-dur').textContent = '';
      this.slider.value = 0;
    }
    this.paintSlider();
  },

  paintSlider: function () { this.slider.style.setProperty('--p', (this.slider.value / 10) + '%'); },

  onTime: function (t) {
    if (this.ctx.live) return;
    var d = Player.duration();
    if (!this.dragging) {
      this.$('.pv-cur').textContent = U.fmtTime(t);
      this.$('.pv-dur').textContent = d ? '-' + U.fmtTime(d - t) : '';
      this.slider.value = d ? Math.round(t / d * 1000) : 0;
      this.paintSlider();
    }
    if (Date.now() - this.lastSave > 10000) { this.lastSave = Date.now(); this.saveProgress(); }
  },

  saveProgress: function (final) {
    if (!this.ctx || this.ctx.live) return;
    var t = Player.time(), d = Player.duration();
    if (d && t) UserData.setResume(this.ctx.item, t, d);
    if (final) UserData.saveNow();
  },

  onEnded: function () {
    var c = this.ctx;
    UserData.setResume(c.item, 0, 0);
    if (c.item.type === 'episode' && c.index < c.list.length - 1) {
      U.toast('Siguiente episodio…');
      c.index++; c.item = c.list[c.index];
      this.start(0);
    } else this.close();
  },

  /* ---------- MKV que Safari no puede abrir ---------- */
  mkvOptions: function (url) {
    var self = this, it = this.ctx.item;
    this.status('Safari no reproduce este formato (' + ((it.ext || 'MKV').toUpperCase()) + ').', true);
    this.showUI(true);
    var opts = [];
    var alt = it.type === 'movie' ? this.findMp4Version(it) : null;
    if (alt) opts.push({ label: 'Ver la versión MP4', sub: alt.name, action: function () { self.ctx.item = alt; self.ctx.list = [alt]; self.ctx.index = 0; self.start(0); } });
    opts.push({ label: 'Abrir en VLC', sub: 'App gratis del App Store: adelanta, cambia audio y subtítulos', action: function () {
      location.href = 'vlc://' + url;
    } });
    opts.push({ label: 'Abrir en VLC (otro método)', sub: 'Si la opción anterior no abre VLC', action: function () {
      location.href = 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(url);
    } });
    opts.push({ label: 'Copiar enlace para VLC', sub: 'En VLC: Red → Abrir transmisión de red → pegar', action: function () {
      self.copyText(url);
    } });
    opts.push({ label: 'Instalar VLC (App Store)', sub: 'Si "Abrir en VLC" dice "dirección no válida", primero instálala', action: function () {
      location.href = 'https://apps.apple.com/app/vlc-media-player/id650377962';
    } });
    opts.push({ label: 'Abrir en Infuse', sub: 'Otra app gratis del App Store', action: function () {
      location.href = 'infuse://x-callback-url/play?url=' + encodeURIComponent(url);
    } });
    opts.push({ label: 'Cerrar', action: function () { self.close(); } });
    Sheet.open({ title: 'No se puede reproducir aquí', subtitle: 'Este archivo es ' + ((it.ext || 'MKV').toUpperCase()) + '. Safari no lo reproduce y el servidor no permite convertirlo en el teléfono.', options: opts });
  },

  /* Copia texto al portapapeles (en http no existe navigator.clipboard: se usa un campo temporal) */
  copyText: function (text) {
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
      document.body.appendChild(ta);
      ta.focus();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
      ta.remove();
    } catch (e) {}
    if (!ok && navigator.clipboard) { navigator.clipboard.writeText(text).then(function () { U.toast('Enlace copiado'); }); return; }
    U.toast(ok ? 'Enlace copiado. Pégalo en VLC → Red → Abrir transmisión de red' : 'No se pudo copiar el enlace');
  },

  /* Busca la misma película en otro formato dentro del catálogo */
  findMp4Version: function (it) {
    var c = App.provider.cache && App.provider.cache.movie;
    if (!c) return null;
    function key(n) {
      return normText(n).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\b(19|20)\d\d\b/g, ' ')
        .replace(/\b(4k|uhd|hd|fhd|1080p?|720p?|latino|castellano|subtitulad[ao]|sub|dual|cam|tscam|hdr)\b/g, ' ')
        .replace(/[^a-z0-9ñ]+/g, ' ').trim();
    }
    var k = key(it.name), y = it.year;
    if (!k) return null;
    var best = null;
    for (var i = 0; i < c.items.length; i++) {
      var m = c.items[i];
      if (m === it || m.ext === 'mkv' || !m.ext) continue;
      if (key(m.name) !== k) continue;
      if (y && m.year && m.year !== y) continue;
      if (Parental.on() && Parental.isAdult(m)) continue;
      if (!best || (m.ext === 'mp4' && best.ext !== 'mp4')) best = m;
    }
    return best;
  },

  /* ---------- Menús ---------- */
  audioSheet: function () {
    var t = Player.tracks();
    if (t.audio.length < 2) return U.toast(t.audio.length ? 'Este video tiene una sola pista de audio' : 'No hay pistas de audio para elegir');
    Sheet.open({ title: 'Audio', options: t.audio.map(function (a) {
      return { label: a.label, check: a.active, action: function () { Player.setAudio(a.index); U.toast('Audio: ' + a.label); } };
    }) });
  },

  subsSheet: function () {
    var self = this, t = Player.tracks();
    var opts = [{ label: 'Desactivados', check: Player.textMode === 'off', action: function () { Player.subtitlesOff(); } }];
    t.text.forEach(function (x) { opts.push({ label: x.label, sub: 'Incluido en el video', check: x.active, action: function () { Player.setText(x.index); } }); });
    this.externals.forEach(function (e) { opts.push({ label: e.name, sub: 'Archivo', check: Player.textMode === 'external' && Player.externalName === e.name, action: function () { Player.setExternal(e.cues, e.name); } }); });
    opts.push({ label: 'Cargar .srt / .vtt desde URL…', action: function () { self.askSubUrl(); } });
    opts.push({ label: function () { return 'Sincronizar: ' + (Subs.offset > 0 ? '+' : '') + Subs.offset.toFixed(1) + ' s'; },
      stepper: { minus: function () { Subs.offset = Math.round((Subs.offset - 0.5) * 10) / 10; }, plus: function () { Subs.offset = Math.round((Subs.offset + 0.5) * 10) / 10; } } });
    Sheet.open({ title: 'Subtítulos', options: opts });
  },

  askSubUrl: function () {
    var url = window.prompt('Dirección del archivo .srt o .vtt:');
    if (!url) return;
    var self = this;
    U.loading('Descargando subtítulo…');
    Subs.load(url.trim()).then(function (cues) {
      U.loading(false);
      var name = decodeURIComponent(url.split('/').pop().split('?')[0]) || 'subtítulo';
      self.externals.push({ name: name, cues: cues });
      Player.setExternal(cues, name);
      U.toast('Subtítulos cargados');
    }).catch(function (e) { U.loading(false); U.toast('No se pudo cargar: ' + e.message); });
  },

  channelSheet: function () {
    var self = this;
    Sheet.open({ title: 'Canales', options: this.ctx.list.slice(0, 400).map(function (c, i) {
      return { label: (c.num ? c.num + '  ' : '') + c.name, check: i === self.ctx.index, action: function () {
        if (i === self.ctx.index) return;
        self.ctx.index = i; self.ctx.item = self.ctx.list[i];
        self.renderMeta(); self.start(0);
      } };
    }) });
  },

  guideSheet: function () {
    var list = this.epg || [];
    if (!list.length) return U.toast('No hay guía para este canal');
    Sheet.open({ title: this.ctx.item.name, subtitle: 'Guía de programación', options: list.map(function (p) {
      return { label: U.fmtClock(p.start) + '  ' + p.title, sub: p.desc ? p.desc.slice(0, 90) : '' };
    }) });
  },

  episodeSheet: function () {
    var self = this;
    Sheet.open({ title: 'Episodios', options: this.ctx.list.map(function (e, i) {
      return { label: 'T' + e.season + ':E' + e.episode + '  ' + e.name, check: i === self.ctx.index, action: function () {
        self.saveProgress();
        self.ctx.index = i; self.ctx.item = e;
        var r = UserData.getResume(e);
        self.start(r ? r.pos : 0);
      } };
    }) });
  }
};
