"""Modelo ORM: estaciones e historial_estaciones (1:1 con database/init.sql)."""

import uuid
from datetime import datetime

from sqlalchemy import (
    Column, String, Text, Boolean, TIMESTAMP, ForeignKey, func, Index, CheckConstraint, UniqueConstraint
)
from sqlalchemy.dialects.postgresql import UUID, NUMERIC
from sqlalchemy.orm import relationship
from geoalchemy2 import Geography

from app.core.database import Base


class Estacion(Base):
    __tablename__ = "estaciones"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    codigo = Column(String(30), unique=True, nullable=False)
    nombre = Column(String(150), nullable=False)
    descripcion = Column(Text)
    ubicacion_texto = Column(String(255))
    latitud = Column(NUMERIC(10, 7), nullable=False)
    longitud = Column(NUMERIC(10, 7), nullable=False)
    elevacion_msnm = Column(NUMERIC(8, 2), nullable=False)
    geom = Column(Geography(geometry_type="PointZ", srid=4326), nullable=False)
    zona_id = Column(UUID(as_uuid=True), ForeignKey("zonas_estudio.id", ondelete="SET NULL"))
    activa = Column(Boolean, default=True, nullable=False)
    creado_por = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    creador = relationship("Usuario", back_populates="estaciones_creadas", foreign_keys=[creado_por])
    zona = relationship("ZonaEstudio", back_populates="estaciones", lazy="selectin")
    mediciones_contaminantes = relationship("MedicionContaminante", back_populates="estacion", cascade="all, delete-orphan")
    mediciones_meteorologicas = relationship("MedicionMeteorologica", back_populates="estacion", cascade="all, delete-orphan")
    historial = relationship("HistorialEstacion", back_populates="estacion", cascade="all, delete-orphan")

    __table_args__ = (
        CheckConstraint("latitud BETWEEN -90 AND 90", name="ck_estaciones_latitud"),
        CheckConstraint("longitud BETWEEN -180 AND 180", name="ck_estaciones_longitud"),
        CheckConstraint("elevacion_msnm BETWEEN -500 AND 9000", name="ck_estaciones_elevacion"),
        Index("idx_estaciones_geom", "geom", postgresql_using="gist"),
        Index("idx_estaciones_activa", "activa"),
        Index("idx_estaciones_zona_id", "zona_id"),
    )

    def __repr__(self) -> str:
        return f"<Estacion(id={self.id}, codigo='{self.codigo}', activa={self.activa})>"


class HistorialEstacion(Base):
    __tablename__ = "historial_estaciones"

    id = Column(Integer, primary_key=True, autoincrement=True)
    estacion_id = Column(UUID(as_uuid=True), ForeignKey("estaciones.id", ondelete="CASCADE"), nullable=False)
    accion = Column(String(30), nullable=False)
    detalle = Column(Text)
    usuario_id = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    fecha_hora = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    # Relaciones
    estacion = relationship("Estacion", back_populates="historial")
    usuario = relationship("Usuario", back_populates="historial_estaciones", foreign_keys=[usuario_id])

    __table_args__ = (
        CheckConstraint(
            "accion IN ('CREACION', 'EDICION', 'ACTIVACION', 'DESACTIVACION', 'MANTENIMIENTO')",
            name="ck_historial_accion",
        ),
        Index("idx_historial_estacion_fecha", "estacion_id", "fecha_hora"),
    )

    def __repr__(self) -> str:
        return f"<HistorialEstacion(id={self.id}, estacion_id={self.estacion_id}, accion='{self.accion}')>"