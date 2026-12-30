(function () {
  "use strict";

  var state = {
    data: null,
    scope: "all",
    tab: "overview",
    riskCell: null, // "p-i"
  };

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    var parts = iso.split("-");
    if (parts.length !== 3) return esc(iso);
    return parts[2] + "/" + parts[1] + "/" + parts[0];
  }

  function fmtDays(d) {
    if (d == null) return "";
    if (d < 0) return "−" + Math.abs(d) + " j";
    if (d === 0) return "Aujourd'hui";
    return "J−" + d;
  }

  function alertBadgeClass(alert) {
    if (!alert) return "neutral";
    var a = alert.toUpperCase();
    if (a.indexOf("RETARD") !== -1 || a.indexOf("BLOQUÉ") !== -1 || a.indexOf("APRÈS") !== -1 || a.indexOf("RESOUMETTRE") !== -1) return "danger";
    if (a.indexOf("IMMINENT") !== -1 || a.indexOf("MARGE FAIBLE") !== -1) return "warn";
    if (a === "FAIT" || a === "SUIVI" || a === "OK") return a === "FAIT" ? "ok" : (a === "SUIVI" ? "info" : "neutral");
    if (a === "CLOS" || a === "REPORTÉ") return "neutral";
    return "neutral";
  }

  function ownerBadge(owner) {
    if (owner === "Doctorante") return '<span class="badge doc">Doctorante</span>';
    if (owner === "Encadrant") return '<span class="badge enc">Encadrant</span>';
    return '<span class="badge neutral">' + esc(owner || "—") + "</span>";
  }

  function scopedDeliverables() {
    var all = state.data.deliverables || [];
    if (state.scope === "all") return all;
    return all.filter(function (d) { return d.owner === state.scope; });
  }

  function renderHeader() {
    var m = state.data.meta;
    document.getElementById("page-title").textContent = m.title;
    document.getElementById("meta-ref").textContent = "Référence : " + fmtDate(m.as_of);
    document.getElementById("meta-sync").textContent = "Généré : " + m.generated_utc;
    document.getElementById("time-label").textContent = "Mois " + m.exact_months_elapsed.toFixed(1).replace(".", ",") + " / " + m.duration_months;
    document.getElementById("time-pct").textContent = m.time_elapsed_pct.toFixed(1).replace(".", ",") + " %";
    document.getElementById("time-bar").style.width = Math.min(100, Math.max(0, m.time_elapsed_pct)) + "%";
    document.getElementById("date-start").textContent = "Début : " + fmtDate(m.start_date);
    document.getElementById("date-end").textContent = "Fin prévue : " + fmtDate(m.end_date);

    var dk = state.data.kpis.deliverables;
    document.getElementById("sc-all").textContent = dk.all.total;
    document.getElementById("sc-doc").textContent = dk.Doctorante.total;
    document.getElementById("sc-enc").textContent = dk.Encadrant.total;

    document.getElementById("tb-deliv").textContent = scopedDeliverables().length;
    document.getElementById("tb-pubs").textContent = state.data.publications.length + state.data.communications.length;
    document.getElementById("tb-ip").textContent = state.data.patents.length + state.data.startups.length;
    document.getElementById("tb-risks").textContent = state.data.kpis.risks.critical_high_open;
  }

  function renderKPIs() {
    var k = state.data.kpis.deliverables[state.scope];
    var pk = state.data.kpis.publications;
    var bk = state.data.kpis.patents;
    var rk = state.data.kpis.risks;

    var pubText = state.scope === "Doctorante"
      ? pk.doc_submitted_plus + " / " + pk.doc_total
      : (state.scope === "Encadrant"
        ? pk.enc_submitted_plus + " / " + pk.enc_total
        : (pk.doc_submitted_plus + pk.enc_submitted_plus) + " / " + (pk.doc_total + pk.enc_total));

    var pubSub = state.scope === "all"
      ? "Doc. " + pk.doc_submitted_plus + "/" + pk.doc_total + " · Enc. " + pk.enc_submitted_plus + "/" + pk.enc_total
      : "Soumis, révision, accepté ou publié";

    var diagCls = k.gap_pct >= 0 ? "ok" : (k.gap_pct >= -10 ? "warn" : "danger");
    var html = [
      '<div class="kpi"><div class="kpi-label">Avancement</div><div class="kpi-value accent">' + k.pct_done.toFixed(0) + ' %</div><div class="kpi-sub">' + k.done + ' / ' + k.total + ' terminés · Écart ' + (k.gap_pct >= 0 ? "+" : "") + k.gap_pct.toFixed(1).replace(".", ",") + ' %</div></div>',
      '<div class="kpi"><div class="kpi-label">En retard</div><div class="kpi-value ' + (k.overdue > 0 ? "danger" : "ok") + '">' + k.overdue + '</div><div class="kpi-sub"><span class="badge ' + diagCls + '">' + esc(k.diagnostic) + '</span></div></div>',
      '<div class="kpi"><div class="kpi-label">Imminents (≤ ' + state.data.meta.imminent_days + ' j)</div><div class="kpi-value ' + (k.imminent > 0 ? "warn" : "") + '">' + k.imminent + '</div><div class="kpi-sub">' + k.in_progress + ' en cours · ' + k.blocked + ' bloqués</div></div>',
      '<div class="kpi"><div class="kpi-label">Publications</div><div class="kpi-value">' + pubText + '</div><div class="kpi-sub">' + esc(pubSub) + '</div></div>',
      '<div class="kpi"><div class="kpi-label">Brevets &amp; Risques</div><div class="kpi-value ' + (bk.alerts > 0 || rk.critical_open > 0 ? "danger" : "") + '">' + rk.critical_high_open + ' <span style="font-size:13px;font-weight:500;color:var(--text-soft)">risq.</span></div><div class="kpi-sub">Brevets déposés : ' + bk.filed_plus + '/' + bk.total + ' · Alertes PI : ' + bk.alerts + '</div></div>'
    ].join("");
    document.getElementById("kpi-grid").innerHTML = html;
  }

  function renderOverview() {
    var items = scopedDeliverables();
    var urgent = items
      .filter(function (d) { return d.alert === "EN RETARD" || d.alert === "Imminent" || d.alert === "BLOQUÉ"; })
      .sort(function (a, b) { return (a.effective_date || "9999").localeCompare(b.effective_date || "9999"); });

    document.getElementById("priority-count").textContent = urgent.length + " élément(s)";
    if (!urgent.length) {
      document.getElementById("priority-list").innerHTML = '<div class="empty-state">Aucun livrable en retard, bloqué ou imminent dans ce périmètre.</div>';
    } else {
      document.getElementById("priority-list").innerHTML = urgent.slice(0, 8).map(function (d) {
        var cls = d.alert === "Imminent" ? "imminent" : (d.alert === "BLOQUÉ" ? "blocked" : "");
        return '<div class="priority-item ' + cls + '">' +
          '<div class="prio-top"><span class="prio-id">' + esc(d.id) + ' · ' + esc(d.axe) + '</span>' +
          '<span class="badge ' + alertBadgeClass(d.alert) + '">' + esc(d.alert) + (d.days_left != null ? " (" + fmtDays(d.days_left) + ")" : "") + '</span></div>' +
          '<div class="prio-title">' + esc(d.title) + '</div>' +
          '<div class="prio-meta">' + ownerBadge(d.owner) + '<span>Échéance : ' + fmtDate(d.effective_date) + '</span><span>' + d.progress_pct + ' %</span></div>' +
          '</div>';
      }).join("");
    }

    // Semesters (recomputed dynamically for active scope)
    var sems = ["S1", "S2", "S3", "S4", "S5", "S6", "Post-thèse"];
    var semHtml = [];
    sems.forEach(function (sem) {
      var dSub = items.filter(function (d) { return d.semester === sem; });
      var pDoc = state.data.publications.filter(function (p) { return p.first_author === "Doctorante" && p.semester === sem; }).length;
      var pEnc = state.data.publications.filter(function (p) { return p.first_author === "Encadrant" && p.semester === sem; }).length;
      if (sem === "Post-thèse" && !dSub.length && !pDoc && !pEnc) return;
      var done = dSub.filter(function (d) { return d.status === "Terminé"; }).length;
      var ovd = dSub.filter(function (d) { return d.alert === "EN RETARD"; }).length;
      var pct = dSub.length ? Math.round((done / dSub.length) * 100) : 0;
      var pubTag = (pDoc || pEnc) ? " · Art. " + pDoc + "D/" + pEnc + "E" : "";
      semHtml.push(
        '<div class="bar-row">' +
          '<div class="bar-meta"><span class="bar-name">' + esc(sem) + '</span>' +
          '<span class="bar-stat">' + done + '/' + dSub.length + (ovd ? ' · <span style="color:var(--danger)">' + ovd + ' ret.</span>' : '') + esc(pubTag) + '</span></div>' +
          '<div class="bar-track"><div class="bar-fill ' + (ovd > 0 && pct === 0 ? "overdue" : "") + '" style="width:' + (pct > 0 ? pct : (ovd > 0 ? 100 : 0)) + '%;opacity:' + (pct > 0 ? 1 : (ovd > 0 ? 0.25 : 0)) + '"></div></div>' +
        '</div>'
      );
    });
    document.getElementById("semester-bars").innerHTML = semHtml.join("");

    // Axes
    document.getElementById("axis-scope-label").textContent = state.scope === "all" ? "Global" : state.scope;
    var axeCodes = Object.keys(state.data.axes_labels);
    var axisHtml = [];
    axeCodes.forEach(function (code) {
      var aSub = items.filter(function (d) { return d.axe === code; });
      if (!aSub.length) return;
      var done = aSub.filter(function (d) { return d.status === "Terminé"; }).length;
      var ovd = aSub.filter(function (d) { return d.alert === "EN RETARD"; }).length;
      var pct = Math.round((done / aSub.length) * 100);
      axisHtml.push(
        '<div class="bar-row">' +
          '<div class="bar-meta"><span class="bar-name" title="' + esc(state.data.axes_labels[code]) + '">' + esc(code) + ' · ' + esc(state.data.axes_labels[code]) + '</span>' +
          '<span class="bar-stat">' + done + '/' + aSub.length + (ovd ? ' · <span style="color:var(--danger)">' + ovd + ' ret.</span>' : '') + '</span></div>' +
          '<div class="bar-track"><div class="bar-fill accent" style="width:' + pct + '%"></div></div>' +
        '</div>'
      );
    });
    document.getElementById("axis-bars").innerHTML = axisHtml.join("") || '<div class="empty-state">Aucun axe pour ce périmètre.</div>';

    // Hygiene alerts
    var alerts = state.data.hygiene_alerts || [];
    document.getElementById("hygiene-count").textContent = alerts.length + " point(s)";
    if (!alerts.length) {
      document.getElementById("hygiene-list").innerHTML = '<div class="empty-state">Aucune anomalie détectée dans le classeur Excel.</div>';
    } else {
      document.getElementById("hygiene-list").innerHTML = alerts.map(function (a) {
        var bcls = a.severity === "critical" ? "danger" : (a.severity === "warn" ? "warn" : "info");
        var lbl = a.severity === "critical" ? "CRITIQUE" : (a.severity === "warn" ? "HYGIÈNE" : "INFO");
        return '<div class="alert-item"><span class="badge ' + bcls + '">' + lbl + '</span><div><strong>' + esc(a.title) + '</strong><span>' + esc(a.detail) + '</span></div></div>';
      }).join("");
    }
  }

  function populateFilterOptions() {
    var sems = ["S1", "S2", "S3", "S4", "S5", "S6", "Post-thèse"];
    var fSem = document.getElementById("f-semester");
    sems.forEach(function (s) {
      var opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      fSem.appendChild(opt);
    });

    var fAxe = document.getElementById("f-axe");
    Object.keys(state.data.axes_labels).forEach(function (code) {
      var opt = document.createElement("option");
      opt.value = code;
      opt.textContent = code + " — " + state.data.axes_labels[code];
      fAxe.appendChild(opt);
    });
  }

  function renderDeliverables() {
    var q = (document.getElementById("f-search").value || "").trim().toLowerCase();
    var sem = document.getElementById("f-semester").value;
    var axe = document.getElementById("f-axe").value;
    var al = document.getElementById("f-alert").value;

    var rows = scopedDeliverables().filter(function (d) {
      if (sem && d.semester !== sem) return false;
      if (axe && d.axe !== axe) return false;
      if (al === "URGENT" && d.alert !== "EN RETARD" && d.alert !== "Imminent" && d.alert !== "BLOQUÉ") return false;
      if (al && al !== "URGENT" && d.alert !== al) return false;
      if (q) {
        var hay = (d.id + " " + d.title + " " + d.axe + " " + d.type + " " + d.owner + " " + d.comment).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(function (a, b) { return (a.month || 999) - (b.month || 999) || a.id.localeCompare(b.id); });

    document.getElementById("deliv-count").textContent = rows.length + " livrable(s) affiché(s)";
    if (!rows.length) {
      document.getElementById("deliv-container").innerHTML = '<div class="empty-state">Aucun livrable ne correspond aux filtres sélectionnés.</div>';
      return;
    }

    var tbody = rows.map(function (d) {
      return '<tr>' +
        '<td class="mono"><strong>' + esc(d.id) + '</strong></td>' +
        '<td><span class="badge neutral">' + esc(d.axe) + '</span></td>' +
        '<td><div>' + esc(d.title) + '</div>' + (d.comment ? '<div class="muted" style="margin-top:2px">' + esc(d.comment) + '</div>' : '') + '</td>' +
        '<td>' + ownerBadge(d.owner) + '</td>' +
        '<td class="mono">' + esc(d.semester) + ' (M' + (d.month || "?") + ')</td>' +
        '<td class="mono">' + fmtDate(d.effective_date) + (d.revised_date ? '<div class="muted" style="font-size:10px">init. ' + fmtDate(d.planned_date) + '</div>' : '') + '</td>' +
        '<td><div class="mini-prog"><div class="mini-track"><div class="mini-fill" style="width:' + d.progress_pct + '%"></div></div><span class="mono" style="font-size:11px">' + d.progress_pct + '%</span></div><div class="muted" style="font-size:10.5px">' + esc(d.status) + '</div></td>' +
        '<td><span class="badge ' + alertBadgeClass(d.alert) + '">' + esc(d.alert) + '</span></td>' +
      '</tr>';
    }).join("");

    var mcards = rows.map(function (d) {
      return '<div class="m-card">' +
        '<div class="prio-top"><span class="prio-id">' + esc(d.id) + ' · ' + esc(d.axe) + ' · ' + esc(d.semester) + '</span><span class="badge ' + alertBadgeClass(d.alert) + '">' + esc(d.alert) + '</span></div>' +
        '<div class="prio-title">' + esc(d.title) + '</div>' +
        '<div class="prio-meta">' + ownerBadge(d.owner) + '<span>Éch. ' + fmtDate(d.effective_date) + '</span><span>' + esc(d.status) + ' (' + d.progress_pct + ' %)</span></div>' +
      '</div>';
    }).join("");

    document.getElementById("deliv-container").innerHTML =
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>Axe</th><th>Livrable</th><th>Resp.</th><th>Période</th><th>Échéance</th><th>Avancement</th><th>Alerte</th></tr></thead><tbody>' + tbody + '</tbody></table></div>' +
      '<div class="mobile-cards">' + mcards + '</div>';
  }

  function renderPublications() {
    var pipe = state.data.kpis.publications.pipeline;
    document.getElementById("pub-pipeline").innerHTML = pipe.map(function (p) {
      return '<div class="pipe-col"><div class="pipe-label">' + esc(p.status) + '</div>' +
        '<div class="pipe-nums"><span class="d" title="Doctorante">' + p.doctorante + '</span><span class="e" title="Encadrant">' + p.encadrant + '</span></div>' +
        '<div class="pipe-sub">Doc / Enc</div></div>';
    }).join("");

    var pubs = state.data.publications.filter(function (p) {
      return state.scope === "all" || p.first_author === state.scope;
    });
    document.getElementById("pub-count").textContent = pubs.length + " article(s)";

    var ptbody = pubs.map(function (p) {
      return '<tr>' +
        '<td class="mono"><strong>' + esc(p.id) + '</strong></td>' +
        '<td>' + ownerBadge(p.first_author) + '</td>' +
        '<td><div><strong>' + esc(p.title) + '</strong></div><div class="muted">' + esc(p.venues) + '</div>' + (p.notes ? '<div class="muted" style="font-size:10.8px;margin-top:2px">' + esc(p.notes) + '</div>' : '') + '</td>' +
        '<td class="mono">' + esc(p.semester) + ' (M' + (p.month || "?") + ')<div class="muted">' + fmtDate(p.effective_submission_date) + '</div></td>' +
        '<td><span class="badge neutral">' + esc(p.status) + '</span></td>' +
        '<td><span class="badge ' + alertBadgeClass(p.alert) + '">' + esc(p.alert) + '</span></td>' +
      '</tr>';
    }).join("");

    var pmcards = pubs.map(function (p) {
      return '<div class="m-card">' +
        '<div class="prio-top"><span class="prio-id">' + esc(p.id) + ' · ' + esc(p.semester) + '</span><span class="badge ' + alertBadgeClass(p.alert) + '">' + esc(p.alert) + '</span></div>' +
        '<div class="prio-title">' + esc(p.title) + '</div>' +
        '<div class="muted">' + esc(p.venues) + '</div>' +
        '<div class="prio-meta">' + ownerBadge(p.first_author) + '<span>' + esc(p.status) + '</span><span>' + fmtDate(p.effective_submission_date) + '</span></div>' +
      '</div>';
    }).join("");

    document.getElementById("pub-container").innerHTML =
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>1er auteur</th><th>Titre &amp; revues cibles</th><th>Cible</th><th>Statut</th><th>Alerte</th></tr></thead><tbody>' + ptbody + '</tbody></table></div>' +
      '<div class="mobile-cards">' + pmcards + '</div>';

    var comms = state.data.communications.filter(function (c) {
      return state.scope === "all" || c.first_author === state.scope;
    });
    document.getElementById("comm-count").textContent = comms.length + " communication(s)";

    var ctbody = comms.map(function (c) {
      return '<tr>' +
        '<td class="mono"><strong>' + esc(c.id) + '</strong></td>' +
        '<td>' + ownerBadge(c.first_author) + '</td>' +
        '<td><div>' + esc(c.title) + '</div><div class="muted">' + esc(c.event) + '</div></td>' +
        '<td><span class="badge neutral">' + esc(c.type) + '</span></td>' +
        '<td class="mono">M' + (c.month || "?") + ' · ' + fmtDate(c.effective_date) + '</td>' +
        '<td><span class="badge ' + alertBadgeClass(c.alert) + '">' + esc(c.status) + '</span></td>' +
      '</tr>';
    }).join("");

    var cmcards = comms.map(function (c) {
      return '<div class="m-card">' +
        '<div class="prio-top"><span class="prio-id">' + esc(c.id) + ' · ' + esc(c.type) + '</span><span class="badge neutral">' + esc(c.status) + '</span></div>' +
        '<div class="prio-title">' + esc(c.title) + '</div>' +
        '<div class="muted">' + esc(c.event) + '</div>' +
        '<div class="prio-meta">' + ownerBadge(c.first_author) + '<span>' + fmtDate(c.effective_date) + '</span></div>' +
      '</div>';
    }).join("");

    document.getElementById("comm-container").innerHTML =
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>1er auteur</th><th>Communication &amp; événement</th><th>Type</th><th>Échéance</th><th>Statut</th></tr></thead><tbody>' + ctbody + '</tbody></table></div>' +
      '<div class="mobile-cards">' + cmcards + '</div>';
  }

  function renderIP() {
    document.getElementById("patent-grid").innerHTML = state.data.patents.map(function (b) {
      var margin = b.margin_days;
      var mCls = margin == null ? "neutral" : (margin <= 0 ? "danger" : (margin < 60 ? "warn" : "ok"));
      var mPct = margin == null ? 0 : Math.min(100, Math.max(0, (margin / 120) * 100));
      var mColor = mCls === "danger" ? "var(--danger)" : (mCls === "warn" ? "var(--warn)" : "var(--ok)");
      return '<div class="entity-card">' +
        '<div class="entity-top"><span class="entity-id">' + esc(b.id) + ' · lié à ' + esc(b.linked_pub || "—") + '</span><span class="badge ' + alertBadgeClass(b.alert) + '">' + esc(b.alert) + '</span></div>' +
        '<div class="entity-title">' + esc(b.title) + '</div>' +
        '<div class="entity-desc">' + esc(b.notes || b.protection) + '</div>' +
        '<div class="ip-gauge">' +
          '<div class="ip-gauge-head"><span>Marge PI avant soumission</span><span class="mono" style="color:' + mColor + '">' + (margin != null ? margin + " j" : "—") + '</span></div>' +
          '<div class="bar-track"><div class="bar-fill" style="width:' + mPct + '%;background:' + mColor + '"></div></div>' +
        '</div>' +
        '<div class="entity-meta">' +
          '<span><strong>Protection :</strong> ' + esc(b.protection) + '</span>' +
          '<span><strong>Dépôt :</strong> ' + fmtDate(b.effective_filing_date) + '</span>' +
          '<span><strong>Soumission :</strong> ' + fmtDate(b.linked_submission_date) + '</span>' +
          '<span><strong>PCT :</strong> ' + fmtDate(b.pct_deadline) + '</span>' +
        '</div>' +
      '</div>';
    }).join("");

    document.getElementById("startup-grid").innerHTML = state.data.startups.map(function (s) {
      var pCls = s.priority === "Prioritaire" ? "ok" : (s.priority === "Secondaire" ? "info" : "neutral");
      var rev = s.potential_rev_mad != null ? s.potential_rev_mad.toLocaleString("fr-FR") + " MAD/an" : "À estimer après entretiens";
      return '<div class="entity-card">' +
        '<div class="entity-top"><span class="entity-id">' + esc(s.id) + ' · ' + esc(s.stage) + '</span><span class="badge ' + pCls + '">' + esc(s.priority || "—") + '</span></div>' +
        '<div class="entity-title">' + esc(s.title) + '</div>' +
        '<div class="entity-desc"><strong>Besoin :</strong> ' + esc(s.need) + '</div>' +
        '<div class="entity-desc"><strong>Jalon M' + (s.month || "?") + ' (' + fmtDate(s.milestone_date) + ') :</strong> ' + esc(s.milestone) + '</div>' +
        '<div class="entity-meta">' +
          '<span><strong>Clients :</strong> ' + esc(s.clients) + '</span>' +
          '<span><strong>Briques :</strong> <span class="mono">' + esc(s.research_blocks) + '</span></span>' +
          '<span><strong>Potentiel :</strong> ' + esc(rev) + '</span>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function renderRisksAndMeetings() {
    var risks = state.data.risks;
    var counts = {};
    risks.forEach(function (rk) {
      var key = rk.prob + "-" + rk.impact;
      counts[key] = (counts[key] || 0) + 1;
    });

    var grid = [];
    for (var p = 5; p >= 1; p--) {
      grid.push('<div class="rm-axis" title="Probabilité ' + p + '">P' + p + '</div>');
      for (var imp = 1; imp <= 5; imp++) {
        var score = p * imp;
        var cls = score >= 15 ? "crit" : (score >= 8 ? "high" : (score >= 4 ? "mod" : "low"));
        var key = p + "-" + imp;
        var cnt = counts[key] || 0;
        var sel = state.riskCell === key ? " selected" : "";
        grid.push('<button type="button" class="rm-cell ' + cls + sel + '" data-cell="' + key + '" title="Prob. ' + p + ' × Impact ' + imp + ' = ' + score + ' (' + cnt + ' risque)">' + (cnt || "") + '</button>');
      }
    }
    grid.push('<div></div>');
    for (var i = 1; i <= 5; i++) {
      grid.push('<div class="rm-axis">I' + i + '</div>');
    }
    document.getElementById("risk-matrix").innerHTML = grid.join("");
    document.getElementById("risk-clear").hidden = !state.riskCell;

    var filtered = risks.filter(function (rk) {
      if (state.riskCell && (rk.prob + "-" + rk.impact) !== state.riskCell) return false;
      return true;
    }).sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    document.getElementById("risk-count").textContent = filtered.length + " / " + risks.length + " risque(s)";

    var rtbody = filtered.map(function (rk) {
      var lcls = rk.level === "Critique" ? "danger" : (rk.level === "Élevé" ? "warn" : (rk.level === "Modéré" ? "info" : "ok"));
      return '<tr>' +
        '<td class="mono"><strong>' + esc(rk.id) + '</strong></td>' +
        '<td><div><strong>' + esc(rk.title) + '</strong></div><div class="muted" style="margin-top:2px">' + esc(rk.mitigation) + '</div></td>' +
        '<td class="mono">' + (rk.score || "—") + ' <span class="muted">(' + rk.prob + '×' + rk.impact + ')</span></td>' +
        '<td><span class="badge ' + lcls + '">' + esc(rk.level) + '</span></td>' +
        '<td>' + ownerBadge(rk.owner) + '</td>' +
        '<td><span class="badge neutral">' + esc(rk.status) + '</span></td>' +
      '</tr>';
    }).join("");

    var rmcards = filtered.map(function (rk) {
      var lcls = rk.level === "Critique" ? "danger" : (rk.level === "Élevé" ? "warn" : (rk.level === "Modéré" ? "info" : "ok"));
      return '<div class="m-card">' +
        '<div class="prio-top"><span class="prio-id">' + esc(rk.id) + ' · Score ' + rk.score + ' (' + rk.prob + '×' + rk.impact + ')</span><span class="badge ' + lcls + '">' + esc(rk.level) + '</span></div>' +
        '<div class="prio-title">' + esc(rk.title) + '</div>' +
        '<div class="muted">' + esc(rk.mitigation) + '</div>' +
        '<div class="prio-meta">' + ownerBadge(rk.owner) + '<span>' + esc(rk.status) + '</span></div>' +
      '</div>';
    }).join("");

    document.getElementById("risk-container").innerHTML =
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>Risque &amp; atténuation</th><th>Score</th><th>Niveau</th><th>Resp.</th><th>Statut</th></tr></thead><tbody>' + rtbody + '</tbody></table></div>' +
      '<div class="mobile-cards">' + rmcards + '</div>';

    // Bind matrix clicks
    document.querySelectorAll(".rm-cell").forEach(function (el) {
      el.addEventListener("click", function () {
        var c = el.getAttribute("data-cell");
        state.riskCell = (state.riskCell === c) ? null : c;
        renderRisksAndMeetings();
      });
    });

    // Meetings
    var mtgs = state.data.meetings || [];
    document.getElementById("meeting-count").textContent = mtgs.length + " entrée(s)";
    if (!mtgs.length) {
      document.getElementById("meeting-container").innerHTML = '<div class="empty-state">Aucune réunion enregistrée.</div>';
    } else {
      var mtbody = mtgs.map(function (m) {
        return '<tr>' +
          '<td class="mono">' + fmtDate(m.date) + '</td>' +
          '<td><span class="badge neutral">' + esc(m.type || "—") + '</span></td>' +
          '<td>' + esc(m.topic || "À compléter") + (m.is_example ? ' <span class="badge warn">Exemple</span>' : '') + '</td>' +
          '<td>' + esc(m.decisions || "—") + '</td>' +
          '<td>' + esc(m.actions || "—") + '</td>' +
          '<td><span class="badge neutral">' + esc(m.action_status || "—") + '</span></td>' +
        '</tr>';
      }).join("");
      var mmcards = mtgs.map(function (m) {
        return '<div class="m-card">' +
          '<div class="prio-top"><span class="prio-id">' + fmtDate(m.date) + ' · ' + esc(m.type) + '</span>' + (m.is_example ? '<span class="badge warn">Exemple</span>' : '<span class="badge neutral">' + esc(m.action_status || "—") + '</span>') + '</div>' +
          '<div class="prio-title">' + esc(m.topic || "À compléter") + '</div>' +
          (m.actions ? '<div class="muted">Action : ' + esc(m.actions) + '</div>' : '') +
        '</div>';
      }).join("");
      document.getElementById("meeting-container").innerHTML =
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Type</th><th>Points abordés</th><th>Décisions</th><th>Actions</th><th>Statut</th></tr></thead><tbody>' + mtbody + '</tbody></table></div>' +
        '<div class="mobile-cards">' + mmcards + '</div>';
    }
  }

  function renderAll() {
    renderHeader();
    renderKPIs();
    renderOverview();
    renderDeliverables();
    renderPublications();
    renderIP();
    renderRisksAndMeetings();
  }

  function bindEvents() {
    document.querySelectorAll(".scope-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        document.querySelectorAll(".scope-btn").forEach(function (b) { b.classList.remove("active"); });
        btn.classList.add("active");
        state.scope = btn.getAttribute("data-scope");
        renderHeader();
        renderKPIs();
        renderOverview();
        renderDeliverables();
        renderPublications();
      });
    });

    document.querySelectorAll(".tab").forEach(function (tab) {
      tab.addEventListener("click", function () {
        var target = tab.getAttribute("data-tab");
        state.tab = target;
        document.querySelectorAll(".tab").forEach(function (t) {
          var on = t === tab;
          t.classList.toggle("active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
        });
        document.querySelectorAll(".tab-panel").forEach(function (p) {
          p.classList.toggle("active", p.id === "panel-" + target);
        });
      });
    });

    ["f-search", "f-semester", "f-axe", "f-alert"].forEach(function (id) {
      document.getElementById(id).addEventListener("input", renderDeliverables);
      document.getElementById(id).addEventListener("change", renderDeliverables);
    });

    document.getElementById("f-reset").addEventListener("click", function () {
      document.getElementById("f-search").value = "";
      document.getElementById("f-semester").value = "";
      document.getElementById("f-axe").value = "";
      document.getElementById("f-alert").value = "";
      renderDeliverables();
    });

    document.getElementById("risk-clear").addEventListener("click", function () {
      state.riskCell = null;
      renderRisksAndMeetings();
    });

    document.getElementById("btn-print").addEventListener("click", function () {
      window.print();
    });

    document.getElementById("btn-theme").addEventListener("click", function () {
      var cur = document.documentElement.getAttribute("data-theme");
      var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      var next = cur === "dark" ? "light" : (cur === "light" ? "dark" : (prefersDark ? "light" : "dark"));
      document.documentElement.setAttribute("data-theme", next);
      try { localStorage.setItem("phd-theme", next); } catch (e) {}
    });
  }

  function initWithData(data) {
    state.data = data;
    populateFilterOptions();
    bindEvents();
    renderAll();
  }

  // Prefer live data.json on GitHub Pages; gracefully fall back to data.js for file://
  fetch("./data.json", { cache: "no-store" })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(initWithData)
    .catch(function () {
      if (window.__PHD_DATA__) {
        initWithData(window.__PHD_DATA__);
      } else {
        document.getElementById("kpi-grid").innerHTML =
          '<div class="kpi span-2"><div class="kpi-label">Erreur de chargement</div><div class="kpi-sub">Impossible de charger data.json. Vérifiez le workflow GitHub Actions.</div></div>';
      }
    });
})();
