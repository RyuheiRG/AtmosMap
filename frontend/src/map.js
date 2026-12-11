// Mapa interactivo 2D (RF-01.4, RF-03.7, RF-06.3/6.4, RF-07.4).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { colorDe, cssColor, UNIDADES, nivelInfo, fmtNumero, normalizarContaminante } from './colors.js';
import { escaparHtml as esc } from './html.js';

export class Mapa {
  constructor(el) {
    this.map = L.map(el, {
      preferCanvas: true,
      zoomControl: false,
      attributionControl: true,
    }).setView([16.737, -92.637], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap',
      crossOrigin: 'anonymous',
      maxZoom: 19,
    }).addTo(this.map);

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    L.control.scale({ position: 'bottomleft', imperial: false }).addTo(this.map);

    // Panes para que las estaciones queden siempre por encima de las capas raster.
    this.map.createPane('zonasPane');
    this.map.getPane('zonasPane').style.zIndex = 370;
    this.map.createPane('interpPane');
    this.map.getPane('interpPane').style.zIndex = 380;
    this.map.createPane('calorPane');
    this.map.getPane('calorPane').style.zIndex = 390;
    this.map.createPane('dibujoPane');
    this.map.getPane('dibujoPane').style.zIndex = 420;

    // Orden de capas: zonas -> interpolación -> calor -> puntos -> estaciones -> críticos
    this.capaZonas = L.layerGroup().addTo(this.map);
    this.capaInterp = L.layerGroup().addTo(this.map);
    this.capaCalor = L.layerGroup().addTo(this.map);
    this.capaPuntos = L.layerGroup().addTo(this.map);
    this.capaEst = L.layerGroup().addTo(this.map);
    this.capaCriticos = L.layerGroup().addTo(this.map);
    this.capaDibujo = L.layerGroup().addTo(this.map);
    this.modoZona = null;
    this.verticesZona = [];
    this.polyZona = null;
    this.onZonaChange = null;
    this._clickZona = (e) => this._agregarVerticeZona(e.latlng);
  }

  ajustar(bbox) {
    const [w, s, e, n] = bbox;
    if (![w, s, e, n].every(Number.isFinite)) return;
    this.map.fitBounds([[s, w], [n, e]], { padding: [24, 24] });
  }

  invalidar() {
    setTimeout(() => this.map.invalidateSize(), 60);
  }

  setEstaciones(estaciones, cont, valores) {
    this.capaEst.clearLayers();
    const c = normalizarContaminante(cont);
    for (const e of (estaciones || [])) {
      const v = valores?.[e.id];
      const tiene = Number.isFinite(Number(v));
      const col = tiene ? colorDe(c, v) : [150, 156, 160];
      const nivel = nivelInfo(c, v);
      const unidad = UNIDADES[c] || '';
      const m = L.circleMarker([e.lat, e.lon], {
        radius: 9,
        color: '#14262b',
        weight: 2.5,
        fillColor: cssColor(col),
        fillOpacity: 1,
      });
      m.bindPopup(
        `<div class="popup-estacion">
          <strong>${esc(e.codigo)} · ${esc(e.nombre)}</strong>
          <div class="popup-sub">${esc(e.ubicacion || 'Sin ubicación')} · ${fmtNumero(e.elevacion, 0)} m s.n.m.</div>
          ${tiene
            ? `<div class="popup-valor">${esc(c)}: <b>${fmtNumero(v, 2)}</b> ${esc(unidad)}</div>
               <div class="popup-nivel" style="color:${cssColor(col)}">${esc(nivel.nombre)}</div>
               <div class="popup-tipo">Medición real</div>`
            : '<div class="popup-valor">Sin dato para esta fecha</div>'}
        </div>`,
      );
      m.bindTooltip(
        tiene
          ? `<b>${fmtNumero(v, 1)}</b><small>${esc(unidad)}</small>`
          : `${esc(e.codigo)} · sin dato`,
        tiene
          ? { permanent: true, direction: 'top', offset: [0, -10], className: 'etiqueta-valor', opacity: 1 }
          : { direction: 'top', offset: [0, -8], opacity: 0.95 },
      );
      m.addTo(this.capaEst);
    }
    this.capaEst.eachLayer((l) => l.bringToFront?.());
  }

  setPuntos(puntos, visible = true) {
    this.capaPuntos.clearLayers();
    if (!visible) return;
    for (const p of (puntos || [])) {
      const m = L.circleMarker([p.lat, p.lon], {
        radius: 5,
        color: '#1d4ed8',
        weight: 2,
        fillColor: '#3b82f6',
        fillOpacity: 0.9,
      });
      m.bindPopup(
        `<div class="popup-estacion"><strong>${esc(p.nombre)}</strong>
         <div class="popup-sub">${esc(p.descripcion || 'Punto geográfico')}</div>
         <div class="popup-sub">${fmtNumero(p.elevacion, 0)} m s.n.m.</div></div>`,
      );
      m.bindTooltip(esc(p.nombre), { direction: 'top', offset: [0, -6] });
      m.addTo(this.capaPuntos);
    }
  }

  setZonas(zonas, visible = true) {
    this.capaZonas.clearLayers();
    if (!visible) return;
    for (const z of (zonas || [])) {
      let geojson = z.poligono_geojson;
      if (typeof geojson === 'string') {
        try { geojson = JSON.parse(geojson); } catch { continue; }
      }
      if (!geojson) continue;
      const capa = L.geoJSON(geojson, {
        pane: 'zonasPane',
        style: {
          color: '#2563eb',
          weight: 2,
          dashArray: '7 5',
          fillColor: '#3b82f6',
          fillOpacity: 0.06,
        },
      });
      capa.bindPopup(
        `<div class="popup-estacion"><strong>${esc(z.nombre)}</strong>
         <div class="popup-sub">${esc(z.descripcion || 'Zona de estudio')}</div>
         ${z.area_km2 != null ? `<div class="popup-sub">Área: ${fmtNumero(z.area_km2, 1)} km²</div>` : ''}</div>`,
      );
      capa.addTo(this.capaZonas);
    }
  }

  setCriticos(puntos, visible = true, cont = 'PM2.5') {
    this.capaCriticos.clearLayers();
    if (!visible) return;
    const c = normalizarContaminante(cont);
    const unidad = UNIDADES[c] || '';
    for (const p of (puntos || [])) {
      const lat = Number(p.latitud ?? p.lat);
      const lon = Number(p.longitud ?? p.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const icon = L.divIcon({
        className: 'marcador-critico',
        html: '<span></span>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      // El halo crítico es decorativo: no debe bloquear el clic de la estación.
      const m = L.marker([lat, lon], { icon, keyboard: false, interactive: false });
      m.bindPopup(
        `<div class="popup-estacion"><strong>Punto crítico</strong>
         <div class="popup-valor">${esc(c)}: <b>${fmtNumero(p.valor, 2)}</b> ${esc(unidad)}</div>
         <div class="popup-tipo">${esc(p.referencia || 'Superficie estimada')} · ${esc(p.nivel_alerta || 'CRÍTICO')}</div></div>`,
      );
      m.addTo(this.capaCriticos);
    }
  }

  // ---------- Editor de zonas (RF-01.5) ----------
  iniciarZona(geojson, onChange) {
    this.cancelarZona();
    this.onZonaChange = typeof onChange === 'function' ? onChange : null;
    this.modoZona = geojson ? 'editar' : 'crear';
    this.capaDibujo.clearLayers();
    this.verticesZona = [];

    this.polyZona = L.polygon([], {
      pane: 'dibujoPane',
      color: '#0f766e',
      weight: 2.5,
      dashArray: '7 4',
      fillColor: '#14b8a6',
      fillOpacity: 0.14,
      interactive: false,
    }).addTo(this.capaDibujo);

    const anillo = this._anilloDe(geojson);
    for (const [lon, lat] of anillo) this._agregarVerticeZona(L.latLng(lat, lon), false);

    this._sincronizarZona();
    this.map.on('click', this._clickZona);
    this.map.getContainer().classList.add('dibujando');

    if (anillo.length) {
      const bounds = L.latLngBounds(anillo.map(([lon, lat]) => [lat, lon]));
      this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    }
  }

  _anilloDe(geojson) {
    let g = geojson;
    if (typeof g === 'string') { try { g = JSON.parse(g); } catch { return []; } }
    const coords = g?.features?.[0]?.geometry?.coordinates
      || (g?.type === 'Feature' ? g?.geometry?.coordinates : g?.coordinates);
    if (!Array.isArray(coords) || !Array.isArray(coords[0])) return [];
    const anillo = coords[0]
      .map(([lon, lat]) => [Number(lon), Number(lat)])
      .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
    // El anillo GeoJSON repite el primer punto al final.
    if (anillo.length > 1) {
      const [a, b] = [anillo[0], anillo[anillo.length - 1]];
      if (a[0] === b[0] && a[1] === b[1]) anillo.pop();
    }
    return anillo;
  }

  _agregarVerticeZona(latlng, avisar = true) {
    if (!this.modoZona) return;
    const icon = L.divIcon({
      className: 'vertice-zona',
      html: '<span></span>',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
    const m = L.marker(latlng, {
      draggable: true,
      keyboard: false,
      pane: 'dibujoPane',
      icon,
    });
    m.on('drag', () => this._sincronizarZona());
    m.on('contextmenu', () => {
      this.verticesZona = this.verticesZona.filter((x) => x !== m);
      this.capaDibujo.removeLayer(m);
      this._sincronizarZona();
    });
    m.addTo(this.capaDibujo);
    this.verticesZona.push(m);
    this._sincronizarZona(avisar);
  }

  _sincronizarZona(avisar = true) {
    if (!this.polyZona) return;
    const latlngs = this.verticesZona.map((m) => m.getLatLng());
    this.polyZona.setLatLngs(latlngs);
    if (avisar && this.onZonaChange) this.onZonaChange(this.geojsonZona(), latlngs.length);
  }

  geojsonZona() {
    const anillo = this.verticesZona.map((m) => {
      const { lat, lng } = m.getLatLng();
      return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
    });
    if (anillo.length >= 3) anillo.push([...anillo[0]]);
    return { type: 'Polygon', coordinates: [anillo] };
  }

  cancelarZona() {
    this.map.off('click', this._clickZona);
    this.capaDibujo.clearLayers();
    this.map.getContainer().classList.remove('dibujando');
    this.modoZona = null;
    this.verticesZona = [];
    this.polyZona = null;
  }

  terminarZona() {
    if (this.verticesZona.length < 3) return null;
    const geojson = this.geojsonZona();
    this.map.off('click', this._clickZona);
    this.map.getContainer().classList.remove('dibujando');
    return geojson;
  }

  _imagen(actual, canvas, bbox, visible, pane = 'interpPane') {
    if (actual) {
      this.map.removeLayer(actual);
      actual = null;
    }
    if (!canvas || !visible || !bbox) return null;
    const [w, s, e, n] = bbox;
    if (![w, s, e, n].every(Number.isFinite)) return null;
    const img = L.imageOverlay(canvas.toDataURL(), [[s, w], [n, e]], {
      opacity: 1,
      interactive: false,
      pane,
    }).addTo(this.map);
    return img;
  }

  setInterpolado(canvas, bbox, visible) {
    this.imgInterp = this._imagen(this.imgInterp, canvas, bbox, visible);
  }

  setCalor(canvas, bbox, visible) {
    this.imgCalor = this._imagen(this.imgCalor, canvas, bbox, visible, 'calorPane');
  }

  // ---------- Selección de coordenadas (RF-01.6) ----------
  // Activa un modo de un solo clic para capturar lat/lon y validar visualmente.
  elegirCoordenada(cb) {
    this.cancelarZona();
    this.cancelarCoordenada();
    this.map.getContainer().classList.add('eligiendo-coordenada');
    this._cbCoordenada = typeof cb === 'function' ? cb : null;
    this._clickCoordenada = (ev) => {
      const lat = Number(ev.latlng.lat.toFixed(6));
      const lon = Number(ev.latlng.lng.toFixed(6));
      const cbCapturado = this._cbCoordenada;
      this.cancelarCoordenada();
      cbCapturado?.(lat, lon);
    };
    this.map.once('click', this._clickCoordenada);
  }

  cancelarCoordenada() {
    if (this._clickCoordenada) this.map.off('click', this._clickCoordenada);
    this._clickCoordenada = null;
    this._cbCoordenada = null;
    this.map.getContainer().classList.remove('eligiendo-coordenada');
  }
}
