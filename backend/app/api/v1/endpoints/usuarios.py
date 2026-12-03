"""Endpoints CRUD Usuarios (Módulo A - Ryoko, solo administrador).

GET    /api/v1/usuarios
POST   /api/v1/usuarios
PATCH  /api/v1/usuarios/{id}
DELETE /api/v1/usuarios/{id}
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_async_session
from app.core.security import RequireAdmin, crear_hash_password
from app.models.usuarios import Usuario
from app.schemas.usuarios import UsuarioCreate, UsuarioListOut, UsuarioOut, UsuarioUpdate

router = APIRouter(prefix="/usuarios", tags=["Usuarios"])


@router.get("", response_model=list[UsuarioListOut])
async def listar_usuarios(
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAdmin),
):
    """Lista todos los usuarios (solo administrador)."""
    result = await db.execute(select(Usuario).order_by(Usuario.creado_en.desc()))
    usuarios = result.scalars().all()
    return [UsuarioListOut.model_validate(u) for u in usuarios]


@router.post("", response_model=UsuarioOut, status_code=status.HTTP_201_CREATED)
async def crear_usuario(
    data: UsuarioCreate,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAdmin),
):
    """Crea un nuevo usuario (solo administrador)."""
    # Verificar email único
    result = await db.execute(select(Usuario).where(Usuario.email == data.email))
    if result.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"El email '{data.email}' ya está registrado.",
        )

    # Verificar rol existe
    from app.models.roles import Rol
    result = await db.execute(select(Rol).where(Rol.nombre == data.rol))
    rol = result.scalar_one_or_none()
    if not rol:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Rol '{data.rol}' no existe.",
        )

    usuario = Usuario(
        nombre_completo=data.nombre_completo,
        email=data.email,
        password_hash=crear_hash_password(data.password),
        rol_id=rol.id,
        activo=True,
    )
    db.add(usuario)
    await db.commit()
    await db.refresh(usuario, ["rol"])
    return UsuarioOut.model_validate(usuario)


@router.patch("/{usuario_id}", response_model=UsuarioOut)
async def actualizar_usuario(
    usuario_id: str,
    data: UsuarioUpdate,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAdmin),
):
    """Actualiza un usuario (solo administrador)."""
    from uuid import UUID

    try:
        uid = UUID(usuario_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="ID de usuario inválido.")

    result = await db.execute(select(Usuario).where(Usuario.id == uid))
    usuario = result.scalar_one_or_none()
    if not usuario:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    # No permitir desactivar al último admin (opcional, seguridad extra)
    if data.activo is False and usuario.rol.nombre == "administrador":
        # Verificar si hay otros admins activos
        result = await db.execute(
            select(Usuario).where(Usuario.rol_id == usuario.rol_id, Usuario.activo == True, Usuario.id != uid)
        )
        if not result.scalar_one_or_none():
            raise HTTPException(
                status_code=400,
                detail="No se puede desactivar el último administrador activo.",
            )

    # Actualizar campos
    update_data = data.model_dump(exclude_unset=True)
    if "password" in update_data:
        update_data["password_hash"] = crear_hash_password(update_data.pop("password"))
    if "rol" in update_data:
        result = await db.execute(select(Rol).where(Rol.nombre == update_data["rol"]))
        rol = result.scalar_one_or_none()
        if not rol:
            raise HTTPException(status_code=400, detail=f"Rol '{update_data['rol']}' no existe.")
        update_data["rol_id"] = rol.id
        del update_data["rol"]

    for field, value in update_data.items():
        setattr(usuario, field, value)

    await db.commit()
    await db.refresh(usuario, ["rol"])
    return UsuarioOut.model_validate(usuario)


@router.delete("/{usuario_id}", status_code=status.HTTP_200_OK)
async def desactivar_usuario(
    usuario_id: str,
    db: AsyncSession = Depends(get_async_session),
    _: Usuario = Depends(RequireAdmin),
):
    """Desactiva un usuario (soft delete, solo administrador)."""
    from uuid import UUID

    try:
        uid = UUID(usuario_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="ID de usuario inválido.")

    result = await db.execute(select(Usuario).where(Usuario.id == uid))
    usuario = result.scalar_one_or_none()
    if not usuario:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")

    if usuario.rol.nombre == "administrador":
        result = await db.execute(
            select(Usuario).where(Usuario.rol_id == usuario.rol_id, Usuario.activo == True, Usuario.id != uid)
        )
        if not result.scalar_one_or_none():
            raise HTTPException(
                status_code=400,
                detail="No se puede desactivar el último administrador activo.",
            )

    usuario.activo = False
    await db.commit()
    return {"detail": "Usuario desactivado correctamente."}