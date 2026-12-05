<script setup>
import { ref, onMounted, onUnmounted, computed, nextTick, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { db } from "../firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import JSZip from "jszip";

const route = useRoute();
const router = useRouter();

// Project Identification
const projectId = ref(route.params.id || "");
const projectTitle = ref("My Web Project");
const saveStatus = ref("");
const isSaving = ref(false);
const showShareModal = ref(false);
const shareUrl = ref("");
const copied = ref(false);
const showConsole = ref(false);
const consoleLogs = ref([]);

// Layout toggles
const showSidebar = ref(true);
const showPreview = ref(true);
const previewDevice = ref("responsive"); // responsive | tablet | mobile
const activeActivity = ref("explorer"); // explorer | settings
const editorTheme = ref("vs-dark");
const fontSize = ref(14);
const wordWrap = ref(true);

// Files State
const defaultFiles = [
  {
    name: "index.html",
    language: "html",
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>My LemHand Project</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="ubuntu-card">
    <div class="ubuntu-badge">
      <span class="badge-dot"></span> LemHand Pages
    </div>
    <h1>Build & Share Web Apps</h1>
    <p>A fast, browser-based code workspace powered by LemHand & Ubuntu design. Edit code on the left and see instant results on the right!</p>
    
    <div class="demo-box">
      <p id="count-display">Button clicks: <span class="highlight">0</span></p>
      <div class="button-group">
        <button id="click-btn" class="btn-primary">Click Me</button>
        <button id="reset-btn" class="btn-secondary">Reset</button>
      </div>
    </div>
  </div>
` + '  <' + 'script src="script.js">' + '<' + '/script>' + `
</body>
</html>`
  },
  {
    name: "style.css",
    language: "css",
    content: `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: Ubuntu, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: radial-gradient(circle at 50% 0%, #2c001e, #111111);
  color: #ffffff;
  min-height: 100vh;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 1.5rem;
}

.ubuntu-card {
  max-width: 520px;
  width: 100%;
  background: rgba(38, 38, 38, 0.9);
  backdrop-filter: blur(20px);
  border: 1px solid rgba(233, 84, 32, 0.35);
  border-radius: 12px;
  padding: 2.5rem 2rem;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.6);
  text-align: center;
}

.ubuntu-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.8px;
  text-transform: uppercase;
  color: #E95420;
  background: rgba(233, 84, 32, 0.12);
  border: 1px solid rgba(233, 84, 32, 0.35);
  padding: 4px 14px;
  border-radius: 9999px;
  margin-bottom: 1.25rem;
}

.badge-dot {
  width: 7px;
  height: 7px;
  background: #E95420;
  border-radius: 50%;
  display: inline-block;
}

h1 {
  font-size: 2rem;
  font-weight: 700;
  line-height: 1.25;
  margin-bottom: 0.85rem;
  color: #ffffff;
}

p {
  color: #aea79f;
  line-height: 1.5;
  font-size: 0.95rem;
  margin-bottom: 1.75rem;
}

.demo-box {
  background: #181818;
  border: 1px solid #333333;
  border-radius: 8px;
  padding: 1.5rem;
}

.demo-box p {
  color: #ffffff;
  font-size: 1.15rem;
  font-weight: 500;
  margin-bottom: 1.25rem;
}

.highlight {
  color: #E95420;
  font-size: 1.35rem;
  font-weight: 700;
}

.button-group {
  display: flex;
  justify-content: center;
  gap: 10px;
}

.btn-primary {
  background: #E95420;
  color: white;
  border: none;
  font-size: 0.95rem;
  font-weight: 600;
  padding: 8px 20px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.btn-primary:hover {
  background: #d84513;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(233, 84, 32, 0.4);
}

.btn-secondary {
  background: transparent;
  border: 1px solid #555555;
  color: #aea79f;
  font-size: 0.95rem;
  font-weight: 500;
  padding: 8px 18px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.btn-secondary:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  border-color: #777777;
}`
  },
  {
    name: "script.js",
    language: "javascript",
    content: `// Interactive JavaScript logic
let count = 0;
const countDisplay = document.querySelector('.highlight');
const clickBtn = document.getElementById('click-btn');
const resetBtn = document.getElementById('reset-btn');

clickBtn.addEventListener('click', () => {
  count++;
  countDisplay.textContent = count;
  console.log('Button clicked! Total:', count);
});

resetBtn.addEventListener('click', () => {
  count = 0;
  countDisplay.textContent = count;
  console.log('Counter reset to 0');
});

console.log('LemHand Pages project running smoothly! 🚀');`
  },
  {
    name: "README.md",
    language: "markdown",
    content: `# LemHand Pages Project

Welcome to your LemHand Pages project!

## Features
- **Ubuntu Vanilla Framework Design**: Built to match the canonical LemHand aesthetics.
- **Monaco Editor Core**: VS Code Web engine with full syntax highlighting.
- **Link Sharing**: Click **Share** to share your project URL with anyone.
- **Independent Copies (NO COLLABORATIONS)**: Each viewer gets an isolated runnable copy without editing conflicts.
- **ZIP Export**: Download all your files with one click.
`
  }
];

const files = ref([...defaultFiles]);
const activeFile = ref("index.html");
const openTabs = ref(["index.html", "style.css", "script.js"]);

// Monaco Editor References
const editorContainer = ref(null);
let monacoEditor = null;
const monacoModels = new Map();

// Helper to determine language by file extension
const getLanguageForFilename = (name) => {
  const ext = name.split(".").pop().toLowerCase();
  switch (ext) {
    case "html":
    case "htm":
      return "html";
    case "css":
      return "css";
    case "js":
    case "mjs":
    case "cjs":
      return "javascript";
    case "ts":
      return "typescript";
    case "json":
      return "json";
    case "md":
    case "markdown":
      return "markdown";
    case "py":
      return "python";
    case "svg":
    case "xml":
      return "xml";
    default:
      return "plaintext";
  }
};

// Monaco AMD Loader
const loadMonaco = () => {
  return new Promise((resolve, reject) => {
    if (window.monaco) {
      resolve(window.monaco);
      return;
    }
    const existingScript = document.getElementById("monaco-loader-script");
    if (!existingScript) {
      const script = document.createElement("script");
      script.id = "monaco-loader-script";
      script.src =
        "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs/loader.min.js";
      script.onload = () => {
        window.require.config({
          paths: {
            vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.45.0/min/vs"
          }
        });
        window.require(["vs/editor/editor.main"], () => {
          resolve(window.monaco);
        });
      };
      script.onerror = reject;
      document.body.appendChild(script);
    } else {
      const checkInterval = setInterval(() => {
        if (window.monaco) {
          clearInterval(checkInterval);
          resolve(window.monaco);
        }
      }, 50);
    }
  });
};

// Initialize Monaco Editor
const initEditor = async () => {
  if (!editorContainer.value) return;
  const monaco = await loadMonaco();

  // Create models for each file
  files.value.forEach((f) => {
    if (!monacoModels.has(f.name)) {
      const lang = getLanguageForFilename(f.name);
      const model = monaco.editor.createModel(f.content, lang);
      model.onDidChangeContent(() => {
        f.content = model.getValue();
        schedulePreviewUpdate();
        scheduleAutoSave();
      });
      monacoModels.set(f.name, model);
    }
  });

  const currentModel = monacoModels.get(activeFile.value);

  monacoEditor = monaco.editor.create(editorContainer.value, {
    model: currentModel,
    theme: editorTheme.value,
    fontSize: fontSize.value,
    wordWrap: wordWrap.value ? "on" : "off",
    automaticLayout: true,
    tabSize: 2,
    scrollBeyondLastLine: false,
    minimap: { enabled: true },
    fontFamily: "Ubuntu Mono, Consolas, 'Courier New', monospace",
    lineNumbers: "on",
    renderLineHighlight: "all",
    cursorBlinking: "smooth"
  });

  // Track cursor position for status bar
  monacoEditor.onDidChangeCursorPosition((e) => {
    cursorPosition.value = { line: e.position.lineNumber, col: e.position.column };
  });
};

const cursorPosition = ref({ line: 1, col: 1 });

// Switch active file
const selectFile = (fileName) => {
  activeFile.value = fileName;
  if (!openTabs.value.includes(fileName)) {
    openTabs.value.push(fileName);
  }
  if (monacoEditor && window.monaco) {
    const model = monacoModels.get(fileName);
    if (model) {
      monacoEditor.setModel(model);
      monacoEditor.focus();
    }
  }
};

// Close tab
const closeTab = (fileName, event) => {
  event?.stopPropagation();
  const index = openTabs.value.indexOf(fileName);
  if (index !== -1) {
    openTabs.value.splice(index, 1);
    if (activeFile.value === fileName) {
      if (openTabs.value.length > 0) {
        selectFile(openTabs.value[Math.max(0, index - 1)]);
      } else {
        activeFile.value = "";
      }
    }
  }
};

// Add New File
const createNewFile = () => {
  const name = prompt("Enter file name (e.g., about.html, utils.js, styles.css):");
  if (!name) return;
  const trimmed = name.trim();
  if (files.value.some((f) => f.name.toLowerCase() === trimmed.toLowerCase())) {
    alert("A file with that name already exists!");
    return;
  }
  const lang = getLanguageForFilename(trimmed);
  const newFile = { name: trimmed, language: lang, content: "" };
  files.value.push(newFile);

  if (window.monaco) {
    const model = window.monaco.editor.createModel("", lang);
    model.onDidChangeContent(() => {
      newFile.content = model.getValue();
      schedulePreviewUpdate();
      scheduleAutoSave();
    });
    monacoModels.set(trimmed, model);
  }

  selectFile(trimmed);
  scheduleAutoSave();
};

// Delete File
const deleteFile = (fileName, event) => {
  event?.stopPropagation();
  if (files.value.length <= 1) {
    alert("You must keep at least one file in your project!");
    return;
  }
  if (!confirm(`Are you sure you want to delete ${fileName}?`)) return;

  const idx = files.value.findIndex((f) => f.name === fileName);
  if (idx !== -1) {
    files.value.splice(idx, 1);
  }

  if (monacoModels.has(fileName)) {
    const model = monacoModels.get(fileName);
    model.dispose();
    monacoModels.delete(fileName);
  }

  closeTab(fileName);
  schedulePreviewUpdate();
  scheduleAutoSave();
};

// Live Preview Generation
const previewIframe = ref(null);
let previewTimeout = null;

const schedulePreviewUpdate = () => {
  clearTimeout(previewTimeout);
  previewTimeout = setTimeout(() => {
    updatePreview();
  }, 400);
};

const updatePreview = () => {
  if (!previewIframe.value) return;

  const htmlFile = files.value.find((f) => f.name.endsWith(".html")) || {
    content: "<h1>No HTML file found</h1>"
  };
  let html = htmlFile.content;

  // Inline CSS files
  files.value
    .filter((f) => f.name.endsWith(".css"))
    .forEach((cssFile) => {
      const linkRegex = new RegExp(
        `<link[^>]*href=["'](?:\\./)?${cssFile.name}["'][^>]*>`,
        "gi"
      );
      if (linkRegex.test(html)) {
        html = html.replace(linkRegex, `<style>${cssFile.content}</style>`);
      } else {
        html = html.replace("</head>", `<style>${cssFile.content}</style></head>`);
      }
    });

  // Intercept console logs
  const consoleScript = '<' + 'script>' + `
    (function() {
      const _log = console.log;
      const _warn = console.warn;
      const _error = console.error;
      console.log = function(...args) {
        window.parent.postMessage({ type: 'CONSOLE_LOG', level: 'info', args: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)) }, '*');
        _log.apply(console, args);
      };
      console.warn = function(...args) {
        window.parent.postMessage({ type: 'CONSOLE_LOG', level: 'warn', args: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)) }, '*');
        _warn.apply(console, args);
      };
      console.error = function(...args) {
        window.parent.postMessage({ type: 'CONSOLE_LOG', level: 'error', args: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)) }, '*');
        _error.apply(console, args);
      };
      window.onerror = function(msg, url, line) {
        window.parent.postMessage({ type: 'CONSOLE_LOG', level: 'error', args: [msg + ' (line ' + line + ')'] }, '*');
      };
    })();
  ` + '<' + '/script>';

  // Inline JS files
  files.value
    .filter((f) => f.name.endsWith(".js"))
    .forEach((jsFile) => {
      const scriptRegex = new RegExp(
        '<' + 'script[^>]*src=["\'](?:\\./)?' + jsFile.name + '["\'][^>]*>\\s*<' + '/script>',
        'gi'
      );
      if (scriptRegex.test(html)) {
        html = html.replace(scriptRegex, '<' + 'script>' + jsFile.content + '<' + '/script>');
      } else {
        html = html.replace('</body>', '<' + 'script>' + jsFile.content + '<' + '/script></body>');
      }
    });

  // Inject console interceptor
  if (html.includes("<head>")) {
    html = html.replace("<head>", `<head>${consoleScript}`);
  } else {
    html = `${consoleScript}${html}`;
  }

  previewIframe.value.srcdoc = html;
};

// Console Messages from Iframe
const handleMessage = (e) => {
  if (e.data && e.data.type === "CONSOLE_LOG") {
    consoleLogs.value.push({
      id: Date.now() + Math.random(),
      level: e.data.level,
      text: e.data.args.join(" ")
    });
  }
};

// Save Project to Firestore
let autoSaveTimeout = null;
const scheduleAutoSave = () => {
  clearTimeout(autoSaveTimeout);
  autoSaveTimeout = setTimeout(() => {
    saveProjectLocally();
  }, 1000);
};

const saveProjectLocally = () => {
  if (!projectId.value) return;
  const projectData = {
    id: projectId.value,
    title: projectTitle.value,
    files: files.value.map((f) => ({
      name: f.name,
      language: f.language,
      content: f.content
    })),
    lastModified: Date.now()
  };
  localStorage.setItem("lemhand_pages_" + projectId.value, JSON.stringify(projectData));

  // Also add to recents in Office
  let recents = JSON.parse(localStorage.getItem("lemhand_office_recents") || "[]");
  recents = recents.filter((d) => d.id !== projectId.value);
  recents.push({
    id: projectId.value,
    type: "pages",
    title: projectTitle.value,
    lastOpened: Date.now()
  });
  localStorage.setItem("lemhand_office_recents", JSON.stringify(recents));
};

const saveToCloud = async () => {
  if (!projectId.value) return;
  isSaving.value = true;
  saveStatus.value = "Saving to cloud...";
  try {
    const payload = {
      title: projectTitle.value,
      files: files.value.map((f) => ({
        name: f.name,
        language: f.language,
        content: f.content
      })),
      updatedAt: new Date().toISOString()
    };
    await setDoc(doc(db, "pages", projectId.value), payload, { merge: true });
    saveProjectLocally();
    saveStatus.value = "Saved to cloud";
  } catch (err) {
    console.error("Cloud save failed:", err);
    saveStatus.value = "Saved locally";
  } finally {
    isSaving.value = false;
    setTimeout(() => {
      saveStatus.value = "";
    }, 2500);
  }
};

// Share Link Generation
const shareProject = async () => {
  await saveToCloud();
  shareUrl.value = `${window.location.origin}/pages/${projectId.value}`;
  showShareModal.value = true;
  copied.value = false;
};

const copyShareLink = async () => {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch (err) {
    console.error("Failed to copy:", err);
  }
};

// Fork Project (Independent copy, NO COLLABORATIONS)
const forkProject = () => {
  const newId = Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
  projectTitle.value = `${projectTitle.value} (Fork)`;
  projectId.value = newId;
  saveProjectLocally();
  router.push(`/pages/${newId}`);
  alert("Project forked! You now have an independent copy with its own unique link.");
};

// Download as ZIP
const downloadZip = async () => {
  const zip = new JSZip();
  files.value.forEach((f) => {
    zip.file(f.name, f.content);
  });
  const blob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${projectTitle.value.toLowerCase().replace(/[^a-z0-9]/g, "-") || "project"}.zip`;
  a.click();
  URL.revokeObjectURL(url);
};

// Open in standalone tab
const openInNewTab = () => {
  const htmlFile = files.value.find((f) => f.name.endsWith(".html"));
  if (!htmlFile) return;
  let html = htmlFile.content;
  files.value
    .filter((f) => f.name.endsWith(".css"))
    .forEach((cssFile) => {
      html = html.replace("</head>", `<style>${cssFile.content}</style></head>`);
    });
  files.value
    .filter((f) => f.name.endsWith(".js"))
    .forEach((jsFile) => {
      html = html.replace("</body>", '<' + 'script>' + jsFile.content + '<' + '/script></body>');
    });
  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
};

// File Icon determination
const getFileIcon = (name) => {
  if (name.endsWith(".html")) return { text: "<>", color: "#E95420" }; // Ubuntu Orange
  if (name.endsWith(".css")) return { text: "#", color: "#38bdf8" }; // Light Blue
  if (name.endsWith(".js")) return { text: "JS", color: "#facc15" }; // Yellow
  if (name.endsWith(".json")) return { text: "{}", color: "#fb923c" }; // Orange
  if (name.endsWith(".md")) return { text: "M↓", color: "#2dd4bf" }; // Teal
  return { text: "📄", color: "#aea79f" };
};

// Lifecycle
onMounted(async () => {
  window.addEventListener("message", handleMessage);

  // If no projectId, assign one
  if (!projectId.value) {
    const newId = Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
    projectId.value = newId;
    router.replace(`/pages/${newId}`);
  }

  // Load project from cloud or local storage
  let loaded = false;
  try {
    const docRef = doc(db, "pages", projectId.value);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (data.title) projectTitle.value = data.title;
      if (data.files && data.files.length > 0) {
        files.value = data.files;
        loaded = true;
      }
    }
  } catch (err) {
    console.warn("Could not fetch from Firestore, attempting local cache:", err);
  }

  if (!loaded) {
    const local = localStorage.getItem("lemhand_pages_" + projectId.value);
    if (local) {
      try {
        const parsed = JSON.parse(local);
        if (parsed.title) projectTitle.value = parsed.title;
        if (parsed.files) files.value = parsed.files;
      } catch (e) {}
    }
  }

  // Ensure active file exists
  if (!files.value.some((f) => f.name === activeFile.value)) {
    activeFile.value = files.value[0]?.name || "index.html";
  }

  await nextTick();
  await initEditor();
  updatePreview();
});

onUnmounted(() => {
  window.removeEventListener("message", handleMessage);
  if (monacoEditor) {
    monacoEditor.dispose();
  }
  monacoModels.forEach((model) => model.dispose());
});

// Watch theme changes
watch(editorTheme, (newTheme) => {
  if (window.monaco && monacoEditor) {
    window.monaco.editor.setTheme(newTheme);
  }
});

// Watch font size
watch(fontSize, (newSize) => {
  if (monacoEditor) {
    monacoEditor.updateOptions({ fontSize: newSize });
  }
});

// Watch word wrap
watch(wordWrap, (newWrap) => {
  if (monacoEditor) {
    monacoEditor.updateOptions({ wordWrap: newWrap ? "on" : "off" });
  }
});
</script>

<template>
  <div class="ubuntu-ide-window">
    <!-- Top Canonical LemHand Header Bar (Matches Office styling: 36px, clean title input, right buttons) -->
    <header class="canonical-header">
      <div class="header-section-left">
        <RouterLink to="/office" class="header-back-btn" title="Back to LemHand Office">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
            <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
          </svg>
        </RouterLink>

        <div class="header-brand-title">
          <span class="ubuntu-brand-badge">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none">
              <path d="M17.5 2H6.5C5.4 2 4.5 2.9 4.5 4V20C4.5 21.1 5.4 22 6.5 22H17.5C18.6 22 19.5 21.1 19.5 20V4C19.5 2.9 18.6 2 17.5 2Z" fill="#E95420" />
              <path d="M8 9.5L10.5 12L8 14.5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M12 15H15.5" stroke="white" stroke-width="2" stroke-linecap="round" />
            </svg>
          </span>
          <span class="brand-text">LemHand Pages</span>
        </div>

        <div class="header-divider"></div>

        <input
          v-model="projectTitle"
          class="header-title-input"
          placeholder="Untitled Web Project"
          @change="scheduleAutoSave"
          title="Click to rename project"
        />

        <span v-if="saveStatus" class="save-chip">{{ saveStatus }}</span>
      </div>

      <div class="header-section-right">
        <button
          @click="showPreview = !showPreview"
          class="header-btn"
          :class="{ active: showPreview }"
          title="Toggle Live Preview Pane"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>
          </svg>
          <span>Preview</span>
        </button>

        <button @click="downloadZip" class="header-btn" title="Download project files as ZIP">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>
          </svg>
          <span>Export ZIP</span>
        </button>

        <button @click="forkProject" class="header-btn" title="Fork independent copy of this project">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path d="M6 2a3 3 0 0 0-3 3v2a3 3 0 0 0 2 2.83V16a3 3 0 0 0 2 2.83V21a1 1 0 0 0 2 0v-2.17A3 3 0 0 0 11 16V9.83A3 3 0 0 0 13 7V5a3 3 0 0 0-3-3H6zm1 2h3a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 12a1 1 0 1 1 2 0 1 1 0 0 1-2 0z"/>
          </svg>
          <span>Fork</span>
        </button>

        <!-- Signature Ubuntu Orange Brand Button -->
        <button @click="shareProject" class="header-share-btn" title="Share project link">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92 1.61 0 2.92-1.31 2.92-2.92s-1.31-2.92-2.92-2.92z"/>
          </svg>
          <span>Share</span>
        </button>
      </div>
    </header>

    <!-- Main Workspace Area -->
    <div class="workspace-area">
      <!-- Activity Bar (Far Left Strip) -->
      <aside class="activity-strip">
        <button
          class="activity-icon-btn"
          :class="{ active: showSidebar && activeActivity === 'explorer' }"
          @click="showSidebar = (activeActivity === 'explorer' ? !showSidebar : true); activeActivity = 'explorer'"
          title="Explorer (Files)"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/>
          </svg>
        </button>

        <button
          class="activity-icon-btn"
          :class="{ active: showPreview }"
          @click="showPreview = !showPreview"
          title="Toggle Preview"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h18v14zM5 15h14v3H5z"/>
          </svg>
        </button>

        <button
          class="activity-icon-btn"
          :class="{ active: showSidebar && activeActivity === 'settings' }"
          @click="showSidebar = (activeActivity === 'settings' ? !showSidebar : true); activeActivity = 'settings'"
          title="Settings"
          style="margin-top: auto;"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
            <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/>
          </svg>
        </button>
      </aside>

      <!-- Sidebar (File Tree or Settings) -->
      <aside v-if="showSidebar" class="sidebar-pane">
        <!-- Explorer View -->
        <div v-if="activeActivity === 'explorer'" class="sidebar-inner">
          <div class="sidebar-header-bar">
            <span class="sidebar-heading-text">EXPLORER</span>
            <div class="sidebar-btn-group">
              <button @click="createNewFile" class="sidebar-mini-btn" title="New File">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                  <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>
                </svg>
              </button>
              <button @click="updatePreview" class="sidebar-mini-btn" title="Refresh Live Preview">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                  <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>
                </svg>
              </button>
            </div>
          </div>

          <div class="folder-title-row">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
              <path d="M7 10l5 5 5-5z"/>
            </svg>
            <span class="folder-title-text">{{ projectTitle }}</span>
          </div>

          <!-- File List -->
          <ul class="file-tree-list">
            <li
              v-for="file in files"
              :key="file.name"
              class="file-tree-item"
              :class="{ active: activeFile === file.name }"
              @click="selectFile(file.name)"
            >
              <span class="file-icon-badge" :style="{ color: getFileIcon(file.name).color }">
                {{ getFileIcon(file.name).text }}
              </span>
              <span class="file-label-text">{{ file.name }}</span>
              <button
                v-if="files.length > 1"
                class="file-del-btn"
                @click="deleteFile(file.name, $event)"
                title="Delete File"
              >
                &times;
              </button>
            </li>
          </ul>
        </div>

        <!-- Settings View -->
        <div v-else-if="activeActivity === 'settings'" class="sidebar-inner">
          <div class="sidebar-header-bar">
            <span class="sidebar-heading-text">SETTINGS</span>
          </div>
          <div class="sidebar-settings-body">
            <div class="settings-row">
              <label>Editor Theme</label>
              <select v-model="editorTheme" class="settings-select">
                <option value="vs-dark">Dark (Ubuntu Dark)</option>
                <option value="vs">Light (Ubuntu Light)</option>
                <option value="hc-black">High Contrast</option>
              </select>
            </div>
            <div class="settings-row">
              <label>Font Size ({{ fontSize }}px)</label>
              <input type="range" v-model.number="fontSize" min="11" max="22" class="settings-slider" />
            </div>
            <div class="settings-row checkbox-row">
              <input type="checkbox" id="wrap-toggle" v-model="wordWrap" />
              <label for="wrap-toggle">Word Wrap</label>
            </div>
          </div>
        </div>
      </aside>

      <!-- Center & Right: Code Editor & Live Preview -->
      <main class="main-editor-preview-split">
        <!-- Left: Code Editor Column -->
        <div class="code-editor-column" :style="{ width: showPreview ? '50%' : '100%' }">
          <!-- File Tabs Bar -->
          <div class="editor-tabs-bar">
            <div
              v-for="tab in openTabs"
              :key="tab"
              class="code-tab"
              :class="{ active: activeFile === tab }"
              @click="selectFile(tab)"
            >
              <span class="code-tab-icon" :style="{ color: getFileIcon(tab).color }">
                {{ getFileIcon(tab).text }}
              </span>
              <span class="code-tab-name">{{ tab }}</span>
              <button class="code-tab-close" @click="closeTab(tab, $event)">&times;</button>
            </div>
            <button @click="createNewFile" class="new-code-tab-btn" title="New File">+</button>
          </div>

          <!-- Monaco Host -->
          <div ref="editorContainer" class="monaco-editor-mount"></div>
        </div>

        <!-- Right: Live Preview Column -->
        <div v-show="showPreview" class="preview-output-column">
          <!-- Preview Header Bar (Clean, no broken emojis) -->
          <div class="preview-bar">
            <div class="preview-url-badge">
              <span class="url-dot"></span>
              <span class="url-string">http://localhost:3000/</span>
            </div>

            <div class="preview-actions-bar">
              <button @click="updatePreview" class="preview-action-icon-btn" title="Reload Live Preview">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                  <path d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/>
                </svg>
              </button>

              <!-- Device Selector Segmented Control -->
              <div class="device-segment-group">
                <button
                  class="device-segment-btn"
                  :class="{ active: previewDevice === 'responsive' }"
                  @click="previewDevice = 'responsive'"
                  title="Desktop (Full)"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                    <path d="M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H3V4h18v12z"/>
                  </svg>
                </button>
                <button
                  class="device-segment-btn"
                  :class="{ active: previewDevice === 'tablet' }"
                  @click="previewDevice = 'tablet'"
                  title="Tablet (768px)"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                    <path d="M19 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 18c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm7-4H5V5h14v11z"/>
                  </svg>
                </button>
                <button
                  class="device-segment-btn"
                  :class="{ active: previewDevice === 'mobile' }"
                  @click="previewDevice = 'mobile'"
                  title="Mobile (375px)"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                    <path d="M17 1.01L7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14zm-5 2c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1z"/>
                  </svg>
                </button>
              </div>

              <!-- Console Drawer Toggle -->
              <button
                @click="showConsole = !showConsole"
                class="console-badge-btn"
                :class="{ active: showConsole }"
                title="Toggle Console Drawer"
              >
                <span>Console</span>
                <span v-if="consoleLogs.length > 0" class="console-tag">({{ consoleLogs.length }})</span>
              </button>

              <!-- Popout in new window -->
              <button @click="openInNewTab" class="preview-action-icon-btn" title="Open in full window">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                  <path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/>
                </svg>
              </button>
            </div>
          </div>

          <!-- Sandbox Preview Host (Eliminates White Outer Scrollbar) -->
          <div class="preview-viewport-container" :class="previewDevice">
            <iframe
              ref="previewIframe"
              class="preview-iframe-element"
              sandbox="allow-scripts allow-modals allow-forms allow-same-origin"
              title="Project Live Preview"
            ></iframe>
          </div>

          <!-- Console Drawer -->
          <div v-if="showConsole" class="console-bottom-drawer">
            <div class="console-drawer-header">
              <span>Terminal & Console Logs</span>
              <button @click="consoleLogs = []" class="clear-logs-btn">Clear</button>
            </div>
            <div class="console-drawer-body">
              <div v-if="consoleLogs.length === 0" class="no-logs-msg">No logs captured yet.</div>
              <div
                v-for="log in consoleLogs"
                :key="log.id"
                class="log-entry"
                :class="log.level"
              >
                <span class="log-dot">•</span>
                <span class="log-content">{{ log.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>

    <!-- Status Bar (Clean Ubuntu Dark Aubergine `#2C001E` bar without duplicate cut-off buttons) -->
    <footer class="ubuntu-bottom-statusbar">
      <div class="statusbar-left-group">
        <span class="statusbar-brand-tag">
          <span class="statusbar-mini-dot"></span>
          LemHand Pages
        </span>
        <span class="statusbar-id-tag">ID: {{ projectId }}</span>
      </div>

      <div class="statusbar-right-group">
        <span>Ln {{ cursorPosition.line }}, Col {{ cursorPosition.col }}</span>
        <span>Spaces: 2</span>
        <span>UTF-8</span>
        <span class="statusbar-lang-badge">{{ getLanguageForFilename(activeFile).toUpperCase() }}</span>
      </div>
    </footer>

    <!-- Official Ubuntu Vanilla Framework Modal for Share -->
    <div v-if="showShareModal" class="p-modal-backdrop" @click="showShareModal = false">
      <div class="p-modal__dialog share-dialog-box" @click.stop role="dialog">
        <header class="p-modal__header">
          <h3 class="p-modal__title">Share LemHand Project</h3>
          <button class="p-modal__close" @click="showShareModal = false" aria-label="Close dialog">&times;</button>
        </header>

        <div class="p-modal__body" style="padding: 1.5rem;">
          <p style="margin-bottom: 1rem; color: #333333; font-size: 0.95rem;">
            Anyone with this link can view and run your project!
          </p>

          <div style="display: flex; gap: 8px; margin-bottom: 1.25rem;">
            <input
              type="text"
              readonly
              :value="shareUrl"
              style="flex: 1; padding: 8px 12px; font-size: 0.9rem; border: 1px solid #ccc; border-radius: 4px; background: #fafafa; font-family: monospace;"
            />
            <button @click="copyShareLink" class="p-button--positive is-dense">
              {{ copied ? "Copied! ✓" : "Copy Link" }}
            </button>
          </div>

          <div class="share-callout-notice">
            💡 <strong>Note:</strong> Independent project instance (NO COLLABORATIONS). Anyone opening this link gets their own runnable copy without editing conflicts.
          </div>
        </div>

        <footer class="p-modal__footer" style="display: flex; justify-content: flex-end; padding: 1rem 1.5rem; background: #f7f7f7; border-top: 1px solid #e5e5e5;">
          <button @click="showShareModal = false" class="p-button is-dense">Done</button>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Full window container with Ubuntu font and absolute viewport containment */
.ubuntu-ide-window {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100vh;
  display: flex;
  flex-direction: column;
  background-color: #111111;
  color: #dfdbd2;
  font-family: Ubuntu, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  overflow: hidden;
  user-select: none;
  z-index: 1000;
  box-sizing: border-box;
}

/* 1. Canonical Header (Height: 36px, clean title input, right buttons) */
.canonical-header {
  height: 36px;
  background-color: #242424;
  border-bottom: 1px solid #333333;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  flex-shrink: 0;
  z-index: 10;
}

.header-section-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.header-back-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  color: #aea79f;
  border-radius: 4px;
  text-decoration: none;
  transition: all 0.15s ease;
}

.header-back-btn:hover {
  background-color: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.header-brand-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 700;
  font-size: 13px;
  color: #ffffff;
}

.ubuntu-brand-badge {
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand-text {
  letter-spacing: 0.2px;
}

.header-divider {
  width: 1px;
  height: 16px;
  background-color: #444444;
}

/* Header Title Input (Clean transparent input like LemWord / LemSheets / LemPresent) */
.header-title-input {
  background: transparent;
  border: 1px solid transparent;
  color: #ffffff;
  font-weight: 600;
  font-size: 13px;
  padding: 3px 8px;
  border-radius: 4px;
  outline: none;
  width: 220px;
  font-family: inherit;
  transition: all 0.15s ease;
}

.header-title-input:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: #444444;
}

.header-title-input:focus {
  background: #181818;
  border-color: #E95420;
}

.save-chip {
  font-size: 11px;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.1);
  border: 1px solid rgba(56, 189, 248, 0.2);
  padding: 2px 8px;
  border-radius: 12px;
}

.header-section-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background-color: #2b2b2b;
  color: #aea79f;
  border: 1px solid #3c3c3c;
  font-size: 12px;
  font-weight: 500;
  padding: 0 11px;
  height: 26px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
  font-family: inherit;
  box-sizing: border-box;
  vertical-align: middle;
}

.header-btn:hover {
  background-color: #383838;
  color: #ffffff;
  border-color: #4a4a4a;
}

.header-btn.active {
  background-color: rgba(233, 84, 32, 0.2);
  border-color: #E95420;
  color: #ffffff;
}

/* Ubuntu Brand Orange Share Button */
.header-share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background-color: #E95420;
  color: #ffffff;
  border: 1px solid #d84513;
  font-size: 12px;
  font-weight: 600;
  padding: 0 14px;
  height: 26px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.15s ease;
  font-family: inherit;
  box-sizing: border-box;
  vertical-align: middle;
}

.header-share-btn:hover {
  background-color: #d84513;
  border-color: #c03d10;
  box-shadow: 0 2px 8px rgba(233, 84, 32, 0.4);
}

/* 2. Workspace Body */
.workspace-area {
  display: flex;
  flex: 1;
  overflow: hidden;
}

/* Activity Strip (Left) */
.activity-strip {
  width: 44px;
  background-color: #1a1a1a;
  border-right: 1px solid #282828;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 6px 0;
  flex-shrink: 0;
}

.activity-icon-btn {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: #888888;
  cursor: pointer;
  transition: color 0.15s;
  position: relative;
}

.activity-icon-btn:hover {
  color: #ffffff;
}

.activity-icon-btn.active {
  color: #ffffff;
}

/* Ubuntu Orange Active Bar Marker */
.activity-icon-btn.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  background-color: #E95420;
  border-radius: 0 2px 2px 0;
}

/* Sidebar Pane */
.sidebar-pane {
  width: 200px;
  background-color: #1f1f1f;
  border-right: 1px solid #2e2e2e;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}

.sidebar-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.sidebar-header-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.8px;
  color: #aea79f;
  border-bottom: 1px solid #2b2b2b;
}

.sidebar-btn-group {
  display: flex;
  gap: 3px;
}

.sidebar-mini-btn {
  background: transparent;
  border: none;
  color: #aea79f;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 3px;
  display: flex;
  align-items: center;
}

.sidebar-mini-btn:hover {
  background: #333333;
  color: #ffffff;
}

.folder-title-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  color: #dfdbd2;
}

.folder-title-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-tree-list {
  list-style: none;
  padding: 0;
  margin: 0;
}

.file-tree-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px 5px 16px;
  font-size: 13px;
  color: #aea79f;
  cursor: pointer;
  position: relative;
  transition: all 0.1s;
}

.file-tree-item:hover {
  background-color: #282828;
  color: #ffffff;
}

.file-tree-item.active {
  background-color: #2b2b2b;
  color: #ffffff;
  font-weight: 500;
}

.file-tree-item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background-color: #E95420;
}

.file-icon-badge {
  font-size: 12px;
  font-family: monospace;
  font-weight: 700;
  width: 16px;
  text-align: center;
}

.file-label-text {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-del-btn {
  background: transparent;
  border: none;
  color: #888888;
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  opacity: 0;
  transition: opacity 0.15s;
}

.file-tree-item:hover .file-del-btn {
  opacity: 1;
}

.file-del-btn:hover {
  color: #ef4444;
}

/* Settings Form in Sidebar */
.sidebar-settings-body {
  padding: 12px;
}

.settings-row {
  margin-bottom: 14px;
}

.settings-row label {
  display: block;
  font-size: 11px;
  margin-bottom: 5px;
  color: #dfdbd2;
}

.settings-select {
  width: 100%;
  background: #2b2b2b;
  color: white;
  border: 1px solid #444444;
  padding: 5px;
  font-size: 12px;
  border-radius: 4px;
  outline: none;
}

.settings-slider {
  width: 100%;
  accent-color: #E95420;
}

.settings-row.checkbox-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.settings-row.checkbox-row label {
  margin-bottom: 0;
}

/* 3. Main Center Area (Split Editor & Live Preview) */
.main-editor-preview-split {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.code-editor-column {
  display: flex;
  flex-direction: column;
  height: 100%;
  border-right: 1px solid #2e2e2e;
}

/* Ubuntu Style Tabs Bar */
.editor-tabs-bar {
  display: flex;
  align-items: center;
  height: 34px;
  background-color: #1a1a1a;
  border-bottom: 1px solid #282828;
  overflow-x: auto;
  flex-shrink: 0;
}

.editor-tabs-bar::-webkit-scrollbar {
  height: 2px;
}

.editor-tabs-bar::-webkit-scrollbar-thumb {
  background: #444444;
}

.code-tab {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 12px;
  font-size: 12px;
  background-color: #242424;
  border-right: 1px solid #1a1a1a;
  cursor: pointer;
  color: #aea79f;
  position: relative;
  transition: all 0.1s;
}

.code-tab:hover {
  background-color: #2b2b2b;
  color: #ffffff;
}

.code-tab.active {
  background-color: #1e1e1e;
  color: #ffffff;
  font-weight: 500;
  border-top: 2.5px solid #E95420; /* Canonical Orange Top Accent */
}

.code-tab-name {
  white-space: nowrap;
}

.code-tab-close {
  background: transparent;
  border: none;
  color: #888888;
  font-size: 14px;
  cursor: pointer;
  padding: 0 2px;
  border-radius: 3px;
}

.code-tab-close:hover {
  background-color: #3e3e3e;
  color: #ffffff;
}

.new-code-tab-btn {
  background: transparent;
  border: none;
  color: #aea79f;
  font-size: 16px;
  padding: 0 10px;
  cursor: pointer;
}

.new-code-tab-btn:hover {
  color: #ffffff;
}

.monaco-editor-mount {
  flex: 1;
  width: 100%;
  overflow: hidden;
}

/* 4. Live Preview Output Column */
.preview-output-column {
  width: 50%;
  display: flex;
  flex-direction: column;
  background: #1e1e1e;
  overflow: hidden;
  position: relative;
}

.preview-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 34px;
  background: #242424;
  border-bottom: 1px solid #333333;
  padding: 0 8px;
  color: #dfdbd2;
  flex-shrink: 0;
}

.preview-url-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #181818;
  border: 1px solid #383838;
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 11px;
  font-family: monospace;
  color: #aea79f;
}

.url-dot {
  width: 6px;
  height: 6px;
  background: #22c55e;
  border-radius: 50%;
  display: inline-block;
}

.preview-actions-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 24px;
}

.device-segment-group {
  display: inline-flex;
  align-items: center;
  background: #181818;
  border: 1px solid #383838;
  border-radius: 4px;
  padding: 1px;
  height: 24px;
  box-sizing: border-box;
}

.device-segment-btn {
  background: transparent;
  border: none;
  width: 22px;
  height: 20px;
  padding: 0;
  border-radius: 3px;
  cursor: pointer;
  color: #888888;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
  line-height: 1;
}

.device-segment-btn:hover {
  color: #dfdbd2;
  background: rgba(255, 255, 255, 0.06);
}

.device-segment-btn.active {
  background: #E95420;
  color: #ffffff;
}

.preview-action-icon-btn {
  background: #2b2b2b;
  border: 1px solid #3c3c3c;
  color: #aea79f;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
  box-sizing: border-box;
}

.preview-action-icon-btn:hover {
  background: #383838;
  color: #ffffff;
  border-color: #4a4a4a;
}

.console-badge-btn {
  background: #2b2b2b;
  border: 1px solid #3c3c3c;
  color: #aea79f;
  font-size: 11px;
  height: 24px;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: all 0.15s ease;
  font-family: inherit;
  box-sizing: border-box;
  line-height: 1;
}

.console-badge-btn:hover {
  background: #383838;
  color: #ffffff;
  border-color: #4a4a4a;
}

.console-badge-btn.active {
  background: #E95420;
  border-color: #E95420;
  color: #ffffff;
}

.console-tag {
  font-size: 10px;
  background: rgba(255, 255, 255, 0.18);
  padding: 1px 4px;
  border-radius: 3px;
  font-weight: 600;
}

/* Preview Viewport Container */
.preview-viewport-container {
  flex: 1;
  width: 100%;
  background: #111111;
  display: flex;
  justify-content: center;
  align-items: stretch;
  overflow: hidden;
}

.preview-viewport-container.tablet {
  max-width: 768px;
  margin: 0 auto;
  border-left: 1px solid #333;
  border-right: 1px solid #333;
}

.preview-viewport-container.mobile {
  max-width: 375px;
  margin: 0 auto;
  border-left: 1px solid #333;
  border-right: 1px solid #333;
}

.preview-iframe-element {
  width: 100%;
  height: 100%;
  border: none;
  background: #111111;
  display: block;
}

/* Console Drawer */
.console-bottom-drawer {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 160px;
  background: #181818;
  border-top: 1px solid #333333;
  display: flex;
  flex-direction: column;
  z-index: 10;
}

.console-drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 10px;
  background: #242424;
  font-size: 11px;
  font-weight: 600;
  color: #aea79f;
  border-bottom: 1px solid #333333;
}

.clear-logs-btn {
  background: transparent;
  border: none;
  color: #888888;
  font-size: 11px;
  cursor: pointer;
}

.clear-logs-btn:hover {
  color: #ffffff;
}

.console-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px;
  font-family: "Ubuntu Mono", monospace;
  font-size: 12px;
}

.no-logs-msg {
  color: #666666;
  font-style: italic;
}

.log-entry {
  display: flex;
  gap: 8px;
  padding: 2px 0;
}

.log-entry.info {
  color: #dfdbd2;
}

.log-entry.warn {
  color: #facc15;
}

.log-entry.error {
  color: #ef4444;
}

/* 5. Clean Ubuntu Bottom Status Bar (No duplicate button cut off) */
.ubuntu-bottom-statusbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  height: 22px;
  background-color: #1e1e1e;
  border-top: 1px solid #2e2e2e;
  color: #aea79f;
  font-size: 11px;
  padding: 0 10px;
  flex-shrink: 0;
  z-index: 10;
}

.statusbar-left-group,
.statusbar-right-group {
  display: flex;
  align-items: center;
  gap: 12px;
}

.statusbar-brand-tag {
  display: flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: #ffffff;
}

.statusbar-mini-dot {
  width: 6px;
  height: 6px;
  background: #E95420;
  border-radius: 50%;
  display: inline-block;
}

.statusbar-id-tag {
  color: #777777;
}

.statusbar-lang-badge {
  background: rgba(233, 84, 32, 0.2);
  color: #E95420;
  padding: 1px 5px;
  border-radius: 3px;
  font-weight: 600;
  font-size: 10px;
}

/* 6. Official Vanilla Framework Modal for Share */
.p-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10000;
}

.share-dialog-box {
  max-width: 500px;
  width: 90%;
  background: #ffffff;
  border-radius: 8px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
  overflow: hidden;
}

.share-callout-notice {
  background: #fdf6ec;
  border: 1px solid #f9d8a5;
  border-radius: 6px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: #8c5717;
}
</style>
