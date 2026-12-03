"""Endpoints CRUD Estaciones (Módulo A - Ryoko).

GET    /api/v1/estaciones
GET    /api/v1/estaciones/{id}
POST   /api/v1/estaciones
PUT    /api/v1/estaciones/{id}
PATCH  /api/v1/estaciones/{id}/estado
GET    /api/v1/estaciones/{id}/historial
"""

from datetime import datetime, timedelta
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_async_session
from app.core.security import RequireTecnicoOrAdmin, RequireAnyAuth
from app.models.estaciones import Estacion, HistorialEstacion
from app.models.mediciones_contaminantes import MedicionContaminante
from app.models.mediciones_meteorologicas import MedicionMeteorologica
from app.models.umbrales_configuracion import UmbralConfiguracion
from app.schemas.estaciones import (
    EstacionCreate,
    EstacionEstadoRequest,
    EstacionHistorialOut,
    EstacionOut,
    EstacionUpdate,
    HistorialEventoOut,
    MedicionRecienteOut,
)

router = APIRouter(prefix="/estaciones", tags=["Estaciones"])


@router.get("", response_model=list[EstacionOut])
async def listar_estaciones(
    activa: Optional[bool] = Query(None),
    zona_id: Optional[UUID] = Query(None),
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),
):
    """Lista estaciones con filtros opcionales."""
    stmt = select(Estacion).options(selectinload(Estacion.rol))  # rol no existe, quitar

    # Corregir: Estacion no tiene relación rol, tiene zona
    stmt = select(Estacion).options(selectinload(Estacion.zona))

    if activa is not None:
        stmt = stmt.where(Estacion.activa == activa)
    if zona_id:
        stmt = stmt.where(Estacion.zona_id == zona_id)

    stmt = stmt.order_by(Estacion.codigo)
    result = await db.execute(stmt)
    estaciones = result.scalars().all()
    return [EstacionOut.model_validate(e) for e in estaciones]


@router.get("/{estacion_id}", response_model=EstacionOut)
async def obtener_estacion(
    estacion_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),
):
    """Obtiene una estación por ID."""
    from sqlalchemy.orm import selectinload

    stmt = select(Estacion).options(selectinload(Estacion.zona)).where(Estacion.id == estacion_id)
    result = await db.execute(stmt)
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")
    return EstacionOut.model_validate(estacion)


@router.post("", response_model=EstacionOut, status_code=status.HTTP_201_CREATED)
async def crear_estacion(
    data: EstacionCreate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Crea una nueva estación y registra en historial."""
    # Verificar código único
    result = await db.execute(select(Estacion).where(Estacion.codigo == data.codigo))
    if result.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El código '{data.codigo}' ya existe.",
        )

    # Verificar zona si se proporciona
    if data.zona_id:
        from app.models.zonas_estudio import ZonaEstudio
        result = await db.execute(select(ZonaEstudio).where(ZonaEstudio.id == data.zona_id))
        if not result.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Zona de estudio no encontrada.")

    estacion = Estacion(
        **data.model_dump(),
        creado_por=usuario.id,
    )
    db.add(estacion)
    await db.flush()  # Para obtener ID

    # Registrar en historial
    historial = HistorialEstacion(
        estacion_id=estacion.id,
        accion="CREACION",
        detalle=f"Estación creada por {usuario.nombre_completo}",
        usuario_id=usuario.id,
    )
    db.add(historial)
    await db.commit()
    await db.refresh(estacion, ["zona"])
    return EstacionOut.model_validate(estacion)


@router.put("/{estacion_id}", response_model=EstacionOut)
async def actualizar_estacion(
    estacion_id: UUID,
    data: EstacionUpdate,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Actualiza una estación completamente y registra en historial."""
    from sqlalchemy.orm import selectinload

    stmt = select(Estacion).options(selectinload(Estacion.zona)).where(Estacion.id == estacion_id)
    result = await db.execute(stmt)
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")

    # Verificar zona si se proporciona
    if data.zona_id is not None:
        if data.zona_id:
            from app.models.zonas_estudio import ZonaEstudio
            result = await db.execute(select(ZonaEstudio).where(ZonaEstudio.id == data.zona_id))
            if not result.scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Zona de estudio no encontrada.")

    # Guardar valores anteriores para historial
    cambios = []
    update_data = data.model_dump(exclude_unset=True)
    for field, new_value in update_data.items():
        old_value = getattr(estacion, field)
        if old_value != new_value:
            cambios.append(f"{field}: {old_value} -> {new_value}")
            setattr(estacion, field, new_value)

    if cambios:
        historial = HistorialEstacion(
            estacion_id=estacion.id,
            accion="EDICION",
            detalle="; ".join(cambios),
            usuario_id=usuario.id,
        )
        db.add(historial)

    await db.commit()
    await db.refresh(estacion, ["zona"])
    return EstacionOut.model_validate(estacion)


@router.patch("/{estacion_id}/estado", response_model=EstacionOut)
async def cambiar_estado_estacion(
    estacion_id: UUID,
    data: EstacionEstadoRequest,
    db: AsyncSession = Depends(get_async_session),
    usuario: Usuario = Depends(RequireTecnicoOrAdmin),
):
    """Activa/desactiva una estación y registra en historial."""
    from sqlalchemy.orm import selectinload

    stmt = select(Estacion).options(selectinload(Estacion.zona)).where(Estacion.id == estacion_id)
    result = await db.execute(stmt)
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")

    if estacion.activa == data.activa:
        raise HTTPException(status_code=400, detail=f"La estación ya está {'activa' if data.activa else 'inactiva'}.")

    accion = "ACTIVACION" if data.activa else "DESACTIVACION"
    detalle = data.detalle or f"Estación {'activada' if data.activa else 'desactivada'} por {usuario.nombre_completo}"

    estacion.activa = data.activa
    historial = HistorialEstacion(
        estacion_id=estacion.id,
        accion=accion,
        detalle=detalle,
        usuario_id=usuario.id,
    )
    db.add(historial)
    await db.commit()
    await db.refresh(estacion, ["zona"])
    return EstacionOut.model_validate(estacion)


@router.get("/{estacion_id}/historial", response_model=EstacionHistorialOut)
async def historial_estacion(
    estacion_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),
):
    """Retorna historial de la estación + últimas mediciones."""
    from sqlalchemy.orm import selectinload

    # Estación
    stmt = select(Estacion).options(selectinload(Estacion.zona)).where(Estacion.id == estacion_id)
    result = await db.execute(stmt)
    estacion = result.scalar_one_or_none()
    if not estacion:
        raise HTTPException(status_code=404, detail="Estación no encontrada.")

    # Historial
    result = await db.execute(
        select(HistorialEstacion)
        .where(HistorialEstacion.estacion_id == estacion_id)
        .order_by(HistorialEstacion.fecha_hora.desc())
        .limit(50)
    )
    eventos = [HistorialEventoOut.model_validate(e) for e in result.scalars().all()]

    # Últimas mediciones contaminantes (último registro por contaminante)
    subq = (
        select(
            MedicionContaminante.contaminante,
            func.max(MedicionContaminante.fecha_hora).label("max_fecha"),
        )
        .where(MedicionContaminante.estacion_id == estacion_id)
        .group_by(MedicionContaminante.contaminante)
        .subquery()
    )
    result = await db.execute(
        select(MedicionContaminante, UmbralConfiguracion)
        .join(subq, (MedicionContaminante.contaminante == subq.c.contaminante) & (MedicionContaminante.fecha_hora == subq.c.max_fecha))
        .join(UmbralConfiguracion, MedicionContaminante.contaminante == UmbralConfiguracion.contaminante)
        .where(MedicionContaminante.estacion_id == estacion_id)
    )
    ultimas_contaminantes = []
    for med, umbral in result.all():
        nivel, color = umbral.clasificar(float(med.valor))
        ultimas_contaminantes.append(MedicionRecienteOut(
            contaminante=med.contaminante,
            valor=float(med.valor),
            unidad=med.unidad,
            fecha_hora=med.fecha_hora,
            nivel_alerta=nivel,
            color_hex=color,
        ))

    # Última meteorología
    result = await db.execute(
        select(MedicionMeteorologica)
        .where(MedicionMeteorologica.estacion_id == estacion_id)
        .order_by(MedicionMeteorologica.fecha_hora.desc())
        .limit(1)
    )
    ult_met = result.scalar_one_or_none()
    ultimas_meteorologia = []
    if ult_met:
        ultimas_meteorologia.append({
            "temperatura_c": float(ult_met.temperatura_c) if ult_met.temperatura_c is not None else None,
            "velocidad_viento": float(ult_met.velocidad_viento) if ult_met.velocidad_viento is not None else None,
            "unidad_viento": ult_met.unidad_viento,
            "direccion_viento_grados": float(ult_met.direccion_viento_grados) if ult_met.direccion_viento_grados is not None else None,
            "direccion_cardinal": ult_met.direccion_cardinal,
            "fecha_hora": ult_met.fecha_hora,
        })

    return EstacionHistorialOut(
        estacion=EstacionOut.model_validate(estacion),
        eventos=eventos,
        ultimas_contaminantes=ultimas_contaminantes,
        ultimas_meteorologia=ultimas_meteorologia,
    )