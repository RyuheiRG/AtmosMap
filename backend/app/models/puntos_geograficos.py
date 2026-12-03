"""Modelo ORM: puntos_geograficos (1:1 con database/init.sql). Módulo B - Nafate."""

import uuid
from sqlalchemy import Column, String, Text, TIMESTAMP, ForeignKey, func, Index, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID, NUMERIC
from sqlalchemy.orm import relationship
from geoalchemy2 import Geography

from app.core.database import Base


class PuntoGeografico(Base):
    __tablename__ = "puntos_geograficos"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zona_id = Column(UUID(as_uuid=True), ForeignKey("zonas_estudio.id", ondelete="SET NULL"))
    nombre = Column(String(120), nullable=False)
    descripcion = Column(Text)
    latitud = Column(NUMERIC(10, 7), nullable=False)
    longitud = Column(NUMERIC(10, 7), nullable=False)
    elevacion_msnm = Column(NUMERIC(8, 2), nullable=False)
    geom = Column(Geography(geometry_type="PointZ", srid=4326), nullable=False)
    origen_dato = Column(String(20), nullable=False, default="manual")
    creado_por = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    # Relaciones
    zona = relationship("ZonaEstudio", back_populates="puntos_geograficos", lazy="selectin")
    creador = relationship("Usuario", back_populates="puntos_geograficos_creados", foreign_keys=[creado_por])

    __table_args__ = (
        CheckConstraint("latitud BETWEEN -90 AND 90", name="ck_puntos_latitud"),
        CheckConstraint("longitud BETWEEN -180 AND 180", name="ck_puntos_longitud"),
        CheckConstraint("elevacion_msnm BETWEEN -500 AND 9000", name="ck_puntos_elevacion"),
        CheckConstraint(
            "origen_dato IN ('manual', 'csv', 'excel', 'geojson')",
            name="ck_puntos_origen",
        ),
        Index("idx_puntos_geo_geom", "geom", postgresql_using="gist"),
        Index("idx_puntos_geo_zona_id", "zona_id"),
    )

    def __repr__(self) -> str:
        return f"<PuntoGeografico(id={self.id}, nombre='{self.nombre}', origen='{self.origen_dato}')>"