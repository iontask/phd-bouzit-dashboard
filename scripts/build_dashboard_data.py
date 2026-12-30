#!/usr/bin/env python3
"""Build dashboard JSON, JS fallback, and STATUS.md from the PhD tracking Excel.

Recomputes every KPI dynamically as of --as-of (default: today UTC), fixing
five known workbook limitations:
  1. Role-split KPIs (Global / Doctorante / Encadrant / Partenaire)
  2. Post-thesis bucket (> M36) so E7 (M38) reconciles semester & pipeline counts
  3. Effective article submission date (real if entered, else planned) for IP margins
  4. Dynamic remaining days / overdue / imminent alerts on every run (daily cron!)
  5. Automated hygiene alerts (active filter, placeholder meeting row, status/% mismatch)

Uses stdlib + openpyxl only.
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
DEFAULT_OUT = ROOT / "site"

SUBMITTED_PLUS_STATUSES = {"Soumis", "En révision", "Accepté", "Publié"}
PUB_PIPELINE_ORDER = [
    "Idée",
    "Rédaction",
    "Prêt à soumettre",
    "Soumis",
    "En révision",
    "Accepté",
    "Publié",
    "Rejeté",
]
COMM_ACTIVE_STATUSES = {"Soumise", "Acceptée", "Présentée"}
COMM_CLOSED_STATUSES = {"Refusée", "Abandonnée"}
PATENT_FILED_STATUSES = {"Priorité déposée", "PCT déposé", "Délivré"}
PATENT_CLOSED_STATUSES = {"Abandonné", "Délivré"}
STARTUP_CLOSED_STATUSES = {"Levée réalisée", "Abandonnée"}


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


def risk_level(score: int | None) -> str:
    if score is None:
        return ""
    if score >= 15:
        return "Critique"
    if score >= 8:
        return "Élevé"
    if score >= 4:
        return "Modéré"
    return "Faible"


def compute_deliverable_kpis(items: list[dict[str, Any]], as_of: date) -> dict[str, Any]:
    total = len(items)
    done = sum(1 for x in items if x["status"] == "Terminé")
    in_progress = sum(1 for x in items if x["status"] in ("En cours", "En revue"))
    blocked = sum(1 for x in items if x["status"] == "Bloqué")
    deferred = sum(1 for x in items if x["status"] == "Reporté")
    overdue = sum(1 for x in items if x["alert"] == "EN RETARD")
    imminent = sum(1 for x in items if x["alert"] == "Imminent")
    pct_done = (done / total) if total else 0.0
    avg_progress = (sum(x["progress"] for x in items) / total) if total else 0.0
    due_by_now = sum(1 for x in items if x["effective_date"] and date.fromisoformat(x["effective_date"]) <= as_of)
    expected_pct = (due_by_now / total) if total else 0.0
    gap = pct_done - expected_pct
    if total == 0:
        diag = "Aucun livrable"
    elif gap >= 0:
        diag = "Dans les temps"
    elif gap >= -0.10:
        diag = "Léger retard à surveiller"
    else:
        diag = "Retard à rattraper"
    return {
        "total": total,
        "done": done,
        "in_progress": in_progress,
        "blocked": blocked,
        "deferred": deferred,
        "overdue": overdue,
        "imminent": imminent,
        "pct_done": round(pct_done * 100, 1),
        "avg_progress": round(avg_progress * 100, 1),
        "expected_pct": round(expected_pct * 100, 1),
        "gap_pct": round(gap * 100, 1),
        "diagnostic": diag,
    }


def semester_label(month_target: int | None, duration_months: int) -> str:
    if month_target is None:
        return "Non planifié"
    if month_target > duration_months:
        return "Post-thèse"
    return f"S{max(1, math.ceil(month_target / 6))}"


def build_data(excel_path: Path, as_of: date) -> dict[str, Any]:
    wb = openpyxl.load_workbook(excel_path, data_only=True)
    hygiene_alerts: list[dict[str, str]] = []

    # --- Parameters ---
    wsp = wb["Paramètres"]
    start_date = to_date(wsp["B3"].value) or date(2026, 11, 1)
    duration_months = int(clean_num(wsp["B4"].value) or 36)
    imminent_days = int(clean_num(wsp["B7"].value) or 30)
    end_date = edate(start_date, duration_months)

    months_elapsed = max(0, min(duration_months, (as_of.year - start_date.year) * 12 + (as_of.month - start_date.month)))
    exact_months_elapsed = round(max(0.0, min(float(duration_months), (as_of - start_date).days / 30.4375)), 1)
    time_elapsed_pct = round(min(1.0, max(0.0, (as_of - start_date).days / max(1, (end_date - start_date).days))) * 100, 1)

    axes_labels: dict[str, str] = {}
    for r in range(13, 25):
        code = clean_str(wsp.cell(r, 5).value)
        label = clean_str(wsp.cell(r, 6).value)
        if code:
            axes_labels[code] = label or code

    # Title from Tableau de bord
    title = clean_str(wb["Tableau de bord"]["A1"].value) or "Suivi de thèse : Crédit scoring explicable & FL (TPME Maroc)"

    # --- Deliverables ---
    wsl = wb["Livrables"]
    hidden_rows = sum(1 for r in range(5, wsl.max_row + 1) if wsl.cell(r, 1).value and wsl.row_dimensions[r].hidden)
    if hidden_rows > 0:
        hygiene_alerts.append({
            "severity": "info",
            "title": f"Filtre Excel actif ({hidden_rows} lignes masquées)",
            "detail": "Dans l'onglet Livrables d'Excel, certaines lignes Encadrant/Partenaire sont masquées. Ce tableau de bord affiche bien les 95 livrables.",
        })

    deliverables: list[dict[str, Any]] = []
    for r in range(5, wsl.max_row + 1):
        lid = clean_str(wsl.cell(r, 1).value)
        if not lid:
            continue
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
        pct = float(clean_num(wsl.cell(r, 12).value) or 0.0)
        pct = max(0.0, min(1.0, pct))
        d_done = to_date(wsl.cell(r, 13).value)
        link = clean_str(wsl.cell(r, 17).value)
        comment = clean_str(wsl.cell(r, 18).value)

        days_left = (d_eff - as_of).days if (d_eff and status != "Terminé") else None
        if status == "Terminé":
            alert = "Fait (en retard)" if (d_done and d_eff and d_done > d_eff) else "Fait"
        elif status == "Bloqué":
            alert = "BLOQUÉ"
        elif status == "Reporté":
            alert = "Reporté"
        elif d_eff is None:
            alert = "OK"
        elif d_eff < as_of:
            alert = "EN RETARD"
        elif (d_eff - as_of).days <= imminent_days:
            alert = "Imminent"
        else:
            alert = "OK"

        if status == "Terminé" and pct < 0.999:
            hygiene_alerts.append({
                "severity": "warn",
                "title": f"Incohérence {lid} : Terminé à {pct*100:.0f} %",
                "detail": "Passer le % d'avancement à 100 % dans l'onglet Livrables.",
            })
        if status == "En cours" and pct <= 0.0:
            hygiene_alerts.append({
                "severity": "warn",
                "title": f"Incohérence {lid} : En cours à 0 %",
                "detail": "Renseigner un % d'avancement réel (> 0 %).",
            })

        deliverables.append({
            "id": lid,
            "axe": axe,
            "axe_label": axes_labels.get(axe, axe),
            "title": label,
            "type": dtype,
            "owner": owner,
            "month": m_int,
            "semester": sem,
            "planned_date": iso(d_planned),
            "revised_date": iso(d_revised),
            "effective_date": iso(d_eff),
            "status": status,
            "progress": round(pct, 4),
            "progress_pct": round(pct * 100),
            "done_date": iso(d_done),
            "days_left": days_left,
            "alert": alert,
            "link": link,
            "comment": comment,
        })

    # --- Publications ---
    wspub = wb["Publications"]
    publications: list[dict[str, Any]] = []
    pub_eff_dates: dict[str, date] = {}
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
        eff_sub = d_real or d_plan
        if eff_sub:
            pub_eff_dates[pid] = eff_sub

        if status in SUBMITTED_PLUS_STATUSES:
            alert = "Suivi"
        elif status == "Rejeté":
            alert = "À resoumettre"
        elif d_plan is None:
            alert = "OK"
        elif d_plan < as_of:
            alert = "EN RETARD"
        elif (d_plan - as_of).days <= imminent_days:
            alert = "Imminent"
        else:
            alert = "OK"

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
            "effective_submission_date": iso(eff_sub),
            "decision_date": iso(d_dec),
            "status": status,
            "quartile": quartile,
            "link": link,
            "alert": alert,
            "notes": notes,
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
        d_eff = d_cfp or d_ind
        d_evt = to_date(wsc.cell(r, 10).value)
        location = clean_str(wsc.cell(r, 11).value)
        status = clean_str(wsc.cell(r, 12).value) or "Repérée"
        link = clean_str(wsc.cell(r, 14).value)
        notes = clean_str(wsc.cell(r, 15).value)

        if status in COMM_ACTIVE_STATUSES:
            alert = "Suivi"
        elif status in COMM_CLOSED_STATUSES:
            alert = "Clos"
        elif d_eff is None:
            alert = "OK"
        elif d_eff < as_of:
            alert = "EN RETARD"
        elif (d_eff - as_of).days <= imminent_days:
            alert = "Imminent"
        else:
            alert = "OK"

        communications.append({
            "id": cid,
            "first_author": first_author,
            "title": ctitle,
            "event": event,
            "type": ctype,
            "month": m_int,
            "indicative_date": iso(d_ind),
            "cfp_date": iso(d_cfp),
            "effective_date": iso(d_eff),
            "event_date": iso(d_evt),
            "location": location,
            "status": status,
            "alert": alert,
            "link": link,
            "notes": notes,
        })

    # --- Patents (with fixed effective submission date!) ---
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
        eff_filing = d_real or d_plan
        eff_sub = pub_eff_dates.get(linked)
        margin_days = (eff_sub - eff_filing).days if (eff_sub and eff_filing) else None
        pct_deadline = edate(eff_filing, 12) if eff_filing else None
        inventors = clean_str(wsb.cell(r, 13).value)
        notes = clean_str(wsb.cell(r, 14).value)

        if status in PATENT_CLOSED_STATUSES:
            alert = "Clos"
        elif status in ("Priorité déposée", "PCT déposé"):
            alert = "Suivi"
        elif eff_filing is None:
            alert = "OK"
        elif eff_sub and eff_filing >= eff_sub:
            alert = "DÉPÔT APRÈS SOUMISSION"
        elif eff_filing < as_of:
            alert = "EN RETARD"
        elif margin_days is not None and margin_days < 60:
            alert = "Marge faible"
        elif (eff_filing - as_of).days <= imminent_days:
            alert = "Imminent"
        else:
            alert = "OK"

        if alert in ("DÉPÔT APRÈS SOUMISSION", "EN RETARD"):
            hygiene_alerts.append({
                "severity": "critical",
                "title": f"Alerte PI {bid} ({linked}) : {alert}",
                "detail": "Vérifier le dépôt de priorité avant toute soumission publique (Loi 17-97 / R10).",
            })

        patents.append({
            "id": bid,
            "title": btitle,
            "linked_pub": linked,
            "protection": protection,
            "month": m_int,
            "planned_date": iso(d_plan),
            "real_date": iso(d_real),
            "effective_filing_date": iso(eff_filing),
            "linked_submission_date": iso(eff_sub),
            "margin_days": margin_days,
            "pct_deadline": iso(pct_deadline),
            "status": status,
            "alert": alert,
            "inventors": inventors,
            "notes": notes,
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
        potential_rev = (n_clients * arpu) if (n_clients is not None and arpu is not None) else None
        priority = clean_str(wss.cell(r, 14).value)
        risks = clean_str(wss.cell(r, 16).value)

        if stage in STARTUP_CLOSED_STATUSES:
            alert = "Clos"
        elif d_mile is None:
            alert = "OK"
        elif d_mile < as_of:
            alert = "EN RETARD"
        elif (d_mile - as_of).days <= imminent_days:
            alert = "Imminent"
        else:
            alert = "OK"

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
            "potential_rev_mad": potential_rev,
            "priority": priority,
            "alert": alert,
            "risks": risks,
        })

    # --- Meetings ---
    wsr = wb["Réunions"]
    meetings: list[dict[str, Any]] = []
    for r in range(5, wsr.max_row + 1):
        d_meet = to_date(wsr.cell(r, 1).value)
        if d_meet is None and not clean_str(wsr.cell(r, 4).value):
            continue
        topic = clean_str(wsr.cell(r, 4).value)
        is_example = "(exemple)" in topic.lower()
        if is_example:
            hygiene_alerts.append({
                "severity": "warn",
                "title": "Journal des réunions : ligne d'exemple encore présente",
                "detail": "Remplacer la ligne 5 (18/11/2026) par le premier compte rendu réel.",
            })
        meetings.append({
            "date": iso(d_meet),
            "type": clean_str(wsr.cell(r, 2).value),
            "participants": clean_str(wsr.cell(r, 3).value),
            "topic": topic,
            "decisions": clean_str(wsr.cell(r, 5).value),
            "actions": clean_str(wsr.cell(r, 6).value),
            "owner": clean_str(wsr.cell(r, 7).value),
            "action_due": iso(to_date(wsr.cell(r, 8).value)),
            "action_status": clean_str(wsr.cell(r, 9).value),
            "is_example": is_example,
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
        score = prob * imp if (prob and imp) else None
        risks.append({
            "id": rid,
            "title": clean_str(wsrk.cell(r, 2).value),
            "axe": clean_str(wsrk.cell(r, 3).value),
            "prob": prob,
            "impact": imp,
            "score": score,
            "level": risk_level(score),
            "mitigation": clean_str(wsrk.cell(r, 8).value),
            "owner": clean_str(wsrk.cell(r, 9).value),
            "status": clean_str(wsrk.cell(r, 10).value) or "Ouvert",
            "notes": clean_str(wsrk.cell(r, 11).value),
        })

    wb.close()

    # Check E7 / M38 post-thesis info
    if any(p["semester"] == "Post-thèse" for p in publications):
        hygiene_alerts.append({
            "severity": "info",
            "title": "Publication E7 planifiée hors S1–S6 (M38)",
            "detail": "Affichée dans la colonne « Post-thèse » pour réconcilier les totaux (7 Doctorante / 7 Encadrant).",
        })

    # --- Aggregated KPIs (Global + by Role) ---
    role_kpis = {
        "all": compute_deliverable_kpis(deliverables, as_of),
        "Doctorante": compute_deliverable_kpis([d for d in deliverables if d["owner"] == "Doctorante"], as_of),
        "Encadrant": compute_deliverable_kpis([d for d in deliverables if d["owner"] == "Encadrant"], as_of),
        "Partenaire": compute_deliverable_kpis([d for d in deliverables if d["owner"] == "Partenaire"], as_of),
    }

    pub_kpis = {
        "doc_total": sum(1 for p in publications if p["first_author"] == "Doctorante"),
        "doc_submitted_plus": sum(1 for p in publications if p["first_author"] == "Doctorante" and p["status"] in SUBMITTED_PLUS_STATUSES),
        "enc_total": sum(1 for p in publications if p["first_author"] == "Encadrant"),
        "enc_submitted_plus": sum(1 for p in publications if p["first_author"] == "Encadrant" and p["status"] in SUBMITTED_PLUS_STATUSES),
        "pipeline": [
            {
                "status": st,
                "doctorante": sum(1 for p in publications if p["first_author"] == "Doctorante" and p["status"] == st),
                "encadrant": sum(1 for p in publications if p["first_author"] == "Encadrant" and p["status"] == st),
            }
            for st in PUB_PIPELINE_ORDER
        ],
    }

    patent_kpis = {
        "total": len(patents),
        "filed_plus": sum(1 for b in patents if b["status"] in PATENT_FILED_STATUSES),
        "alerts": sum(1 for b in patents if b["alert"] in ("EN RETARD", "DÉPÔT APRÈS SOUMISSION")),
    }

    risk_kpis = {
        "total": len(risks),
        "critical_open": sum(1 for rk in risks if rk["level"] == "Critique" and rk["status"] != "Clos"),
        "high_open": sum(1 for rk in risks if rk["level"] == "Élevé" and rk["status"] != "Clos"),
        "critical_high_open": sum(1 for rk in risks if rk["level"] in ("Critique", "Élevé") and rk["status"] != "Clos"),
    }

    semesters = ["S1", "S2", "S3", "S4", "S5", "S6", "Post-thèse"]
    semester_summary = []
    for sem in semesters:
        d_sub = [d for d in deliverables if d["semester"] == sem]
        p_doc = sum(1 for p in publications if p["first_author"] == "Doctorante" and p["semester"] == sem)
        p_enc = sum(1 for p in publications if p["first_author"] == "Encadrant" and p["semester"] == sem)
        if sem == "Post-thèse" and not d_sub and p_doc == 0 and p_enc == 0:
            continue
        semester_summary.append({
            "semester": sem,
            "total": len(d_sub),
            "done": sum(1 for d in d_sub if d["status"] == "Terminé"),
            "overdue": sum(1 for d in d_sub if d["alert"] == "EN RETARD"),
            "pubs_doc": p_doc,
            "pubs_enc": p_enc,
        })

    return {
        "meta": {
            "title": title,
            "excel_file": excel_path.name,
            "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "as_of": as_of.isoformat(),
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "duration_months": duration_months,
            "imminent_days": imminent_days,
            "months_elapsed": months_elapsed,
            "exact_months_elapsed": exact_months_elapsed,
            "time_elapsed_pct": time_elapsed_pct,
            "repo_slug": "iontask/phd-bouzit-dashboard",
        },
        "axes_labels": axes_labels,
        "kpis": {
            "deliverables": role_kpis,
            "publications": pub_kpis,
            "patents": patent_kpis,
            "risks": risk_kpis,
            "communications": {
                "total": len(communications),
                "active_plus": sum(1 for c in communications if c["status"] in COMM_ACTIVE_STATUSES),
            },
            "startups": {
                "total": len(startups),
                "priority": sum(1 for s in startups if s["priority"] == "Prioritaire"),
            },
        },
        "semester_summary": semester_summary,
        "hygiene_alerts": hygiene_alerts,
        "deliverables": deliverables,
        "publications": publications,
        "communications": communications,
        "patents": patents,
        "startups": startups,
        "meetings": meetings,
        "risks": risks,
    }


def render_status_md(data: dict[str, Any]) -> str:
    m = data["meta"]
    ka = data["kpis"]["deliverables"]["all"]
    kd = data["kpis"]["deliverables"]["Doctorante"]
    ke = data["kpis"]["deliverables"]["Encadrant"]
    pk = data["kpis"]["publications"]
    bk = data["kpis"]["patents"]
    rk = data["kpis"]["risks"]

    urgent = sorted(
        [d for d in data["deliverables"] if d["alert"] in ("EN RETARD", "Imminent", "BLOQUÉ")],
        key=lambda x: x["effective_date"] or "9999-12-31",
    )[:10]

    lines = [
        "# État d'avancement — Suivi de thèse TPME Maroc",
        "",
        f"> Généré automatiquement le **{m['generated_utc']}** (date de référence : **{m['as_of']}** · Mois **{m['exact_months_elapsed']} / {m['duration_months']}** · Temps écoulé : **{m['time_elapsed_pct']} %**).",
        f"> Tableau de bord web : https://iontask.github.io/phd-bouzit-dashboard/",
        "",
        "## KPI synthétiques",
        "",
        "| Périmètre | Total | Terminés | En cours | En retard | Imminents | Attendu | Écart | Diagnostic |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |",
        f"| **Global** | {ka['total']} | {ka['done']} ({ka['pct_done']} %) | {ka['in_progress']} | {ka['overdue']} | {ka['imminent']} | {ka['expected_pct']} % | {ka['gap_pct']:+.1f} % | {ka['diagnostic']} |",
        f"| **Doctorante** | {kd['total']} | {kd['done']} ({kd['pct_done']} %) | {kd['in_progress']} | {kd['overdue']} | {kd['imminent']} | {kd['expected_pct']} % | {kd['gap_pct']:+.1f} % | {kd['diagnostic']} |",
        f"| **Encadrant** | {ke['total']} | {ke['done']} ({ke['pct_done']} %) | {ke['in_progress']} | {ke['overdue']} | {ke['imminent']} | {ke['expected_pct']} % | {ke['gap_pct']:+.1f} % | {ke['diagnostic']} |",
        "",
        f"- **Publications soumises+** : Doctorante `{pk['doc_submitted_plus']}/{pk['doc_total']}` · Encadrant `{pk['enc_submitted_plus']}/{pk['enc_total']}`",
        f"- **Brevets déposés+** : `{bk['filed_plus']}/{bk['total']}` (alertes PI : `{bk['alerts']}`)",
        f"- **Risques critiques/élevés ouverts** : `{rk['critical_high_open']}` (dont `{rk['critical_open']}` critiques)",
        "",
        "## Livrables prioritaires (retards, bloqués & imminents)",
        "",
        "| ID | Responsable | Axe | Échéance | Alerte | Livrable |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for d in urgent:
        lines.append(f"| `{d['id']}` | {d['owner']} | {d['axe']} | {d['effective_date']} | **{d['alert']}** | {d['title']} |")
    if not urgent:
        lines.append("| — | — | — | — | OK | Aucun livrable en retard ou imminent. |")

    lines.append("")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--excel", type=Path, default=DEFAULT_EXCEL)
    ap.add_argument("--out-dir", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--as-of", type=str, default=None, help="YYYY-MM-DD (default: today UTC)")
    args = ap.parse_args()

    as_of = date.fromisoformat(args.as_of) if args.as_of else datetime.now(timezone.utc).date()
    data = build_data(args.excel, as_of)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    json_text = json.dumps(data, ensure_ascii=False, indent=2)
    (args.out_dir / "data.json").write_text(json_text, encoding="utf-8")
    (args.out_dir / "data.js").write_text(f"window.__PHD_DATA__ = {json_text};\n", encoding="utf-8")
    (ROOT / "STATUS.md").write_text(render_status_md(data), encoding="utf-8")

    ka = data["kpis"]["deliverables"]["all"]
    kd = data["kpis"]["deliverables"]["Doctorante"]
    ke = data["kpis"]["deliverables"]["Encadrant"]
    print(f"[OK] Built data.json & data.js (as_of={as_of})")
    print(f"     Global={ka['total']} (overdue={ka['overdue']}, imminent={ka['imminent']}) | "
          f"Doc={kd['total']} (overdue={kd['overdue']}) | Enc={ke['total']} (overdue={ke['overdue']})")
    print(f"     Pubs={data['kpis']['publications']['doc_total']}+{data['kpis']['publications']['enc_total']} | "
          f"Comms={len(data['communications'])} | Patents={len(data['patents'])} | "
          f"Startups={len(data['startups'])} | Risks={len(data['risks'])} | Hygiene={len(data['hygiene_alerts'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
