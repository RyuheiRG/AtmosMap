"""Modelo ORM: mediciones_contaminantes (1:1 con database/init.sql)."""

from sqlalchemy import (
    Column, String, TIMESTAMP, ForeignKey, func, Index, CheckConstraint, UniqueConstraint
)
from sqlalchemy.dialects.postgresql import NUMERIC, UUID as PG_UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class MedicionContaminante(Base):
    __tablename__ = "mediciones_contaminantes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    estacion_id = Column(PG_UUID(as_uuid=True), ForeignKey("estaciones.id", ondelete="CASCADE"), nullable=False)
    fecha_hora = Column(TIMESTAMP(timezone=True), nullable=False)
    contaminante = Column(String(20), nullable=False)
    valor = Column(NUMERIC(12, 6), nullable=False)
    unidad = Column(String(15), nullable=False)
    origen_dato = Column(String(20), nullable=False, default="manual")
    registrado_por = Column(PG_UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    estacion = relationship("Estacion", back_populates="mediciones_contaminantes")
    registrado_por_usuario = relationship("Usuario", back_populates="mediciones_cont_registradas", foreign_keys=[registrado_por])

    __table_args__ = (
        CheckConstraint(
            "contaminante IN ('PM2.5', 'PM10', 'NO2', 'SO2', 'CO', 'O3')",
            name="ck_mediciones_cont_contaminante",
        ),
        CheckConstraint("valor >= 0", name="ck_mediciones_cont_valor_positivo"),
        CheckConstraint("unidad IN ('ug/m3', 'ppm')", name="ck_mediciones_cont_unidad"),
        CheckConstraint("origen_dato IN ('manual', 'csv', 'excel')", name="ck_mediciones_cont_origen"),
        UniqueConstraint("estacion_id", "fecha_hora", "contaminante", name="uq_medicion_cont_est_fecha_tipo"),
        Index("idx_mediciones_cont_estacion_fecha", "estacion_id", "fecha_hora"),
        Index("idx_mediciones_cont_tipo_fecha", "contaminante", "fecha_hora"),
    )

    def __repr__(self) -> str:
        return f"<MedicionContaminante(id={self.id}, estacion_id={self.estacion_id}, contaminante='{self.contaminante}', valor={self.valor})>"