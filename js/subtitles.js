'use strict';
/* Subtítulos: lectura de .srt / .vtt externos y dibujo en pantalla (también para pistas internas) */

var Subs = {
  el: null,
  cues: null,        // subtítulo externo activo
  offset: 0,         // retraso en segundos (+ = aparecen más tarde)
  embeddedTimer: null,
  lastText: null,

  init: function () {
    this.el = document.getElementById('subs');
    this.applySize();
  },

  applySize: function () {
    var px = { s: 16, m: 20, l: 26 }[Settings.get('subsSize')] || 20;
    this.el.style.setProperty('--subsize', px + 'px');
  },

  parse: function (text) {
    text = String(text || '').replace(/^﻿/, '').replace(/\r/g, '');
    var blocks = text.split(/\n{2,}/);
    var cues = [];
    var timeRe = /((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})/;
    blocks.forEach(function (b) {
      var lines = b.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var m = timeRe.exec(lines[i]);
        if (m) {
          var txt = lines.slice(i + 1).join('\n').trim();
          if (txt) cues.push({ s: Subs.time(m[1]), e: Subs.time(m[2]), text: txt });
          break;
        }
      }
    });
    cues.sort(function (a, b) { return a.s - b.s; });
    return cues;
  },

  time: function (s) {
    var p = s.replace(',', '.').split(':');
    var sec = parseFloat(p.pop());
    var min = parseInt(p.pop() || '0', 10);
    var h = parseInt(p.pop() || '0', 10);
    return h * 3600 + min * 60 + sec;
  },

  /* Descarga y procesa un archivo de subtítulos (acepta UTF-8 y Windows-1252) */
  load: function (url) {
    return U.request(url, { type: 'arraybuffer', timeout: 15000 }).then(function (buf) {
      var cues = Subs.parse(U.decodeText(buf));
      if (cues.length < 2) throw new Error('El archivo no tiene subtítulos válidos');
      return cues;
    });
  },

  /* Solo deja etiquetas seguras de formato */
  clean: function (t) {
    var raw = String(t).replace(/\{\\[^}]*\}/g, '').replace(/<(?!\/?(i|b|u)>)[^>]*>/gi, '');
    return U.esc(raw)
      .replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>')
      .replace(/\\N/g, '\n')
      .split('\n').join('<br>');
  },

  show: function (text) {
    if (text === this.lastText) return;
    this.lastText = text;
    if (!text) { this.el.innerHTML = ''; this.el.style.display = 'none'; return; }
    this.el.innerHTML = '<span>' + this.clean(text) + '</span>';
    this.el.style.display = 'block';
  },

  clear: function () {
    clearTimeout(this.embeddedTimer);
    this.show('');
  },

  setExternal: function (cues) { this.cues = cues; this.offset = 0; this.clear(); },
  disableExternal: function () { this.cues = null; this.clear(); },

  /* Llamado periódicamente con el tiempo actual del video (segundos) */
  tick: function (t) {
    if (!this.cues) return;
    t -= this.offset;
    var lo = 0, hi = this.cues.length - 1, found = null;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1, c = this.cues[mid];
      if (t < c.s) hi = mid - 1;
      else if (t > c.e) lo = mid + 1;
      else { found = c; break; }
    }
    this.show(found ? found.text : '');
  },

  /* Texto que llega de una pista interna del stream (AVPlay onsubtitlechange) */
  embedded: function (text, durationMs) {
    if (this.cues) return;
    var self = this;
    this.show(text);
    clearTimeout(this.embeddedTimer);
    if (durationMs > 0) this.embeddedTimer = setTimeout(function () { self.show(''); }, durationMs);
  },

  raise: function (on) { this.el.classList.toggle('raise', !!on); }
};
