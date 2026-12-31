import { isFirebaseConfigured, ALLOWED_USERS } from "./firebase-config.js";
import { createFirebaseStore, createDemoStore } from "./store.js";
import {
  DEFAULT_NOTIF_SETTINGS,
  normalizeNotifSettings,
  generatePrivateTopic,
  dispatchMobilePush,
  registerServiceWorker,
  getBrowserNotificationState,
  requestBrowserNotificationPermission,
  showBrowserNotification,
} from "./notifications.js";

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
  calMonth: null,
  riskCell: null,
  activeTaskId: null,
  isNewTask: false,
  newTaskType: "Tâche",
  draggedTaskId: null,
  notifTab: "activity",
  notifDirty: false,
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

function activeTasks() {
  return (state.data?.tasks || []).filter((t) => !t.archived);
}

function currentRole() {
  return state.user?.role || "Doctorante";
}

function scopedTasks() {
  const all = activeTasks();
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
  ["k-axe", "f-axe", "g-axe"].forEach((id) => {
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
  const tasks = [...activeTasks()].sort((a, b) => (a.order || 999) - (b.order || 999));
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

async function recordAndNotify({ event_group, action, entity_type, entity_id, title, detail }) {
  if (!state.store || !state.user) return;
  const event = {
    actor_email: state.user.email,
    actor_role: state.user.role,
    event_group: event_group || "other",
    action: action || "Mise à jour",
    entity_type: entity_type || "task",
    entity_id: entity_id || "",
    title: title || "",
    detail: detail || "",
  };
  state.store.logActivity?.(event).catch(() => {});
  if (state.mode === "firebase") {
    dispatchMobilePush(event, state.data?.notif_settings, {}).catch(() => {});
  }
}

async function moveTaskToCol(taskId, targetCol) {
  const t = (state.data.tasks || []).find((x) => x.id === taskId);
  if (!t || (t.kanban_col || "todo") === targetCol) return;
  const nextStatus = KANBAN_TO_STATUS[targetCol] || "À faire";
  const updated = {
    ...t,
    kanban_col: targetCol,
    status: nextStatus,
    progress_pct: targetCol === "done" ? 100 : (targetCol === "todo" && t.progress_pct === 100 ? 0 : t.progress_pct),
    done_date: targetCol === "done" ? todayIso() : null,
  };
  try {
    await state.store.saveTask(updated);
    showToast(`${t.id} → ${nextStatus}`);
    recordAndNotify({
      event_group: "tasks",
      action: `Tâche déplacée → ${nextStatus}`,
      entity_type: "task",
      entity_id: t.id,
      title: t.title,
    });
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
      recordAndNotify({
        event_group: "other",
        action: `Article → ${sel.value}`,
        entity_type: "publication",
        entity_id: p.id,
        title: p.title,
      });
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
      recordAndNotify({
        event_group: "other",
        action: `Communication → ${sel.value}`,
        entity_type: "communication",
        entity_id: c.id,
        title: c.title,
      });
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
      recordAndNotify({
        event_group: "other",
        action: `Brevet → ${sel.value}`,
        entity_type: "patent",
        entity_id: b.id,
        title: b.title,
      });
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
      recordAndNotify({
        event_group: "other",
        action: `Startup → ${sel.value}`,
        entity_type: "startup",
        entity_id: s.id,
        title: s.title,
      });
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
      recordAndNotify({
        event_group: "other",
        action: `Risque → ${sel.value}`,
        entity_type: "risk",
        entity_id: rk.id,
        title: rk.title,
      });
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
      recordAndNotify({
        event_group: "other",
        action: `Réunion → ${sel.value}`,
        entity_type: "meeting",
        entity_id: m.id,
        title: m.topic,
      });
    });
  });

  $("meeting-container").querySelectorAll("[data-del-mtg]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Supprimer ce compte rendu de réunion ?")) return;
      await state.store.deleteEntity("meetings", btn.dataset.delMtg);
      showToast("Réunion supprimée.");
      recordAndNotify({
        event_group: "other",
        action: "Réunion supprimée",
        entity_type: "meeting",
        entity_id: btn.dataset.delMtg,
        title: "",
      });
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
  renderNotifBadgeAndFeed();
  renderNavBadges();
  renderAgenda();
  renderCalendar();
  renderGantt();
  renderTimeline();
  renderFocus();
  renderArchive();
  renderActivityView();
  if (state.activeTaskId && !state.isNewTask && !$("task-drawer").hidden) {
    renderDrawerSubSections();
  }
  if (!$("notif-drawer").hidden && state.notifTab === "mobile" && !state.notifDirty) {
    populateNotifSettingsForm();
  }
}

/* ==================== SIDEBAR BADGES (dynamic) ==================== */
function renderNavBadges() {
  if (!state.data) return;
  const sTasks = scopedTasks();
  const openCols = new Set(["todo", "doing", "review", "blocked"]);
  const kanbanActive = sTasks.filter((t) => openCols.has(t.kanban_col || "todo")).length;
  const lateOrBlocked = sTasks.filter((t) => {
    const al = taskAlert(t);
    return al === "EN RETARD" || al === "BLOQUÉ";
  }).length;
  const role = currentRole();
  const focusOpen = activeTasks().filter((t) => t.owner === role && (t.kanban_col || "todo") !== "done").length;
  const archived = (state.data.tasks || []).filter((t) => t.archived).length;
  const logs = state.data.time_logs || [];
  const wStart = weekStartIso();
  const hoursWeek = logs.filter((l) => (l.date || "") >= wStart).reduce((s, l) => s + (Number(l.hours) || 0), 0);
  const pubs = (state.data.publications || []).length + (state.data.communications || []).length;
  const risksOpen = (state.data.risks || []).filter((r) => (r.prob * r.impact) >= 8 && r.status !== "Clos").length;
  const unread = unreadActivities().length;

  const set = (id, val, warn) => {
    const el = $(id);
    if (!el) return;
    if (!val) { el.hidden = true; el.textContent = "0"; return; }
    el.hidden = false;
    el.textContent = String(val);
    el.classList.toggle("warn", !!warn);
  };
  set("nv-kanban", kanbanActive);
  set("nv-agenda", lateOrBlocked, lateOrBlocked > 0);
  set("nv-activity", unread, unread > 0);
  set("nv-focus", focusOpen);
  set("nv-archive", archived);
  set("nv-pointage", fmtHours(hoursWeek));
  set("nv-deliverables", sTasks.length);
  set("nv-publications", pubs);
  set("nv-ip", risksOpen, risksOpen > 0);
}

/* ==================== AGENDA / ECHEANCES ==================== */
function renderAgenda() {
  const c = $("agenda-container");
  if (!c) return;
  const tasks = scopedTasks().filter((t) => (t.kanban_col || "todo") !== "done" && taskEffectiveDate(t));
  const late = [];
  const week = [];
  const month = [];
  const later = [];
  tasks.forEach((t) => {
    const d = diffDays(taskEffectiveDate(t));
    const al = taskAlert(t);
    if (al === "EN RETARD" || al === "BLOQUÉ" || d < 0) late.push(t);
    else if (d <= 7) week.push(t);
    else if (d <= 30) month.push(t);
    else later.push(t);
  });
  const sortDate = (a, b) => String(taskEffectiveDate(a)).localeCompare(String(taskEffectiveDate(b)));
  late.sort(sortDate); week.sort(sortDate); month.sort(sortDate); later.sort(sortDate);

  const rowHtml = (t) => {
    const d = diffDays(taskEffectiveDate(t));
    return `<div class="agenda-row" data-open-task="${esc(t.id)}" role="button" tabindex="0">
      <span class="prio-dot ${esc(t.priority || "medium")}" title="Priorité ${esc(t.priority || "medium")}"></span>
      <span class="badge neutral mono">${esc(t.id)}</span>
      <span class="agenda-title">${esc(t.title)}</span>
      ${ownerBadge(t.owner)}
      <span class="agenda-due">${fmtDate(taskEffectiveDate(t))}</span>
      <span class="badge ${d < 0 ? "danger" : d <= 7 ? "warn" : "neutral"}">${esc(fmtDaysLeft(d))}</span>
    </div>`;
  };
  const group = (title, list, extra = "") => `
    <div class="agenda-group">
      <div class="agenda-head">${title} <span class="badge neutral">${list.length}</span>${extra}</div>
      ${list.length ? list.map(rowHtml).join("") : '<div class="empty-state">Aucune tâche</div>'}
    </div>`;

  c.innerHTML =
    group("En retard / bloquées", late, '<span class="badge danger">Action requise</span>') +
    group("Cette semaine (≤ 7 j)", week) +
    group("Ce mois-ci (≤ 30 j)", month) +
    group("Plus tard", later);

  bindOpenTaskRows(c);
}

function bindOpenTaskRows(container) {
  container.querySelectorAll("[data-open-task]").forEach((el) => {
    el.addEventListener("click", () => openTaskDrawer(el.dataset.openTask));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") openTaskDrawer(el.dataset.openTask); });
  });
}

/* ==================== CALENDRIER ==================== */
const FR_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const FR_MONTHS_SHORT = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];

function shiftMonth(ym, delta) {
  const parts = String(ym || "").split("-").map(Number);
  if (parts.length !== 2 || parts.some(Number.isNaN)) return todayIso().slice(0, 7);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function thesisMonthInfo(iso) {
  const m = state.data?.meta;
  if (!m?.start_date || !iso) return null;
  const startMs = parseIsoDate(m.start_date);
  const curMs = parseIsoDate(iso);
  if (startMs == null || curMs == null) return null;
  const sd = new Date(startMs);
  const cd = new Date(curMs);
  const months = (cd.getUTCFullYear() - sd.getUTCFullYear()) * 12 + (cd.getUTCMonth() - sd.getUTCMonth()) + 1;
  const dur = Number(m.duration_months || 36);
  if (months < 1 || months > dur) return null;
  return { month: months, semester: `S${Math.min(6, Math.ceil(months / 6))}` };
}

function collectCalendarEvents() {
  const events = [];
  activeTasks().forEach((t) => {
    const d = taskEffectiveDate(t);
    if (!d) return;
    const al = taskAlert(t);
    const col = t.kanban_col || "todo";
    const kind = col === "done" ? "done" : (al === "BLOQUÉ" || al === "EN RETARD") ? "danger" : al === "Imminent" ? "warn" : "task";
    events.push({ type: "task", date: d, id: t.id, title: t.title, kind, owner: t.owner });
  });
  (state.data?.meetings || []).forEach((mt) => {
    if (!mt.date) return;
    events.push({ type: "meeting", date: mt.date, id: mt.id, title: mt.topic || mt.type || "Réunion", kind: "meeting", owner: mt.owner });
  });
  (state.data?.communications || []).forEach((cm) => {
    const d = cm.event_date || cm.cfp_date || cm.indicative_date;
    if (!d) return;
    events.push({ type: "comm", date: d, id: cm.id, title: cm.title, kind: "comm", owner: cm.first_author });
  });
  (state.data?.publications || []).forEach((p) => {
    const d = p.real_date || p.planned_date;
    if (!d) return;
    const kind = ["Publié", "Accepté"].includes(p.status) ? "done" : "pub";
    events.push({ type: "pub", date: d, id: p.id, title: p.title, kind, owner: p.first_author });
  });
  return events;
}

function renderCalendar() {
  const grid = $("cal-grid");
  if (!grid) return;
  if (!state.calMonth) state.calMonth = todayIso().slice(0, 7);
  const parts = state.calMonth.split("-").map(Number);
  const y = parts[0], m = parts[1];
  const titleEl = $("cal-title");
  if (titleEl) titleEl.textContent = `${FR_MONTHS[m - 1].charAt(0).toUpperCase() + FR_MONTHS[m - 1].slice(1)} ${y}`;
  const subEl = $("cal-sub");
  const info = thesisMonthInfo(`${state.calMonth}-01`);
  if (subEl) subEl.textContent = info ? `${info.semester} · Mois ${info.month} / ${state.data?.meta?.duration_months || 36} de la thèse` : "Hors période de la thèse";

  const first = new Date(Date.UTC(y, m - 1, 1));
  const startOffset = (first.getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

  const byDay = {};
  collectCalendarEvents().forEach((ev) => {
    (byDay[ev.date] = byDay[ev.date] || []).push(ev);
  });

  const today = todayIso();
  let html = '<div class="cal-dow">' + ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map((d) => `<div>${d}</div>`).join("") + "</div>";
  const cells = [];
  for (let i = 0; i < startOffset; i++) cells.push('<div class="cal-cell muted-cell"></div>');
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${state.calMonth}-${String(d).padStart(2, "0")}`;
    const evs = byDay[iso] || [];
    const isToday = iso === today;
    const chips = evs.slice(0, 3).map((ev) =>
      `<button class="cal-chip ${esc(ev.kind)}" type="button" data-ev-type="${esc(ev.type)}" data-ev-id="${esc(ev.id)}" title="${esc(ev.id)} — ${esc(ev.title)}">
        <span class="cal-chip-id">${esc(ev.id)}</span>
        <span class="cal-chip-label">${esc(ev.title.length > 24 ? ev.title.slice(0, 23) + "…" : ev.title)}</span>
      </button>`).join("");
    const more = evs.length > 3 ? `<span class="cal-more">+${evs.length - 3} autres</span>` : "";
    cells.push(`<div class="cal-cell${isToday ? " today" : ""}"><span class="cal-daynum">${d}</span>${chips}${more}</div>`);
  }
  const trail = (7 - ((startOffset + daysInMonth) % 7)) % 7;
  for (let i = 0; i < trail; i++) cells.push('<div class="cal-cell muted-cell"></div>');
  html += `<div class="cal-days">${cells.join("")}</div>`;
  grid.innerHTML = html;

  grid.querySelectorAll(".cal-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (chip.dataset.evType === "task") openTaskDrawer(chip.dataset.evId);
      else if (chip.dataset.evType === "meeting") activateTab("ip");
      else activateTab("publications");
    });
  });
}

/* ==================== GANTT (36 MOIS) ==================== */
function renderGantt() {
  const wrap = $("gantt-wrap");
  if (!wrap) return;
  const meta = state.data?.meta;
  if (!meta?.start_date) { wrap.innerHTML = '<div class="empty-state">Date de début de thèse non renseignée.</div>'; return; }
  const dur = Number(meta.duration_months || 36);
  const start = meta.start_date;
  const endMonth = addMonthsIso(start, dur); // borne exclusive
  const totalMs = Math.max(1, parseIsoDate(endMonth) - parseIsoDate(start));
  const pctOf = (iso) => {
    if (!iso) return null;
    return Math.min(100, Math.max(0, ((parseIsoDate(iso) - parseIsoDate(start)) / totalMs) * 100));
  };

  const axe = ($("g-axe")?.value || "");
  const owner = ($("g-owner")?.value || "");
  const sem = ($("g-sem")?.value || "");
  const hideDone = !!$("g-hide-done")?.checked;

  let rows = activeTasks();
  if (axe) rows = rows.filter((t) => t.axe === axe);
  if (owner) rows = rows.filter((t) => t.owner === owner);
  if (sem) rows = rows.filter((t) => (t.semester || "") === sem);
  if (hideDone) rows = rows.filter((t) => (t.kanban_col || "todo") !== "done");
  rows = rows.slice().sort((a, b) =>
    String(taskEffectiveDate(a) || "9999").localeCompare(String(taskEffectiveDate(b) || "9999")) ||
    (a.order || 999) - (b.order || 999));

  const rangeEl = $("gantt-range");
  if (rangeEl) {
    const s = addMonthsIso(start, 0), e = addMonthsIso(start, dur - 1);
    rangeEl.textContent = `${FR_MONTHS_SHORT[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)} → ${FR_MONTHS_SHORT[Number(e.slice(5, 7)) - 1]} ${e.slice(0, 4)} · ${dur} mois · ${rows.length} tâches`;
  }

  // Header : semestres + 36 mois
  const semsCount = Math.ceil(dur / 6);
  let semsHtml = "";
  for (let s = 0; s < semsCount; s++) semsHtml += `<div class="g-sem" style="flex:0 0 ${(Math.min(6, dur - s * 6) / dur) * 100}%">S${s + 1}</div>`;
  let monthsHtml = "";
  for (let i = 0; i < dur; i++) {
    const d = addMonthsIso(start, i);
    const mi = Number(d.slice(5, 7)) - 1;
    monthsHtml += `<div class="g-month" title="${FR_MONTHS[mi]} ${d.slice(0, 4)} — Mois ${i + 1}">${FR_MONTHS_SHORT[mi]}</div>`;
  }

  // Bandes de semestres (overlay) + ligne aujourd'hui
  let bandsHtml = "";
  for (let s = 0; s < semsCount; s++) {
    const left = (s * 6 / dur) * 100;
    const width = (Math.min(6, dur - s * 6) / dur) * 100;
    bandsHtml += `<div class="g-band${s % 2 ? " odd" : ""}" style="left:${left}%;width:${width}%"></div>`;
  }
  const todayPct = pctOf(todayIso());
  const todayLine = todayPct != null && todayPct >= 0 && todayPct <= 100
    ? `<div class="g-todayline" style="left:${todayPct}%"></div>` : "";

  const colClass = { todo: "g-todo", doing: "g-doing", review: "g-review", blocked: "g-blocked", done: "g-done" };

  const lanes = rows.map((t) => {
    const eff = taskEffectiveDate(t);
    const col = t.kanban_col || "todo";
    const cls = colClass[col] || "g-todo";
    const prog = Math.max(0, Math.min(100, Number(t.progress_pct || 0)));
    let bar = "";
    if (eff) {
      const planned = t.planned_date;
      let l, w;
      if (planned && planned !== eff) {
        const a = pctOf(planned), b = pctOf(eff);
        l = Math.min(a, b);
        w = Math.max(1.2, Math.abs(b - a));
      } else {
        // créneau par défaut : le mois se terminant à l'échéance
        w = Math.max(1.2, 100 / dur);
        l = Math.max(0, pctOf(eff) - w);
      }
      const outOfRange = !thesisMonthInfo(eff);
      const tip = `${t.id} — ${t.title}\nPlanifié : ${fmtDate(t.planned_date) || "—"}${t.revised_date && t.revised_date !== t.planned_date ? `\nRévisé : ${fmtDate(t.revised_date)}` : ""}\nStatut : ${(KANBAN_COLS.find((k) => k.key === col) || {}).label || ""} · Avancement ${prog}%${outOfRange ? "\n(hors période de thèse)" : ""}`;
      bar = `<div class="g-bar ${cls}" style="left:${l}%;width:${w}%" title="${esc(tip)}">
        ${prog > 0 ? `<div class="g-bar-fill" style="width:${prog}%"></div>` : ""}
      </div>`;
    }
    return `<div class="gantt-row" data-open-task="${esc(t.id)}" role="button" tabindex="0">
      <div class="g-label" title="${esc(t.title)}"><span class="g-id">${esc(t.id)}</span> ${esc(t.title)}</div>
      <div class="g-lane">${bar}</div>
    </div>`;
  }).join("");

  wrap.innerHTML = `
    <div class="gantt">
      <div class="gantt-head">
        <div class="g-label g-label-head">Tâche (${rows.length})</div>
        <div class="g-lanehead">
          <div class="g-sems">${semsHtml}</div>
          <div class="g-months">${monthsHtml}</div>
        </div>
      </div>
      <div class="gantt-body">
        <div class="g-overlay">${bandsHtml}${todayLine}</div>
        ${lanes || '<div class="empty-state">Aucune tâche pour ces filtres.</div>'}
      </div>
    </div>`;

  wrap.querySelectorAll(".gantt-row[data-open-task]").forEach((el) => {
    el.addEventListener("click", () => openTaskDrawer(el.dataset.openTask));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") openTaskDrawer(el.dataset.openTask); });
  });
}

/* ==================== TIMELINE SEMESTRIELLE ==================== */
function classifyTimelineTask(t) {
  const title = String(t?.title || "");
  const type = String(t?.type || "");
  if (/soutenance|pré-soutenance|jury|dépôt du manuscrit/i.test(title)) return "defense";
  if (type === "Chapitre de thèse" || /\bchapitre|manuscrit\b/i.test(title)) return "chapter";
  if (type === "Jalon" || /bilan\s+(semestriel|annuel)|comité de suivi|point d'étape/i.test(title)) return "milestone";
  return null;
}

function semFromDateOrMonth(item, startDate, dur) {
  if (item.semester) return item.semester;
  if (item.month != null && !Number.isNaN(Number(item.month))) {
    const mn = Number(item.month);
    return mn > dur ? "Post-thèse" : `S${Math.max(1, Math.min(Math.ceil(dur / 6), Math.ceil(mn / 6)))}`;
  }
  const d = item.real_date || item.planned_date || item.event_date || item.cfp_date || item.indicative_date;
  if (d && startDate) {
    const info = thesisMonthInfo(d);
    if (info) return info.semester;
    if (parseIsoDate(d) > parseIsoDate(addMonthsIso(startDate, dur))) return "Post-thèse";
  }
  return "S1";
}

function renderTimeline() {
  const stepper = $("tl-stepper");
  const roadmap = $("tl-roadmap");
  if (!stepper || !roadmap) return;

  const meta = state.data?.meta || {};
  const start = meta.start_date || todayIso();
  const dur = Number(meta.duration_months || 36);
  const endIso = meta.end_date || addMonthsIso(start, dur);
  const today = todayIso();
  const semCount = Math.ceil(dur / 6);

  const authorFilter = $("tl-author")?.value || "all";
  const showMilestones = $("tl-show-milestones") ? $("tl-show-milestones").checked : true;
  const showArticles = $("tl-show-articles") ? $("tl-show-articles").checked : true;
  const showChapters = $("tl-show-chapters") ? $("tl-show-chapters").checked : true;
  const showIp = Boolean($("tl-show-ip")?.checked);

  const tasks = activeTasks();
  const pubs = (state.data?.publications || []).filter((p) => authorFilter === "all" || p.first_author === authorFilter);
  const patents = state.data?.patents || [];
  const comms = (state.data?.communications || []).filter((c) => authorFilter === "all" || c.first_author === authorFilter);

  const pubDateMap = Object.fromEntries((state.data?.publications || []).map((p) => [p.id, p.real_date || p.planned_date]));
  const patentsByPub = {};
  patents.forEach((b) => {
    if (b.linked_pub) {
      (patentsByPub[b.linked_pub] = patentsByPub[b.linked_pub] || []).push(b);
    }
  });

  // Countdown badge & summary stats
  const daysToDef = diffDays(endIso, today);
  const cdEl = $("tl-defense-countdown");
  if (cdEl) {
    const monthsLeft = daysToDef != null ? Math.max(0, daysToDef / 30.4375) : null;
    cdEl.className = `badge mono ${daysToDef != null && daysToDef < 90 ? "danger" : (daysToDef != null && daysToDef < 270 ? "warn" : "info")}`;
    cdEl.textContent = daysToDef != null
      ? `Soutenance M${dur} · ${fmtDate(endIso)} (${daysToDef >= 0 ? `J−${daysToDef} · ~${monthsLeft.toFixed(0)} mois` : `dépassée de ${Math.abs(daysToDef)} j`})`
      : `Soutenance M${dur}`;
  }

  const allMilestones = tasks.filter((t) => {
    const cls = classifyTimelineTask(t);
    return cls === "defense" || cls === "milestone";
  });
  const doneMilestones = allMilestones.filter((t) => t.kanban_col === "done").length;
  const submittedPubs = pubs.filter((p) => SUBMITTED_PLUS.has(p.status)).length;
  const sumEl = $("tl-summary");
  if (sumEl) {
    sumEl.textContent = `${submittedPubs}/${pubs.length} article(s) soumis+ · ${doneMilestones}/${allMilestones.length} jalon(s) validés`;
  }

  // Build semester buckets
  const semKeys = [];
  for (let i = 1; i <= semCount; i++) semKeys.push(`S${i}`);
  const hasPost = pubs.some((p) => semFromDateOrMonth(p, start, dur) === "Post-thèse")
    || tasks.some((t) => semFromDateOrMonth(t, start, dur) === "Post-thèse")
    || comms.some((c) => semFromDateOrMonth(c, start, dur) === "Post-thèse")
    || patents.some((b) => semFromDateOrMonth(b, start, dur) === "Post-thèse");
  if (hasPost) semKeys.push("Post-thèse");

  const curInfo = thesisMonthInfo(today);
  const curSem = curInfo?.semester || (parseIsoDate(today) > parseIsoDate(endIso) ? "Post-thèse" : "");

  const fmtMonthYear = (iso) => {
    if (!iso) return "—";
    const mi = Number(iso.slice(5, 7)) - 1;
    return `${FR_MONTHS_SHORT[mi] || ""} ${iso.slice(0, 4)}`;
  };

  const buckets = semKeys.map((sem, idx) => {
    const isPost = sem === "Post-thèse";
    const mStart = isPost ? dur + 1 : idx * 6 + 1;
    const mEnd = isPost ? null : Math.min(dur, (idx + 1) * 6);
    const dStart = isPost ? endIso : addMonthsIso(start, idx * 6);
    const dEnd = isPost ? null : addMonthsIso(start, Math.min(dur, (idx + 1) * 6) - 1);
    const semTasks = tasks.filter((t) => semFromDateOrMonth(t, start, dur) === sem);
    const semDone = semTasks.filter((t) => t.kanban_col === "done").length;
    const semPct = semTasks.length ? Math.round((semDone / semTasks.length) * 100) : 0;

    const msItems = semTasks
      .filter((t) => authorFilter === "all" || t.owner === authorFilter)
      .map((t) => ({ task: t, kind: classifyTimelineTask(t) }))
      .filter((x) => {
        if (!x.kind) return false;
        if (x.kind === "chapter") return showChapters;
        return showMilestones;
      })
      .sort((a, b) => (a.task.month || 999) - (b.task.month || 999) || String(taskEffectiveDate(a.task) || "9999").localeCompare(String(taskEffectiveDate(b.task) || "9999")));

    const semPubs = showArticles
      ? pubs.filter((p) => semFromDateOrMonth(p, start, dur) === sem).sort((a, b) => (a.month || 999) - (b.month || 999))
      : [];
    const semPatents = showIp
      ? patents.filter((b) => semFromDateOrMonth(b, start, dur) === sem).sort((a, b) => (a.month || 999) - (b.month || 999))
      : [];
    const semComms = showIp
      ? comms.filter((c) => semFromDateOrMonth(c, start, dur) === sem).sort((a, b) => (a.month || 999) - (b.month || 999))
      : [];

    const stateCls = isPost ? "future" : (sem === curSem ? "current" : (parseIsoDate(addMonthsIso(start, (idx + 1) * 6)) <= parseIsoDate(today) ? "past" : "future"));
    return { sem, isPost, mStart, mEnd, dStart, dEnd, semTasks, semDone, semPct, msItems, semPubs, semPatents, semComms, stateCls };
  });

  // Render stepper
  stepper.innerHTML = buckets.map((b) => {
    const rangeTxt = b.isPost ? `> M${dur}` : `${fmtMonthYear(b.dStart)} → ${fmtMonthYear(b.dEnd)}`;
    return `<button type="button" class="tl-step ${b.stateCls}" data-jump-sem="${esc(b.sem)}">
      <div class="tl-step-top">
        <span class="tl-step-sem">${esc(b.sem)}</span>
        <span class="tl-step-pct">${b.isPost ? "Suivi" : `${b.semPct} %`}</span>
      </div>
      <div class="tl-step-dates">${esc(rangeTxt)}</div>
      <div class="tl-step-meta">
        <span>${b.semPubs.length} art.</span>
        <span>·</span>
        <span>${b.msItems.length} jal.</span>
      </div>
    </button>`;
  }).join("");

  stepper.querySelectorAll("[data-jump-sem]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(`tl-sem-${btn.dataset.jumpSem}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  // Render roadmap cards
  roadmap.innerHTML = buckets.map((b) => {
    const cardCls = b.isPost ? "post-sem" : (b.stateCls === "current" ? "current-sem" : (b.stateCls === "past" ? "past-sem" : ""));
    const monthSpan = b.isPost ? `Au-delà de M${dur}` : `M${b.mStart}–M${b.mEnd} · ${fmtMonthYear(b.dStart)} → ${fmtMonthYear(b.dEnd)}`;
    const activeChip = b.stateCls === "current" ? '<span class="badge info">Semestre en cours</span>' : (b.stateCls === "past" ? '<span class="badge ok">Écoulé</span>' : "");

    const hasDefenseTask = b.msItems.some((x) => x.kind === "defense");
    let msHtml = b.msItems.map(({ task: t, kind }) => {
      const eff = taskEffectiveDate(t);
      const al = taskAlert(t);
      const kindBadge = kind === "defense"
        ? '<span class="badge danger">Soutenance</span>'
        : (kind === "chapter" ? '<span class="badge warn">Chapitre</span>' : '<span class="badge info">Jalon</span>');
      return `<div class="tl-item is-${kind}" data-tl-task="${esc(t.id)}" role="button" tabindex="0">
        <div class="tl-item-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="tl-item-id">${esc(t.id)}${t.month ? ` · M${t.month}` : ""}</span>
            ${kindBadge}
          </div>
          <span class="badge ${alertBadgeClass(al)}">${esc(al === "Fait" ? "Validé" : (KANBAN_TO_STATUS[t.kanban_col] || t.status))}</span>
        </div>
        <div class="tl-item-title">${esc(t.title)}</div>
        <div class="tl-item-meta">
          ${ownerBadge(t.owner)}
          <span>Échéance : ${fmtDate(eff)}</span>
          ${t.progress_pct ? `<span class="mono">${t.progress_pct} %</span>` : ""}
        </div>
      </div>`;
    }).join("");

    if (!b.isPost && b.sem === `S${semCount}` && showMilestones && !hasDefenseTask) {
      msHtml += `<div class="tl-item is-defense is-synthetic">
        <div class="tl-item-top">
          <span class="tl-item-id">M${dur}</span>
          <span class="badge danger">Cible thèse</span>
        </div>
        <div class="tl-item-title">Soutenance de thèse (jalon cible)</div>
        <div class="tl-item-meta"><span>Date prévue : ${fmtDate(endIso)}</span></div>
      </div>`;
    }

    let pubsHtml = b.semPubs.map((p) => {
      const eff = p.real_date || p.planned_date;
      const stCls = SUBMITTED_PLUS.has(p.status) ? "ok" : (p.status === "Rejeté" ? "danger" : (p.status === "Prêt à soumettre" ? "warn" : "neutral"));
      const linkedPats = patentsByPub[p.id] || [];
      const piChips = linkedPats.map((pt) => {
        const dep = pt.real_date || pt.planned_date;
        const margin = (dep && eff) ? diffDays(eff, dep) : null;
        const mCls = margin == null ? "warn" : (margin <= 0 ? "danger" : (margin < 60 ? "warn" : "ok"));
        return `<span class="tl-pi-chip ${mCls}" title="Marge dépôt priorité avant soumission">PI ${esc(pt.id)}${margin != null ? ` · ${margin >= 0 ? "+" : ""}${margin} j` : ""}</span>`;
      }).join("");
      return `<div class="tl-item is-pub" data-tl-pub="${esc(p.id)}" role="button" tabindex="0">
        <div class="tl-item-top">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="tl-item-id">${esc(p.id)}${p.month ? ` · M${p.month}` : ""}</span>
            ${ownerBadge(p.first_author)}
            ${p.quartile ? `<span class="badge neutral mono">${esc(p.quartile)}</span>` : ""}
          </div>
          <span class="badge ${stCls}">${esc(p.status)}</span>
        </div>
        <div class="tl-item-title">${esc(p.title)}</div>
        <div class="tl-item-meta">
          <span>Cible : ${fmtDate(eff)}</span>
          ${p.venues ? `<span>· ${esc(p.venues)}</span>` : ""}
          ${piChips}
        </div>
      </div>`;
    }).join("");

    const ipHtml = [
      ...b.semPatents.map((pt) => `<div class="tl-item is-ip" data-tl-nav="ip" role="button" tabindex="0">
        <div class="tl-item-top">
          <span class="tl-item-id">${esc(pt.id)}${pt.month ? ` · M${pt.month}` : ""} · Brevet</span>
          <span class="badge ${PATENT_FILED.has(pt.status) ? "ok" : "neutral"}">${esc(pt.status)}</span>
        </div>
        <div class="tl-item-title">${esc(pt.title)}</div>
        <div class="tl-item-meta"><span>Lié à ${esc(pt.linked_pub || "—")}</span><span>· Dépôt : ${fmtDate(pt.real_date || pt.planned_date)}</span></div>
      </div>`),
      ...b.semComms.map((cm) => `<div class="tl-item is-ip" data-tl-nav="publications" role="button" tabindex="0">
        <div class="tl-item-top">
          <span class="tl-item-id">${esc(cm.id)}${cm.month ? ` · M${cm.month}` : ""} · Comm.</span>
          <span class="badge ${COMM_ACTIVE.has(cm.status) ? "ok" : "neutral"}">${esc(cm.status)}</span>
        </div>
        <div class="tl-item-title">${esc(cm.title)}</div>
        <div class="tl-item-meta">${ownerBadge(cm.first_author)}<span>${esc(cm.event || "")}</span></div>
      </div>`),
    ].join("");

    const rightCount = b.semPubs.length + b.semPatents.length + b.semComms.length;

    return `<section class="tl-sem-card ${cardCls}" id="tl-sem-${esc(b.sem)}">
      <div class="tl-sem-head">
        <div class="tl-sem-title-wrap">
          <span class="tl-sem-badge">${esc(b.sem)}</span>
          <span class="tl-sem-range mono">${esc(monthSpan)}</span>
          ${activeChip}
        </div>
        <div class="tl-sem-right">
          ${b.isPost ? "" : `<div class="tl-sem-prog"><div class="mini-track"><div class="mini-fill" style="width:${b.semPct}%"></div></div><span class="mono muted">${b.semDone}/${b.semTasks.length} (${b.semPct}%)</span></div>`}
          ${b.isPost ? "" : `<button type="button" class="btn btn-xs" data-tl-kanban="${esc(b.sem)}">Kanban ${esc(b.sem)} →</button>`}
        </div>
      </div>
      <div class="tl-cols">
        <div class="tl-col">
          <div class="tl-col-head"><span>Jalons de soutenance &amp; thèse</span><span class="mono">${b.msItems.length}</span></div>
          <div class="tl-list">${msHtml || '<div class="tl-empty">Aucun jalon majeur planifié sur ce semestre.</div>'}</div>
        </div>
        <div class="tl-col">
          <div class="tl-col-head"><span>Livraison d'articles${showIp ? " &amp; valorisation" : ""}</span><span class="mono">${rightCount}</span></div>
          <div class="tl-list">${(pubsHtml + ipHtml) || '<div class="tl-empty">Aucun article planifié sur ce semestre.</div>'}</div>
        </div>
      </div>
    </section>`;
  }).join("");

  roadmap.querySelectorAll("[data-tl-task]").forEach((el) => {
    el.addEventListener("click", () => openTaskDrawer(el.dataset.tlTask));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") openTaskDrawer(el.dataset.tlTask); });
  });
  roadmap.querySelectorAll("[data-tl-pub]").forEach((el) => {
    el.addEventListener("click", () => openPubModal(el.dataset.tlPub));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") openPubModal(el.dataset.tlPub); });
  });
  roadmap.querySelectorAll("[data-tl-nav]").forEach((el) => {
    el.addEventListener("click", () => activateTab(el.dataset.tlNav));
  });
  roadmap.querySelectorAll("[data-tl-kanban]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.kanbanSem = btn.dataset.tlKanban;
      populateSemSelects();
      renderKanban();
      activateTab("kanban");
    });
  });
}

/* ==================== MES TACHES (FOCUS) ==================== */
function renderFocus() {
  const c = $("focus-list");
  if (!c) return;
  const role = currentRole();
  const titleEl = $("focus-title");
  if (titleEl) titleEl.textContent = `Mes tâches — ${role}`;
  const mine = activeTasks().filter((t) => t.owner === role);
  const open = mine.filter((t) => (t.kanban_col || "todo") !== "done");
  const countEl = $("focus-count");
  if (countEl) countEl.textContent = `${open.length} ouverte(s) / ${mine.length} au total`;
  const prioOrder = { high: 0, medium: 1, low: 2 };
  const sort = (a, b) =>
    (prioOrder[a.priority || "medium"] - prioOrder[b.priority || "medium"]) ||
    String(taskEffectiveDate(a) || "9999").localeCompare(String(taskEffectiveDate(b) || "9999"));

  const doing = open.filter((t) => ["doing", "review"].includes(t.kanban_col || "todo")).sort(sort);
  const blocked = open.filter((t) => (t.kanban_col || "todo") === "blocked").sort(sort);
  const soon = open.filter((t) => (t.kanban_col || "todo") === "todo" && taskEffectiveDate(t) && diffDays(taskEffectiveDate(t)) <= 7).sort(sort);
  const backlog = open.filter((t) => (t.kanban_col || "todo") === "todo" && !(taskEffectiveDate(t) && diffDays(taskEffectiveDate(t)) <= 7)).sort(sort);

  const itemHtml = (t) => {
    const d = taskEffectiveDate(t) ? diffDays(taskEffectiveDate(t)) : null;
    const colLabel = (KANBAN_COLS.find((k) => k.key === (t.kanban_col || "todo")) || {}).label || "";
    return `<div class="focus-item" data-open-task="${esc(t.id)}" role="button" tabindex="0">
      <span class="prio-dot ${esc(t.priority || "medium")}" title="Priorité ${esc(t.priority || "medium")}"></span>
      <span class="badge neutral mono">${esc(t.id)}</span>
      <span class="focus-title">${esc(t.title)}</span>
      <span class="focus-col">${esc(colLabel)}</span>
      ${d != null ? `<span class="badge ${d < 0 ? "danger" : d <= 7 ? "warn" : "neutral"}">${esc(fmtDaysLeft(d))}</span>` : ""}
      <button class="btn btn-subtle btn-xs" type="button" data-done-task="${esc(t.id)}" title="Marquer terminée">✓</button>
    </div>`;
  };
  const group = (title, list) => `<div class="agenda-group">
    <div class="agenda-head">${title} <span class="badge neutral">${list.length}</span></div>
    ${list.length ? list.map(itemHtml).join("") : '<div class="empty-state">Rien ici 🎉</div>'}
  </div>`;

  c.innerHTML =
    group("En cours & en revue", doing) +
    group("Bloquées", blocked) +
    group("À venir cette semaine", soon) +
    group("Backlog", backlog);
  bindOpenTaskRows(c);
  c.querySelectorAll("[data-done-task]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await moveTaskToCol(btn.dataset.doneTask, "done");
    });
  });
}

/* ==================== ARCHIVE ==================== */
function renderArchive() {
  const c = $("archive-list");
  if (!c) return;
  const list = (state.data?.tasks || []).filter((t) => t.archived)
    .sort((a, b) => String(b.archived_at || "").localeCompare(String(a.archived_at || "")));
  c.innerHTML = list.length
    ? list.map((t) => `<div class="archive-row">
        <span class="badge neutral mono">${esc(t.id)}</span>
        <span class="focus-title">${esc(t.title)}</span>
        ${ownerBadge(t.owner)}
        <span class="agenda-due">${t.archived_at ? `archivé le ${fmtDate(t.archived_at)}` : ""}</span>
        <button class="btn btn-subtle btn-xs" type="button" data-restore-task="${esc(t.id)}">Restaurer</button>
      </div>`).join("")
    : '<div class="empty-state">Aucune tâche archivée. Utilisez le bouton « Archiver » dans le tiroir d\'une tâche.</div>';
  c.querySelectorAll("[data-restore-task]").forEach((btn) => {
    btn.addEventListener("click", () => toggleArchiveTask(btn.dataset.restoreTask, false));
  });
}

async function toggleArchiveTask(taskId, archive) {
  const t = (state.data.tasks || []).find((x) => x.id === taskId);
  if (!t) return;
  const updated = { ...t, archived: archive, archived_at: archive ? todayIso() : null };
  try {
    const saved = await state.store.saveTask(updated);
    showToast(archive ? `Tâche ${saved.id} archivée.` : `Tâche ${saved.id} restaurée.`);
    recordAndNotify({
      event_group: "tasks",
      action: archive ? "Tâche archivée" : "Tâche restaurée",
      entity_type: "task",
      entity_id: saved.id,
      title: saved.title,
    });
    if (archive && !$("task-drawer").hidden) closeDrawer();
    renderAll();
  } catch (err) {
    showToast("Erreur archivage : " + err.message, true);
  }
}

/* ==================== HISTORIQUE D'ACTIVITE (page) ==================== */
function activityItemHtml(a, email) {
  const rb = Array.isArray(a.read_by) ? a.read_by : [];
  const isUnread = a.actor_email !== email && !rb.includes(email);
  const idChip = a.entity_id ? `<span class="badge neutral mono">${esc(a.entity_id)}</span>` : "";
  const detail = [a.title, a.detail].filter(Boolean).join(" — ");
  return `<div class="activity-item${isUnread ? " unread" : ""}" data-act-id="${esc(a.id)}" data-act-type="${esc(a.entity_type || "")}" data-act-entity="${esc(a.entity_id || "")}">
    <div class="activity-top">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${ownerBadge(a.actor_role)}${idChip}</div>
      <span class="activity-time">${esc(fmtRelativeTime(a.created_at))}</span>
    </div>
    <div class="activity-action">${esc(a.action || "Mise à jour")}</div>
    ${detail ? `<div class="activity-detail">${esc(detail)}</div>` : ""}
  </div>`;
}

function openActivityTarget(eType, eId) {
  if (eType === "task" && eId && (state.data?.tasks || []).some((t) => t.id === eId)) openTaskDrawer(eId);
  else if (eType === "pointage") activateTab("pointage");
  else if (eType === "publication" || eType === "communication") activateTab("publications");
  else if (["patent", "startup", "risk", "meeting"].includes(eType)) activateTab("ip");
}

function renderActivityView() {
  const container = $("view-activity-list");
  if (!container) return;
  const list = [...(state.data?.activity_log || [])].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  const email = state.user?.email || "";
  if (!list.length) {
    container.innerHTML = '<div class="empty-state">Aucune activité enregistrée.</div>';
    return;
  }
  container.innerHTML = list.map((a) => activityItemHtml(a, email)).join("");
  container.querySelectorAll(".activity-item").forEach((el) => {
    el.addEventListener("click", async () => {
      const actId = el.dataset.actId;
      if (actId && email) await state.store.markActivityRead([actId], email);
      openActivityTarget(el.dataset.actType, el.dataset.actEntity);
    });
  });
}

/* ==================== TASK DRAWER : HISTORY TIMELINE ==================== */
function renderDrawerHistory() {
  const t = (state.data?.tasks || []).find((x) => x.id === state.activeTaskId);
  const c = $("history-list");
  if (!c) return;
  if (!t) { c.innerHTML = ""; $("d-hist-count").textContent = "0"; return; }
  const hist = (state.data?.activity_log || [])
    .filter((a) => a.entity_type === "task" && a.entity_id === t.id)
    .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))
    .slice(0, 30);
  $("d-hist-count").textContent = String(hist.length);
  c.innerHTML = hist.length
    ? hist.map((h) => `<div class="history-item">
        <div class="history-top">
          ${ownerBadge(h.actor_role)}
          <span class="history-action">${esc(h.action || "Mise à jour")}</span>
          <span class="history-time">${esc(fmtRelativeTime(h.created_at))}</span>
        </div>
      </div>`).join("")
    : '<div class="empty-state">Aucune modification enregistrée pour cette tâche.</div>';
}

/* ==================== TASK & SUBTASKS DRAWER ==================== */
function openNewTaskDrawer(defaultCol = "todo", defaultType = "Tâche") {
  state.isNewTask = true;
  state.activeTaskId = null;
  state.newTaskType = defaultType;
  populateAxeSelects();
  $("d-id").textContent = "NOUVELLE";
  $("d-alert-badge").className = "badge info";
  $("d-alert-badge").textContent = defaultType === "Jalon" ? "Jalon" : "Création";
  $("drawer-title-heading").textContent = defaultType === "Jalon" ? "Nouveau jalon" : "Nouvelle tâche";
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
  $("btn-archive-task").hidden = true;
  $("section-subtasks").hidden = true;
  $("section-quick-log").hidden = true;
  $("section-comments").hidden = true;
  $("section-history").hidden = true;
  $("history-list").innerHTML = "";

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
  $("btn-archive-task").hidden = false;
  $("btn-archive-task").textContent = t.archived ? "Restaurer" : "Archiver";
  $("section-subtasks").hidden = false;
  $("section-quick-log").hidden = false;
  $("section-comments").hidden = false;
  $("section-history").hidden = false;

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

  renderDrawerHistory();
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
      const target = nextSubs.find((s) => s.id === cb.dataset.toggleSt);
      const doneCnt = nextSubs.filter((s) => s.done).length;
      await updateSubtasks(t, nextSubs, `${cb.checked ? "Sous-tâche cochée" : "Sous-tâche rouverte"} (${doneCnt}/${nextSubs.length})`, target?.title || "");
    });
  });

  $("subtask-list").querySelectorAll("[data-del-st]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const removed = subs.find((s) => s.id === btn.dataset.delSt);
      const nextSubs = subs.filter((s) => s.id !== btn.dataset.delSt);
      await updateSubtasks(t, nextSubs, "Sous-tâche supprimée", removed?.title || "");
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

async function updateSubtasks(task, nextSubs, actionLabel = "Sous-tâche mise à jour", detailText = "") {
  let nextPct = Number(task.progress_pct || 0);
  if (task.auto_progress !== false) {
    const done = nextSubs.filter((s) => s.done).length;
    nextPct = nextSubs.length ? Math.round((done / nextSubs.length) * 100) : nextPct;
  }
  $("t-progress").value = nextPct;
  $("t-progress-val").textContent = `${nextPct} %`;
  try {
    await state.store.saveTask({ ...task, subtasks: nextSubs, progress_pct: nextPct });
    recordAndNotify({
      event_group: "subtasks",
      action: actionLabel,
      entity_type: "task",
      entity_id: task.id,
      title: task.title,
      detail: detailText,
    });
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
    recordAndNotify({
      event_group: "other",
      action: `Article modifié (${$("pe-status").value})`,
      entity_type: "publication",
      entity_id: p.id,
      title: $("pe-title").value.trim(),
    });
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
    const newMtgId = `M${String(nextNum).padStart(2, "0")}-${Date.now().toString(36).slice(-3)}`;
    await state.store.saveEntity("meetings", {
      id: newMtgId,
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
    recordAndNotify({
      event_group: "other",
      action: "Nouvelle réunion ajoutée",
      entity_type: "meeting",
      entity_id: newMtgId,
      title: $("mn-topic").value.trim(),
    });
  });
}

/* ==================== NOTIFICATIONS & MOBILE PUSH ==================== */
function fmtRelativeTime(iso) {
  if (!iso) return "";
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (Number.isNaN(diffMin)) return fmtDateTime(iso);
  if (diffMin < 1) return "À l'instant";
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `Il y a ${diffH} h`;
  return fmtDateTime(iso);
}

function unreadActivities() {
  const email = state.user?.email || "";
  return (state.data?.activity_log || []).filter((a) => {
    const rb = Array.isArray(a.read_by) ? a.read_by : [];
    return a.actor_email !== email && !rb.includes(email);
  });
}

function renderNotifBadgeAndFeed() {
  const list = [...(state.data?.activity_log || [])].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  const unread = unreadActivities();
  const badge = $("notif-badge");
  badge.textContent = unread.length > 9 ? "9+" : String(unread.length);
  badge.hidden = unread.length === 0;
  $("ntab-unread").textContent = String(unread.length);

  const perm = getBrowserNotificationState();
  const quickBtn = $("btn-browser-notif-quick");
  const fullStatus = $("browser-notif-status");
  if (perm === "granted") {
    quickBtn.textContent = "Alertes navigateur actives";
    quickBtn.disabled = true;
    fullStatus.className = "badge ok";
    fullStatus.textContent = "Activé";
  } else if (perm === "denied") {
    quickBtn.textContent = "Alertes bloquées (navigateur)";
    quickBtn.disabled = true;
    fullStatus.className = "badge danger";
    fullStatus.textContent = "Bloqué";
  } else if (perm === "unsupported") {
    quickBtn.hidden = true;
    fullStatus.className = "badge neutral";
    fullStatus.textContent = "Non supporté";
  } else {
    quickBtn.textContent = "Activer alertes navigateur";
    quickBtn.disabled = false;
    fullStatus.className = "badge warn";
    fullStatus.textContent = "Désactivé";
  }

  const email = state.user?.email || "";
  const container = $("activity-list");
  if (!list.length) {
    container.innerHTML = '<div class="empty-state">Aucune activité récente enregistrée.</div>';
    return;
  }

  container.innerHTML = list.map((a) => activityItemHtml(a, email)).join("");

  container.querySelectorAll(".activity-item").forEach((el) => {
    el.addEventListener("click", async () => {
      const actId = el.dataset.actId;
      const eType = el.dataset.actType;
      const eId = el.dataset.actEntity;
      if (actId && state.user?.email) {
        await state.store.markActivityRead([actId], state.user.email);
      }
      closeNotifDrawer();
      if (eType === "task" && eId && (state.data?.tasks || []).some((t) => t.id === eId)) {
        openTaskDrawer(eId);
      } else if (eType === "pointage") {
        activateTab("pointage");
      } else if (eType === "publication" || eType === "communication") {
        activateTab("publications");
      } else if (["patent", "startup", "risk", "meeting"].includes(eType)) {
        activateTab("ip");
      }
    });
  });
}

function updateNtfyDeepLink() {
  const topic = ($("ns-my-topic").value || "").trim();
  const server = ($("ns-ntfy-server").value || "https://ntfy.sh").trim().replace(/\/+$/, "");
  const host = server.replace(/^https?:\/\//, "");
  const link = $("link-open-ntfy");
  if (topic) {
    link.href = `https://${host}/${encodeURIComponent(topic)}`;
  } else {
    link.href = server || "https://ntfy.sh";
  }
}

function populateNotifSettingsForm() {
  const s = normalizeNotifSettings(state.data?.notif_settings);
  const isDoc = state.user?.role === "Doctorante";
  $("ns-enabled").checked = s.enabled !== false;
  $("ns-privacy").checked = s.privacy_mode !== false;
  $("ns-self").checked = Boolean(s.notify_self);
  $("ns-ntfy-enabled").checked = Boolean(s.ntfy_enabled);
  $("ns-my-topic-label").textContent = isDoc ? "Votre canal privé mobile (Doctorante)" : "Votre canal privé mobile (Encadrant)";
  $("ns-peer-topic-label").textContent = isDoc ? "Canal privé du binôme (Encadrant)" : "Canal privé du binôme (Doctorante)";
  $("ns-my-topic").value = isDoc ? (s.ntfy_topic_doctorante || "") : (s.ntfy_topic_encadrant || "");
  $("ns-peer-topic").value = isDoc ? (s.ntfy_topic_encadrant || "") : (s.ntfy_topic_doctorante || "");
  $("ns-ntfy-server").value = s.ntfy_server || "https://ntfy.sh";
  $("ns-ntfy-token").value = s.ntfy_token || "";
  $("ns-tg-enabled").checked = Boolean(s.telegram_enabled);
  $("ns-tg-token").value = s.telegram_bot_token || "";
  $("ns-tg-enc").value = s.telegram_chat_encadrant || "";
  $("ns-tg-doc").value = s.telegram_chat_doctorante || "";
  $("ev-tasks").checked = s.events.tasks !== false;
  $("ev-subtasks").checked = s.events.subtasks !== false;
  $("ev-comments").checked = s.events.comments !== false;
  $("ev-pointage").checked = s.events.pointage !== false;
  $("ev-other").checked = s.events.other !== false;
  state.notifDirty = false;
  updateNtfyDeepLink();
}

function readNotifSettingsForm() {
  const isDoc = state.user?.role === "Doctorante";
  const myTopic = $("ns-my-topic").value.trim();
  const peerTopic = $("ns-peer-topic").value.trim();
  return normalizeNotifSettings({
    enabled: $("ns-enabled").checked,
    privacy_mode: $("ns-privacy").checked,
    notify_self: $("ns-self").checked,
    ntfy_enabled: $("ns-ntfy-enabled").checked,
    ntfy_server: $("ns-ntfy-server").value.trim() || "https://ntfy.sh",
    ntfy_topic_encadrant: isDoc ? peerTopic : myTopic,
    ntfy_topic_doctorante: isDoc ? myTopic : peerTopic,
    ntfy_token: $("ns-ntfy-token").value.trim(),
    telegram_enabled: $("ns-tg-enabled").checked,
    telegram_bot_token: $("ns-tg-token").value.trim(),
    telegram_chat_encadrant: $("ns-tg-enc").value.trim(),
    telegram_chat_doctorante: $("ns-tg-doc").value.trim(),
    events: {
      tasks: $("ev-tasks").checked,
      subtasks: $("ev-subtasks").checked,
      comments: $("ev-comments").checked,
      pointage: $("ev-pointage").checked,
      other: $("ev-other").checked,
    },
  });
}

function activateNotifTab(tabKey) {
  state.notifTab = tabKey;
  $("ntab-activity").classList.toggle("active", tabKey === "activity");
  $("ntab-mobile").classList.toggle("active", tabKey === "mobile");
  $("npanel-activity").hidden = tabKey !== "activity";
  $("npanel-mobile").hidden = tabKey !== "mobile";
  if (tabKey === "mobile") populateNotifSettingsForm();
}

function openNotifDrawer(defaultTab = "activity") {
  closeDrawer();
  renderNotifBadgeAndFeed();
  activateNotifTab(defaultTab);
  $("notif-backdrop").hidden = false;
  $("notif-drawer").hidden = false;
}

function closeNotifDrawer() {
  $("notif-drawer").hidden = true;
  $("notif-backdrop").hidden = true;
  state.notifDirty = false;
}

/* ==================== VIEW SWITCHING (dynamic sidebar) ==================== */
const VIEWS = {
  overview: "Vue d'ensemble",
  agenda: "Échéances & agenda",
  calendar: "Calendrier",
  gantt: "Gantt — 36 mois de thèse",
  timeline: "Timeline semestrielle",
  activity: "Historique d'activité",
  kanban: "Tableau Kanban",
  focus: "Mes tâches",
  archive: "Archive des tâches",
  pointage: "Pointage & suivi du temps",
  deliverables: "Livrables de la thèse",
  publications: "Publications & communications",
  ip: "Valorisation : brevets, startups & risques",
};

function activateTab(tabKey) {
  if (!document.getElementById(`panel-${tabKey}`)) return;
  state.tab = tabKey;
  document.querySelectorAll(".nav-item").forEach((t) => {
    t.classList.toggle("active", t.dataset.view === tabKey);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabKey}`);
  });
  if (VIEWS[tabKey]) $("page-title").textContent = VIEWS[tabKey];
  // Close the mobile sidebar after navigation
  $("sidebar").classList.remove("open");
  $("sidebar-backdrop").hidden = true;
  window.scrollTo(0, 0);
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

  // Dynamic sidebar navigation
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.view));
  });
  $("btn-goto-pointage").addEventListener("click", () => activateTab("pointage"));

  // Sidebar groups (foldable sections)
  document.querySelectorAll(".sb-group-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const g = btn.closest(".sb-group");
      const collapsed = g.classList.toggle("collapsed");
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      persistSidebarGroups();
    });
  });
  $("btn-sb-collapse").addEventListener("click", () => {
    if (window.innerWidth < 1024) {
      $("sidebar").classList.remove("open");
      $("sidebar-backdrop").hidden = true;
      syncSidebarButton();
      return;
    }
    toggleSidebar();
  });
  document.querySelector(".sb-brand")?.addEventListener("click", () => {
    if (window.innerWidth >= 1024 && $("sidebar").classList.contains("rail")) {
      toggleSidebar();
    }
  });
  $("btn-sidebar").addEventListener("click", () => {
    const isOpen = $("sidebar").classList.toggle("open");
    $("sidebar-backdrop").hidden = !isOpen;
    syncSidebarButton();
  });
  $("sidebar-backdrop").addEventListener("click", () => {
    $("sidebar").classList.remove("open");
    $("sidebar-backdrop").hidden = true;
    syncSidebarButton();
  });
  window.addEventListener("resize", syncSidebarButton);

  // Command palette (Ctrl+K)
  $("btn-palette").addEventListener("click", openPalette);
  $("palette-backdrop").addEventListener("mousedown", (e) => {
    if (e.target === $("palette-backdrop")) closePalette();
  });
  $("palette-input").addEventListener("input", () => {
    filterPalette($("palette-input").value);
    renderPalette();
  });

  // Calendar navigation
  $("cal-prev").addEventListener("click", () => { state.calMonth = shiftMonth(state.calMonth, -1); renderCalendar(); });
  $("cal-next").addEventListener("click", () => { state.calMonth = shiftMonth(state.calMonth, 1); renderCalendar(); });
  $("cal-today").addEventListener("click", () => { state.calMonth = todayIso().slice(0, 7); renderCalendar(); });

  // Gantt filters
  ["g-axe", "g-owner", "g-sem"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("change", renderGantt);
  });
  const ghd = $("g-hide-done");
  if (ghd) ghd.addEventListener("change", renderGantt);

  // Timeline filters & new milestone
  ["tl-author", "tl-show-milestones", "tl-show-articles", "tl-show-chapters", "tl-show-ip"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("change", renderTimeline);
  });
  $("btn-new-milestone")?.addEventListener("click", () => openNewTaskDrawer("todo", "Jalon"));

  // Archive from the task drawer
  $("btn-archive-task").addEventListener("click", () => {
    if (!state.activeTaskId) return;
    const t = (state.data.tasks || []).find((x) => x.id === state.activeTaskId);
    if (t) toggleArchiveTask(t.id, !t.archived);
  });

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
      const noteText = $("pt-note").value.trim();
      $("pt-note").value = "";
      $("pt-hours").value = "1";
      showToast(`Pointage enregistré (${fmtHours(hours)}).`);
      recordAndNotify({
        event_group: "pointage",
        action: `Pointage enregistré (+${fmtHours(hours)})`,
        entity_type: "pointage",
        entity_id: taskId || "",
        title: $("pt-category").value,
        detail: noteText,
      });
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
          type: state.newTaskType || "Tâche",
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
      recordAndNotify({
        event_group: "tasks",
        action: state.isNewTask ? "Nouvelle tâche créée" : "Tâche mise à jour",
        entity_type: "task",
        entity_id: saved.id,
        title: saved.title,
      });
      closeDrawer();
    } catch (err) {
      showToast("Erreur sauvegarde : " + err.message, true);
    }
  });

  $("btn-delete-task").addEventListener("click", async () => {
    if (!state.activeTaskId) return;
    if (!confirm(`Supprimer définitivement la tâche ${state.activeTaskId} ?`)) return;
    const deletedId = state.activeTaskId;
    const deletedTask = (state.data.tasks || []).find((x) => x.id === deletedId);
    try {
      await state.store.deleteTask(deletedId);
      closeDrawer();
      showToast("Tâche supprimée.");
      recordAndNotify({
        event_group: "tasks",
        action: "Tâche supprimée",
        entity_type: "task",
        entity_id: deletedId,
        title: deletedTask?.title || "",
      });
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
    await updateSubtasks(t, nextSubs, "Sous-tâche ajoutée", title);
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
    recordAndNotify({
      event_group: "pointage",
      action: `Pointage rapide (+${fmtHours(hours)})`,
      entity_type: "task",
      entity_id: t.id,
      title: t.title,
      detail: note,
    });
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
    recordAndNotify({
      event_group: "comments",
      action: "Nouveau commentaire",
      entity_type: "task",
      entity_id: t.id,
      title: t.title,
      detail: text,
    });
  });

  // Notifications drawer controls
  $("btn-notif").addEventListener("click", () => openNotifDrawer("activity"));
  $("notif-close").addEventListener("click", closeNotifDrawer);
  $("notif-backdrop").addEventListener("click", closeNotifDrawer);
  $("ntab-activity").addEventListener("click", () => activateNotifTab("activity"));
  $("ntab-mobile").addEventListener("click", () => activateNotifTab("mobile"));

  $("btn-mark-all-read").addEventListener("click", async () => {
    const ids = unreadActivities().map((a) => a.id);
    if (!ids.length) { showToast("Tout est déjà lu."); return; }
    await state.store.markActivityRead(ids, state.user?.email);
    showToast("Toutes les notifications marquées lues.");
  });

  const handleBrowserNotifPerm = async () => {
    const perm = await requestBrowserNotificationPermission();
    renderNotifBadgeAndFeed();
    if (perm === "granted") showToast("Alertes navigateur activées sur cet appareil.");
    else if (perm === "denied") showToast("Autorisation refusée dans les réglages du navigateur.", true);
  };
  $("btn-browser-notif-quick").addEventListener("click", handleBrowserNotifPerm);
  $("btn-browser-notif").addEventListener("click", handleBrowserNotifPerm);

  $("notif-settings-form").addEventListener("input", () => {
    state.notifDirty = true;
    updateNtfyDeepLink();
  });

  $("btn-gen-topics").addEventListener("click", () => {
    const isDoc = state.user?.role === "Doctorante";
    const tEnc = generatePrivateTopic("Encadrant");
    const tDoc = generatePrivateTopic("Doctorante");
    $("ns-my-topic").value = isDoc ? tDoc : tEnc;
    $("ns-peer-topic").value = isDoc ? tEnc : tDoc;
    $("ns-ntfy-enabled").checked = true;
    state.notifDirty = true;
    updateNtfyDeepLink();
    showToast("2 canaux privés générés — cliquez sur Enregistrer.");
  });

  const copyField = async (inputId) => {
    const val = $(inputId).value.trim();
    if (!val) { showToast("Aucun canal à copier.", true); return; }
    try {
      await navigator.clipboard.writeText(val);
      showToast("Canal copié dans le presse-papiers.");
    } catch (_err) {
      $(inputId).select();
      showToast("Sélectionnez et copiez : " + val);
    }
  };
  $("btn-copy-my-topic").addEventListener("click", () => copyField("ns-my-topic"));
  $("btn-copy-peer-topic").addEventListener("click", () => copyField("ns-peer-topic"));

  $("btn-test-ntfy").addEventListener("click", async () => {
    const settings = readNotifSettingsForm();
    if (state.mode === "demo") {
      showToast("Mode démo : en mode réel, un push ntfy part vers votre téléphone.");
      return;
    }
    const res = await dispatchMobilePush(
      {
        actor_role: state.user?.role || "Encadrant",
        event_group: "other",
        action: "Notification de test réussie",
        entity_id: "TEST",
        title: "Test mobile ntfy",
      },
      settings,
      { isTest: true, onlyChannel: "ntfy", forceTargetRole: state.user?.role }
    );
    if (res.sent > 0) showToast("Test ntfy envoyé ! Vérifiez votre téléphone.");
    else showToast(res.errors[0] || "Renseignez votre canal privé ntfy d'abord.", true);
  });

  $("btn-test-tg").addEventListener("click", async () => {
    const settings = readNotifSettingsForm();
    if (state.mode === "demo") {
      showToast("Mode démo : en mode réel, un message Telegram part vers votre chat.");
      return;
    }
    const res = await dispatchMobilePush(
      {
        actor_role: state.user?.role || "Encadrant",
        event_group: "other",
        action: "Test Telegram réussi",
        entity_id: "TEST",
        title: "Test mobile Telegram",
      },
      settings,
      { isTest: true, onlyChannel: "telegram", forceTargetRole: state.user?.role }
    );
    if (res.sent > 0) showToast("Test Telegram envoyé !");
    else showToast(res.errors[0] || "Renseignez Bot Token et Chat ID.", true);
  });

  $("notif-settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const nextSettings = readNotifSettingsForm();
      await state.store.saveNotifSettings(nextSettings);
      state.notifDirty = false;
      showToast("Réglages de notifications enregistrés.");
    } catch (err) {
      showToast("Erreur sauvegarde réglages : " + err.message, true);
    }
  });

  // Modal close
  $("modal-close").addEventListener("click", closeModal);
  $("modal-backdrop").addEventListener("click", closeModal);
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "b") {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "k") {
      e.preventDefault();
      if (paletteState.open) closePalette();
      else openPalette();
      return;
    }
    if (paletteState.open) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        paletteState.sel = Math.min(paletteState.filtered.length - 1, paletteState.sel + 1);
        renderPalette();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        paletteState.sel = Math.max(0, paletteState.sel - 1);
        renderPalette();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        activatePaletteItem(paletteState.sel);
        return;
      }
      if (e.key === "Escape") {
        closePalette();
        return;
      }
      return;
    }
    if (e.key === "Escape") {
      if (!$("modal-box").hidden) closeModal();
      else if (!$("notif-drawer").hidden) closeNotifDrawer();
      else if (!$("task-drawer").hidden) closeDrawer();
      else if (!$("sidebar").classList.contains("open")) {
        // nothing
      } else {
        $("sidebar").classList.remove("open");
        $("sidebar-backdrop").hidden = true;
      }
    }
  });
}

/* ==================== SIDEBAR PREFERENCES ==================== */
function persistSidebarGroups() {
  try {
    const collapsed = [...document.querySelectorAll(".sb-group.collapsed")].map((g) => g.dataset.group);
    localStorage.setItem("phd-sidebar-groups", JSON.stringify(collapsed));
  } catch (_e) {}
}

function syncSidebarButton() {
  const sb = $("sidebar");
  const btn = $("btn-sb-collapse");
  if (!sb || !btn) return;
  if (window.innerWidth < 1024) {
    btn.textContent = "✕";
    btn.setAttribute("aria-label", "Fermer le menu");
    btn.setAttribute("title", "Fermer le menu");
    btn.setAttribute("aria-expanded", sb.classList.contains("open") ? "true" : "false");
  } else {
    const isRail = sb.classList.contains("rail");
    btn.textContent = isRail ? "»" : "«";
    btn.setAttribute("aria-label", isRail ? "Déplier la barre latérale" : "Replier la barre latérale");
    btn.setAttribute("title", isRail ? "Déplier (Ctrl+B)" : "Replier (Ctrl+B)");
    btn.setAttribute("aria-expanded", isRail ? "false" : "true");
  }
}

function toggleSidebar() {
  const sb = $("sidebar");
  if (!sb) return;
  if (window.innerWidth < 1024) {
    const isOpen = sb.classList.toggle("open");
    $("sidebar-backdrop").hidden = !isOpen;
  } else {
    const rail = sb.classList.toggle("rail");
    try { localStorage.setItem("phd-sidebar-rail", rail ? "1" : "0"); } catch (_e) {}
  }
  syncSidebarButton();
}

function restoreSidebarPrefs() {
  try {
    if (localStorage.getItem("phd-sidebar-rail") === "1") {
      $("sidebar").classList.add("rail");
    }
    const collapsed = JSON.parse(localStorage.getItem("phd-sidebar-groups") || "[]");
    (collapsed || []).forEach((g) => {
      const el = document.querySelector(`.sb-group[data-group="${g}"]`);
      if (el) {
        el.classList.add("collapsed");
        const t = el.querySelector(".sb-group-toggle");
        if (t) t.setAttribute("aria-expanded", "false");
      }
    });
  } catch (_e) {}
  syncSidebarButton();
}

/* ==================== COMMAND PALETTE (Ctrl+K) ==================== */
const paletteState = { open: false, items: [], filtered: [], sel: 0 };

function buildPaletteItems() {
  const items = [];
  Object.entries(VIEWS).forEach(([key, label]) => {
    items.push({ group: "Navigation", id: key, label, hint: "Aller à", type: "view", key });
  });
  items.push({ group: "Actions", id: "+T", label: "Nouvelle tâche", hint: "Créer", type: "action", action: "new-task" });
  activeTasks().forEach((t) => {
    items.push({ group: "Tâches", id: t.id, label: `${t.id} — ${t.title}`, hint: t.owner, type: "task", key: t.id });
  });
  (state.data?.publications || []).forEach((p) => {
    items.push({ group: "Publications", id: p.id, label: `${p.id} — ${String(p.title || "").slice(0, 90)}`, hint: p.status || "", type: "pub" });
  });
  (state.data?.communications || []).forEach((cm) => {
    items.push({ group: "Communications", id: cm.id, label: `${cm.id} — ${String(cm.title || "").slice(0, 90)}`, hint: cm.status || "", type: "comm" });
  });
  (state.data?.patents || []).forEach((b) => {
    items.push({ group: "Brevets", id: b.id, label: `${b.id} — ${String(b.title || "").slice(0, 90)}`, hint: b.status || "", type: "patent" });
  });
  (state.data?.startups || []).forEach((s) => {
    items.push({ group: "Startups", id: s.id, label: `${s.id} — ${String(s.title || "").slice(0, 90)}`, hint: s.stage || "", type: "startup" });
  });
  (state.data?.risks || []).forEach((r) => {
    items.push({ group: "Risques", id: r.id, label: `${r.id} — ${String(r.title || "").slice(0, 90)}`, hint: r.status || "", type: "risk" });
  });
  (state.data?.meetings || []).forEach((mt) => {
    items.push({ group: "Réunions", id: mt.id, label: `${mt.id} — ${String(mt.topic || "").slice(0, 90)}`, hint: mt.date || "", type: "meeting" });
  });
  return items;
}

function filterPalette(q) {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  let items = paletteState.items;
  if (words.length) {
    items = items.filter((it) =>
      words.every((w) =>
        String(it.label).toLowerCase().includes(w) || String(it.id).toLowerCase().includes(w)
      )
    );
  }
  const capPerGroup = words.length ? 100 : 8;
  const counts = {};
  paletteState.filtered = items.filter((it) => {
    counts[it.group] = (counts[it.group] || 0) + 1;
    return counts[it.group] <= capPerGroup;
  });
  paletteState.sel = 0;
}

function renderPalette() {
  const c = $("palette-results");
  if (!c) return;
  const q = $("palette-input").value.trim();
  if (!paletteState.filtered.length) {
    c.innerHTML = `<div class="palette-empty">Aucun résultat pour « ${esc(q)} »</div>`;
    return;
  }
  let lastGroup = "";
  c.innerHTML = paletteState.filtered.map((it, i) => {
    const gh = it.group !== lastGroup ? `<div class="palette-group">${esc(it.group)}</div>` : "";
    lastGroup = it.group;
    return `${gh}<button class="palette-item${i === paletteState.sel ? " sel" : ""}" data-pi="${i}" type="button">
      <span class="pi-id">${esc(it.id)}</span>
      <span class="pi-label">${esc(it.label)}</span>
      <span class="pi-hint">${esc(it.hint || "")}</span>
    </button>`;
  }).join("");
  c.querySelectorAll(".palette-item").forEach((el) => {
    el.addEventListener("click", () => activatePaletteItem(Number(el.dataset.pi)));
    el.addEventListener("mousemove", () => {
      const i = Number(el.dataset.pi);
      if (i !== paletteState.sel) {
        paletteState.sel = i;
        renderPalette();
      }
    });
  });
  const selEl = c.querySelector(".palette-item.sel");
  if (selEl) selEl.scrollIntoView({ block: "nearest" });
}

function activatePaletteItem(i) {
  const it = paletteState.filtered[i];
  if (!it) return;
  closePalette();
  if (it.type === "view") activateTab(it.key);
  else if (it.type === "task") openTaskDrawer(it.key);
  else if (it.type === "action" && it.action === "new-task") openNewTaskDrawer("todo");
  else if (it.type === "pub" || it.type === "comm") activateTab("publications");
  else if (it.type === "meeting") activateTab("ip");
  else if (["patent", "startup", "risk"].includes(it.type)) activateTab("ip");
}

function openPalette() {
  paletteState.items = buildPaletteItems();
  $("palette-input").value = "";
  filterPalette("");
  renderPalette();
  $("palette-backdrop").hidden = false;
  paletteState.open = true;
  $("palette-input").focus();
}

function closePalette() {
  $("palette-backdrop").hidden = true;
  paletteState.open = false;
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
  onNewActivity(newItems) {
    const myEmail = state.user?.email || "";
    const privacyMode = state.data?.notif_settings?.privacy_mode !== false;
    newItems
      .filter((ev) => ev.actor_email && ev.actor_email !== myEmail)
      .slice(0, 3)
      .forEach((ev) => {
        showToast(`${ev.actor_role || "Équipe"} : ${ev.action}${ev.entity_id ? " (" + ev.entity_id + ")" : ""}`);
        showBrowserNotification(ev, privacyMode);
      });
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
    const reqTab = params?.get?.("tab") || params?.get?.("view");
    if (reqTab && ["kanban", "pointage", "overview", "deliverables", "publications", "ip", "agenda", "focus", "archive", "activity", "calendar", "gantt", "timeline"].includes(reqTab)) {
      activateTab(reqTab);
    }
    const reqTask = params?.get?.("openTask");
    if (reqTask) openTaskDrawer(reqTask);
    const reqNotif = params?.get?.("openNotif");
    if (reqNotif === "activity" || reqNotif === "mobile") openNotifDrawer(reqNotif);
  });
}

async function boot() {
  restoreSidebarPrefs();
  bindUIEvents();
  registerServiceWorker();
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
