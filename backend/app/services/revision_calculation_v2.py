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


def _round_coeff_tabella_b(val: float) -> float:
    """Arrotonda il coefficiente di revisione alla 4ª cifra decimale (half-up).

    Secondo Allegato II.2-bis, Tabella B, punto 4: l'arrotondamento viene operato
    per eccesso all'unità superiore qualora la quinta cifra decimale sia >= 5.
    """
    d = Decimal(str(val)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    return float(d)


def _format_period_label(d: date, freq: str) -> str:
    norm_freq = (freq or "monthly").lower()
    if norm_freq == "yearly":
        norm_freq = "annual"
    if norm_freq == "quarterly":
        return _format_quarter(d)
    if norm_freq == "annual":
        return d.isoformat()[:4]
    return d.isoformat()[:7]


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


def _calculate_works_sal_series(
    db: Session,
    series_id: str,
    award_base_period: date,
    sal_period_start: date,
    sal_period_end: date,
    freq: str | None = None,
    strict_mode: bool = True,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Normalizza una serie a base 100 al mese di aggiudicazione e calcola
    i valori/la media sul solo periodo di lavorazione della SAL [start, end].

    Ritorna (data, error_info). Se strict_mode=True e mancano osservazioni
    definitive sul mese base o nella finestra della SAL, ritorna error_info
    con ``missing_data=True`` e ``missing_periods``.
    """
    resolved_freq = freq or _resolve_series_frequency(db, series_id)
    if resolved_freq == "yearly":
        resolved_freq = "annual"

    norm_award = _normalize_to_frequency(award_base_period, resolved_freq)
    expected = _expected_periods_in_range(sal_period_start, sal_period_end, resolved_freq)
    norm_start = expected[0]
    norm_end = expected[-1]

    if strict_mode:
        base_obs = get_strict_index_observation(db, series_id, norm_award, resolved_freq)
        missing_sal = get_missing_strict_periods_in_range(
            db, series_id, sal_period_start, sal_period_end, resolved_freq
        )
        missing_labels: list[str] = []
        if base_obs is None:
            missing_labels.append(f"base {_format_period_label(norm_award, resolved_freq)}")
        missing_labels.extend(_format_period_label(p, resolved_freq) for p in missing_sal)
        if missing_labels:
            return None, {
                "missing_data": True,
                "series_id": series_id,
                "missing_periods": missing_labels,
                "message": (
                    f"Dati definitivi mancanti per {series_id}: "
                    f"{', '.join(missing_labels[:8])}"
                    + (f" (+{len(missing_labels) - 8})" if len(missing_labels) > 8 else "")
                ),
            }
        base_raw = float(base_obs[0])
        used_base = base_obs[1]
        base_exact = True
    else:
        base_raw_opt, used_base_opt, base_exact = _get_index_observation(
            db, series_id, award_base_period, resolved_freq
        )
        if base_raw_opt is None or used_base_opt is None:
            return None, {
                "missing_data": True,
                "series_id": series_id,
                "missing_periods": [_format_period_label(norm_award, resolved_freq)],
                "message": f"Indice {series_id} non trovato per periodo base {award_base_period}",
            }
        base_raw = float(base_raw_opt)
        used_base = used_base_opt

    if base_raw == 0:
        return None, {
            "missing_data": False,
            "series_id": series_id,
            "missing_periods": [],
            "message": f"Valore base nullo (0) per la serie {series_id}",
        }

    rows = (
        db.query(IndexObservation)
        .filter(
            IndexObservation.series_id == series_id,
            IndexObservation.ref_period >= norm_start,
            IndexObservation.ref_period <= norm_end,
            IndexObservation.is_definitive.is_(True),
        )
        .order_by(IndexObservation.ref_period.asc())
        .all()
    )
    obs_by_period: dict[date, float] = {r.ref_period: float(r.value) for r in rows}

    raw_points: list[tuple[date, float]] = []
    missing_sal_labels: list[str] = []
    for p in expected:
        if p in obs_by_period:
            raw_points.append((p, obs_by_period[p]))
        elif not strict_mode:
            fb_val, fb_used, _ = _get_index_observation(db, series_id, p, resolved_freq)
            if fb_val is not None and fb_used is not None:
                raw_points.append((p, float(fb_val)))
            missing_sal_labels.append(_format_period_label(p, resolved_freq))
        else:
            missing_sal_labels.append(_format_period_label(p, resolved_freq))

    if not raw_points:
        return None, {
            "missing_data": True,
            "series_id": series_id,
            "missing_periods": missing_sal_labels or [
                _format_period_label(p, resolved_freq) for p in expected
            ],
            "message": f"Nessuna osservazione definitiva per {series_id} nel periodo SAL",
        }

    monthly_points: list[dict[str, Any]] = []
    base_link_applied_any = False
    last_link_info: BaseLinkInfo | None = None

    for pt_date, pt_raw in raw_points:
        if pt_date == used_base:
            eff_val = pt_raw
            norm_val = 100.0
            link = BaseLinkInfo(applied=False)
        else:
            link = resolve_base_link(db, series_id, award_base_period, pt_date, pt_raw)
            eff_val = (
                link.homogenized_comp_value
                if link.applied and link.homogenized_comp_value is not None
                else pt_raw
            )
            if link.applied:
                base_link_applied_any = True
                last_link_info = link
            norm_val = (eff_val / base_raw) * 100.0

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
    coeff_raw = (mean_norm_exact - 100.0) / 100.0
    coeff_rounded = _round_coeff_tabella_b(coeff_raw)
    variation_rounded = _round(coeff_rounded * 100.0, 2)

    clean_points = [
        {k: v for k, v in pt.items() if k != "_exact_norm"} for pt in monthly_points
    ]
    exact_by_period = {pt["period"]: pt["_exact_norm"] for pt in monthly_points}

    return {
        "series_id": series_id,
        "frequency": resolved_freq,
        "raw_base_value": _round(base_raw, 4),
        "raw_start_value": _round(raw_points[0][1], 4),
        "raw_end_value": _round(raw_points[-1][1], 4),
        "normalized_base_value": 100.0,
        "mean_normalized_value": mean_norm_rounded,
        "mean_normalized_exact": mean_norm_exact,
        "revision_coefficient": coeff_rounded,
        "variation_percent": variation_rounded,
        "periods_count": len(clean_points),
        "expected_periods_count": len(expected),
        "missing_periods": missing_sal_labels,
        "monthly_points": clean_points,
        "exact_by_period": exact_by_period,
        "used_base_period": used_base.isoformat(),
        "used_start_period": raw_points[0][0].isoformat(),
        "used_end_period": raw_points[-1][0].isoformat(),
        "base_exact": base_exact,
        "base_link_applied": base_link_applied_any,
        "base_link_info": last_link_info,
    }, None


def _validate_works_sal_period_and_amount(
    award_base_period: date,
    sal_period_start: date,
    sal_period_end: date,
    amount: float,
) -> tuple[date, date, date] | dict[str, Any]:
    norm_award = date(award_base_period.year, award_base_period.month, 1)
    norm_start = date(sal_period_start.year, sal_period_start.month, 1)
    norm_end = date(sal_period_end.year, sal_period_end.month, 1)

    if norm_start < norm_award:
        return {
            "error": (
                "L'inizio del periodo della SAL non può precedere il mese di aggiudicazione "
                f"({norm_award.strftime('%Y-%m')})."
            ),
            "missing_data": False,
        }
    if norm_end < norm_start:
        return {
            "error": "La fine del periodo della SAL deve essere uguale o successiva all'inizio.",
            "missing_data": False,
        }
    if amount <= 0:
        return {
            "error": "L'importo maturato della SAL deve essere maggiore di zero.",
            "missing_data": False,
        }
    return norm_award, norm_start, norm_end


def _fetch_works_sal_series_map(
    db: Session,
    series_ids: list[str],
    norm_award: date,
    norm_start: date,
    norm_end: date,
    strict_mode: bool,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    """Carica e normalizza a Base 100 ogni serie univoca richiesta dalla SAL."""
    unique_sids = list(dict.fromkeys(series_ids))
    freq_by_id = _freq_batch(db, unique_sids)
    series_map: dict[str, dict[str, Any]] = {}
    missing_errors: list[dict[str, Any]] = []
    other_errors: list[str] = []

    for sid in unique_sids:
        res_s, err_s = _calculate_works_sal_series(
            db=db,
            series_id=sid,
            award_base_period=norm_award,
            sal_period_start=norm_start,
            sal_period_end=norm_end,
            freq=freq_by_id.get(sid, "monthly"),
            strict_mode=strict_mode,
        )
        if err_s is not None or res_s is None:
            if err_s and err_s.get("missing_data"):
                missing_errors.append(err_s)
            else:
                other_errors.append(err_s["message"] if err_s else f"Errore serie {sid}")
            continue
        series_map[sid] = res_s

    if missing_errors or other_errors:
        msgs = [e["message"] for e in missing_errors] + other_errors
        return {}, {
            "error": "\n".join(msgs),
            "missing_data": len(missing_errors) > 0,
            "missing_by_series": {
                e["series_id"]: e["missing_periods"] for e in missing_errors
            },
        }
    return series_map, None


def _aggregate_weighted_sal_index(
    series_map: dict[str, dict[str, Any]],
    weighted_items: list[dict[str, Any]],
    sal_type: str,
    p_start_lbl: str,
    p_end_lbl: str,
) -> dict[str, Any]:
    """Aggrega più serie normalizzate Base 100 in un indice sintetico e relativo coeff."""
    series_results: list[dict[str, Any]] = []
    for item in weighted_items:
        sid = str(item["series_id"])
        sr = series_map[sid]
        series_results.append(
            {
                **sr,
                "weight": float(item["weight"]),
                "tol_code": item.get("tol_code"),
                "sal_amount_net": item.get("amount"),
            }
        )

    is_px_exact = sum(
        (sr["weight"] / 100.0) * sr["mean_normalized_exact"] for sr in series_results
    )
    is_px = _round(is_px_exact, 4)

    period_sets = [tuple(pt["period"] for pt in sr["monthly_points"]) for sr in series_results]
    synthetic_monthly_points: list[dict[str, Any]] = []
    if period_sets and all(ps == period_sets[0] for ps in period_sets):
        for p_str in period_sets[0]:
            val_t = sum(
                (sr["weight"] / 100.0) * sr["exact_by_period"][p_str]
                for sr in series_results
            )
            synthetic_monthly_points.append(
                {
                    "period": p_str,
                    "normalized_value": _round(val_t, 4),
                    "delta_percent": _round(val_t - 100.0, 4),
                }
            )

    raw_coeff = (is_px_exact - 100.0) / 100.0
    coeff = _round_coeff_tabella_b(raw_coeff)
    coeff_dec = Decimal(str(coeff))
    variation_percent = float((coeff_dec * Decimal("100")).quantize(Decimal("0.01")))

    base_link_notes: list[str] = []
    comp_details: list[dict[str, Any]] = []
    comp_pluri_rows: list[dict[str, Any]] = []
    for sr in series_results:
        link_info: BaseLinkInfo | None = sr["base_link_info"]
        if sr["base_link_applied"] and link_info and link_info.note:
            base_link_notes.append(link_info.note)
        contrib_pct = _round((sr["weight"] / 100.0) * sr["variation_percent"], 4)
        comp_details.append(
            {
                "series_id": sr["series_id"],
                "tol_code": sr.get("tol_code"),
                "weight": sr["weight"],
                "sal_amount_net": sr.get("sal_amount_net"),
                "base_value": 100.0,
                "raw_base_value": sr["raw_base_value"],
                "comparison_value": sr["mean_normalized_value"],
                "raw_comparison_value": sr["raw_end_value"],
                "homogenized_comparison_value": None,
                "base_link_applied": sr["base_link_applied"],
                "base_link_coefficient": link_info.coefficient if link_info else None,
                "base_link_note": link_info.note if link_info else None,
                "variation_percent": sr["variation_percent"],
                "revision_coefficient": sr["revision_coefficient"],
                "contribution_percent": contrib_pct,
                "used_base_period": sr["used_base_period"],
                "used_comparison_period": sr["used_end_period"],
                "base_exact": True,
                "comparison_exact": True,
                "missing_base_months": [],
                "missing_comparison_months": [],
            }
        )
        comp_pluri_rows.append(
            {
                "series_id": sr["series_id"],
                "tol_code": sr.get("tol_code"),
                "weight": sr["weight"],
                "sal_amount_net": sr.get("sal_amount_net"),
                "raw_base_value": sr["raw_base_value"],
                "raw_comparison_value": sr["raw_end_value"],
                "normalized_base_value": 100.0,
                "mean_normalized_value": sr["mean_normalized_value"],
                "variation_percent": sr["variation_percent"],
                "periods_count": sr["periods_count"],
                "expected_periods_count": sr["expected_periods_count"],
                "missing_periods": sr["missing_periods"],
                "monthly_points": sr["monthly_points"],
            }
        )

    base_link_applied = len(base_link_notes) > 0
    base_link_details: Any = None
    if base_link_applied:
        base_link_details = (
            series_results[0]["base_link_info"].to_dict()
            if len(series_results) == 1 and series_results[0]["base_link_info"] is not None
            else base_link_notes
        )

    months_n = (
        len(synthetic_monthly_points)
        if synthetic_monthly_points
        else series_results[0]["periods_count"]
    )
    if synthetic_monthly_points:
        terms_str = " + ".join(
            _fmt_num(pt["normalized_value"], 4) for pt in synthetic_monthly_points
        )
        calc_is_str = (
            f"IS({p_start_lbl}) = {_fmt_num(is_px, 4)}"
            if sal_type == "monthly"
            else (
                f"Media({p_start_lbl}..{p_end_lbl}) = "
                f"({terms_str}) / {months_n} = {_fmt_num(is_px, 4)}"
            )
        )
    else:
        calc_is_str = " + ".join(
            f"({_fmt_num(c['weight'] / 100, 2)})×{_fmt_num(c['mean_normalized_value'], 4)}"
            for c in comp_pluri_rows
        ) + f" = {_fmt_num(is_px, 4)}"

    return {
        "index_px": is_px,
        "index_px_exact": is_px_exact,
        "raw_coeff": raw_coeff,
        "coeff": coeff,
        "coeff_dec": coeff_dec,
        "variation_percent": variation_percent,
        "synthetic_monthly_points": synthetic_monthly_points,
        "comp_details": comp_details,
        "comp_pluri_rows": comp_pluri_rows,
        "base_link_applied": base_link_applied,
        "base_link_details": base_link_details,
        "months_n": months_n,
        "calc_is_str": calc_is_str,
    }


def calculate_works_sal_revision(
    db: Session,
    amount: float,
    award_base_period: date,
    sal_period_start: date,
    sal_period_end: date,
    indices_config: dict[str, Any],
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
    strict_mode: bool = True,
    sal_label: str | None = None,
) -> dict[str, Any]:
    """Calcola la revisione prezzi per una singola SAL lavori (TOL o Pre-TOL).

    Implementa Allegato II.2-bis Tabella B:
    - Valore base di ogni indice TOL/Pre-TOL al mese di aggiudicazione (mo) posto = 100.
    - SAL mensile (period_start == period_end, punto 6.a): valore puntuale normalizzato del mese.
    - SAL plurimensile (period_end > period_start, punto 6.b): media dei valori normalizzati
      a base 100 sui soli mesi di maturazione [sal_period_start, sal_period_end].
    - Arrotondamento coefficiente ((ISpx - ISmo)/ISmo) alla 4ª cifra decimale (punto 4).
    - Soglia ±3% (o regime Pre-TOL) e riconoscimento 90% (o regime Pre-TOL) sull'eccedenza.
    """
    validated = _validate_works_sal_period_and_amount(
        award_base_period, sal_period_start, sal_period_end, amount
    )
    if isinstance(validated, dict):
        return validated
    norm_award, norm_start, norm_end = validated

    sal_type = "monthly" if norm_start == norm_end else "plurimensile"
    averaging_mode = "works_sal_monthly" if sal_type == "monthly" else "works_sal_plurimensile"

    effective_ref_date = reference_date if reference_date is not None else norm_award
    params = resolve_works_normative_params(
        works_pre_tol=works_pre_tol,
        reference_date=effective_ref_date,
        threshold_override=threshold_override,
        recognition_override=recognition_override,
    )
    threshold_percent = float(params["threshold_percent"])
    recognition_percent = float(params["recognition_rate_percent"])

    index_type = indices_config.get("type", "single")
    if index_type == "single":
        sid = str(indices_config.get("single_series_id") or "")
        if not sid:
            return {"error": "Serie indice mancante nella configurazione", "missing_data": False}
        components: dict[str, float] = {sid: 100.0}
    else:
        raw_comps = indices_config.get("components") or {}
        components = {str(k): float(v) for k, v in raw_comps.items()}
        total_weight = sum(components.values())
        if not components or abs(total_weight - 100.0) > 0.01:
            return {
                "error": f"I pesi devono sommarsi a 100% (attuale: {total_weight}%)",
                "missing_data": False,
            }

    series_map, fetch_err = _fetch_works_sal_series_map(
        db=db,
        series_ids=list(components.keys()),
        norm_award=norm_award,
        norm_start=norm_start,
        norm_end=norm_end,
        strict_mode=strict_mode,
    )
    if fetch_err is not None:
        return fetch_err

    p_start_lbl = norm_start.strftime("%Y-%m")
    p_end_lbl = norm_end.strftime("%Y-%m")
    weighted_items = [{"series_id": sid, "weight": wt} for sid, wt in components.items()]
    agg = _aggregate_weighted_sal_index(
        series_map, weighted_items, sal_type, p_start_lbl, p_end_lbl
    )

    is_px = agg["index_px"]
    raw_coeff = agg["raw_coeff"]
    coeff = agg["coeff"]
    coeff_dec = agg["coeff_dec"]
    variation_percent = agg["variation_percent"]
    synthetic_monthly_points = agg["synthetic_monthly_points"]
    comp_details = agg["comp_details"]
    comp_pluri_rows = agg["comp_pluri_rows"]
    base_link_applied = agg["base_link_applied"]
    base_link_details = agg["base_link_details"]
    months_n = agg["months_n"]
    calc_is_str = agg["calc_is_str"]

    threshold_ratio = Decimal(str(threshold_percent)) / Decimal("100")
    recognition_ratio = Decimal(str(recognition_percent)) / Decimal("100")
    is_threshold_exceeded = abs(coeff_dec) > threshold_ratio

    steps: list[dict[str, Any]] = [
        {
            "step": 0,
            "description": "Parametri normativi applicabili",
            "details": {
                "tipo_contratto": "works",
                "regime": params["regime"],
                "art60_applicabile": params["art60_applicable"],
                "soglia_attivazione": f"{_fmt_num(threshold_percent)}%",
                "coefficiente_riconoscimento": f"{_fmt_num(recognition_percent)}%",
                "riferimento": params["reference"],
            },
            "result": (
                f"Soglia {_fmt_num(threshold_percent)}%, "
                f"Coefficiente {_fmt_num(recognition_percent)}%"
            ),
        }
    ]

    sal_desc = (
        "Normalizzazione a base 100 nel mese della SAL (Tabella B, punto 6.a)"
        if sal_type == "monthly"
        else "Normalizzazione a base 100 e media periodo SAL (Tabella B, punto 6.b)"
    )
    sal_formula = (
        "Ĩ_i = (I_i,SAL / I_i,mo) × 100; IS_px = Σ(p_i/100)·Ĩ_i"
        if sal_type == "monthly"
        else "Ĩ_i,t = (I_i,t / I_i,mo) × 100; IS_t = Σ(p_i/100)·Ĩ_i,t; IS_px = media(IS_t)"
    )

    steps.append(
        {
            "step": 1,
            "description": sal_desc,
            "formula": sal_formula,
            "calculation": calc_is_str,
            "details": {
                "modalita": (
                    "SAL mensile (base 100 al mese di aggiudicazione)"
                    if sal_type == "monthly"
                    else f"SAL plurimensile ({months_n} mesi, media su base 100)"
                ),
                "formula": sal_formula,
                "periodo_base": norm_award.isoformat(),
                "valore_base": 100.0,
                "periodo_sal_inizio": norm_start.isoformat(),
                "periodo_sal_fine": norm_end.isoformat(),
                "periodi_inclusi_media": months_n,
                "valore_confronto": is_px,
                "componenti": components,
                "component_details": comp_details,
                "calculation": calc_is_str,
            },
            "result": (
                f"IS_mo = 100,00 · IS_px ({p_start_lbl}"
                + (f"→{p_end_lbl}" if sal_type == "plurimensile" else "")
                + f") = {_fmt_num(is_px, 4)}"
            ),
        }
    )

    steps.append(
        {
            "step": 2,
            "description": "Calcolo coefficiente di revisione (Tabella B, punto 4)",
            "formula": "((IS_px − IS_mo) / IS_mo) arrotondato alla 4ª cifra decimale (half-up)",
            "calculation": (
                f"(({_fmt_num(is_px, 4)} − 100) / 100) = {_fmt_num(raw_coeff, 6)} "
                f"→ {_fmt_num(coeff, 4)} ({_fmt_num(variation_percent, 2)}%)"
            ),
            "result": f"Coeff. {_fmt_num(coeff, 4)} ({_fmt_num(variation_percent, 2)}%)",
        }
    )

    steps.append(
        {
            "step": 3,
            "description": "Verifica soglia di attivazione",
            "formula": "|Coeff.| > Soglia",
            "calculation": (
                f"|{_fmt_num(coeff, 4)}| > {_fmt_num(float(threshold_ratio), 4)} "
                f"({_fmt_num(threshold_percent)}%)"
            ),
            "result": "SOGLIA SUPERATA" if is_threshold_exceeded else "SOGLIA NON SUPERATA",
        }
    )

    period_evidence = _periods_evidence(
        db, list(components.keys()), norm_award, norm_end
    )

    sal_detail = {
        "calculation_method": "tabella_b",
        "sal_label": sal_label,
        "sal_type": sal_type,
        "award_base_period": norm_award.isoformat(),
        "sal_period_start": norm_start.isoformat(),
        "sal_period_end": norm_end.isoformat(),
        "months_count": months_n,
        "normalized_base_value": 100.0,
        "mean_normalized_value": is_px,
        "raw_coefficient": _round(raw_coeff, 6),
        "revision_coefficient": coeff,
        "synthetic_monthly_points": synthetic_monthly_points,
        "components": comp_pluri_rows,
    }

    if not is_threshold_exceeded:
        return {
            "contract_type": "works",
            "calculation_method": "tabella_b",
            "indices_config": indices_config,
            "base_value": 100.0,
            "comparison_value": is_px,
            "homogenized_comparison_value": None,
            "base_link_applied": base_link_applied,
            "base_link_details": base_link_details,
            "revision_coefficient": coeff,
            "raw_coefficient": _round(raw_coeff, 6),
            "variation_percent": variation_percent,
            "weighted_component_variations": comp_details,
            "averaging_mode": averaging_mode,
            "sal_detail": sal_detail,
            "plurimensile_detail": {
                "averaging_mode": averaging_mode,
                "normalized_base_value": 100.0,
                "mean_normalized_value": is_px,
                "components": comp_pluri_rows,
            },
            "period_evidence": period_evidence,
            "threshold_percent": threshold_percent,
            "threshold_exceeded": False,
            "excess_percent": 0.0,
            "recognition_percent": recognition_percent,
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
                f"Nessuna revisione: coeff. {_fmt_num(coeff, 4)} "
                f"({_fmt_num(variation_percent, 2)}%) entro soglia {_fmt_num(threshold_percent)}%"
            ),
        }

    excess_dec = (
        coeff_dec - threshold_ratio if coeff_dec > 0 else coeff_dec + threshold_ratio
    )
    excess_ratio = float(excess_dec)
    excess_percent = float((excess_dec * Decimal("100")).quantize(Decimal("0.01")))
    rev_dec = (Decimal(str(amount)) * recognition_ratio * excess_dec).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    revision_amount = float(rev_dec)

    steps.append(
        {
            "step": 4,
            "description": "Calcolo quota eccedente la soglia",
            "formula": "Coeff. − Soglia (se positivo) o Coeff. + Soglia (se negativo)",
            "calculation": (
                f"{_fmt_num(coeff, 4)} {'−' if coeff_dec > 0 else '+'} "
                f"{_fmt_num(float(threshold_ratio), 4)} = {_fmt_num(excess_ratio, 4)} "
                f"({_fmt_num(excess_percent, 2)}%)"
            ),
            "result": f"Eccedenza: {_fmt_num(excess_percent, 2)}%",
        }
    )
    steps.append(
        {
            "step": 5,
            "description": "Determinazione SAL revisionale (SAL_rpx)",
            "formula": "SAL_rpx = SAL_cpx × coeff_riconoscimento × eccedenza",
            "calculation": (
                f"{format_it_currency(amount)} × {_fmt_num(float(recognition_ratio), 2)} "
                f"× {_fmt_num(excess_ratio, 4)}"
            ),
            "result": format_it_currency(revision_amount),
        }
    )

    revision_type = (
        "aumento" if revision_amount > 0 else "diminuzione" if revision_amount < 0 else "nulla"
    )

    return {
        "contract_type": "works",
        "calculation_method": "tabella_b",
        "indices_config": indices_config,
        "base_value": 100.0,
        "comparison_value": is_px,
        "homogenized_comparison_value": None,
        "base_link_applied": base_link_applied,
        "base_link_details": base_link_details,
        "revision_coefficient": coeff,
        "raw_coefficient": _round(raw_coeff, 6),
        "variation_percent": variation_percent,
        "weighted_component_variations": comp_details,
        "averaging_mode": averaging_mode,
        "sal_detail": sal_detail,
        "plurimensile_detail": {
            "averaging_mode": averaging_mode,
            "normalized_base_value": 100.0,
            "mean_normalized_value": is_px,
            "components": comp_pluri_rows,
        },
        "period_evidence": period_evidence,
        "threshold_percent": threshold_percent,
        "threshold_exceeded": True,
        "excess_percent": excess_percent,
        "recognition_percent": recognition_percent,
        "normative_regime": params["regime"],
        "normative_reference": params["reference"],
        "art60_applicable": params["art60_applicable"],
        "revision_amount": revision_amount,
        "revision_amount_abs": abs(revision_amount),
        "revision_type": revision_type,
        "formula_detail": "\n".join(
            f"Passo {s['step']}: {s['description']} — {s['result']}" for s in steps
        ),
        "steps": steps,
        "is_applicable": True,
        "summary": (
            f"Revisione prezzi in {revision_type}: {format_it_currency(abs(revision_amount))} "
            f"(coeff. {_fmt_num(coeff, 4)} / {_fmt_num(variation_percent, 2)}%, "
            f"eccedenza {_fmt_num(excess_percent, 2)}%, "
            f"coeff. ric. {_fmt_num(recognition_percent)}%)"
        ),
    }


def calculate_works_sal_tabella_c_revision(
    db: Session,
    amount: float,
    award_base_period: date,
    sal_period_start: date,
    sal_period_end: date,
    project_components: list[dict[str, Any]],
    sal_components: list[dict[str, Any]],
    works_pre_tol: bool = False,
    reference_date: date | None = None,
    threshold_override: float | None = None,
    recognition_override: float | None = None,
    strict_mode: bool = True,
    sal_label: str | None = None,
    tabella_c_motivation: str | None = None,
    determina_reference: str | None = None,
    allegato_i3_max_term_month: date | None = None,
    original_award_date: date | None = None,
    monitoring_cadence: str | None = None,
    dl_activation_date: date | None = None,
    economic_reconciliation: dict[str, Any] | None = None,
    cme_entries_detail: list[dict[str, Any]] | None = None,
    tol_breakdown_mode: str | None = None,
    accounting_mode: str = "incremental",
    psc_allocation_method: str | None = None,
    project_weight_basis: str | None = None,
) -> dict[str, Any]:
    """Calcola la revisione prezzi per una singola SAL lavori con metodologia Tabella C.

    Implementa Allegato II.2-bis, Art. 4 c. 3 lett. b), Art. 5 c. 5 e Tabella C:
    - Indice sintetico di progetto IS (tutte le TOL di progetto, incluse <= 4%) ai fini
      esclusivi della verifica dell'attivazione (±3%).
    - Indice sintetico specifico del SAL ISSAL sulle sole TOL rendicontate nel SAL
      (al netto dei costi della sicurezza, ai prezzi a base di gara).
    - Doppia condizione (lett. f): attivazione concorde di progetto (>= +3% o <= -3%) e
      SAL (>= +3% o <= -3%); in tal caso liquidazione sul SAL_cpx comprensivo di sicurezza.
    """
    if works_pre_tol:
        return {
            "error": (
                "La metodologia alternativa Tabella C si applica solo agli appalti con indici TOL "
                "(Art. 5, c. 5 Allegato II.2-bis)."
            ),
            "missing_data": False,
        }

    validated = _validate_works_sal_period_and_amount(
        award_base_period, sal_period_start, sal_period_end, amount
    )
    if isinstance(validated, dict):
        return validated
    norm_award, norm_start, norm_end = validated

    if not project_components:
        return {"error": "Nessuna TOL di progetto configurata.", "missing_data": False}
    if any(float(c.get("weight") or 0.0) <= 0.0 for c in project_components):
        return {
            "error": (
                "Art. 4, c. 3, lett. b) e Tabella C, p. 2: tutte le TOL di progetto "
                "devono avere peso > 0% (non è ammessa l'espunzione delle TOL <= 4%)."
            ),
            "missing_data": False,
        }
    proj_wt = sum(float(c.get("weight") or 0.0) for c in project_components)
    if abs(proj_wt - 100.0) > 0.05:
        return {
            "error": f"I pesi delle TOL di progetto devono sommarsi a 100% (attuale: {proj_wt}%).",
            "missing_data": False,
        }

    active_sal = [c for c in sal_components if float(c.get("weight") or 0.0) > 0.0]
    if not active_sal:
        return {
            "error": (
                "In metodologia Tabella C è necessario indicare almeno una TOL rendicontata "
                "nel SAL (al netto dei costi della sicurezza)."
            ),
            "missing_data": False,
        }
    sal_wt = sum(float(c.get("weight") or 0.0) for c in active_sal)
    if abs(sal_wt - 100.0) > 0.05:
        return {
            "error": (
                "I pesi delle TOL rendicontate nel SAL devono sommarsi a 100% "
                f"(attuale: {sal_wt}%)."
            ),
            "missing_data": False,
        }

    sal_type = "monthly" if norm_start == norm_end else "plurimensile"
    averaging_mode = "works_sal_monthly" if sal_type == "monthly" else "works_sal_plurimensile"
    effective_ref_date = reference_date if reference_date is not None else norm_award
    params = resolve_works_normative_params(
        works_pre_tol=False,
        reference_date=effective_ref_date,
        threshold_override=threshold_override,
        recognition_override=recognition_override,
    )
    threshold_percent = float(params["threshold_percent"])
    recognition_percent = float(params["recognition_rate_percent"])

    all_sids = [str(c["series_id"]) for c in project_components] + [
        str(c["series_id"]) for c in active_sal
    ]
    series_map, fetch_err = _fetch_works_sal_series_map(
        db=db,
        series_ids=all_sids,
        norm_award=norm_award,
        norm_start=norm_start,
        norm_end=norm_end,
        strict_mode=strict_mode,
    )
    if fetch_err is not None:
        return fetch_err

    p_start_lbl = norm_start.strftime("%Y-%m")
    p_end_lbl = norm_end.strftime("%Y-%m")
    proj_agg = _aggregate_weighted_sal_index(
        series_map, project_components, sal_type, p_start_lbl, p_end_lbl
    )
    sal_agg = _aggregate_weighted_sal_index(
        series_map, active_sal, sal_type, p_start_lbl, p_end_lbl
    )

    threshold_ratio = Decimal(str(threshold_percent)) / Decimal("100")
    recognition_ratio = Decimal(str(recognition_percent)) / Decimal("100")
    proj_coeff_dec = proj_agg["coeff_dec"]
    sal_coeff_dec = sal_agg["coeff_dec"]

    proj_up = proj_coeff_dec >= threshold_ratio
    proj_down = proj_coeff_dec <= -threshold_ratio
    sal_up = (sal_coeff_dec - threshold_ratio) >= Decimal("0")
    sal_down = (sal_coeff_dec + threshold_ratio) <= Decimal("0")
    project_threshold_exceeded = bool(proj_up or proj_down)

    if proj_up and sal_up:
        activation_status = "activated_increase"
        is_activated = True
        excess_dec = sal_coeff_dec - threshold_ratio
        rev_dec = (Decimal(str(amount)) * recognition_ratio * excess_dec).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        revision_amount = float(rev_dec)
        revision_type = "aumento" if revision_amount > 0 else None
    elif proj_down and sal_down:
        activation_status = "activated_decrease"
        is_activated = True
        excess_dec = sal_coeff_dec + threshold_ratio
        rev_dec = (Decimal(str(amount)) * recognition_ratio * excess_dec).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        revision_amount = float(rev_dec)
        revision_type = "diminuzione" if revision_amount < 0 else None
    else:
        is_activated = False
        excess_dec = Decimal("0")
        revision_amount = 0.0
        revision_type = None
        if not project_threshold_exceeded:
            activation_status = "project_not_exceeded"
        elif (proj_up and sal_down) or (proj_down and sal_up):
            activation_status = "sign_mismatch"
        else:
            activation_status = "sal_not_exceeded"

    excess_ratio = float(excess_dec)
    excess_percent = float((excess_dec * Decimal("100")).quantize(Decimal("0.01")))

    proj_is_px = proj_agg["index_px"]
    sal_is_px = sal_agg["index_px"]
    proj_coeff = proj_agg["coeff"]
    sal_coeff = sal_agg["coeff"]
    proj_var = proj_agg["variation_percent"]
    sal_var = sal_agg["variation_percent"]

    if activation_status == "activated_increase":
        act_label = "CLAU. ATTIVA IN AUMENTO (progetto >= +3% e ISSAL >= +3%)"
    elif activation_status == "activated_decrease":
        act_label = "CLAU. ATTIVA IN DIMINUZIONE (progetto <= -3% e ISSAL <= -3%)"
    elif activation_status == "project_not_exceeded":
        act_label = "NON ATTIVA (indice sintetico di progetto entro ±3%)"
    elif activation_status == "sign_mismatch":
        act_label = "NON ATTIVA (segni discordi tra indice di progetto e ISSAL)"
    else:
        act_label = "NON ATTIVA (indice specifico del SAL entro ±3%)"

    proj_comp_map = {
        c.get("tol_code") or c["series_id"]: c["weight"] for c in project_components
    }
    sal_comp_map = {
        c.get("tol_code") or c["series_id"]: c["weight"] for c in active_sal
    }

    dl_activation_note: str | None = None
    if dl_activation_date is not None:
        dl_month = date(dl_activation_date.year, dl_activation_date.month, 1)
        if dl_month > norm_start:
            dl_activation_note = (
                f"Accertamento DL in data {dl_activation_date.isoformat()} (successiva a inizio "
                f"SAL {norm_start.strftime('%Y-%m')}): verificare ex Art. 3 c. 3 e Art. 5 c. 3 "
                "che l'importo SAL_cpx riguardi le sole lavorazioni eseguite dopo l'attivazione."
            )

    steps: list[dict[str, Any]] = [
        {
            "step": 0,
            "description": "Parametri normativi e metodologia Tabella C (Art. 5, c. 5)",
            "details": {
                "tipo_contratto": "works",
                "metodologia": "Tabella C — Indice sintetico specifico per singolo SAL",
                "regime": params["regime"],
                "art60_applicabile": params["art60_applicable"],
                "soglia_attivazione": f"{_fmt_num(threshold_percent)}%",
                "coefficiente_riconoscimento": f"{_fmt_num(recognition_percent)}%",
                "estremi_determina": determina_reference or "—",
                "motivazione_determina": tabella_c_motivation or "—",
                "criterio_ripartizione_psc": psc_allocation_method or "—",
                "base_pesi_progetto": project_weight_basis or "base_tender",
                "cadenza_monitoraggio": monitoring_cadence or "at_sal",
                "deroga_allegato_i3": (
                    allegato_i3_max_term_month.isoformat()[:7]
                    if allegato_i3_max_term_month
                    else None
                ),
                "aggiudicazione_originaria": (
                    original_award_date.isoformat()[:7] if original_award_date else None
                ),
                "riferimento": f"{params['reference']}, Art. 5 c. 5 & Tabella C",
            },
            "result": (
                f"Tabella C · Soglia ±{_fmt_num(threshold_percent)}% · "
                f"Riconoscimento {_fmt_num(recognition_percent)}%"
            ),
        },
        {
            "step": 1,
            "description": "Indice sintetico di progetto IS (tutte le TOL, incluse <= 4%)",
            "formula": "IS_px = Σ(p_i/100)·Ĩ_i; Coeff_prog = (IS_px − IS_mo) / IS_mo",
            "calculation": proj_agg["calc_is_str"],
            "details": {
                "periodo_base": norm_award.isoformat(),
                "valore_base": 100.0,
                "valore_confronto": proj_is_px,
                "componenti": proj_comp_map,
                "component_details": proj_agg["comp_details"],
                "calculation": proj_agg["calc_is_str"],
            },
            "result": (
                f"IS_px = {_fmt_num(proj_is_px, 4)} · "
                f"Coeff. {_fmt_num(proj_coeff, 4)} ({_fmt_num(proj_var, 2)}%)"
            ),
        },
        {
            "step": 2,
            "description": "Indice specifico del SAL ISSAL (sole TOL rendicontate netto sicurezza)",
            "formula": "ISSAL_px = Σ(q_k/100)·Ĩ_k; Coeff_SAL = (ISSAL_px − ISSAL_mo) / ISSAL_mo",
            "calculation": sal_agg["calc_is_str"],
            "details": {
                "modalita": (
                    "SAL mensile su Base 100"
                    if sal_type == "monthly"
                    else f"SAL plurimensile ({sal_agg['months_n']} mesi, media su Base 100)"
                ),
                "modalita_contabile": accounting_mode,
                "fonte_ripartizione_sal": tol_breakdown_mode or "amounts",
                "periodo_base": norm_award.isoformat(),
                "valore_base": 100.0,
                "periodo_sal_inizio": norm_start.isoformat(),
                "periodo_sal_fine": norm_end.isoformat(),
                "periodi_inclusi_media": sal_agg["months_n"],
                "valore_confronto": sal_is_px,
                "componenti": sal_comp_map,
                "component_details": sal_agg["comp_details"],
                "calculation": sal_agg["calc_is_str"],
            },
            "result": (
                f"ISSAL_px = {_fmt_num(sal_is_px, 4)} · "
                f"Coeff. {_fmt_num(sal_coeff, 4)} ({_fmt_num(sal_var, 2)}%)"
            ),
        },
        {
            "step": 3,
            "description": "Verifica doppia condizione di attivazione (Tabella C, punto 1 lett. f)",
            "formula": (
                "(Coeff_prog >= 0,03 ∧ Coeff_SAL >= 0,03) ∨ "
                "(Coeff_prog <= -0,03 ∧ Coeff_SAL <= -0,03)"
            ),
            "calculation": (
                f"Progetto = {_fmt_num(proj_coeff, 4)} ({_fmt_num(proj_var, 2)}%) · "
                f"SAL = {_fmt_num(sal_coeff, 4)} ({_fmt_num(sal_var, 2)}%)"
            ),
            "details": {
                "dl_activation_date": (
                    dl_activation_date.isoformat() if dl_activation_date else None
                ),
                "dl_activation_note": dl_activation_note,
            },
            "result": act_label,
        },
    ]

    if is_activated:
        steps.append(
            {
                "step": 4,
                "description": "Calcolo quota eccedente su indice specifico SAL",
                "formula": "Coeff_SAL − 0,03 (aumento) o Coeff_SAL + 0,03 (diminuzione)",
                "calculation": (
                    f"{_fmt_num(sal_coeff, 4)} {'−' if sal_coeff_dec > 0 else '+'} "
                    f"{_fmt_num(float(threshold_ratio), 4)} = {_fmt_num(excess_ratio, 4)} "
                    f"({_fmt_num(excess_percent, 2)}%)"
                ),
                "result": f"Eccedenza SAL: {_fmt_num(excess_percent, 2)}%",
            }
        )
        steps.append(
            {
                "step": 5,
                "description": "Determinazione SAL revisionale comprensivo sicurezza (SAL_rpx)",
                "formula": "SAL_rpx = SAL_cpx × 0,90 × eccedenza_SAL",
                "calculation": (
                    f"{format_it_currency(amount)} × {_fmt_num(float(recognition_ratio), 2)} "
                    f"× {_fmt_num(excess_ratio, 4)}"
                ),
                "result": format_it_currency(revision_amount),
            }
        )

    period_evidence = _periods_evidence(db, list(dict.fromkeys(all_sids)), norm_award, norm_end)
    base_link_applied = bool(proj_agg["base_link_applied"] or sal_agg["base_link_applied"])
    base_link_details = sal_agg["base_link_details"] or proj_agg["base_link_details"]

    sal_detail = {
        "calculation_method": "tabella_c",
        "tabella_c_motivation": tabella_c_motivation,
        "determina_reference": determina_reference,
        "allegato_i3_max_term_month": (
            allegato_i3_max_term_month.isoformat() if allegato_i3_max_term_month else None
        ),
        "original_award_date": (
            original_award_date.isoformat() if original_award_date else None
        ),
        "monitoring_cadence": monitoring_cadence,
        "dl_activation_date": (
            dl_activation_date.isoformat() if dl_activation_date else None
        ),
        "dl_activation_note": dl_activation_note,
        "psc_allocation_method": psc_allocation_method,
        "project_weight_basis": project_weight_basis,
        "tol_breakdown_mode": tol_breakdown_mode,
        "accounting_mode": accounting_mode,
        "economic_reconciliation": economic_reconciliation,
        "cme_entries_detail": cme_entries_detail,
        "sal_label": sal_label,
        "sal_type": sal_type,
        "award_base_period": norm_award.isoformat(),
        "sal_period_start": norm_start.isoformat(),
        "sal_period_end": norm_end.isoformat(),
        "months_count": sal_agg["months_n"],
        "normalized_base_value": 100.0,
        "mean_normalized_value": sal_is_px,
        "raw_coefficient": _round(sal_agg["raw_coeff"], 6),
        "revision_coefficient": sal_coeff,
        "project_mean_normalized_value": proj_is_px,
        "project_raw_coefficient": _round(proj_agg["raw_coeff"], 6),
        "project_revision_coefficient": proj_coeff,
        "project_variation_percent": proj_var,
        "project_threshold_exceeded": project_threshold_exceeded,
        "activation_status": activation_status,
        "synthetic_monthly_points": sal_agg["synthetic_monthly_points"],
        "project_synthetic_monthly_points": proj_agg["synthetic_monthly_points"],
        "components": sal_agg["comp_pluri_rows"],
        "project_components": proj_agg["comp_pluri_rows"],
    }

    summary_text = (
        (
            f"Revisione Tabella C in {revision_type}: {format_it_currency(abs(revision_amount))} "
            f"(IS prog. {_fmt_num(proj_var, 2)}%, ISSAL {_fmt_num(sal_var, 2)}%, "
            f"eccedenza {_fmt_num(excess_percent, 2)}%)"
        )
        if is_activated
        else (
            f"Nessuna revisione (Tabella C · {act_label}): "
            f"IS prog. {_fmt_num(proj_var, 2)}%, ISSAL {_fmt_num(sal_var, 2)}%"
        )
    )

    indices_cfg_out = {
        "type": "composite" if len(active_sal) > 1 else "single",
        "method": "weighted_values",
        "components": {str(c["series_id"]): float(c["weight"]) for c in active_sal},
    }
    if len(active_sal) == 1:
        indices_cfg_out["single_series_id"] = str(active_sal[0]["series_id"])

    return {
        "contract_type": "works",
        "calculation_method": "tabella_c",
        "tabella_c_motivation": tabella_c_motivation,
        "determina_reference": determina_reference,
        "allegato_i3_max_term_month": (
            allegato_i3_max_term_month.isoformat() if allegato_i3_max_term_month else None
        ),
        "original_award_date": (
            original_award_date.isoformat() if original_award_date else None
        ),
        "monitoring_cadence": monitoring_cadence,
        "dl_activation_date": (
            dl_activation_date.isoformat() if dl_activation_date else None
        ),
        "dl_activation_note": dl_activation_note,
        "psc_allocation_method": psc_allocation_method,
        "project_weight_basis": project_weight_basis,
        "tol_breakdown_mode": tol_breakdown_mode,
        "accounting_mode": accounting_mode,
        "economic_reconciliation": economic_reconciliation,
        "cme_entries_detail": cme_entries_detail,
        "indices_config": indices_cfg_out,
        "base_value": 100.0,
        "comparison_value": sal_is_px,
        "homogenized_comparison_value": None,
        "base_link_applied": base_link_applied,
        "base_link_details": base_link_details,
        "revision_coefficient": sal_coeff,
        "raw_coefficient": _round(sal_agg["raw_coeff"], 6),
        "variation_percent": sal_var,
        "project_base_value": 100.0,
        "project_comparison_value": proj_is_px,
        "project_revision_coefficient": proj_coeff,
        "project_variation_percent": proj_var,
        "project_threshold_exceeded": project_threshold_exceeded,
        "activation_status": activation_status,
        "project_components": proj_agg["comp_details"],
        "weighted_component_variations": sal_agg["comp_details"],
        "averaging_mode": averaging_mode,
        "sal_detail": sal_detail,
        "plurimensile_detail": {
            "averaging_mode": averaging_mode,
            "normalized_base_value": 100.0,
            "mean_normalized_value": sal_is_px,
            "components": sal_agg["comp_pluri_rows"],
        },
        "period_evidence": period_evidence,
        "threshold_percent": threshold_percent,
        "threshold_exceeded": is_activated,
        "excess_percent": excess_percent,
        "recognition_percent": recognition_percent,
        "normative_regime": params["regime"],
        "normative_reference": f"{params['reference']}, Art. 5 c. 5 & Tabella C",
        "art60_applicable": params["art60_applicable"],
        "revision_amount": revision_amount,
        "revision_amount_abs": abs(revision_amount) if is_activated else 0.0,
        "revision_type": revision_type,
        "formula_detail": "\n".join(
            f"Passo {s['step']}: {s['description']} — {s['result']}" for s in steps
        ),
        "steps": steps,
        "is_applicable": is_activated,
        "summary": summary_text,
    }


def calculate_period_coverage(
    db: Session,
    components: dict[str, float],
    base_period: date,
    comparison_period: date | None = None,
    sal_period_start: date | None = None,
    sal_period_end: date | None = None,
) -> list[dict]:
    """Copertura dei periodi richiesti per ciascuna serie componente.

    Riporta, per ogni serie, l'osservazione che il calcolo utilizzerebbe
    (periodo usato, valore ed esattezza rispetto al periodo richiesto).
    Se ``sal_period_start`` (e opzionalmente ``sal_period_end``) è valorizzato,
    verifica inoltre l'intera finestra di maturazione della SAL (strict definitive).
    """
    eff_comp_period = comparison_period or sal_period_end or sal_period_start or base_period
    eff_sal_start = sal_period_start
    eff_sal_end = sal_period_end or sal_period_start
    freq_by_id = _freq_batch(db, list(components.keys()))
    coverage = []
    for series_id, weight in components.items():
        freq = freq_by_id.get(series_id, "monthly")
        base_value, used_base, base_exact = _get_index_observation(
            db, series_id, base_period, freq
        )
        comp_value, used_comp, comp_exact = _get_index_observation(
            db, series_id, eff_comp_period, freq
        )
        sal_window = None
        if eff_sal_start is not None and eff_sal_end is not None:
            expected_sal = _expected_periods_in_range(eff_sal_start, eff_sal_end, freq)
            missing_sal = get_missing_strict_periods_in_range(
                db, series_id, eff_sal_start, eff_sal_end, freq
            )
            sal_window = {
                "requested_start": eff_sal_start.isoformat(),
                "requested_end": eff_sal_end.isoformat(),
                "expected_count": len(expected_sal),
                "present_count": max(0, len(expected_sal) - len(missing_sal)),
                "missing_periods": [_format_period_label(p, freq) for p in missing_sal],
                "satisfied": len(missing_sal) == 0,
            }
        satisfied = bool(base_exact and (sal_window["satisfied"] if sal_window else comp_exact))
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
                    "requested": eff_comp_period.isoformat(),
                    "used": used_comp.isoformat() if used_comp else None,
                    "value": comp_value,
                    "exact": comp_exact,
                    "missing_months": (
                        _missing_months(used_comp, eff_comp_period, freq)
                        if used_comp and not comp_exact
                        else []
                    ),
                },
                "sal_window": sal_window,
                "satisfied": satisfied,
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
            mean_modalita = (
                "SAL plurimensile (normalizzazione base 100 + media periodo)"
                if contract_type == "works"
                else "Media periodo (normalizzazione base 100)"
            )
            step_details = {
                "serie": series_id,
                "modalita": mean_modalita,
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
                    "description": (
                        "Normalizzazione a base 100 e media plurimensile SAL"
                        if contract_type == "works"
                        else "Normalizzazione a base 100 e media periodo"
                    ),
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
                "description": (
                    "Normalizzazione a base 100 e media plurimensile SAL (composito)"
                    if contract_type == "works"
                    else "Normalizzazione a base 100 e media periodo (composito)"
                ),
                "formula": comp_formula,
                "calculation": calculation_display,
                "details": {
                    "componenti": components,
                    "modalita": (
                        "SAL plurimensile (normalizzazione base 100 + media periodo)"
                        if contract_type == "works"
                        else "Media periodo (normalizzazione base 100)"
                    ),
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
    apply_only_exceeding_components: bool = False,
) -> dict[str, Any]:
    """Calcolo revisione per contratti multi-componente (Art. 13 - Appalti multi-oggetto).

    Attua l'Articolo 13, comma 1, lettere c), d) ed e) dell'Allegato II.2-bis:
    - Calcola la variazione degli indici per ciascuna prestazione/CPV.
    - Determina la variazione complessiva come media ponderata delle variazioni
      degli indici rispetto ai pesi economici delle componenti (lett. c).
    - Attiva la clausola solo se la variazione complessiva supera la soglia (±5%) (lett. d).
    - Liquida la somma sull'eccedenza complessiva oppure, se ``apply_only_exceeding_components``
      è True (lett. e, ultimo periodo), solo sulle prestazioni con variazione individuale > soglia.
    """
    effective_ref_date = reference_date if reference_date is not None else base_period
    params = resolve_normative_params(
        contract_type=contract_type,
        works_pre_tol=works_pre_tol,
        reference_date=effective_ref_date,
        threshold_override=threshold_override,
        recognition_override=recognition_override,
    )
    threshold = float(params["threshold_percent"])
    coefficient = float(params["recognition_rate_percent"])

    component_results = []
    total_amount = 0.0

    for i, comp in enumerate(components):
        comp_amount = float(comp["amount"])
        result = calculate_price_revision(
            db=db,
            contract_type=contract_type,
            amount=comp_amount,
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
                "amount": comp_amount,
                "result": result,
            }
        )
        total_amount += comp_amount

    if total_amount <= 0:
        return {"error": "L'importo totale delle componenti deve essere maggiore di zero."}

    # Art. 13, c. 1, lett. c): media ponderata delle variazioni degli indici
    weighted_var_exact = 0.0
    comp_terms: list[str] = []
    for item in component_results:
        w_ratio = item["amount"] / total_amount
        w_pct = _round(w_ratio * 100.0, 2)
        c_var = float(item["result"]["variation_percent"])
        item["weight_percent"] = w_pct
        item["weighted_contribution_percent"] = _round(w_ratio * c_var, 4)
        weighted_var_exact += w_ratio * c_var
        comp_terms.append(f"({_fmt_num(w_pct)}% × {_fmt_num(c_var, 4)}%)")

    overall_variation = _round(weighted_var_exact, 4)
    is_threshold_exceeded = abs(overall_variation) > threshold

    overall_steps: list[dict[str, Any]] = [
        {
            "step": 0,
            "description": "Parametri normativi applicabili (Art. 13)",
            "details": {
                "tipo_contratto": contract_type,
                "soglia_attivazione": f"{_fmt_num(threshold)}%",
                "coefficiente_riconoscimento": f"{_fmt_num(coefficient)}%",
                "riferimento": f"{params['reference']}, Art. 13",
            },
            "result": f"Soglia {_fmt_num(threshold)}%, Coefficiente {_fmt_num(coefficient)}%",
        },
        {
            "step": 1,
            "description": "Media ponderata delle variazioni degli indici (Art. 13, c. 1, lett. c)",
            "formula": "V_compl = Σ (Importo_i / Importo_tot) × V_i",
            "calculation": " + ".join(comp_terms) + f" = {_fmt_num(overall_variation, 4)}%",
            "result": f"Variazione complessiva: {_fmt_num(overall_variation, 4)}%",
        },
        {
            "step": 2,
            "description": "Verifica soglia complessiva di attivazione (Art. 13, c. 1, lett. d)",
            "formula": "|V_compl%| > Soglia%",
            "calculation": f"|{_fmt_num(overall_variation, 4)}%| > {_fmt_num(threshold)}%",
            "result": "SOGLIA SUPERATA" if is_threshold_exceeded else "SOGLIA NON SUPERATA",
        },
    ]

    if not is_threshold_exceeded:
        for item in component_results:
            item["result"] = {**item["result"], "revision_amount": 0.0, "is_applicable": False}
        return {
            "is_multi_component": True,
            "contract_type": contract_type,
            "total_amount": total_amount,
            "components": component_results,
            "overall_variation_percent": overall_variation,
            "variation_percent": overall_variation,
            "threshold_percent": threshold,
            "threshold_exceeded": False,
            "excess_percent": 0.0,
            "recognition_percent": coefficient,
            "apply_only_exceeding_components": apply_only_exceeding_components,
            "revision_amount": 0.0,
            "revision_type": None,
            "overall_steps": overall_steps,
            "steps": overall_steps,
            "is_applicable": False,
            "summary": (
                f"Contratto multi-componente: {len(components)} componenti. "
                f"Variazione complessiva {_fmt_num(overall_variation)}%. "
                "Soglia NON superata. Revisione: € 0,00"
            ),
            "normative_reference": f"{params['reference']}, Art. 13 - Appalti multi-oggetto",
        }

    excess = (
        overall_variation - threshold
        if overall_variation > 0
        else overall_variation + threshold
    )
    excess = _round(excess, 4)

    if apply_only_exceeding_components:
        final_revision = _round(
            sum(
                float(item["result"]["revision_amount"])
                for item in component_results
                if item["result"].get("threshold_exceeded")
            ),
            2,
        )
        for item in component_results:
            if not item["result"].get("threshold_exceeded"):
                item["result"] = {
                    **item["result"],
                    "revision_amount": 0.0,
                    "is_applicable": False,
                }
        rule_desc = (
            "Calcolo su sole prestazioni con variazione individuale > soglia "
            "(Art. 13, c. 1, lett. e)"
        )
        rule_formula = "Σ Revisione_i per le componenti con |V_i| > Soglia%"
        rule_calc = " + ".join(
            f"{item['description']}: {format_it_currency(item['result']['revision_amount'])}"
            for item in component_results
        )
    else:
        final_revision = _round(total_amount * (excess / 100.0) * (coefficient / 100.0), 2)
        for item in component_results:
            comp_share = _round(item["amount"] * (excess / 100.0) * (coefficient / 100.0), 2)
            item["result"] = {
                **item["result"],
                "revision_amount": comp_share,
                "is_applicable": True,
            }
        rule_desc = "Determinazione somma sulla variazione complessiva (Art. 13, c. 1, lett. e)"
        rule_formula = "Importo_tot × (Eccedenza% / 100) × (Coefficiente% / 100)"
        rule_calc = (
            f"{format_it_currency(total_amount)} × ({_fmt_num(excess)} / 100) "
            f"× ({_fmt_num(coefficient)} / 100)"
        )

    overall_steps.append(
        {
            "step": 3,
            "description": "Calcolo quota eccedente la soglia",
            "formula": "V_compl% - Soglia% (o + Soglia% se negativa)",
            "calculation": (
                f"{_fmt_num(overall_variation)}% "
                f"{'−' if overall_variation > 0 else '+'} {_fmt_num(threshold)}% "
                f"= {_fmt_num(excess)}%"
            ),
            "result": f"Eccedenza complessiva: {_fmt_num(excess)}%",
        }
    )
    overall_steps.append(
        {
            "step": 4,
            "description": rule_desc,
            "formula": rule_formula,
            "calculation": rule_calc,
            "result": format_it_currency(final_revision),
        }
    )

    rev_type = (
        "aumento" if final_revision > 0 else "diminuzione" if final_revision < 0 else "nulla"
    )
    return {
        "is_multi_component": True,
        "contract_type": contract_type,
        "total_amount": total_amount,
        "components": component_results,
        "overall_variation_percent": overall_variation,
        "variation_percent": overall_variation,
        "threshold_percent": threshold,
        "threshold_exceeded": True,
        "excess_percent": excess,
        "recognition_percent": coefficient,
        "apply_only_exceeding_components": apply_only_exceeding_components,
        "revision_amount": final_revision,
        "revision_type": rev_type,
        "overall_steps": overall_steps,
        "steps": overall_steps,
        "is_applicable": True,
        "summary": (
            f"Contratto multi-componente: {len(components)} componenti. "
            f"Variazione complessiva {_fmt_num(overall_variation)}%. "
            f"Soglia SUPERATA. "
            f"Revisione: {format_it_currency(abs(final_revision))}"
        ),
        "normative_reference": f"{params['reference']}, Art. 13 - Appalti multi-oggetto",
    }
