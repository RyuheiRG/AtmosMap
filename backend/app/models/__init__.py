"""Exportación de todos los modelos ORM (1:1 con database/init.sql)."""

from app.models.roles import Rol
from app.models.usuarios import Usuario
from app.models.estaciones import Estacion, HistorialEstacion
from app.models.mediciones_contaminantes import MedicionContaminante
from app.models.mediciones_meteorologicas import MedicionMeteorologica
from app.models.umbrales_configuracion import UmbralConfiguracion
from app.models.reportes_generados import ReporteGenerado
from app.models.zonas_estudio import ZonaEstudio
from app.models.puntos_geograficos import PuntoGeografico
from app.models.modelos_dem import ModeloDEM

__all__ = [
    "Rol",
    "Usuario",
    "Estacion",
    "HistorialEstacion",
    "MedicionContaminante",
    "MedicionMeteorologica",
    "UmbralConfiguracion",
    "ReporteGenerado",
    "ZonaEstudio",
    "PuntoGeografico",
    "ModeloDEM",
]