/**
 * Persistence & Auth Layer for the private PhD Agile Dashboard.
 *
 * - FirebaseStore: dynamic Firebase Modular SDK v11.6.1 (Auth Google SSO +
 *   Cloud Firestore real-time onSnapshot). ZERO top-level CDN imports so
 *   offline / local demo mode never hangs.
 * - DemoStore: local-only sandbox backed by localStorage with 100% fictional
 *   generic placeholder records.
 */

import {
  FIREBASE_CONFIG,
  ALLOWED_USERS,
  getAuthorizedProfile,
} from "./firebase-config.js";
import {
  DEFAULT_NOTIF_SETTINGS,
  normalizeNotifSettings,
} from "./notifications.js";

const FIREBASE_VERSION = "11.6.1";
const DEMO_STORAGE_KEY = "phd-demo-sandbox-v2";

const ENTITY_COLLECTIONS = [
  "tasks",
  "time_logs",
  "publications",
  "communications",
  "patents",
  "startups",
  "risks",
  "meetings",
];

function emptyCollections() {
  return {
    meta: {
      title: "Suivi doctoral",
      start_date: "2026-11-01",
      end_date: "2029-11-01",
      duration_months: 36,
      imminent_days: 30,
      axes_labels: {},
      allowed_emails: Object.keys(ALLOWED_USERS),
    },
    tasks: [],
    time_logs: [],
    publications: [],
    communications: [],
    patents: [],
    startups: [],
    risks: [],
    meetings: [],
    activity_log: [],
    notif_settings: DEFAULT_NOTIF_SETTINGS(),
  };
}

function addDaysIso(baseIso, deltaDays) {
  const d = new Date(baseIso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function buildFictionalDemoData() {
  const today = todayIso();
  const nowIso = new Date().toISOString();
  const startIso = addDaysIso(today, -65);
  const endIso = addDaysIso(startIso, 1095);

  return {
    schema_version: 2,
    meta: {
      title: "Tableau de bord doctoral (Aperçu démo)",
      start_date: startIso,
      end_date: endIso,
      duration_months: 36,
      imminent_days: 30,
      axes_labels: {
        A1: "Revue de littérature",
        A2: "Données & prétraitement",
        A3: "Modélisation principale",
        A4: "Évaluation & validation",
        ENC: "Encadrement",
        VAL: "Valorisation",
      },
      allowed_emails: Object.keys(ALLOWED_USERS),
      generated_utc: nowIso,
    },
    tasks: [
      {
        id: "DEMO-01",
        axe: "A1",
        title: "Structurer le protocole de revue systématique et la grille d'extraction",
        type: "Rapport",
        owner: "Doctorante",
        month: 2,
        semester: "S1",
        planned_date: addDaysIso(today, -8),
        revised_date: null,
        done_date: null,
        status: "En cours",
        kanban_col: "doing",
        priority: "high",
        progress_pct: 50,
        auto_progress: true,
        estimated_hours: 16,
        link: "https://example.org/protocole-demo",
        comment: "Vérifier les critères d'inclusion avant le lancement du criblage complet.",
        subtasks: [
          { id: "st-1", title: "Définir les requêtes documentaires", done: true, assignee: "Doctorante", due_date: addDaysIso(today, -14) },
          { id: "st-2", title: "Valider la grille avec l'encadrant", done: true, assignee: "Encadrant", due_date: addDaysIso(today, -9) },
          { id: "st-3", title: "Tester sur un échantillon de 30 articles", done: false, assignee: "Doctorante", due_date: addDaysIso(today, 3) },
          { id: "st-4", title: "Rédiger la synthèse méthodologique", done: false, assignee: "Doctorante", due_date: addDaysIso(today, 7) },
        ],
        notes_log: [
          { id: "n-1", author: "t.med.amine@gmail.com", role: "Encadrant", created_at: addDaysIso(today, -3) + "T10:15:00Z", text: "Pensez à séparer les travaux empiriques des études conceptuelles." },
          { id: "n-2", author: "bouzitousmane@gmail.com", role: "Doctorante", created_at: addDaysIso(today, -1) + "T16:40:00Z", text: "C'est intégré dans la colonne « Type d'étude » de la grille." },
        ],
        order: 1,
        updated_by: "bouzitousmane@gmail.com",
        updated_at: nowIso,
      },
      {
        id: "DEMO-02",
        axe: "A2",
        title: "Auditer la qualité et la cohérence statistique du jeu de données pilote",
        type: "Dataset",
        owner: "Doctorante",
        month: 3,
        semester: "S1",
        planned_date: addDaysIso(today, 12),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "high",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 12,
        link: "",
        comment: "Contrôler les valeurs manquantes, doublons et distributions extrêmes.",
        subtasks: [
          { id: "st-5", title: "Générer le profil de valeurs manquantes", done: false, assignee: "Doctorante", due_date: addDaysIso(today, 5) },
          { id: "st-6", title: "Comparer les distributions de référence", done: false, assignee: "Doctorante", due_date: addDaysIso(today, 10) },
        ],
        notes_log: [],
        order: 2,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-03",
        axe: "ENC",
        title: "Relire la note de cadrage scientifique S1 et les objectifs de publication",
        type: "Validation",
        owner: "Encadrant",
        month: 2,
        semester: "S1",
        planned_date: addDaysIso(today, 4),
        revised_date: null,
        done_date: null,
        status: "En revue",
        kanban_col: "review",
        priority: "medium",
        progress_pct: 67,
        auto_progress: true,
        estimated_hours: 4,
        link: "",
        comment: "Préparer les arbitrages méthodologiques pour la réunion mensuelle.",
        subtasks: [
          { id: "st-7", title: "Lire la section problématique", done: true, assignee: "Encadrant", due_date: addDaysIso(today, -1) },
          { id: "st-8", title: "Annoter le calendrier cible", done: true, assignee: "Encadrant", due_date: today },
          { id: "st-9", title: "Valider le périmètre expérimental", done: false, assignee: "Encadrant", due_date: addDaysIso(today, 4) },
        ],
        notes_log: [],
        order: 3,
        updated_by: "t.med.amine@gmail.com",
        updated_at: nowIso,
      },
      {
        id: "DEMO-04",
        axe: "A2",
        title: "Obtenir l'autorisation d'accès à l'environnement de calcul sécurisé",
        type: "Infra",
        owner: "Partenaire",
        month: 3,
        semester: "S1",
        planned_date: addDaysIso(today, -2),
        revised_date: null,
        done_date: null,
        status: "Bloqué",
        kanban_col: "blocked",
        priority: "high",
        progress_pct: 25,
        auto_progress: false,
        estimated_hours: 3,
        link: "",
        comment: "En attente de la signature de la convention technique.",
        subtasks: [
          { id: "st-10", title: "Transmettre la fiche de sécurité", done: true, assignee: "Doctorante", due_date: addDaysIso(today, -10) },
          { id: "st-11", title: "Réceptionner les identifiants VPN", done: false, assignee: "Encadrant", due_date: addDaysIso(today, 6) },
        ],
        notes_log: [],
        order: 4,
        updated_by: "t.med.amine@gmail.com",
        updated_at: nowIso,
      },
      {
        id: "DEMO-05",
        axe: "A1",
        title: "Installer l'environnement reproductible (Git, tests automatisés, modèles)",
        type: "Code",
        owner: "Doctorante",
        month: 1,
        semester: "S1",
        planned_date: addDaysIso(today, -20),
        revised_date: null,
        done_date: addDaysIso(today, -22),
        status: "Terminé",
        kanban_col: "done",
        priority: "medium",
        progress_pct: 100,
        auto_progress: true,
        estimated_hours: 8,
        link: "",
        comment: "Dépôt configuré avec exécution reproductible.",
        subtasks: [
          { id: "st-12", title: "Créer l'arborescence projet", done: true, assignee: "Doctorante", due_date: addDaysIso(today, -24) },
          { id: "st-13", title: "Documenter le README d'installation", done: true, assignee: "Doctorante", due_date: addDaysIso(today, -22) },
        ],
        notes_log: [],
        order: 5,
        updated_by: "bouzitousmane@gmail.com",
        updated_at: nowIso,
      },
      {
        id: "DEMO-06",
        axe: "A3",
        title: "Implémenter le prototype de référence centralisé (baseline)",
        type: "Code",
        owner: "Doctorante",
        month: 4,
        semester: "S1",
        planned_date: addDaysIso(today, 45),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "medium",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 20,
        link: "",
        comment: "Servira de point de comparaison pour les variantes avancées.",
        subtasks: [],
        notes_log: [],
        order: 6,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-07",
        axe: "A3",
        title: "Conduire la première campagne d'expériences comparatives",
        type: "Expérience",
        owner: "Doctorante",
        month: 9,
        semester: "S2",
        planned_date: addDaysIso(today, 140),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "medium",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 30,
        link: "",
        comment: "",
        subtasks: [],
        notes_log: [],
        order: 7,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-08",
        axe: "VAL",
        title: "Rédiger l'ébauche de l'article de synthèse (Manuscrit 1)",
        type: "Article",
        owner: "Encadrant",
        month: 10,
        semester: "S2",
        planned_date: addDaysIso(today, 160),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "low",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 24,
        link: "",
        comment: "",
        subtasks: [],
        notes_log: [],
        order: 8,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-M1",
        axe: "ENC",
        title: "Bilan semestriel S1 et validation du plan de travail",
        type: "Jalon",
        owner: "Encadrant",
        month: 6,
        semester: "S1",
        planned_date: addDaysIso(startIso, 180),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "high",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 4,
        link: "",
        comment: "Revue des livrables et cadrage scientifique du semestre suivant.",
        subtasks: [],
        notes_log: [],
        order: 9,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-M2",
        axe: "A1",
        title: "Chapitres introductifs : contexte et état de l'art (v1)",
        type: "Chapitre de thèse",
        owner: "Doctorante",
        month: 12,
        semester: "S2",
        planned_date: addDaysIso(startIso, 360),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "medium",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 40,
        link: "",
        comment: "",
        subtasks: [],
        notes_log: [],
        order: 10,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-M3",
        axe: "ENC",
        title: "Bilan annuel n°2 et comité de suivi doctoral",
        type: "Jalon",
        owner: "Encadrant",
        month: 24,
        semester: "S4",
        planned_date: addDaysIso(startIso, 725),
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "high",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 6,
        link: "",
        comment: "",
        subtasks: [],
        notes_log: [],
        order: 11,
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "DEMO-M4",
        axe: "VAL",
        title: "Dépôt du manuscrit final et soutenance de thèse",
        type: "Jalon",
        owner: "Doctorante",
        month: 36,
        semester: "S6",
        planned_date: endIso,
        revised_date: null,
        done_date: null,
        status: "À faire",
        kanban_col: "todo",
        priority: "high",
        progress_pct: 0,
        auto_progress: true,
        estimated_hours: 12,
        link: "",
        comment: "Jalon final de clôture doctorale (exemple).",
        subtasks: [],
        notes_log: [],
        order: 12,
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    time_logs: [
      {
        id: "TL-1",
        date: today,
        user_email: "bouzitousmane@gmail.com",
        user_role: "Doctorante",
        task_id: "DEMO-01",
        axe: "A1",
        hours: 3.5,
        category: "Revue systématique",
        note: "Criblage de 18 résumés et mise à jour de la grille d'extraction.",
        created_at: nowIso,
      },
      {
        id: "TL-2",
        date: addDaysIso(today, -1),
        user_email: "t.med.amine@gmail.com",
        user_role: "Encadrant",
        task_id: "DEMO-03",
        axe: "ENC",
        hours: 1.5,
        category: "Réunion / Encadrement",
        note: "Relecture commentée de la note de cadrage et arbitrages S1.",
        created_at: nowIso,
      },
      {
        id: "TL-3",
        date: addDaysIso(today, -3),
        user_email: "bouzitousmane@gmail.com",
        user_role: "Doctorante",
        task_id: "DEMO-02",
        axe: "A2",
        hours: 4.0,
        category: "Données & Audit",
        note: "Contrôle exploratoire et génération des graphiques de distribution.",
        created_at: nowIso,
      },
      {
        id: "TL-4",
        date: addDaysIso(today, -12),
        user_email: "bouzitousmane@gmail.com",
        user_role: "Doctorante",
        task_id: "DEMO-05",
        axe: "A1",
        hours: 2.0,
        category: "Code & Expérimentation",
        note: "Initialisation de l'environnement et vérification des scripts.",
        created_at: nowIso,
      },
    ],
    publications: [
      {
        id: "P-DEMO-1",
        first_author: "Doctorante",
        title: "Article fictif de synthèse bibliographique",
        axe: "A1",
        venues: "Revue internationale A (exemple)",
        month: 6,
        semester: "S1",
        planned_date: addDaysIso(today, 110),
        real_date: null,
        decision_date: null,
        status: "Rédaction",
        quartile: "Q1",
        link: "",
        notes: "Entrée fictive de démonstration.",
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "E-DEMO-1",
        first_author: "Encadrant",
        title: "Article fictif méthodologique et benchmark",
        axe: "A3",
        venues: "Revue internationale B (exemple)",
        month: 12,
        semester: "S2",
        planned_date: addDaysIso(today, 220),
        real_date: null,
        decision_date: null,
        status: "Idée",
        quartile: "Q1",
        link: "",
        notes: "Entrée fictive de démonstration.",
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "P-DEMO-2",
        first_author: "Doctorante",
        title: "Article fictif d'expérimentation comparative",
        axe: "A3",
        venues: "Revue internationale C (exemple)",
        month: 22,
        semester: "S4",
        planned_date: addDaysIso(startIso, 665),
        real_date: null,
        decision_date: null,
        status: "Idée",
        quartile: "Q1",
        link: "",
        notes: "Entrée fictive de démonstration.",
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "P-DEMO-3",
        first_author: "Doctorante",
        title: "Article fictif de synthèse et perspectives",
        axe: "A4",
        venues: "Revue internationale D (exemple)",
        month: 34,
        semester: "S6",
        planned_date: addDaysIso(startIso, 1020),
        real_date: null,
        decision_date: null,
        status: "Idée",
        quartile: "Q2",
        link: "",
        notes: "Entrée fictive de démonstration.",
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    communications: [
      {
        id: "C-DEMO-1",
        first_author: "Doctorante",
        title: "Communication fictive — Premiers résultats exploratoires",
        event: "Conférence annuelle (exemple)",
        type: "Orale",
        month: 8,
        indicative_date: addDaysIso(today, 130),
        cfp_date: addDaysIso(today, 95),
        event_date: addDaysIso(today, 175),
        location: "Rabat (exemple)",
        status: "Repérée",
        link: "",
        notes: "",
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    patents: [
      {
        id: "B-DEMO-1",
        title: "Dispositif fictif de validation automatisée",
        linked_pub: "P-DEMO-1",
        protection: "Brevet national (exemple)",
        month: 5,
        planned_date: addDaysIso(today, 75),
        real_date: null,
        status: "Idée",
        inventors: "Équipe projet (exemple)",
        notes: "Déposer la demande de priorité avant la soumission de l'article lié.",
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    startups: [
      {
        id: "S-DEMO-1",
        title: "Plateforme SaaS pilote (exemple)",
        need: "Automatisation du diagnostic et suivi de performance.",
        clients: "Organisations pilotes",
        revenue_model: "Abonnement mensuel",
        research_blocks: "A2, A3",
        stage: "Idée",
        month: 18,
        milestone_date: addDaysIso(today, 380),
        milestone: "Entretiens exploratoires avec 10 décideurs.",
        hyp_clients: 12,
        hyp_arpu_mad: 24000,
        priority: "Prioritaire",
        risks: "Cycle d'adoption long.",
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    risks: [
      {
        id: "R-DEMO-1",
        title: "Retard d'accès à l'environnement de calcul (exemple)",
        axe: "A2",
        prob: 4,
        impact: 4,
        mitigation: "Poursuivre le développement sur un jeu réduit en local.",
        owner: "Encadrant",
        status: "Ouvert",
        notes: "",
        updated_by: "seed",
        updated_at: nowIso,
      },
      {
        id: "R-DEMO-2",
        title: "Délai de relecture des manuscrits (exemple)",
        axe: "VAL",
        prob: 3,
        impact: 3,
        mitigation: "Planifier des jalons intermédiaires 3 semaines avant soumission.",
        owner: "Doctorante",
        status: "Ouvert",
        notes: "",
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    meetings: [
      {
        id: "M-DEMO-1",
        date: addDaysIso(today, -7),
        type: "Suivi mensuel",
        participants: "Encadrant, Doctorante",
        topic: "Validation du protocole de revue et lancement de l'audit",
        decisions: "Prioriser DEMO-01 et DEMO-02 sur le sprint courant.",
        actions: "Finaliser l'échantillon test et partager le compte rendu.",
        owner: "Doctorante",
        action_due: addDaysIso(today, 3),
        action_status: "En cours",
        is_example: true,
        updated_by: "seed",
        updated_at: nowIso,
      },
    ],
    activity_log: [
      {
        id: "ACT-DEMO-1",
        actor_email: "bouzitousmane@gmail.com",
        actor_role: "Doctorante",
        event_group: "comments",
        action: "Nouveau commentaire",
        entity_type: "task",
        entity_id: "DEMO-01",
        title: "Structurer le protocole de revue systématique",
        detail: "Colonne « Type d'étude » intégrée dans la grille.",
        created_at: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
        read_by: ["bouzitousmane@gmail.com"],
      },
      {
        id: "ACT-DEMO-2",
        actor_email: "bouzitousmane@gmail.com",
        actor_role: "Doctorante",
        event_group: "pointage",
        action: "Pointage enregistré (+3,5 h)",
        entity_type: "task",
        entity_id: "DEMO-01",
        title: "Revue systématique",
        detail: "Criblage de 18 résumés et mise à jour de la grille.",
        created_at: new Date(Date.now() - 95 * 60 * 1000).toISOString(),
        read_by: ["bouzitousmane@gmail.com"],
      },
      {
        id: "ACT-DEMO-3",
        actor_email: "t.med.amine@gmail.com",
        actor_role: "Encadrant",
        event_group: "tasks",
        action: "Tâche déplacée → En revue",
        entity_type: "task",
        entity_id: "DEMO-03",
        title: "Relire la note de cadrage scientifique S1",
        detail: "",
        created_at: new Date(Date.now() - 22 * 3600 * 1000).toISOString(),
        read_by: ["t.med.amine@gmail.com"],
      },
    ],
    notif_settings: {
      ...DEFAULT_NOTIF_SETTINGS(),
      ntfy_enabled: true,
      ntfy_topic_encadrant: "phd-enc-demo-preview",
      ntfy_topic_doctorante: "phd-doc-demo-preview",
    },
  };
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeDocId(prefix) {
  return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
}

/**
 * Local-only Demo Sandbox store backed by localStorage.
 */
export function createDemoStore(callbacks) {
  let state = null;
  let activeEmail = "t.med.amine@gmail.com";

  function load() {
    try {
      const raw = localStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.meta && Array.isArray(parsed.tasks)) {
          return {
            ...emptyCollections(),
            ...parsed,
            activity_log: Array.isArray(parsed.activity_log) ? parsed.activity_log : [],
            notif_settings: normalizeNotifSettings(parsed.notif_settings),
          };
        }
      }
    } catch (_e) {
      // ignore corrupted sandbox storage
    }
    return buildFictionalDemoData();
  }

  function persist() {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch (_e) {
      // ignore quota errors
    }
    callbacks.onSyncState?.("demo");
    callbacks.onDataChange?.(deepClone(state));
  }

  return {
    mode: "demo",
    async init() {
      state = load();
      const profile = getAuthorizedProfile(activeEmail);
      callbacks.onSyncState?.("demo");
      callbacks.onAuthSuccess?.(profile);
      callbacks.onDataChange?.(deepClone(state));
    },
    async signInWithGoogle() {
      const profile = getAuthorizedProfile(activeEmail);
      callbacks.onAuthSuccess?.(profile);
      callbacks.onDataChange?.(deepClone(state));
    },
    switchDemoRole(role) {
      activeEmail = role === "Doctorante" ? "bouzitousmane@gmail.com" : "t.med.amine@gmail.com";
      callbacks.onAuthSuccess?.(getAuthorizedProfile(activeEmail));
    },
    resetDemo() {
      state = buildFictionalDemoData();
      persist();
    },
    async signOut() {
      callbacks.onSignedOut?.();
    },
    async saveTask(task) {
      const now = new Date().toISOString();
      const item = {
        ...deepClone(task),
        id: task.id || makeDocId("T"),
        updated_by: activeEmail,
        updated_at: now,
      };
      const idx = state.tasks.findIndex((t) => t.id === item.id);
      if (idx >= 0) state.tasks[idx] = item;
      else state.tasks.push(item);
      persist();
      return item;
    },
    async deleteTask(id) {
      state.tasks = state.tasks.filter((t) => t.id !== id);
      persist();
    },
    async addTimeLog(log) {
      const entry = {
        ...deepClone(log),
        id: log.id || makeDocId("TL"),
        user_email: log.user_email || activeEmail,
        user_role: log.user_role || getAuthorizedProfile(activeEmail).role,
        created_at: new Date().toISOString(),
      };
      state.time_logs.unshift(entry);
      persist();
      return entry;
    },
    async deleteTimeLog(id) {
      state.time_logs = state.time_logs.filter((l) => l.id !== id);
      persist();
    },
    async saveEntity(col, item) {
      if (!ENTITY_COLLECTIONS.includes(col)) throw new Error("Collection inconnue: " + col);
      const copy = {
        ...deepClone(item),
        id: item.id || makeDocId(col.slice(0, 1).toUpperCase()),
        updated_by: activeEmail,
        updated_at: new Date().toISOString(),
      };
      const arr = state[col];
      const idx = arr.findIndex((x) => x.id === copy.id);
      if (idx >= 0) arr[idx] = copy;
      else arr.push(copy);
      persist();
      return copy;
    },
    async deleteEntity(col, id) {
      if (!ENTITY_COLLECTIONS.includes(col)) throw new Error("Collection inconnue: " + col);
      state[col] = state[col].filter((x) => x.id !== id);
      persist();
    },
    async logActivity(event) {
      const actorEmail = event.actor_email || activeEmail;
      const actorRole = event.actor_role || getAuthorizedProfile(actorEmail)?.role || "Encadrant";
      const entry = {
        id: makeDocId("ACT"),
        actor_email: actorEmail,
        actor_role: actorRole,
        event_group: event.event_group || "other",
        action: event.action || "Mise à jour",
        entity_type: event.entity_type || "task",
        entity_id: event.entity_id || "",
        title: event.title || "",
        detail: event.detail || "",
        created_at: new Date().toISOString(),
        read_by: [actorEmail],
      };
      state.activity_log = [entry, ...(state.activity_log || [])].slice(0, 80);
      persist();
      return entry;
    },
    async markActivityRead(ids, email) {
      if (!Array.isArray(ids) || !ids.length || !email) return;
      const idSet = new Set(ids);
      state.activity_log = (state.activity_log || []).map((a) => {
        if (!idSet.has(a.id)) return a;
        const rb = Array.isArray(a.read_by) ? a.read_by : [];
        return rb.includes(email) ? a : { ...a, read_by: [...rb, email] };
      });
      persist();
    },
    async saveNotifSettings(settings) {
      state.notif_settings = normalizeNotifSettings(settings);
      persist();
      return state.notif_settings;
    },
    async importSeed(bundle) {
      if (!bundle || bundle.schema_version !== 2 || !Array.isArray(bundle.tasks)) {
        throw new Error("Fichier Seed invalide (schema_version=2 et tableau tasks requis).");
      }
      state = deepClone({
        ...emptyCollections(),
        ...bundle,
      });
      persist();
      return {
        tasks: state.tasks.length,
        publications: state.publications.length,
        communications: state.communications.length,
        patents: state.patents.length,
        startups: state.startups.length,
        risks: state.risks.length,
        meetings: state.meetings.length,
      };
    },
    exportBackup() {
      return deepClone(state);
    },
    destroy() {},
  };
}

/**
 * Production Firebase Store (Google SSO + real-time Cloud Firestore).
 */
export function createFirebaseStore(callbacks) {
  let appMod = null;
  let authMod = null;
  let fsMod = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let unsubs = [];
  let authUnsub = null;
  let snapshot = emptyCollections();
  let activityInitialized = false;
  let seenActivityIds = new Set();

  function stopDataListeners() {
    unsubs.forEach((fn) => {
      try { fn(); } catch (_e) {}
    });
    unsubs = [];
    activityInitialized = false;
    seenActivityIds = new Set();
  }

  function startDataListeners() {
    stopDataListeners();
    callbacks.onSyncState?.("syncing");
    let pending = ENTITY_COLLECTIONS.length + 3;

    function markLoaded() {
      pending = Math.max(0, pending - 1);
      if (pending === 0) callbacks.onSyncState?.("synced");
      callbacks.onDataChange?.(deepClone(snapshot));
    }

    const handleErr = (err) => {
      console.error("[Firestore listener error]", err);
      callbacks.onSyncState?.("error");
      callbacks.onError?.("Erreur de synchronisation Firestore : " + (err?.message || String(err)));
    };

    const metaRef = fsMod.doc(db, "meta", "config");
    unsubs.push(
      fsMod.onSnapshot(
        metaRef,
        (docSnap) => {
          if (docSnap.exists()) {
            snapshot.meta = { ...emptyCollections().meta, ...docSnap.data() };
          }
          markLoaded();
        },
        handleErr
      )
    );

    const notifRef = fsMod.doc(db, "meta", "notifications");
    unsubs.push(
      fsMod.onSnapshot(
        notifRef,
        (docSnap) => {
          snapshot.notif_settings = docSnap.exists()
            ? normalizeNotifSettings(docSnap.data())
            : DEFAULT_NOTIF_SETTINGS();
          markLoaded();
        },
        handleErr
      )
    );

    const actQuery = fsMod.query(
      fsMod.collection(db, "activity_log"),
      fsMod.orderBy("created_at", "desc"),
      fsMod.limit(80)
    );
    unsubs.push(
      fsMod.onSnapshot(
        actQuery,
        (querySnap) => {
          const items = [];
          const fresh = [];
          querySnap.forEach((d) => {
            const item = { id: d.id, ...d.data() };
            items.push(item);
            if (!seenActivityIds.has(item.id)) {
              seenActivityIds.add(item.id);
              if (activityInitialized) fresh.push(item);
            }
          });
          activityInitialized = true;
          snapshot.activity_log = items;
          markLoaded();
          if (fresh.length) {
            callbacks.onNewActivity?.(deepClone(fresh));
          }
        },
        (err) => {
          console.warn("[Activity listener warning]", err);
          markLoaded();
        }
      )
    );

    ENTITY_COLLECTIONS.forEach((colName) => {
      const colRef = fsMod.collection(db, colName);
      unsubs.push(
        fsMod.onSnapshot(
          colRef,
          (querySnap) => {
            const items = [];
            querySnap.forEach((d) => items.push({ id: d.id, ...d.data() }));
            snapshot[colName] = items;
            markLoaded();
          },
          handleErr
        )
      );
    });
  }

  async function withSaving(fn) {
    callbacks.onSyncState?.("saving");
    try {
      const res = await fn();
      callbacks.onSyncState?.("synced");
      return res;
    } catch (err) {
      callbacks.onSyncState?.("error");
      throw err;
    }
  }

  return {
    mode: "firebase",
    async init() {
      const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
      const [mApp, mAuth, mFs] = await Promise.all([
        import(`${base}/firebase-app.js`),
        import(`${base}/firebase-auth.js`),
        import(`${base}/firebase-firestore.js`),
      ]);
      appMod = mApp;
      authMod = mAuth;
      fsMod = mFs;

      const app = appMod.getApps().length
        ? appMod.getApp()
        : appMod.initializeApp(FIREBASE_CONFIG);
      auth = authMod.getAuth(app);
      db = fsMod.getFirestore(app);

      try {
        await authMod.getRedirectResult(auth);
      } catch (err) {
        console.warn("[Auth redirect warning]", err);
      }

      authUnsub = authMod.onAuthStateChanged(auth, async (user) => {
        if (!user) {
          currentUser = null;
          stopDataListeners();
          callbacks.onSignedOut?.();
          return;
        }
        const profile = user.emailVerified ? getAuthorizedProfile(user.email) : null;
        if (!profile) {
          const deniedEmail = user.email || "compte inconnu";
          currentUser = null;
          stopDataListeners();
          await authMod.signOut(auth);
          callbacks.onAuthDenied?.(deniedEmail);
          return;
        }
        currentUser = { ...profile, photoURL: user.photoURL || "" };
        callbacks.onAuthSuccess?.(currentUser);
        startDataListeners();
      });
    },
    async signInWithGoogle() {
      if (!auth || !authMod) throw new Error("Firebase non initialisé.");
      const provider = new authMod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      try {
        await authMod.signInWithPopup(auth, provider);
      } catch (err) {
        if (err && (err.code === "auth/popup-blocked" || err.code === "auth/cancelled-popup-request")) {
          await authMod.signInWithRedirect(auth, provider);
        } else {
          throw err;
        }
      }
    },
    async signOut() {
      stopDataListeners();
      if (auth && authMod) await authMod.signOut(auth);
    },
    async saveTask(task) {
      const id = task.id || makeDocId("T");
      const now = new Date().toISOString();
      const payload = {
        ...deepClone(task),
        id,
        updated_by: currentUser?.email || "unknown",
        updated_at: now,
      };
      await withSaving(() => fsMod.setDoc(fsMod.doc(db, "tasks", id), payload));
      return payload;
    },
    async deleteTask(id) {
      await withSaving(() => fsMod.deleteDoc(fsMod.doc(db, "tasks", id)));
    },
    async addTimeLog(log) {
      const id = log.id || makeDocId("TL");
      const payload = {
        ...deepClone(log),
        id,
        user_email: log.user_email || currentUser?.email || "unknown",
        user_role: log.user_role || currentUser?.role || "Encadrant",
        created_at: new Date().toISOString(),
      };
      await withSaving(() => fsMod.setDoc(fsMod.doc(db, "time_logs", id), payload));
      return payload;
    },
    async deleteTimeLog(id) {
      await withSaving(() => fsMod.deleteDoc(fsMod.doc(db, "time_logs", id)));
    },
    async saveEntity(col, item) {
      if (!ENTITY_COLLECTIONS.includes(col)) throw new Error("Collection inconnue: " + col);
      const id = item.id || makeDocId(col.slice(0, 1).toUpperCase());
      const payload = {
        ...deepClone(item),
        id,
        updated_by: currentUser?.email || "unknown",
        updated_at: new Date().toISOString(),
      };
      await withSaving(() => fsMod.setDoc(fsMod.doc(db, col, id), payload));
      return payload;
    },
    async deleteEntity(col, id) {
      if (!ENTITY_COLLECTIONS.includes(col)) throw new Error("Collection inconnue: " + col);
      await withSaving(() => fsMod.deleteDoc(fsMod.doc(db, col, id)));
    },
    async logActivity(event) {
      const id = makeDocId("ACT");
      const actorEmail = event.actor_email || currentUser?.email || "unknown";
      const actorRole = event.actor_role || currentUser?.role || "Encadrant";
      const payload = {
        id,
        actor_email: actorEmail,
        actor_role: actorRole,
        event_group: event.event_group || "other",
        action: event.action || "Mise à jour",
        entity_type: event.entity_type || "task",
        entity_id: event.entity_id || "",
        title: event.title || "",
        detail: event.detail || "",
        created_at: new Date().toISOString(),
        read_by: [actorEmail],
      };
      try {
        seenActivityIds.add(id);
        await fsMod.setDoc(fsMod.doc(db, "activity_log", id), payload);
      } catch (err) {
        console.warn("[logActivity skipped]", err);
      }
      return payload;
    },
    async markActivityRead(ids, email) {
      if (!Array.isArray(ids) || !ids.length || !email) return;
      try {
        const batch = fsMod.writeBatch(db);
        ids.slice(0, 80).forEach((id) => {
          batch.set(
            fsMod.doc(db, "activity_log", id),
            { read_by: fsMod.arrayUnion(email) },
            { merge: true }
          );
        });
        await batch.commit();
      } catch (err) {
        console.warn("[markActivityRead warning]", err);
      }
    },
    async saveNotifSettings(settings) {
      const payload = {
        ...normalizeNotifSettings(settings),
        updated_by: currentUser?.email || "unknown",
        updated_at: new Date().toISOString(),
      };
      await withSaving(() => fsMod.setDoc(fsMod.doc(db, "meta", "notifications"), payload));
      return payload;
    },
    async importSeed(bundle, userEmail) {
      if (!bundle || bundle.schema_version !== 2 || !Array.isArray(bundle.tasks)) {
        throw new Error("Fichier Seed invalide (schema_version=2 et tableau tasks requis).");
      }
      const ops = [];
      if (bundle.meta) {
        ops.push({
          ref: fsMod.doc(db, "meta", "config"),
          data: {
            ...deepClone(bundle.meta),
            imported_by: userEmail || currentUser?.email || "unknown",
            imported_at: new Date().toISOString(),
          },
        });
      }
      const counts = {};
      ENTITY_COLLECTIONS.forEach((col) => {
        const list = Array.isArray(bundle[col]) ? bundle[col] : [];
        counts[col] = list.length;
        list.forEach((item, idx) => {
          const id = String(item.id || `${col.slice(0, 2).toUpperCase()}-${idx + 1}`);
          ops.push({
            ref: fsMod.doc(db, col, id),
            data: { ...deepClone(item), id },
          });
        });
      });

      const CHUNK = 400;
      await withSaving(async () => {
        for (let i = 0; i < ops.length; i += CHUNK) {
          const batch = fsMod.writeBatch(db);
          ops.slice(i, i + CHUNK).forEach((op) => batch.set(op.ref, op.data));
          await batch.commit();
        }
      });
      return counts;
    },
    exportBackup() {
      return {
        schema_version: 2,
        ...deepClone(snapshot),
      };
    },
    destroy() {
      stopDataListeners();
      if (authUnsub) authUnsub();
    },
  };
}
