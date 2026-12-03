"""Esquemas Pydantic v2: Umbrales (1:1 con CONTRATOS_API.md §3.3)."""

from typing import Literal
from pydantic import BaseModel, Field, ConfigDict


ContaminanteNombre = Literal["PM2.5", "PM10", "NO2", "SO2", "CO", "O3"]
UnidadContaminante = Literal["ug/m3", "ppm"]


class UmbralConfiguracionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    contaminante: ContaminanteNombre
    unidad: UnidadContaminante
    rango_min_valido: float
    rango_max_valido: float
    nivel_moderado: float
    nivel_alto: float
    nivel_critico: float
    actualizado_en: str  # ISO 8601 UTC


class UmbralConfiguracionUpdate(BaseModel):
    """Solo administrador puede actualizar. Todos los campos son opcionales pero si se envían deben respetar el orden."""
    unidad: Optional[UnidadContaminante] = None
    rango_min_valido: Optional[float] = Field(None, ge=0)
    rango_max_valido: Optional[float] = Field(None, gt=0)
    nivel_moderado: Optional[float] = Field(None, ge=0)
    nivel_alto: Optional[float] = Field(None, ge=0)
    nivel_critico: Optional[float] = Field(None, ge=0)

    # Validación custom se hace en endpoint/servicio