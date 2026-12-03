"""Modelo ORM: zonas_estudio (1:1 con database/init.sql). Módulo B - Nafate."""

import uuid
from sqlalchemy import Column, String, Text, TIMESTAMP, ForeignKey, func, Index
from sqlalchemy.dialects.postgresql import UUID, NUMERIC
from sqlalchemy.orm import relationship
from geoalchemy2 import Geometry

from app.core.database import Base


class ZonaEstudio(Base):
    __tablename__ = "zonas_estudio"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    nombre = Column(String(150), nullable=False)
    descripcion = Column(Text)
    poligono = Column(Geometry(geometry_type="Polygon", srid=4326), nullable=False)
    area_km2 = Column(NUMERIC(12, 4))
    elevacion_min_msnm = Column(NUMERIC(8, 2))
    elevacion_max_msnm = Column(NUMERIC(8, 2))
    creado_por = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    creador = relationship("Usuario", back_populates="zonas_creadas", foreign_keys=[creado_por])
    estaciones = relationship("Estacion", back_populates="zona", lazy="selectin")
    puntos_geograficos = relationship("PuntoGeografico", back_populates="zona", lazy="selectin")
    modelos_dem = relationship("ModeloDEM", back_populates="zona", lazy="selectin")

    __table_args__ = (
        Index("idx_zonas_estudio_poligono", "poligono", postgresql_using="gist"),
        Index("idx_zonas_estudio_creado_por", "creado_por"),
    )

    def __repr__(self) -> str:
        return f"<ZonaEstudio(id={self.id}, nombre='{self.nombre}', area_km2={self.area_km2})>"