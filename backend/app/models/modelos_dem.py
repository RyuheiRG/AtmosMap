"""Modelo ORM: modelos_dem (1:1 con database/init.sql). Módulo B - Nafate."""

import uuid
from sqlalchemy import Column, String, Text, TIMESTAMP, ForeignKey, func, Index, CheckConstraint
from sqlalchemy.dialects.postgresql import UUID, NUMERIC
from sqlalchemy.orm import relationship
from geoalchemy2 import Geometry

from app.core.database import Base


class ModeloDEM(Base):
    __tablename__ = "modelos_dem"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zona_id = Column(UUID(as_uuid=True), ForeignKey("zonas_estudio.id", ondelete="SET NULL"))
    nombre = Column(String(150), nullable=False)
    ruta_archivo = Column(Text, nullable=False)
    ruta_heightmap_png = Column(Text, nullable=False)
    ruta_textura_png = Column(Text)
    formato = Column(String(20), nullable=False, default="GeoTIFF")
    resolucion_metros = Column(NUMERIC(8, 2))
    elevacion_min_msnm = Column(NUMERIC(8, 2))
    elevacion_max_msnm = Column(NUMERIC(8, 2))
    bbox_oeste = Column(NUMERIC(10, 7), nullable=False)
    bbox_sur = Column(NUMERIC(10, 7), nullable=False)
    bbox_este = Column(NUMERIC(10, 7), nullable=False)
    bbox_norte = Column(NUMERIC(10, 7), nullable=False)
    bbox = Column(Geometry(geometry_type="Polygon", srid=4326))
    subido_por = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    # Relaciones
    zona = relationship("ZonaEstudio", back_populates="modelos_dem", lazy="selectin")
    subido_por_usuario = relationship("Usuario", back_populates="dem_subidos", foreign_keys=[subido_por])

    __table_args__ = (
        CheckConstraint("formato IN ('GeoTIFF', 'ASCII_GRID')", name="ck_dem_formato"),
        CheckConstraint("bbox_oeste BETWEEN -180 AND 180", name="ck_dem_bbox_oeste"),
        CheckConstraint("bbox_sur BETWEEN -90 AND 90", name="ck_dem_bbox_sur"),
        CheckConstraint("bbox_este BETWEEN -180 AND 180", name="ck_dem_bbox_este"),
        CheckConstraint("bbox_norte BETWEEN -90 AND 90", name="ck_dem_bbox_norte"),
        Index("idx_modelos_dem_bbox", "bbox", postgresql_using="gist"),
        Index("idx_modelos_dem_zona_id", "zona_id"),
    )

    def __repr__(self) -> str:
        return f"<ModeloDEM(id={self.id}, nombre='{self.nombre}', resolucion={self.resolucion_metros}m)>"