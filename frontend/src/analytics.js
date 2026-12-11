// Gráficas ligeras para la analítica (RF-05.7 y RF-08) sin dependencias externas.
// Se dibujan sobre <canvas> con colores del tema de AtmosMap.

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
