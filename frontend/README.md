# AtmosMap — Frontend (parte de Sebas)

Mapa interactivo 2D, terreno 3D desde DEM y reportes PDF del **Sistema de Monitoreo de
Contaminación del Aire (AtmosMap)**. Es una app **JavaScript vanilla + Vite** (Leaflet +
Three.js) que se integra con el backend real
[`RyuheiRG/AtmosMap`](https://github.com/RyuheiRG/AtmosMap) y, si no hay API, funciona
en modo demostración con datos de San Cristóbal de las Casas.

## Requerimientos cubiertos

| Requerimiento | Dónde | Notas |
|---|---|---|
| RF-01.4 / 03.7 Puntos geográficos y estaciones | `src/map.js` | Capas Leaflet con popups |
| RF-01.5 Zonas de estudio | `src/gestion.js` + `src/map.js` | Dibujar/editar polígono GeoJSON (mín. 3 vértices) |
| RF-02.1 / 02.2 Importar y procesar DEM | `src/terrain.js` | `.asc`, CSV/TXT y GeoTIFF (`.tif`) |
| RF-02.3 – 02.6 Superficie 3D y estaciones | `src/viewer3d.js` | Three.js + OrbitControls, exageración vertical |
| RF-03.1–03.3 Gestión de estaciones | `src/gestion.js` | Alta/edición y activar/desactivar (según rol) |
| RF-04.1/04.2/04.9 Mediciones e importación | `src/gestion.js` | Captura manual e importación CSV/Excel |
| RF-04.7 Consulta y corrección de mediciones | `src/gestion.js` | Tabla filtrable con edición y borrado |
| RF-05 Meteorología | `src/gestion.js` | Registro e historial con unidad m/s o km/h |
| RF-05.7 Correlación meteorológica | `src/analytics.js` | Dispersión + r de Pearson |
| RF-06.3 / 06.4 Escalas de color | `src/colors.js` | 4 niveles alineados a los umbrales del backend |
| RF-06.7 Interpolación IDW/Kriging | `src/api.js` + `src/interpolation.js` | API primero; IDW local de respaldo |
| RF-06.8 Mapa interpolado en 3D | `src/viewer3d.js` | Textura compuesta terreno + superficie |
| RF-06.9 Exportar mapa a imagen/PDF | `src/report.js` | PNG con encabezado y PDF A4 |
| RF-07.4 Zonas críticas | `src/interpolation.js` | Mapa de calor sobre umbral crítico |
| RF-07.7 / RF-08 Analítica | `src/gestion.js` | Comparativa temporal y variación porcentual |
| RF-08 Comparación de fechas | `src/analytics.js` | Barras agrupadas para dos fechas |
| RF-09.1/09.2 Reportes PDF | `src/report.js` | Vista previa y descarga (contaminante, zonas, estación) |
| RF-10.2/10.3 Usuarios y roles | `src/gestion.js` | CRUD usuarios, umbrales y contraseña propia (admin) |
| RF-10 Roles por pantalla | `src/main.js` + `src/gestion.js` | Pestañas y Gestión según el rol |

> Los videos de entrega ya fueron creados; el tema está cerrado y este
> documento no cubre su grabación. Ver [../ENTREGABLES_VIDEOS.md](../ENTREGABLES_VIDEOS.md).

## Ejecutar

```bash
npm install
cp .env.example .env     # opcional: define VITE_API_URL
npm run dev              # http://localhost:5173
npm run test             # 29 pruebas (node:test)
npm run build            # genera /dist
npm run preview          # sirve /dist localmente
```

Sin `VITE_API_URL` la app arranca en **modo demostración**. Con `VITE_API_URL` muestra el
inicio de sesión y, al autenticarse, el botón **Gestión** con las pestañas permitidas por
el rol del JWT.

## Gestión por rol (RBAC)

| Pestaña | admin | tecnico_ambiental | analista_ambiental | usuario_consulta |
|---|:---:|:---:|:---:|:---:|
| Estaciones | ✅ | ✅ | — | — |
| Mediciones | ✅ | ✅ | — | — |
| Zonas | ✅ | — | ✅ | — |
| Analítica | ✅ | ✅ | ✅ | ✅ |
| Usuarios y umbrales | ✅ | — | — | — |
| Subir DEM al servidor | ✅ | — | ✅ | — |

## Probar la API en local (mock)

Para revisar la integración sin levantar Docker/PostgreSQL se incluye
`mock-api/server.mjs`: replica contratos reales (`/api/v1`), RBAC y escrituras.

```bash
node mock-api/server.mjs                    # http://localhost:5055
VITE_API_URL=http://localhost:5055 npm run dev
```

Credenciales del mock (cualquier contraseña de 8+ caracteres):

| Correo | Rol |
|---|---|
| `admin@atmosmap.org` | administrador |
| `tecnico@atmosmap.org` | tecnico_ambiental |
| `analista@atmosmap.org` | analista_ambiental |
| `consulta@atmosmap.org` | usuario_consulta |

El mock cubre login/logout/me/cambio de contraseña, estaciones (GET/POST/PUT/PATCH estado),
zonas (GET/POST/PUT/DELETE), mediciones (GET/POST/PATCH/DELETE/importar), meteorología
(GET/POST/PATCH/DELETE), puntos geográficos (GET/POST/PATCH/DELETE/importar), usuarios
(GET/POST/PATCH/DELETE), umbrales (GET/PATCH), DEM (GET/subir), interpolación, zonas
críticas, comparativa y correlación meteorológica. El estado es en memoria (se reinicia al
detener el proceso).

> `mock-api/` es solo para desarrollo/pruebas; no entra al build de producción.

## Conexión con el backend real

`VITE_API_URL` acepta:

| Valor | Base usada |
|---|---|
| `https://host` | `https://host/api/v1` |
| `https://host/api` | `https://host/api/v1` |
| `https://host/api/v1` | se usa tal cual |

La sesión se guarda en `localStorage` (`atmosmap.token`). Ante `401` la app limpia la
sesión y vuelve a la vista de demostración.

### Endpoints consumidos

| Método | Endpoint | Uso |
|---|---|---|
| POST | `/auth/login` | Inicio de sesión |
| GET | `/auth/me` | Validar sesión |
| GET | `/estaciones?activa=true` / `/estaciones` | Catálogo de estaciones |
| POST/PUT | `/estaciones` · `/estaciones/{id}` | Crear/editar estación |
| PATCH | `/estaciones/{id}/estado` | Activar/desactivar estación |
| GET | `/estaciones/{id}/historial` | Historial y meteorología |
| GET | `/puntos-geograficos` | Puntos de referencia |
| GET/POST/PUT/DELETE | `/zonas` | Zonas GeoJSON |
| GET/PATCH | `/umbrales` · `/umbrales/{contaminante}` | Umbrales configurables |
| GET/POST | `/dem` · `/dem/subir` | DEM Terrarium (servidor) |
| GET/POST | `/mediciones/contaminantes` | Lectura/captura manual |
| POST | `/mediciones/importar` | Importación CSV/Excel |
| POST | `/mapas/interpolar` | Interpolación IDW/Kriging |
| GET | `/analitica/zonas-criticas` | Ranking y puntos críticos |
| GET | `/analitica/comparar` | Comparativa temporal |
| GET | `/analitica/correlacion-meteo` | Correlación meteo |
| GET/POST/PATCH/DELETE | `/usuarios` | Gestión de usuarios (admin) |

Nota: el backend solo acepta `unidad` `ug/m3` o `ppm` en mediciones; la UI la asigna
automáticamente (CO → `ppm`).

## Despliegue (Vercel)

1. En Vercel, importa el repositorio y define **Root Directory** = `frontend`.
   Ese ajuste es obligatorio: la carpeta `frontend/` es un proyecto Vite autónomo.
2. Framework: **Vite** · Build: `npm run build` · Output: `dist` · Node.js: **22.x**.
   Producción actual: `https://atmos-map-eight.vercel.app`.
   Desactiva **Deployment Protection → Vercel Authentication** en Production; si sigue
   activo, el dominio redirige a login.
3. Define la variable de entorno:
   - `VITE_API_URL=https://atmosmap.ddns.net/api/v1` (siempre HTTPS en producción).
4. Configura CORS en el backend (`.env` / `CORS_ORIGINS`) incluyendo el dominio de Vercel,
   por ejemplo:
   ```env
   CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,https://atmos-map-eight.vercel.app
   ```
   Para previews, usa `CORS_ORIGIN_REGEX=^https://atmos-map-[a-z0-9-]+\.vercel\.app$`.
   Deben permitirse `GET,POST,PUT,PATCH,DELETE,OPTIONS` y la cabecera `Authorization`.
5. Redeploy del frontend tras cambiar `VITE_API_URL`; reinicia backend tras cambiar CORS.
   Verificación rápida: el bundle desplegado **no** debe contener
   `Define VITE_API_URL para conectar la API`; si aparece, el build se hizo sin la variable
   y la app cae en modo demostración.

`amplify.yml` se conserva solo como alternativa para AWS Amplify.

Alternativa S3 + CloudFront:

```bash
VITE_API_URL=https://tu-api npm run build
aws s3 sync dist/ s3://NOMBRE-BUCKET --delete
aws cloudfront create-invalidation --distribution-id ID --paths "/*"
```
