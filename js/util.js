'use strict';
/* Utilidades generales */

var IS_TIZEN = typeof window.tizen !== 'undefined';
var HAS_AVPLAY = typeof window.webapis !== 'undefined' && !!window.webapis && !!window.webapis.avplay;
/* Aurora Móvil habla directo con el proveedor (permite CORS). Solo para depurar en la PC se puede
   forzar el proxy del servidor local abriendo la página con ?proxy=1 */
var DEV_PROXY = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]proxy=1/.test(location.search);
var IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

var U = {
  $: function (sel, root) { return (root || document).querySelector(sel); },

  el: function (tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  },

  esc: function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  },

  pad: function (n) { return n < 10 ? '0' + n : '' + n; },

  fmtTime: function (sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ':' + U.pad(m) + ':' + U.pad(s) : m + ':' + U.pad(s);
  },

  fmtClock: function (ms) {
    var d = new Date(ms);
    return U.pad(d.getHours()) + ':' + U.pad(d.getMinutes());
  },

  fmtDuration: function (sec) {
    sec = Math.round(sec || 0);
    if (!sec) return '';
    var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? h + ' h ' + m + ' min' : m + ' min';
  },

  debounce: function (fn, ms) {
    var t = null;
    var f = function () {
      var self = this, args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
    f.cancel = function () { clearTimeout(t); };
    return f;
  },

  clamp: function (v, a, b) { return Math.max(a, Math.min(b, v)); },

  /* base64 -> texto UTF-8 (EPG de Xtream viene en base64) */
  b64: function (s) {
    if (!s) return '';
    try {
      var bin = atob(s);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (e) { return s; }
  },

  /* Decodifica bytes como UTF-8 y, si no es válido, como Windows-1252 (muy común en .srt en español) */
  decodeText: function (buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('windows-1252').decode(buf); }
      catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  },

  proxied: function (url) {
    return DEV_PROXY && /^https?:\/\//i.test(url) ? '/proxy?url=' + encodeURIComponent(url) : url;
  },

  /* Petición HTTP con XHR (permite timeout). type: json | text | arraybuffer */
  request: function (url, opts) {
    opts = opts || {};
    var type = opts.type || 'json';
    var timeout = opts.timeout || 30000;
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', U.proxied(url), true);
      xhr.timeout = timeout;
      xhr.responseType = type === 'arraybuffer' ? 'arraybuffer' : 'text';
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300 || (xhr.status === 0 && xhr.response)) {
          if (type === 'json') {
            var txt = (xhr.responseText || '').replace(/^﻿/, '').trim();
            if (!txt) return resolve(null);
            try { resolve(JSON.parse(txt)); }
            catch (e) { reject(new Error('Respuesta no válida del servidor')); }
          } else {
            resolve(xhr.response);
          }
        } else {
          reject(new Error('Error HTTP ' + xhr.status));
        }
      };
      xhr.onerror = function () { reject(new Error('No se pudo conectar con el servidor')); };
      xhr.ontimeout = function () { reject(new Error('El servidor tardó demasiado en responder')); };
      xhr.send();
    });
  },

  /* Descomprime gzip si los bytes lo están (EPG .xml.gz) */
  gunzipIfNeeded: function (buf) {
    var b = new Uint8Array(buf);
    if (b[0] === 0x1f && b[1] === 0x8b) {
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('EPG comprimida no soportada'));
      var stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
      return new Response(stream).arrayBuffer();
    }
    return Promise.resolve(buf);
  },

  hue: function (str) {
    var h = 0;
    str = String(str || '');
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  },

  initials: function (name) {
    var parts = String(name || '?').trim().split(/\s+/);
    var s = parts[0].charAt(0) + (parts.length > 1 ? parts[1].charAt(0) : '');
    return s.toUpperCase();
  },

  langName: function (code) {
    if (!code) return 'Desconocido';
    var c = String(code).toLowerCase();
    var map = {
      spa: 'Español', es: 'Español', esp: 'Español', lat: 'Español latino', 'es-419': 'Español latino', 'es-mx': 'Español latino',
      eng: 'Inglés', en: 'Inglés', por: 'Portugués', pt: 'Portugués', 'pt-br': 'Portugués (Brasil)',
      fre: 'Francés', fra: 'Francés', fr: 'Francés', ita: 'Italiano', it: 'Italiano', ger: 'Alemán', deu: 'Alemán', de: 'Alemán',
      jpn: 'Japonés', ja: 'Japonés', kor: 'Coreano', ko: 'Coreano', chi: 'Chino', zho: 'Chino', zh: 'Chino',
      rus: 'Ruso', ru: 'Ruso', ara: 'Árabe', ar: 'Árabe', und: 'Desconocido'
    };
    return map[c] || code.toUpperCase();
  },

  /* ¿El código de idioma coincide con la preferencia? (spa ~ es ~ lat) */
  langMatch: function (code, pref) {
    if (!code || !pref) return false;
    var c = String(code).toLowerCase();
    var groups = {
      spa: ['spa', 'es', 'esp', 'lat', 'es-419', 'es-mx', 'es-es'],
      eng: ['eng', 'en', 'en-us', 'en-gb'],
      por: ['por', 'pt', 'pt-br']
    };
    var g = groups[pref] || [pref];
    return g.indexOf(c) >= 0;
  },

  toast: (function () {
    var timer = null;
    return function (msg, ms) {
      var t = document.getElementById('toast');
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(timer);
      timer = setTimeout(function () { t.classList.remove('show'); }, ms || 3200);
    };
  })(),

  loading: function (msg) {
    var l = document.getElementById('loading');
    if (msg === false) { l.classList.remove('show'); return; }
    l.querySelector('.loading-msg').textContent = msg || 'Cargando…';
    l.classList.add('show');
  },

  /* Íconos SVG simples (diseño propio) */
  icon: function (name) {
    var p = {
      search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4.2-4.2"/>',
      gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
      play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
      pause: '<path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z" fill="currentColor" stroke="none"/>',
      heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
      heartFill: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" fill="currentColor"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>',
      tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 20h8"/>',
      cc: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6"/>',
      back: '<path d="M15 4l-8 8 8 8"/>',
      close: '<path d="M6 6l12 12M18 6L6 18"/>',
      chevron: '<path d="M9 5l7 7-7 7"/>',
      film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
      stack: '<rect x="4" y="7" width="16" height="13" rx="2"/><path d="M7 4h10"/>',
      live: '<circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14"/>',
      back10: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/><text x="12" y="15.5" font-size="7.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">10</text>',
      fwd10: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/><text x="12" y="15.5" font-size="7.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">10</text>',
      prev: '<path d="M6 5v14M19 5l-10 7 10 7z" fill="currentColor"/>',
      next: '<path d="M18 5v14M5 5l10 7-10 7z" fill="currentColor"/>',
      audio: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/>',
      pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="2"/><rect x="12" y="11.5" width="7" height="5.5" rx="1" fill="currentColor"/>',
      expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
      info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'
    }[name] || '';
    return '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  }
};

/* Oculta imágenes rotas para que se vea el respaldo (degradado con el nombre) */
document.addEventListener('error', function (e) {
  if (e.target && e.target.tagName === 'IMG') e.target.classList.add('broken');
}, true);
