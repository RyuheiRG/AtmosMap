"""Esquemas Pydantic v2: Estaciones (1:1 con CONTRATOS_API.md §3.2)."""

from datetime import datetime
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, Field, ConfigDict


class EstacionBase(BaseModel):
    codigo: str = Field(..., min_length=1, max_length=30)
    nombre: str = Field(..., min_length=1, max_length=150)
    descripcion: Optional[str] = None
    ubicacion_texto: Optional[str] = Field(None, max_length=255)
    latitud: float = Field(..., ge=-90, le=90)
    longitud: float = Field(..., ge=-180, le=180)
    elevacion_msnm: float = Field(..., ge=-500, le=9000)
    zona_id: Optional[UUID] = None


class EstacionCreate(EstacionBase):
    pass


class EstacionUpdate(BaseModel):
    codigo: Optional[str] = Field(None, min_length=1, max_length=30)
    nombre: Optional[str] = Field(None, min_length=1, max_length=150)
    descripcion: Optional[str] = None
    ubicacion_texto: Optional[str] = Field(None, max_length=255)
    latitud: Optional[float] = Field(None, ge=-90, le=90)
    longitud: Optional[float] = Field(None, ge=-180, le=180)
    elevacion_msnm: Optional[float] = Field(None, ge=-500, le=9000)
    zona_id: Optional[UUID] = None


class EstacionOut(EstacionBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    activa: bool
    creado_en: datetime
    actualizado_en: datetime


class EstacionEstadoRequest(BaseModel):
    activa: bool
    detalle: Optional[str] = None


class HistorialEventoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    accion: str
    detalle: Optional[str]
    usuario_id: Optional[UUID]
    fecha_hora: datetime


class MedicionRecienteOut(BaseModel):
    """Para últimas mediciones en historial."""
    model_config = ConfigDict(from_attributes=True)

    contaminante: str
    valor: float
    unidad: str
    fecha_hora: datetime
    nivel_alerta: str
    color_hex: str


class EstacionHistorialOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    estacion: EstacionOut
    eventos: list[HistorialEventoOut]
    ultimas_contaminantes: list[MedicionRecienteOut]
    ultimas_meteorologia: list[dict]  # Simplificado para respuesta