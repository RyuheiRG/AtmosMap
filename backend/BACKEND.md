# BACKEND.md — API REST, Ingesta y Motor Geoespacial (FastAPI)

**Responsables:**
* **Módulo A (Seguridad, Estaciones, Ingesta y Umbrales):** Ryoko (`RF-03`, `RF-04`, `RF-05`, `RF-10`)
* **Módulo B (Geoespacial, DEM, Interpolación y Analítica):** Nafate (`RF-01`, `RF-02`, `RF-06`, `RF-07`, `RF-08`)

**Servicio de Despliegue:** AWS EC2 (Ubuntu 24.04 LTS + Docker + Nginx + Let's Encrypt HTTPS) conectado a AWS RDS  
**Contratos JSON:** Todos los payloads exactos están definidos en [../CONTRATOS_API.md](../CONTRATOS_API.md).

---

## 1. Stack Tecnológico y Dependencias (`requirements.txt`)
* **Framework Web:** `fastapi`, `uvicorn[standard]`, `python-multipart`
* **ORM y Base de Datos:** `sqlalchemy[asyncio]`, `asyncpg`, `geoalchemy2`, `shapely`
* **Validación y Seguridad:** `pydantic[email]`, `pydantic-settings`, `pyjwt`, `bcrypt==4.0.1`
  > Usar `bcrypt` directamente (`bcrypt.hashpw`/`bcrypt.checkpw`) para mantener compatibilidad total con los hashes `$2a$`/`$2b$` generados por PostgreSQL `pgcrypto` en `seed.sql` y evitar conflictos de versiones con `passlib`.
* **Procesamiento de Archivos e Imágenes DEM:** `pandas`, `openpyxl`, `pillow`
* **Matemáticas, Geoespacial e Interpolación:** `numpy`, `scipy`, `pykrige`, `rasterio`, `geojson`
* **Pruebas:** `pytest`, `httpx`, `pytest-asyncio`

---

## 2. Arquitectura de Carpetas (`backend/app/`)
```text
backend/
├── BACKEND.md
├── Dockerfile
├── requirements.txt
├── nginx/
│   └── atmosmap.conf             # Plantilla Reverse Proxy HTTPS (Nginx + Certbot)
├── app/
│   ├── main.py                   # Inicialización FastAPI, CORS y montaje de router v1
│   ├── core/
│   │   ├── config.py             # Settings (.env: DATABASE_URL, JWT_SECRET, CORS_ORIGINS, CORS_ORIGIN_REGEX, UPLOAD_DIR)
│   │   ├── database.py           # Motor AsyncSession SQLAlchemy
│   │   └── security.py           # [Ryoko] JWT + bcrypt + require_roles(...)
│   ├── models/                   # Modelos ORM 1:1 con database/init.sql
│   ├── schemas/                  # Esquemas Pydantic v2 1:1 con CONTRATOS_API.md
│   ├── api/v1/
│   │   ├── router.py             # Agrega los routers de Ryoko y Nafate sin colisiones
│   │   └── endpoints/
│   │       ├── auth.py           # [Ryoko] Login, /me, logout, cambiar-password
│   │       ├── usuarios.py       # [Ryoko] CRUD usuarios y roles (solo administrador)
│   │       ├── estaciones.py     # [Ryoko] CRUD estaciones, estado e historial
│   │       ├── mediciones.py     # [Ryoko] CRUD contaminantes/meteo + importar CSV/Excel
│   │       ├── umbrales.py       # [Ryoko] Consulta y actualización de umbrales
│   │       ├── geografia.py      # [Nafate] CRUD zonas_estudio y puntos_geograficos (+ importar)
│   │       ├── dem.py            # [Nafate] Subida DEM, listado, heightmap.png y texture.png
│   │       ├── interpolacion.py  # [Nafate] Motor IDW y Kriging
│   │       └── analitica.py      # [Nafate] Zonas críticas, comparación temporal y correlación meteo
│   └── services/
│       ├── ingesta_service.py    # [Ryoko] Parseo Pandas, validación rangos y conversión unidades
│       ├── dem_service.py        # [Nafate] Reproyección rasterio + codificación PNG Terrarium RGB
│       ├── interpolacion_service.py # [Nafate] NumPy float64, SciPy cKDTree (IDW) y PyKrige (OK)
│       └── analitica_service.py  # [Nafate] Agregaciones SQL y detección de hotspots
└── tests/
    ├── conftest.py
    ├── test_cors_config.py
    ├── test_ingesta_y_unidades.py
    ├── test_modulo_a_api.py
    └── test_modulo_b_api.py
```

> La generación de reportes PDF/PNG se ejecuta en el frontend (`frontend/src/report.js`);
> el backend **no** expone endpoints de reportes. La tabla `reportes_generados` queda
> disponible en la base de datos como auditoría opcional, sin API asociada por ahora.

---

## 3. Especificación del Módulo A — Ryoko (`RF-03`, `RF-04`, `RF-05`, `RF-10`)

### 3.1 Seguridad, Auth y Usuarios (`auth.py`, `usuarios.py`)
* `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`, `PATCH /api/v1/auth/cambiar-password`.
* `GET /api/v1/usuarios`, `POST /api/v1/usuarios`, `PATCH /api/v1/usuarios/{id}`, `DELETE /api/v1/usuarios/{id}` (restringidos a `administrador`).
* Implementar `require_roles(*allowed_roles)` validando JWT y verificando que `usuario.activo == True`.
* Diagnóstico: `GET /api/v1/health` (verifica conexión y versión de PostGIS) y `GET /health` (health check básico sin base de datos).

### 3.2 Estaciones (`estaciones.py`)
* `GET /api/v1/estaciones`, `GET /api/v1/estaciones/{id}`, `POST /api/v1/estaciones`, `PUT /api/v1/estaciones/{id}`, `PATCH /api/v1/estaciones/{id}/estado`, `GET /api/v1/estaciones/{id}/historial`.
* En `POST`, `PUT` y `PATCH /estado`, registrar automáticamente una entrada en `historial_estaciones` (`CREACION`, `EDICION`, `ACTIVACION` o `DESACTIVACION`).
* La columna `geom` (`GEOGRAPHY(PointZ, 4326)`) se mantiene sincronizada automáticamente por el trigger de `init.sql`.

### 3.3 Mediciones, Conversión de Unidades y Umbrales (`mediciones.py`, `umbrales.py`)
* `GET / POST / PATCH / DELETE` para `/api/v1/mediciones/contaminantes` y `/api/v1/mediciones/meteorologia`.
* `POST /api/v1/mediciones/importar`: procesa `.csv`, `.xlsx` o `.xls` fila por fila con `pandas`, haciendo `UPSERT` (`ON CONFLICT (estacion_id, fecha_hora, contaminante) DO UPDATE`) y reportando errores puntuales sin abortar el archivo completo.
* **Normalización de Unidades de Gases (`RF-04.6`):**
  * Si un gas (`NO2`, `SO2`, `CO`, `O3`) se ingresa en una unidad distinta a la canónica definida en `umbrales_configuracion`, convertir a $25^\circ\text{C}$ y $1\text{ atm}$ ($V_m = 24.45\text{ L/mol}$) mediante un helper compartido:
    $$\mu\text{g/m}^3 = \text{ppm} \times \frac{M}{24.45} \times 1000$$
    con pesos moleculares $M$: `NO2 = 46.01`, `SO2 = 64.07`, `CO = 28.01`, `O3 = 48.00`.
* **Dirección del viento (`RF-05.3`):** si se envía `direccion_viento_grados` sin `direccion_cardinal`, derivar automáticamente (`N`, `NE`, `E`, `SE`, `S`, `SO`, `O`, `NO`).
* **Umbrales (`RF-04.10`):** `GET /api/v1/umbrales` y `PATCH /api/v1/umbrales/{contaminante}` (solo `administrador`).

---

## 4. Especificación del Módulo B — Nafate (`RF-01`, `RF-02`, `RF-06`, `RF-07`, `RF-08`)

### 4.1 Geografía (`geografia.py`)
* `GET / POST / PUT / DELETE` para `/api/v1/zonas`: recibe GeoJSON `Polygon`, valida geometría con `shapely.is_valid` y PostGIS `ST_IsValid`.
* `GET / POST / PATCH / DELETE` para `/api/v1/puntos-geograficos` + `POST /api/v1/puntos-geograficos/importar` (`.csv`, `.xlsx`, `.geojson`).

### 4.2 Procesamiento DEM para 3D (`dem.py`, `dem_service.py`)
Para lograr un renderizado 3D fluido y de bajo costo en AWS:
1. `POST /api/v1/dem/subir`: recibe `.tif` o `.asc`, lo guarda en `UPLOAD_DIR` (volumen persistente Docker).
2. Con `rasterio.warp.reproject`, reproyecta a `EPSG:4326` y remuestrea a un máximo de `512×512` píxeles (preservando proporción).
3. Convierte la matriz de elevaciones (en $\text{m.s.n.m.}$) a imagen PNG RGB **Mapzen Terrarium**:
   $$v = z + 32768.0, \quad R = \lfloor v / 256 \rfloor, \quad G = \lfloor v \rfloor \bmod 256, \quad B = \lfloor (v - \lfloor v \rfloor) \times 256 \rfloor$$
4. Genera también una textura PNG hipsométrica (`texture.png`) con gradiente topográfico + sombreado básico (`hillshade` con `numpy.gradient`) para dar relieve visual inmediato.
5. Expone `GET /api/v1/dem`, `GET /api/v1/dem/{id}/heightmap.png`, `GET /api/v1/dem/{id}/texture.png` y `DELETE /api/v1/dem/{id}`.

### 4.3 Motor de Interpolación Espacial (`interpolacion.py`, `interpolacion_service.py`)
Endpoint: `POST /api/v1/mapas/interpolar`
1. Usar exclusivamente `numpy.float64` para todos los arreglos y distancias.
2. Filtrar estaciones activas con lectura del contaminante en `fecha_hora ± tolerancia_minutos` (normalizando unidades a la unidad de `umbrales_configuracion`). Exigir mínimo **3 estaciones**; si hay menos, responder HTTP `422`.
3. Generar rejilla regular dentro de `zona_id` (filtrando puntos con `shapely.contains_xy`) o del *bounding box* de las estaciones $+10\%$ de margen.
4. **IDW:** `scipy.spatial.cKDTree`, pesos $w_i = 1 / d(x_0, x_i)^p$; si $d = 0$ asignar $Z(x_i)$ exacto.
5. **Kriging Ordinario:** `pykrige.ok.OrdinaryKriging(..., coordinates_type="geographic")`, devolviendo valor estimado y varianza.
6. Separar obligatoriamente la respuesta en `"mediciones_reales"` (`"tipo_dato": "medido"`) y `"superficie_interpolada"` (`"tipo_dato": "estimado"`), clasificando cada valor contra `umbrales_configuracion`.

### 4.4 Analítica y Comparación Temporal (`analitica.py`)
* `GET /api/v1/analitica/zonas-criticas`: estadísticas (`minimo`, `maximo`, `promedio`, `desviacion_estandar`), ranking de estaciones y puntos críticos (`>= nivel_critico`).
* `GET /api/v1/analitica/comparar`: agregación con `date_trunc` en PostgreSQL (`dia`, `semana`, `mes`, `anio` — mapeando `anio` a `'year'`) y cálculo de variación porcentual.
* `GET /api/v1/analitica/correlacion-meteo`: `JOIN` temporal entre `mediciones_contaminantes` y `mediciones_meteorologicas` por estación.

---

## 5. Guía de Despliegue en AWS EC2 con HTTPS (Responsable: Nafate)
1. Lanzar instancia **AWS EC2** (Ubuntu Server 24.04 LTS, mínimo `t3.small` por NumPy/SciPy/Rasterio).
2. En el *Security Group*, abrir puertos `80` (HTTP para redirección y Certbot) y `443` (HTTPS público) desde Internet, y `22` (SSH) **solo desde la IP del administrador**. *No exponer `8000` públicamente en producción.*
3. Configurar el dominio `atmosmap.ddns.net` en No-IP apuntando a la **IP elástica pública** de EC2 (`100.30.69.210`); verificar con `Resolve-DnsName atmosmap.ddns.net` o `nslookup atmosmap.ddns.net`.
4. Instalar Docker + Docker Compose, Nginx y Certbot:
   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 nginx certbot python3-certbot-nginx
   ```
5. Clonar el repositorio, crear `.env` en la raíz con la `DATABASE_URL` de RDS y el dominio de Vercel:
   ```env
   DATABASE_URL=postgresql+asyncpg://<user>:<pass>@<rds-endpoint>:5432/atmosmap?ssl=require
   JWT_SECRET=<openssl rand -hex 32>
   CORS_ORIGINS=https://atmos-map-eight.vercel.app,http://localhost:5173
   CORS_ORIGIN_REGEX=^https://atmos-map-[a-z0-9-]+\.vercel\.app$
   UPLOAD_DIR=/app/uploads
   ```
   > Si la contraseña de RDS contiene `@ : / ? # % &`, debe ir codificada en la URL
   > (`urllib.parse.quote`); de lo contrario SQLAlchemy interpreta mal la cadena y
   > responde `password authentication failed`. No usar comillas alrededor del valor.
6. Levantar solo el backend (sin PostgreSQL local) con el compose de producción; publica en `127.0.0.1:8000` y conserva `/app/uploads` en un volumen:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
   > **Importante:** `env_file` se aplica solo al **crear** el contenedor. Después de
   > editar `.env` hay que recrearlo con `--force-recreate`; `restart` o `up -d` sin
   > recrear mantienen las variables viejas y el aviso de `JWT_SECRET` seguirá
   > apareciendo aunque el archivo ya esté correcto:
   > ```bash
   > docker compose -f docker-compose.prod.yml up -d --force-recreate
   > docker compose -f docker-compose.prod.yml exec backend \
   >   python -c "from app.core.config import settings; print(len(settings.JWT_SECRET), settings.is_dev_jwt_secret)"
   > ```
   > El comando debe imprimir `64 False`. Si imprime `True`, revisar `.env`:
7. Copiar `backend/nginx/atmosmap.conf` en `/etc/nginx/sites-available/atmosmap`, ajustar `server_name` y habilitar el sitio. El backend nunca debe publicarse directamente en `8000`.
   > Si el `cp` responde `No such file or directory`, Nginx no está instalado:
   > `sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx`.
8. Emitir certificado TLS gratuito con Let's Encrypt:
   ```bash
   sudo certbot --nginx -d atmosmap.ddns.net
   ```
9. Validar en vivo `https://atmosmap.ddns.net/docs` y `https://atmosmap.ddns.net/api/v1/health`.
10. Verificar conectividad pública: desde tu equipo, `curl -I http://atmosmap.ddns.net` debe responder (aunque sea `502` mientras el backend no esté listo). Si da *Could not connect*, revisar que Nginx esté activo (`sudo systemctl status nginx`) y que el Security Group permita `80` y `443` desde `0.0.0.0/0`. El puerto `22` debe quedar restringido a la IP del administrador.

### Checklist del día de la presentación

El frontend vive en Vercel y siempre está disponible, pero **la API solo funciona si la
EC2 y la instancia de RDS están encendidas**. En *AWS Academy Learner Lab* hay que
volver a encenderlas cada sesión; no basta con abrir el laboratorio.

1. **Start Lab** y esperar a que el indicador esté en verde.
2. En la consola de EC2, comprobar que la instancia está en estado `Running`.
3. En la consola de RDS, comprobar que `atmosmap-db` está en estado `Available`; si está
   `Stopped`, usar **Actions → Start**. Tarda entre 5 y 10 minutos en aceptar conexiones.
4. Comprobar que la IP elástica `100.30.69.210` sigue asociada a la instancia. Si el
   laboratorio la reasignó, actualizar el host `atmosmap` en No-IP con la nueva IP
   (`curl -s https://checkip.amazonaws.com` en la EC2).
5. En la EC2, ejecutar el verificador; si todo sale `[ OK ]`, no hay nada más que hacer:
   ```bash
   cd ~/AtmosMap
   bash backend/scripts/preflight_demo.sh
   ```
6. Desde el equipo de la presentación, abrir el frontend y confirmar el inicio de sesión:
   `https://atmos-map-eight.vercel.app`.

Docker tiene `restart: unless-stopped` y Nginx está habilitado con `systemctl`, por lo que
el backend arranca solo al encender la instancia. Solo hay que intervenir si el script
marca `[FALLO]`:

| Fallo del script | Comando |
| :--- | :--- |
| `docker detenido` | `sudo systemctl start docker` |
| `atmosmap_api no existe` | `docker compose -f docker-compose.prod.yml up -d` |
| `la API no responde` | `docker compose -f docker-compose.prod.yml logs --tail=50 backend` |
| `nginx detenido` | `sudo systemctl start nginx` |
| `el DNS no coincide` | Actualizar el host en No-IP con `curl -s https://checkip.amazonaws.com` |

> La sesión del laboratorio tiene duración limitada y se cierra sola. Para una
> presentación de las 9:00 a.m. conviene **iniciar el laboratorio esa misma mañana**
> (unos 20 minutos antes), no el día anterior.
