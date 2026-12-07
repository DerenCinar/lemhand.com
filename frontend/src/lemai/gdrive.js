// Real Google Drive API v3 client + dual browser OAuth2 engine for LemAI (lemhand.com/ai)
// Supports:
//   1. Google Identity Services (GIS) OAuth2 Token Client when a Web Client ID is configured
//      (via VITE_GOOGLE_CLIENT_ID or saved in Settings / Permissions).
//   2. Zero-config Firebase isolated secondary-app GoogleAuthProvider (project: lemhand-6de2a),
//      which never disturbs the user's primary LemHand Firebase Auth session.

import { initializeApp, getApps } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { firebaseConfig } from "../firebase.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const SCOPE_READ = "https://www.googleapis.com/auth/drive.readonly";
const SCOPE_WRITE = "https://www.googleapis.com/auth/drive.file";
const SCOPE_PROFILE = "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";

const SESSION_KEY = "lemai_gdrive_session_v1";
const CLIENT_ID_KEY = "lemai_gdrive_client_id_v1";
const DEFAULT_GOOGLE_CLIENT_ID = "148302455321-ia7ksknut5euadchpnqa3jv78d6qvoc9.apps.googleusercontent.com";

const MIME_GDOC = "application/vnd.google-apps.document";
const MIME_GSHEET = "application/vnd.google-apps.spreadsheet";
const MIME_GSLIDE = "application/vnd.google-apps.presentation";
const MIME_GFOLDER = "application/vnd.google-apps.folder";

let _driveFirebaseAuth = null;
let _gisScriptPromise = null;

function getDriveFirebaseAuth() {
  if (_driveFirebaseAuth) return _driveFirebaseAuth;
  const existing = getApps().find((a) => a.name === "lemai-gdrive");
  const driveApp = existing || initializeApp(firebaseConfig, "lemai-gdrive");
  _driveFirebaseAuth = getAuth(driveApp);
  return _driveFirebaseAuth;
}

export function getSavedGoogleClientId() {
  try {
    const stored = (localStorage.getItem(CLIENT_ID_KEY) || "").trim();
    if (stored) return stored;
  } catch { /* ignore */ }
  try {
    const envId = (import.meta?.env?.VITE_GOOGLE_CLIENT_ID || "").trim();
    if (envId) return envId;
  } catch { /* ignore */ }
  return DEFAULT_GOOGLE_CLIENT_ID;
}

export function getCustomGoogleClientIdOverride() {
  try {
    return (localStorage.getItem(CLIENT_ID_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setSavedGoogleClientId(clientId) {
  const clean = String(clientId || "").trim();
  try {
    if (clean) localStorage.setItem(CLIENT_ID_KEY, clean);
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch { /* ignore */ }
  return clean;
}

export function loadDriveSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.accessToken) return null;
    if (parsed.expiresAt && Date.now() > parsed.expiresAt - 60_000) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveDriveSession(session) {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* ignore */ }
}

export function hasWriteScope(session = loadDriveSession()) {
  if (!session?.scopes) return false;
  return session.scopes.includes(SCOPE_WRITE) || session.scopes.includes("https://www.googleapis.com/auth/drive");
}

function loadGisScript() {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required for Google OAuth."));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (_gisScriptPromise) return _gisScriptPromise;
  _gisScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      _gisScriptPromise = null;
      reject(new Error("Could not load Google Identity Services (accounts.google.com/gsi/client)."));
    };
    document.head.appendChild(script);
  });
  return _gisScriptPromise;
}

async function fetchGoogleUserInfo(accessToken) {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return { email: "", name: "" };
    const data = await res.json();
    return { email: data.email || "", name: data.name || data.email || "" };
  } catch {
    return { email: "", name: "" };
  }
}

async function connectViaGis(clientId, { write = false } = {}) {
  await loadGisScript();
  const scopes = write ? `${SCOPE_READ} ${SCOPE_WRITE} ${SCOPE_PROFILE}` : `${SCOPE_READ} ${SCOPE_PROFILE}`;
  return new Promise((resolve, reject) => {
    try {
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: scopes,
        prompt: "consent",
        callback: async (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
            return;
          }
          const accessToken = resp.access_token;
          const expiresIn = Number(resp.expires_in || 3500);
          const grantedScopes = String(resp.scope || scopes).split(/\s+/).filter(Boolean);
          const profile = await fetchGoogleUserInfo(accessToken);
          const session = {
            accessToken,
            expiresAt: Date.now() + expiresIn * 1000,
            scopes: grantedScopes,
            email: profile.email || "Google Account",
            name: profile.name || profile.email || "Google Account",
            mode: "gis",
          };
          saveDriveSession(session);
          resolve(session);
        },
        error_callback: (err) => {
          reject(new Error(err?.message || err?.type || "Google sign-in popup was closed or blocked."));
        },
      });
      tokenClient.requestAccessToken({ prompt: "consent" });
    } catch (err) {
      reject(err);
    }
  });
}

async function connectViaFirebase({ write = false } = {}) {
  const driveAuth = getDriveFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope(SCOPE_READ);
  if (write) provider.addScope(SCOPE_WRITE);
  provider.setCustomParameters({ prompt: "select_account consent" });

  const result = await signInWithPopup(driveAuth, provider);
  const cred = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = cred?.accessToken;
  if (!accessToken) {
    throw new Error("Google sign-in succeeded but did not return a Drive access token. Try again and approve Drive permissions.");
  }

  const scopes = write ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ];
  const session = {
    accessToken,
    expiresAt: Date.now() + 55 * 60 * 1000,
    scopes,
    email: result.user?.email || "Google Account",
    name: result.user?.displayName || result.user?.email || "Google Account",
    mode: "firebase",
  };
  saveDriveSession(session);
  return session;
}

export async function connectGoogleDrive({ write = false, customClientId = null } = {}) {
  const clientId = (customClientId !== null ? String(customClientId).trim() : getSavedGoogleClientId());
  if (clientId) {
    return connectViaGis(clientId, { write });
  }
  return connectViaFirebase({ write });
}

export async function disconnectGoogleDrive() {
  const session = loadDriveSession();
  saveDriveSession(null);
  if (session?.accessToken) {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(session.accessToken)}`, {
        method: "POST",
        headers: { "Content-type": "application/x-www-form-urlencoded" },
      });
    } catch { /* best-effort revoke */ }
  }
  try {
    const existing = getApps().find((a) => a.name === "lemai-gdrive");
    if (existing) await signOut(getAuth(existing));
  } catch { /* ignore */ }
}

export function formatDriveError(err) {
  const code = String(err?.code || "");
  const msg = String(err?.message || err || "Unknown Google Drive error");

  if (code === "auth/operation-not-allowed" || /operation-not-allowed/i.test(msg)) {
    return (
      "Google Sign-In is not enabled yet on Firebase project `lemhand-6de2a`.\n" +
      "Fix in 30 seconds:\n" +
      "1. Enable Google Sign-In in Firebase Console: https://console.firebase.google.com/project/lemhand-6de2a/authentication/providers\n" +
      "2. Enable Google Drive API in Google Cloud: https://console.cloud.google.com/apis/library/drive.googleapis.com?project=lemhand-6de2a\n" +
      "Or paste your own Google OAuth Web Client ID in Permissions -> Custom OAuth Client ID."
    );
  }
  if (code === "auth/unauthorized-domain" || /unauthorized-domain|origin_mismatch|redirect_uri_mismatch/i.test(msg)) {
    return (
      "This origin is not yet listed in your Google OAuth Client's Authorized JavaScript origins.\n" +
      "Add https://lemhand.com (and http://localhost:5173 for local dev) at:\n" +
      "https://console.cloud.google.com/apis/credentials?project=lemhand-6de2a"
    );
  }
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google sign-in popup. Please allow popups for this site and click Connect Google Drive again.";
  }
  if (code === "auth/popup-closed-by-user" || /popup_closed/i.test(msg)) {
    return "Google sign-in was cancelled before completing.";
  }
  if (/accessNotConfigured|Drive API has not been used|SERVICE_DISABLED/i.test(msg)) {
    return (
      "Google Drive API is not enabled yet on your Google Cloud project.\n" +
      "Enable it with one click here: https://console.cloud.google.com/apis/library/drive.googleapis.com?project=lemhand-6de2a"
    );
  }
  if (/401|Invalid Credentials|UNAUTHENTICATED/i.test(msg)) {
    saveDriveSession(null);
    return "Your Google Drive session expired. Click Connect Google Drive in Permissions to reconnect.";
  }
  if (/insufficient|403|SCOPE/i.test(msg)) {
    return "Missing Google Drive permission scope. Re-connect Google Drive in Permissions and approve Read/Write access.";
  }
  return msg;
}

async function driveFetch(url, options = {}) {
  const session = loadDriveSession();
  if (!session?.accessToken) {
    throw new Error("Not connected to Google Drive. Click Connect Google Drive in the Permissions menu.");
  }
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${session.accessToken}`);
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      const gErr = body?.error;
      if (gErr?.message) {
        const reason = gErr?.errors?.[0]?.reason || "";
        detail = reason ? `${gErr.message} (${reason})` : gErr.message;
      }
    } catch { /* ignore */ }
    if (res.status === 401) saveDriveSession(null);
    throw new Error(detail);
  }
  return res;
}

export function classifyDriveMime(mimeType = "", name = "") {
  if (mimeType === MIME_GDOC) return { label: "Google Doc", badge: "GDOC", readable: true };
  if (mimeType === MIME_GSHEET) return { label: "Google Sheet", badge: "SHEET", readable: true };
  if (mimeType === MIME_GSLIDE) return { label: "Google Slides", badge: "SLIDES", readable: true };
  if (mimeType === MIME_GFOLDER) return { label: "Folder", badge: "FOLDER", readable: false };
  if (mimeType === "application/pdf" || /\.pdf$/i.test(name)) return { label: "PDF", badge: "PDF", readable: true };
  if (/^text\/|json|xml|javascript|typescript|python|csv|markdown/i.test(mimeType) || /\.(txt|md|csv|json|js|ts|py|html|css|vue|xml|yaml|yml|log|sql|java|c|cpp|h|rs|go)$/i.test(name)) {
    return { label: "Text / Code", badge: "FILE", readable: true };
  }
  return { label: "File", badge: "DRIVE", readable: false };
}

function escapeDriveQuery(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export async function listDriveFiles({ query = "", nameOnly = false, pageSize = 20 } = {}) {
  const clauses = ["trashed = false", `mimeType != '${MIME_GFOLDER}'`];
  const cleanQ = String(query || "").trim();
  if (cleanQ) {
    const esc = escapeDriveQuery(cleanQ);
    clauses.push(nameOnly ? `name contains '${esc}'` : `(name contains '${esc}' or fullText contains '${esc}')`);
  }
  const params = new URLSearchParams({
    q: clauses.join(" and "),
    pageSize: String(Math.min(50, Math.max(1, pageSize))),
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,size,webViewLink)",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  const res = await driveFetch(`${DRIVE_API}/files?${params.toString()}`);
  const data = await res.json();
  return (data.files || []).map((f) => {
    const meta = classifyDriveMime(f.mimeType, f.name);
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType || "",
      modifiedTime: f.modifiedTime || "",
      size: Number(f.size || 0),
      webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
      kindLabel: meta.label,
      badge: meta.badge,
      readable: meta.readable,
    };
  });
}

function normalizeMatchText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[_\-./]+/g, " ")
    .replace(/[^a-z0-9\u00c0-\u024f\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreDriveFileMatch(file, rawQuery) {
  const qNorm = normalizeMatchText(rawQuery);
  const fNorm = normalizeMatchText(file?.name || "");
  if (!qNorm || !fNorm) return 0;

  if (fNorm === qNorm) return 100;
  if (fNorm.startsWith(qNorm + " ") || fNorm.startsWith(qNorm)) return 90;
  if (fNorm.includes(` ${qNorm} `) || fNorm.endsWith(` ${qNorm}`)) return 86;
  if (fNorm.includes(qNorm)) return 82;

  const qTokens = qNorm.split(" ").filter((w) => w.length >= 2);
  const fTokens = fNorm.split(" ").filter((w) => w.length >= 2);
  if (!qTokens.length) return 0;

  let exactHits = 0;
  let partialHits = 0;
  for (const qt of qTokens) {
    if (fTokens.includes(qt)) {
      exactHits++;
    } else if (fTokens.some((ft) => ft.includes(qt) || (ft.length >= 3 && qt.includes(ft)))) {
      partialHits++;
    }
  }

  if (exactHits === qTokens.length) {
    const coverage = qTokens.length / Math.max(1, fTokens.length);
    return Math.round(72 + Math.min(14, coverage * 14));
  }
  if (exactHits + partialHits === qTokens.length) {
    return 66;
  }
  if (exactHits > 0 || partialHits > 0) {
    const ratio = (exactHits + partialHits * 0.6) / qTokens.length;
    return Math.round(32 + ratio * 30);
  }
  return 0;
}

export async function findDriveMatches(rawQuery) {
  const query = String(rawQuery || "").trim();
  if (!query) return { status: "none", file: null, candidates: [] };

  const byId = new Map();
  const addBatch = (arr, viaFullText = false) => {
    for (const f of arr || []) {
      const prev = byId.get(f.id);
      const nameScore = scoreDriveFileMatch(f, query);
      const score = nameScore > 0 ? nameScore : (viaFullText ? 28 : 0);
      if (!prev || score > prev.matchScore) {
        byId.set(f.id, { ...f, matchScore: score });
      }
    }
  };

  // Pass 1: Direct filename match in Drive API
  const pass1 = await listDriveFiles({ query, nameOnly: true, pageSize: 15 });
  addBatch(pass1, false);

  // Pass 2: If no exact/strong name match yet, run fullText + token fallback + recent local fuzzy scan
  const bestSoFar = Math.max(0, ...[...byId.values()].map((f) => f.matchScore));
  if (bestSoFar < 82) {
    const words = normalizeMatchText(query).split(" ").filter((w) => w.length >= 3);
    const promises = [
      listDriveFiles({ query, nameOnly: false, pageSize: 15 }).catch(() => []),
      listDriveFiles({ query: "", pageSize: 40 }).catch(() => []),
    ];
    if (words.length >= 2) {
      // Search longest keyword in name in case Drive missed punctuation/underscores
      const keyWord = [...words].sort((a, b) => b.length - a.length)[0];
      promises.push(listDriveFiles({ query: keyWord, nameOnly: true, pageSize: 15 }).catch(() => []));
    }
    const [fullTextRes, recentRes, kwRes] = await Promise.all(promises);
    addBatch(fullTextRes, true);
    addBatch(recentRes, false);
    if (kwRes) addBatch(kwRes, false);
  }

  const ranked = [...byId.values()]
    .filter((f) => f.matchScore >= 28)
    .sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      if (a.readable !== b.readable) return a.readable ? -1 : 1;
      return String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || ""));
    });

  if (!ranked.length) {
    return { status: "none", file: null, candidates: [] };
  }

  const readableRanked = ranked.filter((f) => f.readable);
  const pool = readableRanked.length ? readableRanked : ranked;
  const top = pool[0];
  const second = pool[1] || null;

  // Confident single winner -> auto-open & process without nagging the user!
  if (
    pool.length === 1 ||
    (top.matchScore >= 90 && (!second || second.matchScore < top.matchScore - 4)) ||
    (top.matchScore >= 80 && (!second || top.matchScore - second.matchScore >= 12)) ||
    (top.matchScore >= 65 && (!second || top.matchScore - second.matchScore >= 18))
  ) {
    return { status: "exact", file: top, candidates: pool.slice(0, 6) };
  }

  // Multiple genuinely similar files -> ask user ONLY about these matching candidates!
  const closeMatches = pool.filter((f) => f.matchScore >= Math.max(35, top.matchScore - 18)).slice(0, 6);
  return {
    status: "ambiguous",
    file: null,
    candidates: closeMatches.length >= 2 ? closeMatches : pool.slice(0, 5),
  };
}

export async function readDriveFile(file) {
  const id = file?.id;
  const name = file?.name || "Google Drive File";
  const mimeType = file?.mimeType || "";
  if (!id) throw new Error("Missing Google Drive file ID.");

  let content = "";
  let badge = "DRIVE";

  if (mimeType === MIME_GDOC) {
    badge = "GDOC";
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent("text/plain")}`);
    content = await res.text();
  } else if (mimeType === MIME_GSHEET) {
    badge = "SHEET";
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent("text/csv")}`);
    content = await res.text();
  } else if (mimeType === MIME_GSLIDE) {
    badge = "SLIDES";
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent("text/plain")}`);
    content = await res.text();
  } else if (mimeType === "application/pdf" || /\.pdf$/i.test(name)) {
    badge = "PDF";
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
    const buf = await res.arrayBuffer();
    const { extractPdfText } = await import("./file_reader.js");
    content = await extractPdfText(buf);
  } else {
    badge = /\.(js|ts|py|html|css|vue|json|sql|java|cpp|c|rs|go)$/i.test(name) ? "CODE" : "DRIVE";
    const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
    content = await res.text();
  }

  return {
    id: `gdrive_${id}_${Date.now()}`,
    driveId: id,
    name,
    badge,
    mimeType,
    size: file.size || content.length,
    content: String(content || "").slice(0, 60000),
    webViewLink: file.webViewLink || `https://drive.google.com/file/d/${id}/view`,
    source: "gdrive",
  };
}

function markdownToSimpleHtml(md) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const formatInline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const lines = String(md || "").split(/\r?\n/);
  const out = [];
  let inUl = false;
  let inOl = false;
  const closeLists = () => {
    if (inUl) { out.push("</ul>"); inUl = false; }
    if (inOl) { out.push("</ol>"); inOl = false; }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeLists();
      continue;
    }
    if (line.startsWith("### ")) {
      closeLists();
      out.push(`<h3>${formatInline(line.slice(4))}</h3>`);
    } else if (line.startsWith("## ")) {
      closeLists();
      out.push(`<h2>${formatInline(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      closeLists();
      out.push(`<h1>${formatInline(line.slice(2))}</h1>`);
    } else if (/^[-*•]\s+/.test(line)) {
      if (inOl) { out.push("</ol>"); inOl = false; }
      if (!inUl) { out.push("<ul>"); inUl = true; }
      out.push(`<li>${formatInline(line.replace(/^[-*•]\s+/, ""))}</li>`);
    } else if (/^\d+[.)]\s+/.test(line)) {
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (!inOl) { out.push("<ol>"); inOl = true; }
      out.push(`<li>${formatInline(line.replace(/^\d+[.)]\s+/, ""))}</li>`);
    } else {
      closeLists();
      out.push(`<p>${formatInline(line)}</p>`);
    }
  }
  closeLists();
  return out.join("\n");
}

function assertWriteAuth() {
  const session = loadDriveSession();
  if (!session?.accessToken) {
    throw new Error("Not connected to Google Drive. Connect in the Permissions menu first.");
  }
  if (!hasWriteScope(session)) {
    throw new Error("Google Drive Write permission is not granted yet. Enable Google Drive — Write in Permissions and reconnect.");
  }
  return session;
}

export async function saveToDrive({ name, content, mimeType = "text/plain", convertToGoogleDoc = false } = {}) {
  assertWriteAuth();

  const safeName = String(name || `LemAI Document ${new Date().toISOString().slice(0, 10)}`).trim();
  const boundary = `-------lemai_drive_${Date.now().toString(36)}`;
  const metadata = convertToGoogleDoc
    ? { name: safeName.replace(/\.(md|txt|html)$/i, ""), mimeType: MIME_GDOC }
    : { name: safeName, mimeType };

  const uploadMime = convertToGoogleDoc ? "text/html" : mimeType;
  const uploadPayload = convertToGoogleDoc
    ? `<!doctype html><html><head><meta charset="utf-8"></head><body>${markdownToSimpleHtml(content)}</body></html>`
    : String(content || "");

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${uploadMime}; charset=UTF-8\r\n\r\n` +
    `${uploadPayload}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: multipartBody,
    }
  );
  const created = await res.json();
  return {
    id: created.id,
    name: created.name || safeName,
    mimeType: created.mimeType || metadata.mimeType,
    webViewLink: created.webViewLink || (convertToGoogleDoc
      ? `https://docs.google.com/document/d/${created.id}/edit`
      : `https://drive.google.com/file/d/${created.id}/view`),
  };
}

// Protect spreadsheet exports from formula injection while preserving numbers like -42 or $1,200
export function sanitizeCsvCell(raw) {
  const s = String(raw ?? "").replace(/\r?\n/g, " ").trim();
  const safe = /^[=+@\t]/.test(s) || (/^-/.test(s) && !/^-\d/.test(s)) ? `'${s}` : s;
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function contentToCsv(content, title = "Spreadsheet") {
  const txt = String(content || "").trim();
  const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 1. Markdown pipe table ("| Category | Amount |")
  const pipeLines = lines.filter((l) => /^\|.*\|$/.test(l) && !/^\|[\s:|-]+\|$/.test(l));
  if (pipeLines.length >= 2) {
    const rows = pipeLines.map((l) =>
      l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim())
    );
    return rows.map((r) => r.map(sanitizeCsvCell).join(",")).join("\n");
  }

  // 2. Existing multi-row CSV
  const commaRows = lines.filter((l) => (l.match(/,/g) || []).length >= 1 && !/\.\s*$/.test(l));
  if (commaRows.length >= 2 && commaRows.length >= Math.floor(lines.length * 0.6)) {
    return commaRows
      .map((l) => l.split(",").map((c) => sanitizeCsvCell(c.replace(/^"|"$/g, ""))).join(","))
      .join("\n");
  }

  // 3. Key: Value or Bullet items
  const kvPairs = [];
  for (const l of lines) {
    const clean = l.replace(/^[-*•\d.)\s]+/, "").trim();
    if (!clean || clean.startsWith("#")) continue;
    const kv = clean.match(/^([^:]{2,42}):\s+(.+)$/);
    if (kv) kvPairs.push([kv[1].trim(), kv[2].trim()]);
    else kvPairs.push([clean, ""]);
  }
  if (kvPairs.length >= 2) {
    const hasSecondCol = kvPairs.some((p) => p[1].length > 0);
    const header = hasSecondCol ? ["Item", "Details"] : ["#", title || "Item"];
    const rows = [
      header,
      ...kvPairs.map((p, idx) => (hasSecondCol ? p : [String(idx + 1), p[0]])),
    ];
    return rows.map((r) => r.map(sanitizeCsvCell).join(",")).join("\n");
  }

  // 4. Smart starter spreadsheet when created directly from a short topic prompt
  const low = `${txt} ${title}`.toLowerCase();
  let rows;
  if (/budget|expense|finance|money|spending/.test(low)) {
    rows = [
      ["Category", "Planned ($)", "Actual ($)", "Notes"],
      ["Housing & Utilities", "1200", "", "Rent/mortgage & power"],
      ["Groceries", "400", "", "Monthly food budget"],
      ["Transportation", "200", "", "Fuel, transit, insurance"],
      ["Savings & Investing", "500", "", "Emergency fund & goals"],
      ["Discretionary", "250", "", "Dining, hobbies, subscriptions"],
    ];
  } else if (/study|schedule|plan|homework|finals|week/.test(low)) {
    rows = [
      ["Day", "Subject / Task", "Duration", "Status"],
      ["Monday", "Core Concepts Review", "60 min", "Planned"],
      ["Tuesday", "Practice Problems", "60 min", "Planned"],
      ["Wednesday", "Active Recall Quiz", "45 min", "Planned"],
      ["Thursday", "Weak Areas Deep Dive", "60 min", "Planned"],
      ["Friday", "FullTimed Review", "45 min", "Planned"],
    ];
  } else if (/workout|fitness|gym|exercise/.test(low)) {
    rows = [
      ["Day", "Focus", "Exercises", "Duration"],
      ["Monday", "Upper Body", "Push-ups, Rows, Shoulder Press", "45 min"],
      ["Wednesday", "Lower Body & Core", "Squats, Lunges, Planks", "45 min"],
      ["Friday", "Cardio & Mobility", "Run / Cycling, Stretching", "40 min"],
    ];
  } else {
    rows = [
      ["Item", "Description", "Status", "Notes"],
      [title || "Entry 1", txt.slice(0, 140) || "Created with LemAI", "Open", ""],
    ];
  }
  return rows.map((r) => r.map(sanitizeCsvCell).join(",")).join("\n");
}

export async function saveSheetToDrive({ name, content } = {}) {
  assertWriteAuth();
  const safeName = String(name || `LemAI Spreadsheet ${new Date().toISOString().slice(0, 10)}`)
    .replace(/\.(csv|xlsx|xls)$/i, "")
    .trim();
  const csvData = contentToCsv(content, safeName);
  const boundary = `-------lemai_sheet_${Date.now().toString(36)}`;
  const metadata = { name: safeName, mimeType: MIME_GSHEET };
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/csv; charset=UTF-8\r\n\r\n` +
    `${csvData}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: multipartBody,
    }
  );
  const created = await res.json();
  return {
    id: created.id,
    name: created.name || safeName,
    mimeType: created.mimeType || MIME_GSHEET,
    webViewLink: created.webViewLink || `https://docs.google.com/spreadsheets/d/${created.id}/edit`,
  };
}

function truncateFactBullet(raw, maxLen = 178) {
  const s = String(raw || "")
    .replace(/\[[^\]]{1,24}\]/g, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen - 3);
  const lastBreak = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf(", "), cut.lastIndexOf(" "));
  const cleanCut = lastBreak >= Math.floor(maxLen * 0.55) ? cut.slice(0, lastBreak) : cut;
  return cleanCut.replace(/[,;:\-\s]+$/, "") + "...";
}

function deriveSlideSectionHeading(sentence, slideIndex, fallbackTopic = "") {
  const clean = String(sentence || "").trim();
  const colonM = clean.match(/^([A-ZÄÖÜÑ][^:.]{2,42}):\s+/);
  if (colonM) return colonM[1].trim();
  const words = clean.replace(/[^a-zA-Z0-9äöüßÄÖÜáéíóúñÁÉÍÓÚÑ\s-]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (slideIndex === 0 && fallbackTopic) return `${fallbackTopic.slice(0, 42)}: Overview`;
  if (words.length >= 3) {
    const titleWords = words.slice(0, 4).join(" ");
    if (titleWords.length >= 6 && titleWords.length <= 44) return titleWords;
  }
  return slideIndex === 0 ? "Overview" : `Key Point ${slideIndex + 1}`;
}

export function buildSlidesFromResearch(topic, research, requestedCount = 0) {
  const cleanTopic = String(topic || research?.title || "Presentation").trim();
  const deckTitle = (cleanTopic.length >= 2 ? cleanTopic : (research?.title || "LemAI Presentation")).slice(0, 72);
  const langLabel = research?.lang && research.lang !== "en" ? ` (${research.lang.toUpperCase()})` : "";
  const sourceTitle = research?.title || deckTitle;
  const sourceUrl = research?.url || "";
  const subtitle = sourceTitle
    ? `Fact-Based Presentation • Source: Wikipedia${langLabel} — ${sourceTitle}`.slice(0, 96)
    : "Generated with LemAI • LemHand Ecosystem";

  const maxContentSlides = requestedCount > 0 ? Math.max(3, Math.min(10, requestedCount - 1)) : 6;
  const seen = new Set();
  const takeUniqueBullets = (sentences, limit = 4) => {
    const cleanedPool = (sentences || [])
      .filter((raw) => !/:\s*$/.test(String(raw || "").trim())) // skip lead-ins ending in ":"
      .map((raw) => truncateFactBullet(raw, 195))
      .filter((b) => b.length >= 22);
    // Prefer complete sentences (no ellipsis) first, then keep original order fallback
    const complete = cleanedPool.filter((b) => !b.endsWith("..."));
    const ordered = complete.length >= Math.min(2, limit) ? complete : cleanedPool;
    const out = [];
    for (const bullet of ordered) {
      const key = bullet.slice(0, 70).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(bullet);
      if (out.length >= limit) break;
    }
    return out;
  };

  const slides = [];

  // 1. Lead Overview slide
  const leadBullets = takeUniqueBullets(research?.leadSentences || [], 4);
  if (leadBullets.length) {
    slides.push({
      title: `${sourceTitle}: Overview`.slice(0, 62),
      bullets: leadBullets,
    });
  }

  // 2. Topical diversity first: pick 1 representative slide from each distinct H2 group before filling remaining slots
  const sections = Array.isArray(research?.sections) ? research.sections : [];
  const usedSecIdx = new Set();
  const usedGroups = new Set();

  for (let i = 0; i < sections.length && slides.length < maxContentSlides; i++) {
    const sec = sections[i];
    const grp = String(sec.group || sec.heading || "").toLowerCase();
    if (grp && usedGroups.has(grp)) continue;
    const bullets = takeUniqueBullets(sec.sentences || [], 4);
    if (bullets.length >= 2 || (bullets.length === 1 && sections.length <= 3)) {
      usedSecIdx.add(i);
      if (grp) usedGroups.add(grp);
      slides.push({
        title: String(sec.heading || "Details").trim().slice(0, 62),
        bullets,
      });
    }
  }

  // 3. Fill remaining slide slots with other informative subsections in order
  for (let i = 0; i < sections.length && slides.length < maxContentSlides; i++) {
    if (usedSecIdx.has(i)) continue;
    const sec = sections[i];
    const bullets = takeUniqueBullets(sec.sentences || [], 4);
    if (bullets.length >= 2) {
      usedSecIdx.add(i);
      slides.push({
        title: String(sec.heading || "Details").trim().slice(0, 62),
        bullets,
      });
    }
  }

  // 3. If deck still needs content slides and a section had lots of facts, expand cleanly
  if (slides.length < Math.min(4, maxContentSlides)) {
    for (const sec of sections) {
      if (slides.length >= maxContentSlides) break;
      const extraBullets = takeUniqueBullets(sec.sentences || [], 4);
      if (extraBullets.length >= 2) {
        slides.push({
          title: `${String(sec.heading || "Details").trim().slice(0, 46)} — Key Facts`,
          bullets: extraBullets,
        });
      }
    }
  }

  // 4. Fallback paragraph split from raw research.text if sections were sparse
  if (!slides.length && research?.text) {
    const rawSents = String(research.text)
      .split(/\n+/)
      .filter((l) => l.length >= 28 && !/^==/.test(l));
    for (let i = 0; i < rawSents.length && slides.length < maxContentSlides; i += 3) {
      const b = takeUniqueBullets(rawSents.slice(i, i + 4), 4);
      if (b.length) {
        slides.push({
          title: deriveSlideSectionHeading(b[0], slides.length, sourceTitle),
          bullets: b,
        });
      }
    }
  }

  // 5. Takeaways & Reference slide if room remains and deck already has real facts
  if (slides.length >= 2 && slides.length < maxContentSlides && sourceUrl) {
    const takeawayBullets = [];
    for (const sl of slides.slice(0, 3)) {
      if (sl.bullets[0]) takeawayBullets.push(`${sl.title}: ${truncateFactBullet(sl.bullets[0], 125)}`);
    }
    takeawayBullets.push(`Reference: Wikipedia article "${sourceTitle}" (${sourceUrl})`.slice(0, 178));
    slides.push({
      title: "Key Takeaways & Source",
      bullets: takeawayBullets.slice(0, 4),
    });
  }

  const mdParts = [`# ${deckTitle}`];
  for (const sl of slides) {
    mdParts.push(`## ${sl.title}\n${sl.bullets.map((b) => `- ${b}`).join("\n")}`);
  }
  return {
    deckTitle,
    subtitle,
    slides: slides.slice(0, 10),
    markdown: mdParts.join("\n\n"),
    sourceUrl,
    sourceTitle,
  };
}

export function buildDocFromResearch(topic, research) {
  const title = String(topic || research?.title || "Research Document").trim().slice(0, 80);
  const parts = [`# ${title}`];
  if (research?.leadSentences?.length) {
    parts.push("## Overview\n" + research.leadSentences.slice(0, 5).join(" "));
  }
  for (const sec of (research?.sections || []).slice(0, 7)) {
    if (!sec?.sentences?.length) continue;
    parts.push(`## ${sec.heading}\n` + sec.sentences.slice(0, 6).map((s) => `- ${s}`).join("\n"));
  }
  if (research?.url) {
    parts.push(`## Source\n- Wikipedia: ${research.title} (${research.url})`);
  }
  return parts.join("\n\n");
}

export function contentToSlidesData(content, fallbackTitleOrOptions = "LemAI Presentation") {
  const opts = typeof fallbackTitleOrOptions === "object" && fallbackTitleOrOptions !== null
    ? fallbackTitleOrOptions
    : { title: fallbackTitleOrOptions };
  const txt = String(content || "").trim();
  let deckTitle = String(opts.title || "LemAI Presentation").trim();
  const h1M = txt.match(/^#\s+([^\n]+)/m);
  if (h1M && !opts.title) {
    deckTitle = h1M[1].replace(/[*_`]+/g, "").trim().slice(0, 72);
  } else if (h1M && (!deckTitle || /^LemAI Presentation$/i.test(deckTitle))) {
    deckTitle = h1M[1].replace(/[*_`]+/g, "").trim().slice(0, 72);
  }

  const requestedCount = Number(opts.requestedCount) || 0;
  const rawSections = txt.split(/\n(?=#{2,3}\s+)/);

  if (rawSections.length < 2 && opts.research) {
    return buildSlidesFromResearch(deckTitle, opts.research, requestedCount);
  }

  const slides = [];
  if (rawSections.length >= 2) {
    for (const sec of rawSections) {
      const lines = sec.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      if (/^#\s+/.test(lines[0]) && lines.length === 1) continue;
      const rawHeading = lines[0]
        .replace(/^#{1,3}\s+/, "")
        .replace(/^Slide\s+\d+\s*[:.-]\s*/i, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .trim();
      const rawBodyLines = lines.slice(1)
        .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
        .filter((l) => l.length >= 2);
      const cleanBullets = [];
      for (const line of rawBodyLines) {
        if (line.length > 210) {
          const sents = line.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length >= 12);
          for (const s of (sents.length ? sents : [line])) {
            cleanBullets.push(truncateFactBullet(s, 178));
          }
        } else {
          cleanBullets.push(truncateFactBullet(line, 178));
        }
      }
      if (rawHeading && cleanBullets.length) {
        for (let i = 0; i < cleanBullets.length && slides.length < 10; i += 4) {
          const partTitle = i === 0 ? rawHeading : `${rawHeading.slice(0, 48)} (Part ${Math.floor(i / 4) + 1})`;
          slides.push({ title: partTitle.slice(0, 62), bullets: cleanBullets.slice(i, i + 4) });
        }
      }
    }
  }

  if (!slides.length && txt.length >= 30) {
    const paras = txt
      .split(/\n\s*\n/)
      .map((p) => p.replace(/^#+\s+/, "").trim())
      .filter((p) => p.length >= 12 && p !== deckTitle);
    const items = [];
    for (const p of (paras.length >= 2 ? paras : [txt])) {
      const sents = p.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 14);
      items.push(...(sents.length ? sents : [p]));
    }
    const maxSlides = requestedCount > 0 ? Math.max(3, Math.min(9, requestedCount - 1)) : 7;
    for (let i = 0; i < items.length && slides.length < maxSlides; i += 3) {
      const chunk = items.slice(i, i + 3).map((s) => truncateFactBullet(s, 178)).filter((b) => b.length >= 8);
      if (chunk.length) {
        slides.push({
          title: deriveSlideSectionHeading(chunk[0], slides.length, deckTitle).slice(0, 62),
          bullets: chunk,
        });
      }
    }
  }

  if (!slides.length) {
    const cleanTopic = deckTitle.replace(/^LemAI Presentation$/i, "Notes") || "Notes";
    slides.push({
      title: cleanTopic.slice(0, 62),
      bullets: [
        txt && txt !== cleanTopic
          ? truncateFactBullet(txt, 178)
          : `Topic: ${cleanTopic} (enable Web Search or add details in chat to populate more slides).`,
      ],
    });
  }

  return {
    deckTitle: deckTitle.slice(0, 72),
    subtitle: opts.subtitle || "Generated with LemAI • LemHand Ecosystem",
    slides: slides.slice(0, 10),
  };
}

export async function buildPptxArrayBuffer({ deckTitle, subtitle = "", slides }) {
  const mod = await import("pptxgenjs");
  const PptxGenJS = mod.default || mod;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = deckTitle;
  pptx.author = "LemAI by LemHand";

  // Slide 1: Cover Slide (deep obsidian + emerald accent)
  const cover = pptx.addSlide();
  cover.background = { color: "0E1311" };
  cover.addShape(pptx.ShapeType.rect, { x: 0.7, y: 1.55, w: 0.1, h: 2.3, fill: { color: "10B981" } });
  cover.addText(deckTitle, {
    x: 1.05, y: 1.55, w: 11.2, h: 1.65,
    fontSize: 36, bold: true, color: "F4FBF7", fontFace: "Arial", valign: "top",
  });
  cover.addText(subtitle || "Generated with LemAI • LemHand Ecosystem", {
    x: 1.05, y: 3.42, w: 11.0, h: 0.5,
    fontSize: 15, color: "7FD4A8", fontFace: "Arial",
  });
  cover.addText(`${slides.length + 1} slides`, {
    x: 1.05, y: 6.88, w: 3.0, h: 0.35,
    fontSize: 11, color: "6F8378", fontFace: "Arial",
  });

  // Content Slides
  slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: "121715" };
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.08, fill: { color: "10B981" } });
    slide.addText(s.title, {
      x: 0.75, y: 0.42, w: 11.8, h: 0.76,
      fontSize: 25, bold: true, color: "F4FBF7", fontFace: "Arial", valign: "middle",
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.75, y: 1.32, w: 11.83, h: 5.38,
      fill: { color: "171F1C" },
      line: { color: "24362E", pt: 1 },
    });
    const safeBullets = (s.bullets || []).slice(0, 4);
    const bulletRuns = safeBullets.map((b) => ({
      text: b,
      options: { bullet: { indent: 16 }, breakLine: true, paraSpaceAfter: 12 },
    }));
    slide.addText(bulletRuns, {
      x: 1.0, y: 1.54, w: 11.3, h: 4.95,
      fontSize: 15.5, color: "DCE8E1", fontFace: "Arial", valign: "top", lineSpacingMultiple: 1.22,
    });
    slide.addText(deckTitle.slice(0, 56), {
      x: 0.75, y: 6.92, w: 8.5, h: 0.35,
      fontSize: 10.5, color: "6F8378", fontFace: "Arial",
    });
    slide.addText(`${idx + 2} / ${slides.length + 1}`, {
      x: 11.5, y: 6.92, w: 1.08, h: 0.35,
      fontSize: 10.5, color: "6F8378", align: "right", fontFace: "Arial",
    });
  });

  return pptx.write({ outputType: "arraybuffer" });
}

export async function saveSlidesToDrive({ name, content, subtitle = "", slidesData = null } = {}) {
  assertWriteAuth();
  const parsed = slidesData?.slides?.length
    ? {
        deckTitle: String(name || slidesData.deckTitle || "LemAI Presentation").trim().slice(0, 72),
        subtitle: subtitle || slidesData.subtitle || "",
        slides: slidesData.slides.slice(0, 10),
      }
    : contentToSlidesData(content, { title: name || "LemAI Presentation", subtitle });
  const safeName = String(name || parsed.deckTitle || `LemAI Slides ${new Date().toISOString().slice(0, 10)}`)
    .replace(/\.(pptx|ppt)$/i, "")
    .trim();

  const pptxBuf = await buildPptxArrayBuffer({ deckTitle: safeName, subtitle: parsed.subtitle, slides: parsed.slides });
  const boundary = `-------lemai_slides_${Date.now().toString(36)}`;
  const metadata = { name: safeName, mimeType: MIME_GSLIDE };
  const head =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;

  const bodyBlob = new Blob([head, new Uint8Array(pptxBuf), tail], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const res = await driveFetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: bodyBlob,
    }
  );
  const created = await res.json();
  return {
    id: created.id,
    name: created.name || safeName,
    mimeType: created.mimeType || MIME_GSLIDE,
    slideCount: parsed.slides.length + 1,
    webViewLink: created.webViewLink || `https://docs.google.com/presentation/d/${created.id}/edit`,
  };
}

function cleanExtractedFileName(raw) {
  return String(raw || "")
    .replace(/^["'“‘`]+|["'”’`]+$/g, "")
    .replace(/\s+(?:and|then|to|so\s+you\s+can)\s+(?:summarize|summary|read|explain|analyze|review|tell|quiz|make|create|answer|check|extract|open|show|give|find|fasse|erkläre)\b[\s\S]*$/i, "")
    .replace(/\s+(?:from|in|on|inside|aus)\s+(?:my\s+)?(?:google\s+drive|gdrive|drive)\b[\s\S]*$/i, "")
    .replace(/^(?:a|an|the|my)\s+(?:google\s+)?(?:doc(?:ument)?|file|pdf|sheet|spreadsheet|slide(?:s)?|presentation|notes?)\s+(?:called|named|titled|about|namens)\s+/i, "")
    .replace(/^(?:a|an|the|my)\s+(?:google\s+)?(?:doc(?:ument)?|file|pdf|sheet|spreadsheet|notes?)\s+/i, "")
    .replace(/[?.!,;:]+$/g, "")
    .trim();
}

function detectDriveSubTask(low) {
  if (/\b(quiz|test\s+me|flashcard|practice\s+questions?)\b/i.test(low)) return "quiz";
  if (/\b(summarize|summary|tldr|tl;dr|key\s+points?|overview|fasse|zusammenfass)\b/i.test(low)) return "summarize";
  if (/\b(what\s+does|what\s+is\s+in|how\s+much|how\s+many|tell\s+me|explain|analyze|review|feedback|check\s+if|answer|find\s+out|who|when|where|why)\b/i.test(low)) {
    return "question";
  }
  return "read";
}

export function deriveDocTitle(content, fallback = "") {
  const txt = String(content || "").trim();
  if (!txt) return fallback || `LemAI Document ${new Date().toISOString().slice(0, 10)}`;
  const h1 = txt.match(/^#{1,3}\s+([^\n]{2,80})/m);
  if (h1) return h1[1].replace(/[*_`]+/g, "").trim().slice(0, 72);
  const subj = txt.match(/^Subject:\s*([^\n]{2,80})/im);
  if (subj) return subj[1].trim().slice(0, 72);
  const firstLine = txt.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 3);
  if (firstLine && firstLine.length <= 68 && !/[.!?]$/.test(firstLine)) {
    return firstLine.replace(/[*_#`]+/g, "").trim().slice(0, 68);
  }
  return fallback || `LemAI Document ${new Date().toISOString().slice(0, 10)}`;
}

function detectDriveTargetType(low) {
  if (/\b(google\s+slides?|slides?|presentation|slide\s*deck|powerpoint|präsentation|diapositivas)\b/i.test(low)) {
    return "slides";
  }
  if (/\b(google\s+sheets?|spreadsheets?|csv\b|tabelle|hoja\s+de\s+cálculo)\b/i.test(low)) {
    return "sheet";
  }
  return "doc";
}

// Natural-language Google Drive intent detector for LemAI chat
export function detectDriveIntent(rawText) {
  const t = String(rawText || "").trim();
  if (!t) return null;
  const low = t.toLowerCase();

  // Must mention Google Drive or Google Doc/Sheet/Slides explicitly
  if (!/\b(google\s+drive|gdrive|my\s+drive|google\s+(?:doc(?:s|ument)?|sheet(?:s)?|slide(?:s)?))\b/i.test(low)) {
    return null;
  }

  // 1. Write / Add / Save / Put / Export / Convert / Create Google Doc, Sheet, or Slides
  const isQuizReq = /\b(quiz|flashcard|test\s+me)\b/i.test(low);
  const targetType = detectDriveTargetType(low);
  const isSaveAction =
    !isQuizReq &&
    (
      /\b(save|add|put|turn|convert|upload|export|store|send|move|copy|speicher|füge|mach)\b[\s\S]*\b(google\s+drive|gdrive|my\s+drive|google\s+(?:doc|sheet|slide))/i.test(low) ||
      /\b(create|make|build|generate|write|new|erstell)\s+(?:a\s+|an\s+|new\s+|ein(?:e|en)?\s+)?(?:\d+[-\s]*(?:slide|page|folien)[s]?\s+)?(?:google\s+(?:doc(?:ument)?|sheet(?:s)?|spreadsheet|slide(?:s)?(?:\s+(?:deck|presentation))?)|spreadsheet\s+(?:in|on|for|about|über|sobre)|presentation\s+(?:in|on|for|about|über|sobre)|slide\s*deck\s+(?:in|on|for|about|über|sobre)|präsentation\s+(?:in|über|zu|für)|file\s+(?:in|on|to)\s+(?:my\s+)?(?:google\s+drive|drive))/i.test(low)
    );
  if (isSaveAction) {
    const slideCountM = low.match(/\b(\d{1,2})\s*[-\s]?\s*(?:slides?|folien|diapositivas)\b/i);
    const slideCount = slideCountM ? Math.min(12, Math.max(3, parseInt(slideCountM[1], 10))) : 0;

    const titleM =
      t.match(/\b(?:called|named|titled|as|namens)\s+["'“‘]([^"'”’\n]{2,80})["'”’]/i) ||
      t.match(/\b(?:called|named|titled|as|namens)\s+([^,\n?!.]{2,60}?)(?=\s+(?:to|in|on|with|saying|containing|about|and)\b|[.,?!]|$)/i);
    const bodyM = t.match(/\b(?:with\s+(?:the\s+)?(?:content|text|body)|saying|containing)\s*[:\-]?\s*["'“]?([\s\S]+?)["'”]?$/i);

    // Combined 1-step: "Write a story about a robot and add it to Google Drive" or "Write an outline about AI and turn it into Google Slides"
    const combinedM = t.match(
      /^((?:write|draft|compose|create|make|plan)\s+(?:me\s+)?(?:a|an)?\s*(?:short\s+|long\s+)?(?:story|essay|poem|report|email|letter|article|paragraph|summary|budget|schedule|table|list|outline)\b[\s\S]*?)\s+(?:and|then)\s+(?:add|save|put|turn|convert|upload|export|store|send)\b/i
    );
    if (combinedM && !bodyM) {
      return {
        action: "write_and_save",
        task: "write_and_save",
        targetType,
        slideCount,
        writePrompt: combinedM[1].trim(),
        title: titleM ? titleM[1].trim() : "",
        asGoogleDoc: targetType === "doc" && (!/\.(txt|md|html|csv|json)\b/i.test(low)),
      };
    }

    // Fresh Doc, Sheet, or Slides topic without prior context:
    // e.g. "Create a 6-slide Google Slides about Mars" / "Make a presentation on Photosynthesis in Google Drive"
    const topicM =
      t.match(/\b(?:about|for|on|from|based\s+on|using|regarding|covering|explaining|über|zum\s+thema|aus|sobre)\s+([^\n?!]{2,95})/i) ||
      t.match(/\b(?:google\s+(?:slides?|doc(?:ument)?)|presentation|slide\s*deck|präsentation)\s*[:\-]\s*([^\n?!]{2,95})/i);
    const freshTopic = topicM
      ? topicM[1]
          .replace(/\s+(?:and|then)\s+(?:add|save|put|upload|export|store|send)\b[\s\S]*$/i, "")
          .replace(/\s+(?:with|having|containing)\s+(?:around\s+|about\s+)?\d+\s+(?:slides?|folien|pages?)\b[\s\S]*$/i, "")
          .replace(/\s+(?:in|into|on|to)\s+(?:my\s+)?(?:google\s+drive|drive|google\s+(?:doc|sheet|slide)s?)\b[\s\S]*$/i, "")
          .replace(/^(?:a|an|the|my)\s+/i, "")
          .replace(/[?.!,;:]+$/g, "")
          .trim()
      : "";

    const explicitBody = bodyM ? bodyM[1].trim() : "";
    return {
      action: "write",
      task: "write",
      targetType,
      slideCount,
      title: titleM ? titleM[1].trim() : "",
      content: explicitBody,
      freshTopic,
      asGoogleDoc: targetType === "doc" && (!/\.(txt|md|html|csv|json)\b/i.test(low)),
    };
  }

  const task = detectDriveSubTask(low);

  // 2. Explicit "called / named / titled <X>" anywhere in the prompt (handles:
  //    "Check my Google Drive for a document called 'Math Notes' and summarize it")
  const namedQuotedM = t.match(/\b(?:called|named|titled|namens)\s+["'“‘`]([^"'”’`\n]{1,90})["'”’`]/i);
  if (namedQuotedM) {
    const q = namedQuotedM[1].trim();
    if (q) return { action: "read", task, query: q };
  }

  const namedUnquotedM = t.match(
    /\b(?:called|named|titled|namens)\s+([^,\n?!]+?)(?=\s+(?:and|then|to|from|in|on|inside|and\s+summarize)\b|[?!.,]|$)/i
  );
  if (namedUnquotedM) {
    const q = cleanExtractedFileName(namedUnquotedM[1]);
    if (q) return { action: "read", task, query: q };
  }

  // 3. Any quoted filename in a Drive prompt: e.g. `Summarize "Biology Study Guide" in my Google Drive`
  const anyQuotedM = t.match(/["“]([^"”\n]{2,90})["”]/) || t.match(/(?:^|\s)'([^'\n]{2,90})'(?=\s|$|[.,?!])/);
  if (anyQuotedM) {
    const q = anyQuotedM[1].trim();
    if (q && !/^(google\s+drive|my\s+drive)$/i.test(q)) {
      return { action: "read", task, query: q };
    }
  }

  // 4. "Check / Search / Look in my Google Drive for <X>"
  const forTargetM = t.match(
    /\b(?:check|search|find|look(?:\s+in|\s+through)?|scan|suche?)\s+(?:in\s+|through\s+)?(?:my\s+)?(?:google\s+drive|gdrive|drive)\s+(?:for|nach|about)\s+([^\n?!]+)/i
  );
  if (forTargetM) {
    const q = cleanExtractedFileName(forTargetM[1]);
    if (q && !/^(files?|docs?|documents?|anything|everything|recent)$/i.test(q)) {
      return { action: "read", task, query: q };
    }
  }

  // 5. "<Verb> <X> from/in/on my Google Drive"
  const readFromM = t.match(
    /\b(?:read|open|summarize|summary\s+of|analyze|explain|check|get|fetch|pull|find|search(?:\s+for)?|review|quiz(?:\s+me)?\s+(?:on|from)|create\s+a\s+quiz\s+(?:on|from)|lies|fasse|öffne)\s+([^\n?!]{2,90}?)\s+(?:from|in|on|inside|aus)\s+(?:my\s+)?(?:google\s+drive|gdrive|drive)\b/i
  );
  if (readFromM) {
    const q = cleanExtractedFileName(readFromM[1]);
    if (q && !/^(files?|docs?|documents?|folder|everything|it|this|that|my\s+files?)$/i.test(q)) {
      return { action: "read", task, query: q };
    }
  }

  // 6. "my Google Doc/Sheet/Slides <Name>" (e.g. "summarize my Google Doc Biology Notes")
  const gdocNameM = t.match(
    /\bgoogle\s+(?:doc(?:ument)?|sheet|spreadsheet|slide(?:s)?)\s+(?:about\s+|on\s+)?([^\n?!]{2,70})/i
  );
  if (gdocNameM) {
    const q = cleanExtractedFileName(gdocNameM[1]);
    if (q && !/^(and|or|to|from|in|on|for|say|says|about)$/i.test(q)) {
      return { action: "read", task, query: q };
    }
  }

  // 7. Generic List / Browse Google Drive files (only when no specific file was named)
  if (/\b(list|show|browse|what(?:'s|\s+is|\s+are)|see|view|check|recent|latest|zeig|liste|files?)\b/i.test(low)) {
    return { action: "list", task: "list", query: "", isCapabilityQuestion: /^(?:can|could|are|do)\s+you\b/i.test(low) };
  }

  return null;
}
