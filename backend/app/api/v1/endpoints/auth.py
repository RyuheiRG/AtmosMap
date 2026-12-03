"""Endpoints de Autenticación (Módulo A - Ryoko).

POST /api/v1/auth/login
GET  /api/v1/auth/me
POST /api/v1/auth/logout
PATCH /api/v1/auth/cambiar-password
"""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_async_session
from app.core.security import (
    crear_access_token,
    obtener_usuario_actual,
    verificar_password,
    settings,
)
from app.models.usuarios import Usuario
from app.schemas.auth import CambiarPasswordRequest, LoginRequest, LoginResponse, UsuarioOut

router = APIRouter(prefix="/auth", tags=["Autenticación"])


@router.post("/login", response_model=LoginResponse)
async def login(
    credentials: LoginRequest,
    db: AsyncSession = Depends(get_async_session),
):
    """Autentica usuario y retorna JWT access token."""
    from sqlalchemy import select

    result = await db.execute(select(Usuario).where(Usuario.email == credentials.email))
    usuario = result.scalar_one_or_none()

    if not usuario or not verificar_password(credentials.password, usuario.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciales inválidas.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not usuario.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Usuario inactivo.",
        )

    access_token = crear_access_token(
        data={"sub": str(usuario.id), "rol": usuario.rol.nombre}
    )

    return LoginResponse(
        access_token=access_token,
        token_type="bearer",
        usuario=UsuarioOut.model_validate(usuario),
    )


@router.get("/me", response_model=UsuarioOut)
async def me(
    usuario: Usuario = Depends(obtener_usuario_actual),
):
    """Retorna el usuario autenticado actual."""
    return UsuarioOut.model_validate(usuario)


@router.post("/logout")
async def logout():
    """Cierra sesión (el cliente debe descartar el token)."""
    return {"detail": "Sesión cerrada correctamente."}


@router.patch("/cambiar-password")
async def cambiar_password(
    request: CambiarPasswordRequest,
    usuario: Usuario = Depends(obtener_usuario_actual),
    db: AsyncSession = Depends(get_async_session),
):
    """Cambia la contraseña del usuario autenticado."""
    from app.core.security import crear_hash_password

    if not verificar_password(request.password_actual, usuario.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Contraseña actual incorrecta.",
        )

    usuario.password_hash = crear_hash_password(request.password_nuevo)
    await db.commit()
    return {"detail": "Contraseña actualizada correctamente."}