"""Test per lo scheduler settimanale distribuito per pratica."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import Base
from app.models.case_file import CaseFile
from app.models.revision_plan import RevisionPlan
from app.models.scheduler_run import SchedulerRun
from app.scheduler import _next_hour
from app.services.revision_plan_service import activate_plan, assign_weekly_slot
from app.services.scheduler_service import run_due


def _make_memory_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(
        engine,
        tables=[CaseFile.__table__, RevisionPlan.__table__],
    )
    return sessionmaker(bind=engine)(), engine


def _create_case_and_plan(db, status: str = "draft") -> tuple[CaseFile, RevisionPlan]:
    case = CaseFile(title=f"Test Case {uuid.uuid4().hex[:8]}")
    db.add(case)
    db.flush()
    plan = RevisionPlan(
        case_id=case.id,
        frequency="quarterly",
        anchor_period=date(2026, 1, 1),
        first_comparison_period=date(2026, 4, 1),
        status=status,
    )
    db.add(plan)
    db.flush()
    return case, plan


def test_assign_weekly_slot_spreads_days_then_hours():
    mem_db, engine = _make_memory_session()
    try:
        assigned: list[tuple[int, int]] = []
        for _ in range(15):
            w, h = assign_weekly_slot(mem_db)
            assigned.append((w, h))
            _, plan = _create_case_and_plan(mem_db, status="active")
            plan.schedule_weekday = w
            plan.schedule_hour = h
            mem_db.commit()

        # Primi 7: tutti i giorni 0..6 alle 06:00
        assert assigned[:7] == [(d, 6) for d in range(7)]
        # Successivi 7: tutti i giorni 0..6 alle 07:00
        assert assigned[7:14] == [(d, 7) for d in range(7)]
        # 15° piano: lunedì alle 08:00
        assert assigned[14] == (0, 8)
    finally:
        mem_db.close()
        engine.dispose()


def test_assign_weekly_slot_covers_168_disjoint_and_wraps():
    mem_db, engine = _make_memory_session()
    try:
        assigned: list[tuple[int, int]] = []
        for _ in range(169):
            w, h = assign_weekly_slot(mem_db)
            assigned.append((w, h))
            _, plan = _create_case_and_plan(mem_db, status="active")
            plan.schedule_weekday = w
            plan.schedule_hour = h
            mem_db.commit()

        assert len(set(assigned[:168])) == 168
        # Il 169° torna sullo slot meno carico (il primo: lunedì 06:00)
        assert assigned[168] == (0, 6)
    finally:
        mem_db.close()
        engine.dispose()


def test_activate_plan_assigns_and_preserves_slot(db):
    case, plan = _create_case_and_plan(db, status="draft")
    db.commit()
    try:
        activate_plan(db, plan)
        assert plan.status == "active"
        assert plan.schedule_weekday is not None
        assert 0 <= plan.schedule_weekday <= 6
        assert plan.schedule_hour is not None
        assert 0 <= plan.schedule_hour <= 23

        first_slot = (plan.schedule_weekday, plan.schedule_hour)
        # Riattivazione dopo pausa: mantiene lo slot originale
        plan.status = "paused"
        db.commit()
        activate_plan(db, plan)
        assert (plan.schedule_weekday, plan.schedule_hour) == first_slot
    finally:
        db.delete(plan)
        db.delete(case)
        db.commit()


def test_run_due_filters_by_weekday_and_hour(db, monkeypatch):
    from app.services import scheduler_service

    monkeypatch.setattr(scheduler_service, "acquire_lock", lambda _db: True)
    monkeypatch.setattr(scheduler_service, "release_lock", lambda _db: None)

    c1, p1 = _create_case_and_plan(db, status="active")
    p1.schedule_weekday = 2
    p1.schedule_hour = 14
    p1.first_comparison_period = date(2099, 1, 1)

    c2, p2 = _create_case_and_plan(db, status="active")
    p2.schedule_weekday = 3
    p2.schedule_hour = 15
    p2.first_comparison_period = date(2099, 1, 1)
    db.commit()

    run_id = None
    try:
        res = run_due(db, trigger="cron", weekday=2, hour=14)
        run_id = res["run_id"]
        assert res["status"] == "success"
        assert res["slot"] == {"weekday": 2, "hour": 14}
        db.refresh(p1)
        db.refresh(p2)
        assert p1.last_checked_at is not None
        assert p2.last_checked_at is None
    finally:
        if run_id:
            db.query(SchedulerRun).filter(SchedulerRun.id == uuid.UUID(run_id)).delete()
        db.delete(p1)
        db.delete(c1)
        db.delete(p2)
        db.delete(c2)
        db.commit()


def test_scheduler_endpoint_validation(client, monkeypatch, db):
    from app.services import scheduler_service

    monkeypatch.setattr(scheduler_service, "acquire_lock", lambda _db: True)
    monkeypatch.setattr(scheduler_service, "release_lock", lambda _db: None)
    monkeypatch.setenv("SCHEDULER_TOKEN", "test-secret-token")

    # Solo weekday senza hour -> 422
    r_bad = client.post(
        "/api/v1/scheduler/run-due?weekday=1",
        headers={"X-Scheduler-Token": "test-secret-token"},
    )
    assert r_bad.status_code == 422

    # Entrambi specificati su uno slot vuoto (o valido) -> 200
    r_ok = client.post(
        "/api/v1/scheduler/run-due?weekday=6&hour=4&trigger=cron",
        headers={"X-Scheduler-Token": "test-secret-token"},
    )
    assert r_ok.status_code == 200
    body = r_ok.json()
    assert body["slot"] == {"weekday": 6, "hour": 4}
    db.query(SchedulerRun).filter(SchedulerRun.id == uuid.UUID(body["run_id"])).delete()
    db.commit()


def test_scheduler_next_hour():
    tz = ZoneInfo("Europe/Rome")
    dt = datetime(2026, 12, 9, 23, 42, 15, tzinfo=tz)
    nxt = _next_hour(dt)
    assert nxt == datetime(2026, 12, 10, 0, 0, 0, tzinfo=tz)
