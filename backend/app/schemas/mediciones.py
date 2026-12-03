"""Esquemas Pydantic v2: Mediciones y Meteorología (1:1 con CONTRATOS_API.md §3.3)."""

from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, ConfigDict


ContaminanteNombre = Literal["PM2.5", "PM10", "NO2", "SO2", "CO", "O3"]
UnidadContaminante = Literal["ug/m3", "ppm"]
UnidadViento = Literal["m/s", "km/h"]
DireccionCardinal = Literal["N", "NE", "E", "SE", "S", "SO", "O", "NO"]
OrigenDato = Literal["manual", "csv", "excel"]


# --- Contaminantes ---

class MedicionContaminanteBase(BaseModel):
    estacion_id: UUID
    fecha_hora: datetime
    contaminante: ContaminanteNombre
    valor: float = Field(..., ge=0)
    unidad: UnidadContaminante


class MedicionContaminanteCreate(MedicionContaminanteBase):
    origen_dato: OrigenDato = "manual"


class MedicionContaminanteUpdate(BaseModel):
    valor: Optional[float] = Field(None, ge=0)
    unidad: Optional[UnidadContaminante] = None


class MedicionContaminanteOut(MedicionContaminanteBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    origen_dato: OrigenDato
    registrado_por: Optional[UUID]
    creado_en: datetime
    actualizado_en: datetime
    tipo_dato: Literal["medido"] = "medido"  # Siempre "medido" para endpoints de mediciones reales


# --- Meteorología ---

class MedicionMeteorologicaBase(BaseModel):
    estacion_id: UUID
    fecha_hora: datetime
    temperatura_c: Optional[float] = Field(None, ge=-60, le=65)
    velocidad_viento: Optional[float] = Field(None, ge=0, le=200)
    unidad_viento: UnidadViento = "m/s"
    direccion_viento_grados: Optional[float] = Field(None, ge=0, le=360)
    direccion_cardinal: Optional[DireccionCardinal] = None


class MedicionMeteorologicaCreate(MedicionMeteorologicaBase):
    pass


class MedicionMeteorologicaUpdate(BaseModel):
    temperatura_c: Optional[float] = Field(None, ge=-60, le=65)
    velocidad_viento: Optional[float] = Field(None, ge=0, le=200)
    unidad_viento: Optional[UnidadViento] = None
    direccion_viento_grados: Optional[float] = Field(None, ge=0, le=360)
    direccion_cardinal: Optional[DireccionCardinal] = None


class MedicionMeteorologicaOut(MedicionMeteorologicaBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    registrado_por: Optional[UUID]
    creado_en: datetime
    actualizado_en: datetime


# --- Importación masiva ---

class ImportarMedicionesError(BaseModel):
    fila: int
    motivo: str


class ImportarMedicionesResponse(BaseModel):
    insertados: int
    errores: list[ImportarMedicionesError]