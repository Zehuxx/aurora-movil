'use strict';
/* Componentes de la interfaz táctil: navegación, hojas inferiores y tarjetas */

/* ---------- Navegación con historial (botón atrás del sistema y gestos) ---------- */
var Nav = {
  stack: [],
  root: null,
  init: function () {
    this.root = document.getElementById('app');
    var self = this;
    window.addEventListener('popstate', function () { self.onPop(); });
  },
  top: function () { return this.stack[this.stack.length - 1]; },
  push: function (view) {
    var prev = this.top();
    if (prev) { prev.el.classList.add('hidden'); if (prev.onHide) prev.onHide(); }
    this.stack.push(view);
    this.root.appendChild(view.el);
    if (view.onShow) view.onShow();
    history.pushState({ depth: this.stack.length }, '');
  },
  back: function () { if (this.stack.length > 1) history.back(); },
  onPop: function () {
    /* "atrás" (gesto o botón del sistema) cierra primero la hoja o el reproductor, sin salir de la pantalla */
    if (Sheet.current) { Sheet.close(true); history.pushState({ depth: this.stack.length }, ''); return; }
    if (PlayerView.open) { PlayerView.close(true); history.pushState({ depth: this.stack.length }, ''); return; }
    if (this.stack.length <= 1) { history.pushState({ depth: 1 }, ''); return; }
    var v = this.stack.pop();
    if (v.destroy) v.destroy();
    v.el.remove();
    var t = this.top();
    t.el.classList.remove('hidden');
    if (t.onShow) t.onShow();
  },
  reset: function (view) {
    while (this.stack.length) { var v = this.stack.pop(); if (v.destroy) v.destroy(); v.el.remove(); }
    this.stack.push(view);
    this.root.appendChild(view.el);
    if (view.onShow) view.onShow();
    history.replaceState({ depth: 1 }, '');
  }
};

/* ---------- Hoja inferior (menús) ---------- */
var Sheet = {
  current: null,
  /* o: { title, subtitle, options: [{ label, sub, check, disabled, action, keep, stepper:{minus,plus} }] } */
  open: function (o) {
    this.close(true);
    var w = U.el('div', 'sheet-wrap');
    w.innerHTML = '<div class="sheet-back"></div><div class="sheet"><div class="sheet-grab"></div>' +
      (o.title ? '<h3>' + U.esc(o.title) + '</h3>' : '') + (o.subtitle ? '<div class="sheet-sub">' + U.esc(o.subtitle) + '</div>' : '') +
      '<div class="sheet-list"></div></div>';
    var list = w.querySelector('.sheet-list');
    var self = this;
    function render() {
      list.innerHTML = '';
      o.options.forEach(function (op) {
        var label = typeof op.label === 'function' ? op.label() : op.label;
        var n = U.el('div', 'opt' + (op.disabled ? ' disabled' : ''));
        n.innerHTML = '<div class="grow">' + U.esc(label) + (op.sub ? '<small>' + U.esc(op.sub) + '</small>' : '') + '</div>' +
          (op.stepper ? '<div class="stepper"><button data-s="-">−</button><button data-s="+">+</button></div>' : '') +
          (op.check ? '<span class="check">✓</span>' : '');
        n.addEventListener('click', function (e) {
          var s = e.target.getAttribute && e.target.getAttribute('data-s');
          if (s && op.stepper) { (s === '-' ? op.stepper.minus : op.stepper.plus)(); render(); return; }
          if (op.disabled || !op.action) return;
          if (op.keep) { op.action(); render(); return; }
          self.close(true);
          op.action();
        });
        list.appendChild(n);
      });
    }
    render();
    w.querySelector('.sheet-back').addEventListener('click', function () { self.close(true); });
    document.body.appendChild(w);
    this.current = w;
  },
  close: function () {
    if (this.current) { this.current.remove(); this.current = null; }
  }
};

/* ---------- Tarjetas ---------- */
var Cards = {
  art: function (name, img) {
    return '<div class="fb" style="--h:' + U.hue(name) + '"><span>' + U.esc(name) + '</span></div>' +
      (img ? '<img loading="lazy" src="' + U.esc(img) + '" alt="">' : '');
  },
  poster: function (item, onTap) {
    var n = U.el('div', 'poster');
    var prog = '';
    if (item.type === 'movie') { var r = UserData.getResume(item); if (r) prog = '<div class="prog"><i style="width:' + Math.round(r.pos / r.dur * 100) + '%"></i></div>'; }
    n.innerHTML = '<div class="poster-art">' + Cards.art(item.name, item.poster || item.logo) + prog +
      (item._label ? '<span class="badge">' + U.esc(item._label) + '</span>' : '') +
      (UserData.isFav(item) ? '<span class="favdot">' + U.icon('heartFill') + '</span>' : '') +
      '</div><div class="poster-name">' + U.esc(item.name) + '</div>';
    n.addEventListener('click', function () { onTap(item); });
    return n;
  },
  logo: function (it) {
    return '<div class="ch-logo">' + (it.logo ? '<img loading="lazy" src="' + U.esc(it.logo) + '" alt="">' : '') + '<b>' + U.esc(U.initials(it.name)) + '</b></div>';
  }
};

/* Estante horizontal que se llena solo cuando aparece en pantalla */
var shelfObserver = null;
function makeShelf(title, items, onTap, onMore, limit) {
  limit = limit || 24;
  var s = U.el('section', 'shelf');
  s.innerHTML = '<div class="shelf-head"><div class="shelf-title">' + U.esc(title) + '</div>' +
    (onMore && items.length > limit ? '<button class="shelf-more">Ver todo</button>' : '') + '</div><div class="shelf-row"></div>';
  var row = s.querySelector('.shelf-row');
  s._fill = function () {
    if (s._filled) return;
    s._filled = true;
    items.slice(0, limit).forEach(function (it) { row.appendChild(Cards.poster(it, onTap)); });
  };
  var more = s.querySelector('.shelf-more');
  if (more) more.addEventListener('click', onMore);
  if (!shelfObserver && 'IntersectionObserver' in window) {
    shelfObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target._fill(); shelfObserver.unobserve(e.target); } });
    }, { rootMargin: '600px 0px' });
  }
  if (shelfObserver) shelfObserver.observe(s); else s._fill();
  return s;
}

/* Lista vertical virtual (miles de canales) dentro de un contenedor con scroll */
function VirtualList(scroller, container, rowH, render) {
  this.scroller = scroller; this.c = container; this.rowH = rowH; this.render = render;
  this.items = []; this.nodes = {};
  var self = this;
  this.onScroll = function () { self.update(); };
  scroller.addEventListener('scroll', this.onScroll, { passive: true });
  window.addEventListener('resize', this.onScroll);
}
VirtualList.prototype.set = function (items) {
  this.items = items;
  this.c.innerHTML = '';
  this.nodes = {};
  this.c.style.height = (items.length * this.rowH) + 'px';
  this.update();
};
VirtualList.prototype.update = function () {
  var top = this.scroller.scrollTop - this.c.offsetTop;
  var h = this.scroller.clientHeight;
  var from = Math.max(0, Math.floor(top / this.rowH) - 8), to = Math.min(this.items.length - 1, Math.ceil((top + h) / this.rowH) + 8);
  var self = this;
  Object.keys(this.nodes).forEach(function (k) { if (k < from || k > to) { self.nodes[k].remove(); delete self.nodes[k]; } });
  for (var i = from; i <= to; i++) {
    if (this.nodes[i]) continue;
    var n = this.render(this.items[i], i);
    n.style.top = (i * this.rowH) + 'px';
    this.c.appendChild(n);
    this.nodes[i] = n;
  }
};
VirtualList.prototype.refresh = function () {
  var self = this;
  Object.keys(this.nodes).forEach(function (k) { self.nodes[k].remove(); });
  this.nodes = {};
  this.update();
};

/* Pide el PIN del control parental */
function askPin(title, ok) {
  var pin = window.prompt(title + '\nEscribe el PIN de 4 números:');
  if (pin == null) return;
  if (pin === String(Settings.get('pin'))) ok(); else U.toast('PIN incorrecto');
}

function confirmBox(text, ok) { if (window.confirm(text)) ok(); }
