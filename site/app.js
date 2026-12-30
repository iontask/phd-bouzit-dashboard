import { isFirebaseConfigured, ALLOWED_USERS } from "./firebase-config.js";
import { createFirebaseStore, createDemoStore } from "./store.js";

const KANBAN_COLS = [
  { key: "todo", label: "À faire", status: "À faire" },
  { key: "doing", label: "En cours", status: "En cours" },
  { key: "review", label: "En revue", status: "En revue" },
  { key: "blocked", label: "Bloqué", status: "Bloqué" },
  { key: "done", label: "Terminé", status: "Terminé" },
];

const KANBAN_TO_STATUS = Object.fromEntries(KANBAN_COLS.map((c) => [c.key, c.status]));
const SEMESTERS = ["S1", "S2", "S3", "S4", "S5", "S6", "Post-thèse", "ALL"];

const PUB_STATUSES = [
  "Idée",
  "Rédaction",
  "Prêt à soumettre",
  "Soumis",
  "En révision",
  "Accepté",
  "Publié",
  "Rejeté",
];
const SUBMITTED_PLUS = new Set(["Soumis", "En révision", "Accepté", "Publié"]);
const COMM_STATUSES = ["Repérée", "En rédaction", "Soumise", "Acceptée", "Présentée", "Refusée", "Abandonnée"];
const COMM_ACTIVE = new Set(["Soumise", "Acceptée", "Présentée"]);
const PATENT_STATUSES = ["Idée", "Recherche antériorité", "Rédaction", "Priorité déposée", "PCT déposé", "Délivré", "Abandonné"];
const PATENT_FILED = new Set(["Priorité déposée", "PCT déposé", "Délivré"]);
const STARTUP_STAGES = ["Idée", "Validation marché", "MVP", "Pilote", "Création", "Levée réalisée", "Abandonnée"];
const RISK_STATUSES = ["Ouvert", "En atténuation", "Surveillé", "Clos"];
const MEETING_STATUSES = ["À faire", "En cours", "Terminé"];

const state = {
  store: null,
  mode: "idle", // "firebase" | "demo"
  user: null,
  data: null,
  scope: "all",
  tab: "kanban",
  kanbanSem: "S1",
  riskCell: null,
  activeTaskId: null,
  isNewTask: false,
  draggedTaskId: null,
};

let toastTimer = null;

/* ==================== HELPERS ==================== */
function $(id) {
  return document.getElementById(id);
}

function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function parseIsoDate(iso) {
  if (!iso || typeof iso !== "string") return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function diffDays(targetIso, baseIso = todayIso()) {
  const t = parseIsoDate(targetIso);
  const b = parseIsoDate(baseIso);
  if (t == null || b == null) return null;
  return Math.round((t - b) / 86400000);
}

function fmtDate(iso) {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  if (parts.length !== 3) return esc(iso);
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fmtDate(iso);
  return d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function fmtHours(h) {
  const n = Number(h) || 0;
  return n.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " h";
}

function fmtDaysLeft(d) {
  if (d == null) return "";
  if (d < 0) return `−${Math.abs(d)} j`;
  if (d === 0) return "Auj.";
  return `J−${d}`;
}

function addMonthsIso(iso, months) {
  if (!iso) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3) return null;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1 + months, parts[2]));
  return d.toISOString().slice(0, 10);
}

function weekStartIso(refIso = todayIso()) {
  const ms = parseIsoDate(refIso);
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

function monthStartIso(refIso = todayIso()) {
  return refIso.slice(0, 7) + "-01";
}

function showToast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 4200 : 2600);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const next = cur === "dark" ? "light" : (cur === "light" ? "dark" : (prefersDark ? "light" : "dark"));
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("phd-theme", next); } catch (_e) {}
}

function ownerBadge(owner) {
  if (owner === "Doctorante") return '<span class="badge doc">Doctorante</span>';
  if (owner === "Encadrant") return '<span class="badge enc">Encadrant</span>';
  return `<span class="badge neutral">${esc(owner || "—")}</span>`;
}

function alertBadgeClass(alert) {
  const a = String(alert || "").toUpperCase();
  if (a.includes("RETARD") || a.includes("BLOQUÉ") || a.includes("APRÈS") || a.includes("RESOUMETTRE")) return "danger";
  if (a.includes("IMMINENT") || a.includes("MARGE FAIBLE")) return "warn";
  if (a === "FAIT") return "ok";
  if (a === "SUIVI") return "info";
  return "neutral";
}

function taskEffectiveDate(t) {
  return t.revised_date || t.planned_date || null;
}

function taskAlert(t) {
  const col = t.kanban_col || "todo";
  const imm = Number(state.data?.meta?.imminent_days || 30);
  const eff = taskEffectiveDate(t);
  if (col === "done" || t.status === "Terminé") return "Fait";
  if (col === "blocked" || t.status === "Bloqué") return "BLOQUÉ";
  if (!eff) return "OK";
  const dl = diffDays(eff);
  if (dl < 0) return "EN RETARD";
  if (dl <= imm) return "Imminent";
  return "OK";
}

function riskLevel(score) {
  if (!score) return "";
  if (score >= 15) return "Critique";
  if (score >= 8) return "Élevé";
  if (score >= 4) return "Modéré";
  return "Faible";
}

function hoursMapByTask() {
  const map = {};
  (state.data?.time_logs || []).forEach((l) => {
    if (!l.task_id) return;
    map[l.task_id] = (map[l.task_id] || 0) + (Number(l.hours) || 0);
  });
  return map;
}

function scopedTasks() {
  const all = state.data?.tasks || [];
  if (state.scope === "all") return all;
  return all.filter((t) => t.owner === state.scope);
}

function subtaskCounts(t) {
  const list = Array.isArray(t.subtasks) ? t.subtasks : [];
  const done = list.filter((s) => s.done).length;
  return { total: list.length, done };
}

function makeSelectHtml(options, current, cls, attrs) {
  const opts = options
    .map((o) => `<option value="${esc(o)}"${o === current ? " selected" : ""}>${esc(o)}</option>`)
    .join("");
  return `<select class="${cls}" ${attrs}>${opts}</select>`;
}

/* ==================== SYNC & AUTH UI ==================== */
function setSyncIndicator(status) {
  const dot = $("sync-dot");
  const lbl = $("sync-label");
  dot.classList.remove("warn", "error");
  if (status === "synced") {
    lbl.textContent = "Synchronisé temps réel";
  } else if (status === "saving") {
    dot.classList.add("warn");
    lbl.textContent = "Enregistrement…";
  } else if (status === "syncing") {
    dot.classList.add("warn");
    lbl.textContent = "Chargement…";
  } else if (status === "demo") {
    dot.classList.add("warn");
    lbl.textContent = "Mode démo local";
  } else {
    dot.classList.add("error");
    lbl.textContent = "Erreur de synchro";
  }
}

function showAuthGate(errorMsg = "") {
  $("auth-gate").hidden = false;
  $("app-shell").hidden = true;
  const errEl = $("auth-error");
  if (errorMsg) {
    errEl.textContent = errorMsg;
    errEl.hidden = false;
  } else {
    errEl.hidden = true;
  }
}

function showWorkspace() {
  $("auth-gate").hidden = true;
  $("app-shell").hidden = false;
  $("demo-banner").hidden = state.mode !== "demo";
  $("footer-mode").textContent = state.mode === "demo"
    ? "Aperçu local (données fictives)"
    : "Google SSO vérifié · Firestore Rules";
  if (state.user) {
    $("user-initials").textContent = state.user.initials || "?";
    $("user-role").textContent = state.user.role || "—";
    $("user-email").textContent = state.user.email || "";
    $("pt-current-user").textContent = `Connecté : ${state.user.role} (${state.user.email})`;
    $("demo-role-switch").value = state.user.role;
  }
}

/* ==================== RENDERING ==================== */
function populateAxeSelects() {
  const axes = state.data?.meta?.axes_labels || {};
  const codes = Object.keys(axes);
  ["k-axe", "f-axe"].forEach((id) => {
    const sel = $(id);
    const prev = sel.value;
    sel.innerHTML = '<option value="">Tous axes</option>' +
      codes.map((c) => `<option value="${esc(c)}">${esc(c)} — ${esc(axes[c])}</option>`).join("");
    if (codes.includes(prev)) sel.value = prev;
  });

  const tAxe = $("t-axe");
  const prevTAxe = tAxe.value;
  tAxe.innerHTML = (codes.length ? codes : ["A1", "A2", "A3", "ENC", "VAL", "TR"])
    .map((c) => `<option value="${esc(c)}">${esc(c)}${axes[c] ? " — " + esc(axes[c]) : ""}</option>`)
    .join("");
  if (prevTAxe) tAxe.value = prevTAxe;
}

function populateSemSelects() {
  const fSem = $("f-semester");
  const prev = fSem.value;
  fSem.innerHTML = '<option value="">Tous semestres</option>' +
    SEMESTERS.filter((s) => s !== "ALL").map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
  fSem.value = prev;

  $("kanban-sem-pills").innerHTML = SEMESTERS.map((s) => {
    const lbl = s === "ALL" ? "Tous" : s;
    const active = state.kanbanSem === s ? " active" : "";
    return `<button type="button" class="pill${active}" data-sem="${esc(s)}">${esc(lbl)}</button>`;
  }).join("");

  $("kanban-sem-pills").querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.kanbanSem = btn.dataset.sem;
      populateSemSelects();
      renderKanban();
    });
  });
}

function populatePointageTaskOptions() {
  const sel = $("pt-task");
  const prev = sel.value;
  const tasks = [...(state.data?.tasks || [])].sort((a, b) => (a.order || 999) - (b.order || 999));
  sel.innerHTML = '<option value="">— Hors tâche spécifique —</option>' +
    tasks.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title.slice(0, 68))}</option>`).join("");
  if (prev) sel.value = prev;
}

function renderHeaderAndKPIs() {
  const m = state.data.meta;
  $("page-title").textContent = m.title || "Suivi doctoral";
  $("meta-ref").textContent = `Aujourd'hui : ${fmtDate(todayIso())}`;

  const totalDays = Math.max(1, (parseIsoDate(m.end_date) - parseIsoDate(m.start_date)) / 86400000);
  const elapsedDays = Math.max(0, (parseIsoDate(todayIso()) - parseIsoDate(m.start_date)) / 86400000);
  const dur = Number(m.duration_months || 36);
  const monthsElapsed = Math.min(dur, elapsedDays / 30.4375);
  const pctTime = Math.min(100, Math.max(0, (elapsedDays / totalDays) * 100));

  $("time-label").textContent = `Mois ${monthsElapsed.toFixed(1).replace(".", ",")} / ${dur}`;
  $("time-pct").textContent = `${pctTime.toFixed(1).replace(".", ",")} %`;
  $("time-bar").style.width = `${pctTime}%`;
  $("date-start").textContent = `Début : ${fmtDate(m.start_date)}`;
  $("date-end").textContent = `Fin prévue : ${fmtDate(m.end_date)}`;

  const allTasks = state.data.tasks || [];
  $("empty-seed-banner").hidden = !(state.mode === "firebase" && allTasks.length === 0);

  $("sc-all").textContent = allTasks.length;
  $("sc-doc").textContent = allTasks.filter((t) => t.owner === "Doctorante").length;
  $("sc-enc").textContent = allTasks.filter((t) => t.owner === "Encadrant").length;

  const sTasks = scopedTasks();
  const doneCount = sTasks.filter((t) => t.kanban_col === "done" || t.status === "Terminé").length;
  const pctDone = sTasks.length ? Math.round((doneCount / sTasks.length) * 100) : 0;
  const overdue = sTasks.filter((t) => taskAlert(t) === "EN RETARD").length;
  const blocked = sTasks.filter((t) => taskAlert(t) === "BLOQUÉ").length;
  const imminent = sTasks.filter((t) => taskAlert(t) === "Imminent").length;

  let stTotal = 0;
  let stDone = 0;
  sTasks.forEach((t) => {
    const c = subtaskCounts(t);
    stTotal += c.total;
    stDone += c.done;
  });

  const logs = state.data.time_logs || [];
  const wStart = weekStartIso();
  const hoursWeek = logs.filter((l) => (l.date || "") >= wStart).reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const hoursAll = logs.reduce((s, l) => s + (Number(l.hours) || 0), 0);

  const pubs = state.data.publications || [];
  const pubDoc = pubs.filter((p) => p.first_author === "Doctorante");
  const pubEnc = pubs.filter((p) => p.first_author === "Encadrant");
  const pubShown = state.scope === "Doctorante" ? pubDoc : (state.scope === "Encadrant" ? pubEnc : pubs);
  const pubSubPlus = pubShown.filter((p) => SUBMITTED_PLUS.has(p.status)).length;

  const risks = state.data.risks || [];
  const critHighOpen = risks.filter((r) => (r.prob * r.impact) >= 8 && r.status !== "Clos").length;
  const patents = state.data.patents || [];
  const patFiled = patents.filter((b) => PATENT_FILED.has(b.status)).length;

  const pubMap = Object.fromEntries(pubs.map((p) => [p.id, p.real_date || p.planned_date]));
  const patAlerts = patents.filter((b) => {
    if (b.status === "Abandonné" || b.status === "Délivré") return false;
    const effDep = b.real_date || b.planned_date;
    const effSub = pubMap[b.linked_pub];
    return effDep && effSub && diffDays(effSub, effDep) <= 0;
  }).length;

  $("tb-kanban").textContent = sTasks.length;
  $("tb-deliv").textContent = sTasks.length;
  $("tb-hours").textContent = fmtHours(hoursAll);
  $("tb-pubs").textContent = pubs.length + (state.data.communications || []).length;
  $("tb-risks").textContent = critHighOpen;

  $("kpi-grid").innerHTML = [
    `<div class="kpi"><div class="kpi-label">Avancement</div><div class="kpi-value accent">${pctDone} %</div><div class="kpi-sub">${doneCount}/${sTasks.length} tâches · ${stDone}/${stTotal} sous-tâches</div></div>`,
    `<div class="kpi"><div class="kpi-label">En retard / Bloqués</div><div class="kpi-value ${(overdue + blocked) > 0 ? "danger" : "ok"}">${overdue + blocked}</div><div class="kpi-sub">${overdue} retard(s) · ${blocked} bloqué(s) · ${imminent} imm.</div></div>`,
    `<div class="kpi"><div class="kpi-label">Pointage semaine</div><div class="kpi-value">${fmtHours(hoursWeek)}</div><div class="kpi-sub">Total cumulé : ${fmtHours(hoursAll)} (${logs.length} entrées)</div></div>`,
    `<div class="kpi"><div class="kpi-label">Publications</div><div class="kpi-value">${pubSubPlus} / ${pubShown.length}</div><div class="kpi-sub">Soumises, révision, acceptées ou publiées</div></div>`,
    `<div class="kpi"><div class="kpi-label">Brevets &amp; Risques</div><div class="kpi-value ${(patAlerts > 0 || critHighOpen > 0) ? "danger" : "ok"}">${critHighOpen} <span style="font-size:12px;font-weight:500;color:var(--text-soft)">risq.</span></div><div class="kpi-sub">Brevets : ${patFiled}/${patents.length} · Alertes PI : ${patAlerts}</div></div>`,
  ].join("");
}

function renderKanban() {
  const q = ($("k-search").value || "").trim().toLowerCase();
  const axe = $("k-axe").value;
  const sem = state.kanbanSem;
  const hMap = hoursMapByTask();

  const tasks = scopedTasks().filter((t) => {
    if (sem !== "ALL" && t.semester !== sem) return false;
    if (axe && t.axe !== axe) return false;
    if (q) {
      const hay = `${t.id} ${t.title} ${t.axe} ${t.owner} ${t.comment || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => (a.order || 999) - (b.order || 999));

  const board = $("kanban-board");
  board.innerHTML = KANBAN_COLS.map((col) => {
    const colTasks = tasks.filter((t) => (t.kanban_col || "todo") === col.key);
    const cardsHtml = colTasks.length
      ? colTasks.map((t) => {
          const al = taskAlert(t);
          const dl = taskEffectiveDate(t) && col.key !== "done" ? diffDays(taskEffectiveDate(t)) : null;
          const st = subtaskCounts(t);
          const logged = hMap[t.id] || 0;
          const pct = Number(t.progress_pct || 0);
          const badgeHtml = al === "EN RETARD" || al === "BLOQUÉ" || al === "Imminent"
            ? `<span class="badge ${alertBadgeClass(al)}">${esc(al === "EN RETARD" ? fmtDaysLeft(dl) : al)}</span>`
            : (dl != null && col.key !== "done" ? `<span class="k-chip">${fmtDaysLeft(dl)}</span>` : "");

          const moveOpts = KANBAN_COLS.map((c) =>
            `<option value="${c.key}"${c.key === col.key ? " selected" : ""}>${esc(c.label)}</option>`
          ).join("");

          return `<article class="k-card" draggable="true" data-task-id="${esc(t.id)}">
            <div class="k-card-top">
              <div class="k-id-wrap">
                <span class="prio-dot ${esc(t.priority || "medium")}" title="Priorité ${esc(t.priority || "medium")}"></span>
                <span class="k-id">${esc(t.id)}</span>
                <span class="badge neutral">${esc(t.axe || "—")}</span>
              </div>
              ${badgeHtml}
            </div>
            <div class="k-title">${esc(t.title)}</div>
            <div class="k-prog">
              <div class="mini-track"><div class="mini-fill" style="width:${pct}%"></div></div>
              <span class="k-prog-txt">${pct}%</span>
            </div>
            <div class="k-card-foot">
              <div class="k-chips">
                ${ownerBadge(t.owner)}
                ${st.total ? `<span class="k-chip" title="Sous-tâches">☑ ${st.done}/${st.total}</span>` : ""}
                ${logged > 0 ? `<span class="k-chip" title="Heures pointées">⏱ ${fmtHours(logged)}</span>` : ""}
              </div>
              <select class="k-move-sel" data-move-id="${esc(t.id)}" aria-label="Déplacer la tâche">${moveOpts}</select>
            </div>
          </article>`;
        }).join("")
      : '<div class="k-empty">Aucune tâche</div>';

    return `<div class="k-col" data-col="${col.key}">
      <div class="k-col-head">
        <span class="k-col-title"><span class="k-col-dot ${col.key}"></span>${esc(col.label)}</span>
        <span class="k-col-right">
          <span class="k-col-count">${colTasks.length}</span>
          <button type="button" class="k-add-btn" data-add-col="${col.key}" title="Ajouter dans ${esc(col.label)}">+</button>
        </span>
      </div>
      <div class="k-list">${cardsHtml}</div>
    </div>`;
  }).join("");

  // Bind card click, drag & drop, and quick move select
  board.querySelectorAll(".k-add-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openNewTaskDrawer(btn.dataset.addCol);
    });
  });

  board.querySelectorAll(".k-move-sel").forEach((sel) => {
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", async (e) => {
      e.stopPropagation();
      await moveTaskToCol(sel.dataset.moveId, sel.value);
    });
  });

  board.querySelectorAll(".k-card").forEach((card) => {
    const id = card.dataset.taskId;
    card.addEventListener("click", () => openTaskDrawer(id));
    card.addEventListener("dragstart", (e) => {
      state.draggedTaskId = id;
      card.classList.add("dragging");
      try { e.dataTransfer.setData("text/plain", id); } catch (_err) {}
    });
    card.addEventListener("dragend", () => {
      state.draggedTaskId = null;
      card.classList.remove("dragging");
      board.querySelectorAll(".k-col").forEach((c) => c.classList.remove("drag-over"));
    });
  });

  board.querySelectorAll(".k-col").forEach((colEl) => {
    colEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      colEl.classList.add("drag-over");
    });
    colEl.addEventListener("dragleave", () => colEl.classList.remove("drag-over"));
    colEl.addEventListener("drop", async (e) => {
      e.preventDefault();
      colEl.classList.remove("drag-over");
      const id = state.draggedTaskId || e.dataTransfer?.getData("text/plain");
      if (id) await moveTaskToCol(id, colEl.dataset.col);
    });
  });
}

async function moveTaskToCol(taskId, targetCol) {
  const t = (state.data.tasks || []).find((x) => x.id === taskId);
  if (!t || (t.kanban_col || "todo") === targetCol) return;
  const updated = {
    ...t,
    kanban_col: targetCol,
    status: KANBAN_TO_STATUS[targetCol] || "À faire",
    progress_pct: targetCol === "done" ? 100 : (targetCol === "todo" && t.progress_pct === 100 ? 0 : t.progress_pct),
    done_date: targetCol === "done" ? todayIso() : null,
  };
  try {
    await state.store.saveTask(updated);
    showToast(`${t.id} → ${KANBAN_TO_STATUS[targetCol]}`);
  } catch (err) {
    showToast("Échec du déplacement : " + err.message, true);
  }
}

function renderPointage() {
  populatePointageTaskOptions();
  if (!$("pt-date").value) $("pt-date").value = todayIso();

  const logs = [...(state.data.time_logs || [])].sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.created_at || "").localeCompare(a.created_at || ""));
  const wStart = weekStartIso();
  const mStart = monthStartIso();

  const hWeek = logs.filter((l) => (l.date || "") >= wStart).reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const hMonth = logs.filter((l) => (l.date || "") >= mStart).reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const hDoc = logs.filter((l) => l.user_role === "Doctorante").reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const hEnc = logs.filter((l) => l.user_role === "Encadrant").reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const hTotal = hDoc + hEnc;

  $("pt-summary-grid").innerHTML = [
    `<div class="kpi"><div class="kpi-label">Cette semaine</div><div class="kpi-value accent">${fmtHours(hWeek)}</div><div class="kpi-sub">Depuis le ${fmtDate(wStart)}</div></div>`,
    `<div class="kpi"><div class="kpi-label">Ce mois-ci</div><div class="kpi-value">${fmtHours(hMonth)}</div><div class="kpi-sub">Depuis le ${fmtDate(mStart)}</div></div>`,
    `<div class="kpi"><div class="kpi-label">Doctorante</div><div class="kpi-value" style="color:var(--doc-color)">${fmtHours(hDoc)}</div><div class="kpi-sub">${hTotal ? Math.round((hDoc / hTotal) * 100) : 0} % du total</div></div>`,
    `<div class="kpi"><div class="kpi-label">Encadrant</div><div class="kpi-value" style="color:var(--enc-color)">${fmtHours(hEnc)}</div><div class="kpi-sub">${hTotal ? Math.round((hEnc / hTotal) * 100) : 0} % du total</div></div>`,
  ].join("");

  // Bars by axis
  const axesLabels = state.data.meta.axes_labels || {};
  const byAxe = {};
  const byCat = {};
  logs.forEach((l) => {
    const a = l.axe || "Transversal";
    byAxe[a] = (byAxe[a] || 0) + (Number(l.hours) || 0);
    const c = l.category || "Autre";
    byCat[c] = (byCat[c] || 0) + (Number(l.hours) || 0);
  });

  $("pt-axe-total").textContent = fmtHours(hTotal);
  const axeEntries = Object.entries(byAxe).sort((a, b) => b[1] - a[1]);
  $("pt-axe-bars").innerHTML = axeEntries.length
    ? axeEntries.map(([code, hrs]) => {
        const pct = hTotal ? Math.round((hrs / hTotal) * 100) : 0;
        const name = axesLabels[code] ? `${code} · ${axesLabels[code]}` : code;
        return `<div class="bar-row"><div class="bar-meta"><span class="bar-name">${esc(name)}</span><span class="bar-stat">${fmtHours(hrs)} (${pct}%)</span></div><div class="bar-track"><div class="bar-fill accent" style="width:${pct}%"></div></div></div>`;
      }).join("")
    : '<div class="empty-state">Aucun pointage enregistré.</div>';

  const catEntries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  $("pt-cat-count").textContent = `${catEntries.length} catégorie(s)`;
  $("pt-cat-bars").innerHTML = catEntries.length
    ? catEntries.map(([cat, hrs]) => {
        const pct = hTotal ? Math.round((hrs / hTotal) * 100) : 0;
        return `<div class="bar-row"><div class="bar-meta"><span class="bar-name">${esc(cat)}</span><span class="bar-stat">${fmtHours(hrs)} (${pct}%)</span></div><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div></div>`;
      }).join("")
    : '<div class="empty-state">Aucune donnée.</div>';

  // Filtered history
  const fRole = $("pt-filter-role").value;
  const fPer = $("pt-filter-period").value;
  const fCat = $("pt-filter-cat").value;
  const filtered = logs.filter((l) => {
    if (fRole && l.user_role !== fRole) return false;
    if (fPer === "week" && (l.date || "") < wStart) return false;
    if (fPer === "month" && (l.date || "") < mStart) return false;
    if (fCat && l.category !== fCat) return false;
    return true;
  });

  $("pt-log-count").textContent = `${filtered.length} entrée(s) · ${fmtHours(filtered.reduce((s, l) => s + (Number(l.hours) || 0), 0))}`;
  if (!filtered.length) {
    $("pt-log-container").innerHTML = '<div class="empty-state">Aucun pointage pour ces filtres.</div>';
    return;
  }

  const tbody = filtered.map((l) => `<tr>
    <td class="mono">${fmtDate(l.date)}</td>
    <td>${ownerBadge(l.user_role)}</td>
    <td>${l.task_id ? `<span class="badge neutral mono">${esc(l.task_id)}</span>` : '<span class="muted">Général</span>'}</td>
    <td><span class="badge info">${esc(l.category || "—")}</span></td>
    <td>${esc(l.note || "—")}</td>
    <td class="mono"><strong>${fmtHours(l.hours)}</strong></td>
    <td><button type="button" class="st-del" data-del-log="${esc(l.id)}" title="Supprimer">✕</button></td>
  </tr>`).join("");

  const mcards = filtered.map((l) => `<div class="m-card">
    <div class="prio-top">
      <span class="prio-id">${fmtDate(l.date)}${l.task_id ? " · " + esc(l.task_id) : ""}</span>
      <span class="rl-hours">${fmtHours(l.hours)}</span>
    </div>
    <div class="prio-title">${esc(l.note || "—")}</div>
    <div class="prio-meta">
      ${ownerBadge(l.user_role)}
      <span class="badge info">${esc(l.category || "—")}</span>
      <button type="button" class="st-del" data-del-log="${esc(l.id)}" style="margin-left:auto" title="Supprimer">Supprimer</button>
    </div>
  </div>`).join("");

  $("pt-log-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Personne</th><th>Tâche</th><th>Catégorie</th><th>Travaux réalisés</th><th>Durée</th><th></th></tr></thead><tbody>${tbody}</tbody></table></div>` +
    `<div class="mobile-cards">${mcards}</div>`;

  $("pt-log-container").querySelectorAll("[data-del-log]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Supprimer cette entrée de pointage ?")) return;
      try {
        await state.store.deleteTimeLog(btn.dataset.delLog);
        showToast("Pointage supprimé.");
      } catch (err) {
        showToast("Erreur : " + err.message, true);
      }
    });
  });
}

function renderOverview() {
  const items = scopedTasks();
  const urgent = items
    .filter((t) => ["EN RETARD", "Imminent", "BLOQUÉ"].includes(taskAlert(t)))
    .sort((a, b) => (taskEffectiveDate(a) || "9999").localeCompare(taskEffectiveDate(b) || "9999"));

  $("priority-count").textContent = `${urgent.length} élément(s)`;
  $("priority-list").innerHTML = urgent.length
    ? urgent.slice(0, 8).map((t) => {
        const al = taskAlert(t);
        const dl = taskEffectiveDate(t) ? diffDays(taskEffectiveDate(t)) : null;
        return `<div class="priority-item ${al === "Imminent" ? "imminent" : ""}" data-open-task="${esc(t.id)}">
          <div class="prio-top">
            <span class="prio-id">${esc(t.id)} · ${esc(t.axe || "—")}</span>
            <span class="badge ${alertBadgeClass(al)}">${esc(al)}${dl != null ? ` (${fmtDaysLeft(dl)})` : ""}</span>
          </div>
          <div class="prio-title">${esc(t.title)}</div>
          <div class="prio-meta">${ownerBadge(t.owner)}<span>Éch. ${fmtDate(taskEffectiveDate(t))}</span><span>${t.progress_pct || 0} %</span></div>
        </div>`;
      }).join("")
    : '<div class="empty-state">Aucune tâche en retard, bloquée ou imminente.</div>';

  $("priority-list").querySelectorAll("[data-open-task]").forEach((el) => {
    el.addEventListener("click", () => openTaskDrawer(el.dataset.openTask));
  });

  // Semesters
  const pubs = state.data.publications || [];
  $("semester-bars").innerHTML = SEMESTERS.filter((s) => s !== "ALL").map((sem) => {
    const sub = items.filter((t) => t.semester === sem);
    const pDoc = pubs.filter((p) => p.first_author === "Doctorante" && p.semester === sem).length;
    const pEnc = pubs.filter((p) => p.first_author === "Encadrant" && p.semester === sem).length;
    if (sem === "Post-thèse" && !sub.length && !pDoc && !pEnc) return "";
    const done = sub.filter((t) => t.kanban_col === "done").length;
    const ovd = sub.filter((t) => taskAlert(t) === "EN RETARD").length;
    const pct = sub.length ? Math.round((done / sub.length) * 100) : 0;
    const pTag = (pDoc || pEnc) ? ` · Art. ${pDoc}D/${pEnc}E` : "";
    return `<div class="bar-row">
      <div class="bar-meta"><span class="bar-name">${esc(sem)}</span><span class="bar-stat">${done}/${sub.length}${ovd ? ` · <span style="color:var(--danger)">${ovd} ret.</span>` : ""}${esc(pTag)}</span></div>
      <div class="bar-track"><div class="bar-fill ${ovd > 0 && pct === 0 ? "overdue" : ""}" style="width:${pct > 0 ? pct : (ovd > 0 ? 100 : 0)}%;opacity:${pct > 0 ? 1 : (ovd > 0 ? 0.25 : 0)}"></div></div>
    </div>`;
  }).join("");

  // Axes
  $("axis-scope-label").textContent = state.scope === "all" ? "Global" : state.scope;
  const axes = state.data.meta.axes_labels || {};
  const axisHtml = Object.keys(axes).map((code) => {
    const sub = items.filter((t) => t.axe === code);
    if (!sub.length) return "";
    const done = sub.filter((t) => t.kanban_col === "done").length;
    const pct = Math.round((done / sub.length) * 100);
    return `<div class="bar-row">
      <div class="bar-meta"><span class="bar-name">${esc(code)} · ${esc(axes[code])}</span><span class="bar-stat">${done}/${sub.length} (${pct}%)</span></div>
      <div class="bar-track"><div class="bar-fill accent" style="width:${pct}%"></div></div>
    </div>`;
  }).join("");
  $("axis-bars").innerHTML = axisHtml || '<div class="empty-state">Aucun axe pour ce périmètre.</div>';

  // Recent time logs
  const recent = [...(state.data.time_logs || [])]
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 5);
  $("overview-recent-logs").innerHTML = recent.length
    ? recent.map((l) => `<div class="recent-log-row">
        <div class="rl-left"><span class="mono muted">${fmtDate(l.date)}</span>${ownerBadge(l.user_role)}${l.task_id ? `<span class="badge neutral mono">${esc(l.task_id)}</span>` : ""}<span class="rl-note">${esc(l.note)}</span></div>
        <span class="rl-hours">${fmtHours(l.hours)}</span>
      </div>`).join("")
    : '<div class="empty-state">Aucun pointage récent. Utilisez l\'onglet Pointage pour enregistrer vos heures.</div>';
}

function renderDeliverables() {
  const q = ($("f-search").value || "").trim().toLowerCase();
  const sem = $("f-semester").value;
  const axe = $("f-axe").value;
  const al = $("f-alert").value;
  const hMap = hoursMapByTask();

  const rows = scopedTasks().filter((t) => {
    const alertVal = taskAlert(t);
    if (sem && t.semester !== sem) return false;
    if (axe && t.axe !== axe) return false;
    if (al === "URGENT" && !["EN RETARD", "Imminent", "BLOQUÉ"].includes(alertVal)) return false;
    if (al && al !== "URGENT" && alertVal !== al) return false;
    if (q) {
      const hay = `${t.id} ${t.title} ${t.axe} ${t.owner} ${t.comment || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a, b) => (a.order || 999) - (b.order || 999));

  $("deliv-count").textContent = `${rows.length} tâche(s) affichée(s)`;
  if (!rows.length) {
    $("deliv-container").innerHTML = '<div class="empty-state">Aucune tâche ne correspond aux filtres.</div>';
    return;
  }

  const tbody = rows.map((t) => {
    const al = taskAlert(t);
    const st = subtaskCounts(t);
    const pct = Number(t.progress_pct || 0);
    return `<tr class="clickable" data-open-task="${esc(t.id)}">
      <td class="mono"><strong>${esc(t.id)}</strong></td>
      <td><span class="badge neutral">${esc(t.axe || "—")}</span></td>
      <td><div>${esc(t.title)}</div><div class="muted" style="font-size:10.8px">${st.total ? `Sous-tâches : ${st.done}/${st.total}` : ""}${hMap[t.id] ? ` · ${fmtHours(hMap[t.id])}` : ""}</div></td>
      <td>${ownerBadge(t.owner)}</td>
      <td class="mono">${esc(t.semester)}</td>
      <td class="mono">${fmtDate(taskEffectiveDate(t))}</td>
      <td><div class="mini-prog"><div class="mini-track"><div class="mini-fill" style="width:${pct}%"></div></div><span class="mono" style="font-size:11px">${pct}%</span></div><div class="muted" style="font-size:10px">${esc(KANBAN_TO_STATUS[t.kanban_col] || t.status)}</div></td>
      <td><span class="badge ${alertBadgeClass(al)}">${esc(al)}</span></td>
    </tr>`;
  }).join("");

  const mcards = rows.map((t) => {
    const al = taskAlert(t);
    const st = subtaskCounts(t);
    return `<div class="m-card clickable" data-open-task="${esc(t.id)}">
      <div class="prio-top"><span class="prio-id">${esc(t.id)} · ${esc(t.axe || "—")} · ${esc(t.semester)}</span><span class="badge ${alertBadgeClass(al)}">${esc(al)}</span></div>
      <div class="prio-title">${esc(t.title)}</div>
      <div class="prio-meta">${ownerBadge(t.owner)}<span>Éch. ${fmtDate(taskEffectiveDate(t))}</span><span>${t.progress_pct || 0} %</span>${st.total ? `<span>☑ ${st.done}/${st.total}</span>` : ""}</div>
    </div>`;
  }).join("");

  $("deliv-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>Axe</th><th>Intitulé</th><th>Resp.</th><th>Sem.</th><th>Échéance</th><th>Avancement</th><th>Alerte</th></tr></thead><tbody>${tbody}</tbody></table></div>` +
    `<div class="mobile-cards">${mcards}</div>`;

  $("deliv-container").querySelectorAll("[data-open-task]").forEach((el) => {
    el.addEventListener("click", () => openTaskDrawer(el.dataset.openTask));
  });
}

function renderPublications() {
  const pubs = state.data.publications || [];
  $("pub-pipeline").innerHTML = PUB_STATUSES.map((st) => {
    const d = pubs.filter((p) => p.first_author === "Doctorante" && p.status === st).length;
    const e = pubs.filter((p) => p.first_author === "Encadrant" && p.status === st).length;
    return `<div class="pipe-col"><div class="pipe-label">${esc(st)}</div><div class="pipe-nums"><span class="d">${d}</span><span class="e">${e}</span></div><div class="pipe-sub">Doc / Enc</div></div>`;
  }).join("");

  const filteredPubs = pubs
    .filter((p) => state.scope === "all" || p.first_author === state.scope)
    .sort((a, b) => (a.month || 999) - (b.month || 999) || a.id.localeCompare(b.id));
  $("pub-count").textContent = `${filteredPubs.length} article(s)`;

  const ptbody = filteredPubs.map((p) => {
    const eff = p.real_date || p.planned_date;
    return `<tr>
      <td class="mono"><strong>${esc(p.id)}</strong></td>
      <td>${ownerBadge(p.first_author)}</td>
      <td><div><strong>${esc(p.title)}</strong></div><div class="muted">${esc(p.venues || "")}</div></td>
      <td class="mono">${esc(p.semester || "—")}<div class="muted">${fmtDate(eff)}</div></td>
      <td>${makeSelectHtml(PUB_STATUSES, p.status, "input input-xs", `data-pub-status="${esc(p.id)}"`)}</td>
      <td><button type="button" class="btn btn-xs" data-edit-pub="${esc(p.id)}">Détails</button></td>
    </tr>`;
  }).join("");

  const pmcards = filteredPubs.map((p) => `<div class="m-card">
    <div class="prio-top"><span class="prio-id">${esc(p.id)} · ${esc(p.semester || "—")}</span><button type="button" class="btn btn-xs" data-edit-pub="${esc(p.id)}">Détails</button></div>
    <div class="prio-title">${esc(p.title)}</div>
    <div class="muted">${esc(p.venues || "")}</div>
    <div class="prio-meta">${ownerBadge(p.first_author)}${makeSelectHtml(PUB_STATUSES, p.status, "input input-xs", `style="width:auto" data-pub-status="${esc(p.id)}"`)}</div>
  </div>`).join("");

  $("pub-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>1er auteur</th><th>Titre &amp; revues cibles</th><th>Cible</th><th>Statut</th><th></th></tr></thead><tbody>${ptbody}</tbody></table></div>` +
    `<div class="mobile-cards">${pmcards}</div>`;

  $("pub-container").querySelectorAll("[data-pub-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const p = pubs.find((x) => x.id === sel.dataset.pubStatus);
      if (!p) return;
      await state.store.saveEntity("publications", { ...p, status: sel.value });
      showToast(`${p.id} → ${sel.value}`);
    });
  });

  $("pub-container").querySelectorAll("[data-edit-pub]").forEach((btn) => {
    btn.addEventListener("click", () => openPubModal(btn.dataset.editPub));
  });

  // Communications
  const comms = (state.data.communications || [])
    .filter((c) => state.scope === "all" || c.first_author === state.scope)
    .sort((a, b) => (a.month || 999) - (b.month || 999));
  $("comm-count").textContent = `${comms.length} communication(s)`;

  const ctbody = comms.map((c) => `<tr>
    <td class="mono"><strong>${esc(c.id)}</strong></td>
    <td>${ownerBadge(c.first_author)}</td>
    <td><div>${esc(c.title)}</div><div class="muted">${esc(c.event || "")}</div></td>
    <td><span class="badge neutral">${esc(c.type || "—")}</span></td>
    <td class="mono">${fmtDate(c.cfp_date || c.indicative_date)}</td>
    <td>${makeSelectHtml(COMM_STATUSES, c.status, "input input-xs", `data-comm-status="${esc(c.id)}"`)}</td>
  </tr>`).join("");

  const cmcards = comms.map((c) => `<div class="m-card">
    <div class="prio-top"><span class="prio-id">${esc(c.id)} · ${esc(c.type || "—")}</span><span class="mono muted">${fmtDate(c.cfp_date || c.indicative_date)}</span></div>
    <div class="prio-title">${esc(c.title)}</div>
    <div class="muted">${esc(c.event || "")}</div>
    <div class="prio-meta">${ownerBadge(c.first_author)}${makeSelectHtml(COMM_STATUSES, c.status, "input input-xs", `style="width:auto" data-comm-status="${esc(c.id)}"`)}</div>
  </div>`).join("");

  $("comm-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>1er auteur</th><th>Communication &amp; événement</th><th>Type</th><th>Échéance</th><th>Statut</th></tr></thead><tbody>${ctbody}</tbody></table></div>` +
    `<div class="mobile-cards">${cmcards}</div>`;

  $("comm-container").querySelectorAll("[data-comm-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const c = (state.data.communications || []).find((x) => x.id === sel.dataset.commStatus);
      if (!c) return;
      await state.store.saveEntity("communications", { ...c, status: sel.value });
      showToast(`${c.id} → ${sel.value}`);
    });
  });
}

function renderIPAndRisks() {
  const pubMap = Object.fromEntries((state.data.publications || []).map((p) => [p.id, p.real_date || p.planned_date]));
  const patents = state.data.patents || [];
  $("patent-grid").innerHTML = patents.length
    ? patents.map((b) => {
        const effDep = b.real_date || b.planned_date;
        const effSub = pubMap[b.linked_pub] || null;
        const margin = (effDep && effSub) ? diffDays(effSub, effDep) : null;
        const mCls = margin == null ? "neutral" : (margin <= 0 ? "danger" : (margin < 60 ? "warn" : "ok"));
        const mColor = mCls === "danger" ? "var(--danger)" : (mCls === "warn" ? "var(--warn)" : "var(--ok)");
        const mPct = margin == null ? 0 : Math.min(100, Math.max(0, (margin / 120) * 100));
        const pctDue = effDep ? addMonthsIso(effDep, 12) : null;
        return `<div class="entity-card">
          <div class="entity-top">
            <span class="entity-id">${esc(b.id)} · lié à ${esc(b.linked_pub || "—")}</span>
            ${makeSelectHtml(PATENT_STATUSES, b.status, "input input-xs", `style="width:auto" data-pat-status="${esc(b.id)}"`)}
          </div>
          <div class="entity-title">${esc(b.title)}</div>
          <div class="entity-desc">${esc(b.notes || b.protection || "")}</div>
          <div class="ip-gauge">
            <div class="ip-gauge-head"><span>Marge PI avant soumission</span><span class="mono" style="color:${mColor}">${margin != null ? `${margin} j` : "—"}</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${mPct}%;background:${mColor}"></div></div>
          </div>
          <div class="entity-meta">
            <span><strong>Dépôt :</strong> ${fmtDate(effDep)}</span>
            <span><strong>Soum. liée :</strong> ${fmtDate(effSub)}</span>
            <span><strong>PCT :</strong> ${fmtDate(pctDue)}</span>
          </div>
        </div>`;
      }).join("")
    : '<div class="empty-state">Aucun brevet enregistré.</div>';

  $("patent-grid").querySelectorAll("[data-pat-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const b = patents.find((x) => x.id === sel.dataset.patStatus);
      if (!b) return;
      await state.store.saveEntity("patents", { ...b, status: sel.value });
      showToast(`${b.id} → ${sel.value}`);
    });
  });

  // Startups
  const startups = state.data.startups || [];
  $("startup-grid").innerHTML = startups.length
    ? startups.map((s) => {
        const rev = (s.hyp_clients != null && s.hyp_arpu_mad != null)
          ? (Number(s.hyp_clients) * Number(s.hyp_arpu_mad)).toLocaleString("fr-FR") + " MAD/an"
          : "À estimer";
        return `<div class="entity-card">
          <div class="entity-top">
            <span class="entity-id">${esc(s.id)} · ${esc(s.priority || "—")}</span>
            ${makeSelectHtml(STARTUP_STAGES, s.stage, "input input-xs", `style="width:auto" data-st-stage="${esc(s.id)}"`)}
          </div>
          <div class="entity-title">${esc(s.title)}</div>
          <div class="entity-desc"><strong>Besoin :</strong> ${esc(s.need || "—")}</div>
          <div class="entity-desc"><strong>Jalon (${fmtDate(s.milestone_date)}) :</strong> ${esc(s.milestone || "—")}</div>
          <div class="entity-meta">
            <span><strong>Clients :</strong> ${esc(s.clients || "—")}</span>
            <span><strong>Potentiel :</strong> ${esc(rev)}</span>
          </div>
        </div>`;
      }).join("")
    : '<div class="empty-state">Aucune idée startup enregistrée.</div>';

  $("startup-grid").querySelectorAll("[data-st-stage]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const s = startups.find((x) => x.id === sel.dataset.stStage);
      if (!s) return;
      await state.store.saveEntity("startups", { ...s, stage: sel.value });
      showToast(`${s.id} → ${sel.value}`);
    });
  });

  // Risk matrix
  const risks = state.data.risks || [];
  const counts = {};
  risks.forEach((rk) => {
    const key = `${rk.prob}-${rk.impact}`;
    counts[key] = (counts[key] || 0) + 1;
  });

  const grid = [];
  for (let p = 5; p >= 1; p--) {
    grid.push(`<div class="rm-axis">P${p}</div>`);
    for (let imp = 1; imp <= 5; imp++) {
      const score = p * imp;
      const cls = score >= 15 ? "crit" : (score >= 8 ? "high" : (score >= 4 ? "mod" : "low"));
      const key = `${p}-${imp}`;
      const sel = state.riskCell === key ? " selected" : "";
      grid.push(`<button type="button" class="rm-cell ${cls}${sel}" data-cell="${key}" title="P${p} × I${imp} = ${score}">${counts[key] || ""}</button>`);
    }
  }
  grid.push("<div></div>");
  for (let i = 1; i <= 5; i++) grid.push(`<div class="rm-axis">I${i}</div>`);
  $("risk-matrix").innerHTML = grid.join("");
  $("risk-clear").hidden = !state.riskCell;

  $("risk-matrix").querySelectorAll(".rm-cell").forEach((el) => {
    el.addEventListener("click", () => {
      state.riskCell = state.riskCell === el.dataset.cell ? null : el.dataset.cell;
      renderIPAndRisks();
    });
  });

  const fRisks = risks
    .filter((rk) => !state.riskCell || `${rk.prob}-${rk.impact}` === state.riskCell)
    .sort((a, b) => (b.prob * b.impact) - (a.prob * a.impact));
  $("risk-count").textContent = `${fRisks.length} / ${risks.length} risque(s)`;

  const rtbody = fRisks.map((rk) => {
    const score = (Number(rk.prob) || 0) * (Number(rk.impact) || 0);
    const lvl = riskLevel(score);
    const lcls = lvl === "Critique" ? "danger" : (lvl === "Élevé" ? "warn" : (lvl === "Modéré" ? "info" : "ok"));
    return `<tr>
      <td class="mono"><strong>${esc(rk.id)}</strong></td>
      <td><div><strong>${esc(rk.title)}</strong></div><div class="muted">${esc(rk.mitigation || "")}</div></td>
      <td class="mono">${score} (${rk.prob}×${rk.impact})</td>
      <td><span class="badge ${lcls}">${esc(lvl)}</span></td>
      <td>${makeSelectHtml(RISK_STATUSES, rk.status, "input input-xs", `data-rk-status="${esc(rk.id)}"`)}</td>
    </tr>`;
  }).join("");

  const rmcards = fRisks.map((rk) => {
    const score = (Number(rk.prob) || 0) * (Number(rk.impact) || 0);
    const lvl = riskLevel(score);
    const lcls = lvl === "Critique" ? "danger" : (lvl === "Élevé" ? "warn" : (lvl === "Modéré" ? "info" : "ok"));
    return `<div class="m-card">
      <div class="prio-top"><span class="prio-id">${esc(rk.id)} · Score ${score}</span><span class="badge ${lcls}">${esc(lvl)}</span></div>
      <div class="prio-title">${esc(rk.title)}</div>
      <div class="muted">${esc(rk.mitigation || "")}</div>
      <div class="prio-meta">${makeSelectHtml(RISK_STATUSES, rk.status, "input input-xs", `style="width:auto" data-rk-status="${esc(rk.id)}"`)}</div>
    </div>`;
  }).join("");

  $("risk-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>Risque &amp; atténuation</th><th>Score</th><th>Niveau</th><th>Statut</th></tr></thead><tbody>${rtbody}</tbody></table></div>` +
    `<div class="mobile-cards">${rmcards}</div>`;

  $("risk-container").querySelectorAll("[data-rk-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const rk = risks.find((x) => x.id === sel.dataset.rkStatus);
      if (!rk) return;
      await state.store.saveEntity("risks", { ...rk, status: sel.value });
      showToast(`${rk.id} → ${sel.value}`);
    });
  });

  // Meetings
  const mtgs = [...(state.data.meetings || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  if (!mtgs.length) {
    $("meeting-container").innerHTML = '<div class="empty-state">Aucune réunion enregistrée.</div>';
    return;
  }

  const mtbody = mtgs.map((m) => `<tr>
    <td class="mono">${fmtDate(m.date)}</td>
    <td><span class="badge neutral">${esc(m.type || "—")}</span></td>
    <td><strong>${esc(m.topic || "—")}</strong>${m.is_example ? ' <span class="badge warn">Exemple</span>' : ""}<div class="muted">${esc(m.decisions || "")}</div></td>
    <td>${esc(m.actions || "—")}</td>
    <td>${makeSelectHtml(MEETING_STATUSES, m.action_status || "À faire", "input input-xs", `data-mtg-status="${esc(m.id)}"`)}</td>
    <td><button type="button" class="st-del" data-del-mtg="${esc(m.id)}" title="Supprimer">✕</button></td>
  </tr>`).join("");

  const mmcards = mtgs.map((m) => `<div class="m-card">
    <div class="prio-top"><span class="prio-id">${fmtDate(m.date)} · ${esc(m.type || "—")}</span><button type="button" class="st-del" data-del-mtg="${esc(m.id)}">✕</button></div>
    <div class="prio-title">${esc(m.topic || "—")}</div>
    ${m.actions ? `<div class="muted">Action : ${esc(m.actions)}</div>` : ""}
    <div class="prio-meta">${makeSelectHtml(MEETING_STATUSES, m.action_status || "À faire", "input input-xs", `style="width:auto" data-mtg-status="${esc(m.id)}"`)}</div>
  </div>`).join("");

  $("meeting-container").innerHTML =
    `<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Type</th><th>Points &amp; décisions</th><th>Actions</th><th>Statut</th><th></th></tr></thead><tbody>${mtbody}</tbody></table></div>` +
    `<div class="mobile-cards">${mmcards}</div>`;

  $("meeting-container").querySelectorAll("[data-mtg-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const m = mtgs.find((x) => x.id === sel.dataset.mtgStatus);
      if (!m) return;
      await state.store.saveEntity("meetings", { ...m, action_status: sel.value });
      showToast("Statut réunion mis à jour.");
    });
  });

  $("meeting-container").querySelectorAll("[data-del-mtg]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Supprimer ce compte rendu de réunion ?")) return;
      await state.store.deleteEntity("meetings", btn.dataset.delMtg);
      showToast("Réunion supprimée.");
    });
  });
}

function renderAll() {
  if (!state.data) return;
  populateAxeSelects();
  populateSemSelects();
  renderHeaderAndKPIs();
  renderKanban();
  renderPointage();
  renderOverview();
  renderDeliverables();
  renderPublications();
  renderIPAndRisks();
  if (state.activeTaskId && !state.isNewTask && !$("task-drawer").hidden) {
    renderDrawerSubSections();
  }
}

/* ==================== TASK & SUBTASKS DRAWER ==================== */
function openNewTaskDrawer(defaultCol = "todo") {
  state.isNewTask = true;
  state.activeTaskId = null;
  populateAxeSelects();
  $("d-id").textContent = "NOUVELLE";
  $("d-alert-badge").className = "badge info";
  $("d-alert-badge").textContent = "Création";
  $("drawer-title-heading").textContent = "Nouvelle tâche";
  $("t-title").value = "";
  $("t-col").value = defaultCol;
  $("t-owner").value = state.scope === "all" ? (state.user?.role || "Doctorante") : state.scope;
  $("t-semester").value = state.kanbanSem === "ALL" ? "S1" : state.kanbanSem;
  $("t-priority").value = "medium";
  $("t-planned").value = todayIso();
  $("t-revised").value = "";
  $("t-progress").value = 0;
  $("t-progress-val").textContent = "0 %";
  $("t-auto-prog").checked = true;
  $("t-link").value = "";
  $("t-comment").value = "";
  $("btn-delete-task").hidden = true;
  $("section-subtasks").hidden = true;
  $("section-quick-log").hidden = true;
  $("section-comments").hidden = true;

  $("drawer-backdrop").hidden = false;
  $("task-drawer").hidden = false;
  $("t-title").focus();
}

function openTaskDrawer(taskId) {
  const t = (state.data?.tasks || []).find((x) => x.id === taskId);
  if (!t) return;
  state.isNewTask = false;
  state.activeTaskId = taskId;
  populateAxeSelects();

  const al = taskAlert(t);
  $("d-id").textContent = t.id;
  $("d-alert-badge").className = `badge ${alertBadgeClass(al)}`;
  $("d-alert-badge").textContent = al;
  $("drawer-title-heading").textContent = "Éditer la tâche";
  $("t-title").value = t.title || "";
  $("t-col").value = t.kanban_col || "todo";
  $("t-owner").value = t.owner || "Doctorante";
  if (t.axe) $("t-axe").value = t.axe;
  $("t-semester").value = t.semester || "S1";
  $("t-priority").value = t.priority || "medium";
  $("t-planned").value = t.planned_date || "";
  $("t-revised").value = t.revised_date || "";
  $("t-progress").value = Number(t.progress_pct || 0);
  $("t-progress-val").textContent = `${Number(t.progress_pct || 0)} %`;
  $("t-auto-prog").checked = t.auto_progress !== false;
  $("t-link").value = t.link || "";
  $("t-comment").value = t.comment || "";
  $("btn-delete-task").hidden = false;
  $("section-subtasks").hidden = false;
  $("section-quick-log").hidden = false;
  $("section-comments").hidden = false;

  renderDrawerSubSections();
  $("drawer-backdrop").hidden = false;
  $("task-drawer").hidden = false;
}

function renderDrawerSubSections() {
  const t = (state.data?.tasks || []).find((x) => x.id === state.activeTaskId);
  if (!t) return;
  const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
  const done = subs.filter((s) => s.done).length;
  const pct = subs.length ? Math.round((done / subs.length) * 100) : 0;

  $("st-progress-label").textContent = `${done} / ${subs.length}`;
  $("st-progress-bar").style.width = `${pct}%`;

  $("subtask-list").innerHTML = subs.length
    ? subs.map((s) => `<div class="subtask-item${s.done ? " done" : ""}">
        <input type="checkbox" data-toggle-st="${esc(s.id)}" ${s.done ? "checked" : ""} />
        <div class="subtask-main">
          <span class="subtask-title">${esc(s.title)}</span>
          <span class="subtask-meta">${ownerBadge(s.assignee || "Doctorante")}${s.due_date ? `<span>Éch. ${fmtDate(s.due_date)}</span>` : ""}</span>
        </div>
        <button type="button" class="st-del" data-del-st="${esc(s.id)}" title="Supprimer">✕</button>
      </div>`).join("")
    : '<div class="muted" style="padding:4px 0">Aucune sous-tâche pour l\'instant.</div>';

  $("subtask-list").querySelectorAll("[data-toggle-st]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const nextSubs = subs.map((s) => s.id === cb.dataset.toggleSt ? { ...s, done: cb.checked } : s);
      await updateSubtasks(t, nextSubs);
    });
  });

  $("subtask-list").querySelectorAll("[data-del-st]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextSubs = subs.filter((s) => s.id !== btn.dataset.delSt);
      await updateSubtasks(t, nextSubs);
    });
  });

  const logged = (state.data.time_logs || [])
    .filter((l) => l.task_id === t.id)
    .reduce((s, l) => s + (Number(l.hours) || 0), 0);
  $("d-logged-total").textContent = `${fmtHours(logged)} cumulées`;

  const notes = Array.isArray(t.notes_log) ? t.notes_log : [];
  $("d-notes-count").textContent = String(notes.length);
  $("notes-list").innerHTML = notes.length
    ? notes.map((n) => `<div class="note-item">
        <div class="note-meta">${ownerBadge(n.role)}<span>${fmtDateTime(n.created_at)}</span></div>
        <div>${esc(n.text)}</div>
      </div>`).join("")
    : '<div class="muted">Aucun commentaire pour le moment.</div>';
}

async function updateSubtasks(task, nextSubs) {
  let nextPct = Number(task.progress_pct || 0);
  if (task.auto_progress !== false) {
    const done = nextSubs.filter((s) => s.done).length;
    nextPct = nextSubs.length ? Math.round((done / nextSubs.length) * 100) : nextPct;
  }
  $("t-progress").value = nextPct;
  $("t-progress-val").textContent = `${nextPct} %`;
  try {
    await state.store.saveTask({ ...task, subtasks: nextSubs, progress_pct: nextPct });
  } catch (err) {
    showToast("Erreur sous-tâche : " + err.message, true);
  }
}

function closeDrawer() {
  $("task-drawer").hidden = true;
  $("drawer-backdrop").hidden = true;
  state.activeTaskId = null;
  state.isNewTask = false;
}

/* ==================== MODALS (Publication & Meeting) ==================== */
function openModal(title, bodyHtml) {
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = bodyHtml;
  $("modal-backdrop").hidden = false;
  $("modal-box").hidden = false;
}

function closeModal() {
  $("modal-backdrop").hidden = true;
  $("modal-box").hidden = true;
}

function openPubModal(pubId) {
  const p = (state.data.publications || []).find((x) => x.id === pubId);
  if (!p) return;
  openModal(`Article ${p.id}`, `
    <form id="pub-edit-form" style="display:flex;flex-direction:column;gap:10px">
      <div class="field"><label>Titre</label><input id="pe-title" class="input" value="${esc(p.title)}" required /></div>
      <div class="grid-2">
        <div class="field"><label>Statut</label>${makeSelectHtml(PUB_STATUSES, p.status, "input", 'id="pe-status"')}</div>
        <div class="field"><label>Quartile</label><input id="pe-q" class="input" value="${esc(p.quartile || "")}" /></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>Soumission prévue</label><input id="pe-plan" class="input" type="date" value="${esc(p.planned_date || "")}" /></div>
        <div class="field"><label>Soumission réelle</label><input id="pe-real" class="input" type="date" value="${esc(p.real_date || "")}" /></div>
      </div>
      <div class="field"><label>Revues cibles</label><input id="pe-venues" class="input" value="${esc(p.venues || "")}" /></div>
      <div class="field"><label>Lien manuscrit</label><input id="pe-link" class="input" type="url" value="${esc(p.link || "")}" placeholder="https://…" /></div>
      <div class="field"><label>Notes</label><textarea id="pe-notes" class="input textarea" rows="2">${esc(p.notes || "")}</textarea></div>
      <button type="submit" class="btn btn-primary w-full">Enregistrer</button>
    </form>
  `);

  $("pub-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await state.store.saveEntity("publications", {
      ...p,
      title: $("pe-title").value.trim(),
      status: $("pe-status").value,
      quartile: $("pe-q").value.trim(),
      planned_date: $("pe-plan").value || null,
      real_date: $("pe-real").value || null,
      venues: $("pe-venues").value.trim(),
      link: $("pe-link").value.trim(),
      notes: $("pe-notes").value.trim(),
    });
    closeModal();
    showToast(`Article ${p.id} mis à jour.`);
  });
}

function openNewMeetingModal() {
  openModal("Nouveau compte rendu de réunion", `
    <form id="mtg-new-form" style="display:flex;flex-direction:column;gap:10px">
      <div class="grid-2">
        <div class="field"><label>Date</label><input id="mn-date" class="input" type="date" value="${todayIso()}" required /></div>
        <div class="field"><label>Type</label><select id="mn-type" class="input"><option>Suivi mensuel</option><option>Point technique</option><option>Comité de thèse</option><option>Valorisation</option></select></div>
      </div>
      <div class="field"><label>Sujet / points abordés</label><input id="mn-topic" class="input" required /></div>
      <div class="field"><label>Décisions</label><textarea id="mn-dec" class="input textarea" rows="2"></textarea></div>
      <div class="field"><label>Actions à mener</label><textarea id="mn-act" class="input textarea" rows="2"></textarea></div>
      <div class="grid-2">
        <div class="field"><label>Responsable</label><select id="mn-owner" class="input"><option>Doctorante</option><option>Encadrant</option></select></div>
        <div class="field"><label>Échéance action</label><input id="mn-due" class="input" type="date" /></div>
      </div>
      <button type="submit" class="btn btn-primary w-full">Ajouter la réunion</button>
    </form>
  `);

  $("mtg-new-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nextNum = (state.data.meetings || []).length + 1;
    await state.store.saveEntity("meetings", {
      id: `M${String(nextNum).padStart(2, "0")}-${Date.now().toString(36).slice(-3)}`,
      date: $("mn-date").value,
      type: $("mn-type").value,
      participants: "Encadrant, Doctorante",
      topic: $("mn-topic").value.trim(),
      decisions: $("mn-dec").value.trim(),
      actions: $("mn-act").value.trim(),
      owner: $("mn-owner").value,
      action_due: $("mn-due").value || null,
      action_status: "À faire",
      is_example: false,
    });
    closeModal();
    showToast("Compte rendu ajouté.");
  });
}

/* ==================== TAB SWITCHING ==================== */
function activateTab(tabKey) {
  state.tab = tabKey;
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.tab === tabKey;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabKey}`);
  });
}

/* ==================== EVENT BINDINGS ==================== */
function bindUIEvents() {
  $("btn-theme").addEventListener("click", toggleTheme);
  $("btn-theme-auth").addEventListener("click", toggleTheme);

  $("btn-google-signin").addEventListener("click", async () => {
    try {
      $("btn-google-signin").disabled = true;
      await state.store.signInWithGoogle();
    } catch (err) {
      showAuthGate("Connexion impossible : " + (err?.message || String(err)));
    } finally {
      $("btn-google-signin").disabled = false;
    }
  });

  $("btn-open-demo").addEventListener("click", () => startDemoMode(null));
  $("btn-demo-exit").addEventListener("click", () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("demo");
    window.location.href = url.toString();
  });
  $("btn-demo-reset").addEventListener("click", () => {
    if (state.mode === "demo") {
      state.store.resetDemo();
      showToast("Données démo réinitialisées.");
    }
  });
  $("demo-role-switch").addEventListener("change", (e) => {
    if (state.mode === "demo") {
      state.store.switchDemoRole(e.target.value);
      showToast(`Rôle simulé : ${e.target.value}`);
    }
  });

  $("btn-signout").addEventListener("click", async () => {
    if (state.mode === "demo") {
      $("btn-demo-exit").click();
      return;
    }
    await state.store.signOut();
  });

  // Import Seed JSON
  const triggerSeed = () => $("seed-file-input").click();
  $("btn-import-seed").addEventListener("click", triggerSeed);
  $("btn-onboard-import").addEventListener("click", triggerSeed);
  $("seed-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const bundle = JSON.parse(text);
      if (!confirm(`Importer ${bundle.tasks?.length || 0} tâches et toutes les collections depuis "${file.name}" ?`)) return;
      const counts = await state.store.importSeed(bundle, state.user?.email);
      showToast(`Import réussi : ${counts.tasks} tâches chargées.`);
    } catch (err) {
      showToast("Import échoué : " + err.message, true);
    }
  });

  // Export backup JSON
  $("btn-export-json").addEventListener("click", () => {
    if (!state.store) return;
    const backup = state.store.exportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phd-backup-${todayIso()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    showToast("Sauvegarde JSON exportée.");
  });

  // Scope switcher
  document.querySelectorAll(".scope-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".scope-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.scope = btn.dataset.scope;
      renderAll();
    });
  });

  // Tabs
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
  });
  $("btn-goto-pointage").addEventListener("click", () => activateTab("pointage"));

  // Kanban filters
  $("k-axe").addEventListener("change", renderKanban);
  $("k-search").addEventListener("input", renderKanban);
  $("btn-new-task").addEventListener("click", () => openNewTaskDrawer("todo"));
  $("btn-new-task-list").addEventListener("click", () => openNewTaskDrawer("todo"));

  // Pointage form
  document.querySelectorAll("[data-add-hours]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const cur = Number($("pt-hours").value) || 0;
      $("pt-hours").value = String(Math.min(16, cur + Number(chip.dataset.addHours)));
    });
  });

  $("pointage-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const taskId = $("pt-task").value;
    const linked = (state.data.tasks || []).find((t) => t.id === taskId);
    const hours = Number($("pt-hours").value);
    if (!hours || hours <= 0) return;
    try {
      await state.store.addTimeLog({
        date: $("pt-date").value || todayIso(),
        task_id: taskId || "",
        axe: linked?.axe || "Transversal",
        category: $("pt-category").value,
        hours,
        note: $("pt-note").value.trim(),
      });
      $("pt-note").value = "";
      $("pt-hours").value = "1";
      showToast(`Pointage enregistré (${fmtHours(hours)}).`);
    } catch (err) {
      showToast("Erreur pointage : " + err.message, true);
    }
  });

  ["pt-filter-role", "pt-filter-period", "pt-filter-cat"].forEach((id) => {
    $(id).addEventListener("change", renderPointage);
  });

  // Deliverables filters
  ["f-search", "f-semester", "f-axe", "f-alert"].forEach((id) => {
    $(id).addEventListener("input", renderDeliverables);
    $(id).addEventListener("change", renderDeliverables);
  });
  $("f-reset").addEventListener("click", () => {
    $("f-search").value = "";
    $("f-semester").value = "";
    $("f-axe").value = "";
    $("f-alert").value = "";
    renderDeliverables();
  });

  // Risks & meetings
  $("risk-clear").addEventListener("click", () => {
    state.riskCell = null;
    renderIPAndRisks();
  });
  $("btn-new-meeting").addEventListener("click", openNewMeetingModal);

  // Drawer controls
  $("drawer-close").addEventListener("click", closeDrawer);
  $("drawer-backdrop").addEventListener("click", closeDrawer);
  $("t-progress").addEventListener("input", () => {
    $("t-progress-val").textContent = `${$("t-progress").value} %`;
  });

  $("task-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const col = $("t-col").value;
    const base = state.isNewTask
      ? {
          id: `T-${Date.now().toString(36).toUpperCase().slice(-5)}`,
          subtasks: [],
          notes_log: [],
          order: (state.data.tasks || []).length + 1,
          type: "Tâche",
          done_date: null,
        }
      : { ...(state.data.tasks || []).find((x) => x.id === state.activeTaskId) };

    const updated = {
      ...base,
      title: $("t-title").value.trim(),
      kanban_col: col,
      status: KANBAN_TO_STATUS[col] || "À faire",
      owner: $("t-owner").value,
      axe: $("t-axe").value,
      semester: $("t-semester").value,
      priority: $("t-priority").value,
      planned_date: $("t-planned").value || null,
      revised_date: $("t-revised").value || null,
      progress_pct: Number($("t-progress").value || 0),
      auto_progress: $("t-auto-prog").checked,
      link: $("t-link").value.trim(),
      comment: $("t-comment").value.trim(),
      done_date: col === "done" ? (base.done_date || todayIso()) : null,
    };

    try {
      const saved = await state.store.saveTask(updated);
      showToast(state.isNewTask ? `Tâche ${saved.id} créée.` : `Tâche ${saved.id} enregistrée.`);
      closeDrawer();
    } catch (err) {
      showToast("Erreur sauvegarde : " + err.message, true);
    }
  });

  $("btn-delete-task").addEventListener("click", async () => {
    if (!state.activeTaskId) return;
    if (!confirm(`Supprimer définitivement la tâche ${state.activeTaskId} ?`)) return;
    try {
      await state.store.deleteTask(state.activeTaskId);
      closeDrawer();
      showToast("Tâche supprimée.");
    } catch (err) {
      showToast("Erreur suppression : " + err.message, true);
    }
  });

  $("subtask-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = (state.data.tasks || []).find((x) => x.id === state.activeTaskId);
    if (!t) return;
    const title = $("st-title").value.trim();
    if (!title) return;
    const nextSubs = [
      ...(Array.isArray(t.subtasks) ? t.subtasks : []),
      {
        id: "st-" + Date.now().toString(36),
        title,
        done: false,
        assignee: $("st-assignee").value,
        due_date: $("st-due").value || null,
      },
    ];
    $("st-title").value = "";
    $("st-due").value = "";
    await updateSubtasks(t, nextSubs);
  });

  $("drawer-log-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = (state.data.tasks || []).find((x) => x.id === state.activeTaskId);
    if (!t) return;
    const hours = Number($("dl-hours").value);
    const note = $("dl-note").value.trim();
    if (!hours || !note) return;
    await state.store.addTimeLog({
      date: todayIso(),
      task_id: t.id,
      axe: t.axe || "Transversal",
      category: "Données & Audit",
      hours,
      note,
    });
    $("dl-note").value = "";
    $("dl-hours").value = "1";
    showToast(`+${fmtHours(hours)} pointées sur ${t.id}.`);
  });

  $("note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = (state.data.tasks || []).find((x) => x.id === state.activeTaskId);
    if (!t) return;
    const text = $("note-input").value.trim();
    if (!text) return;
    const notes_log = [
      ...(Array.isArray(t.notes_log) ? t.notes_log : []),
      {
        id: "n-" + Date.now().toString(36),
        author: state.user?.email || "",
        role: state.user?.role || "Encadrant",
        created_at: new Date().toISOString(),
        text,
      },
    ];
    $("note-input").value = "";
    await state.store.saveTask({ ...t, notes_log });
  });

  // Modal close
  $("modal-close").addEventListener("click", closeModal);
  $("modal-backdrop").addEventListener("click", closeModal);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("modal-box").hidden) closeModal();
      else if (!$("task-drawer").hidden) closeDrawer();
    }
  });
}

/* ==================== BOOTSTRAP ==================== */
const storeCallbacks = {
  onSyncState: setSyncIndicator,
  onAuthSuccess(profile) {
    state.user = profile;
    showWorkspace();
  },
  onAuthDenied(email) {
    state.user = null;
    showAuthGate(`Accès refusé pour « ${email} ». Ce tableau de bord est réservé exclusivement aux comptes autorisés (${Object.keys(ALLOWED_USERS).length} comptes).`);
  },
  onSignedOut() {
    state.user = null;
    state.data = null;
    showAuthGate("");
  },
  onDataChange(snapshot) {
    state.data = snapshot;
    renderAll();
  },
  onError(msg) {
    showToast(msg, true);
  },
};

function startDemoMode(params) {
  if (state.store) state.store.destroy?.();
  state.mode = "demo";
  state.store = createDemoStore(storeCallbacks);
  state.store.init().then(() => {
    const reqTab = params?.get?.("tab");
    if (reqTab && ["kanban", "pointage", "overview", "deliverables", "publications", "ip"].includes(reqTab)) {
      activateTab(reqTab);
    }
    const reqTask = params?.get?.("openTask");
    if (reqTask) openTaskDrawer(reqTask);
  });
}

async function boot() {
  bindUIEvents();
  const params = new URLSearchParams(window.location.search);

  if (params.get("demo") === "1") {
    startDemoMode(params);
    return;
  }

  if (!isFirebaseConfigured()) {
    $("btn-google-signin").disabled = true;
    $("auth-setup-box").hidden = false;
    showAuthGate("");
    return;
  }

  state.mode = "firebase";
  state.store = createFirebaseStore(storeCallbacks);
  try {
    await state.store.init();
  } catch (err) {
    showAuthGate("Impossible d'initialiser Firebase : " + (err?.message || String(err)));
  }
}

boot();
