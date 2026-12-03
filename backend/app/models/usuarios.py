"""Modelo ORM: usuarios (1:1 con database/init.sql)."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Column, String, Text, Boolean, TIMESTAMP, ForeignKey, func, Index
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class Usuario(Base):
    __tablename__ = "usuarios"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    nombre_completo = Column(String(150), nullable=False)
    email = Column(String(150), unique=True, nullable=False)
    password_hash = Column(Text, nullable=False)
    rol_id = Column(Integer, ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False)
    activo = Column(Boolean, default=True, nullable=False)
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    rol = relationship("Rol", back_populates="usuarios", lazy="selectin")
    estaciones_creadas = relationship("Estacion", back_populates="creador", foreign_keys="Estacion.creado_por")
    puntos_geograficos_creados = relationship("PuntoGeografico", back_populates="creador", foreign_keys="PuntoGeografico.creado_por")
    zonas_creadas = relationship("ZonaEstudio", back_populates="creador", foreign_keys="ZonaEstudio.creado_por")
    dem_subidos = relationship("ModeloDEM", back_populates="subido_por", foreign_keys="ModeloDEM.subido_por")
    mediciones_cont_registradas = relationship("MedicionContaminante", back_populates="registrado_por", foreign_keys="MedicionContaminante.registrado_por")
    mediciones_met_registradas = relationship("MedicionMeteorologica", back_populates="registrado_por", foreign_keys="MedicionMeteorologica.registrado_por")
    historial_estaciones = relationship("HistorialEstacion", back_populates="usuario", foreign_keys="HistorialEstacion.usuario_id")
    umbrales_actualizados = relationship("UmbralConfiguracion", back_populates="actualizado_por", foreign_keys="UmbralConfiguracion.actualizado_por")
    reportes_generados = relationship("ReporteGenerado", back_populates="generado_por", foreign_keys="ReporteGenerado.generado_por")

    __table_args__ = (
        Index("ix_usuarios_email", "email"),
        Index("ix_usuarios_rol_id", "rol_id"),
    )

    def __repr__(self) -> str:
        return f"<Usuario(id={self.id}, email='{self.email}', rol_id={self.rol_id}, activo={self.activo})>"