"""
Servizio di calcolo revisione prezzi semplificato secondo D.lgs 36/2023 Allegato II.2-bis
Supporta sia LAVORI (TOL) che SERVIZI/FORNITURE (CPV)
"""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal, getcontext
from typing import Any, Literal

from sqlalchemy.orm import Session

from app.models.index_observation import IndexObservation
from app.models.index_series import IndexSeries

from app.services.base_link_service import BaseLinkInfo, resolve_base_link
from app.utils.format_it import format_it_currency, format_it_number

getcontext().prec = 28

ContractType = Literal["works", "services", "supplies", "mixed"]


# Soglie temporali per i regimi Lavori
# (D.Lgs. 50/2016, D.Lgs. 36/2023 originario, D.Lgs. 209/2024, D.M. MIT 743/2026)
DATE_DLGS_36_ORIGINARIO_START = date(2023, 7, 1)
DATE_CORRETTIVO_209_START = date(2024, 12, 31)
DATE_TOL_MIT_743_START = date(2026, 4, 27)


# Parametri normativi secondo Art. 3, comma 2-3
NORMATIVE_PARAMS = {
    "works": {
        "threshold_percent": 3.0,
        "recognition_rate_percent": 90.0,
        "reference": "Art. 3 comma 2-3, Allegato II.2-bis - Lavori",
    },
    "services": {
        "threshold_percent": 5.0,
        "recognition_rate_percent": 80.0,
        "reference": "Art. 3 comma 2-3, Allegato II.2-bis - Servizi",
    },
    "supplies": {
        "threshold_percent": 5.0,
        "recognition_rate_percent": 80.0,
        "reference": "Art. 3 comma 2-3, Allegato II.2-bis - Forniture",
    },
    # Misto servizi-forniture (V1): entrambe le componenti ricadono in
    # soglia 5% / riconoscimento 80%, stessi parametri.
    "mixed": {
        "threshold_percent": 5.0,
        "recognition_rate_percent": 80.0,
        "reference": "Art. 3 comma 2-3, Allegato II.2-bis - Misto servizi-forniture",
    },
}


def resolve_works_normative_params(
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
) -> dict[str, Any]:
    """Risolve soglia e coefficiente di riconoscimento per contratti di lavori.

    Per lavori pre-TOL (antecedenti al D.M. MIT 743/2026), la disciplina dipende
    dalla data di riferimento (aggiudicazione / avvio procedura):
    - fino al 30/06/2023: D.Lgs. 50/2016 (art. 60 D.Lgs. 36/2023 non applicabile)
    - dal 01/07/2023 al 30/12/2024: D.Lgs. 36/2023 testo originario (5% / 80%)
    - dal 31/12/2024 al 26/04/2026: Correttivo D.Lgs. 209/2024 (3% / 90%)
    """
    if not works_pre_tol:
        return {
            "threshold_percent": 3.0,
            "recognition_rate_percent": 90.0,
            "regime": "works_tol",
            "art60_applicable": True,
            "reference": (
                "Art. 3 comma 2-3, Allegato II.2-bis - Lavori "
                "(regime TOL D.M. MIT 743/2026)"
            ),
        }

    if reference_date is not None and reference_date < DATE_DLGS_36_ORIGINARIO_START:
        return {
            "threshold_percent": float(threshold_override)
            if threshold_override is not None
            else 0.0,
            "recognition_rate_percent": float(recognition_override)
            if recognition_override is not None
            else 80.0,
            "regime": "works_dlgs_50_2016",
            "art60_applicable": False,
            "reference": (
                "D.Lgs. 50/2016 (fino al 30/06/2023) — Prezzari regionali aggiornati / "
                "disciplina speciale L. 199/2025 art. 1, c. 490 o clausola art. 106 "
                "(art. 60 D.Lgs. 36/2023 non applicabile)"
            ),
        }

    if reference_date is not None and reference_date < DATE_CORRETTIVO_209_START:
        return {
            "threshold_percent": 5.0,
            "recognition_rate_percent": 80.0,
            "regime": "works_pre_tol_originario",
            "art60_applicable": True,
            "reference": (
                "Art. 60 D.Lgs. 36/2023 testo originario "
                "(dal 01/07/2023 al 30/12/2024): soglia 5%, riconoscimento 80%"
            ),
        }

    return {
        "threshold_percent": 3.0,
        "recognition_rate_percent": 90.0,
        "regime": "works_pre_tol_post_correttivo",
        "art60_applicable": True,
        "reference": (
            "Art. 60 D.Lgs. 36/2023 come modificato dal D.Lgs. 209/2024 "
            "(dal 31/12/2024 al 26/04/2026, regime transitorio pre-TOL): "
            "soglia 3%, riconoscimento 90%"
        ),
    }


def resolve_normative_params(
    contract_type: ContractType,
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
) -> dict[str, Any]:
    """Risolve i parametri normativi per qualsiasi tipo di contratto."""
    if contract_type == "works":
        return resolve_works_normative_params(
            works_pre_tol=works_pre_tol,
            reference_date=reference_date,
            threshold_override=threshold_override,
            recognition_override=recognition_override,
        )
    base = NORMATIVE_PARAMS[contract_type]
    return {
        "threshold_percent": base["threshold_percent"],
        "recognition_rate_percent": base["recognition_rate_percent"],
        "regime": contract_type,
        "art60_applicable": True,
        "reference": base["reference"],
    }


def _fmt_num(val: float | int | None, decimals: int | None = None) -> str:
    """Formatta numeri per i passaggi di calcolo senza zeri superflui se decimals è None."""
    return format_it_number(val, decimals=decimals, trim_trailing_zeros=(decimals is None))


def _round(val: float, decimals: int = 2) -> float:
    """Arrotonda un valore con precisione specificata"""
    d = Decimal(str(val)).quantize(Decimal(10) ** -decimals, rounding=ROUND_HALF_UP)
    return float(d)


def _add_months(d: date, n: int) -> date:
    """Somma n mesi a una data (giorno conservato; qui sempre primo del mese)."""
    m = d.month - 1 + n
    return date(d.year + m // 12, m % 12 + 1, d.day)


def _add_quarters(d: date, n: int) -> date:
    """Somma n trimestri (3 mesi) a una data quarter-start."""
    m = d.month - 1 + n * 3
    return date(d.year + m // 12, m % 12 + 1, 1)


def _quarter_start(d: date) -> date:
    """Mappa qualsiasi giorno del trimestre al suo quarter-start (01-01/04-01/07-01/10-01)."""
    month = ((d.month - 1) // 3) * 3 + 1
    return date(d.year, month, 1)


def _normalize_to_frequency(target: date, freq: str | None) -> date:
    """Normalizza target alla granularità della serie: quarterly→quarter-start."""
    if freq == "quarterly":
        return _quarter_start(target)
    if freq == "annual" or freq == "yearly":
        return date(target.year, 1, 1)
    return date(target.year, target.month, 1)


def _resolve_series_frequency(
    db: Session, series_id: str, cache: dict[str, str] | None = None
) -> str:
    """Risolove frequency per serie_id con fallback euristico PPS → quarterly."""
    if cache is not None and series_id in cache:
        return cache[series_id]
    series = db.query(IndexSeries).filter(IndexSeries.id == series_id).first()
    freq: str | None = None
    if series and series.frequency:
        freq = series.frequency.lower()
    elif series and series.classification_ref == "ps_business":
        freq = "quarterly"
    elif series_id.startswith("ISTAT_PS_BUSINESS_") or series_id.startswith("ISTAT_PS_BTOB_"):
        freq = "quarterly"
    else:
        freq = "monthly"
    if freq == "yearly":
        freq = "annual"
    if freq not in ("monthly", "quarterly", "annual"):
        freq = "monthly"
    if cache is not None:
        cache[series_id] = freq
    return freq


def _freq_batch(db: Session, series_ids: list[str]) -> dict[str, str]:
    """Batch fetch frequency per series_ids, con fallback PPS."""
    if not series_ids:
        return {}
    rows = db.query(IndexSeries).filter(IndexSeries.id.in_(series_ids)).all()
    by_id: dict[str, IndexSeries] = {r.id: r for r in rows}
    out: dict[str, str] = {}
    for sid in series_ids:
        s = by_id.get(sid)
        if s and s.frequency:
            f = s.frequency.lower()
            if f == "yearly":
                f = "annual"
            if f not in ("monthly", "quarterly", "annual"):
                f = "monthly"
            out[sid] = f
        elif s and s.classification_ref == "ps_business":
            out[sid] = "quarterly"
        elif sid.startswith("ISTAT_PS_BUSINESS_") or sid.startswith("ISTAT_PS_BTOB_"):
            out[sid] = "quarterly"
        else:
            out[sid] = "monthly"
    return out


def _format_quarter(d: date) -> str:
    q = (d.month - 1) // 3 + 1
    return f"{d.year}-Q{q}"


def _missing_months(used: date, requested: date, freq: str | None = "monthly") -> list[str]:
    """Mesi/trimestri non registrati tra periodo usato e richiesto.

    Fallback all'indietro (usato 2026-06, richiesto 2026-08) →
    ['2026-07', '2026-08']; fallback in avanti (usato 2026-06, richiesto
    2026-03) → ['2026-03', '2026-04', '2026-05']. Il periodo usato è escluso,
    quello richiesto sempre incluso. Per freq quarterly itera a passi di
    3 mesi e formatta come YYYY-Qn.
    """
    # Normalizza entrambi alla frequenza per coerenza
    norm_freq = (freq or "monthly").lower()
    if norm_freq == "yearly":
        norm_freq = "annual"
    if norm_freq == "quarterly":
        # Entrambi dovrebbero già essere quarter-start, ma normalizziamo
        used_n = _quarter_start(used)
        req_n = _quarter_start(requested)
        months: list[str] = []
        cur = used_n
        direction = 1 if used_n <= req_n else -1
        while True:
            cur = _add_quarters(cur, direction)
            if direction > 0 and cur > req_n:
                break
            if direction < 0 and cur < req_n:
                break
            months.append(_format_quarter(cur))
        return sorted(months)
    # monthly / annual
    months: list[str] = []
    cur = used
    # Ensure month-start for comparison (annual treated as Jan)
    if norm_freq == "annual":
        cur = date(cur.year, 1, 1)
        requested = date(requested.year, 1, 1)
    else:
        cur = date(cur.year, cur.month, 1)
        requested = date(requested.year, requested.month, 1)
    direction = 1 if cur <= requested else -1
    while True:
        cur = _add_months(cur, direction)
        if direction > 0 and cur > requested:
            break
        if direction < 0 and cur < requested:
            break
        if norm_freq == "annual":
            months.append(cur.isoformat()[:4])
        else:
            months.append(cur.isoformat()[:7])
    return sorted(months)  # ordine cronologico indipendente dalla direzione del fallback


def _get_index_observation(
    db: Session, series_id: str, period: date, frequency: str | None = None
) -> tuple[float | None, date | None, bool]:
    """Recupera l'osservazione ISTAT per serie e periodo (frequency-aware).

    Ritorna ``(valore, periodo_usato, esatto)`` dove ``periodo_usato`` è il
    periodo dell'osservazione effettivamente utilizzata (può differire da
    ``period`` per fallback) ed ``esatto`` indica se esiste l'osservazione
    definitiva nel periodo richiesto.

    Se ``frequency`` è ``quarterly`` il ``period`` viene normalizzato al
    quarter-start prima di exact/fallback. Se None, risolve da DB con fallback
    euristico PPS→quarterly.

    Strategia (coerente con il calcolo): osservazione esatta definitiva,
    altrimenti la più vicina precedente, altrimenti la più vicina successiva.
    """
    freq = frequency
    if freq is None:
        freq = _resolve_series_frequency(db, series_id)
    else:
        freq = freq.lower()
        if freq == "yearly":
            freq = "annual"
    norm_period = _normalize_to_frequency(period, freq)
    obs = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period == norm_period,
            IndexObservation.is_definitive.is_(True),
        )
        .first()
    )
    if obs:
        return obs.value, obs.ref_period, True

    before = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period <= norm_period,
            IndexObservation.is_definitive.is_(True),
        )
        .order_by(IndexObservation.ref_period.desc())
        .first()
    )
    if before:
        return before.value, before.ref_period, False

    after = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period >= norm_period,
            IndexObservation.is_definitive.is_(True),
        )
        .order_by(IndexObservation.ref_period.asc())
        .first()
    )
    if after:
        return after.value, after.ref_period, False
    return None, None, False


def get_strict_index_observation(
    db: Session, series_id: str, period: date, frequency: str | None = None
) -> tuple[float, date] | None:
    """Lookup strict: accetta SOLO l'osservazione definitiva nel periodo esatto.

    Usato dai cicli ricorrenti: se il dato non è definitivo o non esiste, il
    ciclo resta in ``waiting_data``. Nessun fallback.
    """
    freq = frequency
    if freq is None:
        freq = _resolve_series_frequency(db, series_id)
    else:
        freq = freq.lower()
        if freq == "yearly":
            freq = "annual"
    norm_period = _normalize_to_frequency(period, freq)
    obs = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period == norm_period,
            IndexObservation.is_definitive.is_(True),
        )
        .first()
    )
    if obs is None:
        return None
    return obs.value, obs.ref_period


def _expected_periods_in_range(
    base_period: date, comparison_period: date, freq: str
) -> list[date]:
    """Genera la lista ordinata dei periodi attesi tra base_period e comparison_period inclusi."""
    norm_freq = (freq or "monthly").lower()
    if norm_freq == "yearly":
        norm_freq = "annual"
    start = _normalize_to_frequency(base_period, norm_freq)
    end = _normalize_to_frequency(comparison_period, norm_freq)
    if end < start:
        return [start]

    periods: list[date] = []
    cur = start
    while cur <= end:
        periods.append(cur)
        if norm_freq == "quarterly":
            cur = _add_quarters(cur, 1)
        elif norm_freq == "annual":
            cur = date(cur.year + 1, 1, 1)
        else:
            cur = _add_months(cur, 1)
    return periods


def get_missing_strict_periods_in_range(
    db: Session,
    series_id: str,
    base_period: date,
    comparison_period: date,
    frequency: str | None = None,
) -> list[date]:
    """Ritorna i periodi attesi nell'intervallo [base_period, comparison_period]
    privi di osservazione definitiva esatta (usato per strict check SAL plurimensili)."""
    freq = frequency
    if freq is None:
        freq = _resolve_series_frequency(db, series_id)
    else:
        freq = freq.lower()
        if freq == "yearly":
            freq = "annual"
    expected = _expected_periods_in_range(base_period, comparison_period, freq)
    if not expected:
        return []
    rows = (
        db.query(IndexObservation.ref_period)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period >= expected[0],
            IndexObservation.ref_period <= expected[-1],
            IndexObservation.is_definitive.is_(True),
        )
        .all()
    )
    present = {r[0] for r in rows}
    return [p for p in expected if p not in present]


def _calculate_plurimensile_series(
    db: Session,
    series_id: str,
    base_period: date,
    comparison_period: date,
    freq: str | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Calcola normalizzazione a base 100 in base_period e media aritmetica
    sul periodo [base_period, comparison_period] per una singola serie.

    - Il primo indice (base_period) viene normalizzato a 100.
    - Ogni periodo successivo t viene normalizzato come (I_t / I_0) * 100
      (previo eventuale raccordo IndexBaseLink).
    - La media del periodo è la media aritmetica di tutti i valori normalizzati
      da t_0 (= 100) fino a t_SAL incluso.
    """
    resolved_freq = freq or _resolve_series_frequency(db, series_id)
    if resolved_freq == "yearly":
        resolved_freq = "annual"

    expected = _expected_periods_in_range(base_period, comparison_period, resolved_freq)
    norm_base = expected[0]
    norm_comp = expected[-1]

    # Recupera tutte le osservazioni definitive nell'intervallo
    rows = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period >= norm_base,
            IndexObservation.ref_period <= norm_comp,
            IndexObservation.is_definitive.is_(True),
        )
        .order_by(IndexObservation.ref_period.asc())
        .all()
    )
    obs_by_period: dict[date, float] = {r.ref_period: float(r.value) for r in rows}

    # Verifica/fallback per base_period e comparison_period
    base_raw = obs_by_period.get(norm_base)
    used_base = norm_base
    base_exact = base_raw is not None
    if base_raw is None:
        base_raw, used_base_fb, base_exact = _get_index_observation(
            db, series_id, base_period, resolved_freq
        )
        if used_base_fb is not None:
            used_base = used_base_fb

    comp_raw = obs_by_period.get(norm_comp)
    used_comp = norm_comp
    comp_exact = comp_raw is not None
    if comp_raw is None:
        comp_raw, used_comp_fb, comp_exact = _get_index_observation(
            db, series_id, comparison_period, resolved_freq
        )
        if used_comp_fb is not None:
            used_comp = used_comp_fb

    if base_raw is None or comp_raw is None:
        missing_parts = []
        if base_raw is None:
            missing_parts.append(f"periodo base {base_period}")
        if comp_raw is None:
            missing_parts.append(f"periodo di confronto {comparison_period}")
        return None, f"Indice {series_id} non trovato per {' e '.join(missing_parts)}"

    if base_raw == 0:
        return None, f"Valore base nullo (0) per la serie {series_id}"

    # Costruisci la lista ordinata dei punti nell'intervallo
    missing_periods: list[str] = []
    raw_points: list[tuple[date, float]] = []
    for p in expected:
        if p in obs_by_period:
            raw_points.append((p, obs_by_period[p]))
        elif p == norm_base and base_raw is not None:
            raw_points.append((used_base, float(base_raw)))
            missing_periods.append(p.isoformat()[:7])
        elif p == norm_comp and comp_raw is not None:
            if used_comp != used_base:
                raw_points.append((used_comp, float(comp_raw)))
            missing_periods.append(p.isoformat()[:7])
        else:
            missing_periods.append(p.isoformat()[:7])

    if not raw_points:
        raw_points = [(used_base, float(base_raw))]
        if used_comp != used_base:
            raw_points.append((used_comp, float(comp_raw)))

    # Raccordo base ISTAT + normalizzazione a base 100 sul primo indice
    monthly_points: list[dict[str, Any]] = []
    base_link_applied_any = False
    last_link_info: BaseLinkInfo | None = None

    for idx, (pt_date, pt_raw) in enumerate(raw_points):
        if idx == 0:
            eff_val = pt_raw
            norm_val = 100.0
            link = BaseLinkInfo(applied=False)
        else:
            link = resolve_base_link(db, series_id, base_period, pt_date, pt_raw)
            eff_val = (
                link.homogenized_comp_value
                if link.applied and link.homogenized_comp_value is not None
                else pt_raw
            )
            if link.applied:
                base_link_applied_any = True
                last_link_info = link
            norm_val = (eff_val / float(base_raw)) * 100.0

        delta_pct = norm_val - 100.0
        monthly_points.append(
            {
                "period": pt_date.isoformat(),
                "raw_value": _round(pt_raw, 4),
                "homogenized_value": _round(eff_val, 4) if link.applied else None,
                "normalized_value": _round(norm_val, 4),
                "delta_percent": _round(delta_pct, 4),
                "_exact_norm": norm_val,
            }
        )

    mean_norm_exact = sum(pt["_exact_norm"] for pt in monthly_points) / len(monthly_points)
    mean_norm_rounded = _round(mean_norm_exact, 4)
    variation_rounded = _round(mean_norm_exact - 100.0, 4)

    # Rimuovi chiave interna _exact_norm dai punti serializzati
    clean_points = [
        {k: v for k, v in pt.items() if k != "_exact_norm"} for pt in monthly_points
    ]

    return {
        "series_id": series_id,
        "frequency": resolved_freq,
        "raw_base_value": _round(float(base_raw), 4),
        "raw_comparison_value": _round(float(comp_raw), 4),
        "normalized_base_value": 100.0,
        "mean_normalized_value": mean_norm_rounded,
        "mean_normalized_exact": mean_norm_exact,
        "variation_percent": variation_rounded,
        "periods_count": len(clean_points),
        "expected_periods_count": len(expected),
        "missing_periods": missing_periods,
        "monthly_points": clean_points,
        "used_base_period": used_base.isoformat() if used_base else None,
        "used_comparison_period": used_comp.isoformat() if used_comp else None,
        "base_exact": base_exact,
        "comparison_exact": comp_exact,
        "base_link_applied": base_link_applied_any,
        "base_link_info": last_link_info,
    }, None


def calculate_period_coverage(
    db: Session,
    components: dict[str, float],
    base_period: date,
    comparison_period: date,
) -> list[dict]:
    """Copertura dei periodi richiesti per ciascuna serie componente.

    Riporta, per ogni serie, l'osservazione che il calcolo utilizzerebbe
    (periodo usato, valore ed esattezza rispetto al periodo richiesto).
    ``satisfied`` = entrambi i periodi coperti con osservazione esatta.
    ``missing`` = nessuna osservazione definitiva disponibile (il calcolo
    fallirebbe per questa serie). Frequency-aware: normalizza i periodi
    richiesti alla frequenza della serie (quarterly→quarter-start).
    """
    freq_by_id = _freq_batch(db, list(components.keys()))
    coverage = []
    for series_id, weight in components.items():
        freq = freq_by_id.get(series_id, "monthly")
        base_value, used_base, base_exact = _get_index_observation(
            db, series_id, base_period, freq
        )
        comp_value, used_comp, comp_exact = _get_index_observation(
            db, series_id, comparison_period, freq
        )
        coverage.append(
            {
                "series_id": series_id,
                "weight": weight,
                "base": {
                    "requested": base_period.isoformat(),
                    "used": used_base.isoformat() if used_base else None,
                    "value": base_value,
                    "exact": base_exact,
                    "missing_months": (
                        _missing_months(used_base, base_period, freq)
                        if used_base and not base_exact
                        else []
                    ),
                },
                "comparison": {
                    "requested": comparison_period.isoformat(),
                    "used": used_comp.isoformat() if used_comp else None,
                    "value": comp_value,
                    "exact": comp_exact,
                    "missing_months": (
                        _missing_months(used_comp, comparison_period, freq)
                        if used_comp and not comp_exact
                        else []
                    ),
                },
                "satisfied": bool(base_exact and comp_exact),
                "missing": base_value is None or comp_value is None,
            }
        )
    return coverage


def _get_index_value(
    db: Session, series_id: str, period: date, frequency: str | None = None
) -> float | None:
    """Recupera valore indice ISTAT per serie/periodo (con fallback frequency-aware)."""
    # Se frequency non passata, _get_index_observation la risolve da DB
    value, _used, _exact = _get_index_observation(db, series_id, period, frequency)
    return value


def _periods_evidence(
    db: Session, series_ids: list[str], base_period: date, comparison_period: date
) -> dict:
    """Evidenza aggregata sulla copertura dei periodi richiesti per un insieme
    di serie: periodo usato (ultima osservazione disponibile considerata),
    esattezza e mesi solari non registrati. Per il periodo di confronto la
    segnalazione risponde a: "il calcolo non ha registrato quei mesi, quindi
    è partito dall'osservazione di <periodo usato>". Frequency-aware."""
    freq_by_id = _freq_batch(db, series_ids)
    base_used: set[str] = set()
    comp_used: set[str] = set()
    base_missing: set[str] = set()
    comp_missing: set[str] = set()
    base_exact_all = True
    comp_exact_all = True
    for series_id in series_ids:
        freq = freq_by_id.get(series_id, "monthly")
        _bv, used_base, base_exact = _get_index_observation(db, series_id, base_period, freq)
        _cv, used_comp, comp_exact = _get_index_observation(db, series_id, comparison_period, freq)
        if used_base:
            base_used.add(used_base.isoformat())
            if not base_exact:
                base_missing.update(_missing_months(used_base, base_period, freq))
        if not base_exact:
            base_exact_all = False
        if used_comp:
            comp_used.add(used_comp.isoformat())
            if not comp_exact:
                comp_missing.update(_missing_months(used_comp, comparison_period, freq))
        if not comp_exact:
            comp_exact_all = False
    return {
        "base": {
            "requested": base_period.isoformat(),
            "used": sorted(base_used)[-1] if base_used else None,
            "exact": base_exact_all,
            "missing_months": sorted(base_missing),
        },
        "comparison": {
            "requested": comparison_period.isoformat(),
            "used": sorted(comp_used)[-1] if comp_used else None,
            "exact": comp_exact_all,
            "missing_months": sorted(comp_missing),
        },
    }


def calculate_synthetic_index(
    db: Session,
    indices: dict[str, float],  # {series_id: weight_percent}
    period: date,
    base_period: date | None = None,
) -> tuple[float | None, list[str]]:
    """
    Calcola indice sintetico ponderato (per LAVORI multi-TOL o SERVIZI/FORNITURE multi-indice)

    Formula: Is = Σ(pi × ITOLi) dove pi è il peso percentuale.
    Se base_period è specificato, applica l'eventuale coefficiente di raccordo
    per omogeneizzare componenti che hanno cambiato base di riferimento tra base_period e period.

    Returns:
        (indice_sintetico, errori)
    """
    total_weight = sum(indices.values())
    if abs(total_weight - 100.0) > 0.01:
        return None, [f"I pesi devono sommarsi a 100% (attuale: {total_weight}%)"]

    errors = []
    synthetic = 0.0

    for series_id, weight in indices.items():
        # frequency-aware lookup
        freq = _resolve_series_frequency(db, series_id)
        value = _get_index_value(db, series_id, period, freq)
        if value is None:
            errors.append(f"Indice {series_id} non trovato per {period}")
            continue
        if base_period is not None:
            link = resolve_base_link(db, series_id, base_period, period, value)
            if link.applied and link.homogenized_comp_value is not None:
                value = link.homogenized_comp_value
        synthetic += (weight / 100.0) * value

    return _round(synthetic, 4), []


def calculate_weighted_variation(
    db: Session,
    components: dict[str, float],  # {series_id: weight_percent}
    base_period: date,
    comparison_period: date,
) -> tuple[float | None, list[dict], list[str]]:
    """
    Variazione come media ponderata delle variazioni dei singoli indici
    (Tabella D punto 7): Vt = Σ(wi/100)·Vt(i), dove
    Vt(i) = ((I_confronto − I_base) / I_base) × 100 per ciascun componente.
    Supporta coefficienti di raccordo tra basi ISTAT contigue (es. Base 2015 -> Base 2025).

    Returns:
        (variazione_totale, component_details, errori)
    component_details = [{series_id, weight, base_value, comparison_value,
                        variation_percent, ...}] per componente.
    """
    total_weight = sum(components.values())
    if abs(total_weight - 100.0) > 0.01:
        return None, [], [f"I pesi devono sommarsi a 100% (attuale: {total_weight}%)"]

    errors = []
    details = []
    weighted_sum = 0.0

    freq_by_id = _freq_batch(db, list(components.keys()))
    for series_id, weight in components.items():
        freq = freq_by_id.get(series_id, "monthly")
        base_value, used_base, base_exact = _get_index_observation(
            db, series_id, base_period, freq
        )
        comp_value, used_comp, comp_exact = _get_index_observation(
            db, series_id, comparison_period, freq
        )
        if base_value is None or comp_value is None:
            missing = []
            if base_value is None:
                missing.append(f"periodo base {base_period}")
            if comp_value is None:
                missing.append(f"periodo di confronto {comparison_period}")
            errors.append(f"Indice {series_id} non trovato per {', '.join(missing)}")
            continue

        base_link = resolve_base_link(
            db, series_id, base_period, comparison_period, comp_value
        )
        effective_comp = (
            base_link.homogenized_comp_value if base_link.applied else comp_value
        )
        variation = ((effective_comp - base_value) / base_value) * 100
        variation = _round(variation, 4)
        contribution = _round((weight / 100.0) * variation, 4)
        details.append(
            {
                "series_id": series_id,
                "weight": weight,
                "base_value": base_value,
                "comparison_value": comp_value,
                "homogenized_comparison_value": effective_comp if base_link.applied else None,
                "base_link_applied": base_link.applied,
                "base_link_coefficient": base_link.coefficient if base_link.applied else None,
                "base_link_note": base_link.note if base_link.applied else None,
                "variation_percent": variation,
                "contribution_percent": contribution,
                "used_base_period": used_base.isoformat() if used_base else None,
                "used_comparison_period": used_comp.isoformat() if used_comp else None,
                "base_exact": base_exact,
                "comparison_exact": comp_exact,
                "missing_base_months": (
                    _missing_months(used_base, base_period, freq)
                    if used_base and not base_exact
                    else []
                ),
                "missing_comparison_months": (
                    _missing_months(used_comp, comparison_period, freq)
                    if used_comp and not comp_exact
                    else []
                ),
            }
        )
        weighted_sum += contribution

    if errors:
        return None, details, errors

    return _round(weighted_sum, 4), details, []




def calculate_price_revision(
    db: Session,
    contract_type: ContractType,
    amount: float,
    base_period: date,
    comparison_period: date,
    indices_config: dict[str, Any],  # Configurazione indici (singolo o multiplo)
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
    averaging_mode: Literal["point", "plurimensile_mean"] = "point",
) -> dict[str, Any]:
    """
    Calcola revisione prezzi secondo il nuovo schema semplificato

    Args:
        contract_type: 'works', 'services' o 'supplies'
        amount: importo assoggettabile a revisione
        base_period: periodo di riferimento (data aggiudicazione)
        comparison_period: periodo di confronto (data rilevazione)
        indices_config: {
            'type': 'single' | 'composite',
            'single_series_id': str (se type='single'),
            'components': {series_id: weight_percent} (se type='composite')
        }
        works_pre_tol: True per procedure lavori antecedenti al D.M. MIT 743/2026
        reference_date: data di riferimento per il regime lavori pre-TOL (default: base_period)
        threshold_override: eventuale soglia personalizzata (per D.Lgs. 50/2016)
        recognition_override: eventuale coefficiente personalizzato (per D.Lgs. 50/2016)

    Returns:
        Dizionario con risultato calcolo completo
    """
    # 1. Determina parametri normativi
    effective_ref_date = reference_date if reference_date is not None else base_period
    params = resolve_normative_params(
        contract_type=contract_type,
        works_pre_tol=works_pre_tol,
        reference_date=effective_ref_date,
        threshold_override=threshold_override,
        recognition_override=recognition_override,
    )
    threshold = params["threshold_percent"]
    coefficient = params["recognition_rate_percent"]

    steps = []
    steps.append(
        {
            "step": 0,
            "description": "Parametri normativi applicabili",
            "details": {
                "tipo_contratto": contract_type,
                "regime": params["regime"],
                "art60_applicabile": params["art60_applicable"],
                "soglia_attivazione": f"{_fmt_num(threshold)}%",
                "coefficiente_riconoscimento": f"{_fmt_num(coefficient)}%",
                "riferimento": params["reference"],
            },
            "result": f"Soglia {_fmt_num(threshold)}%, Coefficiente {_fmt_num(coefficient)}%",
        }
    )

    # 2. Calcola indici base e confronto
    index_type = indices_config.get("type", "single")

    method = indices_config.get("method", "weighted_values")
    weighted_component_variations = None
    # Pre-inizializza per CodeQL e per gestire correttamente entrambi i rami single/composite
    series_id: str | None = indices_config.get("single_series_id")  # valorizzato solo se single
    components: dict[str, float] = {}
    variation_w: float | None = None
    comp_details: list[dict] = []
    base_value: float | None = None
    comp_value: float | None = None
    base_link = BaseLinkInfo(applied=False)
    effective_comp: float | None = None
    plurimensile_detail: dict[str, Any] | None = None
    pluri_variation_exact: float | None = None
    if index_type == "single":
        series_id = indices_config["single_series_id"]
        freq_single = _resolve_series_frequency(db, series_id)
        if averaging_mode == "plurimensile_mean":
            pluri, pluri_err = _calculate_plurimensile_series(
                db, series_id, base_period, comparison_period, freq_single
            )
            if pluri_err or pluri is None:
                return {
                    "error": pluri_err or "Errore nel calcolo della media plurimensile",
                    "series_id": series_id,
                    "base_period": base_period.isoformat(),
                    "comparison_period": comparison_period.isoformat(),
                }
            base_value = 100.0
            comp_value = pluri["mean_normalized_value"]
            effective_comp = pluri["mean_normalized_exact"]
            pluri_variation_exact = pluri["variation_percent"]
            if pluri["base_link_info"] is not None:
                base_link = pluri["base_link_info"]
            plurimensile_detail = {
                "averaging_mode": "plurimensile_mean",
                "series_id": series_id,
                "raw_base_value": pluri["raw_base_value"],
                "raw_comparison_value": pluri["raw_comparison_value"],
                "normalized_base_value": 100.0,
                "mean_normalized_value": pluri["mean_normalized_value"],
                "periods_count": pluri["periods_count"],
                "expected_periods_count": pluri["expected_periods_count"],
                "missing_periods": pluri["missing_periods"],
                "monthly_points": pluri["monthly_points"],
            }
            norm_terms = " + ".join(
                _fmt_num(pt["normalized_value"], 4) for pt in pluri["monthly_points"]
            )
            p_start = pluri["monthly_points"][0]["period"][:7]
            p_end = pluri["monthly_points"][-1]["period"][:7]
            calc_mean_str = (
                f"Media({p_start}..{p_end}) = ({norm_terms}) / {pluri['periods_count']} "
                f"= {_fmt_num(comp_value, 4)}"
            )
            step_details = {
                "serie": series_id,
                "modalita": "SAL plurimensile (normalizzazione base 100 + media periodo)",
                "formula": "Ĩ_t = (I_t / I_0) × 100; Media = (100 + Σ Ĩ_t) / N",
                "periodo_base": base_period.isoformat(),
                "valore_base_grezzo": pluri["raw_base_value"],
                "valore_base": 100.0,
                "periodo_confronto": comparison_period.isoformat(),
                "valore_confronto_grezzo": pluri["raw_comparison_value"],
                "valore_confronto": comp_value,
                "periodi_inclusi_media": pluri["periods_count"],
                "calculation": calc_mean_str,
                "monthly_points": pluri["monthly_points"],
            }
            if base_link.applied:
                step_details["raccordo_base"] = base_link.to_dict()
            res_text = (
                f"Base normalizzata: 100 (grezzo {_fmt_num(pluri['raw_base_value'])}), "
                f"Media periodo ({pluri['periods_count']} rilevazioni): {_fmt_num(comp_value, 4)}"
            )
            steps.append(
                {
                    "step": 1,
                    "description": "Normalizzazione a base 100 e media plurimensile SAL",
                    "formula": "Ĩ_t = (I_t / I_0) × 100; Media = (100 + Σ Ĩ_t) / N",
                    "calculation": calc_mean_str,
                    "details": step_details,
                    "result": res_text,
                }
            )
        else:
            base_value, used_base, base_exact = _get_index_observation(
                db, series_id, base_period, freq_single
            )
            comp_value, used_comp, comp_exact = _get_index_observation(
                db, series_id, comparison_period, freq_single
            )

            if base_value is None or comp_value is None:
                missing_parts = []
                if base_value is None:
                    missing_parts.append(f" Periodo base: {base_period}")
                if comp_value is None:
                    missing_parts.append(f" Periodo di confronto: {comparison_period}")
                return {
                    "error": (
                        "La serie ISTAT selezionata non contiene dati definitivi per i periodi richiesti.\n"  # noqa: E501
                        "\n"
                        "Dati mancanti:"
                        f"{''.join(missing_parts)}"
                        f"\nSerie ISTAT: {series_id}\n"
                        "\n"
                        "Possibili cause:\n"
                        "• Il periodo non è coperto dalla serie selezionata\n"
                        "• Il dato esiste ma è provvisorio (non ancora certificato ISTAT)\n"
                        "• La data inserita non corrisponde al formato atteso (AAAA-MM-01)\n"
                        "\n"
                        "Cosa fare:\n"
                        "• Rivedere il Periodo base e il Periodo di confronto (step 5)\n"
                        "• Scegliere una serie ISTAT diversa (step 4)\n"
                        "• Se il problema persiste, contattare l'amministratore"
                    ),
                    "series_id": series_id,
                    "base_period": base_period.isoformat(),
                    "comparison_period": comparison_period.isoformat(),
                }

            base_link = resolve_base_link(
                db, series_id, base_period, comparison_period, comp_value
            )
            effective_comp = (
                base_link.homogenized_comp_value if base_link.applied else comp_value
            )

            step_details = {
                "serie": series_id,
                "periodo_base": base_period.isoformat(),
                "valore_base": base_value,
                "periodo_confronto": comparison_period.isoformat(),
                "valore_confronto": comp_value,
            }
            if base_link.applied:
                step_details["valore_confronto_omogeneizzato"] = effective_comp
                step_details["raccordo_base"] = base_link.to_dict()
                c_val = base_link.coefficient
                res_text = (
                    f"Indice base: {_fmt_num(base_value)}, "
                    f"Indice confronto: {_fmt_num(comp_value)} "
                    f"(omogeneizzato a base 2015: {_fmt_num(effective_comp)}, "
                    f"coeff. {_fmt_num(c_val, 4)})"
                )
            else:
                res_text = (
                    f"Indice base: {_fmt_num(base_value)}, Indice confronto: {_fmt_num(comp_value)}"
                )

            steps.append(
                {
                    "step": 1,
                    "description": "Recupero indici ISTAT",
                    "details": step_details,
                    "result": res_text,
                }
            )

    elif averaging_mode == "plurimensile_mean":  # composite + plurimensile_mean
        components = indices_config["components"] or {}
        total_weight = sum(components.values())
        if abs(total_weight - 100.0) > 0.01:
            return {
                "error": "Errori nel calcolo media plurimensile composita",
                "comparison_errors": [
                    f"I pesi devono sommarsi a 100% (attuale: {total_weight}%)"
                ],
            }
        freq_by_id = _freq_batch(db, list(components.keys()))
        comp_pluri_rows: list[dict[str, Any]] = []
        comp_errors: list[str] = []
        weighted_mean_exact = 0.0
        weighted_var_sum = 0.0
        comp_details = []
        for sid, weight in components.items():
            pluri, pluri_err = _calculate_plurimensile_series(
                db, sid, base_period, comparison_period, freq_by_id.get(sid, "monthly")
            )
            if pluri_err or pluri is None:
                comp_errors.append(pluri_err or f"Errore serie {sid}")
                continue
            contribution = _round((weight / 100.0) * pluri["variation_percent"], 4)
            weighted_mean_exact += (weight / 100.0) * pluri["mean_normalized_exact"]
            weighted_var_sum += contribution
            link_info = pluri["base_link_info"]
            comp_details.append(
                {
                    "series_id": sid,
                    "weight": weight,
                    "base_value": 100.0,
                    "raw_base_value": pluri["raw_base_value"],
                    "comparison_value": pluri["mean_normalized_value"],
                    "raw_comparison_value": pluri["raw_comparison_value"],
                    "homogenized_comparison_value": None,
                    "base_link_applied": pluri["base_link_applied"],
                    "base_link_coefficient": link_info.coefficient if link_info else None,
                    "base_link_note": link_info.note if link_info else None,
                    "variation_percent": pluri["variation_percent"],
                    "contribution_percent": contribution,
                    "used_base_period": pluri["used_base_period"],
                    "used_comparison_period": pluri["used_comparison_period"],
                    "base_exact": pluri["base_exact"],
                    "comparison_exact": pluri["comparison_exact"],
                    "missing_base_months": [],
                    "missing_comparison_months": pluri["missing_periods"],
                }
            )
            comp_pluri_rows.append(
                {
                    "series_id": sid,
                    "weight": weight,
                    "raw_base_value": pluri["raw_base_value"],
                    "raw_comparison_value": pluri["raw_comparison_value"],
                    "normalized_base_value": 100.0,
                    "mean_normalized_value": pluri["mean_normalized_value"],
                    "variation_percent": pluri["variation_percent"],
                    "periods_count": pluri["periods_count"],
                    "expected_periods_count": pluri["expected_periods_count"],
                    "missing_periods": pluri["missing_periods"],
                    "monthly_points": pluri["monthly_points"],
                }
            )
        if comp_errors:
            return {
                "error": "Errori nel calcolo media plurimensile composita",
                "comparison_errors": comp_errors,
            }
        base_value = 100.0
        comp_value = _round(weighted_mean_exact, 4)
        variation_w = _round(weighted_var_sum, 4)
        pluri_variation_exact = variation_w
        weighted_component_variations = comp_details
        plurimensile_detail = {
            "averaging_mode": "plurimensile_mean",
            "normalized_base_value": 100.0,
            "mean_normalized_value": comp_value,
            "components": comp_pluri_rows,
        }
        comp_mean_lines = []
        for c in comp_pluri_rows:
            c_terms = " + ".join(
                _fmt_num(pt["normalized_value"], 4) for pt in c["monthly_points"]
            )
            c_start = c["monthly_points"][0]["period"][:7]
            c_end = c["monthly_points"][-1]["period"][:7]
            comp_mean_lines.append(
                f"{c['series_id']} ({_fmt_num(c['weight'])}%): "
                f"Media({c_start}..{c_end}) = ({c_terms}) / {c['periods_count']} "
                f"= {_fmt_num(c['mean_normalized_value'], 4)}"
            )
        terms = [
            f"({_fmt_num(d['weight'] / 100, 2)})×{_fmt_num(d['variation_percent'], 4)}"
            for d in comp_details
        ]
        calculation_display = (
            " | ".join(comp_mean_lines)
            + " | Vt = "
            + " + ".join(terms)
            + f" = {_fmt_num(variation_w, 4)}%"
        )
        comp_formula = (
            "Ĩi,t = (Ii,t / Ii,0) × 100; "
            "Īi = media(100, ..., Ĩi,SAL); Vt = Σ(wi/100)·(Īi − 100)"
        )
        steps.append(
            {
                "step": 1,
                "description": "Normalizzazione a base 100 e media plurimensile SAL (composito)",
                "formula": comp_formula,
                "calculation": calculation_display,
                "details": {
                    "componenti": components,
                    "modalita": "SAL plurimensile (normalizzazione base 100 + media periodo)",
                    "formula": comp_formula,
                    "periodo_base": base_period.isoformat(),
                    "indice_sintetico_base": 100.0,
                    "periodo_confronto": comparison_period.isoformat(),
                    "indice_sintetico_confronto": comp_value,
                    "component_details": comp_details,
                    "calculation": calculation_display,
                },
                "result": (
                    f"Base: 100, Media ponderata periodo: {_fmt_num(comp_value, 4)} "
                    f"(Vt = {_fmt_num(variation_w, 4)}%)"
                ),
            }
        )

    else:  # composite (point)
        components = indices_config["components"] or {}

        method = indices_config.get("method", "weighted_values")
        weighted_component_variations = None

        if method == "weighted_variations":
            variation_w, comp_details, weighted_errors = calculate_weighted_variation(
                db, components, base_period, comparison_period
            )
            if weighted_errors:
                return {
                    "error": "Errori nel calcolo media ponderata variazioni",
                    "comparison_errors": weighted_errors,
                }
            # Valori sintetici solo per display (media ponderata dei VALORI)
            base_value, base_errors = calculate_synthetic_index(db, components, base_period)
            comp_value, comp_errors = calculate_synthetic_index(
                db, components, comparison_period, base_period=base_period
            )
            weighted_component_variations = comp_details
        else:
            base_value, base_errors = calculate_synthetic_index(db, components, base_period)
            comp_value, comp_errors = calculate_synthetic_index(
                db, components, comparison_period, base_period=base_period
            )
        component_details = None
        calculation_display = None
        if method == "weighted_variations":
            component_details = [
                {
                    "series_id": d["series_id"],
                    "weight": d["weight"],
                    "base_value": d["base_value"],
                    "comparison_value": d["comparison_value"],
                    "variation_percent": d["variation_percent"],
                    "contribution_percent": d["contribution_percent"],
                    "used_base_period": d["used_base_period"],
                    "used_comparison_period": d["used_comparison_period"],
                    "base_exact": d["base_exact"],
                    "comparison_exact": d["comparison_exact"],
                    "missing_base_months": d["missing_base_months"],
                    "missing_comparison_months": d["missing_comparison_months"],
                }
                for d in comp_details
            ]
            terms = [
                f"({_fmt_num(d['weight'] / 100, 2)})×{_fmt_num(d['variation_percent'], 4)}"
                for d in component_details
            ]
            calculation_display = "Vt = " + " + ".join(terms) + f" = {_fmt_num(variation_w, 4)}%"

        steps.append(
            {
                "step": 1,
                "description": (
                    "Calcolo media ponderata delle variazioni"
                    if method == "weighted_variations"
                    else "Calcolo indice sintetico ponderato"
                ),
                "details": {
                    "componenti": components,
                    "formula": (
                        "Vt = Σ(wi/100)·Vt(i), Vt(i) = ((Ii_confronto − Ii_base)/Ii_base) × 100"
                        if method == "weighted_variations"
                        else "Is = Σ(pi × Ii) dove pi è il peso percentuale"
                    ),
                    "periodo_base": base_period.isoformat(),
                    "indice_sintetico_base": base_value,
                    "periodo_confronto": comparison_period.isoformat(),
                    "indice_sintetico_confronto": comp_value,
                    **(
                        {"component_details": component_details, "calculation": calculation_display}
                        if method == "weighted_variations"
                        else {}
                    ),
                },
                "result": (
                    f"Vt = {_fmt_num(variation_w, 4)}%"
                    if method == "weighted_variations"
                    else (
                        f"Is base: {_fmt_num(base_value)}, "
                        f"Is confronto: {_fmt_num(comp_value)}"
                    )
                ),
            }
        )
    # Evidenza sui periodi richiesti: mesi non registrati e periodo usato.
    period_evidence = _periods_evidence(
        db,
        [series_id] if index_type == "single" and series_id else list(components.keys()),
        base_period,
        comparison_period,
    )

    # 3. Calcola variazione percentuale
    if averaging_mode == "plurimensile_mean" and pluri_variation_exact is not None:
        variation = pluri_variation_exact
        comp_calc = comp_value
    elif method == "weighted_variations":
        # variation_w è definito solo in ramo composite+weighted_variations; fallback difensivo
        assert variation_w is not None, "variation_w deve essere calcolata per weighted_variations"
        variation = variation_w
        comp_calc = comp_value
    else:
        assert base_value is not None and comp_value is not None and base_value != 0
        comp_calc = (
            effective_comp
            if index_type == "single" and base_link.applied and effective_comp is not None
            else comp_value
        )
        variation = ((comp_calc - base_value) / base_value) * 100
        variation = _round(variation, 4)

    if averaging_mode == "plurimensile_mean":
        formula_str = "((Media_normalizzata - 100) / 100) × 100"
        calc_str = f"(({_fmt_num(comp_value, 4)} - 100) / 100) × 100 = {_fmt_num(variation)}%"
    else:
        formula_str = (
            f"(({_fmt_num(comp_calc)} - {_fmt_num(base_value)}) / {_fmt_num(base_value)}) × 100"
            if index_type == "single" and base_link.applied
            else "((I_confronto - I_base) / I_base) × 100"
        )
        calc_str = (
            f"(({_fmt_num(comp_calc)} - {_fmt_num(base_value)}) / {_fmt_num(base_value)}) × 100 "
            f"= {_fmt_num(variation)}%"
            if index_type == "single" and base_link.applied
            else (
                f"(({_fmt_num(comp_value)} - {_fmt_num(base_value)}) "
                f"/ {_fmt_num(base_value)}) × 100 = {_fmt_num(variation)}%"
            )
        )
    steps.append(
        {
            "step": 2,
            "description": "Calcolo variazione percentuale",
            "formula": formula_str,
            "calculation": calc_str,
            "result": f"Variazione: {_fmt_num(variation)}%",
        }
    )
    # 4. Verifica superamento soglia
    is_threshold_exceeded = abs(variation) > threshold

    steps.append(
        {
            "step": 3,
            "description": "Verifica soglia di attivazione",
            "formula": "|Variazione%| > Soglia%",
            "calculation": f"|{_fmt_num(variation)}%| > {_fmt_num(threshold)}%",
            "result": "SOGLIA SUPERATA" if is_threshold_exceeded else "SOGLIA NON SUPERATA",
        }
    )
    if index_type == "single":
        base_link_applied = base_link.applied
        base_link_details = base_link.to_dict() if base_link.applied else None
    else:
        composite_notes: list[str] = []
        if weighted_component_variations:
            for d in weighted_component_variations:
                if d.get("base_link_applied") and d.get("base_link_note"):
                    composite_notes.append(d["base_link_note"])
        else:
            for sid in components.keys():
                clink = resolve_base_link(db, sid, base_period, comparison_period)
                if clink.applied and clink.note:
                    composite_notes.append(clink.note)
        base_link_applied = len(composite_notes) > 0
        base_link_details = composite_notes if base_link_applied else None


    if not is_threshold_exceeded:
        return {
            "contract_type": contract_type,
            "indices_config": indices_config,
            "base_value": base_value,
            "comparison_value": comp_value,
            "homogenized_comparison_value": (
                effective_comp if index_type == "single" and base_link.applied else None
            ),
            "base_link_applied": base_link_applied,
            "base_link_details": base_link_details,
            "variation_percent": variation,
            "weighted_component_variations": weighted_component_variations,
            "averaging_mode": averaging_mode,
            "plurimensile_detail": plurimensile_detail,
            "period_evidence": period_evidence,
            "threshold_percent": threshold,
            "threshold_exceeded": False,
            "excess_percent": 0.0,
            "recognition_percent": coefficient,
            "normative_regime": params["regime"],
            "normative_reference": params["reference"],
            "art60_applicable": params["art60_applicable"],
            "revision_amount": 0.0,
            "formula_detail": "\n".join(
                f"Passo {s['step']}: {s['description']} — {s['result']}" for s in steps
            ),
            "steps": steps,
            "is_applicable": False,
            "summary": (
                f"Nessuna revisione: variazione {_fmt_num(variation)}% "
                f"entro soglia {_fmt_num(threshold)}%"
            ),
        }

    # 5. Calcola eccedenza rispetto alla soglia
    # Mantiene il segno della variazione (positivo = aumento, negativo = diminuzione)
    if variation > 0:
        excess = variation - threshold
    else:
        excess = variation + threshold

    excess = _round(excess, 4)

    steps.append(
        {
            "step": 4,
            "description": "Calcolo quota eccedente la soglia",
            "formula": "Variazione% - Soglia% (se positiva) o Variazione% + Soglia% (se negativa)",
            "calculation": (
                f"{_fmt_num(variation)}% {'−' if variation > 0 else '+'} "
                f"{_fmt_num(threshold)}% = {_fmt_num(excess)}%"
            ),
            "result": f"Eccedenza: {_fmt_num(excess)}%",
        }
    )

    # 6. Applicazione coefficiente di riconoscimento
    revision_amount = amount * (excess / 100.0) * (coefficient / 100.0)
    revision_amount = _round(revision_amount, 2)

    steps.append(
        {
            "step": 5,
            "description": "Applicazione coefficiente di riconoscimento",
            "formula": "Importo × (Eccedenza% / 100) × (Coefficiente% / 100)",
            "calculation": (
                f"{format_it_currency(amount)} × ({_fmt_num(excess)} / 100) "
                f"× ({_fmt_num(coefficient)} / 100)"
            ),
            "result": format_it_currency(revision_amount),
        }
    )

    # 7. Determina tipologia (aumento/diminuzione)
    revision_type = (
        "aumento" if revision_amount > 0 else "diminuzione" if revision_amount < 0 else "nulla"
    )

    return {
        "contract_type": contract_type,
        "indices_config": indices_config,
        "base_value": base_value,
        "comparison_value": comp_value,
        "variation_percent": variation,
        "weighted_component_variations": weighted_component_variations,
        "averaging_mode": averaging_mode,
        "plurimensile_detail": plurimensile_detail,
        "period_evidence": period_evidence,
        "threshold_percent": threshold,
        "threshold_exceeded": True,
        "excess_percent": excess,
        "recognition_percent": coefficient,
        "normative_regime": params["regime"],
        "normative_reference": params["reference"],
        "art60_applicable": params["art60_applicable"],
        "revision_amount": revision_amount,
        "revision_amount_abs": abs(revision_amount),
        "revision_type": revision_type,
        "formula_detail": "\n".join(
            f"Passo {s['step']}: {s['description']} — {s['result']}" for s in steps
        ),
        "homogenized_comparison_value": (
            effective_comp if index_type == "single" and base_link.applied else None
        ),
        "base_link_applied": base_link_applied,
        "base_link_details": base_link_details,
        "steps": steps,
        "is_applicable": True,
        "summary": (
            f"Revisione prezzi in {revision_type}: "
            f"{format_it_currency(abs(revision_amount))} "
            f"(variazione {_fmt_num(variation)}%, eccedenza {_fmt_num(excess)}%, "
            f"coefficiente {_fmt_num(coefficient)}%)"
        ),
    }


def calculate_multi_component_revision(
    db: Session,
    contract_type: ContractType,
    components: list[dict[str, Any]],  # Ogni componente ha: {amount, indices_config, description}
    base_period: date,
    comparison_period: date,
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
    averaging_mode: Literal["point", "plurimensile_mean"] = "point",
) -> dict[str, Any]:
    """
    Calcolo revisione per contratti multi-componente (Art. 13 - Appalti multi-oggetto)

    Applicabile a:
    - Contratti con prestazioni di natura diversa (CPV diversi)
    - Ogni componente può avere indici diversi

    La clausola si attiva solo se la variazione complessiva supera la soglia applicabile
    """
    effective_ref_date = reference_date if reference_date is not None else base_period
    params = resolve_normative_params(
        contract_type=contract_type,
        works_pre_tol=works_pre_tol,
        reference_date=effective_ref_date,
        threshold_override=threshold_override,
        recognition_override=recognition_override,
    )
    threshold = params["threshold_percent"]

    component_results = []
    total_amount = 0.0
    weighted_revision = 0.0

    for i, comp in enumerate(components):
        result = calculate_price_revision(
            db=db,
            contract_type=contract_type,
            amount=comp["amount"],
            base_period=base_period,
            comparison_period=comparison_period,
            indices_config=comp["indices_config"],
            works_pre_tol=works_pre_tol,
            reference_date=effective_ref_date,
            threshold_override=threshold_override,
            recognition_override=recognition_override,
            averaging_mode=averaging_mode,
        )

        if "error" in result:
            return {
                "error": (
                    f"Errore componente {i + 1} ({comp.get('description', 'N/D')}): "
                    f"{result['error']}"
                ),
            }

        component_results.append(
            {
                "component_index": i + 1,
                "description": comp.get("description", f"Componente {i + 1}"),
                "amount": comp["amount"],
                "result": result,
            }
        )

        total_amount += comp["amount"]
        weighted_revision += result["revision_amount"]

    # Calcola variazione percentuale complessiva
    overall_variation = (weighted_revision / total_amount) * 100 if total_amount > 0 else 0
    overall_variation = _round(overall_variation, 4)

    is_threshold_exceeded = abs(overall_variation) > threshold

    rev_display = format_it_currency(abs(weighted_revision) if is_threshold_exceeded else 0)
    return {
        "is_multi_component": True,
        "contract_type": contract_type,
        "total_amount": total_amount,
        "components": component_results,
        "overall_variation_percent": overall_variation,
        "threshold_percent": threshold,
        "threshold_exceeded": is_threshold_exceeded,
        "revision_amount": weighted_revision if is_threshold_exceeded else 0.0,
        "is_applicable": is_threshold_exceeded,
        "summary": (
            f"Contratto multi-componente: {len(components)} componenti. "
            f"Variazione complessiva {_fmt_num(overall_variation)}%. "
            f"{'Soglia SUPERATA' if is_threshold_exceeded else 'Soglia NON superata'}. "
            f"Revisione: {rev_display}"
        ),
        "normative_reference": f"{params['reference']}, Art. 13 - Appalti multi-oggetto",
    }
