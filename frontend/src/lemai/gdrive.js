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
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return String(md || "")
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const b = block.trim();
      if (!b) return "";
      if (b.startsWith("### ")) return `<h3>${esc(b.slice(4))}</h3>`;
      if (b.startsWith("## ")) return `<h2>${esc(b.slice(3))}</h2>`;
      if (b.startsWith("# ")) return `<h1>${esc(b.slice(2))}</h1>`;
      return `<p>${esc(b).replace(/\r?\n/g, "<br>")}</p>`;
    })
    .filter(Boolean)
    .join("\n");
}

export async function saveToDrive({ name, content, mimeType = "text/plain", convertToGoogleDoc = false } = {}) {
  const session = loadDriveSession();
  if (!session?.accessToken) {
    throw new Error("Not connected to Google Drive. Connect in the Permissions menu first.");
  }
  if (!hasWriteScope(session)) {
    throw new Error("Google Drive Write permission is not granted yet. Enable Google Drive — Write in Permissions and reconnect.");
  }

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

// Natural-language Google Drive intent detector for LemAI chat
export function detectDriveIntent(rawText) {
  const t = String(rawText || "").trim();
  if (!t) return null;
  const low = t.toLowerCase();

  // Must mention Google Drive or Google Doc/Sheet/Slides explicitly
  if (!/\b(google\s+drive|gdrive|my\s+drive|google\s+(?:doc(?:s|ument)?|sheet(?:s)?|slide(?:s)?))\b/i.test(low)) {
    return null;
  }

  // 1. Write / Add / Save / Put / Export / Create Google Doc intent (exclude "create a quiz from my Google Drive")
  const isQuizReq = /\b(quiz|flashcard|test\s+me)\b/i.test(low);
  const isSaveAction =
    !isQuizReq &&
    (
      /\b(save|add|put|upload|export|store|send|move|copy|speicher|füge)\b[\s\S]*\b(google\s+drive|gdrive|my\s+drive|google\s+doc)/i.test(low) ||
      /\b(create|make|write|new|erstell)\s+(?:a\s+|an\s+|new\s+)?(?:google\s+doc(?:ument)?|file\s+(?:in|on|to)\s+(?:my\s+)?(?:google\s+drive|drive))/i.test(low)
    );
  if (isSaveAction) {
    const titleM =
      t.match(/\b(?:called|named|titled|as|namens)\s+["'“‘]([^"'”’\n]{2,80})["'”’]/i) ||
      t.match(/\b(?:called|named|titled|as|namens)\s+([^,\n?!.]{2,60}?)(?=\s+(?:to|in|on|with|saying|containing|and)\b|[.,?!]|$)/i);
    // Only treat explicit inline body markers as literal content (NEVER grab "about ..." or the user's command!)
    const bodyM = t.match(/\b(?:with\s+(?:the\s+)?(?:content|text|body)|saying|containing)\s*[:\-]?\s*["'“]?([\s\S]+?)["'”]?$/i);

    // Detect combined 1-step prompt: "Write a story about a robot and add/save it to Google Drive"
    const combinedM = t.match(
      /^((?:write|draft|compose|create)\s+(?:me\s+)?(?:a|an)?\s*(?:short\s+|long\s+)?(?:story|essay|poem|report|email|letter|article|paragraph|summary)\b[\s\S]*?)\s+(?:and|then)\s+(?:add|save|put|upload|export|store|send)\b/i
    );
    if (combinedM && !bodyM) {
      return {
        action: "write_and_save",
        task: "write_and_save",
        writePrompt: combinedM[1].trim(),
        title: titleM ? titleM[1].trim() : "",
        asGoogleDoc: /\bgoogle\s+doc/i.test(low) || !/\.(txt|md|html|csv|json)\b/i.test(low),
      };
    }

    const explicitBody = bodyM ? bodyM[1].trim() : "";
    return {
      action: "write",
      task: "write",
      title: titleM ? titleM[1].trim() : "",
      content: explicitBody,
      asGoogleDoc: /\bgoogle\s+doc/i.test(low) || !/\.(txt|md|html|csv|json)\b/i.test(low),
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
