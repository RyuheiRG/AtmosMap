// Gestión de datos de AtmosMap: estaciones, mediciones, zonas, analítica y
// usuarios/umbrales. Todo se adapta al rol del JWT (RBAC de CONTRATOS_API.md).
import {
  haySesion, getTodasEstaciones, getZonas, crearEstacion, actualizarEstacion,
  cambiarEstadoEstacion, crearMedicion, importarMediciones, crearZona,
  actualizarZona, eliminarZona, getUsuarios, crearUsuario, actualizarUsuario,
  desactivarUsuario, getUmbrales, actualizarUmbral, compararTemporal,
  correlacionMeteo, listarMediciones, actualizarMedicion,
  eliminarMedicion, listarMeteorologia, crearMeteorologia, actualizarMeteorologia,
  eliminarMeteorologia, getPuntosGeograficos, crearPunto, actualizarPunto,
  eliminarPunto, importarPuntos,
} from './api.js';
import { UNIDADES, normalizarContaminante, unidadBackend, fmtNumero } from './colors.js';
import { dibujarSerie, dibujarDispersion, dibujarComparacionFechas } from './analytics.js';
import { escaparHtml as esc } from './html.js';

const ROLES = ['administrador', 'tecnico_ambiental', 'analista_ambiental', 'usuario_consulta'];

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
  let medicionesCache = [];
  let metCache = [];
  let puntosCache = [];
  let editMedId = null;
  let editMet = null;
  let editPto = null;
  let cargado = {
    estaciones: false, mediciones: false, meteorologia: false, puntos: false,
    zonas: false, usuarios: false, umbrales: false,
  };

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
    if (mapa.cancelarCoordenada) mapa.cancelarCoordenada();
    modal.classList.add('oculto');
  }

  async function cargarTab(tab) {
    if (tab === 'estaciones') await cargarEstaciones();
    else if (tab === 'mediciones') await cargarMediciones();
    else if (tab === 'meteorologia') await cargarMeteorologia();
    else if (tab === 'puntos') await cargarPuntos();
    else if (tab === 'zonas') await cargarZonas();
    else if (tab === 'usuarios') { await cargarUsuarios(); await cargarUmbrales(); }
    else if (tab === 'analitica') prepararAnalitica();
  }

  // ---------- Utilidades de listas ----------
  function opcionesEstaciones(select, { todas = false, vacio = null } = {}) {
    const lista = (todas ? estacionesTodas : estacionesTodas.filter((e) => e.activa))
      .map((e) => `<option value="${esc(e.id)}">${esc(e.codigo)} · ${esc(e.nombre)}${e.activa ? '' : ' (inactiva)'}</option>`)
      .join('');
    const etiqueta = vacio ?? (todas ? 'Selecciona una estación' : 'Todas las estaciones');
    select.innerHTML = `<option value="">${esc(etiqueta)}</option>${lista}`;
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
    opcionesEstaciones($('medFiltroEst'), { todas: true, vacio: 'Todas' });
    if (!$('medFecha').value) $('medFecha').value = ctx.fechaInput(new Date());
    if (!$('medFiltroInicio').value) $('medFiltroInicio').value = haceDiasISO(7);
    if (!$('medFiltroFin').value) $('medFiltroFin').value = hoyISO();
    actualizarUnidadMedicion();
    await buscarMediciones();
  }

  function actualizarUnidadMedicion() {
    const cont = normalizarContaminante($('medContaminante').value);
    const select = $('medUnidad');
    const canonica = unidadBackend(cont);
    const esPM = cont === 'PM2.5' || cont === 'PM10';
    [...select.options].forEach((o) => {
      o.disabled = esPM && o.value !== 'ug/m3';
    });
    if (![...select.options].some((o) => o.value === select.value && !o.disabled)) {
      select.value = canonica;
    }
  }

  // Valida el valor contra el rango configurado cuando la unidad coincide con
  // la del umbral; si la unidad difiere, el backend hace la conversión.
  function validarRangoMedicion(cont, valor, unidad) {
    const umbral = (estado.umbrales || []).find(
      (u) => normalizarContaminante(u.contaminante) === cont,
    );
    if (!umbral) return '';
    const unidadUmbral = String(umbral.unidad || unidadDe(cont) || '').trim();
    if (unidadUmbral && unidad !== unidadUmbral) return '';
    const min = Number(umbral.rango_min_valido);
    const max = Number(umbral.rango_max_valido);
    if (Number.isFinite(min) && valor < min) {
      return `El valor está por debajo del rango válido (${fmtNumero(min, 3)} ${unidad}).`;
    }
    if (Number.isFinite(max) && valor > max) {
      return `El valor supera el rango válido (${fmtNumero(max, 3)} ${unidad}).`;
    }
    return '';
  }

  function limpiarFormMedicion() {
    editMedId = null;
    $('medValor').value = '';
    $('medMsg').textContent = '';
    $('btnMedGuardar').textContent = 'Registrar medición';
    $('btnMedCancelar').classList.add('oculto');
    actualizarUnidadMedicion();
  }

  async function guardarMedicion() {
    const estacion_id = $('medEstacion').value;
    const valor = Number($('medValor').value);
    const fecha = $('medFecha').value;
    const unidad = $('medUnidad').value;
    $('medMsg').textContent = '';
    if (!estacion_id) return ($('medMsg').textContent = 'Selecciona una estación.');
    if (!Number.isFinite(valor) || valor < 0) return ($('medMsg').textContent = 'El valor debe ser un número mayor o igual a 0.');
    if (!fecha) return ($('medMsg').textContent = 'Selecciona la fecha y hora.');

    const cont = normalizarContaminante($('medContaminante').value);
    const errorRango = validarRangoMedicion(cont, valor, unidad);
    if (errorRango) return ($('medMsg').textContent = errorRango);

    const btn = $('btnMedGuardar');
    btn.disabled = true;
    const editando = editMedId != null;
    try {
      if (editando) {
        await actualizarMedicion(editMedId, {
          fecha_hora: new Date(fecha).toISOString(),
          valor,
          unidad,
        });
      } else {
        await crearMedicion({
          estacion_id,
          fecha_hora: new Date(fecha).toISOString(),
          contaminante: cont,
          valor,
          unidad,
        });
      }
      limpiarFormMedicion();
      $('medMsg').textContent = editando ? 'Medición corregida.' : 'Medición registrada correctamente.';
      setEstado(`Medición de ${cont} ${editando ? 'actualizada' : 'registrada'}.`, 'ok');
      await buscarMediciones();
      if (typeof ctx.refrescar === 'function') await ctx.refrescar();
    } catch (e) {
      $('medMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  function cancelarEdicionMedicion() {
    limpiarFormMedicion();
    $('medMsg').textContent = 'Edición cancelada.';
  }

  async function buscarMediciones() {
    $('medListaMsg').textContent = 'Consultando mediciones…';
    try {
      medicionesCache = await listarMediciones({
        estacionId: $('medFiltroEst').value || undefined,
        contaminante: $('medFiltroCont').value || undefined,
        fechaInicio: $('medFiltroInicio').value ? inicioDia($('medFiltroInicio').value) : undefined,
        fechaFin: $('medFiltroFin').value ? finDia($('medFiltroFin').value) : undefined,
        limit: 300,
      });
      renderMediciones();
      $('medListaMsg').textContent = medicionesCache.length
        ? `${medicionesCache.length} medición(es).`
        : 'Sin mediciones para el filtro.';
    } catch (e) {
      medicionesCache = [];
      renderMediciones();
      $('medListaMsg').textContent = e.message;
    }
  }

  function nombreEstacion(id) {
    return estacionesTodas.find((e) => String(e.id) === String(id))?.codigo || '—';
  }

  function renderMediciones() {
    if (!medicionesCache.length) {
      $('medLista').innerHTML = '<p class="ayuda">Sin registros para mostrar.</p>';
      return;
    }
    const filas = medicionesCache.map((m) => `
      <tr>
        <td>${esc(ctx.fechaBonita ? ctx.fechaBonita(m.fecha) : m.fecha)}</td>
        <td>${esc(nombreEstacion(m.estacion_id))}</td>
        <td><strong>${esc(m.contaminante)}</strong></td>
        <td>${fmtNumero(m.valor, 3)} ${esc(m.unidad)}</td>
        <td><span class="chip-mini ${esc(m.origen) === 'manual' ? 'ok' : ''}">${esc(m.origen)}</span></td>
        <td class="celda-acciones">
          <button class="btn mini" type="button" data-accion="med-editar" data-id="${esc(m.id)}">Editar</button>
          <button class="btn mini peligro" type="button" data-accion="med-eliminar" data-id="${esc(m.id)}">Eliminar</button>
        </td>
      </tr>`).join('');
    $('medLista').innerHTML = `<table class="tabla">
      <thead><tr><th>Fecha y hora</th><th>Estación</th><th>Contaminante</th><th>Valor</th><th>Origen</th><th></th></tr></thead>
      <tbody>${filas}</tbody></table>`;
  }

  function conectarListaMediciones() {
    const cont = $('medLista');
    if (cont.dataset.listo) return;
    cont.dataset.listo = '1';
    cont.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const m = medicionesCache.find((x) => String(x.id) === btn.dataset.id);
      if (!m) return;
      if (btn.dataset.accion === 'med-editar') {
        editMedId = m.id;
        $('medEstacion').value = m.estacion_id;
        $('medContaminante').value = normalizarContaminante(m.contaminante);
        $('medFecha').value = ctx.fechaInput ? ctx.fechaInput(new Date(m.fecha)) : String(m.fecha).slice(0, 16);
        $('medValor').value = m.valor;
        actualizarUnidadMedicion();
        $('btnMedGuardar').textContent = 'Guardar cambios';
        $('btnMedCancelar').classList.remove('oculto');
        $('medMsg').textContent = `Corrigiendo la medición #${m.id}.`;
      } else if (btn.dataset.accion === 'med-eliminar') {
        if (!confirm(`¿Eliminar la medición de ${m.contaminante} del ${m.fecha}?`)) return;
        try {
          await eliminarMedicion(m.id);
          $('medMsg').textContent = 'Medición eliminada.';
          setEstado('Medición eliminada.', 'warn');
          await buscarMediciones();
          if (typeof ctx.refrescar === 'function') await ctx.refrescar();
        } catch (e) {
          $('medMsg').textContent = e.message;
        }
      }
    });
  }

  const COLUMNAS_MEDICIONES = ['codigo_estacion', 'fecha_hora', 'contaminante', 'valor', 'unidad'];

  async function validarArchivoMediciones(file) {
    const nombre = String(file.name || '').toLowerCase();
    if (!/\.(csv|xlsx|xls)$/.test(nombre)) {
      return 'Formato no admitido. Usa un archivo .csv, .xlsx o .xls.';
    }
    if (!nombre.endsWith('.csv')) return '';
    try {
      const texto = await file.slice(0, 4096).text();
      const primera = texto.split(/\r?\n/)[0] || '';
      const cabeceras = primera.split(/[,;\t]/).map((c) => c.trim().toLowerCase().replace(/^"|"$/g, ''));
      const faltantes = COLUMNAS_MEDICIONES.filter((c) => !cabeceras.includes(c));
      if (faltantes.length) {
        return `Faltan columnas en el CSV: ${faltantes.join(', ')}.`;
      }
    } catch {
      return 'No se pudo leer el archivo CSV.';
    }
    return '';
  }

  async function importarArchivoMediciones() {
    const file = $('medArchivo').files?.[0];
    $('medImportMsg').textContent = '';
    $('medImportDetalle').innerHTML = '';
    if (!file) return ($('medImportMsg').textContent = 'Selecciona un archivo CSV o Excel.');
    const error = await validarArchivoMediciones(file);
    if (error) return ($('medImportMsg').textContent = error);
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
      await buscarMediciones();
      if (typeof ctx.refrescar === 'function') await ctx.refrescar();
    } catch (e) {
      $('medImportMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Importar archivo';
    }
  }

  // ---------- Meteorología ----------
  async function cargarMeteorologia() {
    if (!estacionesTodas.length) estacionesTodas = await getTodasEstaciones();
    opcionesEstaciones($('metEstacion'), { todas: true });
    opcionesEstaciones($('metFiltroEst'), { todas: true, vacio: 'Todas' });
    if (!$('metFecha').value) $('metFecha').value = ctx.fechaInput(new Date());
    await buscarMeteorologia();
  }

  function limpiarFormMeteorologia() {
    editMet = null;
    ['metTemperatura', 'metViento', 'metDireccion', 'metCardinal'].forEach((id) => { $(id).value = ''; });
    $('metUnidadViento').value = 'm/s';
    $('btnMetGuardar').textContent = 'Registrar observación';
    $('btnMetCancelar').classList.add('oculto');
    $('metMsg').textContent = '';
  }

  function numeroOpcional(id) {
    const raw = $(id).value.trim();
    return raw === '' ? null : Number(raw);
  }

  async function guardarMeteorologia() {
    const estacion_id = $('metEstacion').value;
    const fecha = $('metFecha').value;
    const temperatura = numeroOpcional('metTemperatura');
    const viento = numeroOpcional('metViento');
    const direccion = numeroOpcional('metDireccion');
    const cardinal = $('metCardinal').value.trim() || null;
    $('metMsg').textContent = '';
    if (!estacion_id) return ($('metMsg').textContent = 'Selecciona una estación.');
    if (!fecha) return ($('metMsg').textContent = 'Selecciona la fecha y hora.');
    if (temperatura == null && viento == null) {
      return ($('metMsg').textContent = 'Registra al menos la temperatura o la velocidad del viento.');
    }
    if (temperatura != null && (!Number.isFinite(temperatura) || temperatura < -60 || temperatura > 65)) {
      return ($('metMsg').textContent = 'Temperatura inválida (entre -60 y 65 °C).');
    }
    if (viento != null && (!Number.isFinite(viento) || viento < 0 || viento > 200)) {
      return ($('metMsg').textContent = 'Velocidad del viento inválida (entre 0 y 200).');
    }
    if (direccion != null && (!Number.isFinite(direccion) || direccion < 0 || direccion > 360)) {
      return ($('metMsg').textContent = 'Dirección inválida (entre 0 y 360°).');
    }

    const datos = {
      temperatura_c: temperatura,
      velocidad_viento: viento,
      unidad_viento: $('metUnidadViento').value,
      direccion_viento_grados: direccion,
      direccion_cardinal: cardinal,
    };
    const btn = $('btnMetGuardar');
    btn.disabled = true;
    const editando = Boolean(editMet);
    try {
      if (editando) {
        await actualizarMeteorologia(editMet.id, datos);
      } else {
        await crearMeteorologia({ estacion_id, fecha_hora: new Date(fecha).toISOString(), ...datos });
      }
      limpiarFormMeteorologia();
      $('metMsg').textContent = editando ? 'Observación corregida.' : 'Observación registrada.';
      setEstado(`Meteorología ${editando ? 'actualizada' : 'registrada'}.`, 'ok');
      await buscarMeteorologia();
    } catch (e) {
      $('metMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function buscarMeteorologia() {
    $('metListaMsg').textContent = 'Consultando historial…';
    try {
      metCache = await listarMeteorologia({
        estacionId: $('metFiltroEst').value || undefined,
        limit: 200,
      });
      renderMeteorologia();
      $('metListaMsg').textContent = metCache.length
        ? `${metCache.length} observación(es).`
        : 'Sin observaciones registradas.';
    } catch (e) {
      metCache = [];
      renderMeteorologia();
      $('metListaMsg').textContent = e.message;
    }
  }

  function renderMeteorologia() {
    if (!metCache.length) {
      $('metLista').innerHTML = '<p class="ayuda">Sin registros para mostrar.</p>';
      return;
    }
    const filas = metCache.map((m) => `
      <tr>
        <td>${esc(ctx.fechaBonita ? ctx.fechaBonita(m.fecha) : m.fecha)}</td>
        <td>${esc(nombreEstacion(m.estacion_id))}</td>
        <td>${m.temperatura == null ? '—' : `${fmtNumero(m.temperatura, 1)} °C`}</td>
        <td>${m.viento == null ? '—' : `${fmtNumero(m.viento, 1)} ${esc(m.unidadViento)}`}</td>
        <td>${esc(m.direccion || (m.direccionGrados != null ? `${fmtNumero(m.direccionGrados, 0)}°` : '—'))}</td>
        <td class="celda-acciones">
          <button class="btn mini" type="button" data-accion="met-editar" data-id="${esc(m.id)}">Editar</button>
          <button class="btn mini peligro" type="button" data-accion="met-eliminar" data-id="${esc(m.id)}">Eliminar</button>
        </td>
      </tr>`).join('');
    $('metLista').innerHTML = `<table class="tabla">
      <thead><tr><th>Fecha y hora</th><th>Estación</th><th>Temp.</th><th>Viento</th><th>Dirección</th><th></th></tr></thead>
      <tbody>${filas}</tbody></table>`;
  }

  function conectarListaMeteorologia() {
    const cont = $('metLista');
    if (cont.dataset.listo) return;
    cont.dataset.listo = '1';
    cont.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const m = metCache.find((x) => String(x.id) === btn.dataset.id);
      if (!m) return;
      if (btn.dataset.accion === 'met-editar') {
        editMet = m;
        $('metEstacion').value = m.estacion_id;
        $('metFecha').value = ctx.fechaInput ? ctx.fechaInput(new Date(m.fecha)) : String(m.fecha).slice(0, 16);
        $('metTemperatura').value = m.temperatura ?? '';
        $('metViento').value = m.viento ?? '';
        $('metUnidadViento').value = m.unidadViento || 'm/s';
        $('metDireccion').value = m.direccionGrados ?? '';
        $('metCardinal').value = m.direccion ?? '';
        $('btnMetGuardar').textContent = 'Guardar cambios';
        $('btnMetCancelar').classList.remove('oculto');
        $('metMsg').textContent = `Corrigiendo la observación #${m.id} (la estación y la fecha no cambian).`;
      } else if (btn.dataset.accion === 'met-eliminar') {
        if (!confirm(`¿Eliminar la observación del ${m.fecha}?`)) return;
        try {
          await eliminarMeteorologia(m.id);
          $('metMsg').textContent = 'Observación eliminada.';
          setEstado('Observación meteorológica eliminada.', 'warn');
          await buscarMeteorologia();
        } catch (e) {
          $('metMsg').textContent = e.message;
        }
      }
    });
  }

  // ---------- Puntos geográficos ----------
  async function cargarPuntos() {
    if (!zonasCache.length) zonasCache = await getZonas();
    opcionesZonas($('ptoZona'));
    try {
      puntosCache = await getPuntosGeograficos();
      renderPuntos();
      conectarListaPuntos();
    } catch (e) {
      $('ptoMsg').textContent = e.message;
    }
  }

  function limpiarPunto() {
    editPto = null;
    $('ptoFormTitulo').textContent = 'Nuevo punto';
    ['ptoNombre', 'ptoDescripcion', 'ptoLat', 'ptoLon', 'ptoElev'].forEach((id) => { $(id).value = ''; });
    $('ptoZona').value = '';
    $('ptoMsg').textContent = '';
  }

  function renderPuntos() {
    if (!puntosCache.length) {
      $('ptoLista').innerHTML = '<p class="ayuda">No hay puntos registrados.</p>';
      return;
    }
    $('ptoLista').innerHTML = puntosCache.map((p) => `
      <div class="item-gestion">
        <div>
          <strong>${esc(p.nombre)}</strong>
          <small>${esc(p.descripcion || 'Punto geográfico')}</small>
          <small>${fmtNumero(p.lat, 5)}, ${fmtNumero(p.lon, 5)} · ${fmtNumero(p.elevacion, 0)} m s.n.m.</small>
        </div>
        <div class="fila-acciones">
          <button class="btn mini" type="button" data-accion="pto-editar" data-id="${esc(p.id)}">Editar</button>
          <button class="btn mini peligro" type="button" data-accion="pto-eliminar" data-id="${esc(p.id)}">Eliminar</button>
        </div>
      </div>`).join('');
  }

  function conectarListaPuntos() {
    const cont = $('ptoLista');
    if (cont.dataset.listo) return;
    cont.dataset.listo = '1';
    cont.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('button[data-accion]');
      if (!btn) return;
      const p = puntosCache.find((x) => String(x.id) === btn.dataset.id);
      if (!p) return;
      if (btn.dataset.accion === 'pto-editar') {
        editPto = p;
        $('ptoFormTitulo').textContent = `Editar ${p.nombre}`;
        $('ptoNombre').value = p.nombre || '';
        $('ptoDescripcion').value = p.descripcion || '';
        $('ptoLat').value = p.lat;
        $('ptoLon').value = p.lon;
        $('ptoElev').value = p.elevacion;
        $('ptoZona').value = p.zona_id || '';
        $('ptoMsg').textContent = '';
      } else if (btn.dataset.accion === 'pto-eliminar') {
        if (!confirm(`¿Eliminar el punto "${p.nombre}"?`)) return;
        try {
          await eliminarPunto(p.id);
          $('ptoMsg').textContent = 'Punto eliminado.';
          setEstado('Punto geográfico eliminado.', 'warn');
          await recargarPuntos();
        } catch (e) {
          $('ptoMsg').textContent = e.message;
        }
      }
    });
  }

  async function recargarPuntos() {
    puntosCache = await getPuntosGeograficos();
    renderPuntos();
    if (typeof ctx.recargarPuntos === 'function') await ctx.recargarPuntos();
  }

  async function guardarPunto() {
    const nombre = $('ptoNombre').value.trim();
    const lat = Number($('ptoLat').value);
    const lon = Number($('ptoLon').value);
    const elev = Number($('ptoElev').value);
    $('ptoMsg').textContent = '';
    if (nombre.length < 1) return ($('ptoMsg').textContent = 'Escribe un nombre para el punto.');
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return ($('ptoMsg').textContent = 'Latitud inválida (entre -90 y 90).');
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) return ($('ptoMsg').textContent = 'Longitud inválida (entre -180 y 180).');
    if (!Number.isFinite(elev) || elev < -500 || elev > 9000) return ($('ptoMsg').textContent = 'Elevación inválida (entre -500 y 9000 m).');

    const payload = {
      nombre,
      descripcion: $('ptoDescripcion').value.trim() || null,
      latitud: lat,
      longitud: lon,
      elevacion_msnm: elev,
      zona_id: $('ptoZona').value || null,
    };
    const btn = $('btnPtoGuardar');
    btn.disabled = true;
    const editando = Boolean(editPto);
    try {
      if (editando) await actualizarPunto(editPto.id, payload);
      else await crearPunto(payload);
      limpiarPunto();
      await recargarPuntos();
      $('ptoMsg').textContent = editando ? 'Punto actualizado.' : 'Punto creado.';
      setEstado('Puntos geográficos actualizados.', 'ok');
    } catch (e) {
      $('ptoMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function validarArchivoPuntos(file) {
    const nombre = String(file.name || '').toLowerCase();
    if (!/\.(csv|xlsx|xls|geojson|json)$/.test(nombre)) {
      return 'Formato no admitido. Usa .csv, .xlsx, .xls o .geojson.';
    }
    if (!/\.(geojson|json)$/.test(nombre)) return '';
    try {
      const data = JSON.parse(await file.text());
      if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
        return 'El GeoJSON debe ser una FeatureCollection.';
      }
      if (!data.features.some((f) => f?.geometry?.type === 'Point')) {
        return 'El GeoJSON no contiene puntos (geometry.type = "Point").';
      }
    } catch {
      return 'No se pudo leer el GeoJSON.';
    }
    return '';
  }

  async function importarArchivoPuntos() {
    const file = $('ptoArchivo').files?.[0];
    $('ptoImportMsg').textContent = '';
    $('ptoImportDetalle').innerHTML = '';
    if (!file) return ($('ptoImportMsg').textContent = 'Selecciona un archivo CSV, Excel o GeoJSON.');
    const error = await validarArchivoPuntos(file);
    if (error) return ($('ptoImportMsg').textContent = error);
    const btn = $('btnPtoImportar');
    btn.disabled = true;
    btn.textContent = 'Importando…';
    try {
      const res = await importarPuntos(file);
      const insertados = Number(res?.insertados || 0);
      const errores = Array.isArray(res?.errores) ? res.errores : [];
      $('ptoImportMsg').textContent = `Importación terminada: ${insertados} punto(s), ${errores.length} error(es).`;
      if (errores.length) {
        $('ptoImportDetalle').innerHTML = `<strong>Primeros errores:</strong><ul>${errores.slice(0, 12)
          .map((e) => `<li>Fila ${esc(e.fila)}: ${esc(e.motivo)}</li>`).join('')}</ul>`;
      }
      $('ptoArchivo').value = '';
      setEstado(`Importación: ${insertados} puntos insertados.`, errores.length ? 'warn' : 'ok');
      await recargarPuntos();
    } catch (e) {
      $('ptoImportMsg').textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Importar archivo';
    }
  }

  function elegirEnMapa(destino) {
    modal.classList.add('oculto');
    mostrar('2d');
    setEstado('Haz clic en el mapa para fijar las coordenadas.');
    mapa.elegirCoordenada((lat, lon) => {
      if (destino === 'est') {
        $('estLat').value = lat;
        $('estLon').value = lon;
      } else {
        $('ptoLat').value = lat;
        $('ptoLon').value = lon;
      }
      modal.classList.remove('oculto');
      setTab(destino === 'est' ? 'estaciones' : 'puntos');
      setEstado(`Coordenadas seleccionadas: ${lat}, ${lon}`, 'ok');
    });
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
        opcionesEstaciones($('fecEstacion'));
      }).catch(() => {});
    } else {
      opcionesEstaciones($('cmpEstacion'));
      opcionesEstaciones($('corEstacion'));
      opcionesEstaciones($('fecEstacion'));
    }
    if (!$('cmpInicio').value) $('cmpInicio').value = haceDiasISO(6);
    if (!$('cmpFin').value) $('cmpFin').value = hoyISO();
    if (!$('corInicio').value) $('corInicio').value = haceDiasISO(6);
    if (!$('corFin').value) $('corFin').value = hoyISO();
    if (!$('fecA').value) $('fecA').value = haceDiasISO(7);
    if (!$('fecB').value) $('fecB').value = hoyISO();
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

  // ---------- Comparación de fechas (RF-08) ----------
  // Convierte una fecha (YYYY-MM-DD) en el rango completo según la unidad:
  // día completo, semana ISO (lunes-domingo), mes o año.
  function rangoComparacion(fecha, granularidad) {
    const [y, m, d] = fecha.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    let inicio = new Date(base);
    let fin = new Date(base);
    if (granularidad === 'semana') {
      const dia = (base.getDay() + 6) % 7; // lunes = 0
      inicio = new Date(y, m - 1, d - dia);
      fin = new Date(y, m - 1, d - dia + 6);
    } else if (granularidad === 'mes') {
      inicio = new Date(y, m - 1, 1);
      fin = new Date(y, m, 0);
    } else if (granularidad === 'anio') {
      inicio = new Date(y, 0, 1);
      fin = new Date(y, 11, 31);
    }
    const iso = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).toISOString();
    return {
      inicio: iso(inicio),
      fin: new Date(fin.getFullYear(), fin.getMonth(), fin.getDate(), 23, 59, 59).toISOString(),
    };
  }

  function resumenSeries(series) {
    const vals = (series || []).filter((s) => Number.isFinite(Number(s.promedio)));
    if (!vals.length) return { max: null, prom: null, min: null, n: 0 };
    const promedios = vals.map((s) => Number(s.promedio));
    const maximos = vals.map((s) => Number(s.maximo)).filter(Number.isFinite);
    const minimos = vals.map((s) => Number(s.minimo)).filter(Number.isFinite);
    return {
      max: maximos.length ? Math.max(...maximos) : Math.max(...promedios),
      min: minimos.length ? Math.min(...minimos) : Math.min(...promedios),
      prom: promedios.reduce((a, b) => a + b, 0) / promedios.length,
      n: vals.reduce((a, s) => a + Number(s.cantidad || 0), 0),
    };
  }

  async function compararFechas() {
    const a = $('fecA').value;
    const b = $('fecB').value;
    const cont = normalizarContaminante($('fecContaminante').value);
    const granularidad = $('fecGranularidad').value;
    $('fecMsg').textContent = '';
    $('fecResumen').innerHTML = '';
    if (!a || !b) return ($('fecMsg').textContent = 'Selecciona las dos fechas.');
    if (a === b) return ($('fecMsg').textContent = 'Selecciona dos fechas distintas.');
    const estacionId = $('fecEstacion').value || undefined;
    const btn = $('btnCompararFechas');
    btn.disabled = true;
    try {
      const [ra, rb] = await Promise.all([
        rangoComparacion(a, granularidad),
        rangoComparacion(b, granularidad),
      ]);
      const [da, db] = await Promise.all([
        compararTemporal({ contaminante: cont, fechaInicio: ra.inicio, fechaFin: ra.fin, granularidad, estacionId }),
        compararTemporal({ contaminante: cont, fechaInicio: rb.inicio, fechaFin: rb.fin, granularidad, estacionId }),
      ]);
      const sa = resumenSeries(da?.series);
      const sb = resumenSeries(db?.series);
      const unidad = da?.unidad || unidadDe(cont);
      if (!sa.n && !sb.n) {
        $('fecMsg').textContent = 'Sin mediciones para las fechas seleccionadas.';
        dibujarComparacionFechas($('fecCanvas'), {}, { unidad });
        return;
      }
      dibujarComparacionFechas(
        $('fecCanvas'),
        { a: { etiqueta: `A · ${a}`, stats: sa }, b: { etiqueta: `B · ${b}`, stats: sb } },
        { unidad },
      );
      const dif = sa.prom != null && sb.prom != null && sb.prom !== 0
        ? ((sa.prom - sb.prom) / sb.prom) * 100
        : null;
      const fila = (etiqueta, s) => `
        <div class="resumen-item">
          <strong>${esc(etiqueta)}</strong>
          <span>Máx ${fmtNumero(s.max, 2)} · Prom ${fmtNumero(s.prom, 2)} · Mín ${fmtNumero(s.min, 2)} ${esc(unidad)}</span>
          <small>${s.n} medición(es)</small>
        </div>`;
      $('fecResumen').innerHTML = `
        ${fila(`Fecha A · ${a}`, sa)}
        ${fila(`Fecha B · ${b}`, sb)}
        <p class="ayuda">${dif == null
          ? 'No hay promedio comparable entre ambas fechas.'
          : `Diferencia de promedios: <b class="${dif > 0 ? 'sube' : dif < 0 ? 'baja' : ''}">${dif > 0 ? '+' : ''}${fmtNumero(dif, 1)}%</b> de A respecto a B.`}</p>`;
      $('fecMsg').textContent = `${granularidad} · ${unidad}`;
    } catch (e) {
      $('fecMsg').textContent = e.message;
      dibujarComparacionFechas($('fecCanvas'), {}, {});
    } finally {
      btn.disabled = false;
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
    if (ev.key !== 'Escape') return;
    if (!modal.classList.contains('oculto')) {
      cerrar();
      return;
    }
    if (mapa._clickCoordenada) {
      mapa.cancelarCoordenada();
      modal.classList.remove('oculto');
      setTab(tabActiva || 'estaciones');
      setEstado('Selección de coordenadas cancelada.', 'warn');
    }
  });
  document.querySelectorAll('#gestion .modal-tabs [data-panel]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.panel));
  });

  $('btnEstGuardar').addEventListener('click', guardarEstacion);
  $('btnEstLimpiar').addEventListener('click', limpiarEstacion);
  $('btnEstMapa').addEventListener('click', () => elegirEnMapa('est'));
  $('medContaminante').addEventListener('change', actualizarUnidadMedicion);
  $('btnMedGuardar').addEventListener('click', guardarMedicion);
  $('btnMedCancelar').addEventListener('click', cancelarEdicionMedicion);
  $('btnMedImportar').addEventListener('click', importarArchivoMediciones);
  $('btnMedBuscar').addEventListener('click', buscarMediciones);

  $('btnMetGuardar').addEventListener('click', guardarMeteorologia);
  $('btnMetCancelar').addEventListener('click', () => {
    limpiarFormMeteorologia();
    $('metMsg').textContent = 'Edición cancelada.';
  });
  $('btnMetBuscar').addEventListener('click', buscarMeteorologia);

  $('btnPtoGuardar').addEventListener('click', guardarPunto);
  $('btnPtoLimpiar').addEventListener('click', limpiarPunto);
  $('btnPtoMapa').addEventListener('click', () => elegirEnMapa('pto'));
  $('btnPtoImportar').addEventListener('click', importarArchivoPuntos);

  conectarListaMediciones();
  conectarListaMeteorologia();
  conectarListaPuntos();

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
  $('btnCompararFechas').addEventListener('click', compararFechas);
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
