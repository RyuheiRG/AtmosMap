"""Modelo ORM: mediciones_meteorologicas (1:1 con database/init.sql)."""

from sqlalchemy import (
    Column, String, TIMESTAMP, ForeignKey, func, Index, CheckConstraint, UniqueConstraint
)
from sqlalchemy.dialects.postgresql import NUMERIC, UUID as PG_UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class MedicionMeteorologica(Base):
    __tablename__ = "mediciones_meteorologicas"

    id = Column(Integer, primary_key=True, autoincrement=True)
    estacion_id = Column(PG_UUID(as_uuid=True), ForeignKey("estaciones.id", ondelete="CASCADE"), nullable=False)
    fecha_hora = Column(TIMESTAMP(timezone=True), nullable=False)
    temperatura_c = Column(NUMERIC(12, 6))
    velocidad_viento = Column(NUMERIC(12, 6))
    unidad_viento = Column(String(10), nullable=False, default="m/s")
    direccion_viento_grados = Column(NUMERIC(12, 6))
    direccion_cardinal = Column(String(5))
    registrado_por = Column(PG_UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    estacion = relationship("Estacion", back_populates="mediciones_meteorologicas")
    registrado_por_usuario = relationship("Usuario", back_populates="mediciones_met_registradas", foreign_keys=[registrado_por])

    __table_args__ = (
        CheckConstraint("temperatura_c BETWEEN -60 AND 65", name="ck_mediciones_met_temperatura"),
        CheckConstraint("velocidad_viento >= 0 AND velocidad_viento <= 200", name="ck_mediciones_met_velocidad"),
        CheckConstraint("unidad_viento IN ('m/s', 'km/h')", name="ck_mediciones_met_unidad_viento"),
        CheckConstraint("direccion_viento_grados BETWEEN 0 AND 360", name="ck_mediciones_met_direccion"),
        UniqueConstraint("estacion_id", "fecha_hora", name="uq_medicion_met_est_fecha"),
        Index("idx_mediciones_met_estacion_fecha", "estacion_id", "fecha_hora"),
    )

    def __repr__(self) -> str:
        return f"<MedicionMeteorologica(id={self.id}, estacion_id={self.estacion_id}, fecha_hora={self.fecha_hora})>"