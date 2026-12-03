"""Exportación de todos los esquemas Pydantic v2 (1:1 con CONTRATOS_API.md)."""

from app.schemas.auth import (
    LoginRequest, LoginResponse, TokenData, UsuarioOut, CambiarPasswordRequest
)
from app.schemas.usuarios import UsuarioCreate, UsuarioUpdate, UsuarioListOut
from app.schemas.estaciones import (
    EstacionBase, EstacionCreate, EstacionUpdate, EstacionOut, EstacionEstadoRequest,
    EstacionHistorialOut
)
from app.schemas.mediciones import (
    MedicionContaminanteBase, MedicionContaminanteCreate, MedicionContaminanteUpdate,
    MedicionContaminanteOut, MedicionMeteorologicaBase, MedicionMeteorologicaCreate,
    MedicionMeteorologicaUpdate, MedicionMeteorologicaOut, ImportarMedicionesResponse,
    ImportarMedicionesError
)
from app.schemas.umbrales import UmbralConfiguracionOut, UmbralConfiguracionUpdate
from app.schemas.geografia import (
    ZonaEstudioBase, ZonaEstudioCreate, ZonaEstudioUpdate, ZonaEstudioOut,
    PuntoGeograficoBase, PuntoGeograficoCreate, PuntoGeograficoUpdate, PuntoGeograficoOut
)
from app.schemas.dem import ModeloDEMOut, ModeloDEMCreate
from app.schemas.interpolacion import (
    InterpolarRequest, InterpolarResponse, MedicionRealOut, SuperficieInterpoladaOut
)
from app.schemas.analitica import (
    ZonasCriticasResponse, EstadisticasContaminante, RankingEstacionOut,
    PuntoCriticoOut, CompararResponse, SerieComparacion, CorrelacionMeteoOut
)

__all__ = [
    # Auth
    "LoginRequest", "LoginResponse", "TokenData", "UsuarioOut", "CambiarPasswordRequest",
    # Usuarios
    "UsuarioCreate", "UsuarioUpdate", "UsuarioListOut",
    # Estaciones
    "EstacionBase", "EstacionCreate", "EstacionUpdate", "EstacionOut",
    "EstacionEstadoRequest", "EstacionHistorialOut",
    # Mediciones
    "MedicionContaminanteBase", "MedicionContaminanteCreate", "MedicionContaminanteUpdate",
    "MedicionContaminanteOut", "MedicionMeteorologicaBase", "MedicionMeteorologicaCreate",
    "MedicionMeteorologicaUpdate", "MedicionMeteorologicaOut",
    "ImportarMedicionesResponse", "ImportarMedicionesError",
    # Umbrales
    "UmbralConfiguracionOut", "UmbralConfiguracionUpdate",
    # Geografía (Módulo B)
    "ZonaEstudioBase", "ZonaEstudioCreate", "ZonaEstudioUpdate", "ZonaEstudioOut",
    "PuntoGeograficoBase", "PuntoGeograficoCreate", "PuntoGeograficoUpdate", "PuntoGeograficoOut",
    # DEM (Módulo B)
    "ModeloDEMOut", "ModeloDEMCreate",
    # Interpolación (Módulo B)
    "InterpolarRequest", "InterpolarResponse", "MedicionRealOut", "SuperficieInterpoladaOut",
    # Analítica (Módulo B)
    "ZonasCriticasResponse", "EstadisticasContaminante", "RankingEstacionOut",
    "PuntoCriticoOut", "CompararResponse", "SerieComparacion", "CorrelacionMeteoOut",
]