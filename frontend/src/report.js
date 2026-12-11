// Exportación de mapas, gráficas y reportes PDF (RF-06.9, RF-09.1, RF-09.2).
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import {
  NIVELES, nivelInfo, UNIDADES, fmtNumero, normalizarContaminante,
  estadisticas, cssColor,
} from './colors.js';

const descargar = (url, nombre) => {
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
};

// Descarga directa de un documento jsPDF ya generado.
export function descargarPDF(pdf, nombre) {
  pdf.save(nombre);
}

// URL de objeto para previsualizar el PDF en un <iframe> sin descargarlo.
export function urlPDF(pdf) {
  return URL.createObjectURL(pdf.output('blob'));
}

const sello = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

const fechaBonita = (f) => {
  const d = new Date(f);
  return Number.isFinite(d.getTime()) ? d.toLocaleString('es-MX') : String(f || '—');
};

const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

export async function mapaComoCanvas(elemento) {
  return html2canvas(elemento, {
    useCORS: true,
    logging: false,
    backgroundColor: '#ffffff',
    scale: Math.min(2, window.devicePixelRatio || 1),
    imageTimeout: 20000,
  });
}

function lienzoConTitulo(cv, titulo, subtitulo) {
  const margen = Math.round(cv.width * 0.045);
  const altoCabecera = Math.round(cv.width * 0.085) + margen;
  const out = document.createElement('canvas');
  out.width = cv.width;
  out.height = cv.height + altoCabecera;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = '#0f4c48';
  ctx.fillRect(0, 0, out.width, altoCabecera);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(cv.width * 0.028)}px system-ui, sans-serif`;
  ctx.fillText(titulo || 'AtmosMap', margen, Math.round(altoCabecera * 0.55));
  if (subtitulo) {
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = `${Math.round(cv.width * 0.014)}px system-ui, sans-serif`;
    ctx.fillText(subtitulo, margen, Math.round(altoCabecera * 0.82));
  }
  ctx.drawImage(cv, 0, altoCabecera);
  return out;
}

export async function exportarMapaPNG(elemento, nombre = 'mapa', titulo = '') {
  const cv = await mapaComoCanvas(elemento);
  const final = titulo ? lienzoConTitulo(cv, titulo, 'AtmosMap · Monitoreo de contaminación del aire') : cv;
  descargar(final.toDataURL('image/png'), `${nombre}-${sello()}.png`);
}

export async function exportarMapaPDF(elemento, titulo, subtitulo = '') {
  const cv = await mapaComoCanvas(elemento);
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  encabezado(pdf, titulo || 'Mapa de contaminación', subtitulo, 297);
  const ancho = 277;
  const alto = Math.min(168, (ancho * cv.height) / cv.width);
  pdf.addImage(cv.toDataURL('image/png'), 'PNG', 10, 28, ancho, alto);
  pie(pdf, 297);
  pdf.save(`mapa-${sello()}.pdf`);
}

export async function exportar3DPNG(dataUrl, titulo = 'Modelo 3D del terreno') {
  const img = await cargarImagen(dataUrl);
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  cv.getContext('2d').drawImage(img, 0, 0);
  const final = lienzoConTitulo(cv, titulo, 'AtmosMap · Terreno 3D y capas de contaminación');
  descargar(final.toDataURL('image/png'), `terreno3d-${sello()}.png`);
}

function cargarImagen(src) {
  return new Promise((resolver, rechazar) => {
    const img = new Image();
    img.onload = () => resolver(img);
    img.onerror = () => rechazar(new Error('No se pudo generar la imagen.'));
    img.src = src;
  });
}

function encabezado(pdf, titulo, subtitulo, ancho = 210) {
  pdf.setFillColor(15, 76, 72);
  pdf.rect(0, 0, ancho, 20, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text(titulo, 10, 12.5, { maxWidth: ancho - 20 });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(220, 240, 238);
  if (subtitulo) pdf.text(subtitulo, 10, 17.2, { maxWidth: ancho - 20 });
  pdf.setTextColor(30, 38, 42);
}

function pie(pdf, ancho = 210) {
  const total = pdf.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(120, 130, 135);
    pdf.text('AtmosMap · Sistema de Monitoreo de Contaminación del Aire', 10, 290);
    pdf.text(`Página ${i} de ${total}`, ancho - 10, 290, { align: 'right' });
  }
}

function recortar(txt, max) {
  const s = String(txt ?? '');
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
}

function tabla(pdf, y, cabecera, filas, anchos, opciones = {}) {
  const x0 = opciones.x ?? 10;
  const altoFila = 6;
  const dibujarCabecera = () => {
    if (y > 276) { pdf.addPage(); y = 26; }
    pdf.setFillColor(232, 240, 239);
    pdf.rect(x0, y - 4.6, anchos.reduce((a, b) => a + b, 0), altoFila, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(24, 55, 52);
    let x = x0 + 1.5;
    cabecera.forEach((c, i) => {
      pdf.text(recortar(c, Math.floor(anchos[i] / 2.1)), x, y);
      x += anchos[i];
    });
    y += altoFila;
    pdf.setTextColor(30, 38, 42);
  };

  dibujarCabecera();
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.3);
  filas.forEach((fila, idx) => {
    if (y > 276) {
      pdf.addPage();
      y = 26;
      dibujarCabecera();
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.3);
    }
    if (idx % 2 === 1) {
      pdf.setFillColor(247, 249, 249);
      pdf.rect(x0, y - 4.6, anchos.reduce((a, b) => a + b, 0), altoFila, 'F');
    }
    let x = x0 + 1.5;
    fila.forEach((c, i) => {
      pdf.text(recortar(c, Math.max(6, Math.floor(anchos[i] / 2.0))), x, y);
      x += anchos[i];
    });
    y += altoFila;
  });
  return y;
}

function tarjetasEstadisticas(pdf, y, stats, unidad) {
  const items = [
    ['Máximo', stats ? `${fmtNumero(stats.max, 2)} ${unidad}` : '—'],
    ['Mínimo', stats ? `${fmtNumero(stats.min, 2)} ${unidad}` : '—'],
    ['Promedio', stats ? `${fmtNumero(stats.prom, 2)} ${unidad}` : '—'],
    ['Estaciones', stats ? String(stats.n) : '0'],
  ];
  const ancho = 45;
  items.forEach(([etiqueta, valor], i) => {
    const x = 10 + i * 47;
    pdf.setFillColor(240, 246, 245);
    pdf.roundedRect(x, y, ancho, 15, 2, 2, 'F');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(90, 105, 105);
    pdf.text(etiqueta, x + 3, y + 5.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(20, 60, 56);
    pdf.text(valor, x + 3, y + 12);
  });
  pdf.setTextColor(30, 38, 42);
  return y + 21;
}

function graficaBarras(cont, filas) {
  const cv = document.createElement('canvas');
  cv.width = 1000;
  cv.height = 320;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  if (!filas.length) {
    ctx.fillStyle = '#778';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText('Sin datos para graficar', 40, 160);
    return cv;
  }
  const m = { l: 64, r: 24, t: 30, b: 68 };
  const w = cv.width - m.l - m.r;
  const h = cv.height - m.t - m.b;
  const max = Math.max(...filas.map((f) => f.valor), 1);
  const min = Math.min(...filas.map((f) => f.valor), 0);
  const rango = Math.max(1e-6, max - Math.min(0, min));
  const yDe = (v) => m.t + h - ((v - Math.min(0, min)) / rango) * h;

  ctx.strokeStyle = '#dce5e4';
  ctx.lineWidth = 1;
  ctx.font = '14px system-ui, sans-serif';
  ctx.fillStyle = '#6b7b7a';
  for (let i = 0; i <= 4; i++) {
    const val = Math.min(0, min) + (rango * i) / 4;
    const y = yDe(val);
    ctx.beginPath();
    ctx.moveTo(m.l, y);
    ctx.lineTo(cv.width - m.r, y);
    ctx.stroke();
    ctx.fillText(fmtNumero(val, 0), 12, y + 5);
  }

  const paso = w / filas.length;
  const ancho = Math.max(8, paso * 0.58);
  filas.forEach((f, i) => {
    const x = m.l + i * paso + (paso - ancho) / 2;
    const y = yDe(f.valor);
    const nivel = nivelInfo(cont, f.valor);
    ctx.fillStyle = rgb(nivel.color);
    ctx.fillRect(x, y, ancho, m.t + h - y);
    ctx.fillStyle = '#334';
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(f.codigo || f.nombre, x + ancho / 2, cv.height - 38);
    ctx.fillStyle = '#1d2b2a';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(fmtNumero(f.valor, 1), x + ancho / 2, y - 6);
    ctx.textAlign = 'left';
  });
  ctx.fillStyle = '#445';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText(`${cont} · ${UNIDADES[normalizarContaminante(cont)] || ''}`, m.l, 20);
  return cv;
}

function graficaLinea(cont, historial) {
  const filas = (historial || [])
    .filter((h) => normalizarContaminante(h.contaminante) === normalizarContaminante(cont))
    .map((h) => ({ t: new Date(h.fecha).getTime(), v: Number(h.valor) }))
    .filter((h) => Number.isFinite(h.t) && Number.isFinite(h.v))
    .sort((a, b) => a.t - b.t);
  const cv = document.createElement('canvas');
  cv.width = 1000;
  cv.height = 300;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  if (filas.length < 2) {
    ctx.fillStyle = '#778';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText('Sin historial suficiente para graficar', 40, 150);
    return cv;
  }
  const m = { l: 64, r: 24, t: 26, b: 46 };
  const w = cv.width - m.l - m.r;
  const h = cv.height - m.t - m.b;
  const min = Math.min(...filas.map((f) => f.v));
  const max = Math.max(...filas.map((f) => f.v));
  const rango = Math.max(1e-6, max - min);
  const minT = filas[0].t;
  const maxT = filas[filas.length - 1].t;
  const xDe = (t) => m.l + ((t - minT) / Math.max(1, maxT - minT)) * w;
  const yDe = (v) => m.t + h - ((v - min) / rango) * h;

  ctx.strokeStyle = '#dce5e4';
  ctx.lineWidth = 1;
  ctx.font = '14px system-ui, sans-serif';
  ctx.fillStyle = '#6b7b7a';
  for (let i = 0; i <= 4; i++) {
    const val = min + (rango * i) / 4;
    const y = yDe(val);
    ctx.beginPath();
    ctx.moveTo(m.l, y);
    ctx.lineTo(cv.width - m.r, y);
    ctx.stroke();
    ctx.fillText(fmtNumero(val, 0), 12, y + 5);
  }

  ctx.strokeStyle = rgb(NIVELES[2].color);
  ctx.lineWidth = 3;
  ctx.beginPath();
  filas.forEach((f, i) => {
    const x = xDe(f.t);
    const y = yDe(f.v);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = rgb(NIVELES[2].color);
  for (const f of filas) {
    ctx.beginPath();
    ctx.arc(xDe(f.t), yDe(f.v), 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#445';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText(`${cont} · evolución reciente`, m.l, 18);
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(new Date(maxT).toLocaleString('es-MX'), cv.width - m.r, cv.height - 16);
  ctx.textAlign = 'left';
  ctx.fillText(new Date(minT).toLocaleString('es-MX'), m.l, cv.height - 16);
  return cv;
}

export function reportePorContaminante(cont, fecha, estaciones, valores, opciones = {}) {
  const c = normalizarContaminante(cont);
  const unidad = opciones.unidad || UNIDADES[c] || '';
  const filas = (estaciones || [])
    .map((e) => ({ e, valor: Number(valores?.[e.id]) }))
    .filter((f) => Number.isFinite(f.valor))
    .sort((a, b) => b.valor - a.valor);
  const stats = estadisticas(valores);

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  encabezado(pdf, `Reporte de ${c}`, `Fecha de consulta: ${fechaBonita(fecha)} · Fuente: ${opciones.fuente || 'demostración'}`);

  let y = 28;
  if (opciones.mapaDataUrl) {
    try {
      const img = opciones.mapaDataUrl;
      const props = pdf.getImageProperties(img);
      const w = 190;
      const h = Math.min(86, (w * props.height) / props.width);
      pdf.addImage(img, 'PNG', 10, y, w, h);
      y += h + 6;
    } catch { /* si el mapa no se pudo capturar se omite */ }
  }

  y = tarjetasEstadisticas(pdf, y, stats, unidad);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(90, 105, 105);
  pdf.text(`Método de interpolación: ${opciones.metodo || '—'} · Umbral crítico: ${opciones.umbral != null ? fmtNumero(opciones.umbral, 2) : '—'} ${unidad}`, 10, y);
  pdf.setTextColor(30, 38, 42);
  y += 6;

  if (filas.length) {
    const grafica = graficaBarras(c, filas.map(({ e, valor }) => ({ codigo: e.codigo, nombre: e.nombre, valor })));
    pdf.addImage(grafica.toDataURL('image/png'), 'PNG', 10, y, 190, 61);
    y += 67;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Mediciones reales por estación', 10, y);
  y += 5;
  y = tabla(
    pdf,
    y,
    ['Estación', 'Código', 'Valor', 'Nivel', 'Tipo'],
    filas.map(({ e, valor }) => [
      e.nombre,
      e.codigo,
      `${fmtNumero(valor, 2)} ${unidad}`,
      nivelInfo(c, valor).nombre,
      'Medido',
    ]),
    [70, 30, 36, 30, 24],
  );

  y += 6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(100, 112, 112);
  pdf.text('La superficie coloreada del mapa corresponde a valores estimados por interpolación; la tabla lista mediciones reales.', 10, y, { maxWidth: 190 });
  pie(pdf);
  return { pdf, nombre: `reporte-${c}-${sello()}.pdf` };
}

export function reportePorEstacion(est, historial, opciones = {}) {
  const c = normalizarContaminante(opciones.cont || 'PM2.5');
  const unidadC = UNIDADES[c] || '';
  const filas = (historial || []).filter((h) => h && h.fecha && Number.isFinite(Number(h.valor)));
  const por = {};
  for (const h of filas) {
    const cc = normalizarContaminante(h.contaminante);
    (por[cc] ??= []).push(Number(h.valor));
  }
  const resumen = Object.entries(por).map(([cc, vals]) => {
    const s = estadisticas(Object.fromEntries(vals.map((v, i) => [i, v])));
    return [cc, String(s.n), fmtNumero(s.max, 2), fmtNumero(s.min, 2), fmtNumero(s.prom, 2), UNIDADES[cc] || ''];
  });

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  encabezado(pdf, `Reporte de estación ${est.codigo}`, `${est.nombre} · Fuente: ${opciones.fuente || 'demostración'}`);

  let y = 27;
  pdf.setFillColor(240, 246, 245);
  pdf.roundedRect(10, y, 190, 24, 2, 2, 'F');
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(70, 88, 88);
  pdf.text(`Código: ${est.codigo}`, 14, y + 6);
  pdf.text(`Ubicación: ${est.ubicacion || '—'}`, 14, y + 11.5);
  pdf.text(`Latitud: ${fmtNumero(est.lat, 6)}   Longitud: ${fmtNumero(est.lon, 6)}`, 14, y + 17);
  pdf.text(`Elevación: ${fmtNumero(est.elevacion, 1)} m s.n.m.`, 120, y + 6);
  pdf.text(`Estado: ${est.activa === false ? 'Inactiva' : 'Activa'}`, 120, y + 11.5);
  pdf.text(`Contaminante del reporte: ${c}`, 120, y + 17);
  pdf.setTextColor(30, 38, 42);
  y += 31;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Resumen por contaminante', 10, y);
  y += 5;
  y = tabla(
    pdf,
    y,
    ['Contaminante', 'N', 'Máx', 'Mín', 'Promedio', 'Unidad'],
    resumen,
    [40, 16, 34, 34, 36, 30],
  );

  if (filas.length) {
    y += 8;
    const grafica = graficaLinea(c, filas);
    pdf.addImage(grafica.toDataURL('image/png'), 'PNG', 10, y, 190, 57);
    y += 63;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Últimos registros', 10, y);
  y += 5;
  const ultimos = [...filas]
    .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
    .slice(0, 32)
    .map((h) => [
      fechaBonita(h.fecha),
      normalizarContaminante(h.contaminante),
      `${fmtNumero(h.valor, 2)} ${UNIDADES[normalizarContaminante(h.contaminante)] || h.unidad || ''}`,
    ]);
  y = tabla(pdf, y, ['Fecha y hora', 'Contaminante', 'Valor'], ultimos, [78, 46, 56]);

  const meteo = (opciones.meteorologia || [])
    .filter((m) => m && m.fecha)
    .slice(0, 24);
  if (meteo.length) {
    y += 8;
    if (y > 244) { pdf.addPage(); y = 26; }
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.text('Meteorología reciente', 10, y);
    y += 5;
    const filasMeteo = meteo.map((m) => [
      fechaBonita(m.fecha),
      m.temperatura == null ? '—' : `${fmtNumero(m.temperatura, 1)}`,
      m.viento == null ? '—' : `${fmtNumero(m.viento, 1)} ${m.unidadViento || 'm/s'}`,
      m.direccion == null ? '—' : String(m.direccion),
    ]);
    tabla(
      pdf,
      y,
      ['Fecha y hora', 'Temp. (°C)', 'Viento', 'Dirección'],
      filasMeteo,
      [72, 34, 48, 36],
    );
  }

  pie(pdf);
  return { pdf, nombre: `reporte-estacion-${est.codigo}-${sello()}.pdf` };
}

export function reporteZonasCriticas(cont, fecha, datos, opciones = {}) {
  const c = normalizarContaminante(cont);
  const unidad = opciones.unidad || UNIDADES[c] || '';
  const ranking = datos?.ranking_estaciones || [];
  const puntos = datos?.puntos_criticos || [];
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  encabezado(pdf, `Zonas críticas de ${c}`, `Fecha: ${fechaBonita(fecha)} · Fuente: ${opciones.fuente || 'demostración'}`);
  let y = 27;
  y = tarjetasEstadisticas(pdf, y, datos?.estadisticas, unidad);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Ranking de estaciones', 10, y);
  y += 5;
  y = tabla(
    pdf,
    y,
    ['Estación', 'Código', 'Promedio', 'Máximo', 'Nivel'],
    ranking.map((r) => [r.nombre, r.codigo, `${fmtNumero(r.promedio, 2)} ${unidad}`, `${fmtNumero(r.maximo, 2)} ${unidad}`, r.nivel_alerta || '—']),
    [70, 30, 36, 34, 20],
  );

  y += 8;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text(`Puntos críticos (${puntos.length})`, 10, y);
  y += 5;
  tabla(
    pdf,
    y,
    ['Referencia', 'Latitud', 'Longitud', 'Valor', 'Nivel'],
    puntos.map((p) => [p.referencia || 'Superficie', fmtNumero(p.latitud, 5), fmtNumero(p.longitud, 5), `${fmtNumero(p.valor, 2)} ${unidad}`, p.nivel_alerta || 'CRÍTICO']),
    [56, 34, 34, 40, 26],
  );
  pie(pdf);
  return { pdf, nombre: `zonas-criticas-${c}-${sello()}.pdf` };
}
