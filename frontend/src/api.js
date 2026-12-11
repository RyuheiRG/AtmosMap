// Cliente de la API de AtmosMap. Adapta los contratos de /api/v1 al modelo
// interno de la interfaz y mantiene la sesión JWT en localStorage.
//
// VITE_API_URL puede ser:
//   https://host               -> https://host/api/v1
//   https://host/api           -> https://host/api/v1
//   https://host/api/v1        -> se usa tal cual
import { unidadBonita, normalizarContaminante, UMBRALES } from './colors.js';
import { demDesdeTerrarium } from './terrain.js';
import { ApiError, normalizarBase, normalizarInterpolacion, normalizarMediciones, normalizarMeteorologia } from './contratos.js';

// Se re-exportan para conservar la API pública del cliente (main.js importa
// ApiError desde aquí) y permitir probar las funciones puras por separado.
export { ApiError, normalizarBase, normalizarInterpolacion, normalizarMediciones, normalizarMeteorologia };

export const API_BASE = normalizarBase(import.meta.env.VITE_API_URL || '');
export const apiConfigurada = Boolean(API_BASE);

const TOKEN_KEY = 'atmosmap.token';
const USER_KEY = 'atmosmap.usuario';

export function tokenActual() {
  try {
    return localStorage.getItem(TOKEN_KEY) || localStorage.getItem('token') || '';
  } catch {
    return '';
  }
}

export function usuarioGuardado() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function haySesion() {
  return Boolean(apiConfigurada && tokenActual());
}

function guardarSesion(token, usuario) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.removeItem('token');
    if (usuario) localStorage.setItem(USER_KEY, JSON.stringify(usuario));
  } catch { /* almacenamiento no disponible */ }
}

function limpiarSesion() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('token');
  } catch { /* almacenamiento no disponible */ }
}

function cabeceras(autenticado = true, extra = {}) {
  const h = { Accept: 'application/json', ...extra };
  if (autenticado) {
    const t = tokenActual();
    if (t) h.Authorization = `Bearer ${t}`;
  }
  return h;
}

async function peticion(path, { method = 'GET', params, body, autenticado = true, timeout = 20000 } = {}) {
  if (!API_BASE) throw new ApiError('La API no está configurada (VITE_API_URL).', 0);
  const qs = params ? new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ).toString() : '';
  const url = `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      headers: cabeceras(autenticado, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const texto = await res.text();
    let data = null;
    try { data = texto ? JSON.parse(texto) : null; } catch { data = null; }
    if (!res.ok) {
      if (res.status === 401 && autenticado) {
        limpiarSesion();
        window.dispatchEvent(new CustomEvent('atmosmap:sesion-expirada'));
      }
      const detalle = data?.detail || data?.message || `HTTP ${res.status}`;
      throw new ApiError(String(detalle), res.status, detalle);
    }
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e?.name === 'AbortError') throw new ApiError('La API tardó demasiado en responder.', 0);
    throw new ApiError('No se pudo conectar con la API. Revisa la URL y CORS.', 0);
  } finally {
    clearTimeout(timer);
  }
}

const get = (path, params, opciones = {}) => peticion(path, { ...opciones, method: 'GET', params });
const post = (path, body, opciones = {}) => peticion(path, { ...opciones, method: 'POST', body });
const put = (path, body, opciones = {}) => peticion(path, { ...opciones, method: 'PUT', body });
const patch = (path, body, opciones = {}) => peticion(path, { ...opciones, method: 'PATCH', body });
const del = (path, opciones = {}) => peticion(path, { ...opciones, method: 'DELETE' });

async function peticionFormData(path, formData, { method = 'POST', timeout = 60000 } = {}) {
  if (!API_BASE) throw new ApiError('La API no está configurada (VITE_API_URL).', 0);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: cabeceras(true),
      body: formData,
      signal: ctrl.signal,
    });
    const texto = await res.text();
    let data = null;
    try { data = texto ? JSON.parse(texto) : null; } catch { data = null; }
    if (!res.ok) {
      if (res.status === 401) {
        limpiarSesion();
        window.dispatchEvent(new CustomEvent('atmosmap:sesion-expirada'));
      }
      const detalle = data?.detail || data?.message || `HTTP ${res.status}`;
      throw new ApiError(String(detalle), res.status, detalle);
    }
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e?.name === 'AbortError') throw new ApiError('La operación tardó demasiado.', 0);
    throw new ApiError('No se pudo conectar con la API. Revisa la URL y CORS.', 0);
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Autenticación ----------
export async function login(email, password) {
  if (!API_BASE) throw new ApiError('La API no está configurada.', 0);
  const data = await post('/auth/login', { email, password }, { autenticado: false });
  if (!data?.access_token) throw new ApiError('La API no devolvió un token.', 0);
  guardarSesion(data.access_token, data.usuario);
  return data.usuario;
}

export async function logout() {
  if (API_BASE && tokenActual()) {
    try { await post('/auth/logout', {}); } catch { /* el token pudo expirar */ }
  }
  limpiarSesion();
}

export async function getMe() {
  return get('/auth/me');
}

export async function cambiarPassword(passwordActual, passwordNuevo) {
  return patch('/auth/cambiar-password', {
    password_actual: passwordActual,
    password_nuevo: passwordNuevo,
  });
}

// ---------- Catálogos ----------
export async function getEstaciones() {
  const data = await get('/estaciones', { activa: true });
  return normalizarEstaciones(data);
}

export async function getTodasEstaciones() {
  const data = await get('/estaciones');
  return normalizarEstaciones(data);
}

function normalizarEstaciones(data) {
  return (Array.isArray(data) ? data : [])
    .map((e) => ({
      id: String(e.id),
      codigo: e.codigo,
      nombre: e.nombre,
      descripcion: e.descripcion || '',
      ubicacion: e.ubicacion_texto || '',
      lat: Number(e.latitud ?? e.lat),
      lon: Number(e.longitud ?? e.lon),
      elevacion: Number(e.elevacion_msnm ?? e.elevacion),
      activa: e.activa !== false,
      zona_id: e.zona_id ?? null,
    }))
    .filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon));
}

export async function crearEstacion(payload) {
  return post('/estaciones', payload);
}

export async function actualizarEstacion(id, payload) {
  return put(`/estaciones/${encodeURIComponent(id)}`, payload);
}

export async function cambiarEstadoEstacion(id, activa, detalle = '') {
  return patch(`/estaciones/${encodeURIComponent(id)}/estado`, { activa, detalle });
}

export async function getPuntosGeograficos() {
  const data = await get('/puntos-geograficos');
  return (Array.isArray(data) ? data : []).map((p) => ({
    id: String(p.id),
    nombre: p.nombre,
    descripcion: p.descripcion || '',
    lat: Number(p.latitud ?? p.lat),
    lon: Number(p.longitud ?? p.lon),
    elevacion: Number(p.elevacion_msnm ?? p.elevacion),
    zona_id: p.zona_id ?? null,
  })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

export async function crearPunto(payload) {
  return post('/puntos-geograficos', { ...payload, origen_dato: 'manual' });
}

export async function actualizarPunto(id, payload) {
  return patch(`/puntos-geograficos/${encodeURIComponent(id)}`, payload);
}

export async function eliminarPunto(id) {
  return del(`/puntos-geograficos/${encodeURIComponent(id)}`);
}

export async function importarPuntos(file) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  return peticionFormData('/puntos-geograficos/importar', fd);
}

export async function getZonas() {
  const data = await get('/zonas');
  return (Array.isArray(data) ? data : []).filter((z) => z?.poligono_geojson);
}

export async function crearZona(payload) {
  return post('/zonas', payload);
}

export async function actualizarZona(id, payload) {
  return put(`/zonas/${encodeURIComponent(id)}`, payload);
}

export async function eliminarZona(id) {
  return del(`/zonas/${encodeURIComponent(id)}`);
}

export async function getUmbrales() {
  const data = await get('/umbrales');
  return Array.isArray(data) ? data : [];
}

export async function actualizarUmbral(contaminante, payload) {
  return patch(`/umbrales/${encodeURIComponent(contaminante)}`, payload);
}

export async function getDEMs() {
  const data = await get('/dem');
  return (Array.isArray(data) ? data : []).map((d) => ({
    ...d,
    bounds: (d.bounds || [d.bbox_oeste, d.bbox_sur, d.bbox_este, d.bbox_norte]).map(Number),
    elevation_decoder: d.elevation_decoder || { rScaler: 256, gScaler: 1, bScaler: 1 / 256, offset: -32768 },
  })).filter((d) => d.bounds?.length === 4 && d.bounds.every(Number.isFinite) && d.heightmap_url);
}

// ---------- Mediciones ----------
function ventana(fecha, minutos = 30) {
  const t = new Date(fecha).getTime();
  const base = Number.isFinite(t) ? t : Date.now();
  return {
    inicio: new Date(base - minutos * 60000).toISOString(),
    fin: new Date(base + minutos * 60000).toISOString(),
  };
}

export async function getMediciones(cont, fecha) {
  const { inicio, fin } = ventana(fecha, 30);
  const data = await get('/mediciones/contaminantes', {
    contaminante: cont,
    fecha_inicio: inicio,
    fecha_fin: fin,
    limit: 1000,
  });
  const objetivo = new Date(fecha).getTime();
  const porEstacion = new Map();
  for (const m of (Array.isArray(data) ? data : [])) {
    const t = new Date(m.fecha_hora ?? m.fecha).getTime();
    if (!Number.isFinite(t) || !Number.isFinite(Number(m.valor))) continue;
    const id = String(m.estacion_id);
    const prev = porEstacion.get(id);
    if (!prev || Math.abs(t - objetivo) < prev.distancia) {
      porEstacion.set(id, {
        distancia: Math.abs(t - objetivo),
        valor: {
          estacion_id: id,
          contaminante: m.contaminante || cont,
          valor: Number(m.valor),
          unidad: unidadBonita(m.unidad),
          fecha: m.fecha_hora ?? m.fecha,
          tipo_dato: 'medido',
        },
      });
    }
  }
  return [...porEstacion.values()].map((x) => x.valor);
}

export async function crearMedicion(payload) {
  return post('/mediciones/contaminantes', payload);
}

// Consulta tabular de mediciones (RF-04.7). A diferencia de getMediciones(),
// devuelve todos los registros del filtro, no solo el más cercano por estación.
export async function listarMediciones({ contaminante, estacionId, fechaInicio, fechaFin, limit = 200, offset = 0 } = {}) {
  const data = await get('/mediciones/contaminantes', {
    contaminante: contaminante || undefined,
    estacion_id: estacionId || undefined,
    fecha_inicio: fechaInicio || undefined,
    fecha_fin: fechaFin || undefined,
    limit,
    offset,
  });
  return normalizarMediciones(data);
}

export async function actualizarMedicion(id, payload) {
  const data = await patch(`/mediciones/contaminantes/${encodeURIComponent(id)}`, payload);
  return normalizarMediciones([data])[0] || data;
}

export async function eliminarMedicion(id) {
  return del(`/mediciones/contaminantes/${encodeURIComponent(id)}`);
}

export async function importarMediciones(file) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  return peticionFormData('/mediciones/importar', fd);
}

// ---------- Variables meteorológicas (RF-05) ----------
export async function listarMeteorologia({ estacionId, fechaInicio, fechaFin, limit = 200, offset = 0 } = {}) {
  const data = await get('/mediciones/meteorologia', {
    estacion_id: estacionId || undefined,
    fecha_inicio: fechaInicio || undefined,
    fecha_fin: fechaFin || undefined,
    limit,
    offset,
  });
  return normalizarMeteorologia(data);
}

export async function crearMeteorologia(payload) {
  const data = await post('/mediciones/meteorologia', payload);
  return normalizarMeteorologia([data])[0] || data;
}

export async function actualizarMeteorologia(id, payload) {
  const data = await patch(`/mediciones/meteorologia/${encodeURIComponent(id)}`, payload);
  return normalizarMeteorologia([data])[0] || data;
}

export async function eliminarMeteorologia(id) {
  return del(`/mediciones/meteorologia/${encodeURIComponent(id)}`);
}

export async function getInterpolacion(cont, metodo, fecha, bbox) {
  const res = await post('/mapas/interpolar', {
    contaminante: cont,
    fecha_hora: new Date(fecha).toISOString(),
    tolerancia_minutos: 30,
    metodo,
    modelo_variograma: 'spherical',
    potencia_idw: 2.0,
    resolucion_malla: 96,
    zona_id: null,
  });
  return normalizarInterpolacion(res, bbox);
}

export async function getZonasCriticas(cont, fecha) {
  const { inicio, fin } = ventana(fecha, 60);
  const data = await get('/analitica/zonas-criticas', {
    contaminante: cont,
    fecha_inicio: inicio,
    fecha_fin: fin,
  });
  if (!data) return data;

  // El backend usa (minimo, maximo, promedio, total_mediciones); la interfaz
  // trabaja con (min, max, prom, n). Se aceptan ambos nombres.
  const e = data.estadisticas;
  if (e) {
    data.estadisticas = {
      n: e.n ?? e.total_mediciones ?? 0,
      min: e.min ?? e.minimo,
      max: e.max ?? e.maximo,
      prom: e.prom ?? e.promedio,
      desv: e.desv ?? e.desviacion_estandar,
    };
  } else {
    const vals = (data.ranking_estaciones || []).map((r) => Number(r.promedio)).filter(Number.isFinite);
    if (vals.length) {
      data.estadisticas = {
        n: vals.length,
        min: Math.min(...vals),
        max: Math.max(...vals),
        prom: vals.reduce((a, b) => a + b, 0) / vals.length,
      };
    }
  }

  // La respuesta de analytics no incluye el umbral crítico; se usa el configurado.
  const c = normalizarContaminante(cont);
  if (data.umbral == null) data.umbral = (UMBRALES[c] || [])[2];
  return data;
}

export async function compararTemporal({ contaminante, fechaInicio, fechaFin, granularidad = 'dia', estacionId } = {}) {
  return get('/analitica/comparar', {
    contaminante,
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin,
    granularidad,
    estacion_id: estacionId || undefined,
  });
}

export async function correlacionMeteo({ contaminante, estacionId, fechaInicio, fechaFin, limite = 500 } = {}) {
  return get('/analitica/correlacion-meteo', {
    contaminante: contaminante || undefined,
    estacion_id: estacionId || undefined,
    fecha_inicio: fechaInicio || undefined,
    fecha_fin: fechaFin || undefined,
    limite,
  });
}

export async function getHistorialEstacion(est) {
  const data = await get(`/estaciones/${encodeURIComponent(est.id)}/historial`);
  return normalizarHistorial(data).filas;
}

export async function getHistorialDetallado(est, limit = 200) {
  const data = await get(`/estaciones/${encodeURIComponent(est.id)}/historial`, { limit });
  return normalizarHistorial(data);
}

function normalizarHistorial(data) {
  const filas = Array.isArray(data?.ultimas_contaminantes) ? data.ultimas_contaminantes : [];
  const meteorologia = Array.isArray(data?.ultimas_meteorologia) ? data.ultimas_meteorologia : [];
  return {
    estacion: data?.estacion || null,
    eventos: Array.isArray(data?.eventos) ? data.eventos : [],
    filas: filas
      .map((h) => ({
        fecha: h.fecha_hora ?? h.fecha,
        contaminante: h.contaminante,
        valor: Number(h.valor),
        unidad: unidadBonita(h.unidad),
      }))
      .filter((h) => Number.isFinite(h.valor) && h.fecha)
      .sort((a, b) => new Date(a.fecha) - new Date(b.fecha)),
    meteorologia: meteorologia
      .map((m) => ({
        fecha: m.fecha_hora ?? m.fecha,
        temperatura: m.temperatura_c ?? m.temperatura,
        viento: m.velocidad_viento,
        unidadViento: m.unidad_viento || 'm/s',
        direccion: m.direccion_cardinal ?? m.direccion_viento_grados,
      }))
      .filter((m) => m.fecha)
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha)),
  };
}

// ---------- Usuarios ----------
export async function getUsuarios() {
  const data = await get('/usuarios');
  return Array.isArray(data) ? data : [];
}

export async function crearUsuario(payload) {
  return post('/usuarios', payload);
}

export async function actualizarUsuario(id, payload) {
  return patch(`/usuarios/${encodeURIComponent(id)}`, payload);
}

export async function desactivarUsuario(id) {
  return del(`/usuarios/${encodeURIComponent(id)}`);
}

// ---------- DEM del servidor ----------
export function urlRecurso(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  const base = new URL(API_BASE, window.location.href);
  if (path.startsWith('/')) return `${base.origin}${path}`;
  return `${API_BASE.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

async function fetchBlob(url, timeout = 45000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: cabeceras(true), signal: ctrl.signal });
    if (!res.ok) throw new ApiError(`No se pudo descargar el DEM (HTTP ${res.status}).`, res.status);
    return await res.blob();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e?.name === 'AbortError') throw new ApiError('La descarga del DEM tardó demasiado.', 0);
    throw new ApiError('No se pudo descargar el DEM del servidor.', 0);
  } finally {
    clearTimeout(timer);
  }
}

async function cargarImagen(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  return new Promise((resolver, rechazar) => {
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.onload = () => { URL.revokeObjectURL(url); resolver(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rechazar(new Error('No se pudo leer la imagen del DEM.')); };
    img.src = url;
  });
}

async function imagenACanvas(blob) {
  const img = await cargarImagen(blob);
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
  return cv;
}

export async function cargarDEMDelServidor(dem) {
  const bounds = (dem.bounds || []).map(Number);
  if (bounds.length !== 4 || !bounds.every(Number.isFinite)) throw new ApiError('El DEM no tiene bounds válidos.', 0);
  const heightCanvas = await imagenACanvas(await fetchBlob(urlRecurso(dem.heightmap_url)));
  const modelo = demDesdeTerrarium(heightCanvas, bounds, dem.elevation_decoder);
  modelo.nombre = dem.nombre || 'DEM del servidor';
  modelo.demId = dem.id;
  let textura = null;
  if (dem.texture_url) {
    try {
      textura = await imagenACanvas(await fetchBlob(urlRecurso(dem.texture_url)));
    } catch { /* la textura es opcional */ }
  }
  return { dem: modelo, textura };
}

export async function subirDEM(file, { nombre, zonaId } = {}) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  if (nombre) fd.append('nombre', nombre);
  if (zonaId) fd.append('zona_id', zonaId);
  return peticionFormData('/dem/subir', fd, { timeout: 120000 });
}
