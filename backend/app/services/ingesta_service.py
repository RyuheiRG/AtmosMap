"""Servicio de ingesta masiva: CSV/Excel, validación, normalización de unidades y UPSERT.

Responsable: Ryoko (Módulo A - RF-04, RF-05)
"""

import io
from decimal import Decimal
from typing import Literal

import pandas as pd
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.estaciones import Estacion
from app.models.mediciones_contaminantes import MedicionContaminante
from app.models.mediciones_meteorologicas import MedicionMeteorologica
from app.models.umbrales_configuracion import UmbralConfiguracion
from app.schemas.mediciones import ImportarMedicionesError, ImportarMedicionesResponse


# Pesos moleculares para conversión ppm -> µg/m³ a 25°C y 1 atm (Vm = 24.45 L/mol)
PESOS_MOLECULARES = {
    "NO2": 46.01,
    "SO2": 64.07,
    "CO": 28.01,
    "O3": 48.00,
}
VM = 24.45  # Volumen molar a 25°C, 1 atm (L/mol)


def ppm_a_ug_m3(ppm: float, contaminante: str) -> float:
    """Convierte ppm a µg/m³ usando peso molecular."""
    m = PESOS_MOLECULARES.get(contaminante.upper())
    if m is None:
        raise ValueError(f"Contaminante '{contaminante}' no tiene conversión ppm definida")
    return ppm * (m / VM) * 1000


def ug_m3_a_ppm(ug_m3: float, contaminante: str) -> float:
    """Convierte µg/m³ a ppm."""
    m = PESOS_MOLECULARES.get(contaminante.upper())
    if m is None:
        raise ValueError(f"Contaminante '{contaminante}' no tiene conversión ppm definida")
    return ug_m3 / ((m / VM) * 1000)


def normalizar_unidad_gas(
    valor: float,
    unidad_entrada: str,
    unidad_canonica: str,
    contaminante: str,
) -> float:
    """Normaliza valor a la unidad canónica del umbral."""
    if unidad_entrada == unidad_canonica:
        return valor
    if unidad_entrada == "ppm" and unidad_canonica == "ug/m3":
        return ppm_a_ug_m3(valor, contaminante)
    if unidad_entrada == "ug/m3" and unidad_canonica == "ppm":
        return ug_m3_a_ppm(valor, contaminante)
    raise ValueError(f"Conversión no soportada: {unidad_entrada} -> {unidad_canonica}")


def derivar_direccion_cardinal(grados: float) -> str:
    """Deriva punto cardinal de grados (0-360)."""
    direcciones = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"]
    idx = int((grados + 22.5) / 45) % 8
    return direcciones[idx]


async def validar_estacion_existe(db: AsyncSession, codigo_estacion: str) -> Estacion | None:
    result = await db.execute(select(Estacion).where(Estacion.codigo == codigo_estacion))
    return result.scalar_one_or_none()


async def obtener_umbral_canonico(db: AsyncSession, contaminante: str) -> UmbralConfiguracion | None:
    result = await db.execute(
        select(UmbralConfiguracion).where(UmbralConfiguracion.contaminante == contaminante)
    )
    return result.scalar_one_or_none()


def leer_archivo(contenido: bytes, filename: str) -> pd.DataFrame:
    """Lee CSV, XLSX o XLS a DataFrame."""
    ext = filename.lower().split(".")[-1]
    if ext == "csv":
        return pd.read_csv(io.BytesIO(contenido), dtype=str, keep_default_na=False)
    if ext in ("xlsx", "xls"):
        return pd.read_excel(io.BytesIO(contenido), dtype=str, keep_default_na=False)
    raise ValueError("Formato no soportado. Use .csv, .xlsx o .xls")


def validar_fila_contaminante(
    fila: dict,
    num_fila: int,
    estacion: Estacion,
    umbral: UmbralConfiguracion | None,
) -> tuple[dict | None, ImportarMedicionesError | None]:
    """Valida y normaliza una fila de contaminante. Retorna (datos_limpios, error)."""
    try:
        # Campos obligatorios
        codigo_estacion = fila.get("codigo_estacion", "").strip()
        fecha_hora_str = fila.get("fecha_hora", "").strip()
        contaminante = fila.get("contaminante", "").strip()
        valor_str = fila.get("valor", "").strip()
        unidad = fila.get("unidad", "").strip().lower()

        if not all([codigo_estacion, fecha_hora_str, contaminante, valor_str, unidad]):
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo="Faltan campos obligatorios (codigo_estacion, fecha_hora, contaminante, valor, unidad)."
            )

        if contaminante not in ("PM2.5", "PM10", "NO2", "SO2", "CO", "O3"):
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Contaminante '{contaminante}' no válido. Use: PM2.5, PM10, NO2, SO2, CO, O3."
            )

        if unidad not in ("ug/m3", "ppm"):
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Unidad '{unidad}' no válida. Use: ug/m3 o ppm."
            )

        # Validar estación
        if codigo_estacion != estacion.codigo:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Código de estación '{codigo_estacion}' no coincide con el archivo."
            )

        # Parsear valor
        try:
            valor = float(valor_str)
        except ValueError:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Valor '{valor_str}' no es un número válido."
            )

        if valor < 0:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo="El valor debe ser >= 0."
            )

        # Validar rango contra umbral si existe
        if umbral:
            valor_normalizado = normalizar_unidad_gas(valor, unidad, umbral.unidad, contaminante)
            if not (umbral.rango_min_valido <= valor_normalizado <= umbral.rango_max_valido):
                return None, ImportarMedicionesError(
                    fila=num_fila,
                    motivo=(
                        f"Valor {valor_normalizado:.6f} {umbral.unidad} fuera del rango válido "
                        f"[{umbral.rango_min_valido}, {umbral.rango_max_valido}] para {contaminante}."
                    )
                )
        else:
            valor_normalizado = valor  # Sin umbral, no normalizar

        # Parsear fecha
        try:
            fecha_hora = pd.to_datetime(fecha_hora_str, utc=True).to_pydatetime()
        except Exception:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Fecha '{fecha_hora_str}' inválida. Use ISO 8601 UTC (ej: 2026-11-27T14:00:00Z)."
            )

        return {
            "estacion_id": estacion.id,
            "fecha_hora": fecha_hora,
            "contaminante": contaminante,
            "valor": Decimal(str(valor_normalizado)),
            "unidad": umbral.unidad if umbral else unidad,
            "origen_dato": "csv",
        }, None

    except Exception as e:
        return None, ImportarMedicionesError(fila=num_fila, motivo=f"Error inesperado: {e}")


def validar_fila_meteorologica(
    fila: dict,
    num_fila: int,
    estacion: Estacion,
) -> tuple[dict | None, ImportarMedicionesError | None]:
    """Valida y normaliza una fila de meteorología."""
    try:
        codigo_estacion = fila.get("codigo_estacion", "").strip()
        fecha_hora_str = fila.get("fecha_hora", "").strip()

        if not codigo_estacion or not fecha_hora_str:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo="Faltan campos obligatorios (codigo_estacion, fecha_hora)."
            )

        if codigo_estacion != estacion.codigo:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Código de estación '{codigo_estacion}' no coincide."
            )

        # Campos opcionales
        temp_str = fila.get("temperatura_c", "").strip()
        vel_str = fila.get("velocidad_viento", "").strip()
        unidad_viento = fila.get("unidad_viento", "m/s").strip().lower()
        dir_grados_str = fila.get("direccion_viento_grados", "").strip()
        dir_cardinal = fila.get("direccion_cardinal", "").strip().upper()

        # Parsear fecha
        try:
            fecha_hora = pd.to_datetime(fecha_hora_str, utc=True).to_pydatetime()
        except Exception:
            return None, ImportarMedicionesError(
                fila=num_fila,
                motivo=f"Fecha '{fecha_hora_str}' inválida. Use ISO 8601 UTC."
            )

        # Temperatura
        temperatura_c = None
        if temp_str:
            try:
                temperatura_c = float(temp_str)
                if not -60 <= temperatura_c <= 65:
                    return None, ImportarMedicionesError(
                        fila=num_fila, motivo="Temperatura fuera de rango [-60, 65]."
                    )
            except ValueError:
                return None, ImportarMedicionesError(fila=num_fila, motivo="Temperatura inválida.")

        # Velocidad viento
        velocidad_viento = None
        if vel_str:
            try:
                velocidad_viento = float(vel_str)
                if not 0 <= velocidad_viento <= 200:
                    return None, ImportarMedicionesError(
                        fila=num_fila, motivo="Velocidad viento fuera de rango [0, 200]."
                    )
            except ValueError:
                return None, ImportarMedicionesError(fila=num_fila, motivo="Velocidad viento inválida.")

        if unidad_viento not in ("m/s", "km/h"):
            return None, ImportarMedicionesError(
                fila=num_fila, motivo="Unidad viento debe ser 'm/s' o 'km/h'."
            )

        # Dirección viento
        direccion_viento_grados = None
        if dir_grados_str:
            try:
                direccion_viento_grados = float(dir_grados_str)
                if not 0 <= direccion_viento_grados <= 360:
                    return None, ImportarMedicionesError(
                        fila=num_fila, motivo="Dirección viento grados fuera de rango [0, 360]."
                    )
            except ValueError:
                return None, ImportarMedicionesError(fila=num_fila, motivo="Dirección viento grados inválida.")

        # Cardinal: derivar si no viene pero hay grados
        if not dir_cardinal and direccion_viento_grados is not None:
            dir_cardinal = derivar_direccion_cardinal(direccion_viento_grados)
        elif dir_cardinal and dir_cardinal not in ("N", "NE", "E", "SE", "S", "SO", "O", "NO"):
            return None, ImportarMedicionesError(
                fila=num_fila, motivo=f"Dirección cardinal '{dir_cardinal}' no válida."
            )

        return {
            "estacion_id": estacion.id,
            "fecha_hora": fecha_hora,
            "temperatura_c": Decimal(str(temperatura_c)) if temperatura_c is not None else None,
            "velocidad_viento": Decimal(str(velocidad_viento)) if velocidad_viento is not None else None,
            "unidad_viento": unidad_viento,
            "direccion_viento_grados": (
                Decimal(str(direccion_viento_grados)) if direccion_viento_grados is not None else None
            ),
            "direccion_cardinal": dir_cardinal or None,
        }, None

    except Exception as e:
        return None, ImportarMedicionesError(fila=num_fila, motivo=f"Error inesperado: {e}")


async def importar_mediciones_contaminantes(
    db: AsyncSession,
    archivo_bytes: bytes,
    filename: str,
    registrado_por: str | None = None,
) -> ImportarMedicionesResponse:
    """Importa mediciones de contaminantes desde CSV/Excel con UPSERT."""
    df = leer_archivo(archivo_bytes, filename)
    errores: list[ImportarMedicionesError] = []
    insertados = 0

    # Validar que todas las filas tengan la misma estación
    codigos = df["codigo_estacion"].dropna().unique()
    if len(codigos) != 1:
        errores.append(ImportarMedicionesError(
            fila=0, motivo=f"El archivo debe contener una sola estación. Encontrados: {list(codigos)}"
        ))
        return ImportarMedicionesResponse(insertados=0, errores=errores)

    codigo_estacion = codigos[0].strip()
    estacion = await validar_estacion_existe(db, codigo_estacion)
    if not estacion:
        errores.append(ImportarMedicionesError(fila=0, motivo=f"Estación '{codigo_estacion}' no existe."))
        return ImportarMedicionesResponse(insertados=0, errores=errores)

    # Cargar umbral para validación y normalización
    contaminantes_unicos = df["contaminante"].dropna().unique()
    umbrales = {}
    for cont in contaminantes_unicos:
        umbral = await obtener_umbral_canonico(db, cont.strip())
        if umbral:
            umbrales[cont.strip()] = umbral

    # Procesar fila por fila
    for idx, row in df.iterrows():
        num_fila = idx + 2  # +1 header, +1 base 1
        fila_dict = row.to_dict()
        contaminante = fila_dict.get("contaminante", "").strip()
        umbral = umbrales.get(contaminante)

        datos_limpios, error = validar_fila_contaminante(fila_dict, num_fila, estacion, umbral)
        if error:
            errores.append(error)
            continue

        # UPSERT
        stmt = pg_insert(MedicionContaminante).values(
            estacion_id=datos_limpios["estacion_id"],
            fecha_hora=datos_limpios["fecha_hora"],
            contaminante=datos_limpios["contaminante"],
            valor=datos_limpios["valor"],
            unidad=datos_limpios["unidad"],
            origen_dato=datos_limpios["origen_dato"],
            registrado_por=registrado_por,
        )
        stmt = stmt.on_conflict_do_update(
            index_elements=["estacion_id", "fecha_hora", "contaminante"],
            set_={
                "valor": stmt.excluded.valor,
                "unidad": stmt.excluded.unidad,
                "origen_dato": stmt.excluded.origen_dato,
                "registrado_por": stmt.excluded.registrado_por,
                "actualizado_en": func.now(),
            },
        )
        await db.execute(stmt)
        insertados += 1

    await db.commit()
    return ImportarMedicionesResponse(insertados=insertados, errores=errores)


async def importar_mediciones_meteorologicas(
    db: AsyncSession,
    archivo_bytes: bytes,
    filename: str,
    registrado_por: str | None = None,
) -> ImportarMedicionesResponse:
    """Importa mediciones meteorológicas desde CSV/Excel con UPSERT."""
    df = leer_archivo(archivo_bytes, filename)
    errores: list[ImportarMedicionesError] = []
    insertados = 0

    codigos = df["codigo_estacion"].dropna().unique()
    if len(codigos) != 1:
        errores.append(ImportarMedicionesError(
            fila=0, motivo=f"El archivo debe contener una sola estación. Encontrados: {list(codigos)}"
        ))
        return ImportarMedicionesResponse(insertados=0, errores=errores)

    codigo_estacion = codigos[0].strip()
    estacion = await validar_estacion_existe(db, codigo_estacion)
    if not estacion:
        errores.append(ImportarMedicionesError(fila=0, motivo=f"Estación '{codigo_estacion}' no existe."))
        return ImportarMedicionesResponse(insertados=0, errores=errores)

    for idx, row in df.iterrows():
        num_fila = idx + 2
        fila_dict = row.to_dict()
        datos_limpios, error = validar_fila_meteorologica(fila_dict, num_fila, estacion)
        if error:
            errores.append(error)
            continue

        stmt = pg_insert(MedicionMeteorologica).values(
            estacion_id=datos_limpios["estacion_id"],
            fecha_hora=datos_limpios["fecha_hora"],
            temperatura_c=datos_limpios["temperatura_c"],
            velocidad_viento=datos_limpios["velocidad_viento"],
            unidad_viento=datos_limpios["unidad_viento"],
            direccion_viento_grados=datos_limpios["direccion_viento_grados"],
            direccion_cardinal=datos_limpios["direccion_cardinal"],
            registrado_por=registrado_por,
        )
        stmt = stmt.on_conflict_do_update(
            index_elements=["estacion_id", "fecha_hora"],
            set_={
                "temperatura_c": stmt.excluded.temperatura_c,
                "velocidad_viento": stmt.excluded.velocidad_viento,
                "unidad_viento": stmt.excluded.unidad_viento,
                "direccion_viento_grados": stmt.excluded.direccion_viento_grados,
                "direccion_cardinal": stmt.excluded.direccion_cardinal,
                "registrado_por": stmt.excluded.registrado_por,
                "actualizado_en": func.now(),
            },
        )
        await db.execute(stmt)
        insertados += 1

    await db.commit()
    return ImportarMedicionesResponse(insertados=insertados, errores=errores)


# Import func for upsert
from sqlalchemy import func