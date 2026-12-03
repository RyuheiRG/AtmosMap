"""Esquemas Pydantic v2: Usuarios (1:1 con CONTRATOS_API.md §3.1)."""

from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, ConfigDict


RolNombre = Literal["administrador", "tecnico_ambiental", "analista_ambiental", "usuario_consulta"]


class UsuarioBase(BaseModel):
    nombre_completo: str = Field(..., min_length=1, max_length=150)
    email: EmailStr
    rol: RolNombre


class UsuarioCreate(UsuarioBase):
    password: str = Field(..., min_length=8, max_length=128)


class UsuarioUpdate(BaseModel):
    nombre_completo: Optional[str] = Field(None, min_length=1, max_length=150)
    rol: Optional[RolNombre] = None
    activo: Optional[bool] = None
    password: Optional[str] = Field(None, min_length=8, max_length=128)


class UsuarioOut(UsuarioBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    activo: bool
    creado_en: datetime
    actualizado_en: datetime


class UsuarioListOut(UsuarioOut):
    """Para GET /api/v1/usuarios (lista con creado_en)."""
    pass