// Gráficas ligeras para la analítica (RF-05.7 y RF-08) sin dependencias externas.
// Se dibujan sobre <canvas> con colores del tema de AtmosMap.
import { normalizarContaminante } from './colors.js';

const TINTA = '#14302d';
const MUTED = '#6b837f';
const LINEA = '#dbe7e4';
const VERDE = '#0f766e';
const NARANJA = '#e07a1f';

function preparar(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const ancho = Math.max(240, canvas.clientWidth || canvas.parentElement?.clientWidth || 480);
  const alto = Math.max(160, canvas.clientHeight || 220);
  canvas.width = Math.round(ancho * dpr);
  canvas.height = Math.round(alto * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, ancho, alto);
  ctx.font = '11px system-ui, -apple-system, Segoe UI, sans-serif';
  return { ctx, ancho, alto };
}

function mensaje(canvas, texto) {
  const { ctx, ancho, alto } = preparar(canvas);
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(texto, ancho / 2, alto / 2);
}

function escala(min, max, pasos = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, marcas: [0, 1] };
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1;
    min -= d; max += d;
  }
  const rango = max - min;
  const paso = rango / pasos;
  const marcas = Array.from({ length: pasos + 1 }, (_, i) => min + paso * i);
  return { min, max, marcas };
}

function fmt(v, d = 1) {
  return Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—';
}

// Evita que null/'' se conviertan en 0 al calcular promedios o correlaciones.
function num(v) {
  if (v === null || v === undefined || v === '') return NaN;
  return Number(v);
}

function etiquetaPeriodo(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso || '');
  return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
}

export function dibujarSerie(canvas, series, { unidad = '' } = {}) {
  const filas = (series || []).filter((s) => Number.isFinite(Number(s.promedio)));
  if (!filas.length) { mensaje(canvas, 'Sin datos para el periodo'); return; }

  const { ctx, ancho, alto } = preparar(canvas);
  const m = { izq: 46, der: 12, arr: 16, aba: 30 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;

  const valores = filas.flatMap((s) => [Number(s.promedio), Number(s.minimo), Number(s.maximo)])
    .filter(Number.isFinite);
  const { min, max, marcas } = escala(Math.min(...valores), Math.max(...valores));
  const x = (i) => m.izq + (filas.length === 1 ? w / 2 : (w * i) / (filas.length - 1));
  const y = (v) => m.arr + h - ((Number(v) - min) / (max - min || 1)) * h;

  // Rejilla y eje Y
  ctx.strokeStyle = LINEA;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const marca of marcas) {
    const yy = y(marca);
    ctx.beginPath();
    ctx.moveTo(m.izq, yy);
    ctx.lineTo(ancho - m.der, yy);
    ctx.stroke();
    ctx.fillText(fmt(marca, Math.abs(max) < 10 ? 1 : 0), m.izq - 7, yy);
  }

  // Banda mínimo–máximo
  const conExtremos = filas.filter((s) => Number.isFinite(Number(s.minimo)) && Number.isFinite(Number(s.maximo)));
  if (conExtremos.length > 1) {
    ctx.beginPath();
    filas.forEach((s, i) => {
      const yy = y(s.maximo);
      if (i === 0) ctx.moveTo(x(i), yy); else ctx.lineTo(x(i), yy);
    });
    [...filas].reverse().forEach((s, j) => {
      const i = filas.length - 1 - j;
      ctx.lineTo(x(i), y(s.minimo));
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(15, 118, 110, 0.10)';
    ctx.fill();
  }

  // Línea de promedios
  ctx.strokeStyle = VERDE;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  filas.forEach((s, i) => {
    if (i === 0) ctx.moveTo(x(i), y(s.promedio));
    else ctx.lineTo(x(i), y(s.promedio));
  });
  ctx.stroke();

  // Puntos y etiquetas X
  ctx.fillStyle = VERDE;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const cada = Math.ceil(filas.length / 8);
  filas.forEach((s, i) => {
    ctx.beginPath();
    ctx.arc(x(i), y(s.promedio), 3.2, 0, Math.PI * 2);
    ctx.fill();
    if (i % cada === 0 || i === filas.length - 1) {
      ctx.fillStyle = MUTED;
      ctx.fillText(etiquetaPeriodo(s.periodo), x(i), alto - m.aba + 8);
      ctx.fillStyle = VERDE;
    }
  });

  // Unidad
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(unidad || '', m.izq, 2);
}

export function coeficientePearson(xs, ys) {
  const pares = xs.map((x, i) => [num(x), num(ys[i])])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const n = pares.length;
  if (n < 2) return { r: null, n };
  const mx = pares.reduce((a, [x]) => a + x, 0) / n;
  const my = pares.reduce((a, [, y]) => a + y, 0) / n;
  let suma = 0, dx = 0, dy = 0;
  for (const [x, y] of pares) {
    suma += (x - mx) * (y - my);
    dx += (x - mx) ** 2;
    dy += (y - my) ** 2;
  }
  const den = Math.sqrt(dx * dy);
  return { r: den ? suma / den : null, n };
}

export function dibujarDispersion(canvas, filas, { unidad = '' } = {}) {
  const conTemp = (filas || []).filter((f) => Number.isFinite(num(f.temperatura_c)));
  const usarTemp = conTemp.length >= 2;
  const puntos = (filas || [])
    .map((f) => ({
      x: usarTemp ? num(f.temperatura_c) : num(f.velocidad_viento),
      y: num(f.valor_contaminante),
    }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

  if (puntos.length < 2) {
    mensaje(canvas, 'Sin datos suficientes para correlacionar');
    return { r: null, n: puntos.length, xLabel: usarTemp ? 'Temperatura (°C)' : 'Viento' };
  }

  const { ctx, ancho, alto } = preparar(canvas);
  const m = { izq: 46, der: 14, arr: 14, aba: 34 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const xs = puntos.map((p) => p.x);
  const ys = puntos.map((p) => p.y);
  const ex = escala(Math.min(...xs), Math.max(...xs), 4);
  const ey = escala(Math.min(...ys), Math.max(...ys), 4);
  const px = (v) => m.izq + ((v - ex.min) / (ex.max - ex.min || 1)) * w;
  const py = (v) => m.arr + h - ((v - ey.min) / (ey.max - ey.min || 1)) * h;

  ctx.strokeStyle = LINEA;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const marca of ey.marcas) {
    ctx.beginPath();
    ctx.moveTo(m.izq, py(marca));
    ctx.lineTo(ancho - m.der, py(marca));
    ctx.stroke();
    ctx.fillText(fmt(marca, 0), m.izq - 7, py(marca));
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const marca of ex.marcas) {
    ctx.fillText(fmt(marca, 0), px(marca), alto - m.aba + 8);
  }

  // Puntos
  ctx.fillStyle = 'rgba(224, 122, 31, 0.72)';
  for (const p of puntos) {
    ctx.beginPath();
    ctx.arc(px(p.x), py(p.y), 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Recta de tendencia (mínimos cuadrados)
  const n = puntos.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  if (sxx) {
    const pend = sxy / sxx;
    const ord = my - pend * mx;
    ctx.strokeStyle = VERDE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px(ex.min), py(ord + pend * ex.min));
    ctx.lineTo(px(ex.max), py(ord + pend * ex.max));
    ctx.stroke();
  }

  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(usarTemp ? 'Temperatura (°C)' : 'Viento (m/s)', m.izq, 0);
  ctx.textAlign = 'right';
  ctx.fillText(unidad || '', ancho - m.der, 0);

  return { r: coeficientePearson(xs, ys).r, n, xLabel: usarTemp ? 'Temperatura (°C)' : 'Viento (m/s)' };
}

// Barras agrupadas para comparar dos fechas o periodos (RF-08).
// Recibe { a: {etiqueta, stats}, b: {etiqueta, stats} } donde stats tiene
// { max, prom, min, n } y dibuja máximo, promedio y mínimo lado a lado.
export function dibujarComparacionFechas(canvas, { a, b } = {}, { unidad = '' } = {}) {
  const stats = [a?.stats, b?.stats].filter((s) => s && Number.isFinite(Number(s.prom)));
  if (!stats.length) {
    mensaje(canvas, 'Sin datos para las fechas seleccionadas');
    return;
  }

  const { ctx, ancho, alto } = preparar(canvas);
  const m = { izq: 48, der: 16, arr: 34, aba: 32 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const categorias = [
    { clave: 'max', etiqueta: 'Máximo' },
    { clave: 'prom', etiqueta: 'Promedio' },
    { clave: 'min', etiqueta: 'Mínimo' },
  ];
  const valores = [];
  for (const s of stats) for (const c of categorias) {
    const v = Number(s?.[c.clave]);
    if (Number.isFinite(v)) valores.push(v);
  }
  if (!valores.length) { mensaje(canvas, 'Sin valores para comparar'); return; }
  const { min, max, marcas } = escala(0, Math.max(...valores));
  const y = (v) => m.arr + h - ((Number(v) - min) / (max - min || 1)) * h;

  // Rejilla y eje Y
  ctx.strokeStyle = LINEA;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const marca of marcas) {
    ctx.beginPath();
    ctx.moveTo(m.izq, y(marca));
    ctx.lineTo(ancho - m.der, y(marca));
    ctx.stroke();
    ctx.fillText(fmt(marca, Math.abs(max) < 10 ? 1 : 0), m.izq - 7, y(marca));
  }

  const paso = w / categorias.length;
  const anchoBarra = Math.max(10, Math.min(38, paso * 0.26));
  const serie = [
    { datos: a, color: VERDE },
    { datos: b, color: NARANJA },
  ].filter((s) => s.datos?.stats);

  categorias.forEach((cat, i) => {
    const centro = m.izq + paso * i + paso / 2;
    const total = serie.length * anchoBarra + (serie.length - 1) * 8;
    serie.forEach((s, j) => {
      const v = Number(s.datos.stats?.[cat.clave]);
      if (!Number.isFinite(v)) return;
      const x = centro - total / 2 + j * (anchoBarra + 8);
      const yy = y(v);
      ctx.fillStyle = s.color;
      ctx.fillRect(x, yy, anchoBarra, m.arr + h - yy);
      ctx.fillStyle = TINTA;
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(fmt(v, 1), x + anchoBarra / 2, yy - 3);
    });
    ctx.fillStyle = MUTED;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cat.etiqueta, centro, alto - m.aba + 8);
  });

  // Leyenda
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let lx = m.izq;
  for (const s of serie) {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, 8, 10, 10);
    ctx.fillStyle = TINTA;
    ctx.font = '10px system-ui, sans-serif';
    const texto = String(s.datos.etiqueta || '');
    ctx.fillText(texto, lx + 14, 13);
    lx += 18 + ctx.measureText(texto).width + 16;
  }
  if (unidad) {
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'right';
    ctx.fillText(unidad, ancho - m.der, 13);
  }
}

// Evolución de una estación en una vista interactiva (RF-03.8).
export function dibujarHistorial(canvas, filas, { contaminante = '', unidad = '' } = {}) {
  const objetivo = normalizarContaminante(contaminante);
  const puntos = (filas || [])
    .filter((f) => !contaminante || normalizarContaminante(f.contaminante) === objetivo)
    .map((f) => ({ t: new Date(f.fecha).getTime(), v: Number(f.valor) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t);

  if (puntos.length < 2) {
    mensaje(canvas, 'Sin historial suficiente para graficar');
    return { n: puntos.length, min: null, max: null, prom: null };
  }

  const { ctx, ancho, alto } = preparar(canvas);
  const m = { izq: 48, der: 16, arr: 18, aba: 38 };
  const w = ancho - m.izq - m.der;
  const h = alto - m.arr - m.aba;
  const [lo, hi] = escala(
    Math.min(...puntos.map((p) => p.v)),
    Math.max(...puntos.map((p) => p.v)),
  );
  const t0 = puntos[0].t;
  const t1 = puntos[puntos.length - 1].t;
  const x = (t) => m.izq + ((t - t0) / Math.max(1, t1 - t0)) * w;
  const y = (v) => m.arr + h - ((v - lo) / (hi - lo || 1)) * h;

  ctx.strokeStyle = LINEA;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const marca = lo + ((hi - lo) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(m.izq, y(marca));
    ctx.lineTo(ancho - m.der, y(marca));
    ctx.stroke();
    ctx.fillText(fmt(marca, Math.abs(hi) < 10 ? 1 : 0), m.izq - 7, y(marca));
  }

  // Relleno bajo la curva
  ctx.beginPath();
  puntos.forEach((p, i) => {
    if (i === 0) ctx.moveTo(x(p.t), y(p.v));
    else ctx.lineTo(x(p.t), y(p.v));
  });
  ctx.lineTo(x(t1), m.arr + h);
  ctx.lineTo(x(t0), m.arr + h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(15, 118, 110, 0.10)';
  ctx.fill();

  ctx.strokeStyle = VERDE;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  puntos.forEach((p, i) => {
    if (i === 0) ctx.moveTo(x(p.t), y(p.v));
    else ctx.lineTo(x(p.t), y(p.v));
  });
  ctx.stroke();

  ctx.fillStyle = VERDE;
  for (const p of puntos) {
    ctx.beginPath();
    ctx.arc(x(p.t), y(p.v), 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = MUTED;
  ctx.font = '10px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(new Date(t0).toLocaleString('es-MX'), m.izq, alto - m.aba + 9);
  ctx.textAlign = 'right';
  ctx.fillText(new Date(t1).toLocaleString('es-MX'), ancho - m.der, alto - m.aba + 9);
  if (unidad) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(unidad, m.izq, 0);
  }

  const suma = puntos.reduce((a, p) => a + p.v, 0);
  return {
    n: puntos.length,
    min: Math.min(...puntos.map((p) => p.v)),
    max: Math.max(...puntos.map((p) => p.v)),
    prom: suma / puntos.length,
  };
}
