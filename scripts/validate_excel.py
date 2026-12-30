#!/usr/bin/env python3
"""Automated CI validation for data/Ph.d_Bouzit_CreditScoringTPME.xlsx.

Fails (exit code 1) on:
  - missing required sheets
  - cached Excel formula errors (#REF!, #DIV/0!, #VALUE!, #NAME?, #N/A, #NUM!)
  - duplicate IDs in core sheets
  - out-of-range completion percentages (<0 or >1)
  - patent filing planned/actual date on or after linked article submission date
    (R10 / Law 17-97 novelty loss guard)

Prints non-fatal warnings for hygiene items (active AutoFilter hiding rows,
example meeting row still present, status/% inconsistency).
"""

from __future__ import annotations

import argparse
import calendar
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXCEL = ROOT / "data" / "Ph.d_Bouzit_CreditScoringTPME.xlsx"

REQUIRED_SHEETS = [
    "Tableau de bord",
    "Livrables",
    "Publications",
    "Communications",
    "Brevets",
    "Startups",
    "Réunions",
    "Risques",
    "Paramètres",
]

EXCEL_ERRORS = ("#REF!", "#DIV/0!", "#VALUE!", "#NAME?", "#N/A", "#NUM!")


def to_date(val: Any) -> date | None:
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    return None


def edate(start: date, months: int) -> date:
    total = (start.month - 1) + int(months)
    year = start.year + total // 12
    month = total % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--excel", type=Path, default=DEFAULT_EXCEL)
    args = ap.parse_args()

    if not args.excel.exists():
        print(f"[FAIL] Excel file not found: {args.excel}")
        return 1

    wb_v = openpyxl.load_workbook(args.excel, data_only=True)
    errors: list[str] = []
    warnings: list[str] = []

    # 1. Required sheets
    missing = [s for s in REQUIRED_SHEETS if s not in wb_v.sheetnames]
    if missing:
        errors.append(f"Missing required sheets: {missing}")
        print("\n".join(f"[FAIL] {e}" for e in errors))
        return 1

    # 2. Cached formula errors across all sheets
    for name in wb_v.sheetnames:
        ws = wb_v[name]
        for r in range(1, ws.max_row + 1):
            for c in range(1, ws.max_column + 1):
                v = ws.cell(r, c).value
                if isinstance(v, str) and any(tok in v for tok in EXCEL_ERRORS):
                    errors.append(f"Formula error in '{name}'!{ws.cell(r, c).coordinate}: {v}")

    # 3. Parameters
    wsp = wb_v["Paramètres"]
    start_date = to_date(wsp["B3"].value)
    if start_date is None:
        errors.append("Paramètres!B3 (start date) is missing or not a valid date.")
        start_date = date(2026, 11, 1)

    # 4. Unique IDs & core checks
    for sname in ("Livrables", "Publications", "Communications", "Brevets", "Startups", "Risques"):
        ws = wb_v[sname]
        seen: dict[str, int] = {}
        for r in range(5, ws.max_row + 1):
            rid = ws.cell(r, 1).value
            if rid in (None, ""):
                continue
            key = str(rid).strip()
            if key in seen:
                errors.append(f"Duplicate ID '{key}' in '{sname}' (rows {seen[key]} and {r})")
            seen[key] = r

    # 5. Livrables status/% & hidden filter check
    wsl = wb_v["Livrables"]
    hidden = sum(1 for r in range(5, wsl.max_row + 1) if wsl.cell(r, 1).value and wsl.row_dimensions[r].hidden)
    if hidden > 0:
        warnings.append(f"Livrables has an active filter hiding {hidden} rows (Excel UI only; dashboard shows all rows).")
    for r in range(5, wsl.max_row + 1):
        lid = wsl.cell(r, 1).value
        if not lid:
            continue
        status = str(wsl.cell(r, 11).value or "").strip()
        pct_raw = wsl.cell(r, 12).value
        pct = float(pct_raw) if isinstance(pct_raw, (int, float)) else 0.0
        if pct < -1e-6 or pct > 1.0001:
            errors.append(f"Livrables {lid}: % completion out of range [0, 1] -> {pct}")
        if status == "Terminé" and pct < 0.999:
            warnings.append(f"Livrables {lid}: status='Terminé' but completion={pct*100:.0f}%")
        if status == "En cours" and pct <= 0.0:
            warnings.append(f"Livrables {lid}: status='En cours' but completion=0%")

    # 6. Patent IP novelty guard (effective filing vs effective article submission)
    pub_dates: dict[str, date] = {}
    wspub = wb_v["Publications"]
    for r in range(5, wspub.max_row + 1):
        pid = wspub.cell(r, 1).value
        if not pid:
            continue
        m_tgt = wspub.cell(r, 6).value
        d_plan = to_date(wspub.cell(r, 7).value) or (edate(start_date, int(m_tgt)) if m_tgt is not None else None)
        d_real = to_date(wspub.cell(r, 9).value)
        eff = d_real or d_plan
        if eff:
            pub_dates[str(pid).strip()] = eff

    wsb = wb_v["Brevets"]
    for r in range(5, wsb.max_row + 1):
        bid = wsb.cell(r, 1).value
        if not bid:
            continue
        linked = str(wsb.cell(r, 3).value or "").strip()
        status = str(wsb.cell(r, 7).value or "").strip()
        m_tgt = wsb.cell(r, 5).value
        d_plan = to_date(wsb.cell(r, 6).value) or (edate(start_date, int(m_tgt)) if m_tgt is not None else None)
        d_real = to_date(wsb.cell(r, 8).value)
        eff_dep = d_real or d_plan
        eff_sub = pub_dates.get(linked)
        if status not in ("Abandonné", "Délivré") and eff_dep and eff_sub:
            margin = (eff_sub - eff_dep).days
            if margin <= 0:
                errors.append(
                    f"IP CRITICAL {bid} (linked {linked}): filing date {eff_dep} is NOT before "
                    f"submission date {eff_sub} (margin={margin} d)"
                )
            elif margin < 60:
                warnings.append(f"IP WARNING {bid} (linked {linked}): tight margin before submission ({margin} d)")

    # 7. Example row in Réunions
    wsr = wb_v["Réunions"]
    for r in range(5, wsr.max_row + 1):
        topic = str(wsr.cell(r, 4).value or "")
        if "(exemple)" in topic.lower():
            warnings.append(f"Réunions row {r} still contains the placeholder '(exemple)' entry.")

    wb_v.close()

    print(f"=== EXCEL VALIDATION: {args.excel.name} ===")
    print(f"Errors  : {len(errors)}")
    print(f"Warnings: {len(warnings)}")
    for w in warnings:
        print(f"  [WARN] {w}")
    for e in errors:
        print(f"  [FAIL] {e}")

    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
