'use strict';
/* Arranque de Aurora Móvil y sesión */

var App = {
  provider: null,
  profile: null,
  account: null,

  start: function () {
    Nav.init();
    Subs.init();
    PlayerView.init();
    Nav.reset(new ProfilesView());
    var self = this;
    this.loadEnvProfile().then(function (envProfile) {
      if (envProfile) return self.login(envProfile);
      var last = Profiles.get(Store.get('lastProfile'));
      if (last && Settings.get('autoLogin')) self.login(last);
    });
    document.addEventListener('visibilitychange', function () { if (document.hidden && App.profile) { PlayerView.saveProgress(); UserData.saveNow(); } });
  },

  /* Solo al probar en la PC con herramientas/servidor-local.js: perfil desde el archivo .env */
  loadEnvProfile: function () {
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return Promise.resolve(null);
    return U.request('/env.json', { timeout: 4000 }).then(function (e) {
      if (!e || !e.type) return null;
      var p = { id: 'env-local', type: e.type, name: e.name || 'Mi IPTV' };
      ['server', 'user', 'pass', 'url', 'epg'].forEach(function (k) { if (e[k]) p[k] = e[k]; });
      return Profiles.save(p);
    }).catch(function () { return null; });
  },

  login: function (p) {
    var self = this;
    U.loading('Conectando con ' + p.name + '…');
    var provider = createProvider(p);
    return provider.login().then(function (account) {
      U.loading(false);
      self.provider = provider;
      self.profile = p;
      self.account = account;
      Store.set('lastProfile', p.id);
      UserData.load(p.id);
      Nav.reset(new HomeView());
    }).catch(function (e) {
      U.loading(false);
      U.toast('No se pudo entrar: ' + (e && e.message ? e.message : 'error'), 6000);
    });
  },

  logout: function () {
    if (PlayerView.open) PlayerView.close();
    if (this.profile) UserData.saveNow();
    this.provider = null;
    this.profile = null;
    Store.remove('lastProfile');
    Nav.reset(new ProfilesView());
  },

  catalog: function (kind) {
    return this.provider.catalog(kind).then(function (cat) { return Parental.apply(kind, cat); });
  },

  refreshHome: function () { Nav.reset(new HomeView()); },

  reloadCatalogs: function () {
    var p = this.profile;
    Cache.clearPrefix(p.id + ':').then(function () { App.login(p); });
  },

  openItem: function (item) {
    if (item.type === 'live') PlayerView.playLive([item], 0);
    else if (item.type === 'movie') Nav.push(new MovieView(item));
    else if (item.type === 'series') Nav.push(new SeriesView(item));
  }
};

window.addEventListener('load', function () { App.start(); });
