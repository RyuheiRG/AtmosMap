# AtmosMap

AtmosMap es una plataforma web geoespacial para registrar, analizar, interpolar y
visualizar concentraciones de contaminantes atmosféricos y variables
meteorológicas sobre un terreno topográfico real.

Incluye mapas 2D con Leaflet, un visor 3D con Three.js, interpolación espacial
IDW/Kriging, analítica ambiental, gestión por roles y exportación de reportes.

## Contaminantes y variables

- PM2.5 y PM10 en `ug/m3`
- NO2, SO2, CO y O3 en `ug/m3` o `ppm`, según la configuración canónica
- Temperatura en grados Celsius
- Velocidad y dirección del viento
- Modelos Digitales de Elevación (DEM) en GeoTIFF o ESRI ASCII

Los resultados medidos se marcan como `tipo_dato: "medido"` y las superficies
calculadas como `tipo_dato: "estimado"`.

## Arquitectura

```text
frontend/  JavaScript ES2022 + Vite + Leaflet + Three.js
backend/   Python + FastAPI + SQLAlchemy async + Rasterio + NumPy
database/  PostgreSQL 16 + PostGIS
```

| Componente | Tecnología | Despliegue |
|---|---|---|
| Frontend | JavaScript, Vite, Leaflet, Three.js | Vercel |
| API | FastAPI, Docker, Nginx | AWS EC2 |
| Base de datos | PostgreSQL 16, PostGIS | AWS RDS |

El backend expone la API bajo `/api/v1`. Las fechas siguen ISO 8601 UTC y las
coordenadas geográficas usan EPSG:4326.

## Funcionalidades

- Gestión de estaciones, zonas, puntos geográficos y mediciones.
- Captura manual e importación masiva de CSV y Excel.
- Usuario, autenticación JWT y control de acceso con cuatro roles.
- Procesamiento de DEM y generación de heightmaps Mapzen Terrarium.
- Interpolación IDW y Kriging Ordinario.
- Zonas críticas, ranking de estaciones y series temporales.
- Correlación entre contaminantes y variables meteorológicas.
- Reportes y mapas exportables en PDF y PNG.
- Vista demostrativa que funciona sin backend configurado.

## Roles

- `administrador`
- `tecnico_ambiental`
- `analista_ambiental`
- `usuario_consulta`

Las operaciones de escritura están protegidas con JWT y permisos por rol. El
frontend oculta las pestañas no autorizadas y el backend vuelve a validar el
permiso en cada endpoint sensible.

## Inicio rápido con Docker

Requisitos:

- Docker Desktop con Docker Compose
- Node.js 22.12 o superior
- Git

Desde la raíz del proyecto:

```bash
cp .env.example .env
docker compose up -d db
docker compose up -d backend
```

Servicios locales:

- API: `http://localhost:8000`
- Documentación: `http://localhost:8000/docs`
- PostgreSQL: `localhost:5432`

La primera creación del volumen ejecuta `database/init.sql`,
`database/seed.sql` y los datos opcionales `database/seed_demo.sql`.

Para empezar desde una base completamente limpia:

```bash
docker compose down -v
docker compose up -d db
docker compose up -d backend
```

Los scripts de inicialización no se vuelven a ejecutar automáticamente cuando el
volumen de PostgreSQL ya existe.

## Ejecutar el frontend

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

Abrir `http://localhost:5173`.

- Sin `VITE_API_URL`, la aplicación usa datos de demostración.
- Con `VITE_API_URL`, la aplicación muestra el inicio de sesión y consume el backend.
- Para ejecutar la API simulada:

```bash
cd frontend
npm run mock
VITE_API_URL=http://localhost:5055 npm run dev
```

El mock acepta cualquier contraseña de al menos ocho caracteres:

| Usuario | Rol |
|---|---|
| `admin@atmosmap.org` | `administrador` |
| `tecnico@atmosmap.org` | `tecnico_ambiental` |
| `analista@atmosmap.org` | `analista_ambiental` |
| `consulta@atmosmap.org` | `usuario_consulta` |

## Configuración

La plantilla principal está en [`.env.example`](.env.example). Las variables
principales son:

| Variable | Uso |
|---|---|
| `POSTGRES_DB` | Base de datos local |
| `POSTGRES_USER` | Usuario local de PostgreSQL |
| `POSTGRES_PASSWORD` | Contraseña local de PostgreSQL |
| `DATABASE_URL` | Conexión async del backend a PostgreSQL |
| `JWT_SECRET` | Clave para firmar tokens JWT |
| `CORS_ORIGINS` | Orígenes frontend permitidos |
| `CORS_ORIGIN_REGEX` | Patrón opcional para previews |
| `UPLOAD_DIR` | Directorio persistente de archivos DEM |
| `VITE_API_URL` | URL base de la API consumida por Vite |

En producción, `JWT_SECRET` debe tener 64 caracteres hexadecimales y
`VITE_API_URL` debe usar HTTPS. Las contraseñas de RDS que contengan caracteres
especiales deben codificarse dentro de `DATABASE_URL`.

## Pruebas

Backend:

```bash
cd backend
python -m pip install -r requirements.txt
python -m pytest
```

Frontend:

```bash
cd frontend
npm install
npm test
npm run build
```

El frontend usa `node:test` para validar parsing de DEM, interpolación, umbrales,
datos de demostración y correlación de Pearson.

## API

Prefijo base: `/api/v1`

Grupos principales:

- `/auth`
- `/usuarios`
- `/estaciones`
- `/mediciones`
- `/umbrales`
- `/zonas`
- `/puntos-geograficos`
- `/dem`
- `/mapas/interpolar`
- `/analitica`

Los contratos JSON exactos, la matriz RBAC y los códigos de error están definidos
en [CONTRATOS_API.md](CONTRATOS_API.md).

Los errores siguen el formato:

```json
{
  "detail": "Mensaje descriptivo en español."
}
```

## Datos de demostración

Los datos opcionales incluyen tres estaciones en Ciudad de México y mediciones
coincidentes con el archivo de ejemplo. Consultar:

- [database/seed_demo.sql](database/seed_demo.sql)
- [database/sample_data/mediciones_ejemplo.csv](database/sample_data/mediciones_ejemplo.csv)

## Despliegue

### AWS RDS

Ejecutar `database/init.sql` y `database/seed.sql` sobre PostgreSQL 16 con
PostGIS. Restringir el puerto `5432` al Security Group de EC2 y a las direcciones
administrativas necesarias.

Guía: [database/DB.md](database/DB.md).

### AWS EC2

Usar Docker Compose con `docker-compose.prod.yml`, publicar el contenedor solo en
`127.0.0.1:8000` y exponer el servicio mediante Nginx y Let's Encrypt en HTTPS.

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Guía: [backend/BACKEND.md](backend/BACKEND.md).

### Vercel

- Root Directory: `frontend`
- Framework: Vite
- Node.js: 22.x
- Build: `npm run build`
- Output: `dist`
- Variable: `VITE_API_URL=https://tu-api.example/api/v1`

La API de producción debe tener HTTPS y CORS configurado para el dominio exacto
de Vercel. La aplicación no debe apuntar a una URL HTTP en producción.

Guía: [frontend/FRONTEND.md](frontend/FRONTEND.md).

## Documentación del proyecto

- [AGENTS.md](AGENTS.md): arquitectura, responsabilidades y reglas de ingeniería.
- [CONTRATOS_API.md](CONTRATOS_API.md): contratos y permisos RBAC.
- [database/DB.md](database/DB.md): esquema PostgreSQL/PostGIS y despliegue RDS.
- [backend/BACKEND.md](backend/BACKEND.md): API, servicios e despliegue EC2.
- [frontend/FRONTEND.md](frontend/FRONTEND.md): interfaz, interacción y despliegue Vercel.
- [frontend/README.md](frontend/README.md): guía específica del frontend.
- [ENTREGABLES_VIDEOS.md](ENTREGABLES_VIDEOS.md): registro histórico cerrado de los
  videos de entrega.

## Integrantes

- **Ryoko:** base de datos, seguridad e ingesta.
- **Nafate:** backend geoespacial, DEM, interpolación y analítica.
- **Sebas:** frontend, mapa 2D, renderizado 3D y reportes.
