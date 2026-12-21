import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError

from app.api.v1 import (
    backup,
    calc,
    calculation_v2,
    cases,
    classify,
    cpv,
    ateco,
    ecoicop,
    extract,
    indices,
    report,
    report_v2,
    tol,
    user_settings,
    wizard_v2,
    works_cme,
    works_sal,
    revision_plans,
    scheduler,
)
from app.core.config import settings
from app.core.health import health_status
from app.models import *  # noqa: F401, F403
from app.services.auto_seed import auto_seed

@asynccontextmanager
async def lifespan(_app: FastAPI):
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    auto_seed()
    yield


app = FastAPI(title=settings.app_name, debug=settings.debug, lifespan=lifespan)

app.include_router(calc.router, prefix="/api/v1")
app.include_router(calculation_v2.router, prefix="/api/v1")
app.include_router(cases.router, prefix="/api/v1")
app.include_router(classify.router, prefix="/api/v1")
app.include_router(indices.router, prefix="/api/v1")
app.include_router(report.router, prefix="/api/v1")
app.include_router(report_v2.router, prefix="/api/v1")
app.include_router(extract.router, prefix="/api/v1")
app.include_router(backup.router, prefix="/api/v1")
app.include_router(ateco.router, prefix="/api/v1")
app.include_router(ecoicop.router, prefix="/api/v1")
app.include_router(cpv.router, prefix="/api/v1")
app.include_router(user_settings.router, prefix="/api/v1")
app.include_router(tol.router, prefix="/api/v1")
app.include_router(wizard_v2.router, prefix="/api/v1")
app.include_router(works_cme.router, prefix="/api/v1")
app.include_router(works_sal.router, prefix="/api/v1")
app.include_router(revision_plans.router, prefix="/api/v1")
app.include_router(scheduler.router, prefix="/api/v1")



@app.exception_handler(DataError)
async def data_error_handler(request: Request, exc: DataError):
    """Traduce gli overflow del DB (es. stringa oltre il limite della colonna)
    in 422 leggibile invece di 500 generico."""
    logging.getLogger("app").warning("DataError su %s: %s", request.url.path, exc)
    return JSONResponse(
        status_code=422,
        content={
            "detail": "Valore troppo lungo per uno dei campi. "
            "Controlla le lunghezze inserite e riprova."
        },
    )


@app.get("/health")
def health():
    return health_status()


@app.get("/api/v1/features")
def get_features():
    """
    Ritorna feature flags per l'applicazione
    Usato dal frontend per attivare/disattivare funzionalità
    """
    return {
        "use_wizard_v2": settings.use_wizard_v2,
        "wizard_v2_route": "/cases/{id}/wizard-v2" if settings.use_wizard_v2 else None,
    }
