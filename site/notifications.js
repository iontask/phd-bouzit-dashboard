/**
 * Multi-layer notification engine:
 *  1. Browser / PWA native notifications (Service Worker with Notification fallback)
 *  2. Instant mobile push via ntfy JSON API (CORS *, supports French UTF-8 natively)
 *  3. Optional Telegram Bot push (CORS *)
 *
 * Privacy-first: "Mode discret" is ON by default so external push relays only
 * receive actor role, action verb and entity ID (no sensitive thesis titles).
 */

const DASHBOARD_URL = "https://iontask.github.io/phd-bouzit-dashboard/";

const GROUP_TAGS = {
  tasks: ["clipboard"],
  subtasks: ["white_check_mark"],
  comments: ["speech_balloon"],
  pointage: ["stopwatch"],
  other: ["bell"],
};

export function DEFAULT_NOTIF_SETTINGS() {
  return {
    enabled: true,
    privacy_mode: true,
    notify_self: false,
    ntfy_enabled: false,
    ntfy_server: "https://ntfy.sh",
    ntfy_topic_encadrant: "",
    ntfy_topic_doctorante: "",
    ntfy_token: "",
    telegram_enabled: false,
    telegram_bot_token: "",
    telegram_chat_encadrant: "",
    telegram_chat_doctorante: "",
    events: {
      tasks: true,
      subtasks: true,
      comments: true,
      pointage: true,
      other: true,
    },
  };
}

export function normalizeNotifSettings(raw) {
  const base = DEFAULT_NOTIF_SETTINGS();
  if (!raw || typeof raw !== "object") return base;
  return {
    ...base,
    ...raw,
    events: {
      ...base.events,
      ...(raw.events && typeof raw.events === "object" ? raw.events : {}),
    },
  };
}

export function generatePrivateTopic(role) {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const prefix = role === "Doctorante" ? "phd-doc-" : "phd-enc-";
  return prefix + hex;
}

export function buildPushPayload(event, privacyMode = true) {
  const actor = event.actor_role || "Équipe";
  const action = event.action || "Mise à jour";
  const idPart = event.entity_id ? ` (${event.entity_id})` : "";
  const title = `Suivi doctoral · ${actor}`;

  let message = `${action}${idPart}`;
  if (!privacyMode) {
    const extra = [event.title, event.detail].filter(Boolean).join(" — ").trim();
    if (extra) {
      const combined = `${message} : ${extra}`;
      message = combined.length > 160 ? combined.slice(0, 157) + "..." : combined;
    }
  }

  return {
    title,
    message,
    tags: GROUP_TAGS[event.event_group] || ["bell"],
    priority: event.event_group === "comments" ? 4 : 3,
    click: DASHBOARD_URL,
  };
}

export async function sendNtfyPush({ server, topic, token, title, message, priority, tags, click }) {
  const cleanTopic = String(topic || "").trim();
  if (!cleanTopic) return { ok: false, status: 0, error: "Canal ntfy manquant" };
  const baseUrl = String(server || "https://ntfy.sh").trim().replace(/\/+$/, "") || "https://ntfy.sh";
  const headers = { "Content-Type": "application/json" };
  if (token && String(token).trim()) {
    headers.Authorization = `Bearer ${String(token).trim()}`;
  }

  try {
    const res = await fetch(`${baseUrl}/`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        topic: cleanTopic,
        title,
        message,
        priority: priority || 3,
        tags: Array.isArray(tags) ? tags : ["bell"],
        click: click || DASHBOARD_URL,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: body || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, error: "" };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  }
}

export async function sendTelegramPush({ botToken, chatId, text }) {
  const token = String(botToken || "").trim();
  const chat = String(chatId || "").trim();
  if (!token || !chat) return { ok: false, status: 0, error: "Token ou Chat ID Telegram manquant" };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chat,
        text,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, status: res.status, error: body || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, error: "" };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  }
}

export async function dispatchMobilePush(event, rawSettings, opts = {}) {
  const settings = normalizeNotifSettings(rawSettings);
  const result = { attempted: 0, sent: 0, errors: [] };
  const isTest = Boolean(opts.isTest);

  if (!isTest) {
    if (!settings.enabled) return result;
    const grp = event.event_group || "other";
    if (settings.events && settings.events[grp] === false) return result;
  }

  let targets = [];
  if (opts.forceTargetRole) {
    targets = [opts.forceTargetRole];
  } else if (settings.notify_self) {
    targets = ["Encadrant", "Doctorante"];
  } else {
    targets = event.actor_role === "Encadrant" ? ["Doctorante"] : ["Encadrant"];
  }

  const payload = buildPushPayload(event, settings.privacy_mode !== false);
  const useNtfy = opts.onlyChannel ? opts.onlyChannel === "ntfy" : Boolean(settings.ntfy_enabled);
  const useTg = opts.onlyChannel ? opts.onlyChannel === "telegram" : Boolean(settings.telegram_enabled);

  const tasks = [];
  for (const role of targets) {
    if (useNtfy) {
      const topic = role === "Doctorante" ? settings.ntfy_topic_doctorante : settings.ntfy_topic_encadrant;
      if (topic && topic.trim()) {
        result.attempted += 1;
        tasks.push(
          sendNtfyPush({
            server: settings.ntfy_server,
            topic,
            token: settings.ntfy_token,
            ...payload,
          }).then((r) => {
            if (r.ok) result.sent += 1;
            else result.errors.push(`ntfy (${role}) : ${r.error}`);
          })
        );
      }
    }

    if (useTg) {
      const chatId = role === "Doctorante" ? settings.telegram_chat_doctorante : settings.telegram_chat_encadrant;
      if (settings.telegram_bot_token && chatId && chatId.trim()) {
        result.attempted += 1;
        tasks.push(
          sendTelegramPush({
            botToken: settings.telegram_bot_token,
            chatId,
            text: `${payload.title}\n${payload.message}\n${DASHBOARD_URL}`,
          }).then((r) => {
            if (r.ok) result.sent += 1;
            else result.errors.push(`Telegram (${role}) : ${r.error}`);
          })
        );
      }
    }
  }

  if (tasks.length) {
    await Promise.allSettled(tasks);
  }
  return result;
}

export async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  } catch (_err) {
    return null;
  }
}

export function getBrowserNotificationState() {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission; // "default" | "granted" | "denied"
}

export async function requestBrowserNotificationPermission() {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch (_err) {
    return Notification.permission || "denied";
  }
}

export async function showBrowserNotification(event, privacyMode = true) {
  if (getBrowserNotificationState() !== "granted") return false;
  const payload = buildPushPayload(event, privacyMode);
  const options = {
    body: payload.message,
    icon: "./icon.svg",
    badge: "./icon.svg",
    tag: event.id || `phd-${Date.now()}`,
    renotify: true,
    data: { url: "./", entity_id: event.entity_id || "", entity_type: event.entity_type || "" },
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(payload.title, options);
        return true;
      }
    }
  } catch (_err) {
    // fall back to window.Notification
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      try { window.focus(); } catch (_e) {}
      n.close();
    };
    return true;
  } catch (_err) {
    return false;
  }
}
