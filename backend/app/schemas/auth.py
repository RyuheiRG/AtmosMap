"""Esquemas Pydantic v2: Autenticación (1:1 con CONTRATOS_API.md §3.1)."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, ConfigDict


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1)


class TokenData(BaseModel):
    sub: str
    rol: str
    exp: int


class UsuarioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    nombre_completo: str
    email: EmailStr
    rol: str
    activo: bool


class LoginResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"]
    usuario: UsuarioOut


class CambiarPasswordRequest(BaseModel):
    password_actual: str = Field(..., min_length=1)
    password_nuevo: str = Field(..., min_length=8)