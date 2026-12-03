"""Seguridad: JWT, bcrypt y control de acceso basado en roles (RBAC).

Este archivo es de propiedad exclusiva de Ryoko (Módulo A).
No modificarlo sin aprobación.
"""

from datetime import datetime, timedelta, timezone
from typing import Annotated

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_async_session
from app.models.usuarios import Usuario

settings = get_settings()

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_PREFIX}/auth/login")


def crear_hash_password(password: str) -> str:
    """Genera hash bcrypt compatible con pgcrypto (gen_salt('bf', 10)).

    El seed.sql usa: crypt('password', gen_salt('bf', 10))
    bcrypt.hashpw con rounds=10 produce hashes $2b$10$... compatibles.
    """
    password_bytes = password.encode("utf-8")
    salt = bcrypt.gensalt(rounds=10)
    hash_bytes = bcrypt.hashpw(password_bytes, salt)
    return hash_bytes.decode("utf-8")


def verificar_password(password: str, password_hash: str) -> bool:
    """Verifica contraseña contra hash bcrypt."""
    try:
        return bcrypt.checkpw(
            password.encode("utf-8"), password_hash.encode("utf-8")
        )
    except (ValueError, TypeError):
        return False


def crear_access_token(data: dict, expires_delta: timedelta | None = None) -> str:
    """Crea JWT access token con expiración."""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(
            minutes=settings.JWT_EXPIRE_MINUTES
        )
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(
        to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM
    )
    return encoded_jwt


def decodificar_token(token: str) -> dict:
    """Decodifica y valida JWT, lanza HTTPException si falla."""
    try:
        payload = jwt.decode(
            token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM]
        )
        return payload
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido o expirado.",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def obtener_usuario_actual(
    token: Annotated[str, Depends(oauth2_scheme)],
    db: Annotated[AsyncSession, Depends(get_async_session)],
) -> Usuario:
    """Dependencia FastAPI: obtiene usuario autenticado desde JWT."""
    payload = decodificar_token(token)
    user_id: str | None = payload.get("sub")
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido: falta identificador de usuario.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    from sqlalchemy import select

    result = await db.execute(select(Usuario).where(Usuario.id == user_id))
    usuario = result.scalar_one_or_none()

    if usuario is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario no encontrado.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not usuario.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Usuario inactivo.",
        )

    return usuario


def require_roles(*allowed_roles: str):
    """Factory de dependencia FastAPI para RBAC.

    Uso:
        @router.get("/admin-only", dependencies=[Depends(require_roles("administrador"))])
        @router.post("/tecnico", dependencies=[Depends(require_roles("administrador", "tecnico_ambiental"))])

    Verifica que el usuario autenticado tenga uno de los roles permitidos.
    Los roles deben coincidir exactamente con `roles.nombre` en snake_case:
    'administrador', 'tecnico_ambiental', 'analista_ambiental', 'usuario_consulta'.
    """

    async def role_checker(
        usuario: Annotated[Usuario, Depends(obtener_usuario_actual)],
        db: Annotated[AsyncSession, Depends(get_async_session)],
    ) -> Usuario:
        from sqlalchemy import select

        # Cargar rol si no está cargado (relación lazy por defecto)
        if usuario.rol is None:
            from app.models.roles import Rol

            result = await db.execute(
                select(Rol).where(Rol.id == usuario.rol_id)
            )
            usuario.rol = result.scalar_one_or_none()

        if usuario.rol is None or usuario.rol.nombre not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Acceso denegado. Se requiere uno de: {', '.join(allowed_roles)}",
            )
        return usuario

    return role_checker


# Alias común para legibilidad en endpoints
RequireAdmin = Depends(require_roles("administrador"))
RequireTecnicoOrAdmin = Depends(require_roles("administrador", "tecnico_ambiental"))
RequireAnalistaOrAbove = Depends(
    require_roles("administrador", "tecnico_ambiental", "analista_ambiental")
)
RequireAnyAuth = Depends(obtener_usuario_actual)