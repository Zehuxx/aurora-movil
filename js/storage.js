'use strict';
/* Almacenamiento: ajustes, perfiles, favoritos, progreso y caché de catálogos */

var Store = {
  get: function (k, d) {
    try {
      var v = localStorage.getItem('aurora.' + k);
      return v == null ? d : JSON.parse(v);
    } catch (e) { return d; }
  },
  set: function (k, v) {
    try { localStorage.setItem('aurora.' + k, JSON.stringify(v)); }
    catch (e) { console.warn('Store.set', e); }
  },
  remove: function (k) {
    try { localStorage.removeItem('aurora.' + k); } catch (e) {}
  }
};

var Settings = {
  defaults: {
    buffer: 'balanced',    // fast | balanced | stable
    liveFormat: 'ts',      // ts | m3u8 (solo Xtream)
    preview: true,         // vista previa en la sección En vivo
    subsDefault: false,    // activar subtítulos automáticamente
    subsSize: 'm',         // s | m | l
    audioLang: 'spa',      // spa | eng | orig
    subsLang: 'spa',       // spa | eng
    effects: true,         // desenfoques y animaciones
    autoLogin: true,       // abrir el último perfil al iniciar
    compatMode: true,      // modo compatible para .mkv sin índice al inicio
    hideAdult: true,       // control parental: ocultar contenido para adultos
    pin: '0000'            // PIN para mostrarlo
  },
  _c: null,
  all: function () {
    if (!this._c) {
      var s = Store.get('settings', {});
      this._c = {};
      for (var k in this.defaults) this._c[k] = (k in s) ? s[k] : this.defaults[k];
    }
    return this._c;
  },
  get: function (k) { return this.all()[k]; },
  set: function (k, v) { this.all()[k] = v; Store.set('settings', this._c); }
};

/* Control parental: detecta categorías y títulos para adultos por su nombre */
var Parental = {
  /* Para nombres de categoría (amplio) */
  re: /(xxx|adult|\+\s?18|18\s?\+|porn|er[oó]tic|playboy|hustler|brazzers|onlyfans|hentai|private\s?tv|venus\s?tv)/i,
  /* Excepción: "Animados/Adultos" y similares son animación para adultos, no porno */
  reSafeCat: /anima|dibujo|cartoon/i,
  reHard: /(xxx|porn|hentai|onlyfans|brazzers)/i,
  /* Para títulos (estricto, para no ocultar películas normales como "Adultos" o "Pain Hustlers") */
  reTitle: /(xxx|\+\s?18\b|porn|hentai|onlyfans|brazzers)/i,
  adultCats: {},   // kind -> { idCategoría: true }
  on: function () { return !!Settings.get('hideAdult'); },
  isAdultCat: function (name) {
    return this.re.test(name) && (!this.reSafeCat.test(name) || this.reHard.test(name));
  },
  isAdult: function (item) {
    if (!item) return false;
    if (this.reTitle.test(item.name || '') || this.reTitle.test(item.seriesName || '')) return true;
    var kind = item.type === 'episode' ? 'series' : item.type;
    var s = this.adultCats[kind];
    return !!(s && item.cat != null && s[item.cat]);
  },
  filter: function (list) {
    if (!this.on()) return list;
    var self = this;
    return list.filter(function (i) { return !self.isAdult(i.item || i); });
  },
  /* Devuelve el catálogo sin categorías/títulos para adultos (se calcula una sola vez) */
  apply: function (kind, cat) {
    var self = this, re = this.reTitle, ids = {};
    cat.categories.forEach(function (c) { if (self.isAdultCat(c.name)) ids[c.id] = true; });
    this.adultCats[kind] = ids;
    if (!this.on()) return cat;
    if (cat._safe) return cat._safe;
    var byCat = {};
    var cats = cat.categories.filter(function (c) { return !ids[c.id]; });
    cats.forEach(function (c) { byCat[c.id] = cat.byCat[c.id].filter(function (i) { return !re.test(i.name); }); });
    cats = cats.filter(function (c) { return byCat[c.id].length; });
    var items = cat.items.filter(function (i) { return !ids[i.cat] && !re.test(i.name); });
    Object.defineProperty(cat, '_safe', { value: { categories: cats, items: items, byCat: byCat }, enumerable: false, configurable: true });
    return cat._safe;
  }
};

/* Buffer de AVPlay en segundos por preset */
var BUFFER_PRESETS = {
  fast:     { live: { play: 2, resume: 4 },  vod: { play: 3, resume: 5 },  timeout: 12 },
  balanced: { live: { play: 4, resume: 6 },  vod: { play: 5, resume: 8 },  timeout: 15 },
  stable:   { live: { play: 6, resume: 10 }, vod: { play: 8, resume: 10 }, timeout: 20 }
};

var Profiles = {
  list: function () { return Store.get('profiles', []); },
  get: function (id) { return this.list().filter(function (p) { return p.id === id; })[0] || null; },
  save: function (p) {
    var l = this.list();
    if (!p.id) p.id = 'p' + Date.now().toString(36);
    var i = -1;
    for (var j = 0; j < l.length; j++) if (l[j].id === p.id) i = j;
    if (i >= 0) l[i] = p; else l.push(p);
    Store.set('profiles', l);
    return p;
  },
  remove: function (id) {
    Store.set('profiles', this.list().filter(function (p) { return p.id !== id; }));
    Store.remove('data.' + id);
    if (Store.get('lastProfile') === id) Store.remove('lastProfile');
    Cache.clearPrefix(id + ':');
  }
};

/* Datos del usuario por perfil: favoritos, progreso, recientes */
var UserData = {
  pid: null,
  d: null,
  load: function (pid) {
    this.pid = pid;
    this.d = Store.get('data.' + pid, null) || { fav: {}, resume: {}, recent: [], sp: {} };
    if (!this.d.sp) this.d.sp = {};
  },
  save: U.debounce(function () { if (UserData.pid) Store.set('data.' + UserData.pid, UserData.d); }, 800),
  saveNow: function () { if (this.pid) Store.set('data.' + this.pid, this.d); },

  key: function (item) { return item.type + ':' + item.id; },

  /* Copia mínima del elemento para poder mostrarlo/reproducirlo sin el catálogo */
  snap: function (item) {
    var s = {};
    ['type', 'id', 'name', 'logo', 'poster', 'cat', 'ext', 'url', 'num', 'epgId', 'rating', 'year',
     'season', 'episode', 'seriesId', 'seriesName', 'backdrop', 'plot', 'genre', 'subs'].forEach(function (k) {
      if (item[k] != null && item[k] !== '') s[k] = item[k];
    });
    return s;
  },

  isFav: function (item) { return !!this.d.fav[this.key(item)]; },
  toggleFav: function (item) {
    var k = this.key(item);
    if (this.d.fav[k]) { delete this.d.fav[k]; this.save(); return false; }
    var s = this.snap(item); s._t = Date.now();
    this.d.fav[k] = s; this.save(); return true;
  },
  favs: function (type) {
    var out = [];
    for (var k in this.d.fav) if (this.d.fav[k].type === type) out.push(this.d.fav[k]);
    return out.sort(function (a, b) { return b._t - a._t; });
  },

  getResume: function (item) { return this.d.resume[this.key(item)] || null; },
  setResume: function (item, pos, dur) {
    var k = this.key(item);
    if (!dur || pos < 15 || pos > dur * 0.95) { delete this.d.resume[k]; }
    else { this.d.resume[k] = { pos: pos, dur: dur, t: Date.now(), item: this.snap(item) }; }
    /* limitar tamaño */
    var keys = Object.keys(this.d.resume);
    if (keys.length > 300) {
      var self = this;
      keys.sort(function (a, b) { return self.d.resume[a].t - self.d.resume[b].t; });
      keys.slice(0, keys.length - 300).forEach(function (kk) { delete self.d.resume[kk]; });
    }
    this.save();
  },
  resumeList: function (type) {
    var out = [];
    for (var k in this.d.resume) {
      var r = this.d.resume[k];
      if (r.item && r.item.type === type) out.push(r);
    }
    return out.sort(function (a, b) { return b.t - a.t; });
  },

  addRecentLive: function (item) {
    var k = this.key(item);
    var self = this;
    this.d.recent = this.d.recent.filter(function (r) { return self.key(r) !== k; });
    this.d.recent.unshift(this.snap(item));
    this.d.recent = this.d.recent.slice(0, 40);
    this.save();
  },
  recentLive: function () { return this.d.recent.slice(); },

  /* Progreso de series: último episodio visto */
  setSeriesProgress: function (series, ep) {
    this.d.sp[this.key(series)] = { item: this.snap(series), ep: this.snap(ep), t: Date.now() };
    this.save();
  },
  getSeriesProgress: function (series) { return this.d.sp[this.key(series)] || null; },
  seriesProgressList: function () {
    var out = [];
    for (var k in this.d.sp) out.push(this.d.sp[k]);
    return out.sort(function (a, b) { return b.t - a.t; });
  }
};

/* Caché de catálogos en IndexedDB (más espacio que localStorage) */
var Cache = {
  _db: null,
  open: function () {
    var self = this;
    if (this._db) return Promise.resolve(this._db);
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open('aurora-cache', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
        req.onsuccess = function () { self._db = req.result; resolve(self._db); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  },
  get: function (key, maxAge) {
    return this.open().then(function (db) {
      if (!db) return null;
      return new Promise(function (resolve) {
        try {
          var r = db.transaction('kv', 'readonly').objectStore('kv').get(key);
          r.onsuccess = function () {
            var v = r.result;
            if (!v || (maxAge && Date.now() - v.t > maxAge)) resolve(null);
            else resolve(v.data);
          };
          r.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    });
  },
  set: function (key, data) {
    return this.open().then(function (db) {
      if (!db) return;
      try { db.transaction('kv', 'readwrite').objectStore('kv').put({ t: Date.now(), data: data }, key); }
      catch (e) { console.warn('Cache.set', e); }
    });
  },
  clearPrefix: function (prefix) {
    return this.open().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var store = db.transaction('kv', 'readwrite').objectStore('kv');
          var req = store.openCursor();
          req.onsuccess = function () {
            var c = req.result;
            if (!c) return resolve();
            if (String(c.key).indexOf(prefix) === 0) c.delete();
            c.continue();
          };
          req.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }
};
