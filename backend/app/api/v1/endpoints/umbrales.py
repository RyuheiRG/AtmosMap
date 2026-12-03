"""Endpoints Umbrales Configurables (Módulo A - Ryoko, solo administrador).

GET    /api/v1/umbrales
PATCH  /api/v1/umbrales/{contaminante}
"""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_async_session
from app.core.security import RequireAdmin
from app.models.umbrales_configuracion import UmbralConfiguracion
from app.schemas.umbrales import UmbralConfiguracionOut, UmbralConfiguracionUpdate

router = APIRouter(prefix="/umbrales", tags=["Umbrales"])


@router.get("", response_model=list[UmbralConfiguracionOut])
async def listar_umbrales(
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAnyAuth),  # Todos los roles autenticados pueden consultar
):
    """Lista todos los umbrales configurados."""
    result = await db.execute(select(UmbralConfiguracion).order_by(UmbralConfiguracion.contaminante))
    umbrales = result.scalars().all()
    return [UmbralConfiguracionOut.model_validate(u) for u in umbrales]


@router.patch("/{contaminante}", response_model=UmbralConfiguracionOut)
async def actualizar_umbral(
    contaminante: str,
    data: UmbralConfiguracionUpdate,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAdmin),
):
    """Actualiza umbral de un contaminante (solo administrador)."""
    contaminantes_validos = ["PM2.5", "PM10", "NO2", "SO2", "CO", "O3"]
    if contaminante not in contaminantes_validos:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Contaminante '{contaminante}' no válido. Use: {', '.join(contaminantes_validos)}",
        )

    result = await db.execute(
        select(UmbralConfiguracion).where(UmbralConfiguracion.contaminante == contaminante)
    )
    umbral = result.scalar_one_or_none()
    if not umbral:
        raise HTTPException(status_code=404, detail=f"Umbral para '{contaminante}' no encontrado.")

    update_data = data.model_dump(exclude_unset=True)

    # Validar orden de umbrales si se actualizan
    rango_min = update_data.get("rango_min_valido", float(umbral.rango_min_valido))
    rango_max = update_data.get("rango_max_valido", float(umbral.rango_max_valido))
    moderado = update_data.get("nivel_moderado", float(umbral.nivel_moderado))
    alto = update_data.get("nivel_alto", float(umbral.nivel_alto))
    critico = update_data.get("nivel_critico", float(umbral.nivel_critico))

    if not (rango_min <= moderado < alto < critico <= rango_max):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Los umbrales deben cumplir: rango_min <= moderado < alto < critico <= rango_max",
        )

    # Validar unidad si se cambia
    if "unidad" in update_data:
        if update_data["unidad"] not in ("ug/m3", "ppm"):
            raise HTTPException(status_code=400, detail="Unidad debe ser 'ug/m3' o 'ppm'.")
        # Advertencia: cambiar unidad requiere recalcular valores existentes
        # Por ahora solo permitimos si no hay mediciones (simplificado)
        from app.models.mediciones_contaminantes import MedicionContaminante
        result = await db.execute(
            select(MedicionContaminante).where(MedicionContaminante.contaminante == contaminante).limit(1)
        )
        if result.scalar_one_or_none():
            raise HTTPException(
                status_code=400,
                detail=f"No se puede cambiar la unidad de '{contaminante}' porque ya existen mediciones registradas.",
            )

    for field, value in update_data.items():
        setattr(umbral, field, value)

    await db.commit()
    await db.refresh(umbral)
    return UmbralConfiguracionOut.model_validate(umbral)