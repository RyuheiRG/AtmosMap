// Funciones puras de adaptación de los contratos de /api/v1 al modelo interno.
// No dependen de `import.meta.env` ni del DOM, por lo que se pueden probar con
// node:test directamente (ver tests/core.test.mjs).
import { unidadBonita } from './colors.js';

export class ApiError extends Error {
  constructor(message, status = 0, detail = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

// VITE_API_URL puede ser:
//   https://host               -> https://host/api/v1
//   https://host/api           -> https://host/api/v1
//   https://host/api/v1        -> se usa tal cual
export function normalizarBase(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s) && !s.startsWith('/')) s = `https://${s}`;
  if (/\/api\/v1$/i.test(s)) return s;
  if (/\/api$/i.test(s)) return `${s}/v1`;
  return `${s}/api/v1`;
}

export function normalizarInterpolacion(res, bboxFallback) {  if (!res) throw new ApiError('La API devolvió una interpolación vacía.', 0);

  // Formato simple {rows, cols, bbox, values}
  if (res.rows && res.cols && Array.isArray(res.values)) {
    return {
      grid: {
        rows: Number(res.rows),
        cols: Number(res.cols),
        bbox: (res.bbox || bboxFallback).map(Number),
        values: Float32Array.from(res.values.map(Number)),
      },
      meta: res,
    };
  }

  const puntos = Array.isArray(res.superficie_interpolada) ? res.superficie_interpolada : [];
  if (!puntos.length) throw new ApiError('La API no devolvió una superficie interpolada.', 0);

  let bbox = (res.bbox || bboxFallback || []).map(Number);
  if (bbox.length !== 4 || !bbox.every(Number.isFinite)) {
    const lons = puntos.map((p) => Number(p.longitud ?? p.lon)).filter(Number.isFinite);
    const lats = puntos.map((p) => Number(p.latitud ?? p.lat)).filter(Number.isFinite);
    if (!lons.length || !lats.length) throw new ApiError('La superficie interpolada no tiene coordenadas.', 0);
    bbox = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
  }
  let [w, s, e, n] = bbox;
  if (e <= w || n <= s) throw new ApiError('El bbox de interpolación no es válido.', 0);

  let cs = Number(res.cell_size_deg);
  if (!Number.isFinite(cs) || cs <= 0) {
    cs = Math.min((e - w) / 96, (n - s) / 96);
  }
  const cols = Math.max(2, Math.min(260, Math.round((e - w) / cs) + 1));
  const rows = Math.max(2, Math.min(260, Math.round((n - s) / cs) + 1));
  const values = new Float32Array(rows * cols).fill(NaN);
  const conteo = new Uint16Array(rows * cols);

  for (const p of puntos) {
    const lon = Number(p.longitud ?? p.lon);
    const lat = Number(p.latitud ?? p.lat);
    const v = Number(p.valor);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(v)) continue;
    const c = Math.round(((lon - w) / (e - w)) * (cols - 1));
    const r = Math.round(((n - lat) / (n - s)) * (rows - 1));
    if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
    const i = r * cols + c;
    const prev = values[i];
    values[i] = Number.isFinite(prev) ? (prev + v) / 2 : v;
    conteo[i]++;
  }
  if (!conteo.some((c) => c > 0)) throw new ApiError('La superficie interpolada no cayó dentro del bbox.', 0);

  // Rellena celdas sin dato con el promedio de sus vecinas para evitar
  // huecos transparentes en los bordes de la malla.
  for (let pasada = 0; pasada < 4; pasada++) {
    const cambios = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (Number.isFinite(values[i])) continue;
        let suma = 0;
        let n = 0;
        if (r > 0 && Number.isFinite(values[i - cols])) { suma += values[i - cols]; n++; }
        if (r < rows - 1 && Number.isFinite(values[i + cols])) { suma += values[i + cols]; n++; }
        if (c > 0 && Number.isFinite(values[i - 1])) { suma += values[i - 1]; n++; }
        if (c < cols - 1 && Number.isFinite(values[i + 1])) { suma += values[i + 1]; n++; }
        if (n) cambios.push([i, suma / n]);
      }
    }
    if (!cambios.length) break;
    for (const [i, v] of cambios) values[i] = v;
  }

  return {
    grid: { rows, cols, bbox: [w, s, e, n], values },
    meta: res,
  };
}

// Lista de mediciones de contaminantes (tabla de gestión).
export function normalizarMediciones(data) {
  return (Array.isArray(data) ? data : [])
    .map((m) => {
      const valor = m.valor == null || m.valor === '' ? NaN : Number(m.valor);
      return {
        id: m.id,
        estacion_id: String(m.estacion_id ?? ''),
        fecha: m.fecha_hora ?? m.fecha,
        contaminante: m.contaminante,
        valor,
        unidad: unidadBonita(m.unidad),
        origen: m.origen_dato || 'manual',
      };
    })
    .filter((m) => m.fecha && Number.isFinite(m.valor));
}

// Lista de observaciones meteorológicas (formulario e historial).
export function normalizarMeteorologia(data) {
  return (Array.isArray(data) ? data : [])
    .map((m) => ({
      id: m.id,
      estacion_id: String(m.estacion_id ?? ''),
      fecha: m.fecha_hora ?? m.fecha,
      temperatura: m.temperatura_c ?? m.temperatura ?? null,
      viento: m.velocidad_viento ?? null,
      unidadViento: m.unidad_viento || 'm/s',
      direccionGrados: m.direccion_viento_grados ?? null,
      direccion: m.direccion_cardinal ?? null,
    }))
    .filter((m) => m.fecha);
}
