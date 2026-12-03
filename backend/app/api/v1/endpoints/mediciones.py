"""Endpoints Mediciones Contaminantes y Meteorología (Módulo A - Ryoko).

GET    /api/v1/mediciones/contaminantes
POST   /api/v1/mediciones/contaminantes
PATCH  /api/v1/mediciones/contaminantes/{id}
DELETE /api/v1/mediciones/contaminantes/{id}
POST   /api/v1/mediciones/importar
GET    /api/v1/mediciones/meteorologia
POST   /api/v1/mediciones/meteorologia
PATCH  /api/v1/mediciones/meteorologia/{id}
DELETE /api/v1/mediciones/meteorologia/{id}
"""

from datetime import datetime
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_async_session
from app.core.security import RequireTecnicoOrAdmin, RequireAnyAuth
from app.models.mediciones_contaminantes import MedicionContaminante
from app.models.mediciones_meteorologicas import MedicionMeteorologica
from app.models.estaciones import Estacion
from app.models.umbrales_configuracion import UmbralConfiguracion
from app.schemas.mediciones import (
    ImportarMedicionesResponse,
    MedicionContaminanteCreate,
    MedicionContaminanteOut,
    MedicionContaminanteUpdate,
    MedicionMeteorologicaCreate,
    MedicionMeteorologicaOut,
    MedicionMeteorologicaUpdate,
)
from app.services.ingesta_service import importar_mediciones_contaminantes, importar_mediciones_meteorologicas

router = APIRouter(prefix="/mediciones", tags=["Mediciones"])


# ==================== CONTAMINANTES ====================

@router.get("/contaminantes", response_model=list[MedicionContaminanteOut])
async def listar_mediciones_contaminantes(
    estacion_id: Optional[UUID] = Query(None),
    contaminante: Optional[str] = Query(None),
    fecha_inicio: Optional[datetime] = Query(None),
    fecha_fin: Optional[datetime] = Query(None),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),
):
    """Lista mediciones de contaminantes con filtros."""
    stmt = select(MedicionContaminante).order_by(MedicionContaminante.fecha_hora.desc())

    if estacion_id:
        stmt = stmt.where(MedicionContaminante.estacion_id == estacion_id)
    if contaminante:
        stmt = stmt.where(MedicionContaminante.contaminante == contaminante)
    if fecha_inicio:
        stmt = stmt.where(MedicionContaminante.fecha_hora >= fecha_inicio)
    if fecha_fin:
        stmt = stmt.where(MedicionContaminante.fecha_hora <= fecha_fin)

    stmt = stmt.limit(limit).offset(offset)
    result = await db.execute(stmt)
    mediciones = result.scalars().all()

    # Añadir tipo_dato = "medido" a cada respuesta
    return [MedicionContaminanteOut.model_validate(m, update={"tipo_dato": "medido"}) for m in mediciones]


@router.post("/contaminantes", response_model=MedicionContaminanteOut, status_code=status.HTTP_201_CREATED)
async def crear_medicion_contaminante(
    data: MedicionContaminanteCreate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Registra una medición de contaminante manual."""
    # Validar estación
    result = await db.execute(select(Estacion).where(Estacion.id == data.estacion_id))
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")
    if not estacion.activa:
        raise HTTPException(status_code=400, detail="La estación está inactiva.")

    # Validar y normalizar unidad contra umbral canónico
    result = await db.execute(
        select(UmbralConfiguracion).where(UmbralConfiguracion.contaminante == data.contaminante)
    )
    umbral = result.scalar_one_or_none()
    valor_final = data.valor
    unidad_final = data.unidad
    if umbral:
        from app.services.ingesta_service import normalizar_unidad_gas
        try:
            valor_final = normalizar_unidad_gas(data.valor, data.unidad, umbral.unidad, data.contaminante)
            unidad_final = umbral.unidad
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    # Validar rango
    if umbral:
        if not (umbral.rango_min_valido <= valor_final <= umbral.rango_max_valido):
            raise HTTPException(
                status_code=400,
                detail=f"Valor {valor_final} {unidad_final} fuera de rango [{umbral.rango_min_valido}, {umbral.rango_max_valid}] para {data.contaminante}.",
            )

    # Verificar duplicado (unique constraint lo maneja, pero mejor mensaje)
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    stmt = pg_insert(MedicionContaminante).values(
        estacion_id=data.estacion_id,
        fecha_hora=data.fecha_hora,
        contaminante=data.contaminante,
        valor=valor_final,
        unidad=unidad_final,
        origen_dato=data.origen_dato,
        registrado_por=usuario.id,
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
    await db.commit()

    # Retornar creado
    result = await db.execute(
        select(MedicionContaminante).where(
            MedicionContaminante.estacion_id == data.estacion_id,
            MedicionContaminante.fecha_hora == data.fecha_hora,
            MedicionContaminante.contaminante == data.contaminante,
        )
    )
    med = result.scalar_one()
    return MedicionContaminanteOut.model_validate(med, update={"tipo_dato": "medido"})


@router.patch("/contaminantes/{medicion_id}", response_model=MedicionContaminanteOut)
async def actualizar_medicion_contaminante(
    medicion_id: int,
    data: MedicionContaminanteUpdate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Actualiza una medición de contaminante."""
    result = await db.execute(select(MedicionContaminante).where(MedicionContaminante.id == medicion_id))
    med = result.scalar_one_or_none()
    if not med:
        raise HTTPException(status_code=404, detail="Medición no encontrada.")

    update_data = data.model_dump(exclude_unset=True)
    if "valor" in update_data or "unidad" in update_data:
        # Revalidar contra umbral
        result = await db.execute(
            select(UmbralConfiguracion).where(UmbralConfiguracion.contaminante == med.contaminante)
        )
        umbral = result.scalar_one_or_none()
        valor = update_data.get("valor", float(med.valor))
        unidad = update_data.get("unidad", med.unidad)
        if umbral:
            from app.services.ingesta_service import normalizar_unidad_gas
            try:
                valor = normalizar_unidad_gas(valor, unidad, umbral.unidad, med.contaminante)
                unidad = umbral.unidad
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
            if not (umbral.rango_min_valido <= valor <= umbral.rango_max_valido):
                raise HTTPException(status_code=400, detail="Valor fuera de rango válido.")
        update_data["valor"] = valor
        update_data["unidad"] = unidad

    for field, value in update_data.items():
        setattr(med, field, value)

    await db.commit()
    await db.refresh(med)
    return MedicionContaminanteOut.model_validate(med, update={"tipo_dato": "medido"})


@router.delete("/contaminantes/{medicion_id}", status_code=status.HTTP_200_OK)
async def eliminar_medicion_contaminante(
    medicion_id: int,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Elimina una medición de contaminante."""
    result = await db.execute(select(MedicionContaminante).where(MedicionContaminante.id == medicion_id))
    med = result.scalar_one_or_none()
    if not med:
        raise HTTPException(status_code=404, detail="Medición no encontrada.")
    await db.delete(med)
    await db.commit()
    return {"detail": "Medición eliminada correctamente."}


@router.post("/importar", response_model=ImportarMedicionesResponse)
async def importar_mediciones(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Importa mediciones desde CSV/Excel (contaminantes o meteorología).

    El endpoint detecta automáticamente el tipo por columnas:
    - Contaminantes: codigo_estacion, fecha_hora, contaminante, valor, unidad
    - Meteorología: codigo_estacion, fecha_hora, temperatura_c, velocidad_viento, unidad_viento, direccion_viento_grados, direccion_cardinal
    """
    contenido = await file.read()
    if not contenido:
        raise HTTPException(status_code=400, detail="Archivo vacío.")

    # Detectar tipo por columnas
    import pandas as pd
    import io
    ext = file.filename.lower().split(".")[-1]
    if ext == "csv":
        df = pd.read_csv(io.BytesIO(contenido), nrows=1, dtype=str)
    elif ext in ("xlsx", "xls"):
        df = pd.read_excel(io.BytesIO(contenido), nrows=1, dtype=str)
    else:
        raise HTTPException(status_code=400, detail="Formato no soportado. Use .csv, .xlsx o .xls")

    columnas = set(df.columns.str.lower())
    if {"contaminante", "valor", "unidad"}.issubset(columnas):
        return await importar_mediciones_contaminantes(db, contenido, file.filename, str(usuario.id))
    elif {"temperatura_c", "velocidad_viento"}.intersection(columnas):
        return await importar_mediciones_meteorologicas(db, contenido, file.filename, str(usuario.id))
    else:
        raise HTTPException(
            status_code=400,
            detail="Columnas no reconocidas. Para contaminantes: codigo_estacion, fecha_hora, contaminante, valor, unidad. Para meteorología: codigo_estacion, fecha_hora, temperatura_c, velocidad_viento, unidad_viento, direccion_viento_grados, direccion_cardinal.",
        )


# ==================== METEOROLOGÍA ====================

@router.get("/meteorologia", response_model=list[MedicionMeteorologicaOut])
async def listar_mediciones_meteorologicas(
    estacion_id: Optional[UUID] = Query(None),
    fecha_inicio: Optional[datetime] = Query(None),
    fecha_fin: Optional[datetime] = Query(None),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),
):
    """Lista mediciones meteorológicas con filtros."""
    stmt = select(MedicionMeteorologica).order_by(MedicionMeteorologica.fecha_hora.desc())

    if estacion_id:
        stmt = stmt.where(MedicionMeteorologica.estacion_id == estacion_id)
    if fecha_inicio:
        stmt = stmt.where(MedicionMeteorologica.fecha_hora >= fecha_inicio)
    if fecha_fin:
        stmt = stmt.where(MedicionMeteorologica.fecha_hora <= fecha_fin)

    stmt = stmt.limit(limit).offset(offset)
    result = await db.execute(stmt)
    return [MedicionMeteorologicaOut.model_validate(m) for m in result.scalars().all()]


@router.post("/meteorologia", response_model=MedicionMeteorologicaOut, status_code=status.HTTP_201_CREATED)
async def crear_medicion_meteorologica(
    data: MedicionMeteorologicaCreate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Registra una medición meteorológica manual."""
    # Validar estación
    result = await db.execute(select(Estacion).where(Estacion.id == data.estacion_id))
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")
    if not estacion.activa:
        raise HTTPException(status_code=400, detail="La estación está inactiva.")

    # Derivar cardinal si no viene pero hay grados
    from app.services.ingesta_service import derivar_direccion_cardinal
    dir_cardinal = data.direccion_cardinal
    if not dir_cardinal and data.direccion_viento_grados is not None:
        dir_cardinal = derivar_direccion_cardinal(data.direccion_viento_grados)

    from sqlalchemy.dialects.postgresql import insert as pg_insert
    stmt = pg_insert(MedicionMeteorologica).values(
        estacion_id=data.estacion_id,
        fecha_hora=data.fecha_hora,
        temperatura_c=data.temperatura_c,
        velocidad_viento=data.velocidad_viento,
        unidad_viento=data.unidad_viento,
        direccion_viento_grados=data.direccion_viento_grados,
        direccion_cardinal=dir_cardinal,
        registrado_por=usuario.id,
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
    await db.commit()

    result = await db.execute(
        select(MedicionMeteorologica).where(
            MedicionMeteorologica.estacion_id == data.estacion_id,
            MedicionMeteorologica.fecha_hora == data.fecha_hora,
        )
    )
    return MedicionMeteorologicaOut.model_validate(result.scalar_one())


@router.patch("/meteorologia/{medicion_id}", response_model=MedicionMeteorologicaOut)
async def actualizar_medicion_meteorologica(
    medicion_id: int,
    data: MedicionMeteorologicaUpdate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Actualiza una medición meteorológica."""
    result = await db.execute(select(MedicionMeteorologica).where(MedicionMeteorologica.id == medicion_id))
    med = result.scalar_one_or_none()
    if not med:
        raise HTTPException(status_code=404, detail="Medición no encontrada.")

    update_data = data.model_dump(exclude_unset=True)
    if "direccion_viento_grados" in update_data and "direccion_cardinal" not in update_data:
        from app.services.ingesta_service import derivar_direccion_cardinal
        update_data["direccion_cardinal"] = derivar_direccion_cardinal(update_data["direccion_viento_grados"])

    for field, value in update_data.items():
        setattr(med, field, value)

    await db.commit()
    await db.refresh(med)
    return MedicionMeteorologicaOut.model_validate(med)


@router.delete("/meteorologia/{medicion_id}", status_code=status.HTTP_200_OK)
async def eliminar_medicion_meteorologica(
    medicion_id: int,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Elimina una medición meteorológica."""
    result = await db.execute(select(MedicionMeteorologica).where(MedicionMeteorologica.id == medicion_id))
    med = result.scalar_one_or_none()
    if not med:
        raise HTTPException(status_code=404, detail="Medición no encontrada.")
    await db.delete(med)
    await db.commit()
    return {"detail": "Medición eliminada correctamente."}