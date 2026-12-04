'use strict';
/* Proveedores de contenido: Xtream Codes API, listas M3U/M3U8 y modo demostración.
   Todos exponen la misma interfaz:
     login()            -> datos de la cuenta
     catalog(kind)      -> { categories:[{id,name}], items:[...] }   kind = live | movie | series
     streamUrl(item)    -> URL reproducible
     movieInfo(item)    -> { plot, genre, year, rating, duration, backdrop, cast, director }
     seriesInfo(item)   -> { info, seasons:[{num, name, episodes:[...]}] }
     epg(item)          -> [{ title, desc, start, end }]  (ms)
*/

var CATALOG_TTL = 12 * 3600 * 1000;

function indexCatalog(cat) {
  var byCat = {};
  var known = {};
  cat.categories.forEach(function (c) { byCat[c.id] = []; known[c.id] = true; });
  var orphan = [];
  cat.items.forEach(function (it) {
    if (known[it.cat]) byCat[it.cat].push(it); else orphan.push(it);
  });
  if (orphan.length) {
    cat.categories.push({ id: '__none', name: 'Sin categoría' });
    byCat.__none = orphan;
  }
  cat.categories = cat.categories.filter(function (c) { return byCat[c.id] && byCat[c.id].length; });
  cat.byCat = byCat;
  return cat;
}

function normServer(s) {
  s = String(s || '').trim();
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/(player_api\.php|get\.php|xmltv\.php|panel_api\.php).*$/i, '');
  s = s.replace(/\/+$/, '');
  return s;
}

/* Si una URL M3U es en realidad de un servidor Xtream (get.php?username=..&password=..) */
function detectXtreamFromM3U(url) {
  var m = /^(https?:\/\/[^\/?#]+)(\/[^?#]*)?\/get\.php\?(.+)$/i.exec(String(url || '').trim());
  if (!m) return null;
  var q = {};
  m[3].split('&').forEach(function (kv) {
    var p = kv.split('=');
    try { q[decodeURIComponent(p[0])] = decodeURIComponent((p[1] || '').replace(/\+/g, ' ')); } catch (e) {}
  });
  if (!q.username || !q.password) return null;
  return { server: m[1] + (m[2] || ''), user: q.username, pass: q.password };
}

function toNum(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
function yearOf(s) { var m = /(19|20)\d\d/.exec(String(s || '')); return m ? m[0] : ''; }

/* ============================ XTREAM CODES ============================ */
function XtreamProvider(p) {
  this.p = p;
  this.base = normServer(p.server);
  this.u = encodeURIComponent(p.user);
  this.pw = encodeURIComponent(p.pass);
  this.cache = {};
  this.infoCache = {};
  this.epgCache = {};
  this.formats = ['ts', 'm3u8'];
}

XtreamProvider.prototype.api = function (action, params, timeout) {
  var url = this.base + '/player_api.php?username=' + this.u + '&password=' + this.pw;
  if (action) url += '&action=' + action;
  for (var k in (params || {})) url += '&' + k + '=' + encodeURIComponent(params[k]);
  return U.request(url, { timeout: timeout || 45000 });
};

XtreamProvider.prototype.login = function () {
  var self = this;
  return this.api(null, null, 20000).then(function (r) {
    if (!r || !r.user_info) throw new Error('El servidor no respondió como Xtream Codes. Revisa la dirección.');
    var ui = r.user_info;
    if (String(ui.auth) === '0') throw new Error('Usuario o contraseña incorrectos');
    if (ui.status && ui.status !== 'Active') throw new Error('La cuenta no está activa (' + ui.status + ')');
    if (ui.allowed_output_formats && ui.allowed_output_formats.length) self.formats = ui.allowed_output_formats;
    self.account = {
      type: 'Xtream Codes',
      user: ui.username,
      status: ui.status === 'Active' ? 'Activa' : (ui.status || '—'),
      exp: ui.exp_date ? new Date(parseInt(ui.exp_date, 10) * 1000) : null,
      maxCons: ui.max_connections,
      activeCons: ui.active_cons,
      server: self.base
    };
    return self.account;
  });
};

XtreamProvider.prototype.catalog = function (kind, force) {
  var self = this;
  if (this.cache[kind] && !force) return Promise.resolve(this.cache[kind]);
  var ck = this.p.id + ':' + kind;
  return (force ? Promise.resolve(null) : Cache.get(ck, CATALOG_TTL)).then(function (cached) {
    if (cached) return cached;
    var actions = {
      live: ['get_live_categories', 'get_live_streams'],
      movie: ['get_vod_categories', 'get_vod_streams'],
      series: ['get_series_categories', 'get_series']
    }[kind];
    return Promise.all([
      self.api(actions[0]).catch(function () { return []; }),
      self.api(actions[1], null, 90000)
    ]).then(function (res) {
      var cats = (Array.isArray(res[0]) ? res[0] : []).map(function (c) {
        return { id: String(c.category_id), name: c.category_name || 'Categoría' };
      });
      var raw = Array.isArray(res[1]) ? res[1] : [];
      var items = raw.map(function (s) { return self.norm(kind, s); });
      var data = { categories: cats, items: items };
      Cache.set(ck, data);
      return data;
    });
  }).then(function (data) {
    self.cache[kind] = indexCatalog({ categories: data.categories.slice(), items: data.items });
    return self.cache[kind];
  });
};

XtreamProvider.prototype.norm = function (kind, s) {
  if (kind === 'live') {
    return { type: 'live', id: s.stream_id, name: s.name || '', logo: s.stream_icon || '', cat: String(s.category_id),
      num: s.num, epgId: s.epg_channel_id || '' };
  }
  if (kind === 'movie') {
    var r = toNum(s.rating) || toNum(s.rating_5based) * 2;
    return { type: 'movie', id: s.stream_id, name: s.name || '', poster: s.stream_icon || '', cat: String(s.category_id),
      ext: s.container_extension || 'mp4', rating: r ? r.toFixed(1) : '', added: toNum(s.added), year: yearOf(s.year || s.releaseDate || s.name) };
  }
  var bd = s.backdrop_path;
  if (Array.isArray(bd)) bd = bd[0];
  var rs = toNum(s.rating) || toNum(s.rating_5based) * 2;
  return { type: 'series', id: s.series_id, name: s.name || '', poster: s.cover || '', cat: String(s.category_id),
    plot: s.plot || '', genre: s.genre || '', year: yearOf(s.releaseDate || s.release_date || s.year),
    rating: rs ? rs.toFixed(1) : '', backdrop: bd || '', added: toNum(s.last_modified) };
};

XtreamProvider.prototype.streamUrl = function (item) {
  var b = this.base, u = this.u, p = this.pw;
  if (item.type === 'live') {
    var fmt = Settings.get('liveFormat');
    if (this.formats.indexOf(fmt) < 0 && this.formats.length) fmt = this.formats[0];
    if (!HAS_AVPLAY) fmt = 'm3u8'; /* en la PC Chrome no reproduce .ts */
    return b + '/live/' + u + '/' + p + '/' + item.id + '.' + fmt;
  }
  if (item.type === 'movie') return b + '/movie/' + u + '/' + p + '/' + item.id + '.' + (item.ext || 'mp4');
  if (item.type === 'episode') return b + '/series/' + u + '/' + p + '/' + item.id + '.' + (item.ext || 'mp4');
  return item.url;
};

XtreamProvider.prototype.movieInfo = function (item) {
  var k = 'm' + item.id;
  if (this.infoCache[k]) return Promise.resolve(this.infoCache[k]);
  var self = this;
  return this.api('get_vod_info', { vod_id: item.id }, 20000).then(function (r) {
    var i = (r && r.info) || {};
    var bd = i.backdrop_path;
    if (Array.isArray(bd)) bd = bd[0];
    var rating = toNum(i.rating);
    var out = {
      plot: i.plot || i.description || '',
      genre: i.genre || '',
      year: yearOf(i.releasedate || i.release_date || i.year),
      rating: rating ? rating.toFixed(1) : '',
      duration: toNum(i.duration_secs) || 0,
      backdrop: bd || '',
      poster: i.movie_image || i.cover_big || '',
      cast: i.cast || i.actors || '',
      director: i.director || ''
    };
    if (r && r.movie_data && r.movie_data.container_extension) item.ext = r.movie_data.container_extension;
    self.infoCache[k] = out;
    return out;
  }).catch(function () { return {}; });
};

XtreamProvider.prototype.seriesInfo = function (item) {
  var k = 's' + item.id;
  if (this.infoCache[k]) return Promise.resolve(this.infoCache[k]);
  var self = this;
  return this.api('get_series_info', { series_id: item.id }, 30000).then(function (r) {
    r = r || {};
    var info = r.info || {};
    var bd = info.backdrop_path;
    if (Array.isArray(bd)) bd = bd[0];
    var seasonsMeta = {};
    (r.seasons || []).forEach(function (s) { seasonsMeta[s.season_number] = s; });
    var eps = r.episodes || {};
    var groups = {};
    if (Array.isArray(eps)) {
      eps.forEach(function (arr) {
        (Array.isArray(arr) ? arr : [arr]).forEach(function (e) {
          var sn = toNum(e.season) || 1;
          (groups[sn] = groups[sn] || []).push(e);
        });
      });
    } else {
      for (var sk in eps) groups[toNum(sk) || toNum((eps[sk][0] || {}).season) || 1] = eps[sk];
    }
    var seasons = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (sn) {
      var meta = seasonsMeta[sn] || {};
      return {
        num: sn,
        name: 'Temporada ' + sn,
        episodes: groups[sn].map(function (e) {
          var ei = e.info || {};
          return {
            type: 'episode', id: e.id, seriesId: item.id, seriesName: item.name,
            season: sn, episode: toNum(e.episode_num), name: e.title || ('Episodio ' + e.episode_num),
            ext: e.container_extension || 'mp4', plot: ei.plot || '', poster: ei.movie_image || meta.cover || '',
            dur: toNum(ei.duration_secs)
          };
        }).sort(function (a, b) { return a.episode - b.episode; })
      };
    });
    var out = {
      info: {
        plot: info.plot || item.plot || '', genre: info.genre || item.genre || '',
        year: yearOf(info.releaseDate || info.release_date) || item.year || '',
        rating: item.rating || '', backdrop: bd || item.backdrop || '', poster: info.cover || item.poster || '',
        cast: info.cast || '', director: info.director || ''
      },
      seasons: seasons
    };
    self.infoCache[k] = out;
    return out;
  });
};

XtreamProvider.prototype.epg = function (item) {
  var k = item.id;
  var c = this.epgCache[k];
  if (c && Date.now() - c.t < 5 * 60 * 1000) return Promise.resolve(c.list);
  var self = this;
  return this.api('get_short_epg', { stream_id: item.id, limit: 6 }, 12000).then(function (r) {
    var list = ((r && r.epg_listings) || []).map(function (e) {
      var start = e.start_timestamp ? e.start_timestamp * 1000 : Date.parse(String(e.start).replace(' ', 'T'));
      var end = e.stop_timestamp ? e.stop_timestamp * 1000 : Date.parse(String(e.end).replace(' ', 'T'));
      return { title: U.b64(e.title), desc: U.b64(e.description), start: start, end: end };
    }).filter(function (e) { return e.end > Date.now(); });
    self.epgCache[k] = { t: Date.now(), list: list };
    return list;
  }).catch(function () { return []; });
};

XtreamProvider.prototype.epgCached = function (item) {
  var c = this.epgCache[item.id];
  return c ? c.list : null;
};

/* ============================ M3U / M3U8 ============================ */
var VOD_EXT = /\.(mp4|mkv|avi|mov|wmv|m4v|flv|webm|mpg|mpeg)(\?|$)/i;
var EP_RE = /S(\d{1,2})\s*[-._ ]?\s*E(\d{1,3})/i;

function parseM3U(text) {
  var lines = text.split(/\r?\n/);
  var header = lines[0] || '';
  var epgUrl = '';
  var hm = /(?:url-tvg|x-tvg-url)="([^"]+)"/i.exec(header);
  if (hm) epgUrl = hm[1].split(',')[0].trim();

  var attrRe = /([\w-]+)="([^"]*)"/g;
  var live = [], movies = [], seriesMap = {}, seriesList = [];
  var catOrder = { live: [], movie: [], series: [] }, catSeen = { live: {}, movie: {}, series: {} };
  var cur = null, grp = '';
  var n = 0;

  function addCat(kind, name) {
    if (!catSeen[kind][name]) { catSeen[kind][name] = true; catOrder[kind].push({ id: name, name: name }); }
  }

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    if (line.indexOf('#EXTINF') === 0) {
      var attrs = {}, m;
      attrRe.lastIndex = 0;
      while ((m = attrRe.exec(line))) attrs[m[1].toLowerCase()] = m[2];
      var rest = line.replace(attrRe, '');
      var comma = rest.indexOf(',');
      var name = comma >= 0 ? rest.slice(comma + 1).trim() : '';
      cur = { name: name || attrs['tvg-name'] || 'Sin nombre', logo: attrs['tvg-logo'] || '', group: attrs['group-title'] || '',
        tvgId: attrs['tvg-id'] || '', tvgName: attrs['tvg-name'] || '', chno: attrs['tvg-chno'] || '' };
      grp = '';
      continue;
    }
    if (line.indexOf('#EXTGRP:') === 0) { grp = line.slice(8).trim(); continue; }
    if (line.charAt(0) === '#') continue;
    if (!cur) continue;

    var url = line;
    var group = cur.group || grp || 'Sin categoría';
    var lower = url.toLowerCase();
    var isVod = VOD_EXT.test(lower);
    var epm = EP_RE.exec(cur.name);
    n++;
    if (lower.indexOf('/series/') >= 0 || (isVod && epm)) {
      var sName = cur.name.replace(/[\s._-]*S\d{1,2}\s*[-._ ]?\s*E\d{1,3}.*$/i, '').trim() || cur.name;
      var key = group + '|' + sName;
      var s = seriesMap[key];
      if (!s) {
        s = seriesMap[key] = { type: 'series', id: 's' + seriesList.length, name: sName, poster: cur.logo, cat: group, eps: [] };
        seriesList.push(s);
        addCat('series', group);
      }
      s.eps.push({ type: 'episode', id: 'e' + n, seriesId: s.id, seriesName: sName,
        season: epm ? parseInt(epm[1], 10) : 1, episode: epm ? parseInt(epm[2], 10) : s.eps.length + 1,
        name: cur.name, poster: cur.logo, url: url });
    } else if (isVod || lower.indexOf('/movie/') >= 0) {
      movies.push({ type: 'movie', id: 'v' + n, name: cur.name, poster: cur.logo, cat: group, url: url, year: yearOf(cur.name), added: n });
      addCat('movie', group);
    } else {
      live.push({ type: 'live', id: 'c' + n, name: cur.name, logo: cur.logo, cat: group, url: url,
        num: cur.chno || live.length + 1, epgId: cur.tvgId || cur.tvgName || cur.name });
      addCat('live', group);
    }
    cur = null;
  }
  return {
    epgUrl: epgUrl,
    live: { categories: catOrder.live, items: live },
    movie: { categories: catOrder.movie, items: movies },
    series: { categories: catOrder.series, items: seriesList }
  };
}

function M3UProvider(p) {
  this.p = p;
  this.data = null;
  this.xmltv = null;
  this.xmltvLoading = null;
}

M3UProvider.prototype.login = function () {
  var self = this;
  return U.request(this.p.url, { type: 'arraybuffer', timeout: 90000 }).then(function (buf) {
    return U.gunzipIfNeeded(buf);
  }).then(function (buf) {
    var text = U.decodeText(buf);
    if (text.indexOf('#EXTINF') < 0) throw new Error('La URL no contiene una lista M3U válida');
    var d = parseM3U(text);
    self.epgUrl = self.p.epg || d.epgUrl || '';
    self.data = { live: indexCatalog(d.live), movie: indexCatalog(d.movie), series: indexCatalog(d.series) };
    self.account = {
      type: 'Lista M3U', user: self.p.name, status: 'Cargada',
      counts: d.live.items.length + ' canales · ' + d.movie.items.length + ' películas · ' + d.series.items.length + ' series',
      server: self.p.url.replace(/(password|pass|pwd)=[^&]*/ig, '$1=•••'),
      epg: self.epgUrl ? 'Sí' : 'No'
    };
    return self.account;
  });
};

M3UProvider.prototype.catalog = function (kind) { return Promise.resolve(this.data[kind]); };
M3UProvider.prototype.streamUrl = function (item) { return item.url; };
M3UProvider.prototype.movieInfo = function () { return Promise.resolve({}); };
M3UProvider.prototype.seriesInfo = function (item) {
  var groups = {};
  (item.eps || []).forEach(function (e) { (groups[e.season] = groups[e.season] || []).push(e); });
  var seasons = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; }).map(function (sn) {
    return { num: sn, name: 'Temporada ' + sn, episodes: groups[sn].sort(function (a, b) { return a.episode - b.episode; }) };
  });
  return Promise.resolve({ info: { poster: item.poster }, seasons: seasons });
};

M3UProvider.prototype.loadXmltv = function () {
  var self = this;
  if (!this.epgUrl) return Promise.resolve(null);
  if (this.xmltvLoading) return this.xmltvLoading;
  this.xmltvLoading = U.request(this.epgUrl, { type: 'arraybuffer', timeout: 120000 }).then(function (buf) {
    return U.gunzipIfNeeded(buf);
  }).then(function (buf) {
    self.xmltv = parseXmltv(U.decodeText(buf));
    return self.xmltv;
  }).catch(function (e) {
    console.warn('EPG', e);
    self.xmltv = { byId: {}, byName: {} };
    return self.xmltv;
  });
  return this.xmltvLoading;
};

M3UProvider.prototype.epgCached = function (item) {
  if (!this.xmltv) return null;
  var x = this.xmltv;
  var list = x.byId[item.epgId] || x.byId[String(item.epgId).toLowerCase()];
  if (!list) {
    var id = x.byName[String(item.name).toLowerCase()];
    if (id) list = x.byId[id];
  }
  var now = Date.now();
  return (list || []).filter(function (p) { return p.end > now; }).slice(0, 6);
};

M3UProvider.prototype.epg = function (item) {
  var self = this;
  return this.loadXmltv().then(function () { return self.epgCached(item) || []; });
};

/* Lee XMLTV con expresiones regulares (más liviano que DOMParser en archivos grandes) */
function parseXmltv(text) {
  var byId = {}, byName = {};
  var now = Date.now(), from = now - 3 * 3600e3, to = now + 30 * 3600e3;
  var chRe = /<channel\b[^>]*\bid="([^"]*)"[^>]*>([\s\S]*?)<\/channel>/g, m;
  while ((m = chRe.exec(text))) {
    var dn = /<display-name[^>]*>([\s\S]*?)<\/display-name>/.exec(m[2]);
    if (dn) byName[decodeXml(dn[1]).trim().toLowerCase()] = m[1];
  }
  var pRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
  while ((m = pRe.exec(text))) {
    var a = m[1];
    var st = /start="([^"]+)"/.exec(a), sp = /stop="([^"]+)"/.exec(a), ch = /channel="([^"]+)"/.exec(a);
    if (!st || !ch) continue;
    var start = xmltvTime(st[1]), end = sp ? xmltvTime(sp[1]) : start + 3600e3;
    if (end < from || start > to) continue;
    var t = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2]);
    var d = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[2]);
    var id = ch[1];
    (byId[id] = byId[id] || []).push({ title: t ? decodeXml(t[1]) : '', desc: d ? decodeXml(d[1]) : '', start: start, end: end });
    var lid = id.toLowerCase();
    if (lid !== id) byId[lid] = byId[id];
  }
  for (var k in byId) byId[k].sort(function (x, y) { return x.start - y.start; });
  return { byId: byId, byName: byName };
}

function xmltvTime(s) {
  var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s);
  if (!m) return 0;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) {
    var sign = m[7].charAt(0) === '-' ? -1 : 1;
    var off = (parseInt(m[7].substr(1, 2), 10) * 60 + parseInt(m[7].substr(3, 2), 10)) * 60000;
    t -= sign * off;
  }
  return t;
}

function decodeXml(s) {
  return String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
    .replace(/&amp;/g, '&');
}

/* ============================ DEMOSTRACIÓN ============================ */
/* Contenido de prueba (videos abiertos de Google) para ver la app sin una cuenta real */
function DemoProvider(p) { this.p = p; this.data = null; }

DemoProvider.prototype.login = function () {
  /* En la TV: HLS (el de Apple trae varias pistas de audio y subtítulos para probarlas).
     En la PC: MP4 cortos, porque Chrome no reproduce HLS sin librerías extra. */
  var base = '';
  var vids = HAS_AVPLAY ? [
    'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8',
    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
  ] : [
    'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_5MB.mp4',
    'https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_5MB.mp4',
    'https://test-videos.co.uk/vids/sintel/mp4/h264/720/Sintel_720_10s_5MB.mp4'
  ];
  var words = ['Aurora', 'Horizonte', 'Marea', 'Cumbre', 'Eclipse', 'Brújula', 'Neón', 'Raíces', 'Volcán', 'Océano', 'Lluvia', 'Desierto',
    'Faro', 'Selva', 'Galaxia', 'Ciudad', 'Ruta', 'Puerto', 'Nieve', 'Trueno'];
  var liveCats = ['Noticias', 'Deportes', 'Películas 24/7', 'Infantil', 'Música'];
  var movieCats = ['Estrenos', 'Acción', 'Comedia', 'Drama', 'Ciencia ficción', 'Documentales'];
  var seriesCats = ['Populares', 'Suspenso', 'Animación'];
  var live = [], movies = [], series = [];
  var n = 0;
  liveCats.forEach(function (c, ci) {
    for (var i = 0; i < 12; i++) {
      n++;
      live.push({ type: 'live', id: 'c' + n, name: c.split(' ')[0] + ' ' + words[(i + ci * 3) % words.length] + ' HD', logo: '', cat: c,
        url: base + vids[n % vids.length], num: n, epgId: 'demo' + n });
    }
  });
  movieCats.forEach(function (c, ci) {
    for (var i = 0; i < 18; i++) {
      n++;
      movies.push({ type: 'movie', id: 'v' + n, name: words[(i * 7 + ci) % words.length] + ' ' + (['de fuego', 'perdido', 'final', 'eterno', 'en la noche', 'del sur'][i % 6]),
        poster: '', cat: c, url: base + vids[n % vids.length], year: String(2015 + (i % 10)), rating: (6 + (i % 4) * 0.7).toFixed(1),
        added: n, subs: 'demo/subtitulos-demo.vtt' });
    }
  });
  seriesCats.forEach(function (c, ci) {
    for (var i = 0; i < 10; i++) {
      n++;
      var sid = 's' + n, sname = 'Crónicas de ' + words[(i * 3 + ci * 5) % words.length];
      var eps = [];
      for (var s = 1; s <= 2; s++) for (var e = 1; e <= 6; e++) {
        eps.push({ type: 'episode', id: sid + 'e' + s + '_' + e, seriesId: sid, seriesName: sname, season: s, episode: e,
          name: 'Capítulo ' + e, url: base + vids[(e + s) % vids.length], plot: 'Episodio de demostración.', subs: 'demo/subtitulos-demo.vtt' });
      }
      series.push({ type: 'series', id: sid, name: sname, poster: '', cat: c, year: String(2018 + i % 6), rating: '8.1',
        plot: 'Serie de demostración para probar la navegación por temporadas y episodios.', eps: eps, added: n });
    }
  });
  function cats(list) { return list.map(function (c) { return { id: c, name: c }; }); }
  this.data = {
    live: indexCatalog({ categories: cats(liveCats), items: live }),
    movie: indexCatalog({ categories: cats(movieCats), items: movies }),
    series: indexCatalog({ categories: cats(seriesCats), items: series })
  };
  this.account = { type: 'Demostración', user: 'demo', status: 'Activa', server: 'Videos de muestra' };
  return Promise.resolve(this.account);
};
DemoProvider.prototype.catalog = function (kind) { return Promise.resolve(this.data[kind]); };
DemoProvider.prototype.streamUrl = function (item) { return item.url; };
DemoProvider.prototype.movieInfo = function (item) {
  return Promise.resolve({ plot: 'Película de demostración. Sirve para probar el reproductor, los subtítulos externos y la reanudación.',
    genre: 'Demostración', duration: 600 + (parseInt(String(item.id).slice(1), 10) % 50) * 60 });
};
DemoProvider.prototype.seriesInfo = M3UProvider.prototype.seriesInfo;
DemoProvider.prototype.epgCached = function (item) {
  var slot = 30 * 60e3, now = Date.now(), start = now - (now % slot);
  var shows = ['Edición central', 'Resumen del día', 'En vivo desde el estadio', 'Clásicos de la tarde', 'Conexión global', 'Late show'];
  var out = [];
  for (var i = 0; i < 4; i++) {
    var h = (U.hue(item.id) + i) % shows.length;
    out.push({ title: shows[h], desc: 'Programa de demostración de la guía (EPG).', start: start + i * slot, end: start + (i + 1) * slot });
  }
  return out;
};
DemoProvider.prototype.epg = function (item) { return Promise.resolve(this.epgCached(item)); };

function createProvider(p) {
  if (p.type === 'xtream') return new XtreamProvider(p);
  if (p.type === 'm3u') return new M3UProvider(p);
  return new DemoProvider(p);
}
