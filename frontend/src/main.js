import './style.css';
import {
  API_BASE, apiConfigurada, ApiError, haySesion, usuarioGuardado,
  login, logout, getMe, getTodasEstaciones, getPuntosGeograficos, getZonas,
  getUmbrales, getDEMs, getMediciones, getInterpolacion, getZonasCriticas,
  getHistorialEstacion, getHistorialDetallado, cargarDEMDelServidor, subirDEM,
  cambiarPassword,
} from './api.js';
import { idwGrid, gridACanvas, calorACanvas, gridEstadisticas } from './interpolation.js';
import { parseDEMArchivo, demoDEM, estacionesFueraDelDEM } from './terrain.js';
import { Mapa } from './map.js';
import { Viewer3D } from './viewer3d.js';
import {
  dibujarLeyenda, setUmbralesDesdeApi, UMBRALES, UNIDADES,
  normalizarContaminante, fmtNumero, estadisticas, nivelInfo, cssColor,
} from './colors.js';
import {
  DEMO_ESTACIONES, DEMO_PUNTOS, DEMO_ZONAS, DEMO_UMBRALES,
  medicionesDemo, zonasCriticasDemo, historialDemo, bboxDe,
} from './demo.js';
import * as rep from './report.js';
import { initGestion } from './gestion.js';
import { escaparHtml } from './html.js';
import { dibujarHistorial } from './analytics.js';

const $ = (id) => document.getElementById(id);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// El usuario de consulta solo ve mapas, indicadores y reportes.
const ROLES_GESTION = ['administrador', 'tecnico_ambiental', 'analista_ambiental'];

const st = {
  fuente: 'demo',       // intención: api | demo
  origen: 'demo',       // datos mostrados en el último refresco: api | demo
  usuario: usuarioGuardado(),
  estaciones: [],
  puntos: [],
  zonas: [],
  umbrales: [],
  dems: [],
  valores: {},
  grid: null,
  metaInterp: null,
  zonasCriticas: null,
  cvInterp: null,
  cvCalor: null,
  metodoReal: '—',
  bbox: null,
  dem: null,
  demFuente: 'ejemplo',
  avisoDEM: '',
  peticion: 0,
  iniciado: false,
};

const mapa = new Mapa($('map'));
const visor = new Viewer3D($('threeBox'));
let gestion = null;

// ---------- Utilidades de interfaz ----------
function setEstado(texto, tipo = '') {
  const el = $('estado');
  el.textContent = texto;
  el.className = `estado${tipo ? ` ${tipo}` : ''}`;
}

function setModo(texto, tipo = '') {
  const el = $('modo');
  el.textContent = texto;
  el.className = `modo${tipo ? ` ${tipo}` : ''}`;
}

function setCargando(activo) {
  $('cargando').classList.toggle('oculto', !activo);
}

function setSinDatos(activo) {
  $('sinDatos').classList.toggle('oculto', !activo);
}

function botonCargando(btn, activo, texto) {
  if (!btn) return;
  if (activo) {
    btn.dataset.texto = btn.textContent;
    btn.textContent = texto || 'Procesando…';
    btn.disabled = true;
  } else {
    btn.textContent = btn.dataset.texto || btn.textContent;
    btn.disabled = false;
  }
}

function fechaInput(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fechaBonita(f) {
  const d = new Date(f);
  return Number.isFinite(d.getTime()) ? d.toLocaleString('es-MX') : String(f || '—');
}

function contActual() {
  return normalizarContaminante($('contaminante').value);
}

function fuenteTexto() {
  return st.origen === 'api' ? 'API' : 'demo';
}

function tituloReporte() {
  return `Contaminación por ${contActual()} — ${fechaBonita($('fecha').value)}`;
}

function subtituloReporte() {
  return `${fuenteTexto()} · ${st.metodoReal} · ${st.estaciones.length} estaciones`;
}

// ---------- Selectores ----------
function poblarEstaciones() {
  const prev = $('selEstacion').value;
  $('selEstacion').innerHTML = st.estaciones.length
    ? st.estaciones.map((e) => `<option value="${escaparHtml(e.id)}">${escaparHtml(e.codigo)} · ${escaparHtml(e.nombre)}</option>`).join('')
    : '<option value="">Sin estaciones</option>';
  if ([...$('selEstacion').options].some((o) => o.value === prev)) $('selEstacion').value = prev;
}

function poblarDEMs() {
  const prev = $('demServidor').value;
  $('demServidor').innerHTML = [
    '<option value="">— Terreno de ejemplo —</option>',
    ...st.dems.map((d) => `<option value="${escaparHtml(d.id)}">${escaparHtml(d.nombre)}${d.resolucion_metros ? ` · ${fmtNumero(d.resolucion_metros, 0)} m` : ''}</option>`),
  ].join('');
  $('demServidor').disabled = !st.dems.length;
  if ([...$('demServidor').options].some((o) => o.value === prev)) $('demServidor').value = prev;
}

function aplicarUmbrales() {
  if (st.umbrales?.length) setUmbralesDesdeApi(st.umbrales);
  dibujarLeyenda($('leyenda'), contActual(), { unidad: UNIDADES[contActual()] });
}

function actualizarStats() {
  const c = contActual();
  const u = UNIDADES[c] || '';
  const s = estadisticas(st.valores);
  if (!s) {
    $('stats').innerHTML = '<div class="stat"><span>Datos</span><b>Sin datos</b></div>';
    return;
  }
  $('stats').innerHTML = `
    <div class="stat"><span>Máximo</span><b>${fmtNumero(s.max, 1)}</b><small>${u}</small></div>
    <div class="stat"><span>Promedio</span><b>${fmtNumero(s.prom, 1)}</b><small>${u}</small></div>
    <div class="stat"><span>Mínimo</span><b>${fmtNumero(s.min, 1)}</b><small>${u}</small></div>
    <div class="stat"><span>Estaciones</span><b>${s.n}</b></div>`;
}

function actualizarVistaInfo() {
  $('vistaInfo').textContent = `${fuenteTexto()} · ${contActual()} · ${st.metodoReal} · ${fechaBonita($('fecha').value)}`;
}

// Ranking y tarjetas de zonas críticas en pantalla (RF-07.5, RF-07.6).
function actualizarRanking() {
  const c = contActual();
  const u = UNIDADES[c] || '';
  const datos = st.zonasCriticas;
  const s = datos?.estadisticas;
  const max = Number(s?.maximo ?? s?.max);
  const prom = Number(s?.promedio ?? s?.prom);
  const min = Number(s?.minimo ?? s?.min);
  if (s && [max, prom, min].every(Number.isFinite)) {
    $('rankingStats').innerHTML = `
      <div class="stat-mini"><span>Máx</span><b>${fmtNumero(max, 1)}</b><small>${u}</small></div>
      <div class="stat-mini"><span>Prom</span><b>${fmtNumero(prom, 1)}</b><small>${u}</small></div>
      <div class="stat-mini"><span>Mín</span><b>${fmtNumero(min, 1)}</b><small>${u}</small></div>`;
  } else {
    $('rankingStats').innerHTML = '<p class="ayuda">Sin datos para esta fecha.</p>';
  }

  const ranking = Array.isArray(datos?.ranking_estaciones) ? datos.ranking_estaciones : [];
  if (!ranking.length) {
    $('rankingLista').innerHTML = '<p class="ayuda">Sin estaciones con mediciones.</p>';
    return;
  }
  $('rankingLista').innerHTML = ranking.slice(0, 8).map((r, i) => {
    const nivel = nivelInfo(c, r.promedio);
    return `<div class="ranking-item">
      <span class="ranking-puesto">${i + 1}</span>
      <div class="ranking-datos">
        <strong>${escaparHtml(r.codigo || '')}</strong>
        <small>${escaparHtml(r.nombre || '')}</small>
      </div>
      <span class="ranking-valor" style="color:${cssColor(nivel.color)}">${fmtNumero(r.promedio, 1)} <small>${u}</small></span>
    </div>`;
  }).join('');
}

function actualizarUIAPI() {
  const chip = $('apiEstado');
  const loginForm = $('loginForm');
  const sesionInfo = $('sesionInfo');
  const conexion = $('conexion');
  const ayuda = $('apiAyuda');

  if (!apiConfigurada) {
    chip.textContent = 'demo';
    chip.className = 'chip';
    loginForm.classList.add('oculto');
    sesionInfo.classList.add('oculto');
    $('btnGestion').classList.add('oculto');
    conexion.open = false;
    ayuda.textContent = 'Define VITE_API_URL para conectar la API. Sin ella se usan datos de demostración.';
    setModo('Modo demostración: la API no está configurada (VITE_API_URL).', '');
    return;
  }

  const conectado = Boolean(st.usuario && haySesion() && st.fuente === 'api');
  if (conectado) {
    chip.textContent = 'API';
    chip.className = 'chip ok';
    loginForm.classList.add('oculto');
    sesionInfo.classList.remove('oculto');
    $('btnGestion').classList.toggle('oculto', !ROLES_GESTION.includes(st.usuario?.rol));
    const u = st.usuario || {};
    $('usuarioInfo').textContent = `${u.nombre_completo || u.email || 'Sesión activa'}${u.rol ? ` · ${u.rol}` : ''}`;
    ayuda.textContent = `Conectado a ${API_BASE}`;
    conexion.open = false;
    setModo(
      st.origen === 'api'
        ? 'Conectado a la API · datos en vivo.'
        : 'API conectada · mostrando datos de demostración por un error de consulta.',
      st.origen === 'api' ? 'api' : 'warn',
    );
  } else {
    chip.textContent = st.usuario && haySesion() ? 'demo' : 'sin sesión';
    chip.className = `chip ${st.usuario && haySesion() ? '' : 'warn'}`;
    loginForm.classList.remove('oculto');
    sesionInfo.classList.toggle('oculto', !(st.usuario && haySesion()));
    $('btnGestion').classList.add('oculto');
    if (st.usuario && haySesion()) {
      const u = st.usuario || {};
      $('usuarioInfo').textContent = `${u.nombre_completo || u.email || 'Sesión activa'} · vista demo`;
    }
    ayuda.textContent = `API: ${API_BASE}`;
    conexion.open = true;
    setModo('Vista de demostración · inicia sesión para consultar la API.', 'warn');
  }
  gestion?.aplicarPermisos();
}

// ---------- Capas ----------
function aplicarCapas() {
  const c = contActual();
  const bbox = st.grid?.bbox || st.bbox;
  mapa.setInterpolado(st.cvInterp, bbox, $('capaInterp').checked);
  mapa.setCalor(st.cvCalor, bbox, $('capaCalor').checked);
  mapa.setPuntos(st.puntos, $('capaPuntos').checked);
  mapa.setZonas(st.zonas, $('capaZonas').checked);
  mapa.setEstaciones(st.estaciones, c, st.valores);
  mapa.setCriticos(st.zonasCriticas?.puntos_criticos || [], $('capaCriticos').checked, c);
  if (visor.dem) visor.setSuperficie($('capaInterp').checked ? st.cvInterp : null);
}

// ---------- Terreno ----------
async function usarDEM(dem, textura = null, fuente = 'local') {
  st.dem = dem;
  st.demFuente = fuente;
  visor.setTerreno(dem, textura);

  const fuera = estacionesFueraDelDEM(dem, st.estaciones);
  st.avisoDEM = fuera.length
    ? `${fuera.length} estación(es) quedan fuera del DEM`
    : '';

  const c = contActual();
  const cv = st.grid ? gridACanvas(st.grid, c) : null;
  visor.setSuperficie($('capaInterp').checked ? cv : null);
  visor.setEstaciones(st.estaciones, c, st.valores);
}

function usarTerrenoDemo() {
  st.dem = demoDEM(st.bbox, { rows: 128, cols: 128 });
  st.demFuente = 'ejemplo';
  st.avisoDEM = '';
  visor.setTerreno(st.dem);
  const c = contActual();
  const cv = st.grid ? gridACanvas(st.grid, c) : null;
  visor.setSuperficie($('capaInterp').checked ? cv : null);
  visor.setEstaciones(st.estaciones, c, st.valores);
}

// ---------- Carga de datos ----------
async function cargarDemo() {
  st.fuente = 'demo';
  st.origen = 'demo';
  st.usuario = null;
  st.estaciones = DEMO_ESTACIONES;
  st.puntos = DEMO_PUNTOS;
  st.zonas = DEMO_ZONAS;
  st.umbrales = DEMO_UMBRALES;
  st.dems = [];
  st.bbox = bboxDe(st.estaciones);
  st.metaInterp = null;
  st.metodoReal = 'IDW local';
  aplicarUmbrales();
  poblarEstaciones();
  poblarDEMs();
  mapa.ajustar(st.bbox);
  usarTerrenoDemo();
  await refrescar();
}

async function cargarAPI() {
  st.fuente = 'api';
  const resultados = await Promise.allSettled([
    getTodasEstaciones(),
    getPuntosGeograficos(),
    getZonas(),
    getUmbrales(),
    getDEMs(),
  ]);
  const estaciones = resultados[0].status === 'fulfilled' ? resultados[0].value : [];
  if (!estaciones.length) {
    const motivo = resultados[0].status === 'rejected' ? resultados[0].reason?.message : 'la API no devolvió estaciones activas';
    throw new ApiError(`No se pudieron cargar estaciones: ${motivo}`, 0);
  }
  st.estaciones = estaciones;
  st.puntos = resultados[1].status === 'fulfilled' ? resultados[1].value : [];
  st.zonas = resultados[2].status === 'fulfilled' ? resultados[2].value : [];
  st.umbrales = resultados[3].status === 'fulfilled' ? resultados[3].value : [];
  st.dems = resultados[4].status === 'fulfilled' ? resultados[4].value : [];
  st.bbox = bboxDe(st.estaciones);
  st.metaInterp = null;
  st.metodoReal = '—';

  aplicarUmbrales();
  poblarEstaciones();
  poblarDEMs();
  mapa.ajustar(st.bbox);

  const avisos = [];
  if (resultados[1].status === 'rejected') avisos.push('puntos geográficos');
  if (resultados[2].status === 'rejected') avisos.push('zonas');
  if (resultados[3].status === 'rejected') avisos.push('umbrales');
  if (resultados[4].status === 'rejected') avisos.push('DEM');

  if (st.dems.length) {
    try {
      const { dem, textura } = await cargarDEMDelServidor(st.dems[0]);
      await usarDEM(dem, textura, `servidor: ${dem.nombre}`);
      $('demServidor').value = String(st.dems[0].id);
    } catch (e) {
      usarTerrenoDemo();
      avisos.push(`DEM del servidor: ${e.message}`);
    }
  } else {
    usarTerrenoDemo();
  }

  await refrescar();
  if (avisos.length) {
    setEstado(`${$('estado').textContent} · Sin ${avisos.join(', ')}.`, 'warn');
  }
}

async function refrescar() {
  const c = contActual();
  const metodo = $('metodo').value;
  const fecha = $('fecha').value;
  if (!fecha) {
    setEstado('Selecciona una fecha y hora para consultar.', 'warn');
    return;
  }

  const token = ++st.peticion;
  setCargando(true);
  setEstado('Cargando datos…');

  try {
    let valores = {};
    let grid = null;
    let meta = null;
    let critico = null;
    let aviso = '';
    let origen = st.fuente;

    if (st.fuente === 'api' && haySesion()) {
      try {
        const [mediciones, interp, zonasCriticas] = await Promise.all([
          getMediciones(c, fecha),
          getInterpolacion(c, metodo, fecha, st.bbox).catch((e) => {
            aviso = `Interpolación API: ${e.message}`;
            return null;
          }),
          getZonasCriticas(c, fecha).catch((e) => {
            aviso = aviso || `Zonas críticas API: ${e.message}`;
            return null;
          }),
        ]);
        if (token !== st.peticion) return;
        valores = Object.fromEntries(
          mediciones
            .filter((m) => Number.isFinite(Number(m.valor)))
            .map((m) => [String(m.estacion_id), Number(m.valor)]),
        );
        if (!mediciones.length && interp?.meta?.mediciones_reales?.length) {
          valores = Object.fromEntries(
            interp.meta.mediciones_reales
              .filter((m) => Number.isFinite(Number(m.valor)))
              .map((m) => [String(m.estacion_id), Number(m.valor)]),
          );
        }
        if (interp?.grid) {
          grid = interp.grid;
          meta = interp.meta;
        }
        critico = zonasCriticas;
      } catch (e) {
        if (token !== st.peticion) return;
        origen = 'demo';
        aviso = `API: ${e.message}`;
        valores = Object.fromEntries(
          medicionesDemo(c, fecha, st.estaciones).map((m) => [m.estacion_id, m.valor]),
        );
      }
    } else {
      valores = Object.fromEntries(
        medicionesDemo(c, fecha, st.estaciones).map((m) => [m.estacion_id, m.valor]),
      );
    }

    if (token !== st.peticion) return;

    // Umbrales que trae la propia interpolación (si existen).
    if (meta?.umbrales) {
      setUmbralesDesdeApi([{ contaminante: c, ...meta.umbrales }]);
    }

    if (!grid) {
      const puntos = st.estaciones
        .filter((e) => Number.isFinite(Number(valores[e.id])))
        .map((e) => ({ lat: e.lat, lon: e.lon, valor: valores[e.id] }));
      grid = idwGrid(puntos, st.bbox, 110, 110);
      if (!grid) aviso = aviso || 'No hay estaciones con datos para interpolar.';
    }

    if (!critico) {
      critico = zonasCriticasDemo(c, st.estaciones, valores);
    }

    const umbralCritico = Number(critico?.umbral ?? (UMBRALES[c] || [0, 0, 0])[2]);
    st.valores = valores;
    st.grid = grid;
    st.metaInterp = meta;
    st.zonasCriticas = { ...critico, umbral: umbralCritico };
    st.cvInterp = grid ? gridACanvas(grid, c) : null;
    st.cvCalor = grid ? calorACanvas(grid, umbralCritico) : null;
    st.metodoReal = meta?.metodo || (grid ? 'IDW local' : '—');
    st.origen = origen;

    aplicarUmbrales();
    aplicarCapas();
    visor.setEstaciones(st.estaciones, c, valores);
    actualizarStats();
    actualizarRanking();
    actualizarVistaInfo();

    const hayDatos = Object.values(valores).some(Number.isFinite);
    setSinDatos(!hayDatos);

    const n = Object.values(valores).filter(Number.isFinite).length;
    const origenTxt = origen === 'api' ? 'API' : 'demo';
    let msg = hayDatos
      ? `Listo · ${n} estaciones · ${origenTxt} · ${st.metodoReal}`
      : `Sin mediciones para ${fechaBonita(fecha)}. Prueba otra hora.`;
    if (st.avisoDEM) msg += ` · ${st.avisoDEM}`;
    setEstado(aviso ? `${msg}. ${aviso}` : msg, aviso ? 'warn' : hayDatos ? 'ok' : 'warn');
    if (st.fuente === 'api') actualizarUIAPI();
  } catch (e) {
    if (token !== st.peticion) return;
    setEstado(`Error: ${e.message}`, 'error');
    setSinDatos(true);
    st.cvInterp = null;
    st.cvCalor = null;
    aplicarCapas();
  } finally {
    if (token === st.peticion) setCargando(false);
  }
}

// ---------- Autenticación ----------
async function entrar() {
  const email = $('email').value.trim();
  const password = $('password').value;
  const msg = $('loginMsg');
  msg.textContent = '';
  msg.classList.remove('error');
  if (!email || !password) {
    msg.textContent = 'Escribe el correo y la contraseña.';
    msg.classList.add('error');
    return;
  }
  const btn = $('btnLogin');
  botonCargando(btn, true, 'Entrando…');
  try {
    st.usuario = await login(email, password);
    st.fuente = 'api';
    $('password').value = '';
    actualizarUIAPI();
    setEstado('Sesión iniciada. Cargando datos de la API…', 'ok');
    await cargarAPI();
  } catch (e) {
    msg.textContent = e.message;
    msg.classList.add('error');
    setEstado(`No se pudo iniciar sesión: ${e.message}`, 'error');
  } finally {
    botonCargando(btn, false);
  }
}

async function salir() {
  await logout();
  gestion?.cerrar();
  st.usuario = null;
  st.origen = 'demo';
  st.metodoReal = 'IDW local';
  await cargarDemo();
  actualizarUIAPI();
  setEstado('Sesión cerrada. Vista de demostración.', 'warn');
}

// ---------- Recargas tras cambios de gestión ----------
async function recargarEstaciones() {
  st.estaciones = await getTodasEstaciones();
  st.bbox = bboxDe(st.estaciones);
  poblarEstaciones();
  mapa.ajustar(st.bbox);
  aplicarCapas();
  actualizarStats();
  actualizarVistaInfo();
  return st.estaciones;
}

async function recargarZonas() {
  st.zonas = await getZonas();
  mapa.setZonas(st.zonas, $('capaZonas').checked);
  return st.zonas;
}

async function recargarPuntos() {
  st.puntos = await getPuntosGeograficos();
  mapa.setPuntos(st.puntos, $('capaPuntos').checked);
  return st.puntos;
}

async function recargarUmbrales() {
  st.umbrales = await getUmbrales();
  aplicarUmbrales();
  await refrescar();
  return st.umbrales;
}

// ---------- Exportaciones ----------
const conEstado = (fn, exito = 'Descarga lista.') => async () => {
  try {
    setEstado('Generando archivo…');
    await fn();
    setEstado(exito, 'ok');
  } catch (e) {
    setEstado(`Error al exportar: ${e.message}`, 'error');
  }
};

async function capturarMapa() {
  mostrar('2d');
  await esperar(320);
  const cv = await rep.mapaComoCanvas($('map'));
  return cv.toDataURL('image/png');
}

async function historialDe(est) {
  if (st.fuente === 'api' && haySesion()) {
    try {
      const data = await getHistorialDetallado(est);
      if (data.filas.length) return { filas: data.filas, meteorologia: data.meteorologia, fuente: 'API' };
    } catch { /* se usa el historial de demostración */ }
  }
  return { filas: historialDemo(est), meteorologia: [], fuente: 'demo' };
}

// ---------- Historial de estación en pantalla (RF-03.8) ----------
let historialActual = null;

async function abrirHistorial() {
  const est = st.estaciones.find((e) => String(e.id) === $('selEstacion').value);
  if (!est) {
    setEstado('Selecciona una estación para ver su historial.', 'warn');
    return;
  }
  const btn = $('btnHistorial');
  botonCargando(btn, true, 'Cargando…');
  try {
    const { filas, meteorologia, fuente } = await historialDe(est);
    historialActual = { est, filas, meteorologia, fuente };
    const cont = contActual();
    const unidad = UNIDADES[cont] || '';
    $('historialTitulo').textContent = `Historial · ${est.codigo}`;
    $('historialSub').textContent = `${est.nombre} · ${fuente} · ${filas.length} registro(s) · ${meteorologia.length} observación(es) meteorológica(s)`;

    const res = dibujarHistorial($('historialCanvas'), filas, { contaminante: cont, unidad });
    $('historialResumen').innerHTML = res.n
      ? `<div class="stat-mini"><span>Máx</span><b>${fmtNumero(res.max, 1)}</b><small>${unidad}</small></div>
         <div class="stat-mini"><span>Prom</span><b>${fmtNumero(res.prom, 1)}</b><small>${unidad}</small></div>
         <div class="stat-mini"><span>Mín</span><b>${fmtNumero(res.min, 1)}</b><small>${unidad}</small></div>
         <div class="stat-mini"><span>Registros</span><b>${res.n}</b></div>`
      : '<p class="ayuda">Sin historial para el contaminante seleccionado.</p>';

    const objetivo = normalizarContaminante(cont);
    const recientes = filas
      .filter((f) => normalizarContaminante(f.contaminante) === objetivo)
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
      .slice(0, 40);
    $('historialTabla').innerHTML = recientes.length
      ? `<table class="tabla">
          <thead><tr><th>Fecha y hora</th><th>Contaminante</th><th>Valor</th></tr></thead>
          <tbody>${recientes.map((f) => `<tr>
            <td>${escaparHtml(fechaBonita(f.fecha))}</td>
            <td>${escaparHtml(normalizarContaminante(f.contaminante))}</td>
            <td>${fmtNumero(f.valor, 3)} ${escaparHtml(UNIDADES[normalizarContaminante(f.contaminante)] || f.unidad || '')}</td>
          </tr>`).join('')}</tbody></table>`
      : '<p class="ayuda">Sin registros recientes.</p>';
    $('historial').classList.remove('oculto');
    setEstado(`Historial de ${est.codigo} cargado.`, 'ok');
  } catch (e) {
    setEstado(`No se pudo cargar el historial: ${e.message}`, 'error');
  } finally {
    botonCargando(btn, false);
  }
}

function cerrarHistorial() {
  $('historial').classList.add('oculto');
}

// ---------- Vista previa de reportes (RF-09) ----------
let reportePendiente = null;
let pdfUrlActual = null;

function abrirVistaPrevia(doc) {
  if (!doc?.pdf) return;
  reportePendiente = doc;
  if (pdfUrlActual) URL.revokeObjectURL(pdfUrlActual);
  pdfUrlActual = rep.urlPDF(doc.pdf);
  $('pdfTitulo').textContent = `Vista previa · ${doc.nombre}`;
  $('pdfFrame').src = pdfUrlActual;
  $('pdfPreview').classList.remove('oculto');
}

function cerrarVistaPrevia() {
  $('pdfPreview').classList.add('oculto');
  $('pdfFrame').removeAttribute('src');
  if (pdfUrlActual) {
    URL.revokeObjectURL(pdfUrlActual);
    pdfUrlActual = null;
  }
  reportePendiente = null;
}

function descargarReportePendiente() {
  if (!reportePendiente) return;
  rep.descargarPDF(reportePendiente.pdf, reportePendiente.nombre);
  setEstado(`Descargado ${reportePendiente.nombre}.`, 'ok');
  cerrarVistaPrevia();
}

// ---------- Eventos ----------
['contaminante', 'metodo', 'fecha'].forEach((id) => {
  $(id).addEventListener('change', () => refrescar());
});
$('btnActualizar').addEventListener('click', () => refrescar());

['capaInterp', 'capaCalor', 'capaPuntos', 'capaZonas', 'capaCriticos'].forEach((id) => {
  $(id).addEventListener('change', () => aplicarCapas());
});

$('exag').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  $('exagVal').textContent = `${v.toFixed(1)}×`;
  visor.setExageracion(v);
});

$('btnResetCam').addEventListener('click', () => {
  mostrar('3d');
  visor.resetCamara();
});

$('btnLogin').addEventListener('click', entrar);
$('password').addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); });
$('btnDemo').addEventListener('click', () => { if (haySesion()) salir(); else { st.fuente = 'demo'; cargarDemo().then(actualizarUIAPI); } });
$('btnLogout').addEventListener('click', salir);

// Cambio de contraseña del usuario autenticado (RF-10.2).
$('btnCambiarPass').addEventListener('click', async () => {
  const actual = $('passActual').value;
  const nueva = $('passNueva').value;
  const msg = $('passMsg');
  msg.textContent = '';
  if (!actual) { msg.textContent = 'Escribe tu contraseña actual.'; return; }
  if (nueva.length < 8) { msg.textContent = 'La nueva contraseña debe tener al menos 8 caracteres.'; return; }
  if (nueva === actual) { msg.textContent = 'La nueva contraseña debe ser distinta a la actual.'; return; }
  const btn = $('btnCambiarPass');
  botonCargando(btn, true, 'Actualizando…');
  try {
    await cambiarPassword(actual, nueva);
    $('passActual').value = '';
    $('passNueva').value = '';
    msg.textContent = 'Contraseña actualizada correctamente.';
    setEstado('Contraseña actualizada.', 'ok');
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    botonCargando(btn, false);
  }
});

$('demFile').addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0];
  if (!f) return;
  setCargando(true);
  setEstado(`Leyendo ${f.name}…`);
  try {
    const dem = await parseDEMArchivo(f, st.bbox);
    await usarDEM(dem, null, `archivo: ${f.name}`);
    $('demServidor').value = '';
    const extra = dem.aviso ? ` · ${dem.aviso}` : '';
    setEstado(`DEM importado: ${dem.cols}×${dem.rows} · ${fmtNumero(dem.min, 0)}–${fmtNumero(dem.max, 0)} m${extra}${st.avisoDEM ? ` · ${st.avisoDEM}` : ''}`, dem.aviso ? 'warn' : 'ok');
    mostrar('3d');
  } catch (e) {
    setEstado(`No se pudo importar el DEM: ${e.message}`, 'error');
  } finally {
    setCargando(false);
    ev.target.value = '';
  }
});

$('demServidor').addEventListener('change', async () => {
  const id = $('demServidor').value;
  if (!id) {
    usarTerrenoDemo();
    setEstado('Terreno de ejemplo restaurado.', 'ok');
    return;
  }
  const dem = st.dems.find((d) => String(d.id) === id);
  if (!dem) return;
  setCargando(true);
  setEstado(`Cargando ${dem.nombre}…`);
  try {
    const { dem: modelo, textura } = await cargarDEMDelServidor(dem);
    await usarDEM(modelo, textura, `servidor: ${modelo.nombre}`);
    setEstado(`DEM ${modelo.nombre}: ${modelo.cols}×${modelo.rows}${st.avisoDEM ? ` · ${st.avisoDEM}` : ''}`, st.avisoDEM ? 'warn' : 'ok');
  } catch (e) {
    setEstado(`No se pudo cargar el DEM: ${e.message}`, 'error');
    $('demServidor').value = '';
  } finally {
    setCargando(false);
  }
});

$('btnSubirDEM').addEventListener('click', async () => {
  const f = $('demFileServidor').files?.[0];
  if (!f) {
    setEstado('Selecciona un archivo DEM (.asc o .tif) para subir.', 'warn');
    return;
  }
  const btn = $('btnSubirDEM');
  botonCargando(btn, true, 'Subiendo…');
  setEstado(`Subiendo ${f.name} al servidor…`);
  try {
    const res = await subirDEM(f, { nombre: f.name });
    st.dems = await getDEMs();
    poblarDEMs();
    const id = res?.id ?? st.dems.find((d) => d.nombre === (res?.nombre || f.name))?.id;
    if (id != null && [...$('demServidor').options].some((o) => o.value === String(id))) {
      $('demServidor').value = String(id);
      $('demServidor').dispatchEvent(new Event('change'));
    }
    $('demFileServidor').value = '';
    setEstado(`DEM subido: ${res?.nombre || f.name}.`, 'ok');
  } catch (e) {
    setEstado(`No se pudo subir el DEM: ${e.message}`, 'error');
  } finally {
    botonCargando(btn, false);
  }
});

const mostrar = (cual) => {
  const es2d = cual === '2d';
  $('vista2d').classList.toggle('oculta', !es2d);
  $('vista3d').classList.toggle('oculta', es2d);
  $('tab2d').setAttribute('aria-selected', String(es2d));
  $('tab3d').setAttribute('aria-selected', String(!es2d));
  if (es2d) {
    mapa.invalidar();
    visor.pausar();
  } else {
    visor.resize();
    visor.reanudar();
  }
};

// ---------- Gestión de datos (RBAC) ----------
gestion = initGestion({
  estado: st,
  mapa,
  mostrar,
  setEstado,
  fechaInput,
  fechaBonita,
  refrescar,
  recargarEstaciones,
  recargarZonas,
  recargarPuntos,
  recargarUmbrales,
});
$('btnGestion').addEventListener('click', () => gestion.abrir());

$('tab2d').addEventListener('click', () => mostrar('2d'));
$('tab3d').addEventListener('click', () => mostrar('3d'));

$('btnPng').addEventListener('click', conEstado(async () => {
  mostrar('2d');
  await esperar(320);
  await rep.exportarMapaPNG($('map'), 'mapa', tituloReporte());
}));

$('btnMapaPdf').addEventListener('click', conEstado(async () => {
  mostrar('2d');
  await esperar(320);
  await rep.exportarMapaPDF($('map'), tituloReporte(), subtituloReporte());
}));

$('btn3dPng').addEventListener('click', conEstado(async () => {
  mostrar('3d');
  await esperar(320);
  await rep.exportar3DPNG(visor.png(), tituloReporte());
}));

$('btnRepCont').addEventListener('click', conEstado(async () => {
  const mapaDataUrl = await capturarMapa().catch(() => null);
  const c = contActual();
  abrirVistaPrevia(rep.reportePorContaminante(c, $('fecha').value, st.estaciones, st.valores, {
    mapaDataUrl,
    fuente: fuenteTexto(),
    metodo: st.metodoReal,
    unidad: UNIDADES[c],
    umbral: (UMBRALES[c] || [])[2],
  }));
}, 'Vista previa lista.'));

$('btnRepZonas').addEventListener('click', conEstado(async () => {
  const c = contActual();
  const datos = st.zonasCriticas || zonasCriticasDemo(c, st.estaciones, st.valores);
  abrirVistaPrevia(rep.reporteZonasCriticas(c, $('fecha').value, datos, {
    fuente: fuenteTexto(),
    unidad: UNIDADES[c],
  }));
}, 'Vista previa lista.'));

$('btnRepEst').addEventListener('click', conEstado(async () => {
  const est = st.estaciones.find((e) => String(e.id) === $('selEstacion').value);
  if (!est) throw new Error('Selecciona una estación.');
  const { filas, meteorologia, fuente } = await historialDe(est);
  if (!filas.length) throw new Error('La estación no tiene historial disponible.');
  abrirVistaPrevia(rep.reportePorEstacion(est, filas, { fuente, cont: contActual(), meteorologia }));
}, 'Vista previa lista.'));

// Historial interactivo de la estación (RF-03.8).
$('btnHistorial').addEventListener('click', abrirHistorial);
$('btnCerrarHistorial').addEventListener('click', cerrarHistorial);
$('historial').addEventListener('click', (ev) => { if (ev.target === $('historial')) cerrarHistorial(); });
$('btnHistorialPdf').addEventListener('click', conEstado(async () => {
  if (!historialActual) throw new Error('Abre primero el historial de una estación.');
  const { est, filas, meteorologia, fuente } = historialActual;
  abrirVistaPrevia(rep.reportePorEstacion(est, filas, { fuente, cont: contActual(), meteorologia }));
}, 'Vista previa lista.'));

// Vista previa y descarga de reportes (RF-09).
$('btnCerrarPdf').addEventListener('click', cerrarVistaPrevia);
$('pdfPreview').addEventListener('click', (ev) => { if (ev.target === $('pdfPreview')) cerrarVistaPrevia(); });
$('btnPdfDescargar').addEventListener('click', descargarReportePendiente);
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (!$('pdfPreview').classList.contains('oculto')) cerrarVistaPrevia();
  else if (!$('historial').classList.contains('oculto')) cerrarHistorial();
});

window.addEventListener('atmosmap:sesion-expirada', () => {
  st.usuario = null;
  gestion?.cerrar();
  st.fuente = 'demo';
  actualizarUIAPI();
  setEstado('La sesión expiró. Se muestran datos de demostración; vuelve a iniciar sesión.', 'warn');
  cargarDemo().then(actualizarUIAPI).catch((e) => setEstado(`Error: ${e.message}`, 'error'));
});

// ---------- Arranque ----------
async function iniciar() {
  const ahora = new Date();
  ahora.setMinutes(0, 0, 0);
  $('fecha').value = fechaInput(ahora);
  $('exagVal').textContent = `${Number($('exag').value).toFixed(1)}×`;
  dibujarLeyenda($('leyenda'), contActual(), { unidad: UNIDADES[contActual()] });
  actualizarStats();
  actualizarUIAPI();

  if (apiConfigurada && haySesion()) {
    try {
      st.usuario = await getMe();
      st.fuente = 'api';
      actualizarUIAPI();
      setEstado('Conectado a la API. Cargando catálogos…', 'ok');
      await cargarAPI();
      st.iniciado = true;
      return;
    } catch (e) {
      setEstado(`No se pudo validar la sesión: ${e.message}. Se muestra la demo.`, 'warn');
    }
  }

  await cargarDemo();
  actualizarUIAPI();
  if (apiConfigurada && !haySesion()) {
    setEstado('Vista de demostración. Inicia sesión para consultar la API.', 'warn');
  }
  st.iniciado = true;
}

iniciar().catch((e) => {
  console.error(e);
  setEstado(`Error al iniciar: ${e.message}`, 'error');
  setCargando(false);
});
