"""Modelo ORM: roles (1:1 con database/init.sql)."""

from sqlalchemy import Column, Integer, String, Text, JSON, TIMESTAMP, func
from sqlalchemy.orm import relationship

from app.core.database import Base


class Rol(Base):
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, autoincrement=True)
    nombre = Column(
        String(50), unique=True, nullable=False,
    )
    descripcion = Column(Text, nullable=False)
    permisos = Column(JSON, nullable=False, default=dict)
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    # Relación inversa
    usuarios = relationship("Usuario", back_populates="rol", lazy="selectin")

    def __repr__(self) -> str:
        return f"<Rol(id={self.id}, nombre='{self.nombre}')>"