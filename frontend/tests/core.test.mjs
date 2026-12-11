import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseDEM, demoDEM, elevacionEn, estacionesFueraDelDEM } from '../src/terrain.js';
import { idwGrid, gridEstadisticas } from '../src/interpolation.js';
import {
  nivelDe, nivelInfo, colorDe, normalizarContaminante, setUmbralesDesdeApi,
  UMBRALES, estadisticas, unidadBonita, unidadBackend,
} from '../src/colors.js';
import { coeficientePearson } from '../src/analytics.js';
import { bboxDe, DEMO_ESTACIONES, valorDemo } from '../src/demo.js';
import { normalizarInterpolacion, normalizarMediciones, normalizarMeteorologia, ApiError } from '../src/contratos.js';
import { escaparHtml } from '../src/html.js';

const BBOX = [-92.68, 16.68, -92.58, 16.78];

test('parseDEM lee cabecera ESRI ASCII y matriz', () => {
  const asc = `ncols 3
nrows 2
xllcorner -92.66
yllcorner 16.70
cellsize 0.01
NODATA_value -9999
10 20 30
40 50 60`;
  const dem = parseDEM(asc, BBOX);
  assert.equal(dem.rows, 2);
  assert.equal(dem.cols, 3);
  assert.equal(dem.min, 10);
  assert.equal(dem.max, 60);
  // La georreferencia del archivo manda sobre el bbox por defecto.
  assert.deepEqual(dem.bbox, [-92.66, 16.70, -92.63, 16.72]);
});

test('parseDEM rechaza matrices inválidas', () => {
  assert.throws(() => parseDEM('ncols 1\nnrows 1\n5', BBOX), /matriz válida|2×2/);
  assert.throws(() => parseDEM('', BBOX), /vacío/);
});

test('parseDEM rellena celdas NODATA', () => {
  const asc = `ncols 3
nrows 3
cellsize 0.01
NODATA_value -9999
10 10 10
10 -9999 10
10 10 10`;
  const dem = parseDEM(asc, BBOX);
  assert.equal(dem.data[4], 10);
  assert.ok(Number.isFinite(dem.data[4]));
});

test('parseDEM acepta matriz CSV sin cabecera', () => {
  const dem = parseDEM('1,2\n3,4', BBOX);
  assert.equal(dem.rows, 2);
  assert.equal(dem.cols, 2);
  assert.equal(dem.min, 1);
  assert.equal(dem.max, 4);
});

test('demoDEM cubre todas las estaciones de demostración', () => {
  const bbox = bboxDe(DEMO_ESTACIONES);
  const dem = demoDEM(bbox, { rows: 64, cols: 64 });
  assert.equal(dem.rows, 64);
  assert.equal(dem.cols, 64);
  assert.ok(dem.max > dem.min);
  assert.equal(estacionesFueraDelDEM(dem, DEMO_ESTACIONES).length, 0);
});

test('elevacionEn interpola dentro del bbox', () => {
  const dem = demoDEM(BBOX, { rows: 32, cols: 32 });
  const z = elevacionEn(dem, 16.73, -92.63);
  assert.ok(Number.isFinite(z));
  assert.ok(z >= dem.min - 1e-6 && z <= dem.max + 1e-6);
});

test('estacionesFueraDelDEM detecta puntos fuera', () => {
  const dem = demoDEM(BBOX, { rows: 8, cols: 8 });
  const fuera = estacionesFueraDelDEM(dem, [{ lat: 99, lon: 99 }]);
  assert.equal(fuera.length, 1);
});

test('idwGrid genera una malla con valores finitos', () => {
  const puntos = [
    { lat: 16.74, lon: -92.64, valor: 10 },
    { lat: 16.72, lon: -92.62, valor: 30 },
    { lat: 16.75, lon: -92.60, valor: 20 },
  ];
  const grid = idwGrid(puntos, BBOX, 32, 32);
  assert.equal(grid.rows, 32);
  assert.equal(grid.cols, 32);
  assert.equal(grid.values.length, 32 * 32);
  const stats = gridEstadisticas(grid);
  assert.ok(stats.n > 0);
  assert.ok(stats.min >= 10 - 1e-6);
  assert.ok(stats.max <= 30 + 1e-6);
});

test('idwGrid devuelve null sin puntos válidos', () => {
  assert.equal(idwGrid([], BBOX, 8, 8), null);
});

test('niveles de color coinciden con los umbrales del backend', () => {
  // PM2.5: 12 / 35.5 / 55.5
  assert.equal(nivelDe('PM2.5', 5), 0);
  assert.equal(nivelDe('PM2.5', 12), 0);
  assert.equal(nivelDe('PM2.5', 12.1), 1);
  assert.equal(nivelDe('PM2.5', 35.5), 1);
  assert.equal(nivelDe('PM2.5', 35.6), 2);
  assert.equal(nivelDe('PM2.5', 55.6), 3);
  assert.equal(nivelInfo('PM2.5', 60).nombre, 'Crítico');
  assert.equal(nivelInfo('PM10', 300).nombre, 'Crítico');
});

test('colorDe maneja NaN como sin dato', () => {
  assert.deepEqual(colorDe('PM2.5', NaN), [150, 156, 160]);
  const c = colorDe('PM2.5', 10);
  assert.equal(c.length, 3);
});

test('normalizarContaminante unifica variantes', () => {
  assert.equal(normalizarContaminante('pm2.5'), 'PM2.5');
  assert.equal(normalizarContaminante('PM25'), 'PM2.5');
  assert.equal(normalizarContaminante('no₂'), 'NO2');
  assert.equal(normalizarContaminante('o3'), 'O3');
});

test('setUmbralesDesdeApi actualiza umbrales válidos', () => {
  const antes = [...UMBRALES['PM10']];
  setUmbralesDesdeApi([{ contaminante: 'PM10', nivel_moderado: 50, nivel_alto: 150, nivel_critico: 250, unidad: 'ug/m3' }]);
  assert.deepEqual(UMBRALES['PM10'], [50, 150, 250]);
  // Restaura para no afectar otras pruebas.
  UMBRALES['PM10'] = antes;
});

test('setUmbralesDesdeApi ignora umbrales desordenados', () => {
  const antes = [...UMBRALES['NO2']];
  setUmbralesDesdeApi([{ contaminante: 'NO2', nivel_moderado: 200, nivel_alto: 100, nivel_critico: 50 }]);
  assert.deepEqual(UMBRALES['NO2'], antes);
});

test('estadisticas calcula resumen', () => {
  const s = estadisticas({ a: 10, b: 20, c: 30 });
  assert.equal(s.n, 3);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
  assert.equal(s.prom, 20);
});

test('estadisticas devuelve null sin datos', () => {
  assert.equal(estadisticas({}), null);
  assert.equal(estadisticas({ a: NaN }), null);
});

test('unidadBonita normaliza microgramos', () => {
  assert.equal(unidadBonita('ug/m3'), 'µg/m³');
  assert.equal(unidadBonita('ppm'), 'ppm');
});

test('valorDemo es determinista para la misma hora', () => {
  const est = DEMO_ESTACIONES[0];
  const t = new Date('2026-01-01T08:00:00Z').getTime();
  assert.equal(valorDemo(est, 'PM2.5', t), valorDemo(est, 'PM2.5', t));
  assert.ok(valorDemo(est, 'PM2.5', t) > 0);
});

test('bboxDe contiene todas las estaciones', () => {
  const [w, s, e, n] = bboxDe(DEMO_ESTACIONES);
  for (const est of DEMO_ESTACIONES) {
    assert.ok(est.lon >= w && est.lon <= e);
    assert.ok(est.lat >= s && est.lat <= n);
  }
});

test('unidadBackend usa el literal que acepta la API', () => {
  assert.equal(unidadBackend('PM2.5'), 'ug/m3');
  assert.equal(unidadBackend('NO2'), 'ug/m3');
  assert.equal(unidadBackend('CO'), 'ppm');
});

test('coeficientePearson detecta correlación perfecta y nula', () => {
  const perfecta = coeficientePearson([1, 2, 3, 4], [2, 4, 6, 8]);
  assert.equal(perfecta.n, 4);
  assert.ok(Math.abs(perfecta.r - 1) < 1e-12);

  const inversa = coeficientePearson([1, 2, 3, 4], [8, 6, 4, 2]);
  assert.ok(Math.abs(inversa.r + 1) < 1e-12);

  const plana = coeficientePearson([1, 2, 3, 4], [5, 5, 5, 5]);
  assert.equal(plana.r, null);
});

test('coeficientePearson ignora pares no numéricos', () => {
  const r = coeficientePearson([1, 2, 'x', 4], [2, 4, 6, null]);
  assert.equal(r.n, 2);
  assert.ok(Number.isFinite(r.r));
});

test('normalizarInterpolacion acepta el formato simple rows/cols/values', () => {
  const { grid, meta } = normalizarInterpolacion({
    rows: 2,
    cols: 3,
    bbox: [-1, -1, 1, 1],
    values: [1, 2, 3, 4, 5, 6],
  }, BBOX);
  assert.equal(grid.rows, 2);
  assert.equal(grid.cols, 3);
  assert.ok(grid.values instanceof Float32Array);
  assert.deepEqual([...grid.values], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(grid.bbox, [-1, -1, 1, 1]);
  assert.equal(meta.rows, 2);
});

test('normalizarInterpolacion arma la malla desde superficie_interpolada', () => {
  const res = {
    bbox: [-92.68, 16.68, -92.58, 16.78],
    cell_size_deg: 0.01,
    superficie_interpolada: [
      { longitud: -92.63, latitud: 16.73, valor: 20 },
      { longitud: -92.60, latitud: 16.70, valor: 40 },
      { longitud: -92.65, latitud: 16.75, valor: 10 },
    ],
    umbrales: { nivel_critico: 55.5 },
  };
  const { grid, meta } = normalizarInterpolacion(res);
  // (0.10 / 0.01) + 1 = 11 columnas y filas
  assert.equal(grid.cols, 11);
  assert.equal(grid.rows, 11);
  assert.equal(grid.values.length, 121);
  assert.ok(grid.values instanceof Float32Array);
  const finitos = [...grid.values].filter(Number.isFinite);
  assert.ok(finitos.length >= 3, 'debe conservar las celdas con dato');
  assert.ok(finitos.some((v) => v > 30 && v <= 40), 'debe conservar los valores');
  assert.equal(meta, res);
  assert.deepEqual(meta.umbrales, { nivel_critico: 55.5 });
});

test('normalizarInterpolacion usa el bbox de respaldo y deduce celdas', () => {
  const res = {
    superficie_interpolada: [
      { lon: -92.63, lat: 16.73, valor: 12 },
      { lon: -92.60, lat: 16.70, valor: 24 },
    ],
  };
  const { grid } = normalizarInterpolacion(res, BBOX);
  assert.deepEqual(grid.bbox, BBOX);
  assert.ok(grid.cols >= 2 && grid.rows >= 2);
  assert.ok([...grid.values].some(Number.isFinite));
});

test('normalizarInterpolacion rechaza respuestas inválidas', () => {
  assert.throws(() => normalizarInterpolacion(null), ApiError);
  assert.throws(() => normalizarInterpolacion({}), /superficie interpolada/);
  assert.throws(
    () => normalizarInterpolacion({
      bbox: [1, 1, 0, 0],
      superficie_interpolada: [{ longitud: 0, latitud: 0, valor: 1 }],
    }),
    /bbox/,
  );
});

test('escaparHtml neutraliza etiquetas y comillas', () => {
  assert.equal(escaparHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escaparHtml("O'Brien & hijos"), 'O&#39;Brien &amp; hijos');
  assert.equal(escaparHtml(null), '');
  assert.equal(escaparHtml(42), '42');
});

test('normalizarMediciones adapta y descarta filas inválidas', () => {
  const filas = normalizarMediciones([
    { id: 1, estacion_id: 'abc', fecha_hora: '2026-01-02T10:00:00Z', contaminante: 'PM2.5', valor: '12.5', unidad: 'ug/m3', origen_dato: 'manual' },
    { id: 2, estacion_id: 'def', fecha_hora: '2026-01-02T11:00:00Z', contaminante: 'CO', valor: 0.9, unidad: 'ppm' },
    { id: 3, estacion_id: 'ghi', fecha_hora: null, contaminante: 'NO2', valor: 5, unidad: 'ug/m3' },
    { id: 4, estacion_id: 'jkl', fecha_hora: '2026-01-02T12:00:00Z', contaminante: 'O3', valor: 'n/a', unidad: 'ug/m3' },
  ]);
  assert.equal(filas.length, 2);
  assert.equal(filas[0].valor, 12.5);
  assert.equal(filas[0].unidad, 'µg/m³');
  assert.equal(filas[0].origen, 'manual');
  assert.equal(filas[1].unidad, 'ppm');
  assert.equal(filas[1].origen, 'manual');
  assert.deepEqual(normalizarMediciones(null), []);
});

test('normalizarMeteorologia conserva campos opcionales y unidad por defecto', () => {
  const filas = normalizarMeteorologia([
    {
      id: 7, estacion_id: 'abc', fecha_hora: '2026-01-02T10:00:00Z',
      temperatura_c: '21.5', velocidad_viento: '3.2', unidad_viento: 'km/h',
      direccion_viento_grados: 180, direccion_cardinal: 'S',
    },
    { id: 8, estacion_id: 'def', fecha: '2026-01-02T11:00:00Z' },
    { id: 9, estacion_id: 'ghi' },
  ]);
  assert.equal(filas.length, 2);
  assert.equal(filas[0].temperatura, '21.5');
  assert.equal(filas[0].viento, '3.2');
  assert.equal(filas[0].unidadViento, 'km/h');
  assert.equal(filas[0].direccion, 'S');
  assert.equal(filas[1].unidadViento, 'm/s');
  assert.equal(filas[1].temperatura, null);
  assert.deepEqual(normalizarMeteorologia(undefined), []);
});
