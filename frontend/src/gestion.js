// Gestión de datos de AtmosMap: estaciones, mediciones, zonas, analítica y
// usuarios/umbrales. Todo se adapta al rol del JWT (RBAC de CONTRATOS_API.md).
import {
  haySesion, getTodasEstaciones, getZonas, crearEstacion, actualizarEstacion,
  cambiarEstadoEstacion, crearMedicion, importarMediciones, crearZona,
  actualizarZona, eliminarZona, getUsuarios, crearUsuario, actualizarUsuario,
  desactivarUsuario, getUmbrales, actualizarUmbral, compararTemporal,
  correlacionMeteo, getInterpolacion,
} from './api.js';
import { UNIDADES, normalizarContaminante, unidadBackend, fmtNumero } from './colors.js';
import { dibujarSerie, dibujarDispersion } from './analytics.js';

const ROLES = ['administrador', 'tecnico_ambiental', 'analista_ambiental', 'usuario_consulta'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const hoyISO = () => new Date().toISOString().slice(0, 10);
const haceDiasISO = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const inicioDia = (d) => new Date(`${d}T00:00:00`).toISOString();
const finDia = (d) => new Date(`${d}T23:59:59`).toISOString();

export function initGestion(ctx) {
  const { estado, mapa, mostrar, setEstado } = ctx;
  const $ = (id) => document.getElementById(id);

  const modal = $('gestion');
  const barra = $('dibujoBar');
  const btnTerminar = $('btnDibujoTerminar');
  const textoDibujo = $('dibujoTexto');

  let tabActiva = null;
  let estacionesTodas = [];
  let editEst = null;
  let editUsr = null;
  let zonaEdit = null;
  let zonaDibujo = null;
  let zonasCache = [];
  let cargado = { estaciones: false, mediciones: false, zonas: false, usuarios: false, umbrales: false };

  const rol = () => estado.usuario?.rol || '';
  const permite = (...roles) => roles.includes(rol());
  const conSesion = () => Boolean(estado.usuario && haySesion());

  const unidadDe = (cont) => UNIDADES[normalizarContaminante(cont)] || '';

  // ---------- Permisos / pestañas ----------
  function aplicarPermisos() {
    const r = rol();
    document.querySelectorAll('#gestion [data-roles]').forEach((el) => {
      const roles = String(el.dataset.roles || '').split(',').map((s) => s.trim());
      el.classList.toggle('oculto', !roles.includes(r));
    });
    const puedeEditarDEM = conSesion() && permite('administrador', 'analista_ambiental');
    $('demSubida')?.classList.toggle('oculto', !puedeEditarDEM);
    $('gestionRol').textContent = conSesion()
      ? `Sesión: ${estado.usuario?.nombre_completo || estado.usuario?.email || '—'} · rol: ${r || '—'}`
      : 'Inicia sesión para gestionar datos.';

    if (r && tabActiva) {
      const tab = document.querySelector(`#gestion .modal-tabs [data-panel="${tabActiva}"]`);
      if (tab?.classList.contains('oculto')) {
        const primero = [...document.querySelectorAll('#gestion .modal-tabs [data-panel]')]
          .find((b) => !b.classList.contains('oculto'));
        if (primero) setTab(primero.dataset.panel);
      }
    }
  }

  function setTab(tab) {
    tabActiva = tab;
    document.querySelectorAll('#gestion .modal-tabs [data-panel]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.panel === tab));
    });
    document.querySelectorAll('#gestion .modal-panel').forEach((p) => {
      p.classList.toggle('oculto', p.dataset.panel !== tab);
    });
    cargarTab(tab).catch((e) => setEstado(`Error en gestión: ${e.message}`, 'error'));
  }

  async function abrir(tab) {
    if (!conSesion()) {
      setEstado('Inicia sesión con la API para abrir la gestión de datos.', 'warn');
      return;
    }
    modal.classList.remove('oculto');
    aplicarPermisos();
    const visibles = [...document.querySelectorAll('#gestion .modal-tabs [data-panel]')]
      .filter((b) => !b.classList.contains('oculto'));
    if (!visibles.length) return;
    const elegida = tab && visibles.some((b) => b.dataset.panel === tab)
      ? tab : (visibles.some((b) => b.dataset.panel === tabActiva) ? tabActiva : visibles[0].dataset.panel);
    setTab(elegida);
  }

  function cerrar() {
    if (mapa.modoZona) cancelarDibujo();
    modal.classList.add('oculto');
  }

  async function cargarTab(tab) {
    if (tab === 'estaciones') await cargarEstaciones();
    else if (tab === 'mediciones') await cargarMediciones();
    else if (tab === 'zonas') await cargarZonas();
    else if (tab === 'usuarios') { await cargarUsuarios(); await cargarUmbrales(); }
    else if (tab === 'analitica') prepararAnalitica();
  }

  // ---------- Utilidades de listas ----------
  function opcionesEstaciones(select, { todas = false } = {}) {
    const lista = (todas ? estacionesTodas : estacionesTodas.filter((e) => e.activa))
      .map((e) => `<option value="${esc(e.id)}">${esc(e.codigo)} · ${esc(e.nombre)}${e.activa ? '' : ' (inactiva)'}</option>`)
      .join('');
    select.innerHTML = `<option value="">${todas ? 'Selecciona una estación' : 'Todas las estaciones'}</option>${lista}`;
  }

  function opcionesZonas(select, extra = 'Sin zona') {
    const lista = (zonasCache.length ? zonasCache : estado.zonas || [])
      .map((z) => `<option value="${esc(z.id)}">${esc(z.nombre)}</option>`).join('');
    select.innerHTML = `<option value="">${esc(extra)}</option>${lista}`;
  }

  // ---------- Estaciones ----------
  async function cargarEstaciones(recargar = true) {
    try {
      if (recargar || !estacionesTodas.length) estacionesTodas = await getTodasEstaciones();
      if (!zonasCache.length) zonasCache = await getZonas();
      opcionesZonas($('estZona'));
      renderEstaciones();
      conectarListaEstaciones();
    } catch (e) {
      $('estMsg').textContent = e.message;
    }
  }

  function renderEstaciones() {
    if (!estacionesTodas.length) {
      $('estLista').innerHTML = '<p class="ayuda">No hay estaciones registradas.</p>';
      return;
    }
    $('estLista').innerHTML = estacionesTodas.map((e) => `
      <div class="item-gestion${e.activa ? '' : ' inactiva'}">
        <div>
          <strong>${esc(e.codigo)} · ${esc(e.nombre)}</strong>
          <small>${esc(e.ubicacion || 'Sin ubicación')} · ${fmtNumero(e.lat, 4)}, ${fmtNumero(e.lon, 4)} · ${fmtNumero(e.elevacion, 0)} m</small>
          <span class="chip-mini ${e.activa ? 'ok' : 'off'}">${e.activa ? 'Activa' : 'Inactiva'}</span>
        </div>
        <div class="fila-acciones">
          <button class="btn mini" type="button" data-accion="editar" data-id="${esc(e.id)}">Editar</button>
          <button class="btn mini" type="button" data-accion="estado" data-id="${esc(e.id)}">${e.activa ? 'Desactivar' : 'Activar'}</button>
        </div>
      </div>`).join('');
  }

  function conectarListaEstaciones() {
    const lista = $('estLista');
    if (lista.dataset.listo) return;
    lista.dataset.listo = '1';
    lista.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const id = btn.dataset.id;
      const est = estacionesTodas.find((e) => String(e.id) === id);
      if (!est) return;
      if (btn.dataset.accion === 'editar') {
        editEst = est;
        $('estFormTitulo').textContent = `Editar ${est.codigo}`;
        $('estCodigo').value = est.codigo || '';
        $('estNombre').value = est.nombre || '';
        $('estDescripcion').value = est.descripcion || '';
        $('estUbicacion').value = est.ubicacion || '';
        $('estLat').value = est.lat;
        $('estLon').value = est.lon;
        $('estElev').value = est.elevacion;
        $('estZona').value = est.zona_id || '';
        $('estMsg').textContent = '';
      } else if (btn.dataset.accion === 'estado') {
        if (!confirm(`¿${est.activa ? 'Desactivar' : 'Activar'} la estación ${est.codigo}?`)) return;
        try {
          await cambiarEstadoEstacion(est.id, !est.activa, est.activa ? 'Desactivada desde AtmosMap' : 'Activada desde AtmosMap');
          await cargarEstaciones();
          if (typeof ctx.recargarEstaciones === 'function') await ctx.recargarEstaciones();
          setEstado(`Estación ${est.codigo} ${est.activa ? 'desactivada' : 'activada'}.`, 'ok');
        } catch (e) {
          $('estMsg').textContent = e.message;
        }
      }
    });
  }

  function limpiarEstacion() {
    editEst = null;
    $('estFormTitulo').textContent = 'Nueva estación';
    ['estCodigo', 'estNombre', 'estDescripcion', 'estUbicacion', 'estLat', 'estLon', 'estElev'].forEach((id) => { $(id).value = ''; });
    $('estZona').value = '';
    $('estMsg').textContent = '';
  }

  async function guardarEstacion() {
    const codigo = $('estCodigo').value.trim();
    const nombre = $('estNombre').value.trim();
    const lat = Number($('estLat').value);
    const lon = Number($('estLon').value);
    const elev = Number($('estElev').value);
    $('estMsg').textContent = '';
    if (codigo.length < 2) return ($('estMsg').textContent = 'El código debe tener al menos 2 caracteres.');
    if (nombre.length < 2) return ($('estMsg').textContent = 'El nombre debe tener al menos 2 caracteres.');
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return ($('estMsg').textContent = 'Latitud inválida (entre -90 y 90).');
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) return ($('estMsg').textContent = 'Longitud inválida (entre -180 y 180).');
    if (!Number.isFinite(elev) || elev < -500 || elev > 9000) return ($('estMsg').textContent = 'Elevación inválida (entre -500 y 9000 m).');

    const payload = {
      codigo,
      nombre,
      descripcion: $('estDescripcion').value.trim() || null,
      ubicacion_texto: $('estUbicacion').value.trim() || null,
      latitud: lat,
      longitud: lon,
      elevacion_msnm: elev,
      zona_id: $('estZona').value || null,
    };

    const btn = $('btnEstGuardar');
    btn.disabled = true;
    const editando = Boolean(editEst);
    try {
      if (editando) await actualizarEstacion(editEst.id, payload);
      else await crearEstacion(payload);
      limpiarEstacion();
      await cargarEstaciones();
      if (typeof ctx.recargarEstaciones === 'function') await ctx.recargarEstaciones();
      $('estMsg').textContent = editando ? 'Estación actualizada.' : 'Estación creada.';
      setEstado('Catálogo de estaciones actualizado.', 'ok');
    } catch (e) {
      $('estMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Mediciones ----------
  async function cargarMediciones() {
    if (!estacionesTodas.length) estacionesTodas = await getTodasEstaciones();
    opcionesEstaciones($('medEstacion'), { todas: true });
    if (!$('medFecha').value) $('medFecha').value = ctx.fechaInput(new Date());
    actualizarUnidadMedicion();
  }

  function actualizarUnidadMedicion() {
    $('medUnidad').value = unidadBackend($('medContaminante').value);
  }

  async function guardarMedicion() {
    const estacion_id = $('medEstacion').value;
    const valor = Number($('medValor').value);
    const fecha = $('medFecha').value;
    $('medMsg').textContent = '';
    if (!estacion_id) return ($('medMsg').textContent = 'Selecciona una estación.');
    if (!Number.isFinite(valor) || valor < 0) return ($('medMsg').textContent = 'El valor debe ser un número mayor o igual a 0.');
    if (!fecha) return ($('medMsg').textContent = 'Selecciona la fecha y hora.');

    const cont = normalizarContaminante($('medContaminante').value);
    const btn = $('btnMedGuardar');
    btn.disabled = true;
    try {
      await crearMedicion({
        estacion_id,
        fecha_hora: new Date(fecha).toISOString(),
        contaminante: cont,
        valor,
        unidad: unidadBackend(cont),
      });
      $('medValor').value = '';
      $('medMsg').textContent = 'Medición registrada correctamente.';
      setEstado(`Medición de ${cont} registrada.`, 'ok');
      if (typeof ctx.refrescar === 'function') await ctx.refrescar();
    } catch (e) {
      $('medMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function importarArchivoMediciones() {
    const file = $('medArchivo').files?.[0];
    $('medImportMsg').textContent = '';
    $('medImportDetalle').innerHTML = '';
    if (!file) return ($('medImportMsg').textContent = 'Selecciona un archivo CSV o Excel.');
    const btn = $('btnMedImportar');
    btn.disabled = true;
    btn.textContent = 'Importando…';
    try {
      const res = await importarMediciones(file);
      const insertados = Number(res?.insertados || 0);
      const errores = Array.isArray(res?.errores) ? res.errores : [];
      $('medImportMsg').textContent = `Importación terminada: ${insertados} registro(s), ${errores.length} error(es).`;
      if (errores.length) {
        $('medImportDetalle').innerHTML = `<strong>Primeros errores:</strong><ul>${errores.slice(0, 12)
          .map((e) => `<li>Fila ${esc(e.fila)}: ${esc(e.motivo)}</li>`).join('')}</ul>`;
      }
      $('medArchivo').value = '';
      setEstado(`Importación: ${insertados} mediciones insertadas.`, errores.length ? 'warn' : 'ok');
      if (typeof ctx.refrescar === 'function') await ctx.refrescar();
    } catch (e) {
      $('medImportMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Importar archivo';
    }
  }

  // ---------- Zonas ----------
  async function cargarZonas() {
    try {
      zonasCache = await getZonas();
      opcionesZonas($('zonaSel'), 'Nueva zona');
      opcionesZonas($('estZona'));
      renderZonas();
      conectarListaZonas();
    } catch (e) {
      $('zonaMsg').textContent = e.message;
    }
  }

  function renderZonas() {
    if (!zonasCache.length) {
      $('zonaLista').innerHTML = '<p class="ayuda">No hay zonas registradas.</p>';
      return;
    }
    $('zonaLista').innerHTML = zonasCache.map((z) => `
      <div class="item-gestion">
        <div>
          <strong>${esc(z.nombre)}</strong>
          <small>${esc(z.descripcion || 'Zona de estudio')}${z.area_km2 != null ? ` · ${fmtNumero(z.area_km2, 1)} km²` : ''}</small>
        </div>
        <div class="fila-acciones">
          <button class="btn mini" type="button" data-accion="zona-editar" data-id="${esc(z.id)}">Editar</button>
          <button class="btn mini" type="button" data-accion="zona-dibujar" data-id="${esc(z.id)}">Redibujar</button>
        </div>
      </div>`).join('');
  }

  function conectarListaZonas() {
    const lista = $('zonaLista');
    if (lista.dataset.listo) return;
    lista.dataset.listo = '1';
    lista.addEventListener('click', (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const z = zonasCache.find((x) => String(x.id) === btn.dataset.id);
      if (!z) return;
      seleccionarZona(z);
      if (btn.dataset.accion === 'zona-dibujar') dibujarZona();
    });
  }

  function seleccionarZona(z) {
    zonaEdit = z || null;
    zonaDibujo = null;
    $('zonaSel').value = z ? String(z.id) : '';
    $('zonaNombre').value = z?.nombre || '';
    $('zonaDescripcion').value = z?.descripcion || '';
    $('btnZonaGuardar').disabled = !z;
    $('btnZonaEliminar').disabled = !z;
    $('zonaMsg').textContent = '';
  }

  function dibujarZona() {
    if (!conSesion()) {
      $('zonaMsg').textContent = 'Inicia sesión para dibujar zonas.';
      return;
    }
    const geojson = zonaEdit?.poligono_geojson || null;
    modal.classList.add('oculto');
    barra.classList.remove('oculto');
    btnTerminar.disabled = true;
    textoDibujo.textContent = geojson
      ? 'Arrastra los vértices para editar y pulsa Terminar.'
      : 'Haz clic en el mapa para agregar vértices.';
    mostrar('2d');
    mapa.iniciarZona(geojson, (_gj, n) => {
      textoDibujo.textContent = n === 0
        ? 'Haz clic en el mapa para agregar el primer vértice.'
        : `${n} vértice(s) · clic para agregar · arrastra para mover · clic derecho para borrar`;
      btnTerminar.disabled = n < 3;
    });
  }

  function terminarDibujo() {
    const gj = mapa.terminarZona();
    if (!gj) {
      textoDibujo.textContent = 'Necesitas al menos 3 vértices.';
      return;
    }
    zonaDibujo = gj;
    barra.classList.add('oculto');
    modal.classList.remove('oculto');
    setTab('zonas');
    $('btnZonaGuardar').disabled = false;
    $('zonaMsg').textContent = 'Polígono listo. Revisa el nombre y pulsa Guardar.';
  }

  function cancelarDibujo() {
    mapa.cancelarZona();
    zonaDibujo = null;
    barra.classList.add('oculto');
    modal.classList.remove('oculto');
    setTab('zonas');
    $('zonaMsg').textContent = 'Dibujo cancelado.';
  }

  async function guardarZona() {
    const nombre = $('zonaNombre').value.trim();
    const descripcion = $('zonaDescripcion').value.trim() || null;
    $('zonaMsg').textContent = '';
    if (!nombre) return ($('zonaMsg').textContent = 'Escribe un nombre para la zona.');

    const geojson = zonaDibujo || zonaEdit?.poligono_geojson || null;
    const anillo = (() => {
      let g = geojson;
      if (typeof g === 'string') { try { g = JSON.parse(g); } catch { return []; } }
      const coords = g?.coordinates || g?.features?.[0]?.geometry?.coordinates;
      return Array.isArray(coords?.[0]) ? coords[0] : [];
    })();
    if (!zonaEdit || zonaDibujo) {
      if (anillo.length < 4) return ($('zonaMsg').textContent = 'Dibuja la zona en el mapa (mínimo 3 vértices).');
    }

    const btn = $('btnZonaGuardar');
    btn.disabled = true;
    try {
      if (zonaEdit) {
        const payload = { nombre, descripcion };
        if (zonaDibujo) payload.poligono_geojson = zonaDibujo;
        await actualizarZona(zonaEdit.id, payload);
      } else {
        await crearZona({ nombre, descripcion, poligono_geojson: zonaDibujo });
      }
      mapa.cancelarZona();
      zonaDibujo = null;
      if (typeof ctx.recargarZonas === 'function') zonasCache = await ctx.recargarZonas();
      else zonasCache = await getZonas();
      seleccionarZona(null);
      renderZonas();
      opcionesZonas($('zonaSel'), 'Nueva zona');
      opcionesZonas($('estZona'));
      $('zonaMsg').textContent = 'Zona guardada correctamente.';
      setEstado('Zona de estudio actualizada en el mapa.', 'ok');
    } catch (e) {
      $('zonaMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function borrarZona() {
    if (!zonaEdit) return;
    if (!confirm(`¿Eliminar la zona "${zonaEdit.nombre}"? Esta acción no se puede deshacer.`)) return;
    try {
      await eliminarZona(zonaEdit.id);
      mapa.cancelarZona();
      if (typeof ctx.recargarZonas === 'function') zonasCache = await ctx.recargarZonas();
      else zonasCache = await getZonas();
      seleccionarZona(null);
      renderZonas();
      opcionesZonas($('zonaSel'), 'Nueva zona');
      $('zonaMsg').textContent = 'Zona eliminada.';
      setEstado('Zona eliminada.', 'warn');
    } catch (e) {
      $('zonaMsg').textContent = e.message;
    }
  }

  // ---------- Analítica ----------
  function prepararAnalitica() {
    if (!estacionesTodas.length) {
      getTodasEstaciones().then((lista) => {
        estacionesTodas = lista;
        opcionesEstaciones($('cmpEstacion'));
        opcionesEstaciones($('corEstacion'));
      }).catch(() => {});
    } else {
      opcionesEstaciones($('cmpEstacion'));
      opcionesEstaciones($('corEstacion'));
    }
    if (!$('cmpInicio').value) $('cmpInicio').value = haceDiasISO(6);
    if (!$('cmpFin').value) $('cmpFin').value = hoyISO();
    if (!$('corInicio').value) $('corInicio').value = haceDiasISO(6);
    if (!$('corFin').value) $('corFin').value = hoyISO();
  }

  async function comparar() {
    const inicio = $('cmpInicio').value;
    const fin = $('cmpFin').value;
    $('cmpMsg').textContent = '';
    $('cmpVariacion').innerHTML = '';
    if (!inicio || !fin) return ($('cmpMsg').textContent = 'Selecciona el periodo.');
    if (inicio > fin) return ($('cmpMsg').textContent = 'La fecha inicial no puede ser posterior a la final.');
    const cont = normalizarContaminante($('cmpContaminante').value);
    const canvas = $('cmpCanvas');
    try {
      const data = await compararTemporal({
        contaminante: cont,
        fechaInicio: inicioDia(inicio),
        fechaFin: finDia(fin),
        granularidad: $('cmpGranularidad').value,
        estacionId: $('cmpEstacion').value || undefined,
      });
      const series = Array.isArray(data?.series) ? data.series : [];
      dibujarSerie(canvas, series, { unidad: data?.unidad || unidadDe(cont) });
      const v = Number(data?.variacion_porcentual);
      $('cmpVariacion').innerHTML = Number.isFinite(v)
        ? `<span class="${v > 0 ? 'sube' : v < 0 ? 'baja' : ''}">${v > 0 ? '+' : ''}${fmtNumero(v, 1)}%</span> <small>de variación entre el primer y el último periodo</small>`
        : '<small>Sin variación calculable.</small>';
      $('cmpMsg').textContent = `${series.length} periodo(s) · ${data?.granularidad || ''} · ${data?.unidad || ''}`;
    } catch (e) {
      $('cmpMsg').textContent = e.message;
      dibujarSerie(canvas, [], {});
    }
  }

  async function correlacion() {
    const inicio = $('corInicio').value;
    const fin = $('corFin').value;
    $('corMsg').textContent = '';
    if (!inicio || !fin) return ($('corMsg').textContent = 'Selecciona el periodo.');
    if (inicio > fin) return ($('corMsg').textContent = 'La fecha inicial no puede ser posterior a la final.');
    const cont = normalizarContaminante($('corContaminante').value);
    try {
      const filas = await correlacionMeteo({
        contaminante: cont,
        estacionId: $('corEstacion').value || undefined,
        fechaInicio: inicioDia(inicio),
        fechaFin: finDia(fin),
      });
      const res = dibujarDispersion($('corCanvas'), filas, { unidad: unidadDe(cont) });
      if (res.r == null) {
        $('corMsg').textContent = `${res.n} registro(s) alineados; no hay suficientes pares para calcular r.`;
      } else {
        const fuerza = Math.abs(res.r) >= 0.7 ? 'fuerte' : Math.abs(res.r) >= 0.4 ? 'moderada' : 'débil';
        const sentido = res.r >= 0 ? 'positiva' : 'negativa';
        $('corMsg').textContent = `${res.n} registro(s) · r = ${fmtNumero(res.r, 3)} (correlación ${fuerza} ${sentido}) · eje X: ${res.xLabel}`;
      }
    } catch (e) {
      $('corMsg').textContent = e.message;
      dibujarDispersion($('corCanvas'), [], {});
    }
  }

  // ---------- Usuarios ----------
  async function cargarUsuarios() {
    try {
      const usuarios = await getUsuarios();
      renderUsuarios(usuarios);
      conectarListaUsuarios();
    } catch (e) {
      $('usrMsg').textContent = e.message;
    }
  }

  function renderUsuarios(usuarios) {
    if (!usuarios.length) {
      $('usrLista').innerHTML = '<p class="ayuda">No hay usuarios.</p>';
      return;
    }
    $('usrLista').innerHTML = usuarios.map((u) => `
      <div class="item-gestion${u.activo ? '' : ' inactiva'}">
        <div>
          <strong>${esc(u.nombre_completo)}</strong>
          <small>${esc(u.email)} · ${esc(u.rol)}</small>
          <span class="chip-mini ${u.activo ? 'ok' : 'off'}">${u.activo ? 'Activo' : 'Inactivo'}</span>
        </div>
        <div class="fila-acciones">
          <button class="btn mini" type="button" data-accion="usr-editar" data-id="${esc(u.id)}">Editar</button>
          <button class="btn mini" type="button" data-accion="usr-baja" data-id="${esc(u.id)}" ${u.activo ? '' : 'disabled'}>Desactivar</button>
        </div>
      </div>`).join('');
    $('usrLista').dataset.cache = JSON.stringify(usuarios);
  }

  function conectarListaUsuarios() {
    const lista = $('usrLista');
    if (lista.dataset.listo) return;
    lista.dataset.listo = '1';
    lista.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const usuarios = JSON.parse(lista.dataset.cache || '[]');
      const u = usuarios.find((x) => String(x.id) === btn.dataset.id);
      if (!u) return;
      if (btn.dataset.accion === 'usr-editar') {
        editUsr = u;
        $('usrFormTitulo').textContent = `Editar ${u.email}`;
        $('usrNombre').value = u.nombre_completo || '';
        $('usrEmail').value = u.email || '';
        $('usrPassword').value = '';
        $('usrPassword').placeholder = 'Dejar vacío para no cambiar';
        $('usrRol').value = u.rol || 'usuario_consulta';
        $('usrMsg').textContent = '';
      } else if (btn.dataset.accion === 'usr-baja') {
        if (!confirm(`¿Desactivar la cuenta ${u.email}?`)) return;
        try {
          await desactivarUsuario(u.id);
          await cargarUsuarios();
          $('usrMsg').textContent = 'Usuario desactivado.';
        } catch (e) {
          $('usrMsg').textContent = e.message;
        }
      }
    });
  }

  function limpiarUsuario() {
    editUsr = null;
    $('usrFormTitulo').textContent = 'Nuevo usuario';
    ['usrNombre', 'usrEmail', 'usrPassword'].forEach((id) => { $(id).value = ''; });
    $('usrPassword').placeholder = 'Mínimo 8 caracteres';
    $('usrRol').value = 'usuario_consulta';
    $('usrMsg').textContent = '';
  }

  async function guardarUsuario() {
    const nombre_completo = $('usrNombre').value.trim();
    const email = $('usrEmail').value.trim();
    const password = $('usrPassword').value;
    const rolSel = $('usrRol').value;
    $('usrMsg').textContent = '';
    if (nombre_completo.length < 2) return ($('usrMsg').textContent = 'Escribe el nombre completo.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ($('usrMsg').textContent = 'Correo electrónico inválido.');
    if (!editUsr && password.length < 8) return ($('usrMsg').textContent = 'La contraseña debe tener al menos 8 caracteres.');
    if (password && password.length < 8) return ($('usrMsg').textContent = 'La nueva contraseña debe tener al menos 8 caracteres.');

    const btn = $('btnUsrGuardar');
    btn.disabled = true;
    try {
      if (editUsr) {
        const payload = { nombre_completo, email, rol: rolSel };
        if (password) payload.password = password;
        await actualizarUsuario(editUsr.id, payload);
      } else {
        await crearUsuario({ nombre_completo, email, password, rol: rolSel });
      }
      limpiarUsuario();
      await cargarUsuarios();
      $('usrMsg').textContent = 'Usuario guardado.';
    } catch (e) {
      $('usrMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- Umbrales ----------
  async function cargarUmbrales() {
    try {
      const umbrales = await getUmbrales();
      renderUmbrales(umbrales);
      conectarUmbrales();
    } catch (e) {
      $('umbralMsg').textContent = e.message;
    }
  }

  function renderUmbrales(umbrales) {
    const filas = (umbrales || []).map((u) => {
      const cont = normalizarContaminante(u.contaminante);
      const campo = (clave, valor, extra = '') =>
        `<td><input class="input-mini" type="number" step="0.001" data-campo="${clave}" value="${Number(valor).toFixed(3)}" ${extra} /></td>`;
      return `<tr data-cont="${esc(cont)}">
        <td><strong>${esc(cont)}</strong><br><small>${esc(u.unidad || unidadDe(cont))}</small></td>
        ${campo('rango_min_valido', u.rango_min_valido, 'min="0"')}
        ${campo('nivel_moderado', u.nivel_moderado, 'min="0"')}
        ${campo('nivel_alto', u.nivel_alto, 'min="0"')}
        ${campo('nivel_critico', u.nivel_critico, 'min="0"')}
        ${campo('rango_max_valido', u.rango_max_valido, 'min="0"')}
        <td><button class="btn mini" type="button" data-accion="umbral-guardar">Guardar</button></td>
      </tr>`;
    }).join('');
    $('umbralesTabla').innerHTML = `<table class="tabla">
      <thead><tr><th>Contaminante</th><th>Mín</th><th>Moderado</th><th>Alto</th><th>Crítico</th><th>Máx</th><th></th></tr></thead>
      <tbody>${filas}</tbody></table>`;
  }

  function conectarUmbrales() {
    const cont = $('umbralesTabla');
    if (cont.dataset.listo) return;
    cont.dataset.listo = '1';
    cont.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion="umbral-guardar"]');
      if (!btn) return;
      const fila = btn.closest('tr');
      const contaminante = fila.dataset.cont;
      const leer = (campo) => Number(fila.querySelector(`input[data-campo="${campo}"]`).value);
      const payload = {
        rango_min_valido: leer('rango_min_valido'),
        nivel_moderado: leer('nivel_moderado'),
        nivel_alto: leer('nivel_alto'),
        nivel_critico: leer('nivel_critico'),
        rango_max_valido: leer('rango_max_valido'),
      };
      const valores = Object.values(payload);
      if (!valores.every(Number.isFinite)) return ($('umbralMsg').textContent = 'Todos los valores deben ser numéricos.');
      const { rango_min_valido: min, nivel_moderado: mod, nivel_alto: alto, nivel_critico: crit, rango_max_valido: max } = payload;
      if (!(min <= mod && mod < alto && alto < crit && crit <= max)) {
        return ($('umbralMsg').textContent = 'Debe cumplirse: mínimo ≤ moderado < alto < crítico ≤ máximo.');
      }
      btn.disabled = true;
      try {
        await actualizarUmbral(contaminante, payload);
        if (typeof ctx.recargarUmbrales === 'function') await ctx.recargarUmbrales();
        $('umbralMsg').textContent = `Umbrales de ${contaminante} actualizados.`;
        setEstado(`Umbrales de ${contaminante} actualizados.`, 'ok');
      } catch (e) {
        $('umbralMsg').textContent = e.message;
      } finally {
        btn.disabled = false;
      }
    });
  }

  // ---------- Eventos ----------
  $('btnCerrarGestion').addEventListener('click', cerrar);
  modal.addEventListener('click', (ev) => { if (ev.target === modal) cerrar(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !modal.classList.contains('oculto')) cerrar();
  });
  document.querySelectorAll('#gestion .modal-tabs [data-panel]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.panel));
  });

  $('btnEstGuardar').addEventListener('click', guardarEstacion);
  $('btnEstLimpiar').addEventListener('click', limpiarEstacion);
  $('medContaminante').addEventListener('change', actualizarUnidadMedicion);
  $('btnMedGuardar').addEventListener('click', guardarMedicion);
  $('btnMedImportar').addEventListener('click', importarArchivoMediciones);

  $('zonaSel').addEventListener('change', () => {
    const z = zonasCache.find((x) => String(x.id) === $('zonaSel').value);
    seleccionarZona(z || null);
  });
  $('btnZonaDibujar').addEventListener('click', dibujarZona);
  $('btnZonaGuardar').addEventListener('click', guardarZona);
  $('btnZonaEliminar').addEventListener('click', borrarZona);
  $('btnDibujoTerminar').addEventListener('click', terminarDibujo);
  $('btnDibujoCancelar').addEventListener('click', cancelarDibujo);

  $('btnComparar').addEventListener('click', comparar);
  $('btnCorrelacion').addEventListener('click', correlacion);
  $('btnUsrGuardar').addEventListener('click', guardarUsuario);
  $('btnUsrLimpiar').addEventListener('click', limpiarUsuario);

  return {
    abrir,
    cerrar,
    aplicarPermisos,
    get zonas() { return zonasCache; },
    recargarZonas: cargarZonas,
  };
}
