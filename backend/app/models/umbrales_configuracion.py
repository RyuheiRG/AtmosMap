"""Modelo ORM: umbrales_configuracion (1:1 con database/init.sql)."""

from sqlalchemy import (
    Column, String, TIMESTAMP, ForeignKey, func, CheckConstraint
)
from sqlalchemy.dialects.postgresql import NUMERIC, UUID as PG_UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class UmbralConfiguracion(Base):
    __tablename__ = "umbrales_configuracion"

    id = Column(Integer, primary_key=True, autoincrement=True)
    contaminante = Column(String(20), unique=True, nullable=False)
    unidad = Column(String(15), nullable=False)
    rango_min_valido = Column(NUMERIC(12, 6), nullable=False, default=0)
    rango_max_valido = Column(NUMERIC(12, 6), nullable=False)
    nivel_moderado = Column(NUMERIC(12, 6), nullable=False)
    nivel_alto = Column(NUMERIC(12, 6), nullable=False)
    nivel_critico = Column(NUMERIC(12, 6), nullable=False)
    actualizado_por = Column(PG_UUID(as_uuid=True), ForeignKey("usuarios.id", ondelete="SET NULL"))
    actualizado_en = Column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    # Relaciones
    actualizado_por_usuario = relationship("Usuario", back_populates="umbrales_actualizados", foreign_keys=[actualizado_por])

    __table_args__ = (
        CheckConstraint(
            "contaminante IN ('PM2.5', 'PM10', 'NO2', 'SO2', 'CO', 'O3')",
            name="ck_umbrales_contaminante",
        ),
        CheckConstraint("unidad IN ('ug/m3', 'ppm')", name="ck_umbrales_unidad"),
        CheckConstraint(
            "rango_min_valido <= nivel_moderado "
            "AND nivel_moderado < nivel_alto "
            "AND nivel_alto < nivel_critico "
            "AND nivel_critico <= rango_max_valido",
            name="chk_umbrales_orden",
        ),
    )

    def __repr__(self) -> str:
        return f"<UmbralConfiguracion(contaminante='{self.contaminante}', unidad='{self.unidad}', moderado={self.nivel_moderado}, alto={self.nivel_alto}, critico={self.nivel_critico})>"

    def clasificar(self, valor: float) -> tuple[str, str]:
        """Clasifica un valor según umbrales. Retorna (nivel_alerta, color_hex)."""
        if valor < self.nivel_moderado:
            return "BUENO", "#00E400"
        elif valor < self.nivel_alto:
            return "MODERADO", "#FFFF00"
        elif valor < self.nivel_critico:
            return "ALTO", "#FF7E00"
        else:
            return "CRITICO", "#FF0000"