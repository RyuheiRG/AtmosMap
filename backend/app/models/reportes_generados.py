"""Modelo ORM: reportes_generados (1:1 con database/init.sql)."""

import uuid
from sqlalchemy import Column, String, Text, TIMESTAMP, ForeignKey, func, CheckConstraint, Index
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import relationship

from app.core.database import Base


class ReporteGenerado(Base):
    __tablename__ = "reportes_generados"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    titulo = Column(String(200), nullable=False)
    tipo_reporte = Column(String(40), nullable=False)
    contaminante = Column(String(20))
    estacion_id = Column(UUID(as_uuid=True), ForeignKey("estaciones.id", ondelete="SET NULL"))
    parametros_filtro = Column(JSONB, nullable=False, default=dict)
    generado_por = Column(UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    creado_en = Column(TIMESTAMP(timezone=True), server_default=func.now(), nullable=False)

    # Relaciones
    estacion = relationship("Estacion", lazy="selectin")
    generado_por_usuario = relationship("Usuario", back_populates="reportes_generados", foreign_keys=[generado_por])

    __table_args__ = (
        CheckConstraint(
            "tipo_reporte IN ('POR_CONTAMINANTE', 'POR_ESTACION', 'ZONAS_CRITICAS')",
            name="ck_reportes_tipo",
        ),
        CheckConstraint(
            "contaminante IN ('PM2.5', 'PM10', 'NO2', 'SO2', 'CO', 'O3')",
            name="ck_reportes_contaminante",
        ),
        Index("idx_reportes_generado_por_fecha", "generado_por", "creado_en"),
    )

    def __repr__(self) -> str:
        return f"<ReporteGenerado(id={self.id}, titulo='{self.titulo}', tipo='{self.tipo_reporte}')>"