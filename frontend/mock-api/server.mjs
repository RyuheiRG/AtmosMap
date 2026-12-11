// Servidor mock de la API AtmosMap (/api/v1) para probar la integración sin backend.
// Réplica de los endpoints y campos reales del repositorio RyuheiRG/AtmosMap.
// Uso:  node mock-api/server.mjs        (puerto 5055 por defecto)
//       MOCK_PORT=5056 node mock-api/server.mjs
// Solo requiere Node.js (usa node:http y node:zlib).
import http from 'node:http';
import zlib from 'node:zlib';

const PORT = Number(process.env.MOCK_PORT || 5055);
const HOST = '0.0.0.0';

// ---------- Estaciones (campos del backend real) ----------
const ESTACIONES = [
  ['SCC-01', 'Centro', 16.7370, -92.6376, 2120],
  ['SCC-02', 'Periférico Norte', 16.7600, -92.6350, 2090],
  ['SCC-03', 'Periférico Sur', 16.7100, -92.6400, 2230],
  ['SCC-04', 'Barrio de Guadalupe', 16.7380, -92.6150, 2150],
  ['SCC-05', 'Mexicanos', 16.7450, -92.6600, 2105],
  ['SCC-06', 'Tlaxcala', 16.7200, -92.6100, 2180],
  ['SCC-07', 'Terminal', 16.7550, -92.6000, 2200],
  ['SCC-08', 'El Cerrillo', 16.7050, -92.6650, 2300],
].map(([codigo, nombre, lat, lon, elev], i) => ({
  id: `est-${i + 1}`,
  codigo,
  nombre,
  descripcion: 'Estación del mock',
  ubicacion_texto: 'San Cristóbal de las Casas, Chiapas',
  latitud: lat,
  longitud: lon,
  elevacion_msnm: elev,
  activa: true,
  zona_id: 'zona-1',
}));

const UMBRALES = [
  ['PM2.5', 'ug/m3', 12, 35.5, 55.5],
  ['PM10', 'ug/m3', 54, 155, 255],
  ['NO2', 'ug/m3', 40, 100, 200],
  ['SO2', 'ug/m3', 40, 125, 350],
  ['CO', 'ppm', 4.5, 9.5, 15.5],
  ['O3', 'ug/m3', 100, 160, 240],
].map(([c, u, m, a, cr], i) => ({
  id: i + 1,
  contaminante: c,
  unidad: u,
  rango_min_valido: 0,
  rango_max_valido: 2000,
  nivel_moderado: m,
  nivel_alto: a,
  nivel_critico: cr,
  actualizado_en: new Date().toISOString(),
}));

const BASE = { 'PM2.5': 38, PM10: 120, NO2: 70, SO2: 60, CO: 6, O3: 150 };

const ROLES = ['administrador', 'tecnico_ambiental', 'analista_ambiental', 'usuario_consulta'];
const PERMISOS = {
  estaciones: ['administrador', 'tecnico_ambiental'],
  mediciones: ['administrador', 'tecnico_ambiental'],
  puntos: ['administrador', 'tecnico_ambiental', 'analista_ambiental'],
  puntosEditar: ['administrador', 'analista_ambiental'],
  zonas: ['administrador', 'analista_ambiental'],
  usuarios: ['administrador'],
  umbrales: ['administrador'],
  dem: ['administrador', 'analista_ambiental'],
};

const ZONAS = [{
  id: 'zona-1',
  nombre: 'Valle Central',
  descripcion: 'Zona de estudio',
  area_km2: 42.6,
  poligono_geojson: { type: 'Polygon', coordinates: [[[-92.675, 16.70], [-92.605, 16.70], [-92.595, 16.755], [-92.62, 16.77], [-92.675, 16.745], [-92.675, 16.70]]] },
  creado_en: new Date().toISOString(),
  actualizado_en: new Date().toISOString(),
}];

const USUARIOS = [
  ['Administrador Mock', 'admin@atmosmap.org', 'administrador'],
  ['Técnico Ambiental', 'tecnico@atmosmap.org', 'tecnico_ambiental'],
  ['Analista Ambiental', 'analista@atmosmap.org', 'analista_ambiental'],
  ['Consulta Ciudadana', 'consulta@atmosmap.org', 'usuario_consulta'],
].map(([nombre_completo, email, rol], i) => ({
  id: `u-${i + 1}`,
  nombre_completo,
  email,
  rol,
  activo: true,
  creado_en: new Date().toISOString(),
}));

const MEDICIONES = [];
// Puntos geográficos mutables para probar el CRUD y la importación.
const PUNTOS = [
  { id: 'p1', nombre: 'Mirador Norte', descripcion: 'Punto de referencia', latitud: 16.755, longitud: -92.635, elevacion_msnm: 2210 },
  { id: 'p2', nombre: 'Parque Central', descripcion: 'Punto de referencia', latitud: 16.737, longitud: -92.638, elevacion_msnm: 2120 },
  { id: 'p3', nombre: 'Reserva El Zapotal', descripcion: 'Punto de referencia', latitud: 16.725, longitud: -92.605, elevacion_msnm: 2300 },
];
// Observaciones meteorológicas sembradas para probar listado, edición y borrado.
const METEO = ESTACIONES.flatMap((e, i) => [0, 1].map((k) => ({
  id: `met-${i + 1}-${k + 1}`,
  estacion_id: e.id,
  fecha_hora: new Date(Date.now() - (k * 3 + 1) * 3600000).toISOString(),
  temperatura_c: +(17 + i * 0.4 + k * 1.3).toFixed(1),
  velocidad_viento: +(1.5 + i * 0.2 + k).toFixed(1),
  unidad_viento: 'm/s',
  direccion_viento_grados: (i * 40 + k * 75) % 360,
  direccion_cardinal: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][(i + k) % 8],
})));
// Ajustes y bajas sobre las lecturas sintéticas de contaminantes del GET.
const MED_OVERRIDES = new Map();
const MED_BORRADAS = new Set();
const DEMS = [{
  id: 'dem-1', nombre: 'DEM San Cristóbal', formato: 'png',
  resolucion_metros: 30, elevacion_min_msnm: 2000, elevacion_max_msnm: 2600,
  bounds: [-92.68, 16.68, -92.58, 16.78],
  heightmap_url: '/api/v1/dem/h/dem.png',
  texture_url: '/api/v1/dem/t/texture.png',
  elevation_decoder: { rScaler: 256, gScaler: 1, bScaler: 0.00390625, offset: -32768 },
}];

let secuencia = 100;
const nuevoId = (prefijo) => `${prefijo}-${++secuencia}`;
const ahora = () => new Date().toISOString();

function rolPorEmail(email = '') {
  const s = String(email).toLowerCase();
  if (s.startsWith('tecnico')) return 'tecnico_ambiental';
  if (s.startsWith('analista')) return 'analista_ambiental';
  if (s.startsWith('consulta') || s.startsWith('usuario')) return 'usuario_consulta';
  return 'administrador';
}

function rolDelToken(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const m = token.match(/^mock\.jwt\.token\.(\w+)$/);
  return m && ROLES.includes(m[1]) ? m[1] : 'administrador';
}

function puede(rol, tipo) {
  return (PERMISOS[tipo] || []).includes(rol);
}

async function leerCuerpo(req) {
  const partes = [];
  for await (const c of req) partes.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(partes);
}

async function leerJSON(req) {
  const texto = (await leerCuerpo(req)).toString('utf8');
  try { return JSON.parse(texto || '{}'); } catch { return {}; }
}

function sinPermiso(res) {
  return json(res, 403, { detail: 'No tienes permisos para esta operación.' });
}

function cardinalDeGrados(grados) {
  const n = ((Number(grados) % 360) + 360) % 360;
  return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(n / 45) % 8];
}

// Extrae el primer archivo de un cuerpo multipart/form-data conservando los bytes.
function extraerArchivoMultipart(buffer, contentType = '') {
  const mBoundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!mBoundary) return { nombre: 'archivo', contenido: buffer };
  const boundary = `--${(mBoundary[1] || mBoundary[2]).trim()}`;
  const texto = buffer.toString('latin1');
  for (const seccion of texto.split(boundary)) {
    const sep = seccion.indexOf('\r\n\r\n');
    if (sep < 0) continue;
    const cabeceras = seccion.slice(0, sep);
    if (!/filename=/i.test(cabeceras)) continue;
    const mNombre = /filename="([^"]*)"/i.exec(cabeceras);
    let cuerpo = seccion.slice(sep + 4);
    if (cuerpo.endsWith('\r\n')) cuerpo = cuerpo.slice(0, -2);
    if (cuerpo.startsWith('\r\n')) cuerpo = cuerpo.slice(2);
    return { nombre: mNombre ? mNombre[1] : 'archivo', contenido: Buffer.from(cuerpo, 'latin1') };
  }
  return { nombre: 'archivo', contenido: buffer };
}


function valorDe(est, cont, fecha) {
  const i = ESTACIONES.indexOf(est);
  const d = new Date(fecha);
  const hora = d.getHours();
  const dia = d.getDate();
  const pico = 1 + 0.35 * Math.exp(-((hora - 8) ** 2) / 8) + 0.3 * Math.exp(-((hora - 19) ** 2) / 8);
  const geo = 0.75 + 0.5 * Math.exp(-(((est.latitud - 16.737) ** 2 + (est.longitud + 92.6376) ** 2)) / 0.0005);
  return +(BASE[cont] * pico * geo * (0.9 + 0.2 * Math.sin(i + hora)) * (0.88 + 0.035 * (dia % 7))).toFixed(2);
}

// ---------- PNG mínimo (RGB) para el DEM Terrarium ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function pngRGB(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const p = y * (width * 3 + 1) + 1 + x * 3;
      raw[p] = rgb(x, y, 0); raw[p + 1] = rgb(x, y, 1); raw[p + 2] = rgb(x, y, 2);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const DEM_W = 64, DEM_H = 64;
const DEM_BOUNDS = [-92.68, 16.68, -92.58, 16.78];
function altura(x, y) {
  const fx = x / (DEM_W - 1);
  const fy = y / (DEM_H - 1);
  let z = 2100 + 70 * Math.sin(fx * 6) * Math.cos(fy * 5) + 30 * Math.sin((fx + fy) * 8);
  z += 260 * Math.exp(-(((fx - 0.3) ** 2 + (fy - 0.7) ** 2) / 0.03));
  z += 200 * Math.exp(-(((fx - 0.75) ** 2 + (fy - 0.35) ** 2) / 0.02));
  return Math.round(z);
}
const HEIGHTMAP_PNG = pngRGB(DEM_W, DEM_H, (x, y, ch) => {
  const v = Math.round(altura(x, y)) + 32768;
  const r = Math.floor(v / 256) % 256;
  const g = Math.floor(v) % 256;
  const b = Math.floor((v - Math.floor(v)) * 256);
  return [r, g, b][ch];
});
const TEXTURE_PNG = pngRGB(32, 32, (x, y, ch) => {
  const base = [120 + x * 2, 140 + y * 2, 100];
  return Math.min(255, base[ch]);
});

// ---------- Helpers HTTP ----------
function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  });
  res.end(body);
}

const BBOX = [-92.677, 16.693, -92.588, 16.772];
function interpolar(cont, fecha) {
  const puntos = [];
  const N = 24;
  for (let r = 0; r < N; r++) {
    const lat = BBOX[3] - ((BBOX[3] - BBOX[1]) * r) / (N - 1);
    for (let c = 0; c < N; c++) {
      const lon = BBOX[0] + ((BBOX[2] - BBOX[0]) * c) / (N - 1);
      let num = 0, den = 0;
      for (const e of ESTACIONES) {
        const d2 = (e.latitud - lat) ** 2 + (e.longitud - lon) ** 2;
        if (d2 < 1e-12) { num = valorDe(e, cont, fecha); den = 1; break; }
        const w = 1 / d2;
        num += w * valorDe(e, cont, fecha); den += w;
      }
      puntos.push({ longitud: +lon.toFixed(6), latitud: +lat.toFixed(6), valor: +(num / den).toFixed(2), tipo_dato: 'estimado' });
    }
  }
  const umbral = UMBRALES.find((u) => u.contaminante === cont);
  return {
    contaminante: cont,
    unidad: umbral?.unidad || 'ug/m3',
    fecha_hora: new Date(fecha).toISOString(),
    metodo: 'idw',
    modelo_variograma: 'spherical',
    resolucion_malla: N,
    bbox: BBOX,
    cell_size_deg: (BBOX[2] - BBOX[0]) / (N - 1),
    superficie_interpolada: puntos,
    mediciones_reales: ESTACIONES.map((e) => ({
      tipo_dato: 'medido',
      estacion_id: e.id,
      codigo: e.codigo,
      nombre: e.nombre,
      longitud: e.longitud,
      latitud: e.latitud,
      elevacion_msnm: e.elevacion_msnm,
      valor: valorDe(e, cont, fecha),
      nivel_alerta: 'MODERADO',
      color_hex: '#F0BE1E',
    })),
    umbrales: umbral ? {
      nivel_moderado: umbral.nivel_moderado,
      nivel_alto: umbral.nivel_alto,
      nivel_critico: umbral.nivel_critico,
      unidad: umbral.unidad,
    } : undefined,
  };
}

// ---------- Servidor ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `127.0.0.1:${PORT}`}`);
  const path = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    });
    return res.end();
  }

  // Imágenes del DEM
  if (path === '/api/v1/dem/h/dem.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' });
    return res.end(HEIGHTMAP_PNG);
  }
  if (path === '/api/v1/dem/t/texture.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' });
    return res.end(TEXTURE_PNG);
  }

  if (path === '/api/v1/auth/login' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    let data = {};
    try { data = JSON.parse(body); } catch { /* vacío */ }
    if (!data.email || !data.password) return json(res, 422, { detail: 'Credenciales incompletas' });
    const rol = rolPorEmail(data.email);
    const usuario = USUARIOS.find((u) => u.rol === rol && u.activo) || {
      id: 'u-1', email: data.email, nombre_completo: 'Administrador Mock', rol,
    };
    return json(res, 200, {
      access_token: `mock.jwt.token.${rol}`,
      token_type: 'bearer',
      usuario,
    });
  }
  if (path === '/api/v1/auth/logout') return json(res, 200, { message: 'Sesión cerrada' });

  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return json(res, 401, { detail: 'No autenticado' });

  const q = Object.fromEntries(url.searchParams.entries());
  const rol = rolDelToken(req);

  if (path === '/api/v1/auth/me') {
    const usuario = USUARIOS.find((u) => u.rol === rol && u.activo) || USUARIOS[0];
    return json(res, 200, usuario);
  }
  if (path === '/api/v1/auth/cambiar-password' && req.method === 'PATCH') {
    const d = await leerJSON(req);
    if (!d.password_actual || !d.password_nuevo) {
      return json(res, 422, { detail: 'Debes indicar la contraseña actual y la nueva.' });
    }
    if (String(d.password_nuevo).length < 8) {
      return json(res, 422, { detail: 'La nueva contraseña debe tener al menos 8 caracteres.' });
    }
    if (d.password_actual === d.password_nuevo) {
      return json(res, 422, { detail: 'La nueva contraseña debe ser distinta de la actual.' });
    }
    return json(res, 200, { detail: 'Contraseña actualizada correctamente.' });
  }
  if (path === '/api/v1/estaciones' && req.method === 'GET') {
    const activa = url.searchParams.get('activa');
    const lista = activa == null
      ? ESTACIONES
      : ESTACIONES.filter((e) => String(e.activa) === activa);
    return json(res, 200, lista);
  }
  if (path === '/api/v1/estaciones' && req.method === 'POST') {
    if (!puede(rol, 'estaciones')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.codigo || !d.nombre || d.latitud == null || d.longitud == null || d.elevacion_msnm == null) {
      return json(res, 422, { detail: 'Datos de estación incompletos.' });
    }
    if (ESTACIONES.some((e) => e.codigo === d.codigo)) {
      return json(res, 409, { detail: 'Ya existe una estación con ese código.' });
    }
    const nueva = {
      id: nuevoId('est'), codigo: d.codigo, nombre: d.nombre,
      descripcion: d.descripcion || null, ubicacion_texto: d.ubicacion_texto || null,
      latitud: Number(d.latitud), longitud: Number(d.longitud),
      elevacion_msnm: Number(d.elevacion_msnm), activa: true,
      zona_id: d.zona_id || null, creado_en: ahora(), actualizado_en: ahora(),
    };
    ESTACIONES.push(nueva);
    return json(res, 201, nueva);
  }
  const mEstacion = path.match(/^\/api\/v1\/estaciones\/([^/]+)$/);
  if (mEstacion && req.method === 'PUT') {
    if (!puede(rol, 'estaciones')) return sinPermiso(res);
    const est = ESTACIONES.find((e) => e.id === mEstacion[1] || e.codigo === mEstacion[1]);
    if (!est) return json(res, 404, { detail: 'Estación no encontrada.' });
    const d = await leerJSON(req);
    for (const campo of ['codigo', 'nombre', 'descripcion', 'ubicacion_texto', 'zona_id']) {
      if (d[campo] !== undefined) est[campo] = d[campo];
    }
    if (d.latitud != null) est.latitud = Number(d.latitud);
    if (d.longitud != null) est.longitud = Number(d.longitud);
    if (d.elevacion_msnm != null) est.elevacion_msnm = Number(d.elevacion_msnm);
    est.actualizado_en = ahora();
    return json(res, 200, est);
  }
  const mEstEstado = path.match(/^\/api\/v1\/estaciones\/([^/]+)\/estado$/);
  if (mEstEstado && req.method === 'PATCH') {
    if (!puede(rol, 'estaciones')) return sinPermiso(res);
    const est = ESTACIONES.find((e) => e.id === mEstEstado[1] || e.codigo === mEstEstado[1]);
    if (!est) return json(res, 404, { detail: 'Estación no encontrada.' });
    const d = await leerJSON(req);
    est.activa = Boolean(d.activa);
    est.actualizado_en = ahora();
    return json(res, 200, est);
  }
  if (path === '/api/v1/puntos-geograficos' && req.method === 'GET') {
    return json(res, 200, PUNTOS);
  }
  if (path === '/api/v1/puntos-geograficos' && req.method === 'POST') {
    if (!puede(rol, 'puntos')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.nombre || d.latitud == null || d.longitud == null) {
      return json(res, 422, { detail: 'El punto requiere nombre, latitud y longitud.' });
    }
    const punto = {
      id: nuevoId('pto'), nombre: d.nombre, descripcion: d.descripcion || null,
      latitud: Number(d.latitud), longitud: Number(d.longitud),
      elevacion_msnm: Number(d.elevacion_msnm ?? 0), zona_id: d.zona_id || null,
      origen_dato: d.origen_dato || 'manual', creado_en: ahora(),
    };
    PUNTOS.push(punto);
    return json(res, 201, punto);
  }
  if (path === '/api/v1/puntos-geograficos/importar' && req.method === 'POST') {
    if (!puede(rol, 'puntos')) return sinPermiso(res);
    const crudo = await leerCuerpo(req);
    const { nombre, contenido } = extraerArchivoMultipart(crudo, req.headers['content-type']);
    const texto = contenido.toString('utf8');
    const errores = [];
    let insertados = 0;
    const agregar = (fila, numero) => {
      const nom = String(fila.nombre || '').trim();
      const lat = Number(fila.latitud ?? fila.lat);
      const lon = Number(fila.longitud ?? fila.lon ?? fila.lng);
      const elev = Number(fila.elevacion_msnm ?? fila.elevacion ?? 0);
      if (!nom || nom.toLowerCase() === 'nan') return errores.push({ fila: numero, motivo: 'Falta el nombre del punto.' });
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) return errores.push({ fila: numero, motivo: `Latitud ${fila.latitud} fuera de rango [-90, 90].` });
      if (!Number.isFinite(lon) || lon < -180 || lon > 180) return errores.push({ fila: numero, motivo: `Longitud ${fila.longitud} fuera de rango [-180, 180].` });
      if (!Number.isFinite(elev) || elev < -500 || elev > 9000) return errores.push({ fila: numero, motivo: `Elevación ${fila.elevacion_msnm} fuera de rango [-500, 9000].` });
      PUNTOS.push({
        id: nuevoId('pto'), nombre: nom, descripcion: fila.descripcion || null,
        latitud: lat, longitud: lon, elevacion_msnm: elev,
        zona_id: fila.zona_id || null, origen_dato: fila.origen_dato || 'csv', creado_en: ahora(),
      });
      insertados++;
    };
    try {
      if (/\.geojson$|\.json$/i.test(nombre)) {
        const data = JSON.parse(texto);
        if (data.type !== 'FeatureCollection') {
          return json(res, 400, { detail: 'El GeoJSON debe ser una FeatureCollection.' });
        }
        data.features.forEach((f, i) => {
          const props = { ...(f.properties || {}) };
          const coords = f.geometry?.coordinates || [];
          if (f.geometry?.type === 'Point' && coords.length >= 2) {
            props.longitud = coords[0];
            props.latitud = coords[1];
            if (coords.length >= 3 && props.elevacion_msnm == null) props.elevacion_msnm = coords[2];
          }
          agregar({ ...props, origen_dato: 'geojson' }, i + 1);
        });
      } else {
        const lineas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const cabeceras = (lineas.shift() || '').split(',').map((c) => c.trim().toLowerCase());
        if (!cabeceras.includes('nombre') || !(cabeceras.includes('latitud') || cabeceras.includes('lat'))) {
          return json(res, 400, { detail: 'El archivo debe incluir columnas nombre, latitud y longitud.' });
        }
        lineas.forEach((linea, i) => {
          const cols = linea.split(',').map((c) => c.trim());
          const fila = Object.fromEntries(cabeceras.map((c, j) => [c, cols[j]]));
          agregar(fila, i + 2);
        });
      }
    } catch {
      return json(res, 400, { detail: 'No se pudo leer el archivo.' });
    }
    return json(res, 200, { insertados, errores });
  }
  const mPunto = path.match(/^\/api\/v1\/puntos-geograficos\/([^/]+)$/);
  if (mPunto && (req.method === 'PATCH' || req.method === 'PUT')) {
    if (!puede(rol, 'puntosEditar')) return sinPermiso(res);
    const punto = PUNTOS.find((p) => p.id === mPunto[1]);
    if (!punto) return json(res, 404, { detail: 'Punto geográfico no encontrado.' });
    const d = await leerJSON(req);
    for (const campo of ['nombre', 'descripcion', 'zona_id']) {
      if (d[campo] !== undefined) punto[campo] = d[campo];
    }
    if (d.latitud != null) punto.latitud = Number(d.latitud);
    if (d.longitud != null) punto.longitud = Number(d.longitud);
    if (d.elevacion_msnm != null) punto.elevacion_msnm = Number(d.elevacion_msnm);
    punto.actualizado_en = ahora();
    return json(res, 200, punto);
  }
  if (mPunto && req.method === 'DELETE') {
    if (!puede(rol, 'puntosEditar')) return sinPermiso(res);
    const i = PUNTOS.findIndex((p) => p.id === mPunto[1]);
    if (i < 0) return json(res, 404, { detail: 'Punto geográfico no encontrado.' });
    PUNTOS.splice(i, 1);
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    return res.end();
  }
  if (path === '/api/v1/zonas' && req.method === 'GET') return json(res, 200, ZONAS);
  if (path === '/api/v1/zonas' && req.method === 'POST') {
    if (!puede(rol, 'zonas')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.nombre || !d.poligono_geojson) {
      return json(res, 422, { detail: 'La zona requiere nombre y polígono.' });
    }
    const zona = {
      id: nuevoId('zona'), nombre: d.nombre, descripcion: d.descripcion || null,
      area_km2: 18.4, poligono_geojson: d.poligono_geojson,
      creado_en: ahora(), actualizado_en: ahora(),
    };
    ZONAS.push(zona);
    return json(res, 201, zona);
  }
  const mZona = path.match(/^\/api\/v1\/zonas\/([^/]+)$/);
  if (mZona && (req.method === 'PUT' || req.method === 'PATCH')) {
    if (!puede(rol, 'zonas')) return sinPermiso(res);
    const zona = ZONAS.find((z) => z.id === mZona[1]);
    if (!zona) return json(res, 404, { detail: 'Zona no encontrada.' });
    const d = await leerJSON(req);
    if (d.nombre !== undefined) zona.nombre = d.nombre;
    if (d.descripcion !== undefined) zona.descripcion = d.descripcion;
    if (d.poligono_geojson !== undefined) zona.poligono_geojson = d.poligono_geojson;
    zona.actualizado_en = ahora();
    return json(res, 200, zona);
  }
  if (mZona && req.method === 'DELETE') {
    if (!puede(rol, 'zonas')) return sinPermiso(res);
    const i = ZONAS.findIndex((z) => z.id === mZona[1]);
    if (i < 0) return json(res, 404, { detail: 'Zona no encontrada.' });
    ZONAS.splice(i, 1);
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    return res.end();
  }
  if (path === '/api/v1/umbrales' && req.method === 'GET') return json(res, 200, UMBRALES);
  const mUmbral = path.match(/^\/api\/v1\/umbrales\/([^/]+)$/);
  if (mUmbral && req.method === 'PATCH') {
    if (!puede(rol, 'umbrales')) return sinPermiso(res);
    const umbral = UMBRALES.find((u) => u.contaminante === decodeURIComponent(mUmbral[1]));
    if (!umbral) return json(res, 404, { detail: 'Contaminante sin umbrales.' });
    const d = await leerJSON(req);
    for (const campo of ['rango_min_valido', 'rango_max_valido', 'nivel_moderado', 'nivel_alto', 'nivel_critico']) {
      if (d[campo] != null) umbral[campo] = Number(d[campo]);
    }
    umbral.actualizado_en = ahora();
    return json(res, 200, umbral);
  }

  if (path === '/api/v1/usuarios' && req.method === 'GET') {
    if (!puede(rol, 'usuarios')) return sinPermiso(res);
    return json(res, 200, USUARIOS);
  }
  if (path === '/api/v1/usuarios' && req.method === 'POST') {
    if (!puede(rol, 'usuarios')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.nombre_completo || !d.email || !d.password || !ROLES.includes(d.rol)) {
      return json(res, 422, { detail: 'Datos de usuario incompletos.' });
    }
    if (USUARIOS.some((u) => u.email === d.email)) {
      return json(res, 409, { detail: 'El correo ya está registrado.' });
    }
    const usuario = {
      id: nuevoId('u'), nombre_completo: d.nombre_completo, email: d.email,
      rol: d.rol, activo: true, creado_en: ahora(),
    };
    USUARIOS.push(usuario);
    return json(res, 201, usuario);
  }
  const mUsuario = path.match(/^\/api\/v1\/usuarios\/([^/]+)$/);
  if (mUsuario && req.method === 'PATCH') {
    if (!puede(rol, 'usuarios')) return sinPermiso(res);
    const usuario = USUARIOS.find((u) => u.id === mUsuario[1]);
    if (!usuario) return json(res, 404, { detail: 'Usuario no encontrado.' });
    const d = await leerJSON(req);
    if (d.nombre_completo !== undefined) usuario.nombre_completo = d.nombre_completo;
    if (d.email !== undefined) usuario.email = d.email;
    if (d.rol !== undefined && ROLES.includes(d.rol)) usuario.rol = d.rol;
    if (d.activo !== undefined) usuario.activo = Boolean(d.activo);
    return json(res, 200, usuario);
  }
  if (mUsuario && req.method === 'DELETE') {
    if (!puede(rol, 'usuarios')) return sinPermiso(res);
    const usuario = USUARIOS.find((u) => u.id === mUsuario[1]);
    if (!usuario) return json(res, 404, { detail: 'Usuario no encontrado.' });
    usuario.activo = false;
    return json(res, 200, usuario);
  }

  if (path === '/api/v1/dem' && req.method === 'GET') return json(res, 200, DEMS);
  if (path === '/api/v1/dem/subir' && req.method === 'POST') {
    if (!puede(rol, 'dem')) return sinPermiso(res);
    const crudo = (await leerCuerpo(req)).toString('latin1');
    const mNombre = crudo.match(/name="nombre"\r?\n\r?\n([^\r\n]+)/);
    const nombre = (mNombre && mNombre[1].trim()) || 'DEM subido desde AtmosMap';
    const dem = { ...DEMS[0], id: nuevoId('dem'), nombre, creado_en: ahora() };
    DEMS.push(dem);
    return json(res, 201, dem);
  }
  if (path === '/api/v1/mediciones/contaminantes' && req.method === 'GET') {
    const cont = q.contaminante || 'PM2.5';
    const fecha = q.fecha_inicio ? new Date(new Date(q.fecha_inicio).getTime() + 30 * 60000) : new Date();
    const base = ESTACIONES.filter((e) => e.activa).map((e) => {
      const id = `m-${e.id}-${cont}`;
      return MED_OVERRIDES.get(id) || {
        id, estacion_id: e.id, contaminante: cont,
        valor: valorDe(e, cont, fecha), unidad: cont === 'CO' ? 'ppm' : 'ug/m3',
        fecha_hora: fecha.toISOString(), tipo_dato: 'medido',
      };
    }).filter((m) => !MED_BORRADAS.has(m.id));
    const manuales = MEDICIONES.filter((m) => m.contaminante === cont);
    return json(res, 200, [...base, ...manuales]);
  }
  if (path === '/api/v1/mediciones/contaminantes' && req.method === 'POST') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.estacion_id || !d.fecha_hora || !d.contaminante || d.valor == null || !d.unidad) {
      return json(res, 422, { detail: 'Datos de medición incompletos.' });
    }
    if (!['ug/m3', 'ppm'].includes(d.unidad)) {
      return json(res, 422, { detail: 'La unidad debe ser ug/m3 o ppm.' });
    }
    const med = {
      id: nuevoId('med'), estacion_id: d.estacion_id, fecha_hora: d.fecha_hora,
      contaminante: d.contaminante, valor: Number(d.valor), unidad: d.unidad,
      origen: 'manual', tipo_dato: 'medido', creado_en: ahora(),
    };
    MEDICIONES.push(med);
    return json(res, 201, med);
  }
  const mMedicion = path.match(/^\/api\/v1\/mediciones\/contaminantes\/([^/]+)$/);
  if (mMedicion && req.method === 'PATCH') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const id = decodeURIComponent(mMedicion[1]);
    const d = await leerJSON(req);
    const manual = MEDICIONES.find((m) => String(m.id) === id);
    if (manual) {
      if (d.fecha_hora != null) manual.fecha_hora = d.fecha_hora;
      if (d.valor != null) manual.valor = Number(d.valor);
      if (d.unidad != null) manual.unidad = d.unidad;
      return json(res, 200, manual);
    }
    const mSintetica = /^m-(est-\d+)-(.+)$/.exec(id);
    if (!mSintetica) return json(res, 404, { detail: 'Medición de contaminante no encontrada.' });
    const [, estId, cont] = mSintetica;
    const est = ESTACIONES.find((e) => e.id === estId);
    if (!est) return json(res, 404, { detail: 'Medición de contaminante no encontrada.' });
    const actual = MED_OVERRIDES.get(id) || {
      id, estacion_id: estId, contaminante: cont,
      valor: valorDe(est, cont, new Date()), unidad: cont === 'CO' ? 'ppm' : 'ug/m3',
      fecha_hora: new Date().toISOString(), tipo_dato: 'medido',
    };
    if (d.fecha_hora != null) actual.fecha_hora = d.fecha_hora;
    if (d.valor != null) actual.valor = Number(d.valor);
    if (d.unidad != null) actual.unidad = d.unidad;
    MED_OVERRIDES.set(id, actual);
    return json(res, 200, actual);
  }
  if (mMedicion && req.method === 'DELETE') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const id = decodeURIComponent(mMedicion[1]);
    const i = MEDICIONES.findIndex((m) => String(m.id) === id);
    if (i >= 0) {
      MEDICIONES.splice(i, 1);
    } else if (/^m-est-\d+-/.test(id)) {
      MED_BORRADAS.add(id);
      MED_OVERRIDES.delete(id);
    } else {
      return json(res, 404, { detail: 'Medición de contaminante no encontrada.' });
    }
    return json(res, 200, { detail: 'Medición eliminada correctamente.' });
  }
  if (path === '/api/v1/mediciones/importar' && req.method === 'POST') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const crudo = await leerCuerpo(req);
    const { contenido } = extraerArchivoMultipart(crudo, req.headers['content-type']);
    const texto = contenido.toString('utf8');
    const lineas = texto.split(/\r?\n/).map((l) => l.trim());
    const cab = lineas.findIndex((l) => /codigo_estacion/i.test(l));
    let insertados = 0;
    const errores = [];
    if (cab < 0) {
      return json(res, 200, { insertados: 0, errores: [{ fila: 1, motivo: 'Falta la cabecera codigo_estacion,fecha_hora,contaminante,valor,unidad.' }], total: 1 });
    }
    for (let i = cab + 1; i < lineas.length; i++) {
      const linea = lineas[i];
      if (!linea) continue;
      const cols = linea.split(',').map((s) => s.trim());
      if (cols.length < 5) {
        errores.push({ fila: i + 1, motivo: 'Columnas insuficientes.' });
        continue;
      }
      const [codigo, fecha, cont, valor, unidad] = cols;
      const est = ESTACIONES.find((e) => e.codigo === codigo);
      const num = Number(valor);
      if (!est) { errores.push({ fila: i + 1, motivo: `Estación ${codigo} no existe.` }); continue; }
      if (!Number.isFinite(num)) { errores.push({ fila: i + 1, motivo: 'Valor no numérico.' }); continue; }
      MEDICIONES.push({
        id: nuevoId('med'), estacion_id: est.id,
        fecha_hora: new Date(fecha).toISOString(), contaminante: cont,
        valor: num, unidad: unidad || (cont === 'CO' ? 'ppm' : 'ug/m3'),
        origen: 'importado', tipo_dato: 'medido', creado_en: ahora(),
      });
      insertados++;
    }
    return json(res, 200, { insertados, errores, total: insertados + errores.length });
  }
  if (path === '/api/v1/mediciones/meteorologia' && req.method === 'GET') {
    let lista = METEO.filter((m) => !q.estacion_id || m.estacion_id === q.estacion_id);
    if (q.fecha_inicio) {
      const desde = new Date(q.fecha_inicio).getTime();
      lista = lista.filter((m) => new Date(m.fecha_hora).getTime() >= desde);
    }
    if (q.fecha_fin) {
      const hasta = new Date(q.fecha_fin).getTime();
      lista = lista.filter((m) => new Date(m.fecha_hora).getTime() <= hasta);
    }
    const orden = [...lista].sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
    const offset = Number(q.offset) || 0;
    const limit = Math.min(Number(q.limit) || 200, 1000);
    return json(res, 200, orden.slice(offset, offset + limit));
  }
  if (path === '/api/v1/mediciones/meteorologia' && req.method === 'POST') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const d = await leerJSON(req);
    if (!d.estacion_id || !d.fecha_hora || d.temperatura_c == null || d.velocidad_viento == null) {
      return json(res, 422, { detail: 'Datos meteorológicos incompletos.' });
    }
    if (d.unidad_viento && !['m/s', 'km/h'].includes(d.unidad_viento)) {
      return json(res, 422, { detail: 'La unidad de viento debe ser m/s o km/h.' });
    }
    const cardinal = d.direccion_cardinal
      || (d.direccion_viento_grados != null ? cardinalDeGrados(d.direccion_viento_grados) : null);
    const met = {
      id: nuevoId('met'), estacion_id: d.estacion_id, fecha_hora: d.fecha_hora,
      temperatura_c: Number(d.temperatura_c), velocidad_viento: Number(d.velocidad_viento),
      unidad_viento: d.unidad_viento || 'm/s',
      direccion_viento_grados: d.direccion_viento_grados != null ? Number(d.direccion_viento_grados) : null,
      direccion_cardinal: cardinal, creado_en: ahora(),
    };
    METEO.push(met);
    return json(res, 201, met);
  }
  const mMeteo = path.match(/^\/api\/v1\/mediciones\/meteorologia\/([^/]+)$/);
  if (mMeteo && req.method === 'PATCH') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const met = METEO.find((m) => String(m.id) === mMeteo[1]);
    if (!met) return json(res, 404, { detail: 'Registro meteorológico no encontrado.' });
    const d = await leerJSON(req);
    for (const campo of ['temperatura_c', 'velocidad_viento']) {
      if (d[campo] != null) met[campo] = Number(d[campo]);
    }
    if (d.unidad_viento != null) met.unidad_viento = d.unidad_viento;
    if (d.direccion_viento_grados != null) {
      met.direccion_viento_grados = Number(d.direccion_viento_grados);
      met.direccion_cardinal = cardinalDeGrados(d.direccion_viento_grados);
    }
    if (d.direccion_cardinal != null) met.direccion_cardinal = d.direccion_cardinal;
    return json(res, 200, met);
  }
  if (mMeteo && req.method === 'DELETE') {
    if (!puede(rol, 'mediciones')) return sinPermiso(res);
    const i = METEO.findIndex((m) => String(m.id) === mMeteo[1]);
    if (i < 0) return json(res, 404, { detail: 'Registro meteorológico no encontrado.' });
    METEO.splice(i, 1);
    return json(res, 200, { detail: 'Registro meteorológico eliminado correctamente.' });
  }
  if (path === '/api/v1/mapas/interpolar' && req.method === 'POST') {
    let body = '';
    for await (const c of req) body += c;
    let data = {};
    try { data = JSON.parse(body); } catch { /* vacío */ }
    return json(res, 200, interpolar(data.contaminante || 'PM2.5', data.fecha_hora || new Date().toISOString()));
  }
  if (path === '/api/v1/analitica/zonas-criticas') {
    const cont = q.contaminante || 'PM2.5';
    const fecha = q.fecha_inicio ? new Date(new Date(q.fecha_inicio).getTime() + 60 * 60000) : new Date();
    const umbral = UMBRALES.find((u) => u.contaminante === cont);
    const ranking = ESTACIONES.map((e) => {
      const v = valorDe(e, cont, fecha);
      return {
        estacion_id: e.id, codigo: e.codigo, nombre: e.nombre,
        promedio: v, maximo: +(v * 1.1).toFixed(2),
        nivel_alerta: v >= umbral.nivel_critico ? 'CRITICO' : v >= umbral.nivel_alto ? 'ALTO' : 'MODERADO',
      };
    }).sort((a, b) => b.promedio - a.promedio);
    const vals = ranking.map((r) => r.promedio);
    return json(res, 200, {
      contaminante: cont, unidad: umbral.unidad, umbral: umbral.nivel_critico, fecha,
      estadisticas: {
        minimo: Math.min(...vals), maximo: Math.max(...vals),
        promedio: +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2),
        desviacion_estandar: 12.5, total_mediciones: ESTACIONES.length,
      },
      ranking_estaciones: ranking,
      puntos_criticos: ranking.filter((r) => r.promedio >= umbral.nivel_alto).map((r) => {
        const e = ESTACIONES.find((x) => x.id === r.estacion_id);
        return { tipo_dato: 'estimado', longitud: e.longitud, latitud: e.latitud, valor: r.promedio, nivel_alerta: r.nivel_alerta, referencia: e.codigo };
      }),
    });
  }
  if (path === '/api/v1/analitica/comparar' && req.method === 'GET') {
    const cont = q.contaminante || 'PM2.5';
    const inicio = q.fecha_inicio ? new Date(q.fecha_inicio) : new Date(Date.now() - 6 * 86400000);
    const fin = q.fecha_fin ? new Date(q.fecha_fin) : new Date();
    const gran = q.granularidad || 'dia';
    const pasos = gran === 'anio' ? 3 : gran === 'mes' ? 6 : gran === 'semana' ? 8 : 7;
    const pasoMs = gran === 'anio' ? 365 * 86400000 : gran === 'mes' ? 30 * 86400000 : gran === 'semana' ? 7 * 86400000 : 86400000;
    const ests = q.estacion_id
      ? ESTACIONES.filter((e) => e.id === q.estacion_id || e.codigo === q.estacion_id)
      : ESTACIONES;
    const lista = ests.length ? ests : ESTACIONES;
    const series = [];
    for (let i = 0; i < pasos; i++) {
      const t = new Date(inicio.getTime() + i * pasoMs);
      if (t > fin && i > 0) break;
      const vals = lista.map((e) => valorDe(e, cont, t));
      const prom = vals.reduce((a, b) => a + b, 0) / vals.length;
      series.push({
        periodo: t.toISOString(),
        promedio: +prom.toFixed(2),
        minimo: +Math.min(...vals).toFixed(2),
        maximo: +Math.max(...vals).toFixed(2),
        cantidad: vals.length,
      });
    }
    const first = series[0]?.promedio || 0;
    const last = series[series.length - 1]?.promedio || 0;
    const umbral = UMBRALES.find((u) => u.contaminante === cont);
    return json(res, 200, {
      contaminante: cont,
      unidad: umbral?.unidad || 'ug/m3',
      granularidad: gran,
      series,
      variacion_porcentual: first ? +(((last - first) / first) * 100).toFixed(2) : 0,
    });
  }
  if (path === '/api/v1/analitica/correlacion-meteo' && req.method === 'GET') {
    const cont = q.contaminante || 'PM2.5';
    const ests = q.estacion_id
      ? ESTACIONES.filter((e) => e.id === q.estacion_id || e.codigo === q.estacion_id)
      : ESTACIONES;
    const lista = ests.length ? ests : ESTACIONES;
    const total = Math.min(Number(q.limite) || 60, 120);
    const filas = [];
    for (let i = 0; i < total; i++) {
      const t = new Date(Date.now() - (total - i) * 3600000);
      const est = lista[i % lista.length];
      const temperatura = +(17 + 8 * Math.sin(i / 6) + (i % 4) * 0.6).toFixed(1);
      const viento = +(1.1 + Math.abs(Math.sin(i / 5)) * 3.2).toFixed(1);
      const base = valorDe(est, cont, t);
      const valor = +(base * (0.72 + 0.021 * temperatura) + 1.8 * Math.cos(i / 3)).toFixed(2);
      filas.push({
        fecha_hora: t.toISOString(),
        estacion_nombre: est.nombre,
        valor_contaminante: Math.max(0, valor),
        unidad: cont === 'CO' ? 'ppm' : 'ug/m3',
        temperatura_c: temperatura,
        velocidad_viento: viento,
        unidad_viento: 'm/s',
        direccion_viento_grados: (i * 29) % 360,
        direccion_cardinal: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][i % 8],
      });
    }
    return json(res, 200, filas);
  }

  const mHist = path.match(/^\/api\/v1\/estaciones\/([^/]+)\/historial$/);
  if (mHist) {
    const est = ESTACIONES.find((e) => e.id === mHist[1] || e.codigo === mHist[1]) || ESTACIONES[0];
    const base = Date.now();
    const filas = [];
    for (let h = 23; h >= 0; h--) {
      const t = new Date(base - h * 3600000);
      for (const cont of ['PM2.5', 'PM10', 'NO2', 'SO2', 'CO', 'O3']) {
        filas.push({ fecha_hora: t.toISOString(), contaminante: cont, valor: valorDe(est, cont, t), unidad: cont === 'CO' ? 'ppm' : 'ug/m3' });
      }
    }
    const manuales = MEDICIONES.filter((m) => m.estacion_id === est.id);
    const meteorologia = [];
    for (let h = 23; h >= 0; h--) {
      const t = new Date(base - h * 3600000);
      meteorologia.push({
        id: `met-${h}`,
        fecha_hora: t.toISOString(),
        temperatura_c: +(17 + 8 * Math.sin((h + 6) / 4)).toFixed(1),
        velocidad_viento: +(1.2 + Math.abs(Math.cos(h / 3)) * 2.6).toFixed(1),
        unidad_viento: 'm/s',
        direccion_viento_grados: (h * 31) % 360,
        direccion_cardinal: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][h % 8],
      });
    }
    return json(res, 200, {
      estacion: { id: est.id, codigo: est.codigo, nombre: est.nombre },
      eventos: [],
      ultimas_contaminantes: [...manuales, ...filas],
      ultimas_meteorologia: meteorologia,
    });
  }

  return json(res, 404, { detail: `No encontrado: ${req.method} ${path}` });
});

server.listen(PORT, HOST, () => {
  console.log(`Mock AtmosMap API escuchando en http://127.0.0.1:${PORT}/api/v1`);
});
