#!/usr/bin/env python3
"""Build a local-only V2 Firestore seed JSON bundle from the PhD Excel workbook.

The generated file (default: seed/phd_seed_initial.json) is gitignored and MUST
NEVER be committed to the public repository. Load it once inside the authenticated
web app using the "Importer Seed JSON" button.

Uses stdlib + openpyxl only (no pandas dependency).
"""

from __future__ import annotations

import argparse
import calendar
import json
import math
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXCEL = ROOT / "data" / "Ph.d_Bouzit_CreditScoringTPME.xlsx"
DEFAULT_OUT = ROOT / "seed" / "phd_seed_initial.json"

ALLOWED_EMAILS = [
    "t.med.amine@gmail.com",
    "bouzitousmane@gmail.com",
]

STATUS_TO_KANBAN = {
    "À faire": "todo",
    "A faire": "todo",
    "Reporté": "todo",
    "En cours": "doing",
    "En revue": "review",
    "Bloqué": "blocked",
    "Terminé": "done",
}


def to_date(val: Any) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    return None


def iso(d: date | None) -> str | None:
    return d.isoformat() if d else None


def clean_str(val: Any) -> str:
    if val is None:
        return ""
    return str(val).strip()


def clean_num(val: Any) -> float | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    return None


def edate(start: date, months: int) -> date:
    total = (start.month - 1) + int(months)
    year = start.year + total // 12
    month = total % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def semester_label(month_target: int | None, duration_months: int) -> str:
    if month_target is None:
        return "Non planifié"
    if month_target > duration_months:
        return "Post-thèse"
    return f"S{max(1, math.ceil(month_target / 6))}"


def build_seed(excel_path: Path, as_of: date) -> dict[str, Any]:
    wb = openpyxl.load_workbook(excel_path, data_only=True)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # --- Parameters ---
    wsp = wb["Paramètres"]
    start_date = to_date(wsp["B3"].value) or date(2026, 11, 1)
    duration_months = int(clean_num(wsp["B4"].value) or 36)
    imminent_days = int(clean_num(wsp["B7"].value) or 30)
    end_date = edate(start_date, duration_months)

    axes_labels: dict[str, str] = {}
    for r in range(13, 25):
        code = clean_str(wsp.cell(r, 5).value)
        label = clean_str(wsp.cell(r, 6).value)
        if code:
            axes_labels[code] = label or code

    title = clean_str(wb["Tableau de bord"]["A1"].value) or "Suivi doctoral"

    # --- Deliverables -> Agile Tasks ---
    wsl = wb["Livrables"]
    tasks: list[dict[str, Any]] = []
    order = 0
    for r in range(5, wsl.max_row + 1):
        lid = clean_str(wsl.cell(r, 1).value)
        if not lid:
            continue
        order += 1
        axe = clean_str(wsl.cell(r, 2).value)
        label = clean_str(wsl.cell(r, 3).value)
        dtype = clean_str(wsl.cell(r, 4).value)
        owner = clean_str(wsl.cell(r, 5).value) or "Autre"
        m_num = clean_num(wsl.cell(r, 6).value)
        m_int = int(m_num) if m_num is not None else None
        sem = semester_label(m_int, duration_months)
        d_planned = to_date(wsl.cell(r, 8).value) or (edate(start_date, m_int) if m_int is not None else None)
        d_revised = to_date(wsl.cell(r, 9).value)
        d_eff = d_revised or d_planned
        status = clean_str(wsl.cell(r, 11).value) or "À faire"
        kanban_col = STATUS_TO_KANBAN.get(status, "todo")
        pct_raw = float(clean_num(wsl.cell(r, 12).value) or 0.0)
        pct_int = int(round(max(0.0, min(1.0, pct_raw)) * 100))
        d_done = to_date(wsl.cell(r, 13).value)
        link = clean_str(wsl.cell(r, 17).value)
        comment = clean_str(wsl.cell(r, 18).value)

        is_overdue = status != "Terminé" and d_eff is not None and d_eff < as_of
        is_imminent = status != "Terminé" and d_eff is not None and 0 <= (d_eff - as_of).days <= imminent_days
        if status == "Bloqué" or is_overdue or is_imminent or (m_int is not None and m_int <= 3):
            priority = "high"
        elif m_int is not None and m_int <= 12:
            priority = "medium"
        else:
            priority = "low"

        tasks.append({
            "id": lid,
            "axe": axe,
            "title": label,
            "type": dtype,
            "owner": owner,
            "month": m_int,
            "semester": sem,
            "planned_date": iso(d_planned),
            "revised_date": iso(d_revised),
            "done_date": iso(d_done),
            "status": status,
            "kanban_col": kanban_col,
            "priority": priority,
            "progress_pct": pct_int,
            "auto_progress": True,
            "estimated_hours": None,
            "link": link,
            "comment": comment,
            "subtasks": [],
            "notes_log": [],
            "order": order,
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Publications ---
    wspub = wb["Publications"]
    publications: list[dict[str, Any]] = []
    for r in range(5, wspub.max_row + 1):
        pid = clean_str(wspub.cell(r, 1).value)
        if not pid:
            continue
        first_author = clean_str(wspub.cell(r, 2).value)
        ptitle = clean_str(wspub.cell(r, 3).value)
        axe = clean_str(wspub.cell(r, 4).value)
        venues = clean_str(wspub.cell(r, 5).value)
        m_num = clean_num(wspub.cell(r, 6).value)
        m_int = int(m_num) if m_num is not None else None
        d_plan = to_date(wspub.cell(r, 7).value) or (edate(start_date, m_int) if m_int is not None else None)
        status = clean_str(wspub.cell(r, 8).value) or "Idée"
        d_real = to_date(wspub.cell(r, 9).value)
        d_dec = to_date(wspub.cell(r, 10).value)
        quartile = clean_str(wspub.cell(r, 11).value)
        link = clean_str(wspub.cell(r, 12).value)
        notes = clean_str(wspub.cell(r, 14).value)

        publications.append({
            "id": pid,
            "first_author": first_author,
            "title": ptitle,
            "axe": axe,
            "venues": venues,
            "month": m_int,
            "semester": semester_label(m_int, duration_months),
            "planned_date": iso(d_plan),
            "real_date": iso(d_real),
            "decision_date": iso(d_dec),
            "status": status,
            "quartile": quartile,
            "link": link,
            "notes": notes,
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Communications ---
    wsc = wb["Communications"]
    communications: list[dict[str, Any]] = []
    for r in range(5, wsc.max_row + 1):
        cid = clean_str(wsc.cell(r, 1).value)
        if not cid:
            continue
        first_author = clean_str(wsc.cell(r, 2).value)
        ctitle = clean_str(wsc.cell(r, 3).value)
        event = clean_str(wsc.cell(r, 4).value)
        ctype = clean_str(wsc.cell(r, 5).value)
        m_num = clean_num(wsc.cell(r, 6).value)
        m_int = int(m_num) if m_num is not None else None
        d_ind = to_date(wsc.cell(r, 7).value) or (edate(start_date, m_int) if m_int is not None else None)
        d_cfp = to_date(wsc.cell(r, 8).value)
        d_evt = to_date(wsc.cell(r, 10).value)
        location = clean_str(wsc.cell(r, 11).value)
        status = clean_str(wsc.cell(r, 12).value) or "Repérée"
        link = clean_str(wsc.cell(r, 14).value)
        notes = clean_str(wsc.cell(r, 15).value)

        communications.append({
            "id": cid,
            "first_author": first_author,
            "title": ctitle,
            "event": event,
            "type": ctype,
            "month": m_int,
            "indicative_date": iso(d_ind),
            "cfp_date": iso(d_cfp),
            "event_date": iso(d_evt),
            "location": location,
            "status": status,
            "link": link,
            "notes": notes,
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Patents ---
    wsb = wb["Brevets"]
    patents: list[dict[str, Any]] = []
    for r in range(5, wsb.max_row + 1):
        bid = clean_str(wsb.cell(r, 1).value)
        if not bid:
            continue
        btitle = clean_str(wsb.cell(r, 2).value)
        linked = clean_str(wsb.cell(r, 3).value)
        protection = clean_str(wsb.cell(r, 4).value)
        m_num = clean_num(wsb.cell(r, 5).value)
        m_int = int(m_num) if m_num is not None else None
        d_plan = to_date(wsb.cell(r, 6).value) or (edate(start_date, m_int) if m_int is not None else None)
        status = clean_str(wsb.cell(r, 7).value) or "Idée"
        d_real = to_date(wsb.cell(r, 8).value)
        inventors = clean_str(wsb.cell(r, 13).value)
        notes = clean_str(wsb.cell(r, 14).value)

        patents.append({
            "id": bid,
            "title": btitle,
            "linked_pub": linked,
            "protection": protection,
            "month": m_int,
            "planned_date": iso(d_plan),
            "real_date": iso(d_real),
            "status": status,
            "inventors": inventors,
            "notes": notes,
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Startups ---
    wss = wb["Startups"]
    startups: list[dict[str, Any]] = []
    for r in range(5, wss.max_row + 1):
        sid = clean_str(wss.cell(r, 1).value)
        if not sid:
            continue
        stitle = clean_str(wss.cell(r, 2).value)
        need = clean_str(wss.cell(r, 3).value)
        clients = clean_str(wss.cell(r, 4).value)
        revenue_model = clean_str(wss.cell(r, 5).value)
        blocks = clean_str(wss.cell(r, 6).value)
        stage = clean_str(wss.cell(r, 7).value) or "Idée"
        m_num = clean_num(wss.cell(r, 8).value)
        m_int = int(m_num) if m_num is not None else None
        d_mile = to_date(wss.cell(r, 9).value) or (edate(start_date, m_int) if m_int is not None else None)
        milestone = clean_str(wss.cell(r, 10).value)
        n_clients = clean_num(wss.cell(r, 11).value)
        arpu = clean_num(wss.cell(r, 12).value)
        priority = clean_str(wss.cell(r, 14).value)
        risks_txt = clean_str(wss.cell(r, 16).value)

        startups.append({
            "id": sid,
            "title": stitle,
            "need": need,
            "clients": clients,
            "revenue_model": revenue_model,
            "research_blocks": blocks,
            "stage": stage,
            "month": m_int,
            "milestone_date": iso(d_mile),
            "milestone": milestone,
            "hyp_clients": n_clients,
            "hyp_arpu_mad": arpu,
            "priority": priority,
            "risks": risks_txt,
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Meetings ---
    wsr = wb["Réunions"]
    meetings: list[dict[str, Any]] = []
    m_idx = 0
    for r in range(5, wsr.max_row + 1):
        d_meet = to_date(wsr.cell(r, 1).value)
        topic = clean_str(wsr.cell(r, 4).value)
        if d_meet is None and not topic:
            continue
        m_idx += 1
        meetings.append({
            "id": f"M{m_idx:02d}",
            "date": iso(d_meet),
            "type": clean_str(wsr.cell(r, 2).value),
            "participants": clean_str(wsr.cell(r, 3).value),
            "topic": topic,
            "decisions": clean_str(wsr.cell(r, 5).value),
            "actions": clean_str(wsr.cell(r, 6).value),
            "owner": clean_str(wsr.cell(r, 7).value),
            "action_due": iso(to_date(wsr.cell(r, 8).value)),
            "action_status": clean_str(wsr.cell(r, 9).value) or "À faire",
            "is_example": "(exemple)" in topic.lower(),
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    # --- Risks ---
    wsrk = wb["Risques"]
    risks: list[dict[str, Any]] = []
    for r in range(5, wsrk.max_row + 1):
        rid = clean_str(wsrk.cell(r, 1).value)
        if not rid:
            continue
        prob = int(clean_num(wsrk.cell(r, 4).value) or 0)
        imp = int(clean_num(wsrk.cell(r, 5).value) or 0)
        risks.append({
            "id": rid,
            "title": clean_str(wsrk.cell(r, 2).value),
            "axe": clean_str(wsrk.cell(r, 3).value),
            "prob": prob,
            "impact": imp,
            "mitigation": clean_str(wsrk.cell(r, 8).value),
            "owner": clean_str(wsrk.cell(r, 9).value),
            "status": clean_str(wsrk.cell(r, 10).value) or "Ouvert",
            "notes": clean_str(wsrk.cell(r, 11).value),
            "updated_by": "seed",
            "updated_at": now_iso,
        })

    wb.close()

    return {
        "schema_version": 2,
        "meta": {
            "title": title,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "duration_months": duration_months,
            "imminent_days": imminent_days,
            "axes_labels": axes_labels,
            "allowed_emails": ALLOWED_EMAILS,
            "generated_utc": now_iso,
        },
        "tasks": tasks,
        "time_logs": [],
        "publications": publications,
        "communications": communications,
        "patents": patents,
        "startups": startups,
        "risks": risks,
        "meetings": meetings,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--excel", type=Path, default=DEFAULT_EXCEL)
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--as-of", type=str, default=None, help="YYYY-MM-DD (default: today UTC)")
    args = ap.parse_args()

    if not args.excel.exists():
        print(f"[FAIL] Excel file not found: {args.excel}")
        return 1

    as_of = date.fromisoformat(args.as_of) if args.as_of else datetime.now(timezone.utc).date()
    bundle = build_seed(args.excel, as_of)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[OK] Generated V2 local seed bundle: {args.out}")
    print(
        f"     schema_version={bundle['schema_version']} | as_of={as_of} | "
        f"tasks={len(bundle['tasks'])} | time_logs={len(bundle['time_logs'])} | "
        f"publications={len(bundle['publications'])} | communications={len(bundle['communications'])} | "
        f"patents={len(bundle['patents'])} | startups={len(bundle['startups'])} | "
        f"risks={len(bundle['risks'])} | meetings={len(bundle['meetings'])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
