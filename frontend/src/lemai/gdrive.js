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

export async function listDriveFiles({ query = "", pageSize = 20 } = {}) {
  const clauses = ["trashed = false", `mimeType != '${MIME_GFOLDER}'`];
  const cleanQ = String(query || "").trim();
  if (cleanQ) {
    const esc = escapeDriveQuery(cleanQ);
    clauses.push(`(name contains '${esc}' or fullText contains '${esc}')`);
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

// Natural-language Google Drive intent detector for LemAI chat
export function detectDriveIntent(rawText) {
  const t = String(rawText || "").trim();
  if (!t) return null;
  const low = t.toLowerCase();

  // Must mention Google Drive or Google Doc explicitly
  if (!/\b(google\s+drive|gdrive|my\s+drive|google\s+doc(?:s|ument)?)\b/i.test(low)) {
    return null;
  }

  // Write / Save / Create Google Doc intent
  if (/\b(save|upload|export|write|create|put|store|speicher|erstell)\b/i.test(low)) {
    const titleM =
      t.match(/(?:called|named|titled|as|namens)\s+["'“]?([^"'”\n.,;!?]{2,80})["'”]?/i) ||
      t.match(/["“]([^"”]{2,80})["”]/);
    const bodyM = t.match(/\b(?:with(?:\s+the\s+content|\s+text)?|saying|containing|about)\s*[:\-]?\s*([\s\S]+)$/i);
    return {
      action: "write",
      title: titleM ? titleM[1].trim() : "",
      content: bodyM ? bodyM[1].trim() : "",
      asGoogleDoc: /\bgoogle\s+doc/i.test(low) || !/\.(txt|md|html|csv|json)\b/i.test(low),
    };
  }

  // Read / Summarize / Analyze specific file from Google Drive
  const readM = t.match(
    /\b(?:read|open|summarize|summary\s+of|analyze|explain|check|get|fetch|pull|lies|fasse|öffne)\s+(?:the\s+)?(?:file|doc|document|pdf|sheet|spreadsheet|notes?)?\s*["'“]?([^"'”\n?]{2,70}?)["'”]?\s+(?:from|in|on|aus)\s+(?:my\s+)?(?:google\s+drive|gdrive|drive)\b/i
  );
  if (readM) {
    const target = readM[1].replace(/\b(my|the|a|an)\b/gi, "").trim();
    if (target && !/^(files?|docs?|documents?|folder|everything)$/i.test(target)) {
      return {
        action: "read",
        query: target,
        wantsSummary: /\b(summarize|summary|fasse|zusammenfass)\b/i.test(low),
      };
    }
  }

  // Search Google Drive for <query>
  const searchM = t.match(/\b(?:search|find|look\s+(?:for|up)|suche?)\s+(?:my\s+)?(?:google\s+drive|gdrive|drive)\s+(?:for|nach)\s+["'“]?([^"'”\n?]{2,70})["'”]?/i)
    || t.match(/\b(?:search|find|look\s+for|suche?)\s+["'“]?([^"'”\n?]{2,70})["'”]?\s+(?:in|on|from)\s+(?:my\s+)?(?:google\s+drive|gdrive|drive)\b/i);
  if (searchM) {
    return { action: "search", query: searchM[1].trim() };
  }

  // List / Browse Google Drive files (skip pure capability question "can you check..." only when handled separately)
  if (/\b(list|show|browse|what(?:'s|\s+is|\s+are)|see|view|check|recent|latest|zeig|liste)\b/i.test(low)) {
    return { action: "list", query: "", isCapabilityQuestion: /^(?:can|could|are|do)\s+you\b/i.test(low) };
  }

  return null;
}
