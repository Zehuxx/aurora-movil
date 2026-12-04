// Servidor local para usar Aurora TV en el navegador de la PC.
// - Sirve los archivos de la app.
// - /proxy?url=...  reenvía las peticiones al proveedor IPTV (evita el bloqueo CORS del navegador).
// - /env.json       entrega el perfil definido en el archivo .env (credenciales locales).
// Solo escucha en 127.0.0.1: nadie más en la red puede usarlo. No registra URLs ni contraseñas.
//
// Uso:  node herramientas/servidor-local.js [--puerto 8765] [--env ruta/al/.env]

const http = require('http'), https = require('https'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function arg(nombre, def) { const i = args.indexOf(nombre); return i >= 0 && args[i + 1] ? args[i + 1] : def; }
const puerto = parseInt(arg('--puerto', process.env.PUERTO || '8765'), 10);
const rutaEnv = path.resolve(arg('--env', path.join(raiz, '.env')));

const tipos = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.vtt': 'text/vtt; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.xml': 'text/xml'
};
const UA = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';

/* ---------- .env ---------- */
function leerEnv() {
  let texto;
  try { texto = fs.readFileSync(rutaEnv, 'utf8'); } catch (e) { return {}; }
  const env = {};
  texto.replace(/^﻿/, '').split(/\r?\n/).forEach((linea) => {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(linea);
    if (!m || linea.trim().startsWith('#')) return;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    env[m[1]] = v;
  });
  return env;
}

function perfilDesdeEnv() {
  const e = leerEnv();
  const tipo = (e.AURORA_TIPO || '').trim().toLowerCase();
  if (tipo === 'xtream' && e.XTREAM_SERVIDOR && e.XTREAM_USUARIO && e.XTREAM_CONTRASENA) {
    return { type: 'xtream', name: e.AURORA_NOMBRE || 'Mi IPTV', server: e.XTREAM_SERVIDOR, user: e.XTREAM_USUARIO, pass: e.XTREAM_CONTRASENA };
  }
  if (tipo === 'm3u' && e.M3U_URL) {
    return { type: 'm3u', name: e.AURORA_NOMBRE || 'Mi lista', url: e.M3U_URL, epg: e.M3U_EPG || '' };
  }
  if (tipo === 'demo') return { type: 'demo', name: e.AURORA_NOMBRE || 'Demostración' };
  return null;
}

/* ---------- Proxy ---------- */
function reescribirM3u8(texto, base) {
  return texto.split(/\r?\n/).map((l) => {
    const t = l.trim();
    if (!t) return l;
    if (t.startsWith('#')) return l.replace(/URI="([^"]+)"/g, (m, u) => 'URI="' + new URL(u, base).href + '"');
    try { return new URL(t, base).href; } catch (e) { return l; }
  }).join('\n');
}

function proxy(destino, req, res, saltos) {
  let mod;
  try { mod = new URL(destino).protocol === 'https:' ? https : http; } catch (e) { res.writeHead(400); return res.end('URL inválida'); }
  const cabeceras = { 'User-Agent': UA, 'Accept-Encoding': 'identity' };
  if (req.headers.range) cabeceras.Range = req.headers.range;
  const r = mod.get(destino, { headers: cabeceras, timeout: 45000, rejectUnauthorized: false }, (up) => {
    if ([301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location && saltos < 6) {
      up.resume();
      return proxy(new URL(up.headers.location, destino).href, req, res, saltos + 1);
    }
    const ct = up.headers['content-type'] || 'application/octet-stream';
    const salida = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Content-Type': ct, 'Cache-Control': 'no-store'
    };
    ['content-range', 'accept-ranges'].forEach((h) => { if (up.headers[h]) salida[h] = up.headers[h]; });
    if (/mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(destino)) {
      const partes = [];
      up.on('data', (c) => partes.push(c));
      up.on('end', () => { res.writeHead(up.statusCode, salida); res.end(reescribirM3u8(Buffer.concat(partes).toString('utf8'), destino)); });
    } else {
      if (up.headers['content-length']) salida['Content-Length'] = up.headers['content-length'];
      res.writeHead(up.statusCode, salida);
      up.pipe(res);
    }
  });
  r.on('timeout', () => r.destroy(new Error('tiempo agotado')));
  r.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end(); });
  res.on('close', () => r.destroy());
}

/* ---------- Diagnóstico de CORS ----------
   Revisa si una URL del proveedor permite que una página (tv.pistomio.com) la descargue directo y por partes.
   Devuelve solo cabeceras; nunca la URL (lleva credenciales). */
function pedir(destino, metodo, cabeceras, saltos) {
  return new Promise((resolver) => {
    let mod;
    try { mod = new URL(destino).protocol === 'https:' ? https : http; } catch (e) { return resolver([{ error: 'URL inválida' }]); }
    const r = mod.request(destino, { method: metodo, headers: Object.assign({ Origin: 'http://tv.pistomio.com', 'User-Agent': UA }, cabeceras), timeout: 15000 }, (x) => {
      x.destroy();
      const h = x.headers;
      const info = { metodo, estado: x.statusCode, servidor: new URL(destino).host.replace(/^[^.:]+/, '***'),
        permiteOrigen: h['access-control-allow-origin'] || 'NO', permiteCabeceras: h['access-control-allow-headers'] || 'NO',
        exponeCabeceras: h['access-control-expose-headers'] || 'NO', aceptaRangos: h['accept-ranges'] || 'NO', tipo: h['content-type'] || '' };
      if ([301, 302, 303, 307, 308].includes(x.statusCode) && h.location && saltos < 5) {
        return pedir(new URL(h.location, destino).href, metodo, cabeceras, saltos + 1).then((n) => resolver([info].concat(n)));
      }
      resolver([info]);
    });
    r.on('timeout', () => r.destroy(new Error('tiempo agotado')));
    r.on('error', (e) => resolver([{ metodo, error: e.message }]));
    r.end();
  });
}
async function diagnostico(destino, res) {
  const salida = {
    get: await pedir(destino, 'GET', {}, 0),
    getConRango: await pedir(destino, 'GET', { Range: 'bytes=0-99' }, 0),
    preflightRango: await pedir(destino, 'OPTIONS', { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' }, 0)
  };
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(salida, null, 1));
}

/* Analiza un video con ffprobe (si está instalado) y devuelve solo códecs y medidas, nunca la URL */
function diagnosticoVideo(destino, res) {
  const { execFile } = require('child_process');
  const args = ['-v', 'error', '-user_agent', UA, '-show_entries', 'format=format_name,duration,bit_rate:stream=index,codec_type,codec_name,profile,width,height,pix_fmt,channels:stream_tags=language,title', '-of', 'json', destino];
  execFile('ffprobe', args, { timeout: 45000, maxBuffer: 2 * 1024 * 1024 }, (err, out, errOut) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    if (err) return res.end(JSON.stringify({ error: String(errOut || err.message).replace(/https?:\/\/\S+/g, '[url]').slice(0, 400) }));
    res.end(out);
  });
}

/* ---------- Servidor ---------- */
const servidor = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range' });
    return res.end();
  }
  if (u.pathname === '/proxy') return proxy(u.searchParams.get('url') || '', req, res, 0);
  if (u.pathname === '/diagnostico-cors') return diagnostico(u.searchParams.get('url') || '', res);
  if (u.pathname === '/diagnostico-video') return diagnosticoVideo(u.searchParams.get('url') || '', res);
  if (u.pathname === '/env.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(perfilDesdeEnv()));
  }
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const archivo = path.join(raiz, p);
  /* nunca servir el .env ni archivos fuera del proyecto */
  if (!archivo.startsWith(raiz) || /(^|[\\/])\.env/i.test(p) || /[\\/]\.git([\\/]|$)/.test(p)) { res.writeHead(403); return res.end(); }
  fs.readFile(archivo, (err, datos) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': tipos[path.extname(archivo)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(datos);
  });
});

servidor.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('El puerto ' + puerto + ' ya está en uso. ¿Ya está abierto el servidor? Usa --puerto 8766');
  else console.error(e.message);
  process.exit(1);
});

servidor.listen(puerto, '127.0.0.1', () => {
  const perfil = perfilDesdeEnv();
  console.log('Aurora TV en el navegador: http://127.0.0.1:' + puerto);
  console.log(perfil ? 'Perfil del .env: ' + perfil.name + ' (' + perfil.type + ')' : 'Sin perfil en .env (puedes añadirlo desde la app o completar el .env)');
  console.log('Para cerrar: Ctrl + C');
});
