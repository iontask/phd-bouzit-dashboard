/**
 * Firebase Web App configuration & strict 2-account allowlist.
 *
 * Replace the placeholder strings below with your Firebase project values
 * from Console Firebase -> Parametres du projet -> Vos applications (Web).
 * See FIREBASE_SETUP.md for the full 5-minute checklist.
 */

export const ALLOWED_USERS = {
  "t.med.amine@gmail.com": {
    role: "Encadrant",
    label: "Encadrant",
    initials: "MA",
  },
  "bouzitousmane@gmail.com": {
    role: "Doctorante",
    label: "Doctorante",
    initials: "OB",
  },
};

export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};

const PLACEHOLDER_TOKENS = ["YOUR_", "REPLACE_", "TODO", "CHANGE_ME"];

function isUsableValue(val) {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  return !PLACEHOLDER_TOKENS.some((tok) => upper.includes(tok));
}

export function isFirebaseConfigured() {
  return (
    isUsableValue(FIREBASE_CONFIG.apiKey) &&
    isUsableValue(FIREBASE_CONFIG.authDomain) &&
    isUsableValue(FIREBASE_CONFIG.projectId)
  );
}

export function getAuthorizedProfile(email) {
  if (typeof email !== "string") return null;
  const normalized = email.trim().toLowerCase();
  const profile = ALLOWED_USERS[normalized];
  if (!profile) return null;
  return { email: normalized, ...profile };
}
