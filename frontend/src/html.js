// Utilidades de HTML compartidas por la interfaz.

// Escapa texto que se interpola dentro de innerHTML / bindPopup / bindTooltip.
// Evita XSS almacenado cuando el contenido viene de la API (nombres de
// estaciones, zonas, puntos geográficos, etc.).
export function escaparHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
