#!/usr/bin/env bash
# ============================================================================
# AtmosMap - Verificacion previa a una demostracion (ejecutar EN la EC2)
# ----------------------------------------------------------------------------
# Uso:
#   cd ~/AtmosMap
#   bash backend/scripts/preflight_demo.sh
#
# Variables opcionales:
#   DOMINIO=atmosmap.ddns.net  bash backend/scripts/preflight_demo.sh
#   ORIGEN_VERCEL=https://atmos-map-eight.vercel.app bash .../preflight_demo.sh
#
# No modifica nada: solo comprueba y explica que hacer si algo falla.
# ============================================================================
set -uo pipefail

DOMINIO="${DOMINIO:-atmosmap.ddns.net}"
ORIGEN_VERCEL="${ORIGEN_VERCEL:-https://atmos-map-eight.vercel.app}"
FALLOS=0

ok()  { printf '  [ OK ]   %s\n' "$1"; }
mal() { printf '  [FALLO]  %s\n' "$1"; FALLOS=$((FALLOS + 1)); }
info() { printf '  [INFO]   %s\n' "$1"; }

echo "============================================================"
echo " AtmosMap - verificacion de la demostracion"
echo " Dominio: $DOMINIO"
echo "============================================================"

echo
echo "-- Servicios del sistema --"
for servicio in docker nginx; do
    if systemctl is-enabled --quiet "$servicio"; then
        ok "$servicio habilitado al arranque"
    else
        mal "$servicio NO arranca solo (sudo systemctl enable $servicio)"
    fi

    if systemctl is-active --quiet "$servicio"; then
        ok "$servicio activo"
    else
        mal "$servicio detenido (sudo systemctl start $servicio)"
    fi
done

echo
echo "-- Contenedor del backend --"
ESTADO="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' atmosmap_api 2>/dev/null)"
case "$ESTADO" in
    "running healthy") ok "atmosmap_api en ejecucion y healthy" ;;
    "")                mal "atmosmap_api no existe (docker compose -f docker-compose.prod.yml up -d)" ;;
    *)                 mal "atmosmap_api estado: $ESTADO" ;;
esac

echo
echo "-- API en localhost --"
if curl -fsS -m 10 http://127.0.0.1:8000/api/v1/health 2>/dev/null | grep -q '"status"'; then
    ok "GET http://127.0.0.1:8000/api/v1/health responde"
    info "$(curl -fsS -m 10 http://127.0.0.1:8000/api/v1/health 2>/dev/null)"
else
    mal "la API no responde en localhost. Revisar: docker compose -f docker-compose.prod.yml logs --tail=50 backend"
    info "Causa habitual: RDS apagada o cesion de credenciales (password authentication failed)."
fi

echo
echo "-- DNS y IP publica --"
IP_REAL="$(curl -fsS -m 10 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]')"
IP_DNS="$(getent ahostsv4 "$DOMINIO" 2>/dev/null | awk 'NR==1 {print $1}')"
info "IP publica de esta EC2 : ${IP_REAL:-desconocida}"
info "IP que resuelve el DNS : ${IP_DNS:-desconocida}"
if [ -n "$IP_REAL" ] && [ "$IP_REAL" = "$IP_DNS" ]; then
    ok "el dominio apunta a esta instancia"
else
    mal "el DNS no coincide con la IP de la EC2: actualizar el host en No-IP a $IP_REAL"
fi

echo
echo "-- HTTPS publico --"
if curl -fsS -m 15 "https://$DOMINIO/api/v1/health" 2>/dev/null | grep -q '"status"'; then
    ok "GET https://$DOMINIO/api/v1/health responde"
else
    mal "HTTPS no responde. Verificar: sudo nginx -t && sudo systemctl status nginx"
fi

FIN_CERT="$(echo | openssl s_client -servername "$DOMINIO" -connect "$DOMINIO:443" 2>/dev/null \
    | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
if [ -n "$FIN_CERT" ]; then
    DIAS=$(( ( $(date -d "$FIN_CERT" +%s) - $(date +%s) ) / 86400 ))
    if [ "$DIAS" -ge 15 ]; then
        ok "certificado TLS valido por $DIAS dias (vencimiento: $FIN_CERT)"
    else
        mal "certificado TLS vence en $DIAS dias (sudo certbot renew --force-renewal)"
    fi
else
    mal "no se pudo leer el certificado TLS de $DOMINIO"
fi

echo
echo "-- CORS para el frontend de Vercel --"
CORS="$(curl -sS -m 15 -o /dev/null -D - -X OPTIONS "https://$DOMINIO/api/v1/estaciones" \
    -H "Origin: $ORIGEN_VERCEL" -H "Access-Control-Request-Method: GET" 2>/dev/null \
    | tr -d '\r' | awk -F': ' 'tolower($1)=="access-control-allow-origin" {print $2}')"
if [ "$CORS" = "$ORIGEN_VERCEL" ]; then
    ok "CORS permite $ORIGEN_VERCEL"
else
    mal "CORS no permite $ORIGEN_VERCEL (respuesta: ${CORS:-ninguna}); revisar CORS_ORIGINS en .env y recrear el contenedor"
fi

echo
echo "-- Datos disponibles --"
RESUMEN="$(curl -fsS -m 15 "https://$DOMINIO/api/v1/estaciones" 2>/dev/null || echo '')"
if [ -z "$RESUMEN" ]; then
    info "no se pudo leer /api/v1/estaciones (requiere token; el login es lo importante)"
else
    info "estaciones visibles sin token segun permisos: ${RESUMEN:0:80}"
fi

echo
echo "============================================================"
if [ "$FALLOS" -eq 0 ]; then
    echo " TODO LISTO: la API esta publica y el frontend puede consumirla."
else
    echo " HAY $FALLOS PROBLEMA(S). Revisa los mensajes [FALLO] de arriba."
fi
echo " Frontend de produccion: $ORIGEN_VERCEL"
echo "============================================================"

exit "$FALLOS"
