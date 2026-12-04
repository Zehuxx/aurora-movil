'use strict';
/* Pantallas de Aurora Móvil */

function navbar(title, opts) {
  opts = opts || {};
  return '<div class="navbar' + (opts.clear ? ' clear' : '') + '"><button class="icon-btn" data-a="back" aria-label="Atrás">' + U.icon('back') + '</button>' +
    '<h1>' + U.esc(title || '') + '</h1>' + (opts.right || '<span style="width:40px;flex:none"></span>') + '</div>';
}
function bindBack(el) {
  var b = el.querySelector('[data-a=back]');
  if (b) b.addEventListener('click', function () { Nav.back(); });
}
function favToast(on) { U.toast(on ? 'Añadido a favoritos' : 'Quitado de favoritos'); }

/* Etiqueta de formato según el nombre del archivo: verde si Safari lo reproduce, ámbar si quizá no (MKV/AVI).
   Algunos ".mkv" son en realidad MP4 y se reproducen igual: lo decide el reproductor al tocar Reproducir. */
function fmtTag(ext) {
  if (!ext) return '';
  var e = String(ext).toUpperCase(), ok = /^(MP4|M4V|MOV)$/.test(e);
  return '<span class="tag fmt ' + (ok ? 'ok' : 'no') + '">' + U.esc(e) + '</span>';
}

/* ============================ PERFILES ============================ */
function ProfilesView() {
  this.el = U.el('div', 'view');
  this.edit = false;
  this.render();
}
ProfilesView.prototype.render = function () {
  var self = this, list = Profiles.list();
  var types = { xtream: 'Xtream Codes', m3u: 'Lista M3U', demo: 'Demostración' };
  this.el.innerHTML = '<div class="scroll"><div class="profiles"><div class="brand">aurora<span>tv</span></div>' +
    '<div class="who">' + (list.length ? (this.edit ? 'Editar perfiles' : '¿Quién está viendo?') : 'Bienvenido') + '</div>' +
    (list.length ? '' : '<p class="empty" style="padding:0 10px 24px">Añade tu cuenta IPTV: Xtream Codes (servidor, usuario y contraseña) o una lista M3U.</p>') +
    '<div class="prof-grid"></div>' + (list.length ? '<button class="prof-edit">' + (this.edit ? 'Listo' : 'Editar perfiles') + '</button>' : '') + '</div></div>';
  var grid = this.el.querySelector('.prof-grid');
  list.forEach(function (p) {
    var n = U.el('button', 'prof');
    n.innerHTML = '<div class="avatar" style="--h:' + U.hue(p.name + p.id) + '">' + U.esc(U.initials(p.name)) + '</div><div class="prof-name">' + U.esc(p.name) + '</div><div class="prof-type">' + (self.edit ? 'Tocar para editar' : (types[p.type] || '')) + '</div>';
    n.addEventListener('click', function () { if (self.edit) Nav.push(new ProfileFormView(p)); else App.login(p); });
    grid.appendChild(n);
  });
  var add = U.el('button', 'prof add');
  add.innerHTML = '<div class="avatar">' + U.icon('plus') + '</div><div class="prof-name">Añadir</div><div class="prof-type">Xtream o M3U</div>';
  add.addEventListener('click', function () { Nav.push(new ProfileFormView(null)); });
  grid.appendChild(add);
  var e = this.el.querySelector('.prof-edit');
  if (e) e.addEventListener('click', function () { self.edit = !self.edit; self.render(); });
};
ProfilesView.prototype.onShow = function () { this.render(); };

function ProfileFormView(p) {
  var isNew = !p;
  p = p || { type: 'xtream' };
  this.el = U.el('div', 'view');
  this.el.innerHTML = navbar(isNew ? 'Añadir perfil' : 'Editar perfil') +
    '<div class="scroll"><div class="group-title">Cuenta</div><div class="group">' +
    '<label class="row"><span class="label">Tipo</span><select name="type"><option value="xtream">Xtream Codes</option><option value="m3u">Lista M3U / M3U8</option><option value="demo">Demostración</option></select></label>' +
    '<label class="row"><span class="label">Nombre</span><input type="text" name="name" placeholder="Ej.: Casa" autocomplete="off"></label></div>' +
    '<div class="group-title x">Xtream Codes</div><div class="group x">' +
    '<label class="row"><span class="label">Servidor</span><input type="url" name="server" placeholder="http://servidor:8080" autocapitalize="off" autocorrect="off" spellcheck="false"></label>' +
    '<label class="row"><span class="label">Usuario</span><input type="text" name="user" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="username"></label>' +
    '<label class="row"><span class="label">Contraseña</span><input type="password" name="pass" autocomplete="current-password"></label></div>' +
    '<div class="group-title m">Lista M3U</div><div class="group m">' +
    '<label class="row"><span class="label">URL de la lista</span><input type="url" name="url" placeholder="http://…/lista.m3u8" autocapitalize="off" autocorrect="off" spellcheck="false"></label>' +
    '<label class="row"><span class="label">Guía EPG</span><input type="url" name="epg" placeholder="Opcional" autocapitalize="off" autocorrect="off" spellcheck="false"></label></div>' +
    '<p class="note">Tus datos se guardan solo en este iPhone.</p>' +
    '<div style="padding:24px 16px" class="btn-row"><button class="btn primary save">Guardar y entrar</button></div>' +
    (isNew ? '' : '<div class="group"><button class="row tap danger del">Eliminar perfil</button></div>') + '</div>';
  bindBack(this.el);
  var f = {};
  var self = this;
  this.el.querySelectorAll('[name]').forEach(function (i) { f[i.name] = i; if (p[i.name] != null) i.value = p[i.name]; });
  function sync() {
    var t = f.type.value;
    self.el.querySelectorAll('.x').forEach(function (n) { n.classList.toggle('hidden', t !== 'xtream'); });
    self.el.querySelectorAll('.m').forEach(function (n) { n.classList.toggle('hidden', t !== 'm3u'); });
  }
  f.type.addEventListener('change', sync);
  sync();
  this.el.querySelector('.save').addEventListener('click', function () {
    var np = { id: p.id, type: f.type.value, name: f.name.value.trim() };
    if (np.type === 'xtream') {
      if (!f.server.value.trim() || !f.user.value.trim() || !f.pass.value) return U.toast('Completa servidor, usuario y contraseña');
      np.server = f.server.value.trim(); np.user = f.user.value.trim(); np.pass = f.pass.value;
    } else if (np.type === 'm3u') {
      if (!f.url.value.trim()) return U.toast('Escribe la URL de la lista');
      var x = detectXtreamFromM3U(f.url.value);
      if (x) { np.type = 'xtream'; np.server = x.server; np.user = x.user; np.pass = x.pass; U.toast('La lista es de un servidor Xtream: se usará su API'); }
      else { np.url = f.url.value.trim(); np.epg = f.epg.value.trim(); }
    }
    if (!np.name) np.name = np.type === 'demo' ? 'Demostración' : (np.user || 'Mi IPTV');
    App.login(Profiles.save(np));
  });
  var del = this.el.querySelector('.del');
  if (del) del.addEventListener('click', function () {
    confirmBox('¿Eliminar el perfil "' + p.name + '"? Se borran sus favoritos y su progreso.', function () { Profiles.remove(p.id); Nav.back(); });
  });
}

/* ============================ INICIO (pestañas) ============================ */
function HomeView() {
  var self = this;
  this.el = U.el('div', 'view');
  this.tabs = [
    { id: 'live', label: 'En vivo', icon: 'live' },
    { id: 'movie', label: 'Películas', icon: 'film' },
    { id: 'series', label: 'Series', icon: 'stack' },
    { id: 'search', label: 'Buscar', icon: 'search' },
    { id: 'settings', label: 'Ajustes', icon: 'gear' }
  ];
  this.el.innerHTML = '<div class="panes"></div><nav class="tabbar">' + this.tabs.map(function (t) {
    return '<button class="tab" data-t="' + t.id + '">' + U.icon(t.icon) + '<span>' + t.label + '</span></button>';
  }).join('') + '</nav>';
  this.panesEl = this.el.querySelector('.panes');
  this.panes = {};
  this.el.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () {
      var id = b.getAttribute('data-t');
      if (id === self.cur && self.panes[id] && self.panes[id].scrollTop) self.panes[id].scrollTop();
      else self.show(id);
    });
  });
  this.show(Store.get('lastTab') || 'live');
}
HomeView.prototype.show = function (id) {
  this.cur = id;
  Store.set('lastTab', id);
  var self = this;
  Object.keys(this.panes).forEach(function (k) { self.panes[k].el.classList.toggle('hidden', k !== id); });
  if (!this.panes[id]) {
    var p = id === 'live' ? new LivePane() : id === 'search' ? new SearchPane() : id === 'settings' ? new SettingsPane() : new BrowsePane(id);
    this.panes[id] = p;
    this.panesEl.appendChild(p.el);
  } else if (this.panes[id].onShow) this.panes[id].onShow();
  this.el.querySelectorAll('.tab').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-t') === id); });
};
HomeView.prototype.onShow = function () { var p = this.panes[this.cur]; if (p && p.onShow) p.onShow(); };

/* ---------- En vivo ---------- */
function LivePane() {
  var self = this;
  this.el = U.el('div', 'pane');
  this.el.innerHTML = '<div class="scroll"><div class="header"><div class="large-title">En vivo</div><div class="subtitle">' + U.esc(App.profile.name) + '</div></div>' +
    '<div class="chips"></div><div class="vlist"></div><div class="empty"><div class="spinner"></div>Cargando canales…</div></div>';
  this.scroller = this.el.querySelector('.scroll');
  this.chipsEl = this.el.querySelector('.chips');
  this.msg = this.el.querySelector('.empty');
  this.list = new VirtualList(this.scroller, this.el.querySelector('.vlist'), 68, function (it, i) { return self.row(it, i); });
  App.catalog('live').then(function (cat) {
    self.cat = cat;
    self.cats = [{ id: '__fav', name: 'Favoritos' }, { id: '__recent', name: 'Recientes' }, { id: '__all', name: 'Todos' }].concat(cat.categories);
    var start = Store.get('liveCat') || (UserData.favs('live').length ? '__fav' : (cat.categories[0] ? cat.categories[0].id : '__all'));
    self.renderChips();
    self.select(start);
  }).catch(function (e) { self.msg.innerHTML = 'No se pudieron cargar los canales.<br>' + U.esc(e.message); });
}
LivePane.prototype.channelsFor = function (id) {
  if (id === '__fav') return Parental.filter(UserData.favs('live'));
  if (id === '__recent') return Parental.filter(UserData.recentLive());
  if (id === '__all') return this.cat.items;
  return this.cat.byCat[id] || [];
};
LivePane.prototype.renderChips = function () {
  var self = this;
  this.chipsEl.innerHTML = '';
  this.cats.forEach(function (c) {
    var b = U.el('button', 'chip', U.esc(c.name) + '<span class="n">' + self.channelsFor(c.id).length + '</span>');
    b.setAttribute('data-c', c.id);
    b.addEventListener('click', function () { self.select(c.id); });
    self.chipsEl.appendChild(b);
  });
};
LivePane.prototype.select = function (id) {
  if (!this.cats.some(function (c) { return c.id === id; })) id = '__all';
  this.catId = id;
  Store.set('liveCat', id);
  this.channels = this.channelsFor(id);
  var self = this;
  this.chipsEl.querySelectorAll('.chip').forEach(function (b) {
    var on = b.getAttribute('data-c') === id;
    b.classList.toggle('on', on);
    if (on && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
  this.list.set(this.channels);
  this.msg.classList.toggle('hidden', this.channels.length > 0);
  if (!this.channels.length) this.msg.innerHTML = id === '__fav' ? 'Aún no tienes favoritos.<br>Toca la estrella de un canal para añadirlo.' : 'No hay canales aquí.';
};
LivePane.prototype.row = function (it, i) {
  var self = this;
  var n = U.el('div', 'ch');
  var e = App.provider.epgCached ? App.provider.epgCached(it) : null;
  var now = e && e.filter(function (p) { return p.start <= Date.now() && p.end > Date.now(); })[0];
  var fav = UserData.isFav(it);
  n.innerHTML = Cards.logo(it) + '<div class="ch-text"><div class="ch-name"><span class="ch-num">' + U.esc(it.num || i + 1) + '</span>' + U.esc(it.name) + '</div>' +
    '<div class="ch-now">' + (now ? U.esc(now.title) : '') + '</div></div><button class="star' + (fav ? ' on' : '') + '">' + U.icon(fav ? 'heartFill' : 'heart') + '</button>';
  n.addEventListener('click', function (ev) {
    if (ev.target.closest('.star')) {
      favToast(UserData.toggleFav(it));
      var y = self.scroller.scrollTop;
      self.renderChips();
      self.select(self.catId);
      self.scroller.scrollTop = y;
      return;
    }
    PlayerView.playLive(self.channels, i);
  });
  return n;
};
LivePane.prototype.onShow = function () { if (this.cat && (this.catId === '__fav' || this.catId === '__recent')) this.select(this.catId); };
LivePane.prototype.scrollTop = function () { this.scroller.scrollTo({ top: 0, behavior: 'smooth' }); };

/* ---------- Películas / Series ---------- */
function BrowsePane(kind) {
  var self = this;
  this.kind = kind;
  this.el = U.el('div', 'pane');
  this.el.innerHTML = '<div class="scroll"><div class="header"><div class="large-title">' + (kind === 'movie' ? 'Películas' : 'Series') + '</div></div>' +
    '<div class="content"><div class="empty"><div class="spinner"></div>Cargando…</div></div></div>';
  this.scroller = this.el.querySelector('.scroll');
  this.content = this.el.querySelector('.content');
  App.catalog(kind).then(function (cat) { self.cat = cat; self.build(); })
    .catch(function (e) { self.content.innerHTML = '<div class="empty">No se pudo cargar.<br>' + U.esc(e.message) + '</div>'; });
}
BrowsePane.prototype.build = function () {
  var self = this, kind = this.kind, cat = this.cat;
  var open = function (it) { App.openItem(it); };
  this.content.innerHTML = '';
  var cont = kind === 'movie'
    ? Parental.filter(UserData.resumeList('movie').map(function (r) { return r.item; }))
    : Parental.filter(UserData.seriesProgressList()).map(function (p) { return Object.assign({}, p.item, { _label: 'T' + p.ep.season + ' · E' + p.ep.episode }); });
  var recent = cat.items.filter(function (i) { return i.added; }).sort(function (a, b) { return b.added - a.added; }).slice(0, 40);
  var featured = cont[0] || recent[0] || cat.items[0];
  if (featured) this.content.appendChild(this.hero(featured, cont[0] ? 'Continuar viendo' : 'Nuevo'));
  if (cont.length) this.content.appendChild(makeShelf('Continuar viendo', cont, open));
  var favs = Parental.filter(UserData.favs(kind));
  if (favs.length) this.content.appendChild(makeShelf('Mis favoritos', favs, open, function () { Nav.push(new GridView('Mis favoritos', favs)); }));
  if (recent.length > 10) this.content.appendChild(makeShelf('Agregados recientemente', recent, open));
  cat.categories.forEach(function (c) {
    var items = cat.byCat[c.id];
    self.content.appendChild(makeShelf(c.name, items, open, function () { Nav.push(new GridView(c.name, items)); }));
  });
  if (!cat.items.length) this.content.innerHTML = '<div class="empty">Esta cuenta no tiene ' + (kind === 'movie' ? 'películas' : 'series') + '.</div>';
};
BrowsePane.prototype.hero = function (it, kicker) {
  var n = U.el('div', 'hero');
  var img = it.backdrop || it.poster || '';
  n.innerHTML = '<div class="hero-img' + (it.backdrop ? '' : ' blur') + '"' + (img ? ' style="background-image:url(&quot;' + U.esc(img) + '&quot;)"' : '') + '></div><div class="hero-shade"></div>' +
    (it.poster ? '<img class="hero-poster" src="' + U.esc(it.poster) + '" alt="">' : '') +
    '<div class="hero-info" style="right:' + (it.poster ? '104px' : '16px') + '"><div class="hero-kicker">' + U.esc(kicker) + '</div><div class="hero-title">' + U.esc(it.name) + '</div>' +
    '<div class="hero-meta">' + U.esc([it.year, it.rating && it.rating !== '0.0' ? '★ ' + it.rating : '', it._label].filter(Boolean).join(' · ')) + '</div></div>';
  n.addEventListener('click', function () { App.openItem(it); });
  return n;
};
BrowsePane.prototype.onShow = function () { if (this.cat) { var y = this.scroller.scrollTop; this.build(); this.scroller.scrollTop = y; } };
BrowsePane.prototype.scrollTop = function () { this.scroller.scrollTo({ top: 0, behavior: 'smooth' }); };

/* ---------- Cuadrícula de una categoría ---------- */
function GridView(title, items) {
  var self = this;
  this.items = items;
  this.n = 0;
  this.el = U.el('div', 'view');
  this.el.innerHTML = '<div class="scroll">' + navbar(title) + '<div class="grid"></div><div class="sentinel"></div><div style="height:40px"></div></div>';
  bindBack(this.el);
  this.grid = this.el.querySelector('.grid');
  this.more();
  if ('IntersectionObserver' in window) {
    this.io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) self.more(); }, { root: this.el.querySelector('.scroll'), rootMargin: '800px 0px' });
    this.io.observe(this.el.querySelector('.sentinel'));
  }
}
GridView.prototype.more = function () {
  var self = this;
  this.items.slice(this.n, this.n + 60).forEach(function (it) { self.grid.appendChild(Cards.poster(it, function (x) { App.openItem(x); })); });
  this.n += 60;
};
GridView.prototype.destroy = function () { if (this.io) this.io.disconnect(); };

/* ============================ DETALLE: PELÍCULA ============================ */
function MovieView(item) {
  this.item = item;
  this.info = item._info || {};
  this.el = U.el('div', 'view');
  this.render();
  var self = this;
  App.provider.movieInfo(item).then(function (info) { self.info = item._info = info || {}; self.render(); });
}
MovieView.prototype.render = function () {
  var it = this.item, inf = this.info, self = this;
  var img = inf.backdrop || it.backdrop || inf.poster || it.poster || '';
  var r = UserData.getResume(it);
  var fav = UserData.isFav(it);
  var rating = inf.rating || it.rating;
  this.el.innerHTML = '<div class="scroll">' + navbar('', { clear: true }) +
    '<div class="detail-top"><div class="hero-img' + (inf.backdrop || it.backdrop ? '' : ' blur') + '"' + (img ? ' style="background-image:url(&quot;' + U.esc(img) + '&quot;)"' : '') + '></div><div class="hero-shade"></div></div>' +
    '<div class="detail-body"><div class="detail-title">' + U.esc(it.name) + '</div><div class="detail-meta">' +
    [inf.year || it.year, rating && rating !== '0.0' ? '<span class="tag">★ ' + U.esc(rating) + '</span>' : '', inf.duration ? U.fmtDuration(inf.duration) : '', inf.genre ? U.esc(inf.genre) : '', fmtTag(it.ext)].filter(Boolean).join(' · ') + '</div>' +
    '<div class="btn-row">' + (r ? '<button class="btn primary" data-a="resume">' + U.icon('play') + 'Reanudar ' + U.fmtTime(r.pos) + '</button><button class="btn" data-a="start">' + U.icon('restart') + 'Inicio</button>'
      : '<button class="btn primary" data-a="start">' + U.icon('play') + 'Reproducir</button>') +
    '<button class="btn" data-a="fav" style="flex:0 0 52px;padding:0">' + U.icon(fav ? 'heartFill' : 'heart') + '</button></div>' +
    (r ? '<div class="resume-bar"><div class="prog"><i style="width:' + Math.round(r.pos / r.dur * 100) + '%"></i></div>Quedan ' + U.fmtDuration(r.dur - r.pos) + '</div>' : '') +
    '<div class="detail-plot">' + U.esc(inf.plot || it.plot || '') + '</div>' +
    (inf.cast ? '<div class="detail-extra"><b>Reparto:</b> ' + U.esc(inf.cast) + '</div>' : '') +
    (inf.director ? '<div class="detail-extra"><b>Dirección:</b> ' + U.esc(inf.director) + '</div>' : '') + '</div></div>';
  bindBack(this.el);
  this.el.querySelectorAll('[data-a]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = b.getAttribute('data-a');
      if (a === 'resume') PlayerView.playVod({ item: it, startAt: r.pos });
      else if (a === 'start') PlayerView.playVod({ item: it, startAt: 0 });
      else if (a === 'fav') { favToast(UserData.toggleFav(it)); self.render(); }
    });
  });
};
MovieView.prototype.onShow = function () { this.render(); };

/* ============================ DETALLE: SERIE ============================ */
function SeriesView(series) {
  var self = this;
  this.series = series;
  this.seasonIdx = 0;
  this.el = U.el('div', 'view');
  this.el.innerHTML = '<div class="scroll">' + navbar('', { clear: true }) + '<div class="empty" style="padding-top:120px"><div class="spinner"></div>Cargando episodios…</div></div>';
  bindBack(this.el);
  App.provider.seriesInfo(series).then(function (d) {
    self.data = d;
    var sp = UserData.getSeriesProgress(series);
    if (sp) d.seasons.forEach(function (s, i) { if (s.num === sp.ep.season) self.seasonIdx = i; });
    self.render();
  }).catch(function (e) { self.el.querySelector('.empty').innerHTML = 'No se pudo cargar la serie.<br>' + U.esc(e.message); });
}
SeriesView.prototype.all = function () { var out = []; (this.data ? this.data.seasons : []).forEach(function (s) { out = out.concat(s.episodes); }); return out; };
SeriesView.prototype.next = function () {
  var all = this.all(), sp = UserData.getSeriesProgress(this.series);
  if (!all.length) return null;
  if (!sp) return { ep: all[0], label: 'Ver T' + all[0].season + ':E' + all[0].episode };
  var idx = -1;
  all.forEach(function (e, i) { if (String(e.id) === String(sp.ep.id)) idx = i; });
  if (idx < 0) return { ep: all[0], label: 'Ver T' + all[0].season + ':E' + all[0].episode };
  var r = UserData.getResume(all[idx]);
  if (r) return { ep: all[idx], start: r.pos, label: 'Continuar T' + all[idx].season + ':E' + all[idx].episode };
  var nx = all[idx + 1] || all[idx];
  return { ep: nx, label: 'Ver T' + nx.season + ':E' + nx.episode };
};
SeriesView.prototype.render = function () {
  var s = this.series, d = this.data, inf = d.info || {}, self = this;
  var img = inf.backdrop || s.backdrop || inf.poster || s.poster || '';
  var nt = this.next(), fav = UserData.isFav(s);
  var season = d.seasons[this.seasonIdx];
  var rating = inf.rating || s.rating;
  var y = this.el.querySelector('.scroll') ? this.el.querySelector('.scroll').scrollTop : 0;
  this.el.innerHTML = '<div class="scroll">' + navbar('', { clear: true }) +
    '<div class="detail-top"><div class="hero-img' + (inf.backdrop || s.backdrop ? '' : ' blur') + '"' + (img ? ' style="background-image:url(&quot;' + U.esc(img) + '&quot;)"' : '') + '></div><div class="hero-shade"></div></div>' +
    '<div class="detail-body"><div class="detail-title">' + U.esc(s.name) + '</div><div class="detail-meta">' +
    [inf.year || s.year, rating && rating !== '0.0' ? '<span class="tag">★ ' + U.esc(rating) + '</span>' : '', d.seasons.length + (d.seasons.length === 1 ? ' temporada' : ' temporadas'), inf.genre || s.genre].filter(Boolean).map(function (x) { return String(x).indexOf('<') === 0 ? x : U.esc(x); }).join(' · ') + '</div>' +
    '<div class="btn-row">' + (nt ? '<button class="btn primary" data-a="play">' + U.icon('play') + U.esc(nt.label) + '</button>' : '') +
    '<button class="btn" data-a="fav" style="flex:0 0 52px;padding:0">' + U.icon(fav ? 'heartFill' : 'heart') + '</button></div>' +
    '<div class="detail-plot">' + U.esc(inf.plot || s.plot || '') + '</div></div>' +
    '<div class="chips"></div><div class="eps" style="padding:0 calc(var(--pad) + var(--right)) 40px calc(var(--pad) + var(--left))"></div></div>';
  bindBack(this.el);
  var chips = this.el.querySelector('.chips');
  d.seasons.forEach(function (x, i) {
    var c = U.el('button', 'chip' + (i === self.seasonIdx ? ' on' : ''), U.esc(x.name));
    c.addEventListener('click', function () { self.seasonIdx = i; self.render(); });
    chips.appendChild(c);
  });
  var fallback = inf.backdrop || s.backdrop || inf.poster || s.poster || '';
  var eps = this.el.querySelector('.eps');
  (season ? season.episodes : []).forEach(function (ep) {
    var r = UserData.getResume(ep);
    var n = U.el('div', 'ep');
    var pic = ep.poster || fallback;
    n.innerHTML = '<div class="ep-art"><div class="fb" style="--h:' + U.hue(ep.name) + '"></div>' + (pic ? '<img loading="lazy" src="' + U.esc(pic) + '" alt="">' : '') +
      (r ? '<div class="prog"><i style="width:' + Math.round(r.pos / r.dur * 100) + '%"></i></div>' : '') + '</div>' +
      '<div class="ep-text"><div class="ep-title">' + ep.episode + '. ' + U.esc(ep.name) + '</div><div class="ep-plot">' + U.esc(ep.plot || '') + '</div>' +
      '<div class="ep-dur">' + [ep.dur ? U.fmtDuration(ep.dur) : '', fmtTag(ep.ext)].filter(Boolean).join(' · ') + '</div></div>';
    n.addEventListener('click', function () { self.play(ep, r ? r.pos : 0); });
    eps.appendChild(n);
  });
  this.el.querySelectorAll('[data-a]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = b.getAttribute('data-a');
      if (a === 'play' && nt) self.play(nt.ep, nt.start || 0);
      else if (a === 'fav') { favToast(UserData.toggleFav(s)); self.render(); }
    });
  });
  this.el.querySelector('.scroll').scrollTop = y;
};
SeriesView.prototype.play = function (ep, startAt) {
  var all = this.all(), idx = 0;
  all.forEach(function (e, i) { if (String(e.id) === String(ep.id)) idx = i; });
  PlayerView.playVod({ item: all[idx], list: all, index: idx, series: this.series, startAt: startAt || 0 });
};
SeriesView.prototype.onShow = function () { if (this.data) this.render(); };

/* ============================ BUSCAR ============================ */
function SearchPane() {
  var self = this;
  this.scope = 'all';
  this.el = U.el('div', 'pane');
  this.el.innerHTML = '<div class="scroll"><div class="header"><div class="large-title">Buscar</div></div>' +
    '<div class="searchbox">' + U.icon('search') + '<input type="search" placeholder="Canales, películas o series" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></div>' +
    '<div class="chips"></div><div class="results"><div class="empty">Escribe al menos 2 letras.<br>Puedes dictar con el micrófono del teclado.</div></div></div>';
  this.input = this.el.querySelector('input');
  this.results = this.el.querySelector('.results');
  var chips = this.el.querySelector('.chips');
  [['all', 'Todo'], ['live', 'En vivo'], ['movie', 'Películas'], ['series', 'Series']].forEach(function (s) {
    var c = U.el('button', 'chip' + (s[0] === self.scope ? ' on' : ''), s[1]);
    c.addEventListener('click', function () {
      self.scope = s[0];
      chips.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === c); });
      self.search();
    });
    chips.appendChild(c);
  });
  this.input.addEventListener('input', U.debounce(function () { self.search(); }, 350));
  this.input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { self.input.blur(); self.search(); } });
}
SearchPane.prototype.search = function () {
  var q = normText(this.input.value.trim()), self = this;
  if (q.length < 2) { this.results.innerHTML = '<div class="empty">Escribe al menos 2 letras.</div>'; return; }
  var kinds = this.scope === 'all' ? ['live', 'movie', 'series'] : [this.scope];
  var words = q.split(/\s+/);
  var titles = { live: 'Canales', movie: 'Películas', series: 'Series' };
  Promise.all(kinds.map(function (k) { return App.catalog(k).catch(function () { return { items: [] }; }); })).then(function (cats) {
    if (normText(self.input.value.trim()) !== q) return;
    self.results.innerHTML = '';
    var total = 0;
    cats.forEach(function (c, i) {
      var k = kinds[i], res = [];
      for (var j = 0; j < c.items.length && res.length < 120; j++) {
        var it = c.items[j];
        if (it._s == null) it._s = normText(it.name);
        if (words.every(function (w) { return it._s.indexOf(w) >= 0; })) res.push(it);
      }
      if (!res.length) return;
      total += res.length;
      if (k === 'live') {
        var sec = U.el('section', 'shelf');
        sec.innerHTML = '<div class="shelf-head"><div class="shelf-title">' + titles[k] + ' (' + res.length + ')</div></div>';
        res.slice(0, 40).forEach(function (it, idx) {
          var n = U.el('div', 'ch');
          n.style.position = 'relative';
          n.innerHTML = Cards.logo(it) + '<div class="ch-text"><div class="ch-name">' + U.esc(it.name) + '</div><div class="ch-now">' + U.esc((self.catName(it)) || '') + '</div></div>';
          n.addEventListener('click', function () { PlayerView.playLive(res, idx); });
          sec.appendChild(n);
        });
        self.results.appendChild(sec);
      } else {
        self.results.appendChild(makeShelf(titles[k] + ' (' + res.length + ')', res, function (x) { App.openItem(x); }, function () { Nav.push(new GridView(titles[k], res)); }, 30));
      }
    });
    if (!total) self.results.innerHTML = '<div class="empty">Sin resultados para "' + U.esc(self.input.value) + '".</div>';
  });
};
SearchPane.prototype.catName = function (it) {
  var c = App.provider.cache && App.provider.cache.live;
  if (!c) return '';
  var f = c.categories.filter(function (x) { return x.id === it.cat; })[0];
  return f ? f.name : '';
};

function normText(s) {
  s = String(s || '').toLowerCase();
  try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
  return s;
}

/* ============================ AJUSTES ============================ */
function SettingsPane() {
  this.el = U.el('div', 'pane');
  this.render();
}
SettingsPane.prototype.onShow = function () { this.render(); };
SettingsPane.prototype.render = function () {
  var self = this, a = App.account || {};
  function sel(key, label, opts, desc) {
    return '<label class="row"><span class="label">' + label + (desc ? '<small>' + desc + '</small>' : '') + '</span><select data-k="' + key + '">' +
      opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(Settings.get(key)) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }
  function sw(key, label, desc) {
    return '<div class="row"><span class="label">' + label + (desc ? '<small>' + desc + '</small>' : '') + '</span><label class="switch"><input type="checkbox" data-sw="' + key + '"' + (Settings.get(key) ? ' checked' : '') + '><span></span></label></div>';
  }
  var acc = [['Perfil', App.profile.name], ['Tipo', a.type], ['Usuario', a.user], ['Estado', a.status]];
  if (a.exp) acc.push(['Vence', a.exp.toLocaleDateString('es-HN', { day: 'numeric', month: 'short', year: 'numeric' })]);
  if (a.maxCons) acc.push(['Conexiones', (a.activeCons || 0) + ' de ' + a.maxCons]);
  if (a.counts) acc.push(['Contenido', a.counts]);
  this.el.innerHTML = '<div class="scroll"><div class="header"><div class="large-title">Ajustes</div></div>' +
    '<div class="group-title">Reproducción</div><div class="group">' +
    sel('audioLang', 'Idioma de audio', [['spa', 'Español'], ['eng', 'Inglés'], ['por', 'Portugués'], ['orig', 'Original']]) +
    sw('subsDefault', 'Subtítulos automáticos', 'Si el video los trae') +
    sel('subsLang', 'Idioma de subtítulos', [['spa', 'Español'], ['eng', 'Inglés'], ['por', 'Portugués']]) +
    sel('subsSize', 'Tamaño de subtítulos', [['s', 'Pequeño'], ['m', 'Mediano'], ['l', 'Grande']]) +
    sw('compatMode', 'Modo compatible para MKV', 'Safari no abre MKV: se convierten en el teléfono') + '</div>' +
    '<div class="group-title">Control parental</div><div class="group">' +
    sw('hideAdult', 'Ocultar contenido para adultos', 'Para mostrarlo pide el PIN (inicial 0000)') +
    '<button class="row tap" data-a="pin"><span class="label">Cambiar PIN</span><span class="value">›</span></button></div>' +
    '<div class="group-title">Cuenta</div><div class="group">' + acc.filter(function (r) { return r[1]; }).map(function (r) {
      return '<div class="row"><span class="label">' + U.esc(r[0]) + '</span><span class="value">' + U.esc(r[1]) + '</span></div>';
    }).join('') + '</div>' +
    '<div class="group" style="margin-top:16px">' +
    '<button class="row tap" data-a="refresh"><span class="label">Actualizar listas</span></button>' +
    '<button class="row tap" data-a="profiles"><span class="label">Cambiar de perfil</span></button></div>' +
    '<p class="note">Aurora · gratis y sin anuncios. No incluye contenido: usa tu propia suscripción.</p></div>';
  this.el.querySelectorAll('select[data-k]').forEach(function (s) {
    s.addEventListener('change', function () {
      Settings.set(s.getAttribute('data-k'), s.value);
      if (s.getAttribute('data-k') === 'subsSize') Subs.applySize();
    });
  });
  this.el.querySelectorAll('input[data-sw]').forEach(function (c) {
    c.addEventListener('change', function () {
      var k = c.getAttribute('data-sw');
      if (k === 'hideAdult') {
        if (!c.checked) {
          c.checked = true;
          askPin('Mostrar contenido para adultos', function () { Settings.set('hideAdult', false); App.refreshHome(); U.toast('Contenido para adultos visible'); });
        } else { Settings.set('hideAdult', true); App.refreshHome(); U.toast('Contenido para adultos oculto'); }
        return;
      }
      Settings.set(k, c.checked);
    });
  });
  this.el.querySelectorAll('[data-a]').forEach(function (b) {
    b.addEventListener('click', function () {
      var a = b.getAttribute('data-a');
      if (a === 'pin') askPin('PIN actual', function () {
        var n1 = window.prompt('Nuevo PIN (4 números):');
        if (!n1 || !/^\d{4}$/.test(n1)) return U.toast('El PIN debe tener 4 números');
        if (window.prompt('Repite el nuevo PIN:') !== n1) return U.toast('Los PIN no coinciden');
        Settings.set('pin', n1); U.toast('PIN guardado');
      });
      else if (a === 'refresh') App.reloadCatalogs();
      else if (a === 'profiles') App.logout();
    });
  });
};
