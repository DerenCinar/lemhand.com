<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import lemaiLogo from '../assets/lemai-logo.png'
import gdriveLogo from '../assets/google-drive-logo.svg'
import { fetchTopicResearchForQuiz, fetchTopicResearchForSlides, isVaguePronounTopic, lookupOnlineFacts, tryFetchWeather, trySolveExactReasoning, trySolveMath } from '../lemai/tools.js'
import {
  extractPythonToolCode,
  runSandboxedPython,
  shouldUsePythonTool,
  synthesizeMathPythonTool,
} from '../lemai/py_runner.js'
import { readUploadedFile } from '../lemai/file_reader.js'
import {
  answerQuestionFromAttachments,
  buildSlidesFromAttachments,
  extractDocumentStructure,
  findRelevantDocPassages,
  isSummaryRequest,
  summarizeAttachments,
} from '../lemai/doc_analyzer.js'
import { buildWriterPrompt, detectWritingRequest, ensureWriterOnTopic, fetchWriterWebResearch } from '../lemai/writer_helper.js'
import { detectQuizRequest, generateInteractiveQuiz } from '../lemai/quiz_helper.js'
import {
  INTERNAL_CANVAS_MODEL,
  INTERNAL_PY_MODEL,
  INTERNAL_WRITER_MODEL,
  MODEL_CATALOG,
  resolveSecureLoadConfig,
} from '../lemai/vault_client.js'
import { detectDeviceProfile, pickRecommendedModel, rateModelForDevice } from '../lemai/device_profile.js'
import {
  BROWSER_MODEL_PRESETS,
  LOCAL_SERVER_PRESETS,
  classifyModelLoadError,
  createBrowserModelEntry,
  createLocalServerModelEntry,
  discoverLocalServerModels,
  extractCodeForCanvas,
  getCanvasFileMeta,
  loadCustomModels,
  parseThinkingResponse,
  saveCustomModels,
  streamLocalServerChat,
} from '../lemai/custom_models.js'
import { analyzeCanvasRequest, applyCanvasPostGuard, enrichCanvasSpecWithFacts } from '../lemai/canvas_helper.js'
import {
  buildDocFromResearch,
  buildSlidesFromResearch,
  connectGoogleDrive,
  deriveDocTitle,
  detectDriveIntent,
  disconnectGoogleDrive,
  findDriveMatches,
  formatDriveError,
  getCustomGoogleClientIdOverride,
  hasWriteScope,
  listDriveFiles,
  loadDriveSession,
  readDriveFile,
  saveSheetToDrive,
  saveSlidesToDrive,
  saveToDrive,
  setSavedGoogleClientId,
} from '../lemai/gdrive.js'

const THINKING_PRESETS = {
  low: { label: 'Low', temperature: 0.35, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 90, rag: false, ragChars: 280 },
  medium: { label: 'Medium', temperature: 0.45, topK: 40, topP: 0.92, repetitionPenalty: 1.15, maxTokens: 150, rag: true, ragChars: 420 },
  high: { label: 'High', temperature: 0.3, topK: 40, topP: 0.9, repetitionPenalty: 1.15, maxTokens: 240, rag: true, ragChars: 600 },
}

const SLASH_COMMANDS = [
  { cmd: '/canvas', mode: 'canvas', label: 'Canvas', desc: 'Build live HTML, CSS & JS webpages & games', badge: 'HTML/JS' },
  { cmd: '/quiz', mode: 'quiz', label: 'Quiz', desc: 'Create interactive quizzes on any topic or study guide', badge: 'Study' },
  { cmd: '/python', mode: 'python', label: 'Python Tool', desc: 'Generate & run a custom Python tool (LemAI-Py)', badge: 'Pyodide' },
  { cmd: '/clear', mode: 'clear', label: 'New Chat', desc: 'Clear conversation and close studio pane', badge: 'Reset' },
]

const SUGGESTIONS = [
  { label: '/canvas Create a dark green interactive Pomodoro timer webpage', prompt: '/canvas Make a 25-minute Pomodoro focus timer webpage with start, pause, and reset.' },
  { label: '/write Essay on renewable energy following a 4-point rubric', prompt: '/write The impact of renewable energy on modern cities' },
  { label: 'Calculate compound interest on $1000 at 5% for 10 years', prompt: 'Calculate compound interest on $1000 at 5% for 10 years compounded monthly.' },
  { label: 'Who are you and who made you?', prompt: 'Who are you and who made you?' },
]

// UI & theme state (persisted in localStorage + cookie cache)
function loadCachedTheme() {
  try {
    const ls = localStorage.getItem('lemai_theme')
    if (ls === 'light' || ls === 'dark') return ls
  } catch { /* ignore */ }
  try {
    const m = document.cookie.match(/(?:^|;\s*)lemai_theme=(light|dark)\b/)
    if (m) return m[1]
  } catch { /* ignore */ }
  return 'dark'
}

const theme = ref(loadCachedTheme())
const isLanding = ref(true)
const showPlusMenu = ref(false)
const showModels = ref(false)
const showLegacyModels = ref(false)
const showNerdSettings = ref(false)
const showPermissionsMenu = ref(false)
const sidebarExpanded = ref(false)

// Per-chat Permissions (persisted in localStorage so your defaults stick!)
const PERMS_KEY = 'lemai_permissions_v1'
function loadCachedPermissions() {
  try {
    const raw = JSON.parse(localStorage.getItem(PERMS_KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}
const _savedPerms = loadCachedPermissions()
const permFiles = ref(_savedPerms.files ?? true)
const permStudioTools = ref(_savedPerms.studioTools ?? true)
const permPrivacy = ref(_savedPerms.privacy ?? false)
const permGDriveRead = ref(_savedPerms.gdriveRead ?? false)
const permGDriveWrite = ref(_savedPerms.gdriveWrite ?? false)
const activeRailPanel = ref(null) // null | 'search' | 'settings'
const searchQuery = ref('')
const searchInputRef = ref(null)

// File / Code / PDF attachments
const attachments = ref([])
const fileInputRef = ref(null)
const codeInputRef = ref(null)
const pdfInputRef = ref(null)

// Saved chat history for sidebar Search & switching
const CHATS_KEY = 'lemai_saved_chats_v1'
function loadSavedChatsFromStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHATS_KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}
const savedChats = ref(loadSavedChatsFromStorage())
let currentChatId = `chat_${Date.now()}`

// Slash command & tool mode state
const activeMode = ref(null) // null | 'canvas' | 'writer' | 'python'
const slashIdx = ref(0)

// Right-side Split Studio Pane state
const studioMode = ref(null) // null | 'canvas' | 'writer'
const canvasTab = ref('preview') // 'preview' | 'code'
const canvasHtml = ref('')
const canvasTitle = ref('LemAI Canvas')
const canvasLang = ref('html')
const canvasCopied = ref(false)
const canvasPreviewable = computed(() => getCanvasFileMeta(canvasLang.value).previewable)
const canvasLangLabel = computed(() => getCanvasFileMeta(canvasLang.value).label)
let customCanvasForceTurn = false

const writerFormat = ref('Essay')
const writerTone = ref('Academic')
const writerLength = ref('Medium')
const writerRubric = ref('Clear thesis statement\nAt least 3 supporting arguments\nReal-world examples\nStrong conclusion')
const showRubricDrawer = ref(true)
const writerDoc = ref('')
const writerCopied = ref(false)

// Interactive Quiz Studio state
const quizData = ref(null) // { title, subtitle, sourceLabel, difficulty, sources, questions: [...] }
const quizAnswers = ref({}) // { [qIndex]: chosenChoiceIndex }
const quizDifficulty = ref('Medium')
const quizLastParams = ref(null) // { topic, count, attachments }

const quizAnsweredCount = computed(() => Object.keys(quizAnswers.value).length)
const quizCorrectCount = computed(() => {
  if (!quizData.value?.questions?.length) return 0
  return quizData.value.questions.reduce((acc, q, idx) => (quizAnswers.value[idx] === q.answerIndex ? acc + 1 : acc), 0)
})
const quizComplete = computed(() => {
  const total = quizData.value?.questions?.length || 0
  return total > 0 && quizAnsweredCount.value >= total
})
const quizPct = computed(() => {
  const total = quizData.value?.questions?.length || 0
  return total ? Math.round((quizCorrectCount.value / total) * 100) : 0
})

// Model & loading state (keep 1.5 Mini as fast default on first load; 2.0 Pro available at top of selector!)
const builtInModels = MODEL_CATALOG
const customModels = ref(loadCustomModels())
const allModels = computed(() => [...builtInModels, ...customModels.value])
const activeModel = ref(builtInModels.find((m) => m.id === 'lemai-1-5-mini') || builtInModels[0])
const modelReady = ref(false)
const loadVisible = ref(true)
const loadError = ref(false)
const loadText = ref('Preparing LemAI...')
const loadPct = ref(4)
const footStatus = ref('LemAI is a custom AI by LemHand and can make mistakes.')

// First-time Welcome Modal & Model Error Popup state
const ONBOARD_KEY = 'lemai_onboarded_v1'
const showWelcomeModal = ref(false)
const welcomeStep = ref(1) // 1 = Permissions, 2 = Choose Model
const welcomeSelectedModelId = ref('lemai-1-5-mini')
const welcomeQwenPresets = BROWSER_MODEL_PRESETS.slice(0, 3)
const deviceProfile = ref(null)
const deviceScanning = ref(true)
const welcomeUserPicked = ref(false)
const recommendedKey = computed(() =>
  pickRecommendedModel(deviceProfile.value, [
    ...currentModels.value,
    ...welcomeQwenPresets.map((p) => ({ ...p, provider: 'hf-browser' })),
  ])
)
const recommendedModelName = computed(() => {
  const k = recommendedKey.value
  const q = welcomeQwenPresets.find((p) => p.repoId === k)
  return q?.name || allModels.value.find((m) => m.id === k)?.name || ''
})
function getFit(m, isHf = false) {
  return rateModelForDevice(deviceProfile.value, isHf ? { ...m, provider: 'hf-browser' } : m)
}
function pickWelcomeModel(key) {
  welcomeUserPicked.value = true
  welcomeSelectedModelId.value = key
}
async function runDeviceScan() {
  deviceScanning.value = true
  try {
    deviceProfile.value = await detectDeviceProfile()
    if (!welcomeUserPicked.value && recommendedKey.value) {
      welcomeSelectedModelId.value = recommendedKey.value
    }
  } catch {
    deviceProfile.value = null
  } finally {
    deviceScanning.value = false
  }
}
const welcomeSelectedModelName = computed(() => {
  const id = welcomeSelectedModelId.value
  const q = welcomeQwenPresets.find((p) => p.repoId === id)
  if (q) return q.name
  const m = allModels.value.find((x) => x.id === id)
  return m?.name || 'Selected Model'
})
const welcomePresetMode = computed(() => (permPrivacy.value && !knobRag.value ? 'private' : 'default'))
const modelErrorPopup = ref(null) // { title, message, detail, modelName } | null
const showErrorDetail = ref(false)
const isModelLoading = computed(() => !modelReady.value && !loadError.value && !showWelcomeModal.value)

// Add Model Modal state
const showAddModelModal = ref(false)
const addModelTab = ref('browser') // 'browser' | 'server'
const showCustomHfForm = ref(false)
const customHfRepo = ref('')
const customHfName = ref('')
const customHfDtype = ref('q4')
const customHfError = ref('')

const serverPresetId = ref('ollama')
const serverBaseUrl = ref(LOCAL_SERVER_PRESETS[0].baseUrl)
const serverModelId = ref('')
const serverDisplayName = ref('')
const serverApiKey = ref('')
const serverScanning = ref(false)
const serverScanError = ref('')
const discoveredServerModels = ref([])

let hfWorker = null
let localServerAbort = null

// Generation knobs
const thinkingLevel = ref('medium')
const knobTemp = ref(0.45)
const knobTopK = ref(40)
const knobTopP = ref(0.92)
const knobRep = ref(1.15)
const knobLen = ref(150)
const knobRag = ref(_savedPerms.webSearch ?? true)
const knobPyTools = ref(_savedPerms.python ?? true)

function getCurrentPermissionsSnapshot() {
  return {
    webSearch: knobRag.value,
    python: knobPyTools.value,
    files: permFiles.value,
    studioTools: permStudioTools.value,
    privacy: permPrivacy.value,
    gdriveRead: permGDriveRead.value,
    gdriveWrite: permGDriveWrite.value,
  }
}

function applyPermissionsSnapshot(perms) {
  if (!perms || typeof perms !== 'object') return
  if (typeof perms.webSearch === 'boolean') knobRag.value = perms.webSearch
  if (typeof perms.python === 'boolean') knobPyTools.value = perms.python
  if (typeof perms.files === 'boolean') permFiles.value = perms.files
  if (typeof perms.studioTools === 'boolean') permStudioTools.value = perms.studioTools
  if (typeof perms.privacy === 'boolean') permPrivacy.value = perms.privacy
  if (typeof perms.gdriveRead === 'boolean') permGDriveRead.value = perms.gdriveRead
  if (typeof perms.gdriveWrite === 'boolean') permGDriveWrite.value = perms.gdriveWrite
  savePermissions()
}

function savePermissions() {
  try {
    localStorage.setItem(PERMS_KEY, JSON.stringify(getCurrentPermissionsSnapshot()))
  } catch { /* ignore */ }
}

function togglePermission(key) {
  if (key === 'webSearch') knobRag.value = !knobRag.value
  else if (key === 'python') knobPyTools.value = !knobPyTools.value
  else if (key === 'files') permFiles.value = !permFiles.value
  else if (key === 'studioTools') permStudioTools.value = !permStudioTools.value
  else if (key === 'privacy') permPrivacy.value = !permPrivacy.value
  else if (key === 'gdriveRead') {
    permGDriveRead.value = !permGDriveRead.value
    if (!permGDriveRead.value) permGDriveWrite.value = false
  } else if (key === 'gdriveWrite') {
    permGDriveWrite.value = !permGDriveWrite.value
    if (permGDriveWrite.value) permGDriveRead.value = true
  }
  savePermissions()
  if (messages.value.length > 0) persistCurrentChat()
}

function applyPermissionPreset(preset) {
  if (preset === 'private') {
    knobRag.value = false
    knobPyTools.value = true
    permFiles.value = true
    permStudioTools.value = true
    permPrivacy.value = true
    permGDriveRead.value = false
    permGDriveWrite.value = false
  } else {
    knobRag.value = true
    knobPyTools.value = true
    permFiles.value = true
    permStudioTools.value = true
    permPrivacy.value = false
    permGDriveRead.value = false
    permGDriveWrite.value = false
  }
  savePermissions()
  if (messages.value.length > 0) persistCurrentChat()
}

const enabledPermCount = computed(() => {
  return [
    knobRag.value,
    knobPyTools.value,
    permFiles.value,
    permStudioTools.value,
    permPrivacy.value,
    permGDriveRead.value,
    permGDriveWrite.value,
  ].filter(Boolean).length
})

// Real Google Drive OAuth2 & File Browser state
const driveSession = ref(loadDriveSession())
const driveConnecting = ref(false)
const driveError = ref('')
const driveSaving = ref(false)
const showDrivePicker = ref(false)
const driveFiles = ref([])
const driveSearchQuery = ref('')
const driveLoadingFiles = ref(false)
const driveAttachingId = ref('')
const showDriveClientConfig = ref(false)
const customGoogleClientId = ref(getCustomGoogleClientIdOverride())

const driveConnected = computed(() => Boolean(driveSession.value?.accessToken))
const driveHasWrite = computed(() => hasWriteScope(driveSession.value))

function saveGoogleClientIdSetting() {
  setSavedGoogleClientId(customGoogleClientId.value)
  driveError.value = ''
  showDriveClientConfig.value = false
}

async function connectDriveAction(requireWrite = null) {
  const wantWrite = requireWrite !== null ? Boolean(requireWrite) : Boolean(permGDriveWrite.value)
  driveConnecting.value = true
  driveError.value = ''
  try {
    const sess = await connectGoogleDrive({
      write: wantWrite,
      customClientId: customGoogleClientId.value.trim() || null,
    })
    driveSession.value = sess
    permGDriveRead.value = true
    if (wantWrite) permGDriveWrite.value = true
    savePermissions()
    footStatus.value = `Connected Google Drive (${sess.email}) • ${wantWrite ? 'Read & Write' : 'Read-only'}`
    return sess
  } catch (err) {
    driveError.value = formatDriveError(err)
    return null
  } finally {
    driveConnecting.value = false
  }
}

async function disconnectDriveAction() {
  await disconnectGoogleDrive()
  driveSession.value = null
  driveFiles.value = []
  showDrivePicker.value = false
  driveError.value = ''
  footStatus.value = 'Disconnected Google Drive.'
}

async function refreshDriveFiles(query = null) {
  const q = query !== null ? query : driveSearchQuery.value
  driveLoadingFiles.value = true
  driveError.value = ''
  try {
    driveFiles.value = await listDriveFiles({ query: q, pageSize: 25 })
  } catch (err) {
    driveError.value = formatDriveError(err)
    driveSession.value = loadDriveSession()
  } finally {
    driveLoadingFiles.value = false
  }
}

async function openDrivePicker() {
  showPlusMenu.value = false
  showPermissionsMenu.value = false
  driveError.value = ''
  if (!permGDriveRead.value) {
    permGDriveRead.value = true
    savePermissions()
  }
  if (!driveConnected.value) {
    const sess = await connectDriveAction(permGDriveWrite.value)
    if (!sess) {
      showPermissionsMenu.value = true
      return
    }
  }
  showDrivePicker.value = true
  await refreshDriveFiles()
}

async function attachDriveFile(file) {
  if (!file || driveAttachingId.value) return
  driveAttachingId.value = file.id
  driveError.value = ''
  try {
    const parsed = await readDriveFile(file)
    const kb = Math.max(1, Math.round((parsed.size || parsed.content.length) / 1024))
    parsed.sizeLabel = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`
    attachments.value.push(parsed)
    showDrivePicker.value = false
    nextTick(() => inputRef.value?.focus())
  } catch (err) {
    driveError.value = formatDriveError(err)
  } finally {
    driveAttachingId.value = ''
  }
}

async function saveContentToDriveAction({ targetType = 'doc', name, content, mimeType = 'text/plain', convertToGoogleDoc = false, subtitle = '', slidesData = null }) {
  if (!content || !String(content).trim()) return null
  if (!permGDriveWrite.value) {
    permGDriveRead.value = true
    permGDriveWrite.value = true
    savePermissions()
  }
  if (!driveConnected.value || !driveHasWrite.value) {
    const sess = await connectDriveAction(true)
    if (!sess) {
      showPermissionsMenu.value = true
      return null
    }
  }
  driveSaving.value = true
  driveError.value = ''
  try {
    const saved = targetType !== 'doc'
      ? await performTypedDriveSave({ targetType, name, content, asGoogleDoc: convertToGoogleDoc, subtitle, slidesData })
      : await saveToDrive({ name, content, mimeType, convertToGoogleDoc })
    footStatus.value = `Saved "${saved.name}" to Google Drive!`
    return saved
  } catch (err) {
    driveError.value = formatDriveError(err)
    showPermissionsMenu.value = true
    return null
  } finally {
    driveSaving.value = false
  }
}

async function saveMessageToDrive(msg) {
  if (!msg?.text) return
  if (msg.slidesData?.slides?.length) {
    const saved = await saveContentToDriveAction({
      targetType: 'slides',
      name: msg.slidesData.deckTitle || deriveDocTitle(msg.text),
      content: msg.text,
      subtitle: msg.slidesData.subtitle || '',
      slidesData: msg.slidesData,
    })
    if (saved) {
      msg.driveSavedUrl = saved.webViewLink
      msg.driveSavedName = saved.name
    }
    return
  }
  const title = deriveDocTitle(msg.text, `LemAI Note - ${new Date().toISOString().slice(0, 10)}`)
  const saved = await saveContentToDriveAction({
    name: title,
    content: msg.text,
    convertToGoogleDoc: true,
  })
  if (saved) {
    msg.driveSavedUrl = saved.webViewLink
    msg.driveSavedName = saved.name
  }
}

async function saveWriterToDrive() {
  if (!writerDoc.value.trim()) return
  const firstHeading = (writerDoc.value.match(/^#\s+(.+)$/m) || [])[1]
  const name = (firstHeading || `LemAI ${writerFormat.value} ${new Date().toISOString().slice(0, 10)}`).slice(0, 72)
  const saved = await saveContentToDriveAction({
    name,
    content: writerDoc.value,
    convertToGoogleDoc: true,
  })
  if (saved) {
    messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: `Saved "${saved.name}" to your Google Drive as a Google Doc!`,
      meta: 'Google Drive • Saved Google Doc',
      driveSavedUrl: saved.webViewLink,
      driveSavedName: saved.name,
      streaming: false,
      copied: false,
    })
    scrollToBottom()
  }
}

async function saveCanvasToDrive() {
  if (!canvasHtml.value.trim()) return
  const slug = (canvasTitle.value || 'lemai-canvas').replace(/[^a-z0-9-_ ]+/gi, '').trim() || 'lemai-canvas'
  const saved = await saveContentToDriveAction({
    name: `${slug}.html`,
    content: canvasHtml.value,
    mimeType: 'text/html',
    convertToGoogleDoc: false,
  })
  if (saved) {
    messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: `Saved "${saved.name}" to your Google Drive!`,
      meta: 'Google Drive • Saved HTML',
      driveSavedUrl: saved.webViewLink,
      driveSavedName: saved.name,
      streaming: false,
      copied: false,
    })
    scrollToBottom()
  }
}

async function processDriveFileForTask(targetFile, task, rawPrompt, existingIdx = -1) {
  let idx = existingIdx
  if (idx < 0) {
    idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: `Reading "${targetFile.name}" (${targetFile.kindLabel}) from Google Drive...`,
      meta: `Google Drive • ${targetFile.kindLabel}`,
      streaming: true,
      copied: false,
    }) - 1
  } else if (messages.value[idx]) {
    messages.value[idx].text = `Reading "${targetFile.name}" (${targetFile.kindLabel}) from Google Drive...`
    messages.value[idx].streaming = true
  }
  scrollToBottom()

  try {
    const parsed = await readDriveFile(targetFile)
    rememberChatDocuments([parsed])

    // Task 1: Launch Interactive Quiz Studio directly on this Google Drive document!
    if (task === 'quiz') {
      if (messages.value[idx]) messages.value.splice(idx, 1)
      if (!permStudioTools.value) {
        const denyText = 'Quiz Studio is currently disabled in Permissions. Open Permissions in the top-right corner and check Canvas, Quiz & Writer Tools to enable it.'
        messages.value.push({ id: ++reqCounter, role: 'assistant', text: denyText, meta: 'Google Drive • Permission Required', streaming: false, copied: false })
        scrollToBottom()
        return
      }
      const myReqId = ++reqCounter
      currentReqId = myReqId
      generating.value = true
      await runQuizGeneration(rawPrompt || `Create a quiz on ${targetFile.name}`, [parsed], myReqId, null)
      return
    }

    // Task 2: Specific question about the file -> answer strictly from the full Drive document (no hallucinated model guesses)!
    if (task === 'question') {
      const struct = parsed.badge === 'CODE' ? null : extractDocumentStructure(parsed)
      const answer = answerQuestionFromAttachments([parsed], rawPrompt)
      messages.value[idx].streaming = false
      messages.value[idx].text = answer
      messages.value[idx].meta = `Google Drive • Document Q&A (${targetFile.kindLabel})`
      messages.value[idx].driveSavedUrl = targetFile.webViewLink
      messages.value[idx].driveSavedName = targetFile.name
      messages.value[idx].ragInfo = {
        source: `Google Drive: ${targetFile.name}`,
        topic: struct?.detectedTheme || targetFile.name,
        summary: struct
          ? `Searched all ${struct.pageCount} page(s) (${struct.wordCount} words)${struct.detectedTheme ? ` • Theme: ${struct.detectedTheme}` : ''}`
          : `Searched full file (${targetFile.name})`,
        sources: [{ title: targetFile.name, url: targetFile.webViewLink }],
      }
      chatHistory.push({ role: 'Assistant', text: answer })
      persistCurrentChat()
      scrollToBottom()
      return
    }

    // Task 3 (default / summarize / read): Clean structured summary of the Drive file
    const summary = summarizeAttachments([parsed])
    messages.value[idx].streaming = false
    messages.value[idx].text = summary
    messages.value[idx].meta = `Google Drive • ${task === 'summarize' ? 'Summary' : 'Read'} (${targetFile.kindLabel})`
    messages.value[idx].driveSavedUrl = targetFile.webViewLink
    messages.value[idx].driveSavedName = targetFile.name
    chatHistory.push({ role: 'Assistant', text: summary })
    persistCurrentChat()
  } catch (err) {
    if (messages.value[idx]) {
      messages.value[idx].streaming = false
      messages.value[idx].text = formatDriveError(err)
      messages.value[idx].meta = 'Google Drive • Error'
    }
    driveSession.value = loadDriveSession()
  }
  scrollToBottom()
}

async function selectDriveChip(msg, df) {
  if (msg?.driveTask) {
    // Disambiguation click -> immediately read & run the original requested task!
    msg.driveFiles = []
    await processDriveFileForTask(df, msg.driveTask, msg.drivePrompt || '')
    return
  }
  await attachDriveFile(df)
}

function safeHref(url) {
  try {
    const parsed = new URL(String(url || ''), window.location.origin)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '#'
  } catch {
    return '#'
  }
}

let pendingDriveSaveSpec = null

function cleanTopicFromUserPrompt(userText) {
  return String(userText || '')
    .replace(/^(?:can\s+you\s+|please\s+)?(?:write|create|make|draft|explain|plan|give\s+me|help\s+me\s+(?:with|plan))\s+(?:a|an|the|my|me)?\s*(?:short\s+|long\s+)?(?:story|essay|poem|report|email|budget|schedule|table|outline|slides?|presentation)?\s*(?:about|on|for)?\s*/i, '')
    .replace(/[?!.]+$/g, '')
    .trim()
    .slice(0, 64)
}

function findLatestSaveableContent(userRequest = '') {
  const candidates = []
  for (let i = messages.value.length - 1; i >= 0; i--) {
    const m = messages.value[i]
    if (m.role !== 'assistant' || !m.text || m.streaming) continue
    if (m.driveAction) continue
    if ((m.meta || '').startsWith('Google Drive')) continue
    if ((m.meta || '').includes('Permission Required')) continue
    const txt = m.text.trim()
    if (txt.length < 20) continue
    // Find preceding user message for title fallback
    let prevUser = ''
    for (let j = i - 1; j >= 0; j--) {
      if (messages.value[j].role === 'user') {
        prevUser = messages.value[j].text || ''
        break
      }
    }
    candidates.push({ msg: m, text: txt, prevUser })
  }

  let chosen = candidates[0] || null
  const reqLow = String(userRequest || '').toLowerCase()
  if (candidates.length > 1) {
    if (/\b(table|budget|numbers|csv|data|schedule|spreadsheet|sheet)\b/.test(reqLow)) {
      chosen = candidates.find((c) => /\|[\s\S]*\||:\s*\$?\d/.test(c.text)) || chosen
    } else if (/\b(outline|slides?|presentation|deck)\b/.test(reqLow)) {
      chosen = candidates.find((c) => /^##\s+/m.test(c.text) || /slide\s+\d+/i.test(c.text)) || chosen
    } else if (/\b(story|essay|poem|report|article|draft)\b/.test(reqLow)) {
      chosen = candidates.find((c) => c.msg.studioLink === 'writer' || c.text.length >= 160) || chosen
    }
  }

  const wDoc = writerDoc.value.trim()
  if (wDoc && (!chosen || chosen.msg.studioLink === 'writer' || wDoc.length > chosen.text.length * 1.15)) {
    const topicHint = cleanTopicFromUserPrompt(chosen?.prevUser || '')
    return { content: wDoc, suggestedTitle: deriveDocTitle(wDoc, topicHint) }
  }
  if (chosen) {
    const topicHint = cleanTopicFromUserPrompt(chosen.prevUser)
    return { content: chosen.text, suggestedTitle: deriveDocTitle(chosen.text, topicHint) }
  }
  return { content: '', suggestedTitle: '' }
}

async function performTypedDriveSave({ targetType = 'doc', name, content, asGoogleDoc = true, subtitle = '', slidesData = null }) {
  if (targetType === 'slides') {
    return saveSlidesToDrive({ name, content, subtitle, slidesData })
  }
  if (targetType === 'sheet') {
    return saveSheetToDrive({ name, content })
  }
  return saveToDrive({
    name,
    content,
    mimeType: asGoogleDoc ? 'text/html' : 'text/plain',
    convertToGoogleDoc: asGoogleDoc,
  })
}

async function handleDriveChatCommand(intent, rawText, passedReqId = null) {
  const typeLabel = intent.targetType === 'slides'
    ? 'Google Slides presentation'
    : (intent.targetType === 'sheet' ? 'Google Sheet' : 'Google Doc')

  // 1a. Combined 1-step "Write a story about X and add/save it to Google Drive" (or Sheet/Slides)
  if (intent.action === 'write_and_save') {
    if (!permGDriveWrite.value) {
      const txt = 'Google Drive Write access is currently disabled in Permissions. Open Permissions in the top-right corner, enable Google Drive — Write, and connect your Google account.'
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Permission Required', driveAction: 'connect-write', streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: txt })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    if (!driveConnected.value || !driveHasWrite.value) {
      const txt = `Connect your Google Drive account with Write access first, then I will generate it and save it straight as a ${typeLabel}.`
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Sign-In Required', driveAction: 'connect-write', streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: txt })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    pendingDriveSaveSpec = {
      targetType: intent.targetType || 'doc',
      title: intent.title || cleanTopicFromUserPrompt(intent.writePrompt) || '',
      asGoogleDoc: intent.asGoogleDoc !== false,
      slideCount: intent.slideCount || 0,
    }
    const writeSpec = detectWritingRequest(intent.writePrompt) || {
      format: intent.targetType === 'slides' ? 'Report' : (intent.targetType === 'sheet' ? 'Report' : 'Story'),
      tone: 'Informative',
      length: 'Medium',
      rubric: intent.targetType === 'slides'
        ? 'Clear Title | ## Slide Section Headings | Concise Factual Bullet Points | Key Takeaways'
        : 'Clear Structure | Supporting Details | Strong Conclusion',
      topic: intent.writePrompt,
      facts: '',
      ragInfo: null,
    }
    const myReqId = passedReqId || ++reqCounter
    currentReqId = myReqId
    generating.value = true
    await runWriterGeneration(intent.writePrompt, myReqId, writeSpec)
    return
  }

  // 1b. Write / Add / Save / Create Google Doc, Sheet, or Slides
  if (intent.action === 'write') {
    if (!permGDriveWrite.value) {
      const txt = 'Google Drive Write access is currently disabled in Permissions. Open Permissions in the top-right corner, enable Google Drive — Write, and connect your Google account.'
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Permission Required', driveAction: 'connect-write', streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: txt })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    if (!driveConnected.value || !driveHasWrite.value) {
      const txt = `Connect your Google Drive account with Write access first to create a ${typeLabel}.`
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Sign-In Required', driveAction: 'connect-write', streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: txt })
      persistCurrentChat()
      scrollToBottom()
      return
    }

    const lowRaw = String(rawText || '').toLowerCase()
    const refersToPrevious = /\b(above|previous|prior|that|this|it|from\s+(?:our|the)\s+chat|you\s+just\s+wrote|we\s+discussed|hierüber|darüber|daraus|eso|esto)\b/i.test(lowRaw)
    const contextual = intent.content
      ? { content: intent.content, suggestedTitle: '' }
      : findLatestSaveableContent(rawText)

    let bodyContent = contextual.content
    let fallbackTopic = contextual.suggestedTitle
    const cleanFreshTopic = String(intent.freshTopic || '').trim()
    const refersToDoc = /\b(?:pdf|document|doc|file|attachment|attached|erwartungshorizont|probearbeit|uploaded|study\s+guide)\b/i.test(lowRaw)
    const topicAlreadyInContext = cleanFreshTopic &&
      bodyContent &&
      bodyContent.toLowerCase().includes(cleanFreshTopic.toLowerCase()) &&
      bodyContent.length >= 180

    // Prefer fresh presentation/doc resolution over unrelated older chat turns
    const isFreshTopicRequest = !intent.content && (
      (Boolean(cleanFreshTopic) && (!bodyContent || (!refersToPrevious && !topicAlreadyInContext))) ||
      (intent.targetType === 'slides' && (!bodyContent || isVaguePronounTopic(cleanFreshTopic) || refersToDoc))
    )
    if (isFreshTopicRequest) {
      bodyContent = ''
      fallbackTopic = intent.title || cleanFreshTopic
    }

    if (!bodyContent && cleanFreshTopic && intent.targetType === 'sheet') {
      bodyContent = cleanFreshTopic
      fallbackTopic = intent.title || cleanFreshTopic
    }

    if (!bodyContent && intent.targetType === 'slides' && (cleanFreshTopic || chatDocuments.length || refersToPrevious)) {
      const statusIdx = messages.value.push({
        id: ++reqCounter,
        role: 'assistant',
        text: `Preparing ${typeLabel}...`,
        meta: `Google Drive • Preparing ${typeLabel}`,
        streaming: true,
        copied: false,
      }) - 1
      scrollToBottom()

      const resolved = await resolvePresentationSource({
        rawText,
        rawTopic: cleanFreshTopic,
        requestedCount: intent.slideCount || 0,
        titleOverride: intent.title || '',
      })

      if (resolved.needsClarification) {
        messages.value[statusIdx].streaming = false
        messages.value[statusIdx].text = resolved.message
        messages.value[statusIdx].meta = 'Google Drive • Clarification Needed'
        chatHistory.push({ role: 'Assistant', text: resolved.message })
        persistCurrentChat()
        scrollToBottom()
        return
      }

      if (resolved.slidesData?.slides?.length) {
        try {
          const docName = intent.title || resolved.slidesData.deckTitle || cleanFreshTopic || 'LemAI Presentation'
          if (messages.value[statusIdx]) {
            messages.value[statusIdx].text = `Creating ${typeLabel} "${docName}" in Google Drive...`
            if (resolved.ragInfo) messages.value[statusIdx].ragInfo = resolved.ragInfo
          }
          const saved = await performTypedDriveSave({
            targetType: 'slides',
            name: docName,
            content: resolved.markdown,
            subtitle: resolved.subtitle || resolved.slidesData.subtitle || '',
            slidesData: resolved.slidesData,
          })
          messages.value[statusIdx].streaming = false
          const slidesNote = saved.slideCount ? ` (${saved.slideCount} slides)` : ''
          const fullReply = `Created ${typeLabel} "${saved.name}"${slidesNote} in your Google Drive (${driveSession.value?.email || 'connected account'})!\n\n${resolved.markdown}`
          messages.value[statusIdx].text = fullReply
          messages.value[statusIdx].meta = `Google Drive • Created ${typeLabel}`
          messages.value[statusIdx].driveSavedUrl = saved.webViewLink
          messages.value[statusIdx].driveSavedName = saved.name
          messages.value[statusIdx].slidesData = resolved.slidesData
          chatHistory.push({ role: 'Assistant', text: fullReply })
          persistCurrentChat()
        } catch (err) {
          messages.value[statusIdx].streaming = false
          messages.value[statusIdx].text = formatDriveError(err)
          messages.value[statusIdx].meta = 'Google Drive • Error'
          driveSession.value = loadDriveSession()
        }
        scrollToBottom()
        return
      }

      // Fall back to neural Writer ONLY when concrete topic research was unavailable
      const fallbackTopicName = resolved.effectiveTopic || cleanFreshTopic
      const docName = intent.title || fallbackTopicName || 'LemAI Presentation'
      messages.value.splice(statusIdx, 1)
      pendingDriveSaveSpec = {
        targetType: 'slides',
        title: docName,
        asGoogleDoc: false,
        slideCount: intent.slideCount || 0,
      }
      const writerPrompt = `Write a ${intent.slideCount ? `${intent.slideCount}-slide ` : ''}presentation outline with factual bullet points about ${fallbackTopicName}`
      const fallbackWriteSpec = {
        format: 'Report',
        tone: 'Informative',
        length: 'Medium',
        rubric: 'Clear Slide Titles with ## Headings | 3-4 Specific Factual Bullets per Slide | Key Takeaways Slide',
        topic: `Structured ${intent.slideCount ? `${intent.slideCount}-slide ` : ''}presentation deck about ${fallbackTopicName}. Format each slide with "## Slide Heading" followed by 3-4 concise factual "- bullet" points.`,
        facts: '',
        ragInfo: null,
      }
      const myReqId = passedReqId || ++reqCounter
      currentReqId = myReqId
      generating.value = true
      await runWriterGeneration(writerPrompt, myReqId, fallbackWriteSpec)
      return
    }

    if (!bodyContent && cleanFreshTopic && intent.targetType === 'doc') {
      if (isVaguePronounTopic(cleanFreshTopic)) {
        if (chatDocuments.length) {
          bodyContent = summarizeAttachments(chatDocuments)
          fallbackTopic = intent.title || extractDocumentStructure(chatDocuments[0]).detectedTheme || chatDocuments[0].name.replace(/\.[^.]+$/, '')
        } else {
          const askTxt = 'What topic would you like this Google Doc to cover? Tell me the subject or upload/paste the text first.'
          messages.value.push({ id: ++reqCounter, role: 'assistant', text: askTxt, meta: 'Google Drive • Clarification Needed', streaming: false, copied: false })
          chatHistory.push({ role: 'Assistant', text: askTxt })
          persistCurrentChat()
          scrollToBottom()
          return
        }
      }
    }

    if (!bodyContent && cleanFreshTopic && intent.targetType === 'doc') {
      const docName = intent.title || cleanFreshTopic
      const statusIdx = messages.value.push({
        id: ++reqCounter,
        role: 'assistant',
        text: knobRag.value
          ? `Researching "${cleanFreshTopic}" to build a fact-packed ${typeLabel}...`
          : `Generating "${docName}" for ${typeLabel}...`,
        meta: `Google Drive • Preparing ${typeLabel}`,
        streaming: true,
        copied: false,
      }) - 1
      scrollToBottom()

      let research = null
      if (knobRag.value) {
        try {
          research = await fetchTopicResearchForSlides(cleanFreshTopic, rawText)
        } catch {
          research = null
        }
      }

      const hasRichResearch = Boolean(
        research && (
          ((research.leadSentences?.length || 0) + (research.sections?.length || 0)) >= 2 ||
          String(research.text || '').length >= 250
        )
      )

      if (hasRichResearch) {
        try {
          const previewBody = buildDocFromResearch(docName, research)
          if (messages.value[statusIdx]) {
            messages.value[statusIdx].text = `Creating ${typeLabel} "${docName}" in Google Drive...`
            messages.value[statusIdx].ragInfo = {
              query: research.title || cleanFreshTopic,
              sources: research.sources || (research.url ? [{ title: research.title, url: research.url }] : []),
            }
          }

          const saved = await performTypedDriveSave({
            targetType: 'doc',
            name: docName,
            content: previewBody,
            asGoogleDoc: intent.asGoogleDoc !== false,
          })

          messages.value[statusIdx].streaming = false
          const fullReply = `Created ${typeLabel} "${saved.name}" in your Google Drive (${driveSession.value?.email || 'connected account'})!\n\n${previewBody}`
          messages.value[statusIdx].text = fullReply
          messages.value[statusIdx].meta = `Google Drive • Created ${typeLabel}`
          messages.value[statusIdx].driveSavedUrl = saved.webViewLink
          messages.value[statusIdx].driveSavedName = saved.name
          chatHistory.push({ role: 'Assistant', text: fullReply })
          persistCurrentChat()
        } catch (err) {
          messages.value[statusIdx].streaming = false
          messages.value[statusIdx].text = formatDriveError(err)
          messages.value[statusIdx].meta = 'Google Drive • Error'
          driveSession.value = loadDriveSession()
        }
        scrollToBottom()
        return
      }

      // Research unavailable or Web Search disabled -> fall back to neural LemAI Writer and auto-save!
      messages.value.splice(statusIdx, 1)
      pendingDriveSaveSpec = {
        targetType: 'doc',
        title: docName,
        asGoogleDoc: intent.asGoogleDoc !== false,
        slideCount: 0,
      }
      const writerPrompt = `Write a detailed, well-structured guide about ${cleanFreshTopic}`
      const fallbackWriteSpec = {
        format: 'Report',
        tone: 'Informative',
        length: 'Medium',
        rubric: 'Clear Introduction | Structured ## Sections | Key Facts & Examples | Summary',
        topic: `Well-structured document about ${cleanFreshTopic} with clear ## headings and informative sections.`,
        facts: '',
        ragInfo: null,
      }
      const myReqId = passedReqId || ++reqCounter
      currentReqId = myReqId
      generating.value = true
      await runWriterGeneration(writerPrompt, myReqId, fallbackWriteSpec)
      return
    }

    if (!bodyContent) {
      const txt = `There is no story, table, or outline in this chat yet to add to Google Drive. Ask me to write something first — or say "Create a ${typeLabel} about ..."!`
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Nothing to Save', streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: txt })
      persistCurrentChat()
      scrollToBottom()
      return
    }

    const docName = intent.title || fallbackTopic || deriveDocTitle(bodyContent)
    const idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: `Creating ${typeLabel} "${docName}" in Google Drive...`,
      meta: `Google Drive • Creating ${typeLabel}`,
      streaming: true,
      copied: false,
    }) - 1
    scrollToBottom()
    try {
      const saved = await performTypedDriveSave({
        targetType: intent.targetType || 'doc',
        name: docName,
        content: bodyContent,
        asGoogleDoc: intent.asGoogleDoc !== false,
      })
      messages.value[idx].streaming = false
      const slidesNote = saved.slideCount ? ` (${saved.slideCount} slides)` : ''
      messages.value[idx].text = `Created ${typeLabel} "${saved.name}"${slidesNote} in your Google Drive (${driveSession.value?.email || 'connected account'})!`
      messages.value[idx].meta = `Google Drive • Created ${typeLabel}`
      messages.value[idx].driveSavedUrl = saved.webViewLink
      messages.value[idx].driveSavedName = saved.name
      chatHistory.push({ role: 'Assistant', text: messages.value[idx].text })
      persistCurrentChat()
    } catch (err) {
      messages.value[idx].streaming = false
      messages.value[idx].text = formatDriveError(err)
      messages.value[idx].meta = 'Google Drive • Error'
    }
    scrollToBottom()
    return
  }

  // 2. Read / Smart Find / List Google Drive
  if (!permGDriveRead.value) {
    const txt = 'Google Drive Read access is currently turned off. Open Permissions in the top-right corner, check Google Drive — Read, and click Connect Google Drive to let me browse and read your files.'
    messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Permission Required', driveAction: 'connect-read', streaming: false, copied: false })
    chatHistory.push({ role: 'Assistant', text: txt })
    persistCurrentChat()
    scrollToBottom()
    return
  }
  if (!driveConnected.value) {
    const txt = 'Google Drive Read is enabled, and you can connect your Google account in one click below to let me find, read, summarize, or quiz you on your Drive files!'
    messages.value.push({ id: ++reqCounter, role: 'assistant', text: txt, meta: 'Google Drive • Connect Account', driveAction: 'connect-read', streaming: false, copied: false })
    chatHistory.push({ role: 'Assistant', text: txt })
    persistCurrentChat()
    scrollToBottom()
    return
  }

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: intent.query ? `Searching Google Drive for "${intent.query}"...` : 'Fetching your recent Google Drive files...',
    meta: `Google Drive • ${driveSession.value?.email || 'Connected'}`,
    streaming: true,
    copied: false,
  }) - 1
  scrollToBottom()

  try {
    // Smart File Lookup: find exact file automatically; only ask if multiple similar files exist!
    if (intent.query) {
      const match = await findDriveMatches(intent.query)
      if (match.status === 'exact' && match.file) {
        await processDriveFileForTask(match.file, intent.task || 'summarize', rawText, idx)
        return
      }
      if (match.status === 'ambiguous' && match.candidates.length) {
        const verb = intent.task === 'quiz' ? 'create a quiz from' : (intent.task === 'summarize' ? 'summarize' : 'read')
        const clarifyText = `I found ${match.candidates.length} similar files matching "${intent.query}" in your Google Drive. Which one would you like me to ${verb}?`
        messages.value[idx].streaming = false
        messages.value[idx].text = clarifyText
        messages.value[idx].meta = `Google Drive • ${match.candidates.length} Similar Matches`
        messages.value[idx].driveFiles = match.candidates
        messages.value[idx].driveTask = intent.task || 'summarize'
        messages.value[idx].drivePrompt = rawText
        chatHistory.push({ role: 'Assistant', text: clarifyText })
        persistCurrentChat()
        scrollToBottom()
        return
      }
      messages.value[idx].streaming = false
      messages.value[idx].text = `I couldn't find a file matching "${intent.query}" in your Google Drive (${driveSession.value?.email}). You can browse your Drive manually below or double-check the document name.`
      messages.value[idx].meta = 'Google Drive • No Match'
      messages.value[idx].driveAction = 'browse'
      scrollToBottom()
      return
    }

    // Explicit "List my Google Drive files" (no specific filename requested)
    const files = await listDriveFiles({ query: '', pageSize: 12 })
    if (!files.length) {
      messages.value[idx].streaming = false
      messages.value[idx].text = 'No readable files were found in your Google Drive.'
      messages.value[idx].driveAction = 'browse'
      scrollToBottom()
      return
    }
    const lines = files.map((f, i) => `${i + 1}. ${f.name} [${f.kindLabel}]`)
    const fullReply = `Here are your ${files.length} most recent Google Drive files (${driveSession.value?.email}):\n\n${lines.join('\n')}\n\nAsk me to summarize or quiz you on any file by name, or click one below to attach it.`
    messages.value[idx].streaming = false
    messages.value[idx].text = fullReply
    messages.value[idx].driveFiles = files.slice(0, 8)
    messages.value[idx].driveAction = 'browse'
    chatHistory.push({ role: 'Assistant', text: fullReply })
    persistCurrentChat()
  } catch (err) {
    messages.value[idx].streaming = false
    messages.value[idx].text = formatDriveError(err)
    messages.value[idx].meta = 'Google Drive • Error'
    driveSession.value = loadDriveSession()
  }
  scrollToBottom()
}

// Chat state
const inputText = ref('')
const inputRef = ref(null)
const stageRef = ref(null)
const messages = ref([])
const generating = ref(false)
let chatHistory = []
let chatDocuments = []
let lastTopic = ''

function rememberChatDocuments(docs) {
  for (const doc of docs || []) {
    if (!doc?.name || !doc?.content) continue
    chatDocuments = [doc, ...chatDocuments.filter((d) => d.name !== doc.name)].slice(0, 4)
    if (doc.badge !== 'CODE') {
      const st = extractDocumentStructure(doc)
      if (st.detectedTheme && !isVaguePronounTopic(st.detectedTheme)) {
        lastTopic = st.detectedTheme
      }
    }
  }
}

function isFollowUpDocQuestion(rawText, docs) {
  if (!docs?.length) return false
  const t = String(rawText || '').trim()
  const low = t.toLowerCase()
  if (!t) return false
  if (trySolveMath(t)) return false
  if (/\b(weather|wetter|forecast|temperature|temperatur)\b/i.test(low)) {
    const inDoc = docs.some((d) => /\b(weather|wetter|temperature|temperatur)\b/i.test(d.content || ''))
    if (!inDoc) return false
  }
  if (/\b(?:pdf|document|doc|file|attachment|attached|rubric|erwartungshorizont|probearbeit|klassenarbeit|aufgabe|aufgaben|textgrundlage|study\s+guide|seite\s*\d+|page\s*\d+|from\s+it|in\s+it|about\s+it|summarize\s+it|explain\s+(?:how\s+)?(?:it|this|that|the\s+topics?)|how\s+(?:it|this|that)\s+works?|what\s+does\s+(?:it|this|that)\s+say|was\s+steht\s+(?:da|drin|im\s+pdf))\b/i.test(low)) {
    return true
  }
  const nameTokens = docs[0].name.toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4)
  if (nameTokens.some((tok) => low.includes(tok))) return true

  const docCombinedLow = docs.map((d) => String(d.content || '')).join('\n').toLowerCase()
  const genericWords = new Set(['explain', 'write', 'create', 'make', 'build', 'about', 'what', 'where', 'when', 'which', 'would', 'could', 'should', 'please', 'thanks', 'hello', 'these', 'those', 'their', 'points', 'topics', 'topic', 'thema', 'themen', 'erkläre'])
  const queryWords = (low.match(/\p{L}[\p{L}\p{N}'-]{2,}/gu) || []).filter((w) => !genericWords.has(w))
  return queryWords.some((w) => (w.length >= 5 || /^[a-z0-9]{3,4}$/.test(w)) && docCombinedLow.includes(w))
}

function detectLocalPresentationRequest(rawText) {
  const t = String(rawText || '').trim()
  if (t.length < 8) return null
  if (/\b(html|css|javascript|website|web\s*page|webpage|python|script)\b/i.test(t)) return null
  if (!/\b(presentation|slide\s*deck|slides?|powerpoint|pr[aä]sentation|folien|presentaci[oó]n|diapositivas)\b/i.test(t)) {
    return null
  }
  const hasAction =
    /\b(create|make|build|generate|write|draft|prepare|design|give\s+me|turn|convert|erstell(?:e|en)?|mach(?:e|en)?|schreib(?:e|en)?|crea|haz)\b/i.test(t) ||
    /^(?:a\s+|an\s+)?(?:\d+[-\s]*slides?\s+)?(?:presentation|slide\s*deck|slides?)\s+(?:about|on|for|from|explaining|covering)\b/i.test(t)
  if (!hasAction) return null

  const scM = t.toLowerCase().match(/\b(\d{1,2})\s*[-\s]?\s*(?:slides?|folien|diapositivas)\b/i)
  const slideCount = scM ? Math.min(12, Math.max(3, parseInt(scM[1], 10))) : 0

  const topicM =
    t.match(/\b(?:about|on|for|from|based\s+on|using|explaining|covering|regarding|über|zum\s+thema|aus|sobre)\s+([^\n?!]{2,110})/i) ||
    t.match(/\b(?:presentation|slide\s*deck|slides?|powerpoint|pr[aä]sentation)\s*[:\-]\s*([^\n?!]{2,110})/i)

  const topic = topicM
    ? topicM[1]
        .replace(/\s+(?:with|having|containing)\s+(?:around\s+|about\s+)?\d+\s+(?:slides?|folien|pages?)\b[\s\S]*$/i, '')
        .replace(/[?.!,;:]+$/g, '')
        .trim()
    : ''

  return { topic, slideCount }
}

function buildLemAIPresentation(requestedCount = 0) {
  const slides = [
    {
      title: 'How LemAI Works: Overview',
      bullets: [
        'Runs neural language models locally in your browser via WebAssembly and WebGPU without external servers.',
        'Model weights load from same-origin encrypted .lmai shards inside the browser session.',
        'Combines neural generation with deterministic tools for Math, Code, Python, PDFs, Quizzes, and Google Drive.',
      ],
    },
    {
      title: 'Full Document & PDF Reader',
      bullets: [
        'Extracts selectable text locally using Mozilla PDF.js across up to 60 pages and 60,000 characters.',
        'Indexes page markers, numbered rubrics, bullet lists, and main themes across all pages.',
        'Answers follow-up questions and builds slide decks directly from your uploaded document.',
      ],
    },
    {
      title: 'Built-In Studios & Python Sandbox',
      bullets: [
        'Canvas creates live HTML/JS apps and previews; Writer drafts structured essays, reports, and stories.',
        'Quiz Studio generates interactive multiple-choice quizzes from web research or uploaded PDFs.',
        'LemAI-Py executes validated Python calculations inside an isolated Pyodide WebAssembly worker.',
      ],
    },
    {
      title: 'Privacy, Permissions & Google Drive',
      bullets: [
        'Granular Permissions menu lets you toggle Web Search, Python Sandbox, Studios, and Google Drive scopes.',
        'Supports Google Drive search, full document summarization, and creating Google Docs, Sheets, and Slides.',
        'When Web Search is enabled, factual queries cite real multi-source web articles directly in chat.',
      ],
    },
  ]
  const trimmed = requestedCount > 0 ? slides.slice(0, Math.max(3, requestedCount - 1)) : slides
  const mdParts = ['# How LemAI Works']
  for (const sl of trimmed) {
    mdParts.push(`## ${sl.title}\n${sl.bullets.map((b) => `- ${b}`).join('\n')}`)
  }
  return {
    slidesData: {
      deckTitle: 'How LemAI Works',
      subtitle: 'Browser-Local AI Architecture • LemHand Ecosystem',
      slides: trimmed,
    },
    subtitle: 'Browser-Local AI Architecture • LemHand Ecosystem',
    markdown: mdParts.join('\n\n'),
    ragInfo: {
      source: 'LemAI Built-In Architecture',
      topic: 'How LemAI Works',
      summary: 'Explains how LemAI runs models, reads full PDFs, isolates Python, and connects Google Drive.',
    },
  }
}

async function resolvePresentationSource({ rawText = '', rawTopic = '', requestedCount = 0, titleOverride = '' } = {}) {
  const lowRaw = String(rawText || '').toLowerCase()
  const refersToSelf = /\bhow\s+(?:lemai|this\s+app|you|this\s+ai|lemhand)\s+works?\b/i.test(lowRaw)
  if (refersToSelf) {
    return buildLemAIPresentation(requestedCount)
  }

  const refersToDoc = /\b(?:pdf|document|doc|file|attachment|attached|erwartungshorizont|probearbeit|uploaded|study\s+guide)\b/i.test(lowRaw)
  const isVague = !rawTopic || isVaguePronounTopic(rawTopic)

  if (isVague || refersToDoc) {
    // Priority A: Active PDF / uploaded document in current chat session
    if (chatDocuments.length) {
      const built = buildSlidesFromAttachments(chatDocuments, titleOverride, requestedCount)
      if (built?.slides?.length) {
        return {
          slidesData: { deckTitle: built.deckTitle, subtitle: built.subtitle, slides: built.slides },
          subtitle: built.subtitle,
          markdown: built.markdown,
          ragInfo: {
            source: `Full Document Read (${built.sourceTitle})`,
            topic: built.deckTitle,
            summary: `Built ${built.slides.length + 1} slides directly from ${built.sourceTitle} (${built.pageCount} page(s), ${built.wordCount} words).`,
          },
        }
      }
    }

    // Priority B: Recent concrete conversation topic (if available and not itself vague)
    const fallbackTopic = String(lastTopic || '').trim()
    if (fallbackTopic && !isVaguePronounTopic(fallbackTopic)) {
      if (knobRag.value) {
        const research = await fetchTopicResearchForSlides(fallbackTopic, rawText).catch(() => null)
        if (research && (((research.leadSentences?.length || 0) + (research.sections?.length || 0)) >= 2 || String(research.text || '').length >= 250)) {
          const deck = buildSlidesFromResearch(titleOverride || fallbackTopic, research, requestedCount)
          return {
            slidesData: { deckTitle: deck.deckTitle, subtitle: deck.subtitle, slides: deck.slides },
            subtitle: deck.subtitle,
            markdown: deck.markdown,
            ragInfo: {
              query: research.title || fallbackTopic,
              sources: research.sources || (research.url ? [{ title: research.title, url: research.url }] : []),
            },
          }
        }
      }
      return { effectiveTopic: fallbackTopic }
    }

    // Priority C: Do NOT hallucinate (e.g. Mario 64) or look up a random album for "how it works"!
    return {
      needsClarification: true,
      message: 'What topic should I build the presentation about? You can upload a PDF or tell me the subject (for example, `"Create a presentation about how Large Language Models work"` or `"Create Google Slides about Mars"`).',
    }
  }

  // Concrete requested topic -> fetch structured Wikipedia facts when Web Search is ON
  const docTitle = titleOverride || rawTopic
  if (knobRag.value) {
    const research = await fetchTopicResearchForSlides(rawTopic, rawText).catch(() => null)
    if (research && (((research.leadSentences?.length || 0) + (research.sections?.length || 0)) >= 2 || String(research.text || '').length >= 250)) {
      const deck = buildSlidesFromResearch(docTitle, research, requestedCount)
      if (!isVaguePronounTopic(research.title)) lastTopic = research.title
      return {
        slidesData: { deckTitle: deck.deckTitle, subtitle: deck.subtitle, slides: deck.slides },
        subtitle: deck.subtitle,
        markdown: deck.markdown,
        ragInfo: {
          query: research.title || rawTopic,
          sources: research.sources || (research.url ? [{ title: research.title, url: research.url }] : []),
        },
      }
    }
  }

  if (!isVaguePronounTopic(rawTopic)) lastTopic = rawTopic
  return { effectiveTopic: rawTopic }
}
let reqCounter = 0
let currentReqId = 0
let activeMsgIdx = -1
let pendingPyResolve = null
let activeSpecialistSlot = null
let worker = null

// Computed: slash command autocomplete
const slashQuery = computed(() => {
  const m = inputText.value.match(/^(\/[a-z]*)$/i)
  return m ? m[1].toLowerCase() : null
})

const filteredSlash = computed(() => {
  if (slashQuery.value === null) return []
  return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery.value))
})

const writerWordCount = computed(() => {
  const clean = writerDoc.value.trim()
  if (!clean) return 0
  return clean.split(/\s+/).filter(Boolean).length
})

const writerParaCount = computed(() => {
  const clean = writerDoc.value.trim()
  if (!clean) return 0
  return clean.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length
})

// Live Rubric Checklist evaluator for LemAI Writer
const rubricChecklist = computed(() => {
  const raw = writerRubric.value.trim()
  if (!raw) return []
  const items = raw
    .split(/\r?\n|\|/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((s) => s.length >= 3)

  const doc = writerDoc.value.trim()
  const low = doc.toLowerCase()
  const paras = doc ? doc.split(/\n\s*\n/).filter((p) => p.trim().length > 0) : []
  const words = writerWordCount.value

  return items.map((criterion) => {
    if (!doc) return { text: criterion, met: false }
    const cl = criterion.toLowerCase()
    let met = false
    if (/thesis|claim|intro/.test(cl)) {
      met = paras.length >= 2 && words >= 40
    } else if (/3\s+supporting|three\s+|arguments|body\s+paragraph|organized/.test(cl)) {
      met = paras.length >= 4 || (doc.match(/^##\s+/gm) || []).length >= 2
    } else if (/example|evidence|detail|reason/.test(cl)) {
      met = /\b(for example|such as|including|first|second|third|research|studies|evidence)\b/i.test(doc) && words >= 80
    } else if (/conclusion|ending|sign-off|summary/.test(cl)) {
      met = paras.length >= 3 && /\b(in the end|ultimately|conclusion|finally|overall|best|regards|sincerely|investing|together)\b/i.test(paras[paras.length - 1] || doc)
    } else if (/subject\s+line/.test(cl)) {
      met = /^subject:/im.test(doc)
    } else if (/greeting/.test(cl)) {
      met = /\b(dear|hi|hello)\b/i.test(doc)
    } else if (/bullet/.test(cl)) {
      met = /^-\s+/m.test(doc)
    } else {
      const kws = cl.match(/[a-z]{4,}/g) || []
      met = words >= 40 && (kws.some((k) => low.includes(k)) || paras.length >= 3)
    }
    return { text: criterion, met }
  })
})

const currentModels = computed(() => builtInModels.filter((m) => !m.legacy))
const legacyModels = computed(() => builtInModels.filter((m) => m.legacy))

const activeModelShortName = computed(() => {
  return String(activeModel.value?.name || '1.5 Mini').replace(/^LemAI\s+/i, '')
})

const filteredSavedChats = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return savedChats.value
  return savedChats.value.filter((c) => {
    if ((c.title || '').toLowerCase().includes(q)) return true
    return (c.messages || []).some((m) => (m.text || '').toLowerCase().includes(q))
  })
})

const placeholderText = computed(() => {
  if (activeMode.value === 'canvas') return 'Ask LemAI Canvas'
  if (activeMode.value === 'quiz') return 'Ask LemAI Quiz'
  if (activeMode.value === 'writer') return 'Ask LemAI Writer'
  if (activeMode.value === 'python') return 'Ask LemAI Python'
  if (isModelLoading.value) return `Loading ${activeModel.value?.name || 'model'} (${loadPct.value}%) — chat unlocks when ready...`
  if (loadError.value && !modelReady.value) return `${activeModel.value?.name || 'Model'} failed to load — choose another model`
  return 'Ask LemAI'
})

function getMsgParts(msg) {
  if (!msg || msg.role !== 'assistant') {
    return { hasThink: false, isThinking: false, thought: '', answer: msg?.text || '' }
  }
  return parseThinkingResponse(msg.text || '')
}

const isComposerMultiline = ref(false)

function scrollToBottom() {
  nextTick(() => {
    if (stageRef.value) stageRef.value.scrollTop = stageRef.value.scrollHeight
  })
}

function setTheme(next) {
  const val = next === 'light' ? 'light' : 'dark'
  theme.value = val
  try { localStorage.setItem('lemai_theme', val) } catch { /* ignore */ }
  try { document.cookie = `lemai_theme=${val}; path=/; max-age=31536000; SameSite=Lax` } catch { /* ignore */ }
}

function toggleTheme() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}

function resetNerdKnobs() {
  setThinking(thinkingLevel.value)
}

function setThinking(level) {
  const key = level in THINKING_PRESETS ? level : 'medium'
  thinkingLevel.value = key
  const p = THINKING_PRESETS[key]
  knobTemp.value = p.temperature
  knobTopK.value = p.topK
  knobTopP.value = p.topP
  knobRep.value = p.repetitionPenalty
  knobLen.value = p.maxTokens
  knobRag.value = p.rag
  savePermissions()
}

function closePopovers() {
  showPlusMenu.value = false
  showModels.value = false
  showPermissionsMenu.value = false
  activeRailPanel.value = null
}

function togglePermissionsMenu() {
  const next = !showPermissionsMenu.value
  closePopovers()
  showPermissionsMenu.value = next
}

function toggleLibrarySidebar() {
  showPlusMenu.value = false
  showModels.value = false
  showPermissionsMenu.value = false
  activeRailPanel.value = null
  sidebarExpanded.value = !sidebarExpanded.value
}

function togglePlusMenu() {
  const next = !showPlusMenu.value
  closePopovers()
  showPlusMenu.value = next
}

function toggleModelsMenu() {
  const next = !showModels.value
  closePopovers()
  showModels.value = next
}

function onSidebarMouseLeave() {
  if (sidebarExpanded.value) {
    sidebarExpanded.value = false
  }
}

function triggerUpload(kind) {
  showPlusMenu.value = false
  if (!permFiles.value) {
    showPermissionsMenu.value = true
    footStatus.value = 'File & PDF Reading is disabled — enable it in Permissions (top-right).'
    return
  }
  if (kind === 'code') codeInputRef.value?.click()
  else if (kind === 'pdf') pdfInputRef.value?.click()
  else fileInputRef.value?.click()
}

async function onFileSelected(ev, kind) {
  if (!permFiles.value) {
    if (ev?.target) ev.target.value = ''
    showPermissionsMenu.value = true
    return
  }
  const files = Array.from(ev?.target?.files || [])
  for (const f of files) {
    try {
      const parsed = await readUploadedFile(f, kind)
      attachments.value.push(parsed)
    } catch { /* ignore unreadable file */ }
  }
  if (ev?.target) ev.target.value = ''
  nextTick(() => inputRef.value?.focus())
}

function removeAttachment(id) {
  attachments.value = attachments.value.filter((a) => a.id !== id)
}

function toggleRailPanel(panel) {
  showPlusMenu.value = false
  showModels.value = false
  showPermissionsMenu.value = false
  sidebarExpanded.value = false
  activeRailPanel.value = activeRailPanel.value === panel ? null : panel
  if (activeRailPanel.value === 'search') {
    nextTick(() => searchInputRef.value?.focus())
  }
}

function persistCurrentChat() {
  if (permPrivacy.value) return
  if (!messages.value.length) return
  const firstUser = messages.value.find((m) => m.role === 'user')
  const title = (firstUser?.text || 'New Chat').replace(/^\[(?:CANVAS|WRITER|PYTHON)\]\s*/i, '').slice(0, 56)
  const snapshot = {
    id: currentChatId,
    title: title || 'New Chat',
    updatedAt: Date.now(),
    messages: messages.value.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      meta: m.meta || '',
      sourceModel: m.sourceModel || '',
      pyCode: m.pyCode || null,
      ragInfo: m.ragInfo || null,
      studioLink: m.studioLink || null,
      streaming: false,
      copied: false,
    })),
    canvasHtml: canvasHtml.value,
    canvasTitle: canvasTitle.value,
    canvasLang: canvasLang.value,
    writerDoc: writerDoc.value,
    permissions: getCurrentPermissionsSnapshot(),
  }
  const rest = savedChats.value.filter((c) => c.id !== currentChatId)
  savedChats.value = [snapshot, ...rest].slice(0, 30)
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(savedChats.value))
  } catch { /* ignore quota */ }
}

function loadSavedChat(chat) {
  if (!chat) return
  if (generating.value) {
    stopActiveGeneration()
    currentReqId = ++reqCounter
    generating.value = false
  }
  persistCurrentChat()
  currentChatId = chat.id
  messages.value = (chat.messages || []).map((m) => ({ ...m, streaming: false, copied: false }))
  chatHistory = messages.value.map((m) => ({ role: m.role === 'user' ? 'User' : 'Assistant', text: m.text }))
  chatDocuments = []
  canvasHtml.value = chat.canvasHtml || ''
  canvasTitle.value = chat.canvasTitle || 'LemAI Canvas'
  canvasLang.value = chat.canvasLang || 'html'
  writerDoc.value = chat.writerDoc || ''
  if (chat.permissions) {
    applyPermissionsSnapshot(chat.permissions)
  }
  studioMode.value = null
  activeMode.value = null
  isLanding.value = messages.value.length === 0
  activeRailPanel.value = null
  scrollToBottom()
}

function deleteSavedChat(id) {
  savedChats.value = savedChats.value.filter((c) => c.id !== id)
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(savedChats.value))
  } catch { /* ignore */ }
}

function clearAllSavedChats() {
  savedChats.value = []
  try {
    localStorage.removeItem(CHATS_KEY)
  } catch { /* ignore */ }
}

function activateToolMode(mode) {
  closePopovers()
  if (mode === 'clear') {
    newChat()
    return
  }
  activeMode.value = mode
  // Do NOT auto-open Canvas preview pane on selection — wait until the user submits a prompt!
  if (mode === 'writer') {
    studioMode.value = 'writer'
    isLanding.value = false
  }
  nextTick(() => inputRef.value?.focus())
}

function selectSlashCommand(item) {
  inputText.value = ''
  slashIdx.value = 0
  activateToolMode(item.mode)
}

function clearMode() {
  activeMode.value = null
  nextTick(() => inputRef.value?.focus())
}

let singleLinePillWidth = 0
let _measureCtx = null

function measureSingleLinePx(text, el) {
  try {
    if (!_measureCtx) {
      _measureCtx = document.createElement('canvas').getContext('2d')
    }
    const cs = getComputedStyle(el)
    _measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    return _measureCtx.measureText(text).width
  } catch {
    return text.length * 9
  }
}

function autoGrow() {
  const el = inputRef.value
  if (!el) return
  const val = inputText.value || ''
  if (!val.trim()) {
    isComposerMultiline.value = false
    el.style.height = '36px'
    return
  }

  if (!isComposerMultiline.value) {
    // Remember the narrow 1-row pill inner width before expanding so card mode never ping-pongs back
    const pillInnerW = Math.max(80, el.clientWidth - 12)
    singleLinePillWidth = pillInnerW
    el.style.height = '36px'
    const wraps = val.includes('\n') || el.scrollHeight > 44 || measureSingleLinePx(val, el) > pillInnerW
    if (wraps) {
      isComposerMultiline.value = true
      nextTick(() => {
        const el2 = inputRef.value
        if (!el2) return
        el2.style.height = 'auto'
        el2.style.height = Math.min(180, Math.max(36, el2.scrollHeight)) + 'px'
      })
    } else {
      el.style.height = '36px'
    }
  } else {
    // Stay in 2-row card mode until text comfortably fits back inside the narrow 1-row pill (28px hysteresis)
    const canCollapse =
      !val.includes('\n') &&
      singleLinePillWidth > 0 &&
      measureSingleLinePx(val, el) < singleLinePillWidth - 28
    if (canCollapse) {
      isComposerMultiline.value = false
      nextTick(() => {
        const el2 = inputRef.value
        if (el2) el2.style.height = '36px'
      })
    } else {
      el.style.height = 'auto'
      el.style.height = Math.min(180, Math.max(36, el.scrollHeight)) + 'px'
    }
  }
}

function stopActiveGeneration() {
  worker?.postMessage({ type: 'stop' })
  hfWorker?.postMessage({ type: 'stop' })
  if (localServerAbort) {
    localServerAbort.abort()
    localServerAbort = null
  }
}

function ensureHfWorker() {
  if (hfWorker) return hfWorker
  hfWorker = new Worker(new URL('../lemai/hf_worker.js', import.meta.url), { type: 'module' })
  hfWorker.onmessage = (ev) => {
    const msg = ev.data || {}
    if (msg.type === 'progress') {
      if (msg.id !== activeModel.value?.id) return
      const pct = Math.min(99, Math.round((msg.loaded / Math.max(1, msg.total)) * 100))
      loadPct.value = Math.max(2, pct)
      if (msg.total > 1000) {
        const mbDone = (msg.loaded / 1e6).toFixed(1)
        const mbTot = (msg.total / 1e6).toFixed(1)
        loadText.value =
          pct >= 99
            ? `Initializing ${activeModel.value.name}...`
            : `Downloading ${activeModel.value.name}: ${mbDone} / ${mbTot} MB (${pct}%)`
      } else {
        loadText.value = `${msg.phase || 'Loading'} ${activeModel.value.name} (${pct}%)`
      }
      return
    }
    if (msg.type === 'loaded') {
      if (msg.id !== activeModel.value?.id) return
      modelReady.value = true
      loadError.value = false
      loadPct.value = 100
      loadVisible.value = false
      const engineTag = msg.backend === 'webgpu' ? 'WebGPU Accelerated' : 'Local WASM CPU'
      footStatus.value = `${activeModel.value.name} • In-Browser (${engineTag}) • Type / for Canvas, Writer & Python tools.`
      return
    }
    if (msg.type === 'token') {
      if (msg.reqId !== currentReqId || activeMsgIdx < 0 || !messages.value[activeMsgIdx]) return
      messages.value[activeMsgIdx].text = msg.text
      messages.value[activeMsgIdx].meta = `${activeModel.value.name} • ${msg.tokPerSec.toFixed(1)} tok/s`
      syncCustomModelCodeToCanvas(msg.text, { isStreaming: true, forceCanvas: customCanvasForceTurn })
      scrollToBottom()
      return
    }
    if (msg.type === 'done') {
      if (msg.reqId !== currentReqId) return
      const fallback = msg.stopped ? '(stopped)' : '(empty response)'
      const finalText = msg.text || fallback
      if (!msg.stopped && msg.text) {
        syncCustomModelCodeToCanvas(msg.text, { isStreaming: false, forceCanvas: customCanvasForceTurn })
      }
      customCanvasForceTurn = false
      finishGeneration(finalText, msg.tokens, msg.tokPerSec)
      return
    }
    if (msg.type === 'error') {
      if (msg.reqId && msg.reqId === currentReqId) {
        finishGeneration(`Error: ${msg.message}`, 0, 0, true)
      } else {
        triggerModelLoadError(msg.message || 'Load failed')
      }
    }
  }
  return hfWorker
}

function openAddModelModal(initialTab = 'browser') {
  closePopovers()
  addModelTab.value = initialTab
  customHfError.value = ''
  serverScanError.value = ''
  showAddModelModal.value = true
}

function isBrowserPresetAdded(preset) {
  const entry = createBrowserModelEntry(preset)
  return customModels.value.some((m) => m.id === entry.id)
}

function isServerModelAdded(modelId) {
  const preset = LOCAL_SERVER_PRESETS.find((p) => p.id === serverPresetId.value)
  const entry = createLocalServerModelEntry({
    baseUrl: serverBaseUrl.value,
    modelId,
    serverLabel: preset?.label || 'Local Server',
  })
  return customModels.value.some((m) => m.id === entry.id)
}

function registerAndSelectCustomModel(entry) {
  const existing = customModels.value.find((m) => m.id === entry.id)
  if (!existing) {
    customModels.value = [...customModels.value, entry]
    saveCustomModels(customModels.value)
  }
  showAddModelModal.value = false
  selectModel(existing || entry)
}

function addBrowserPreset(preset) {
  const entry = createBrowserModelEntry(preset)
  registerAndSelectCustomModel(entry)
}

function addCustomHfModel() {
  const repo = customHfRepo.value.trim()
  if (!repo || !repo.includes('/')) {
    customHfError.value = 'Enter a valid Hugging Face model ID (e.g. onnx-community/Qwen2.5-0.5B-Instruct).'
    return
  }
  customHfError.value = ''
  const entry = createBrowserModelEntry({
    repoId: repo,
    name: customHfName.value.trim(),
    dtype: customHfDtype.value || 'q4',
  })
  customHfRepo.value = ''
  customHfName.value = ''
  showCustomHfForm.value = false
  registerAndSelectCustomModel(entry)
}

function selectServerPreset(preset) {
  serverPresetId.value = preset.id
  serverBaseUrl.value = preset.baseUrl
  serverScanError.value = ''
  discoveredServerModels.value = []
}

async function scanLocalServer() {
  serverScanning.value = true
  serverScanError.value = ''
  discoveredServerModels.value = []
  try {
    const found = await discoverLocalServerModels(serverBaseUrl.value, serverApiKey.value)
    discoveredServerModels.value = found
    if (!found.length) {
      serverScanError.value = 'Connected, but no models were listed. You can still enter a model ID manually below.'
    }
  } catch (err) {
    serverScanError.value = String(err?.message || err)
  } finally {
    serverScanning.value = false
  }
}

function addDiscoveredServerModel(item) {
  const preset = LOCAL_SERVER_PRESETS.find((p) => p.id === serverPresetId.value)
  const entry = createLocalServerModelEntry({
    baseUrl: serverBaseUrl.value,
    modelId: item.modelId,
    name: item.name,
    serverLabel: preset?.label || 'Local Server',
    apiKey: serverApiKey.value,
  })
  registerAndSelectCustomModel(entry)
}

function addManualServerModel() {
  const url = serverBaseUrl.value.trim()
  const modelId = serverModelId.value.trim()
  if (!url) {
    serverScanError.value = 'Enter a local server URL (e.g. http://localhost:11434).'
    return
  }
  if (!modelId) {
    serverScanError.value = 'Enter a model name / ID (e.g. qwen2.5:7b).'
    return
  }
  serverScanError.value = ''
  const preset = LOCAL_SERVER_PRESETS.find((p) => p.id === serverPresetId.value)
  const entry = createLocalServerModelEntry({
    baseUrl: url,
    modelId,
    name: serverDisplayName.value.trim() || modelId,
    serverLabel: preset?.label || 'Local Server',
    apiKey: serverApiKey.value,
  })
  serverModelId.value = ''
  serverDisplayName.value = ''
  registerAndSelectCustomModel(entry)
}

function removeCustomModel(m) {
  const next = customModels.value.filter((item) => item.id !== m.id)
  customModels.value = next
  saveCustomModels(next)
  if (activeModel.value?.id === m.id) {
    const fallback = builtInModels.find((x) => x.id === 'lemai-1-5-mini') || builtInModels[0]
    selectModel(fallback)
  }
}

function triggerModelLoadError(rawErr) {
  modelReady.value = false
  loadError.value = true
  loadVisible.value = true
  const info = classifyModelLoadError(rawErr, activeModel.value?.name || 'Model')
  loadText.value = `${info.modelName} — ${info.title}`
  showErrorDetail.value = false
  modelErrorPopup.value = info
}

function retryModelLoad() {
  modelErrorPopup.value = null
  selectModel(activeModel.value)
}

function chooseDifferentModelFromError() {
  modelErrorPopup.value = null
  closePopovers()
  showModels.value = true
}

function completeWelcome() {
  try {
    localStorage.setItem(ONBOARD_KEY, '1')
  } catch { /* ignore */ }
  savePermissions()
  showWelcomeModal.value = false

  const chosenId = welcomeSelectedModelId.value
  const qwenPreset = welcomeQwenPresets.find((p) => p.repoId === chosenId)
  if (qwenPreset) {
    const entry = createBrowserModelEntry(qwenPreset)
    registerAndSelectCustomModel(entry)
    return
  }
  const picked = allModels.value.find((m) => m.id === chosenId) || builtInModels[0]
  selectModel(picked)
}

async function selectModel(m) {
  closePopovers()
  modelErrorPopup.value = null
  if (generating.value) stopActiveGeneration()
  activeModel.value = m
  localStorage.setItem('lemai_model', m.id)

  if (m.provider === 'local-server') {
    modelReady.value = true
    loadVisible.value = false
    loadError.value = false
    loadPct.value = 100
    footStatus.value = `${m.name} • ${m.serverLabel || 'Local Server'} (${m.baseUrl}) • Type / for Canvas, Writer & Python tools.`
    return
  }

  modelReady.value = false
  loadVisible.value = true
  loadError.value = false
  loadPct.value = 4
  loadText.value = `Loading ${m.name} (${m.sizeLabel})...`

  if (m.provider === 'hf-browser') {
    try {
      const w = ensureHfWorker()
      w.postMessage({
        type: 'load',
        id: m.id,
        repoId: m.repoId,
        dtype: m.dtype || 'q4',
      })
    } catch (err) {
      triggerModelLoadError(err)
    }
    return
  }

  try {
    const loadCfg = await resolveSecureLoadConfig(m)
    worker?.postMessage({ type: 'load', ...loadCfg })
  } catch (err) {
    triggerModelLoadError(err)
  }
}

function finishGeneration(finalText, tokens, tokPerSec, isError = false) {
  if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
    const msg = messages.value[activeMsgIdx]
    msg.streaming = false
    msg.text = finalText
    if (!isError && tokens > 0) {
      msg.meta = `${msg.sourceModel || activeModel.value.name} • ${tokens} tok • ${tokPerSec.toFixed(1)} tok/s`
    }
  }
  if (!isError && finalText) {
    chatHistory.push({ role: 'Assistant', text: finalText })
  }
  activeMsgIdx = -1
  activeSpecialistSlot = null
  generating.value = false
  persistCurrentChat()
  scrollToBottom()
}

function copyMessage(msg) {
  const parts = getMsgParts(msg)
  navigator.clipboard?.writeText(parts.answer || msg.text || '')
  msg.copied = true
  setTimeout(() => { msg.copied = false }, 1400)
}

function copyCanvasCode() {
  if (!canvasHtml.value) return
  navigator.clipboard?.writeText(canvasHtml.value)
  canvasCopied.value = true
  setTimeout(() => { canvasCopied.value = false }, 1400)
}

function downloadCanvasHtml() {
  if (!canvasHtml.value) return
  const meta = getCanvasFileMeta(canvasLang.value)
  const slug = (canvasTitle.value || 'lemai-canvas').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'lemai-canvas'
  const filename = slug.endsWith(`.${meta.ext}`) ? slug : `${slug}.${meta.ext}`
  const blob = new Blob([canvasHtml.value], { type: meta.mime })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

function syncCustomModelCodeToCanvas(rawText, { isStreaming = false, forceCanvas = false } = {}) {
  if (!permStudioTools.value) return false
  if (activeModel.value?.provider !== 'hf-browser' && activeModel.value?.provider !== 'local-server') return false
  const extracted = extractCodeForCanvas(rawText, { isStreaming, forceCanvas })
  if (!extracted) return false

  canvasHtml.value = extracted.code
  canvasLang.value = extracted.lang
  canvasTitle.value = extracted.title
  studioMode.value = 'canvas'
  if (isStreaming) {
    canvasTab.value = 'code'
  } else {
    canvasTab.value = extracted.previewable ? 'preview' : 'code'
  }
  if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
    messages.value[activeMsgIdx].studioLink = 'canvas'
  }
  return true
}

function openCanvasTab() {
  if (!canvasHtml.value) return
  // Enforce sandbox CSP meta inside blob tab so Canvas runs in an opaque null origin (cannot read lemhand.com tokens!)
  const cspMeta = '<meta http-equiv="Content-Security-Policy" content="sandbox allow-scripts allow-forms allow-modals;">'
  const raw = String(canvasHtml.value)
  const hardened = /<head[^>]*>/i.test(raw)
    ? raw.replace(/<head[^>]*>/i, (m) => `${m}\n${cspMeta}`)
    : `${cspMeta}\n${raw}`
  const blob = new Blob([hardened], { type: 'text/html' })
  const blobUrl = URL.createObjectURL(blob)
  window.open(blobUrl, '_blank', 'noopener,noreferrer')
  setTimeout(() => URL.revokeObjectURL(blobUrl), 15000)
}

function copyWriterDoc() {
  if (!writerDoc.value) return
  navigator.clipboard?.writeText(writerDoc.value)
  writerCopied.value = true
  setTimeout(() => { writerCopied.value = false }, 1400)
}

function downloadWriterDoc() {
  if (!writerDoc.value) return
  const blob = new Blob([writerDoc.value], { type: 'text/markdown' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `lemai-${writerFormat.value.toLowerCase()}.md`
  a.click()
  URL.revokeObjectURL(a.href)
}

function newChat() {
  if (generating.value) {
    stopActiveGeneration()
    currentReqId = ++reqCounter
    generating.value = false
  }
  persistCurrentChat()
  currentChatId = `chat_${Date.now()}`
  chatHistory = []
  chatDocuments = []
  lastTopic = ''
  messages.value = []
  activeMsgIdx = -1
  activeMode.value = null
  studioMode.value = null
  activeRailPanel.value = null
  canvasHtml.value = ''
  writerDoc.value = ''
  isLanding.value = true
  nextTick(() => inputRef.value?.focus())
}

function extractTitleFromHtml(html) {
  const m = String(html || '').match(/<title>([^<]{1,60})<\/title>/i)
  return m ? m[1].trim() : 'LemAI Canvas'
}

let activeCanvasSpec = null

async function runCanvasGeneration(promptText, myReqId) {
  const spec = analyzeCanvasRequest(promptText, canvasHtml.value)
  studioMode.value = 'canvas'

  // Instant follow-up edits (e.g. "make it purple", "change the title to ...")
  if (spec.instantEdit) {
    canvasHtml.value = spec.html
    canvasTitle.value = extractTitleFromHtml(spec.html)
    canvasTab.value = 'preview'
    const idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: spec.summary,
      sourceModel: 'LemAI Canvas',
      meta: 'LemAI Canvas • Instant Edit',
      streaming: false,
      studioLink: 'canvas',
      copied: false,
    }) - 1
    activeMsgIdx = idx
    finishGeneration(spec.summary, 0, 0)
    return
  }

  activeCanvasSpec = spec
  canvasLang.value = 'html'
  canvasTab.value = 'code'
  canvasTitle.value = spec.title || 'LemAI Canvas'
  canvasHtml.value = '<!-- LemAI Canvas is building your webpage... -->'

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: `Preparing LemAI Canvas (${spec.layout} • ${spec.style || 'modern'} • ${spec.color})...`,
    sourceModel: 'LemAI Canvas',
    meta: 'LemAI Canvas • HTML/CSS/JS',
    streaming: true,
    studioLink: 'canvas',
    copied: false,
  }) - 1
  activeMsgIdx = idx
  activeSpecialistSlot = 'canvas'
  scrollToBottom()

  if (knobRag.value && (spec.layout === 'topic' || spec.layout === 'bento')) {
    await enrichCanvasSpecWithFacts(spec, lookupOnlineFacts)
    activeCanvasSpec = spec
  }

  const cfg = await resolveSecureLoadConfig(INTERNAL_CANVAS_MODEL)
  worker?.postMessage({
    type: 'specialistGenerate',
    reqId: myReqId,
    slot: 'canvas',
    label: 'LemAI Canvas',
    cfg,
    prompt: spec.prompt,
    stopMarkers: ['<!-- END CANVAS -->', '</html>'],
    includeStopMarker: false,
    params: { temperature: 0.22, topK: 20, topP: 0.9, repetitionPenalty: 1.02, maxTokens: 1240 },
  })
}

let writerInlineMode = false
let activeWriterPrefix = ''
let activeWriterSpec = null

async function runWriterGeneration(promptText, myReqId, autoSpec = null) {
  writerInlineMode = Boolean(autoSpec)
  const spec = autoSpec || {
    format: writerFormat.value,
    tone: writerTone.value,
    length: writerLength.value,
    rubric: writerRubric.value
      .split(/\r?\n/)
      .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean)
      .join(' | ') || 'Clear structure | Engaging introduction | Supporting details | Strong conclusion',
    topic: promptText,
    facts: '',
    ragInfo: null,
  }

  if (autoSpec) {
    writerFormat.value = spec.format
    writerTone.value = spec.tone
    writerLength.value = spec.length
    writerRubric.value = spec.rubric.split(' | ').join('\n')
  } else {
    studioMode.value = 'writer'
  }
  writerDoc.value = ''

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: knobRag.value && spec.format !== 'Email' ? 'Researching topic on the web...' : 'Writing...',
    sourceModel: autoSpec ? activeModel.value.name : 'LemAI Writer',
    meta: autoSpec ? activeModel.value.name : `LemAI Writer • ${writerFormat.value}`,
    ragInfo: null,
    streaming: true,
    studioLink: 'writer',
    copied: false,
  }) - 1
  activeMsgIdx = idx
  activeSpecialistSlot = 'writer'
  scrollToBottom()

  // Live Web Research for Essays, Reports & Stories (supports multi-entity topics like "Bart Simpson visiting Jason Duval"!)
  if (knobRag.value && spec.format !== 'Email') {
    await fetchWriterWebResearch(spec, lookupOnlineFacts)
    if (currentReqId !== myReqId || !generating.value) return
    if (spec.ragInfo && messages.value[idx]) {
      messages.value[idx].ragInfo = spec.ragInfo
      messages.value[idx].text = 'Writing with live web research...'
    }
  }

  const built = buildWriterPrompt(spec)
  activeWriterPrefix = built.prefix
  activeWriterSpec = spec

  const cfg = await resolveSecureLoadConfig(INTERNAL_WRITER_MODEL)
  worker?.postMessage({
    type: 'specialistGenerate',
    reqId: myReqId,
    slot: 'writer',
    label: autoSpec ? activeModel.value.name : 'LemAI Writer',
    cfg,
    prompt: built.prompt,
    stopMarkers: ['===END===', '\nFormat:'],
    includeStopMarker: false,
    params: {
      temperature: 0.30,
      topK: 28,
      topP: 0.90,
      repetitionPenalty: 1.05,
      maxTokens: writerLength.value === 'Long' ? 760 : (writerLength.value === 'Short' ? 380 : 580),
    },
  })
}

async function runQuizGeneration(promptText, turnAttachments, myReqId, preSpec = null) {
  const spec = preSpec || detectQuizRequest(promptText, turnAttachments.length > 0) || {
    topic: promptText || (turnAttachments.length ? 'Uploaded Study Guide' : 'General Knowledge'),
    count: 6,
    difficulty: quizDifficulty.value || 'Medium',
    refersToFile: turnAttachments.length > 0,
  }
  quizDifficulty.value = spec.difficulty || 'Medium'
  quizLastParams.value = {
    topic: spec.topic,
    count: spec.count,
    attachments: turnAttachments.slice(),
  }

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: turnAttachments.length
      ? `Building your interactive quiz from ${turnAttachments.map((a) => a.name).join(', ')}...`
      : `Researching "${spec.topic}" & building your interactive quiz...`,
    sourceModel: activeModel.value.name,
    meta: `${activeModel.value.name} • LemAI Quiz`,
    ragInfo: null,
    streaming: true,
    studioLink: 'quiz',
    copied: false,
  }) - 1
  activeMsgIdx = idx
  scrollToBottom()

  try {
    const built = await generateInteractiveQuiz({
      topic: spec.topic,
      count: spec.count,
      difficulty: quizDifficulty.value,
      attachments: turnAttachments,
      fetchTopicResearch: knobRag.value ? fetchTopicResearchForQuiz : null,
    })
    if (currentReqId !== myReqId) return
    if (!built.questions || built.questions.length === 0) {
      finishGeneration(
        `I couldn't build a quiz for "${spec.topic}" right now (${built.subtitle}). Try uploading a text-based PDF/notes file or specifying a clear subject!`,
        0,
        0
      )
      return
    }
    quizData.value = built
    quizAnswers.value = {}
    studioMode.value = 'quiz'

    if (built.sources && built.sources.length && messages.value[idx]) {
      messages.value[idx].ragInfo = {
        source: `Web Research (${built.sources.length} sources)`,
        topic: built.title,
        summary: built.subtitle,
        sources: built.sources,
      }
    }
    const summary = `Created "${built.title}" (${built.questions.length} ${built.difficulty.toLowerCase()} questions) in the Quiz Studio on the right! Click answers to check your score and view explanations.`
    finishGeneration(summary, 0, 0)
  } catch (err) {
    finishGeneration(`Could not build quiz: ${err?.message || err}`, 0, 0, true)
  }
}

function selectQuizAnswer(qIdx, choiceIdx) {
  if (qIdx in quizAnswers.value) return
  quizAnswers.value = { ...quizAnswers.value, [qIdx]: choiceIdx }
}

function restartQuiz() {
  quizAnswers.value = {}
}

async function regenerateQuiz() {
  if (!quizLastParams.value) return
  const built = await generateInteractiveQuiz({
    topic: quizLastParams.value.topic,
    count: quizLastParams.value.count,
    difficulty: quizDifficulty.value,
    attachments: quizLastParams.value.attachments || [],
    fetchTopicResearch: knobRag.value ? fetchTopicResearchForQuiz : null,
  })
  quizData.value = built
  quizAnswers.value = {}
}

async function sendMessage(overrideText = null) {
  if (generating.value) {
    stopActiveGeneration()
    if (pendingPyResolve) {
      const fn = pendingPyResolve.resolve
      pendingPyResolve = null
      fn({ ok: false, stopped: true })
    }
    if (activeMsgIdx < 0) {
      currentReqId = ++reqCounter
      generating.value = false
    }
    return
  }

  let rawText = (overrideText !== null ? overrideText : inputText.value).trim()
  const turnAttachments = attachments.value.slice()
  if (!rawText && !turnAttachments.length) return
  if (!rawText && turnAttachments.length) {
    rawText = `Please analyze the attached ${turnAttachments.length === 1 ? turnAttachments[0].name : 'files'}.`
  }

  // Parse inline slash commands: "/canvas ...", "/quiz ...", "/write ...", "/python ...", "/clear"
  let modeForTurn = activeMode.value
  const slashM = rawText.match(/^\/(canvas|quiz|write|writer|python|py|clear)(?:\s+([\s\S]*))?$/i)
  if (slashM) {
    const cmd = slashM[1].toLowerCase()
    const rest = (slashM[2] || '').trim()
    if (cmd === 'clear') {
      inputText.value = ''
      newChat()
      return
    }
    if (cmd === 'canvas') {
      modeForTurn = 'canvas'
      activeMode.value = 'canvas'
      if (rest) studioMode.value = 'canvas'
    } else if (cmd === 'quiz') {
      modeForTurn = 'quiz'
      activeMode.value = 'quiz'
    } else if (cmd === 'write' || cmd === 'writer') {
      modeForTurn = 'writer'
      activeMode.value = 'writer'
      if (rest) studioMode.value = 'writer'
    } else if (cmd === 'python' || cmd === 'py') {
      modeForTurn = 'python'
      activeMode.value = 'python'
    }
    if (!rest && !turnAttachments.length) {
      inputText.value = ''
      nextTick(() => {
        autoGrow()
        inputRef.value?.focus()
      })
      return
    }
    rawText = rest || (cmd === 'quiz' ? 'Create a quiz on my uploaded study guide' : '')
  }

  const autoQuizSpec = !modeForTurn ? detectQuizRequest(rawText, turnAttachments.length > 0) : null
  const driveIntent = !modeForTurn && !autoQuizSpec ? detectDriveIntent(rawText) : null
  const localPresSpec = !modeForTurn && !autoQuizSpec && !driveIntent ? detectLocalPresentationRequest(rawText) : null
  const effectiveDocsForCheck = turnAttachments.length ? turnAttachments : chatDocuments
  const isDocQuestionForCheck = turnAttachments.length > 0 || (
    !modeForTurn && !autoQuizSpec && !driveIntent && !localPresSpec &&
    isFollowUpDocQuestion(rawText, effectiveDocsForCheck)
  )

  // Main chat needs base model ready; Canvas/Quiz/Writer/Python/Google Drive/Presentations/Doc Q&A can launch immediately!
  if (!modeForTurn && !autoQuizSpec && !driveIntent && !localPresSpec && !isDocQuestionForCheck && !modelReady.value) return

  inputText.value = ''
  attachments.value = []
  nextTick(autoGrow)
  closePopovers()
  sidebarExpanded.value = false
  isLanding.value = false
  if (turnAttachments.length) rememberChatDocuments(turnAttachments)

  const attPrefix = turnAttachments.length
    ? turnAttachments.map((a) => `[${a.badge}: ${a.name}]`).join(' ') + '\n'
    : ''
  const attContext = turnAttachments.length
    ? '\n\n' + turnAttachments.map((a) => `--- Attached ${a.badge}: ${a.name} ---\n${a.content.slice(0, 1400)}`).join('\n\n')
    : ''

  const displayPrompt = attPrefix + (modeForTurn ? `[${modeForTurn.toUpperCase()}] ${rawText}` : rawText)
  const fullPromptText = rawText + attContext
  messages.value.push({ id: ++reqCounter, role: 'user', text: displayPrompt })
  chatHistory.push({ role: 'User', text: fullPromptText })
  scrollToBottom()

  const myReqId = ++reqCounter
  currentReqId = myReqId

  // Route 0: Real Google Drive Integration (list / search / read / summarize / save to Google Drive)
  if (driveIntent) {
    await handleDriveChatCommand(driveIntent, rawText, myReqId)
    return
  }

  // Route 0a: Interactive Quiz Tool (/quiz, '+' -> Quiz, or "Create a quiz on ...")
  if (modeForTurn === 'quiz' || autoQuizSpec) {
    if (!permStudioTools.value) {
      const denyText = 'Quiz Studio is currently disabled in Permissions. Open Permissions in the top-right corner and check Canvas, Quiz & Writer Tools to enable it.'
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: denyText, meta: `${activeModel.value.name} • Permission Required`, streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: denyText })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    generating.value = true
    const quizDocs = turnAttachments.length ? turnAttachments : chatDocuments
    await runQuizGeneration(rawText, quizDocs, myReqId, autoQuizSpec)
    return
  }

  // Route 0a.5: In-chat Presentation / Slide Deck builder (uses uploaded PDF, active topic, or verified Wikipedia research — never guesses vague pronouns!)
  if (localPresSpec) {
    const statusIdx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: localPresSpec.topic && !isVaguePronounTopic(localPresSpec.topic)
        ? `Researching "${localPresSpec.topic}" to build your presentation...`
        : 'Preparing your presentation...',
      meta: `${activeModel.value.name} • Presentation`,
      streaming: true,
      copied: false,
    }) - 1
    scrollToBottom()

    const resolved = await resolvePresentationSource({
      rawText,
      rawTopic: localPresSpec.topic,
      requestedCount: localPresSpec.slideCount || 0,
    })
    if (currentReqId !== myReqId) return

    if (resolved.needsClarification) {
      messages.value[statusIdx].streaming = false
      messages.value[statusIdx].text = resolved.message
      messages.value[statusIdx].meta = `${activeModel.value.name} • Clarification Needed`
      chatHistory.push({ role: 'Assistant', text: resolved.message })
      persistCurrentChat()
      scrollToBottom()
      return
    }

    if (resolved.slidesData?.slides?.length) {
      messages.value[statusIdx].streaming = false
      messages.value[statusIdx].text = resolved.markdown
      messages.value[statusIdx].meta = `${activeModel.value.name} • Presentation (${resolved.slidesData.slides.length + 1} slides)`
      messages.value[statusIdx].slidesData = resolved.slidesData
      if (resolved.ragInfo) messages.value[statusIdx].ragInfo = resolved.ragInfo
      chatHistory.push({ role: 'Assistant', text: resolved.markdown })
      persistCurrentChat()
      scrollToBottom()
      return
    }

    // Fallback to neural Writer if research unavailable for a concrete topic (e.g. creative or offline topic)
    messages.value.splice(statusIdx, 1)
    if (worker && permStudioTools.value) {
      const targetTopic = resolved.effectiveTopic || localPresSpec.topic || rawText
      const slideWriteSpec = {
        format: 'Report',
        tone: 'Informative',
        length: 'Medium',
        rubric: 'Clear Slide Titles with ## Headings | 3-4 Specific Factual Bullets per Slide | Key Takeaways Slide',
        topic: `Structured ${localPresSpec.slideCount ? `${localPresSpec.slideCount}-slide ` : ''}presentation deck about ${targetTopic}. Format each slide with "## Slide Heading" followed by 3-4 concise factual "- bullet" points.`,
        facts: '',
        ragInfo: null,
      }
      generating.value = true
      await runWriterGeneration(rawText, myReqId, slideWriteSpec)
      return
    }

    const unavailableTxt = 'I could not retrieve online facts for that presentation topic right now (and the offline Writer is unavailable or turned off). Enable Web Search in Settings/Permissions or attach a PDF document!'
    messages.value.push({ id: ++reqCounter, role: 'assistant', text: unavailableTxt, meta: `${activeModel.value.name} • Presentation`, streaming: false, copied: false })
    chatHistory.push({ role: 'Assistant', text: unavailableTxt })
    persistCurrentChat()
    scrollToBottom()
    return
  }

  // Route 0b: Full-Document PDF/File Summary & Follow-up Grounded Q&A (reads all pages; never hands off to small GPT to hallucinate!)
  if (isDocQuestionForCheck) {
    const activeDocs = turnAttachments.length ? turnAttachments : chatDocuments
    const answerText = answerQuestionFromAttachments(activeDocs, rawText)
    const primaryStruct = activeDocs[0]?.badge === 'CODE' ? null : extractDocumentStructure(activeDocs[0])
    const totalWords = activeDocs.reduce((acc, d) => acc + (String(d.content || '').trim().split(/\s+/).filter(Boolean).length), 0)
    const totalPages = primaryStruct ? primaryStruct.pageCount : 1
    const anyTrunc = activeDocs.some((d) => d.truncated)

    messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: answerText,
      meta: `${activeModel.value.name} • ${turnAttachments.length || isSummaryRequest(rawText, true) ? 'Full Document Read' : 'Document Q&A'}`,
      ragInfo: {
        source: `Full Document Read (${activeDocs.map((d) => `${d.name}${d.pageCount > 1 ? ` • ${d.pageCount} pages` : ''}`).join(', ')})`,
        topic: primaryStruct?.detectedTheme || activeDocs[0].name,
        summary: primaryStruct
          ? `Read ${totalPages} page(s) • ${totalWords} words (${anyTrunc ? 'first 60,000 chars' : 'complete text'})${primaryStruct.detectedTheme ? ` • Main Theme: ${primaryStruct.detectedTheme}` : ''}`
          : `Read complete ${activeDocs[0].name} (${totalWords} words)`,
      },
      streaming: false,
      copied: false,
    })
    chatHistory.push({ role: 'Assistant', text: answerText })
    persistCurrentChat()
    scrollToBottom()
    return
  }

  // Route 1: LemAI Canvas (/canvas)
  const isCustomModel = activeModel.value?.provider === 'hf-browser' || activeModel.value?.provider === 'local-server'
  customCanvasForceTurn = false
  if (modeForTurn === 'canvas') {
    if (!permStudioTools.value) {
      const denyText = 'LemAI Canvas is currently disabled in Permissions. Open Permissions in the top-right corner and check Canvas, Quiz & Writer Tools to enable it.'
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: denyText, meta: `${activeModel.value.name} • Permission Required`, streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: denyText })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    if (isCustomModel) {
      // Let the selected custom model (Qwen / Ollama / LM Studio / HF) use its own coding intelligence!
      customCanvasForceTurn = true
      studioMode.value = 'canvas'
      canvasTab.value = 'code'
      canvasLang.value = 'html'
      canvasTitle.value = 'LemAI Canvas'
    } else {
      generating.value = true
      await runCanvasGeneration(rawText, myReqId)
      return
    }
  }

  // Route 2: Built-In LemAI Writer (auto-triggered on essays/stories/reports/emails/rubrics — responds seamlessly as LemAI!)
  const autoWriteSpec = !modeForTurn && !isCustomModel && !turnAttachments.length && permStudioTools.value ? detectWritingRequest(rawText) : null
  if (modeForTurn === 'writer' || autoWriteSpec) {
    if (modeForTurn === 'writer' && !permStudioTools.value) {
      const denyText = 'LemAI Writer is currently disabled in Permissions. Open Permissions in the top-right corner and check Canvas, Quiz & Writer Tools to enable it.'
      messages.value.push({ id: ++reqCounter, role: 'assistant', text: denyText, meta: `${activeModel.value.name} • Permission Required`, streaming: false, copied: false })
      chatHistory.push({ role: 'Assistant', text: denyText })
      persistCurrentChat()
      scrollToBottom()
      return
    }
    generating.value = true
    await runWriterGeneration(rawText, myReqId, autoWriteSpec)
    return
  }

  // Route 2b: Guard explicit /python when Python Sandbox permission is turned off
  if (modeForTurn === 'python' && !knobPyTools.value) {
    const denyText = 'Python Sandbox (LemAI-Py) is currently disabled in Permissions. Open Permissions in the top-right corner and check Python Sandbox to run Python code.'
    messages.value.push({ id: ++reqCounter, role: 'assistant', text: denyText, meta: `${activeModel.value.name} • Permission Required`, streaming: false, copied: false })
    chatHistory.push({ role: 'Assistant', text: denyText })
    persistCurrentChat()
    scrollToBottom()
    return
  }

  // Route 3: Exact Calculator / Unit Converter / HFE Deterministic Reasoner (when not explicitly forcing /python)
  if (modeForTurn !== 'python') {
    const mathRes = trySolveMath(rawText) || trySolveExactReasoning(rawText)
    if (mathRes) {
      messages.value.push({
        id: ++reqCounter,
        role: 'assistant',
        text: mathRes.answer,
        directTool: mathRes,
        meta: `${activeModel.value.name} • Exact ${mathRes.tool}`,
        streaming: false,
        copied: false,
      })
      chatHistory.push({ role: 'Assistant', text: mathRes.answer })
      scrollToBottom()
      return
    }
  }

  generating.value = true

  // Route 4: Internal Python Tool-Maker (LemAI-Py -> Sandboxed Pyodide WebAssembly Worker)
  if (modeForTurn === 'python' || (!isCustomModel && knobPyTools.value && shouldUsePythonTool(rawText))) {
    const idx = messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: 'Creating custom Python tool...',
      streaming: true,
      meta: `${activeModel.value.name} • Internal Python Tool`,
      pyCode: null,
      copied: false,
    }) - 1
    activeMsgIdx = idx
    scrollToBottom()

    try {
      // 1. Check algebraic/geometric/calculus Python synthesizer first (line intersections, systems, quadratics, slope, derivatives)
      const synthCode = synthesizeMathPythonTool(rawText)
      if (synthCode) {
        messages.value[idx].text = 'Running generated Python math tool in sandbox...'
        const execRes = await runSandboxedPython(synthCode, rawText)
        if (currentReqId !== myReqId || !generating.value) return
        if (execRes.ok) {
          messages.value[idx].pyCode = synthCode
          messages.value[idx].meta = `${activeModel.value.name} • Created Python Tool`
          finishGeneration(execRes.result, 0, 0)
          return
        }
      }

      // 2. Otherwise ask neural LemAI-Py specialist to synthesize the Python tool
      const pyCfg = await resolveSecureLoadConfig(INTERNAL_PY_MODEL)
      const pyGen = await new Promise((resolve) => {
        pendingPyResolve = { reqId: myReqId, resolve }
        worker?.postMessage({ type: 'pyTool', reqId: myReqId, task: rawText, pyCfg })
      })
      if (currentReqId !== myReqId || !generating.value) {
        if (messages.value[idx]) {
          messages.value[idx].streaming = false
          messages.value[idx].text = '(stopped)'
        }
        generating.value = false
        activeMsgIdx = -1
        return
      }
      if (pyGen.ok && pyGen.code) {
        const cleanCode = extractPythonToolCode(pyGen.code)
        messages.value[idx].text = 'Running generated Python tool in sandbox...'
        const execRes = await runSandboxedPython(cleanCode, rawText)
        if (currentReqId !== myReqId || !generating.value) return
        if (execRes.ok) {
          messages.value[idx].pyCode = cleanCode
          messages.value[idx].meta = `${activeModel.value.name} • Created Python Tool`
          finishGeneration(execRes.result, 0, 0)
          return
        }
      }
    } catch {
      // fall through gracefully
    }
    if (modeForTurn === 'python') {
      finishGeneration('Could not generate a safe runnable Python tool for that task. Try phrasing it with specific numbers or dates!', 0, 0, true)
      return
    }
    messages.value.splice(idx, 1)
    activeMsgIdx = -1
  }

  // Route 5: Live Weather
  if (knobRag.value) {
    const weatherRes = await tryFetchWeather(rawText, lastTopic)
    if (currentReqId !== myReqId || !generating.value) return
    if (weatherRes) {
      if (weatherRes.topic) lastTopic = weatherRes.topic
      messages.value.push({
        id: ++reqCounter,
        role: 'assistant',
        text: weatherRes.answer,
        directTool: weatherRes,
        meta: `${activeModel.value.name} • Live ${weatherRes.tool}`,
        streaming: false,
        copied: false,
      })
      chatHistory.push({ role: 'Assistant', text: weatherRes.answer })
      generating.value = false
      scrollToBottom()
      return
    }
  }

  // Route 6: Uploaded Document Retrieval OR Live Multi-Source Web Search
  let ragInfo = null
  if (turnAttachments.length) {
    const docPassages = findRelevantDocPassages(turnAttachments, rawText, 720)
    if (docPassages) {
      ragInfo = {
        source: `Attached ${turnAttachments.map((a) => a.name).join(', ')}`,
        topic: turnAttachments[0].name,
        summary: docPassages,
      }
    }
  } else if (knobRag.value) {
    const ragChars = Math.max(640, THINKING_PRESETS[thinkingLevel.value]?.ragChars || 640)
    ragInfo = await lookupOnlineFacts(rawText, lastTopic, ragChars)
    if (ragInfo?.topic) lastTopic = ragInfo.topic
  }
  if (currentReqId !== myReqId || !generating.value) return

  // If Web Search extracted a complete structured list/table (e.g. all 50 US states, planets, 7 wonders),
  // present the complete verified result directly without truncating through a small token budget!
  if (ragInfo?.directAnswer) {
    messages.value.push({
      id: ++reqCounter,
      role: 'assistant',
      text: ragInfo.directAnswer,
      ragInfo,
      meta: `${activeModel.value.name} • Live Web Search`,
      streaming: false,
      copied: false,
    })
    chatHistory.push({ role: 'Assistant', text: ragInfo.directAnswer })
    generating.value = false
    persistCurrentChat()
    scrollToBottom()
    return
  }

  const idx = messages.value.push({
    id: ++reqCounter,
    role: 'assistant',
    text: ragInfo ? 'Reading facts...' : 'Thinking...',
    ragInfo,
    meta: activeModel.value.name,
    streaming: true,
    copied: false,
  }) - 1
  activeMsgIdx = idx
  scrollToBottom()

  let temp = Number(knobTemp.value)
  const recent = chatHistory.slice(-8).map((m) => ({
    role: m.role,
    text: String(m.text || '').slice(0, 1800),
  }))

  // Route custom in-browser Hugging Face models & local AI servers with structured chat messages
  if (isCustomModel) {
    const systemPrompt = customCanvasForceTurn
      ? 'You are an expert software engineer inside LemAI Canvas. Respond with a complete, self-contained, runnable code solution inside a single fenced code block (use ```html with inline CSS and JS for web apps/pages, or the requested language). Keep any explanation brief.'
      : ragInfo
        ? `You are a helpful AI assistant running inside LemAI. Use these verified web facts when answering:\n${ragInfo.summary}`
        : 'You are a helpful, concise, and accurate AI assistant running inside LemAI. When writing code, put the complete code in a properly tagged markdown fenced code block (e.g. ```html, ```python, ```javascript) so LemAI can display it in the Canvas.'

    const chatMessages = [
      { role: 'system', content: systemPrompt },
      ...recent.map((m) => ({
        role: m.role === 'User' ? 'user' : 'assistant',
        content: m.text,
      })),
    ]
    const genParams = {
      temperature: ragInfo ? Math.min(temp, 0.3) : Math.max(temp, 0.45),
      topP: Number(knobTopP.value),
      maxTokens: customCanvasForceTurn ? 1536 : Math.max(512, Number(knobLen.value) * 4),
    }

    if (activeModel.value.provider === 'hf-browser') {
      ensureHfWorker().postMessage({
        type: 'generate',
        reqId: myReqId,
        messages: chatMessages,
        params: genParams,
      })
      return
    }

    // Local Server (Ollama / LM Studio / OpenAI-compatible) streaming
    localServerAbort = new AbortController()
    const forceCanvasForThisReq = customCanvasForceTurn
    try {
      const res = await streamLocalServerChat({
        modelEntry: activeModel.value,
        messages: chatMessages,
        params: genParams,
        signal: localServerAbort.signal,
        onToken: ({ text, tokPerSec }) => {
          if (myReqId !== currentReqId || activeMsgIdx < 0 || !messages.value[activeMsgIdx]) return
          messages.value[activeMsgIdx].text = text
          messages.value[activeMsgIdx].meta = `${activeModel.value.name} • ${tokPerSec.toFixed(1)} tok/s`
          syncCustomModelCodeToCanvas(text, { isStreaming: true, forceCanvas: forceCanvasForThisReq })
          scrollToBottom()
        },
      })
      if (myReqId === currentReqId) {
        if (!res.stopped && res.text) {
          syncCustomModelCodeToCanvas(res.text, { isStreaming: false, forceCanvas: forceCanvasForThisReq })
        }
        customCanvasForceTurn = false
        const fallback = res.stopped ? '(stopped)' : '(empty response)'
        finishGeneration(res.text || fallback, res.tokens, res.tokPerSec)
      }
    } catch (err) {
      customCanvasForceTurn = false
      if (myReqId === currentReqId) {
        finishGeneration(`Error: ${err?.message || err}`, 0, 0, true)
      }
    } finally {
      localServerAbort = null
    }
    return
  }

  let promptLines
  if (ragInfo) {
    const prior = recent.slice(0, -1).slice(-4).map((m) => `${m.role}: ${m.text}`)
    promptLines = [...prior, `System: Facts: ${ragInfo.summary}`, `User: ${rawText}`]
    temp = Math.min(temp, 0.3)
  } else {
    promptLines = recent.map((m) => `${m.role}: ${m.text}`)
  }
  const prompt = promptLines.join('\n') + '\nAssistant:'

  worker?.postMessage({
    type: 'generate',
    reqId: myReqId,
    prompt,
    excludePromptFromRep: Boolean(ragInfo),
    params: {
      temperature: temp,
      topK: Number(knobTopK.value),
      topP: Number(knobTopP.value),
      repetitionPenalty: Number(knobRep.value),
      maxTokens: Number(knobLen.value),
    },
  })
}

function handleKeydown(e) {
  if (filteredSlash.value.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      slashIdx.value = (slashIdx.value + 1) % filteredSlash.value.length
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      slashIdx.value = (slashIdx.value + filteredSlash.value.length - 1) % filteredSlash.value.length
      return
    }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault()
      const chosen = filteredSlash.value[slashIdx.value] || filteredSlash.value[0]
      if (chosen) selectSlashCommand(chosen)
      return
    }
    if (e.key === 'Escape') {
      inputText.value = ''
      return
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    sendMessage()
  }
}

function onDocClick() {
  closePopovers()
}

function onKeydownDoc(e) {
  if (e.key === 'Escape') {
    closePopovers()
    showDrivePicker.value = false
    showAddModelModal.value = false
    modelErrorPopup.value = null
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydownDoc)
  worker = new Worker(new URL('../lemai/worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = (ev) => {
    const msg = ev.data || {}
    if (msg.type === 'progress') {
      if (msg.id !== activeModel.value.id) return
      const pct = Math.min(99, Math.round((msg.loaded / Math.max(1, msg.total)) * 100))
      loadPct.value = pct
      const mbDone = (msg.loaded / 1e6).toFixed(1)
      const mbTot = (msg.total / 1e6).toFixed(1)
      loadText.value =
        pct >= 99
          ? `Decrypting & initializing ${activeModel.value.name}...`
          : `Loading ${activeModel.value.name}: ${mbDone} / ${mbTot} MB (${pct}%)`
      return
    }
    if (msg.type === 'loaded') {
      if (msg.id !== activeModel.value.id) return
      modelReady.value = true
      loadError.value = false
      loadPct.value = 100
      loadVisible.value = false
      const engineTag = msg.backend === 'webgpu' ? 'WebGPU Accelerated' : 'Local CPU Inference'
      footStatus.value = `${activeModel.value.name} by LemHand • ${engineTag} • Type / for Canvas, Writer & Python tools.`
      return
    }
    if (msg.type === 'pyStatus') {
      if (msg.reqId === currentReqId && activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
        messages.value[activeMsgIdx].text = msg.text
      }
      return
    }
    if (msg.type === 'pyToolDone') {
      if (pendingPyResolve && msg.reqId === pendingPyResolve.reqId) {
        const fn = pendingPyResolve.resolve
        pendingPyResolve = null
        fn({ ok: !msg.stopped, code: msg.code || '' })
      }
      return
    }
    if (msg.type === 'pyToolError') {
      if (pendingPyResolve && msg.reqId === pendingPyResolve.reqId) {
        const fn = pendingPyResolve.resolve
        pendingPyResolve = null
        fn({ ok: false, error: msg.message || 'Python tool error' })
      }
      return
    }
    // Specialist streaming: LemAI Canvas & LemAI Writer
    if (msg.type === 'specialistStatus') {
      if (msg.reqId !== currentReqId) return
      if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
        messages.value[activeMsgIdx].text = msg.text
      }
      return
    }
    if (msg.type === 'specialistToken') {
      if (msg.reqId !== currentReqId) return
      if (msg.slot === 'canvas') {
        const full = '<!doctype html>\n' + msg.text
        canvasHtml.value = full
        if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
          messages.value[activeMsgIdx].text = `Writing HTML/CSS/JS (${msg.tokens} tokens)...`
          messages.value[activeMsgIdx].meta = `LemAI Canvas • ${msg.tokPerSec.toFixed(1)} tok/s`
        }
      } else if (msg.slot === 'writer') {
        const fullDoc = activeWriterPrefix + msg.text
        writerDoc.value = fullDoc
        if (activeMsgIdx >= 0 && messages.value[activeMsgIdx]) {
          if (writerInlineMode) {
            messages.value[activeMsgIdx].text = fullDoc
            messages.value[activeMsgIdx].meta = `${activeModel.value.name} • ${msg.tokPerSec.toFixed(1)} tok/s`
            scrollToBottom()
          } else {
            messages.value[activeMsgIdx].text = `Writing ${writerFormat.value.toLowerCase()} in Writer pane (${msg.tokens} tokens)...`
            messages.value[activeMsgIdx].meta = `LemAI Writer • ${msg.tokPerSec.toFixed(1)} tok/s`
          }
        }
      }
      return
    }
    if (msg.type === 'specialistDone') {
      if (msg.reqId !== currentReqId) return
      if (msg.slot === 'canvas') {
        const html = applyCanvasPostGuard('<!doctype html>\n' + (msg.text || ''), activeCanvasSpec)
        activeCanvasSpec = null
        canvasHtml.value = html
        canvasTitle.value = extractTitleFromHtml(html)
        canvasTab.value = 'preview'
        const summary = msg.stopped
          ? 'Stopped Canvas generation.'
          : `Built "${canvasTitle.value}" in the Canvas preview pane! Switch between Preview and Code on the right, or ask me to tweak anything.`
        finishGeneration(summary, msg.tokens, msg.tokPerSec)
      } else if (msg.slot === 'writer') {
        const rawFinal = (activeWriterPrefix + (msg.text || '')).trim()
        const finalDoc = msg.stopped ? rawFinal : ensureWriterOnTopic(rawFinal, activeWriterSpec)
        activeWriterPrefix = ''
        activeWriterSpec = null
        writerDoc.value = finalDoc
        const autoSaveSpec = pendingDriveSaveSpec
        pendingDriveSaveSpec = null
        const targetMsgIdx = activeMsgIdx
        if (writerInlineMode) {
          writerInlineMode = false
          finishGeneration(finalDoc || '(stopped)', msg.tokens, msg.tokPerSec)
        } else {
          const metCount = rubricChecklist.value.filter((r) => r.met).length
          const totRub = rubricChecklist.value.length
          const rubNote = totRub > 0 ? ` (${metCount}/${totRub} rubric criteria checked)` : ''
          const summary = msg.stopped
            ? 'Stopped Writer generation.'
            : `Drafted your ${writerFormat.value.toLowerCase()} (${writerWordCount.value} words)${rubNote} in the Writer pane on the right! You can edit it directly, tweak the rubric, or download it.`
          finishGeneration(summary, msg.tokens, msg.tokPerSec)
        }
        if (autoSaveSpec && !msg.stopped && finalDoc) {
          const docName = autoSaveSpec.title || deriveDocTitle(finalDoc)
          performTypedDriveSave({
            targetType: autoSaveSpec.targetType || 'doc',
            name: docName,
            content: finalDoc,
            asGoogleDoc: autoSaveSpec.asGoogleDoc !== false,
          }).then((saved) => {
            const m = messages.value[targetMsgIdx]
            if (m) {
              m.driveSavedUrl = saved.webViewLink
              m.driveSavedName = saved.name
              const slidesNote = saved.slideCount ? ` (${saved.slideCount} slides)` : ''
              m.meta = `${m.meta || activeModel.value.name} • Saved to Google Drive${slidesNote}`
            }
          }).catch((err) => {
            messages.value.push({
              id: ++reqCounter,
              role: 'assistant',
              text: formatDriveError(err),
              meta: 'Google Drive • Save Error',
              streaming: false,
              copied: false,
            })
            scrollToBottom()
          })
        }
      }
      return
    }
    if (msg.type === 'specialistError') {
      if (msg.reqId === currentReqId) {
        finishGeneration(`Specialist error: ${msg.message}`, 0, 0, true)
      }
      return
    }
    if (msg.type === 'token') {
      if (msg.reqId !== currentReqId || activeMsgIdx < 0 || !messages.value[activeMsgIdx]) return
      messages.value[activeMsgIdx].text = msg.text
      messages.value[activeMsgIdx].meta = `${activeModel.value.name} • ${msg.tokPerSec.toFixed(1)} tok/s`
      scrollToBottom()
      return
    }
    if (msg.type === 'done') {
      if (msg.reqId !== currentReqId) return
      const fallback = msg.stopped ? '(stopped)' : '(empty response)'
      finishGeneration(msg.text || fallback, msg.tokens, msg.tokPerSec)
      return
    }
    if (msg.type === 'error') {
      if (msg.reqId && msg.reqId === currentReqId) {
        finishGeneration(`Error: ${msg.message}`, 0, 0, true)
      } else {
        triggerModelLoadError(msg.message || 'Download failed')
      }
    }
  }

  const savedId = localStorage.getItem('lemai_model')
  const forceWelcome = new URLSearchParams(window.location.search).get('welcome') === '1'
  const hasOnboarded = !forceWelcome && localStorage.getItem(ONBOARD_KEY) === '1'
  const initial = allModels.value.find((m) => m.id === savedId) || builtInModels.find((m) => m.id === 'lemai-1-5-mini') || builtInModels[0]
  if (!hasOnboarded) {
    welcomeStep.value = 1
    welcomeUserPicked.value = false
    runDeviceScan()
    welcomeSelectedModelId.value = initial.id
    activeModel.value = initial
    loadVisible.value = false
    showWelcomeModal.value = true
  } else {
    runDeviceScan()
    selectModel(initial)
  }
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydownDoc)
  stopActiveGeneration()
  worker?.terminate()
  worker = null
  hfWorker?.terminate()
  hfWorker = null
})
</script>

<template>
  <div class="lemai-root" :class="{ 'is-landing': isLanding, 'has-studio': Boolean(studioMode) }" :data-lemai-theme="theme">
    <!-- LEFT VERTICAL SIDEBAR RAIL (Library click expands wider; mouseleave closes) -->
    <aside
      class="sidebar-rail"
      :class="{ expanded: sidebarExpanded }"
      @mouseleave="onSidebarMouseLeave"
      @click.stop
    >
      <div class="rail-top">
        <button type="button" class="rail-logo-btn" title="LemAI — New Chat" @click="newChat">
          <img :src="lemaiLogo" alt="LemAI" class="rail-logo" />
          <span v-if="sidebarExpanded" class="rail-brand-text">LemAI</span>
        </button>

        <div class="rail-divider" aria-hidden="true"></div>

        <!-- New Chat (speech bubble + plus) -->
        <button
          type="button"
          class="rail-icon-btn"
          title="New Chat"
          @click="newChat"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 4H6a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h1.5v3l3.5-3H18a3 3 0 0 0 3-3v-3"/>
            <circle cx="17.5" cy="6.5" r="4"/>
            <line x1="17.5" y1="4.7" x2="17.5" y2="8.3"/>
            <line x1="15.7" y1="6.5" x2="19.3" y2="6.5"/>
          </svg>
          <span v-if="sidebarExpanded" class="rail-label">New Chat</span>
        </button>

        <!-- Search Chats -->
        <button
          type="button"
          class="rail-icon-btn"
          :class="{ active: activeRailPanel === 'search' }"
          title="Search Chats"
          @click="toggleRailPanel('search')"
        >
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="7"/>
            <line x1="20" y1="20" x2="16.2" y2="16.2"/>
          </svg>
          <span v-if="sidebarExpanded" class="rail-label">Search</span>
        </button>

        <!-- Library (4-boxes: click to widen sidebar and list recent chats; mouseleave closes) -->
        <button
          type="button"
          class="rail-icon-btn"
          :class="{ active: sidebarExpanded }"
          title="Library — Recent Chats"
          @click="toggleLibrarySidebar"
        >
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3.5" y="3.5" width="7" height="7" rx="1.4"/>
            <rect x="13.5" y="3.5" width="7" height="7" rx="1.4"/>
            <rect x="3.5" y="13.5" width="7" height="7" rx="1.4"/>
            <rect x="13.5" y="13.5" width="7" height="7" rx="1.4"/>
          </svg>
          <span v-if="sidebarExpanded" class="rail-label">Library</span>
        </button>
      </div>

      <!-- Expanded Library Recent Chats List -->
      <div v-if="sidebarExpanded" class="rail-library">
        <div class="rail-section-label">Recent Chats</div>
        <div v-if="!savedChats.length" class="rail-empty">
          No recent chats yet. Start a conversation!
        </div>
        <div v-else class="rail-chat-list">
          <div
            v-for="c in savedChats"
            :key="c.id"
            class="rail-chat-item"
            :class="{ current: c.id === currentChatId }"
            @click="loadSavedChat(c); sidebarExpanded = false"
          >
            <span class="rail-chat-title">{{ c.title }}</span>
            <button type="button" class="chat-del-btn" title="Delete chat" @click.stop="deleteSavedChat(c.id)">×</button>
          </div>
        </div>
      </div>

      <div class="rail-bottom">
        <!-- Settings Gear -->
        <button
          type="button"
          class="rail-icon-btn"
          :class="{ active: activeRailPanel === 'settings' }"
          title="Settings & Generation Knobs"
          @click="toggleRailPanel('settings')"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3.2"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span v-if="sidebarExpanded" class="rail-label">Settings</span>
        </button>
      </div>
    </aside>

    <!-- SIDEBAR SLIDE-OUT DRAWER: SEARCH / SETTINGS -->
    <div v-if="activeRailPanel" class="rail-drawer" :class="'drawer-' + activeRailPanel" @click.stop>
      <template v-if="activeRailPanel === 'search'">
        <div class="drawer-head">
          <strong>Search Chats</strong>
          <button type="button" class="drawer-close-btn" aria-label="Close Search" @click="activeRailPanel = null">×</button>
        </div>
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          class="drawer-search-input"
          placeholder="Search past conversations..."
        />
        <div class="drawer-list">
          <div v-if="!filteredSavedChats.length" class="drawer-empty">
            {{ savedChats.length ? 'No matching chats found.' : 'Your recent chats will appear here.' }}
          </div>
          <div
            v-for="c in filteredSavedChats"
            :key="c.id"
            class="chat-history-row"
            :class="{ current: c.id === currentChatId }"
            @click="loadSavedChat(c)"
          >
            <div class="chat-history-info">
              <strong>{{ c.title }}</strong>
              <small>{{ (c.messages || []).length }} messages</small>
            </div>
            <button type="button" class="chat-del-btn" title="Delete chat" @click.stop="deleteSavedChat(c.id)">×</button>
          </div>
        </div>
      </template>

      <template v-else-if="activeRailPanel === 'settings'">
        <div class="drawer-head">
          <strong>Settings</strong>
          <button type="button" class="drawer-close-btn" aria-label="Close Settings" @click="activeRailPanel = null">×</button>
        </div>

        <div class="setting-row">
          <span>Appearance</span>
          <div class="think-pills">
            <button type="button" class="think-pill" :class="{ active: theme === 'dark' }" @click="setTheme('dark')">Dark</button>
            <button type="button" class="think-pill" :class="{ active: theme === 'light' }" @click="setTheme('light')">Light</button>
          </div>
        </div>

        <div class="setting-row">
          <span>Thinking Level</span>
          <div class="think-pills">
            <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'low' }" @click="setThinking('low')">Low</button>
            <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'medium' }" @click="setThinking('medium')">Med</button>
            <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'high' }" @click="setThinking('high')">High</button>
          </div>
        </div>

        <label class="knob-check">
          <input v-model="knobRag" type="checkbox" @change="savePermissions">
          <span>Live Knowledge &amp; Weather Lookup</span>
        </label>
        <label class="knob-check">
          <input v-model="knobPyTools" type="checkbox" @change="savePermissions">
          <span>Auto Internal Python Tool (LemAI-Py)</span>
        </label>

        <div class="pop-divider"></div>

        <!-- Collapsible "Settings for Nerds" (Creativity, Top-k, Top-p, Repetition, Max Length) -->
        <button type="button" class="nerd-toggle" :class="{ open: showNerdSettings }" @click="showNerdSettings = !showNerdSettings">
          <span>Settings for Nerds</span>
          <span class="nerd-chevron">{{ showNerdSettings ? '▾' : '▸' }}</span>
        </button>

        <div v-if="showNerdSettings" class="nerd-section">
          <div class="knob-row">
            <div class="knob-row-top"><span>Creativity (Temperature)</span><output>{{ Number(knobTemp).toFixed(2) }}</output></div>
            <input v-model.number="knobTemp" type="range" min="0" max="1.4" step="0.05">
          </div>
          <div class="knob-row">
            <div class="knob-row-top"><span>Top-k</span><output>{{ knobTopK === 0 ? 'Off' : knobTopK }}</output></div>
            <input v-model.number="knobTopK" type="range" min="0" max="100" step="1">
          </div>
          <div class="knob-row">
            <div class="knob-row-top"><span>Top-p</span><output>{{ Number(knobTopP).toFixed(2) }}</output></div>
            <input v-model.number="knobTopP" type="range" min="0.5" max="1" step="0.01">
          </div>
          <div class="knob-row">
            <div class="knob-row-top"><span>Repetition Penalty</span><output>{{ Number(knobRep).toFixed(2) }}</output></div>
            <input v-model.number="knobRep" type="range" min="1" max="1.5" step="0.01">
          </div>
          <div class="knob-row">
            <div class="knob-row-top"><span>Max Reply Length</span><output>{{ knobLen }} tok</output></div>
            <input v-model.number="knobLen" type="range" min="30" max="360" step="10">
          </div>
          <button type="button" class="nerd-reset-btn" @click="resetNerdKnobs">Reset to Thinking Defaults</button>
        </div>

        <div class="pop-divider"></div>
        <button v-if="savedChats.length" type="button" class="drawer-danger-btn" @click="clearAllSavedChats">
          Clear Saved Chat History ({{ savedChats.length }})
        </button>
      </template>
    </div>

    <!-- MAIN CONTENT AREA (Pure Black + Soft Emerald Radial Glow) -->
    <div class="main-area">
      <!-- Top-Right Controls: Permissions Menu + Circular Gradient Exit Button -->
      <div class="top-right-controls" @click.stop>
        <div class="perm-anchor">
          <button
            type="button"
            class="perm-btn"
            :class="{ open: showPermissionsMenu, private: permPrivacy }"
            aria-haspopup="true"
            :aria-expanded="showPermissionsMenu"
            title="Chat Permissions"
            @click="togglePermissionsMenu"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              <path d="m9 12 2 2 4-4"/>
            </svg>
            <span class="perm-label">Permissions</span>
            <span v-if="permPrivacy" class="perm-priv-dot" title="Privacy Mode active"></span>
          </button>

          <div v-if="showPermissionsMenu" class="perm-popover" role="menu" aria-label="Chat Permissions">
            <div class="perm-head">
              <div>
                <strong>Chat Permissions</strong>
                <small>{{ enabledPermCount }} active • Applies to this chat</small>
              </div>
              <span v-if="permPrivacy" class="perm-pill-private">Private</span>
            </div>

            <div class="perm-list">
              <button
                type="button"
                class="perm-item"
                :class="{ checked: knobRag }"
                role="menuitemcheckbox"
                :aria-checked="knobRag"
                @click="togglePermission('webSearch')"
              >
                <span class="perm-box" :class="{ checked: knobRag }" aria-hidden="true">
                  <svg v-if="knobRag" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong>Web Search &amp; Weather</strong>
                  <small>Search EN/DE/ES Wikipedia, DuckDuckGo &amp; live weather</small>
                </span>
              </button>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: knobPyTools }"
                role="menuitemcheckbox"
                :aria-checked="knobPyTools"
                @click="togglePermission('python')"
              >
                <span class="perm-box" :class="{ checked: knobPyTools }" aria-hidden="true">
                  <svg v-if="knobPyTools" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong>Python Sandbox (LemAI-Py)</strong>
                  <small>Run sandboxed local Python for math &amp; data tasks</small>
                </span>
              </button>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: permFiles }"
                role="menuitemcheckbox"
                :aria-checked="permFiles"
                @click="togglePermission('files')"
              >
                <span class="perm-box" :class="{ checked: permFiles }" aria-hidden="true">
                  <svg v-if="permFiles" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong>File &amp; PDF Reading</strong>
                  <small>Extract and analyze uploaded PDFs, docs &amp; code</small>
                </span>
              </button>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: permStudioTools }"
                role="menuitemcheckbox"
                :aria-checked="permStudioTools"
                @click="togglePermission('studioTools')"
              >
                <span class="perm-box" :class="{ checked: permStudioTools }" aria-hidden="true">
                  <svg v-if="permStudioTools" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong>Canvas, Quiz &amp; Writer Tools</strong>
                  <small>Allow interactive webpages, quizzes &amp; documents</small>
                </span>
              </button>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: permPrivacy, 'is-privacy': permPrivacy }"
                role="menuitemcheckbox"
                :aria-checked="permPrivacy"
                @click="togglePermission('privacy')"
              >
                <span class="perm-box privacy" :class="{ checked: permPrivacy }" aria-hidden="true">
                  <svg v-if="permPrivacy" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong>Privacy Mode (No History)</strong>
                  <small>Keep this chat ephemeral; never save locally</small>
                </span>
              </button>

              <div class="perm-sep"><span>Cloud Integrations</span></div>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: permGDriveRead }"
                role="menuitemcheckbox"
                :aria-checked="permGDriveRead"
                @click="togglePermission('gdriveRead')"
              >
                <span class="perm-box cloud" :class="{ checked: permGDriveRead }" aria-hidden="true">
                  <svg v-if="permGDriveRead" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong><img :src="gdriveLogo" alt="" class="gdrive-svg-ico sm" /> Google Drive — Read</strong>
                  <small>Allow reading files from your connected Drive</small>
                </span>
              </button>

              <button
                type="button"
                class="perm-item"
                :class="{ checked: permGDriveWrite }"
                role="menuitemcheckbox"
                :aria-checked="permGDriveWrite"
                @click="togglePermission('gdriveWrite')"
              >
                <span class="perm-box cloud" :class="{ checked: permGDriveWrite }" aria-hidden="true">
                  <svg v-if="permGDriveWrite" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </span>
                <span class="perm-copy">
                  <strong><img :src="gdriveLogo" alt="" class="gdrive-svg-ico sm" /> Google Drive — Write</strong>
                  <small>Allow saving docs &amp; exports to Drive (enables Read)</small>
                </span>
              </button>

              <!-- Live Google Drive Connection Card -->
              <div class="gdrive-card" :class="{ connected: driveConnected }">
                <div v-if="driveConnected" class="gdrive-connected-row">
                  <div class="gdrive-acct">
                    <img :src="gdriveLogo" alt="Google Drive" class="gdrive-svg-ico md" />
                    <div>
                      <strong>{{ driveSession.email }}</strong>
                      <small>{{ driveHasWrite ? 'Read & Write authorized' : 'Read-only authorized' }}</small>
                    </div>
                  </div>
                  <div class="gdrive-acct-btns">
                    <button type="button" class="gdrive-mini-btn primary" @click="openDrivePicker">Browse</button>
                    <button v-if="permGDriveWrite && !driveHasWrite" type="button" class="gdrive-mini-btn" :disabled="driveConnecting" @click="connectDriveAction(true)">Grant Write</button>
                    <button type="button" class="gdrive-mini-btn danger" @click="disconnectDriveAction">Disconnect</button>
                  </div>
                </div>
                <div v-else class="gdrive-connect-col">
                  <button
                    type="button"
                    class="gdrive-connect-btn"
                    :disabled="driveConnecting"
                    @click="connectDriveAction(permGDriveWrite)"
                  >
                    <span class="gdrive-icon-badge" aria-hidden="true">
                      <img :src="gdriveLogo" alt="" class="gdrive-svg-ico btn" />
                    </span>
                    <span>{{ driveConnecting ? 'Connecting to Google...' : 'Connect Google Drive' }}</span>
                  </button>
                  <button type="button" class="gdrive-cfg-link" @click="showDriveClientConfig = !showDriveClientConfig">
                    {{ showDriveClientConfig ? 'Hide OAuth Client ID' : (customGoogleClientId ? 'Custom OAuth Client ID active' : 'Optional: Custom OAuth Client ID') }}
                  </button>
                  <div v-if="showDriveClientConfig" class="gdrive-cfg-box">
                    <input
                      v-model="customGoogleClientId"
                      type="text"
                      class="gdrive-cfg-input"
                      placeholder="xxxx.apps.googleusercontent.com"
                    />
                    <button type="button" class="gdrive-mini-btn primary" @click="saveGoogleClientIdSetting">Save</button>
                  </div>
                </div>
                <div v-if="driveError" class="gdrive-err-box">{{ driveError }}</div>
              </div>
            </div>

            <div class="perm-foot">
              <button type="button" class="perm-foot-btn" @click="applyPermissionPreset('default')">Reset Defaults</button>
              <button type="button" class="perm-foot-btn private" @click="applyPermissionPreset('private')">Strict Private</button>
            </div>
          </div>
        </div>

        <RouterLink to="/" class="exit-btn" title="Exit to LemHand">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7"/>
            <path d="M11 3v18" opacity="0.35"/>
            <path d="M15 12h7"/>
            <polyline points="18.5 8.5 22 12 18.5 15.5"/>
          </svg>
        </RouterLink>
      </div>

      <!-- Discreet Floating Model Load Pill -->
      <div v-if="loadVisible" class="load-pill" :class="{ error: loadError }" role="status" aria-live="polite">
        <span>{{ loadText }}</span>
        <div v-if="!loadError" class="progress-track">
          <div class="progress-fill" :style="{ width: loadPct + '%' }"></div>
        </div>
      </div>

      <!-- Split Workspace: Chat Pane + Right Studio Pane (Canvas or Writer) -->
      <div class="workspace-grid">
        <div class="app-shell">
          <!-- Clean Centered Hero on Landing (matches mockup) -->
          <section v-if="isLanding" class="landing-hero">
            <h1>What will we do today?</h1>
          </section>

          <!-- Scrollable Chat Stream -->
          <main v-else ref="stageRef" class="chat-stage">
            <div class="chat-column" aria-live="polite">
              <div v-for="msg in messages" :key="msg.id" class="msg-row" :class="msg.role">
                <div v-if="msg.role === 'assistant'" class="avatar" aria-hidden="true">
                  <img :src="lemaiLogo" alt="LemAI" class="avatar-logo" />
                </div>

                <div class="bubble-stack">
                  <div v-if="msg.directTool" class="tool-badge">
                    <span class="tool-badge-tag">{{ msg.directTool.tool }}</span>
                    <span>{{ msg.directTool.badge }}</span>
                  </div>

                  <details v-if="msg.pyCode" class="rag-details">
                    <summary>Created Python Tool (LemAI-Py)</summary>
                    <pre class="py-code">{{ msg.pyCode }}</pre>
                  </details>

                  <details v-if="msg.ragInfo" class="rag-details">
                    <summary>{{ msg.ragInfo.source }}</summary>
                    <p>{{ msg.ragInfo.summary }}</p>
                    <div v-if="msg.ragInfo.sources && msg.ragInfo.sources.length" class="web-sources">
                      <a
                        v-for="(src, si) in msg.ragInfo.sources"
                        :key="si"
                        :href="safeHref(src.url)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="web-src-link"
                      >
                        ↗ {{ src.title }}
                      </a>
                    </div>
                  </details>

                  <!-- Collapsible Thought Process (<think>) Dropdown -->
                  <details
                    v-if="msg.role === 'assistant' && getMsgParts(msg).hasThink"
                    class="think-details"
                    :open="getMsgParts(msg).isThinking && msg.streaming"
                  >
                    <summary class="think-summary">
                      <svg class="think-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z"/>
                        <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z"/>
                      </svg>
                      <span v-if="getMsgParts(msg).isThinking && msg.streaming" class="think-pulse">Thinking...</span>
                      <span v-else>Thought process</span>
                      <span class="think-chev">▾</span>
                    </summary>
                    <div class="think-body">{{ getMsgParts(msg).thought || 'Thinking...' }}</div>
                  </details>

                  <div class="bubble" :class="{ streaming: msg.streaming }">
                    {{ msg.role === 'assistant' && getMsgParts(msg).hasThink ? (getMsgParts(msg).answer || (getMsgParts(msg).isThinking ? 'Thinking...' : '')) : msg.text }}
                  </div>

                  <div v-if="msg.driveFiles && msg.driveFiles.length" class="drive-chat-files">
                    <button
                      v-for="df in msg.driveFiles"
                      :key="df.id"
                      type="button"
                      class="drive-chat-chip"
                      :title="msg.driveTask ? ('Select ' + df.name) : ('Attach ' + df.name)"
                      @click="selectDriveChip(msg, df)"
                    >
                      <span class="drive-chip-badge" :class="'b-' + (df.badge || 'drive').toLowerCase()">{{ df.badge }}</span>
                      <span class="drive-chip-name">{{ df.name }}</span>
                      <span class="drive-chip-plus">{{ msg.driveTask ? 'Select →' : '+ Attach' }}</span>
                    </button>
                  </div>

                  <div v-if="msg.driveSavedUrl" class="drive-saved-bar">
                    <a :href="safeHref(msg.driveSavedUrl)" target="_blank" rel="noopener noreferrer" class="drive-open-link">
                      ↗ Open "{{ msg.driveSavedName || 'File' }}" in Google Drive
                    </a>
                  </div>

                  <div v-if="msg.driveAction" class="drive-action-bar">
                    <button
                      v-if="msg.driveAction === 'connect-read'"
                      type="button"
                      class="drive-inline-btn"
                      :disabled="driveConnecting"
                      @click="connectDriveAction(false)"
                    >
                      {{ driveConnecting ? 'Connecting...' : 'Connect Google Drive (Read)' }}
                    </button>
                    <button
                      v-else-if="msg.driveAction === 'connect-write'"
                      type="button"
                      class="drive-inline-btn"
                      :disabled="driveConnecting"
                      @click="connectDriveAction(true)"
                    >
                      {{ driveConnecting ? 'Connecting...' : 'Connect Google Drive (Read & Write)' }}
                    </button>
                    <button
                      v-else-if="msg.driveAction === 'browse'"
                      type="button"
                      class="drive-inline-btn"
                      @click="openDrivePicker"
                    >
                      Browse Google Drive
                    </button>
                  </div>

                  <div v-if="msg.role === 'assistant'" class="msg-meta">
                    <span>{{ msg.meta }}</span>
                    <button v-if="msg.studioLink" type="button" class="copy-btn" @click="studioMode = msg.studioLink">
                      Open {{ msg.studioLink === 'canvas' ? 'Canvas' : (msg.studioLink === 'quiz' ? 'Quiz' : 'Writer') }}
                    </button>
                    <button
                      v-if="permGDriveWrite && !msg.streaming && msg.text"
                      type="button"
                      class="copy-btn"
                      :disabled="driveSaving"
                      @click="saveMessageToDrive(msg)"
                    >
                      {{ msg.driveSavedUrl ? 'Saved to Drive ✓' : 'Save to Drive' }}
                    </button>
                    <button type="button" class="copy-btn" @click="copyMessage(msg)">
                      {{ msg.copied ? 'Copied!' : 'Copy' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </main>

          <!-- Bottom-Docked Glowing Pill Composer (matches mockup) -->
          <footer class="composer-dock">
            <div class="composer-wrap" @click.stop>
              <!-- Slash Command Autocomplete Menu -->
              <div v-if="filteredSlash.length > 0" class="slash-popover">
                <div class="pop-section-title">LemAI Tools &amp; Commands</div>
                <button
                  v-for="(item, i) in filteredSlash"
                  :key="item.cmd"
                  type="button"
                  class="slash-opt"
                  :class="{ selected: i === slashIdx }"
                  @mouseenter="slashIdx = i"
                  @click="selectSlashCommand(item)"
                >
                  <span class="slash-cmd">{{ item.cmd }}</span>
                  <span class="slash-info">
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.desc }}</small>
                  </span>
                  <span class="slash-badge">{{ item.badge }}</span>
                </button>
              </div>

              <!-- Hidden File Inputs for '+' Upload Menu -->
              <input ref="fileInputRef" type="file" multiple class="sr-file-input" @change="onFileSelected($event, 'file')" />
              <input ref="codeInputRef" type="file" multiple accept=".js,.ts,.jsx,.tsx,.vue,.py,.html,.css,.scss,.json,.c,.cpp,.h,.java,.cs,.go,.rs,.rb,.php,.sql,.sh,.yaml,.yml,.xml,.md" class="sr-file-input" @change="onFileSelected($event, 'code')" />
              <input ref="pdfInputRef" type="file" multiple accept=".pdf,application/pdf" class="sr-file-input" @change="onFileSelected($event, 'pdf')" />

              <!-- '+' Upload & Tools Menu (Files, Code, PDFs + Quick Tools) -->
              <div v-if="showPlusMenu" class="upload-popover">
                <div class="pop-section-title">Upload to LemAI</div>
                <button type="button" class="upload-opt" @click="triggerUpload('file')">
                  <span class="upload-ico">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                  </span>
                  <span class="upload-info">
                    <strong>Upload Files</strong>
                    <small>Text, docs, CSV, JSON, images</small>
                  </span>
                </button>
                <button type="button" class="upload-opt" @click="triggerUpload('code')">
                  <span class="upload-ico code">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
                  </span>
                  <span class="upload-info">
                    <strong>Upload Code</strong>
                    <small>JS, Python, HTML, CSS, Vue, C++</small>
                  </span>
                </button>
                <button type="button" class="upload-opt" @click="triggerUpload('pdf')">
                  <span class="upload-ico pdf">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
                  </span>
                  <span class="upload-info">
                    <strong>Upload PDF</strong>
                    <small>Extract &amp; analyze PDF text locally</small>
                  </span>
                </button>
                <button type="button" class="upload-opt" @click="openDrivePicker">
                  <span class="upload-ico drive">
                    <img :src="gdriveLogo" alt="Google Drive" class="gdrive-svg-ico menu" />
                  </span>
                  <span class="upload-info">
                    <strong>Import from Google Drive</strong>
                    <small>{{ driveConnected ? driveSession.email : 'Docs, Sheets, Slides, PDFs & files' }}</small>
                  </span>
                </button>

                <div class="pop-divider"></div>
                <div class="pop-section-title">Tools</div>
                <div class="tool-quick-grid tool-three-col">
                  <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'canvas' }" @click="activateToolMode('canvas')">
                    <strong>Canvas</strong>
                    <small>Webpages</small>
                  </button>
                  <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'quiz' }" @click="activateToolMode('quiz')">
                    <strong>Quiz</strong>
                    <small>Study</small>
                  </button>
                  <button type="button" class="tool-quick-btn" :class="{ active: activeMode === 'python' }" @click="activateToolMode('python')">
                    <strong>Python</strong>
                    <small>Math/Code</small>
                  </button>
                </div>
              </div>

              <!-- Compact Model & Legacy Models Popover -->
              <div v-if="showModels" class="model-popover">
                <button
                  v-for="m in currentModels"
                  :key="m.id"
                  type="button"
                  class="model-opt"
                  :class="{ selected: activeModel.id === m.id }"
                  @click="selectModel(m)"
                >
                  <span class="model-opt-check">{{ activeModel.id === m.id ? '✓' : '' }}</span>
                  <span class="model-opt-info">
                    <strong>{{ m.name }}</strong>
                    <small>{{ m.subtitle }}</small>
                  </span>
                </button>

                <!-- User-added Local & Qwen Models -->
                <template v-if="customModels.length">
                  <div class="pop-divider"></div>
                  <div class="model-section-label">My Local Models</div>
                  <div
                    v-for="m in customModels"
                    :key="m.id"
                    class="custom-model-row"
                    :class="{ selected: activeModel.id === m.id }"
                  >
                    <button
                      type="button"
                      class="model-opt custom-model-btn"
                      :class="{ selected: activeModel.id === m.id }"
                      @click="selectModel(m)"
                    >
                      <span class="model-opt-check">{{ activeModel.id === m.id ? '✓' : '' }}</span>
                      <span class="model-opt-info">
                        <span class="model-opt-title-row">
                          <strong>{{ m.name }}</strong>
                          <span class="model-opt-tag">{{ m.provider === 'hf-browser' ? 'WebGPU' : 'Local' }}</span>
                        </span>
                        <small>{{ m.subtitle }}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      class="model-opt-del"
                      title="Remove model"
                      @click.stop="removeCustomModel(m)"
                    >×</button>
                  </div>
                </template>

                <!-- Add Model Button -->
                <div class="pop-divider"></div>
                <button
                  type="button"
                  class="add-model-btn"
                  @click.stop="openAddModelModal('browser')"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                  <span>Add model</span>
                  <small>Qwen, Ollama &amp; local AI</small>
                </button>

                <!-- Collapsible Legacy Models (shown only if legacy entries exist) -->
                <template v-if="legacyModels.length">
                  <div class="pop-divider"></div>
                  <button type="button" class="legacy-toggle" @click="showLegacyModels = !showLegacyModels">
                    <span>Legacy Models (LemAI 1.0)</span>
                    <span>{{ showLegacyModels ? '▾' : '▸' }}</span>
                  </button>
                  <div v-if="showLegacyModels" class="legacy-list">
                    <button
                      v-for="m in legacyModels"
                      :key="m.id"
                      type="button"
                      class="model-opt"
                      :class="{ selected: activeModel.id === m.id }"
                      @click="selectModel(m)"
                    >
                      <span class="model-opt-check">{{ activeModel.id === m.id ? '✓' : '' }}</span>
                      <span class="model-opt-info">
                        <strong>{{ m.name }}</strong>
                        <small>{{ m.subtitle }}</small>
                      </span>
                    </button>
                  </div>
                </template>

                <div class="pop-divider"></div>
                <div class="pop-thinking-row">
                  <span>Thinking</span>
                  <div class="think-pills" role="group" aria-label="Thinking level">
                    <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'low' }" @click="setThinking('low')">Low</button>
                    <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'medium' }" @click="setThinking('medium')">Med</button>
                    <button type="button" class="think-pill" :class="{ active: thinkingLevel === 'high' }" @click="setThinking('high')">High</button>
                  </div>
                </div>
              </div>

              <!-- Attached File / Code / PDF Chips -->
              <div v-if="attachments.length" class="attachment-strip">
                <div v-for="att in attachments" :key="att.id" class="attachment-chip">
                  <span class="att-badge" :class="'att-' + att.badge.toLowerCase()">{{ att.badge }}</span>
                  <span class="att-name">{{ att.name }}</span>
                  <span class="att-size">{{ att.sizeLabel }}</span>
                  <button type="button" class="att-x" title="Remove attachment" @click="removeAttachment(att.id)">×</button>
                </div>
              </div>

              <!-- Clear Model Loading / Error Status Banner above Composer -->
              <div v-if="isModelLoading && !activeMode" class="composer-status-banner loading" role="status" aria-live="polite">
                <span class="csb-spinner" aria-hidden="true"></span>
                <div class="csb-copy">
                  <strong>Loading {{ activeModel.name }} ({{ loadPct }}%)</strong>
                  <small>Please wait — chat will unlock as soon as the model is ready.</small>
                </div>
                <div class="csb-bar">
                  <div class="csb-bar-fill" :style="{ width: loadPct + '%' }"></div>
                </div>
              </div>
              <div v-else-if="loadError && !modelReady && !activeMode" class="composer-status-banner error" role="alert">
                <div class="csb-copy">
                  <strong>{{ activeModel.name }} couldn't load</strong>
                  <small>Retry loading or switch to another model to start chatting.</small>
                </div>
                <div class="csb-actions">
                  <button type="button" class="csb-btn" @click.stop="retryModelLoad()">Try Again</button>
                  <button type="button" class="csb-btn primary" @click.stop="chooseDifferentModelFromError()">Choose Model</button>
                </div>
              </div>

              <!-- Pill Composer (switches to 2-row rounded card when multiline!) -->
              <div class="composer-pill" :class="{ 'is-multiline': isComposerMultiline, 'is-loading-locked': (isModelLoading || (loadError && !modelReady)) && !activeMode }">
                <button
                  type="button"
                  class="plus-btn"
                  :class="{ active: showPlusMenu }"
                  title="Upload Files, Code, PDFs & Tools (Canvas, Quiz, Python)"
                  @click="togglePlusMenu"
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
                    <line x1="12" y1="4.5" x2="12" y2="19.5"></line>
                    <line x1="4.5" y1="12" x2="19.5" y2="12"></line>
                  </svg>
                </button>

                <!-- Active Mode Pill (Canvas / Quiz / Writer / Python) -->
                <span v-if="activeMode" class="mode-pill" :class="'mode-' + activeMode">
                  <span>{{ activeMode === 'canvas' ? 'Canvas' : (activeMode === 'quiz' ? 'Quiz' : (activeMode === 'writer' ? 'Writer' : 'Python')) }}</span>
                  <button type="button" class="mode-pill-x" title="Exit tool mode" @click="clearMode">×</button>
                </span>

                <textarea
                  ref="inputRef"
                  v-model="inputText"
                  class="composer-input"
                  rows="1"
                  :disabled="(isModelLoading || (loadError && !modelReady)) && !activeMode"
                  :placeholder="placeholderText"
                  @input="autoGrow"
                  @keydown="handleKeydown"
                ></textarea>

                <button
                  type="button"
                  class="model-trigger"
                  :class="{ active: showModels }"
                  @click="toggleModelsMenu"
                >
                  <span>{{ activeModelShortName }}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="6 9 12 15 18 9"></polyline>
                  </svg>
                </button>

                <button
                  type="button"
                  class="send-btn"
                  :class="{ 'stop-mode': generating }"
                  :disabled="!modelReady && !activeMode && !generating"
                  :title="generating ? 'Stop generating' : 'Send message'"
                  @click="sendMessage()"
                >
                  <svg v-if="generating" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="5" y="5" width="14" height="14" rx="2"/>
                  </svg>
                  <svg v-else width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="12" y1="19" x2="12" y2="5"></line>
                    <polyline points="5.5 11.5 12 5 18.5 11.5"></polyline>
                  </svg>
                </button>
              </div>

              <div class="composer-foot">LemAI is AI and can make mistakes.</div>
            </div>
          </footer>
        </div>

        <!-- RIGHT SPLIT-SCREEN STUDIO PANE: LEMAI CANVAS -->
      <aside v-if="studioMode === 'canvas'" class="studio-pane">
        <div class="studio-head">
          <div class="studio-title-row">
            <span class="studio-badge canvas">LemAI Canvas</span>
            <span v-if="canvasLang && canvasLang !== 'html'" class="am-badge">{{ canvasLangLabel }}</span>
            <strong class="studio-doc-title">{{ canvasTitle }}</strong>
          </div>
          <div class="studio-actions">
            <div v-if="canvasPreviewable" class="seg-tabs">
              <button type="button" class="seg-tab" :class="{ active: canvasTab === 'preview' }" @click="canvasTab = 'preview'">Preview</button>
              <button type="button" class="seg-tab" :class="{ active: canvasTab === 'code' }" @click="canvasTab = 'code'">Code</button>
            </div>
            <button type="button" class="studio-btn" @click="copyCanvasCode">{{ canvasCopied ? 'Copied!' : 'Copy' }}</button>
            <button type="button" class="studio-btn" @click="downloadCanvasHtml">Download</button>
            <button type="button" class="studio-btn" :disabled="driveSaving || !canvasHtml" @click="saveCanvasToDrive">Save to Drive</button>
            <button v-if="canvasPreviewable" type="button" class="studio-btn" @click="openCanvasTab">Open</button>
            <button type="button" class="studio-btn close" title="Close Canvas" @click="studioMode = null">×</button>
          </div>
        </div>

        <div class="studio-body">
          <iframe
            v-if="canvasPreviewable && canvasTab === 'preview'"
            class="canvas-iframe"
            :srcdoc="canvasHtml || '<body style=&quot;margin:0;height:100vh;display:grid;place-items:center;font-family:system-ui;background:#0e100f;color:#93a39a;&quot;><p>Describe a webpage in chat to render it live here.</p></body>'"
            sandbox="allow-scripts allow-forms allow-modals"
            title="LemAI Canvas Live Preview"
          ></iframe>
          <textarea
            v-else
            v-model="canvasHtml"
            class="canvas-code-editor"
            spellcheck="false"
            placeholder="Generated code will appear here — you can edit it directly!"
          ></textarea>
        </div>
      </aside>

      <!-- RIGHT SPLIT-SCREEN STUDIO PANE: LEMAI WRITER + RUBRIC -->
      <aside v-if="studioMode === 'writer'" class="studio-pane">
        <div class="studio-head">
          <div class="studio-title-row">
            <span class="studio-badge writer">LemAI Writer</span>
            <select v-model="writerFormat" class="studio-select" title="Format">
              <option>Essay</option>
              <option>Report</option>
              <option>Story</option>
              <option>Email</option>
              <option>Summary</option>
            </select>
            <select v-model="writerTone" class="studio-select" title="Tone">
              <option>Academic</option>
              <option>Persuasive</option>
              <option>Professional</option>
              <option>Creative</option>
            </select>
            <select v-model="writerLength" class="studio-select" title="Length">
              <option>Short</option>
              <option>Medium</option>
              <option>Long</option>
            </select>
          </div>
          <div class="studio-actions">
            <button type="button" class="studio-btn" :class="{ active: showRubricDrawer }" @click="showRubricDrawer = !showRubricDrawer">
              Rubric
            </button>
            <button type="button" class="studio-btn" @click="copyWriterDoc">{{ writerCopied ? 'Copied!' : 'Copy' }}</button>
            <button type="button" class="studio-btn" @click="downloadWriterDoc">Download</button>
            <button type="button" class="studio-btn" :disabled="driveSaving || !writerDoc" @click="saveWriterToDrive">Save to Drive</button>
            <button type="button" class="studio-btn close" title="Close Writer" @click="studioMode = null">×</button>
          </div>
        </div>

        <!-- Collapsible Rubric Input + Live Checklist -->
        <div v-if="showRubricDrawer" class="rubric-drawer">
          <div class="rubric-col">
            <span class="rubric-label">Assignment Rubric (one requirement per line)</span>
            <textarea
              v-model="writerRubric"
              class="rubric-input"
              rows="3"
              placeholder="Paste rubric criteria here (e.g. Clear thesis statement, 3 supporting arguments, real-world examples, strong conclusion)..."
            ></textarea>
          </div>
          <div v-if="rubricChecklist.length" class="rubric-checks">
            <div v-for="(item, idx) in rubricChecklist" :key="idx" class="rubric-pill" :class="{ met: item.met }">
              <span>{{ item.met ? '✓' : '○' }}</span>
              <span>{{ item.text }}</span>
            </div>
          </div>
        </div>

        <div class="studio-body">
          <textarea
            v-model="writerDoc"
            class="writer-editor"
            placeholder="Your essay, story, report, or email will stream here. You can edit it freely anytime!"
          ></textarea>
        </div>

        <div class="studio-foot">
          <span>{{ writerWordCount }} words • {{ writerParaCount }} paragraphs</span>
          <span v-if="rubricChecklist.length">
            Rubric: {{ rubricChecklist.filter((r) => r.met).length }} / {{ rubricChecklist.length }} matched
          </span>
        </div>
      </aside>

      <!-- RIGHT SPLIT-SCREEN STUDIO PANE: LEMAI INTERACTIVE QUIZ -->
      <aside v-if="studioMode === 'quiz' && quizData" class="studio-pane">
        <div class="studio-head">
          <div class="studio-title-row">
            <span class="studio-badge quiz">LemAI Quiz</span>
            <strong class="studio-doc-title">{{ quizData.title }}</strong>
          </div>
          <div class="studio-actions quiz-head-actions">
            <select v-model="quizDifficulty" class="studio-select quiz-diff-select" title="Difficulty" @change="regenerateQuiz">
              <option>Easy</option>
              <option>Medium</option>
              <option>Hard</option>
            </select>
            <button type="button" class="studio-btn" @click="regenerateQuiz">New Quiz</button>
            <button type="button" class="studio-btn close" title="Close Quiz" @click="studioMode = null">×</button>
          </div>
        </div>

        <div class="quiz-progress-bar">
          <div class="quiz-progress-meta">
            <span>{{ quizData.subtitle }}</span>
            <strong>Score: {{ quizCorrectCount }} / {{ quizData.questions.length }}</strong>
          </div>
          <div class="quiz-track">
            <div
              class="quiz-fill"
              :style="{ width: Math.round((quizAnsweredCount / Math.max(1, quizData.questions.length)) * 100) + '%' }"
            ></div>
          </div>
        </div>

        <div class="studio-body quiz-scroll">
          <div v-if="quizComplete" class="quiz-summary-card">
            <div class="quiz-summary-score">{{ quizPct }}%</div>
            <div class="quiz-summary-info">
              <strong>
                {{ quizPct >= 85 ? 'Awesome work!' : (quizPct >= 60 ? 'Solid progress!' : 'Keep practicing!') }}
              </strong>
              <span>You got {{ quizCorrectCount }} out of {{ quizData.questions.length }} correct.</span>
            </div>
            <div class="quiz-summary-btns">
              <button type="button" class="studio-btn" @click="restartQuiz">Retry</button>
              <button type="button" class="studio-btn active" @click="regenerateQuiz">New Questions</button>
            </div>
          </div>

          <article v-for="(q, qi) in quizData.questions" :key="qi" class="quiz-card">
            <div class="quiz-q-head">
              <span class="quiz-q-num">Q{{ qi + 1 }}</span>
              <span v-if="q.tag" class="quiz-q-tag">{{ q.tag }}</span>
            </div>
            <p class="quiz-q-text">{{ q.question }}</p>
            <div class="quiz-choices">
              <button
                v-for="(choice, ci) in q.choices"
                :key="ci"
                type="button"
                class="quiz-choice"
                :class="{
                  answered: qi in quizAnswers,
                  correct: qi in quizAnswers && ci === q.answerIndex,
                  wrong: qi in quizAnswers && quizAnswers[qi] === ci && ci !== q.answerIndex,
                }"
                :disabled="qi in quizAnswers"
                @click="selectQuizAnswer(qi, ci)"
              >
                <span class="quiz-letter">{{ ['A', 'B', 'C', 'D'][ci] }}</span>
                <span class="quiz-choice-text">{{ choice }}</span>
                <span v-if="qi in quizAnswers && ci === q.answerIndex" class="quiz-mark">✓</span>
                <span v-else-if="qi in quizAnswers && quizAnswers[qi] === ci && ci !== q.answerIndex" class="quiz-mark">✗</span>
              </button>
            </div>
            <div v-if="qi in quizAnswers" class="quiz-explanation" :class="{ ok: quizAnswers[qi] === q.answerIndex }">
              <strong>{{ quizAnswers[qi] === q.answerIndex ? 'Correct!' : 'Explanation:' }}</strong>
              {{ q.explanation }}
            </div>
          </article>
        </div>

        <div class="studio-foot">
          <span>{{ quizData.sourceLabel }}</span>
          <span>{{ quizAnsweredCount }} / {{ quizData.questions.length }} answered</span>
        </div>
      </aside>
      </div>
    </div>

    <!-- Google Drive File Browser Modal -->
    <div v-if="showDrivePicker" class="drive-modal-backdrop" @click="showDrivePicker = false">
      <div class="drive-modal" role="dialog" aria-modal="true" aria-label="Import from Google Drive" @click.stop>
        <div class="drive-modal-head">
          <div class="drive-modal-title-wrap">
            <img :src="gdriveLogo" alt="Google Drive" class="gdrive-svg-ico lg" />
            <div>
              <strong>Import from Google Drive</strong>
              <small>{{ driveSession?.email || 'Connected Account' }} • Docs, Sheets, Slides, PDFs &amp; code</small>
            </div>
          </div>
          <button type="button" class="drive-modal-x" title="Close" @click="showDrivePicker = false">×</button>
        </div>

        <div class="drive-modal-search">
          <input
            v-model="driveSearchQuery"
            type="text"
            class="drive-search-input"
            placeholder="Search your Google Drive files..."
            @keydown.enter.prevent="refreshDriveFiles()"
          />
          <button type="button" class="drive-search-btn" :disabled="driveLoadingFiles" @click="refreshDriveFiles()">
            {{ driveLoadingFiles ? 'Searching...' : 'Search' }}
          </button>
        </div>

        <div v-if="driveError" class="gdrive-err-box drive-modal-err">{{ driveError }}</div>

        <div class="drive-modal-list">
          <div v-if="driveLoadingFiles" class="drive-empty">Loading files from your Google Drive...</div>
          <div v-else-if="!driveFiles.length" class="drive-empty">No matching files found in your Google Drive.</div>
          <button
            v-for="f in driveFiles"
            :key="f.id"
            type="button"
            class="drive-file-row"
            :disabled="!f.readable || driveAttachingId === f.id"
            @click="attachDriveFile(f)"
          >
            <span class="drive-chip-badge" :class="'b-' + f.badge.toLowerCase()">{{ f.badge }}</span>
            <span class="drive-file-meta">
              <strong>{{ f.name }}</strong>
              <small>{{ f.kindLabel }}{{ f.modifiedTime ? ' • ' + f.modifiedTime.slice(0, 10) : '' }}</small>
            </span>
            <span class="drive-file-act">
              {{ driveAttachingId === f.id ? 'Reading...' : (f.readable ? 'Attach' : 'Unsupported') }}
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- Add Local / Qwen Model Modal -->
    <div v-if="showAddModelModal" class="drive-modal-backdrop" @click="showAddModelModal = false">
      <div class="drive-modal add-model-modal" role="dialog" aria-modal="true" aria-label="Add AI Model" @click.stop>
        <div class="drive-modal-head">
          <div class="drive-modal-title-wrap">
            <div class="am-head-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5z"></path>
                <path d="M2 17l10 5 10-5"></path>
                <path d="M2 12l10 5 10-5"></path>
              </svg>
            </div>
            <div>
              <strong>Add AI Model</strong>
              <small>Run Qwen &amp; open models locally in-browser or via Ollama / LM Studio</small>
            </div>
          </div>
          <button type="button" class="drive-modal-x" title="Close" @click="showAddModelModal = false">×</button>
        </div>

        <!-- Tabs: In-Browser vs Local Server -->
        <div class="am-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="am-tab"
            :class="{ active: addModelTab === 'browser' }"
            @click="addModelTab = 'browser'"
          >
            In-Browser (WebGPU)
          </button>
          <button
            type="button"
            role="tab"
            class="am-tab"
            :class="{ active: addModelTab === 'server' }"
            @click="addModelTab = 'server'"
          >
            Local Server (Ollama / LM Studio)
          </button>
        </div>

        <!-- TAB 1: In-Browser Hugging Face WebGPU / WASM Models -->
        <div v-if="addModelTab === 'browser'" class="am-body">
          <div class="am-section-note">
            Runs 100% locally in your browser with WebGPU (or WASM CPU fallback). Cached automatically after first download.
          </div>

          <div class="am-preset-list">
            <div v-for="preset in BROWSER_MODEL_PRESETS" :key="preset.repoId" class="am-preset-row">
              <div class="am-preset-meta">
                <div class="am-preset-title-row">
                  <strong>{{ preset.name }}</strong>
                  <span class="am-badge">{{ preset.tag }}</span>
                  <span class="am-size">{{ preset.sizeLabel }}</span>
                  <span v-if="deviceProfile" class="wm-pill fit" :class="getFit(preset, true).level" :title="getFit(preset, true).note">{{ getFit(preset, true).label }}</span>
                </div>
                <small>{{ preset.subtitle }}</small>
              </div>
              <button
                type="button"
                class="am-add-btn"
                :class="{ added: isBrowserPresetAdded(preset) }"
                @click="addBrowserPreset(preset)"
              >
                {{ isBrowserPresetAdded(preset) ? 'Use' : '+ Add' }}
              </button>
            </div>
          </div>

          <div class="am-divider"></div>

          <button
            type="button"
            class="am-expand-btn"
            @click="showCustomHfForm = !showCustomHfForm"
          >
            <span>Add custom Hugging Face ONNX model</span>
            <span>{{ showCustomHfForm ? '▾' : '▸' }}</span>
          </button>

          <div v-if="showCustomHfForm" class="am-form">
            <label class="am-field">
              <span>Hugging Face Repo ID</span>
              <input
                v-model="customHfRepo"
                type="text"
                class="drive-search-input"
                placeholder="e.g. onnx-community/Qwen2.5-Coder-0.5B-Instruct"
                @keydown.enter.prevent="addCustomHfModel()"
              />
            </label>
            <div class="am-field-row">
              <label class="am-field">
                <span>Display Name (optional)</span>
                <input
                  v-model="customHfName"
                  type="text"
                  class="drive-search-input"
                  placeholder="e.g. Qwen 2.5 Coder 0.5B"
                  @keydown.enter.prevent="addCustomHfModel()"
                />
              </label>
              <label class="am-field am-field-sm">
                <span>Quantization</span>
                <select v-model="customHfDtype" class="drive-search-input am-select">
                  <option value="q4">q4 (smallest)</option>
                  <option value="q4f16">q4f16 (WebGPU)</option>
                  <option value="q8">q8 (higher quality)</option>
                  <option value="fp16">fp16</option>
                </select>
              </label>
            </div>
            <div v-if="customHfError" class="gdrive-err-box">{{ customHfError }}</div>
            <div class="am-form-actions">
              <button type="button" class="drive-search-btn am-submit-btn" @click="addCustomHfModel()">
                Add &amp; Load Model
              </button>
            </div>
          </div>
        </div>

        <!-- TAB 2: Local AI Server (Ollama / LM Studio / llama.cpp / OpenAI-compatible) -->
        <div v-else class="am-body">
          <div class="am-server-pills">
            <button
              v-for="sp in LOCAL_SERVER_PRESETS"
              :key="sp.id"
              type="button"
              class="am-server-pill"
              :class="{ active: serverPresetId === sp.id }"
              @click="selectServerPreset(sp)"
            >
              {{ sp.label }}
            </button>
          </div>

          <div class="am-form">
            <label class="am-field">
              <span>Local Server URL</span>
              <div class="am-url-row">
                <input
                  v-model="serverBaseUrl"
                  type="text"
                  class="drive-search-input"
                  placeholder="http://localhost:11434"
                  @keydown.enter.prevent="scanLocalServer()"
                />
                <button
                  type="button"
                  class="drive-search-btn am-scan-btn"
                  :disabled="serverScanning"
                  @click="scanLocalServer()"
                >
                  {{ serverScanning ? 'Scanning...' : 'Scan Models' }}
                </button>
              </div>
            </label>

            <div class="am-hint">
              {{ LOCAL_SERVER_PRESETS.find((p) => p.id === serverPresetId)?.hint }}
            </div>

            <div v-if="serverScanError" class="gdrive-err-box">{{ serverScanError }}</div>

            <!-- Discovered Models List -->
            <div v-if="discoveredServerModels.length" class="am-preset-list">
              <div class="am-found-label">Found {{ discoveredServerModels.length }} local model{{ discoveredServerModels.length === 1 ? '' : 's' }}:</div>
              <div v-for="item in discoveredServerModels" :key="item.modelId" class="am-preset-row">
                <div class="am-preset-meta">
                  <div class="am-preset-title-row">
                    <strong>{{ item.name }}</strong>
                    <span v-if="item.sizeLabel" class="am-size">{{ item.sizeLabel }}</span>
                  </div>
                  <small>{{ serverBaseUrl }}</small>
                </div>
                <button
                  type="button"
                  class="am-add-btn"
                  :class="{ added: isServerModelAdded(item.modelId) }"
                  @click="addDiscoveredServerModel(item)"
                >
                  {{ isServerModelAdded(item.modelId) ? 'Use' : '+ Add' }}
                </button>
              </div>
            </div>

            <div class="am-divider"></div>

            <div class="am-field-row">
              <label class="am-field">
                <span>Model ID (manual)</span>
                <input
                  v-model="serverModelId"
                  type="text"
                  class="drive-search-input"
                  :placeholder="LOCAL_SERVER_PRESETS.find((p) => p.id === serverPresetId)?.placeholderModel || 'qwen2.5:7b'"
                  @keydown.enter.prevent="addManualServerModel()"
                />
              </label>
              <label class="am-field">
                <span>Display Name (optional)</span>
                <input
                  v-model="serverDisplayName"
                  type="text"
                  class="drive-search-input"
                  placeholder="e.g. Qwen 2.5 7B Local"
                  @keydown.enter.prevent="addManualServerModel()"
                />
              </label>
            </div>

            <label class="am-field">
              <span>API Key (optional, if your endpoint requires auth)</span>
              <input
                v-model="serverApiKey"
                type="password"
                class="drive-search-input"
                placeholder="Leave blank for Ollama / LM Studio"
              />
            </label>

            <div class="am-form-actions">
              <button type="button" class="drive-search-btn am-submit-btn" @click="addManualServerModel()">
                Add Local Server Model
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Model Load Error Popup (Sad Laptop + Red X) -->
    <div v-if="modelErrorPopup" class="drive-modal-backdrop" @click="modelErrorPopup = null">
      <div class="drive-modal err-popup-modal" role="alertdialog" aria-modal="true" :aria-label="modelErrorPopup.title" @click.stop>
        <div class="err-popup-body">
          <div class="sad-laptop-wrap" aria-hidden="true">
            <svg width="136" height="92" viewBox="0 0 136 92" fill="none" xmlns="http://www.w3.org/2000/svg">
              <!-- Laptop Screen Frame -->
              <rect x="14" y="12" width="84" height="56" rx="8" fill="#181c20" stroke="#4b5563" stroke-width="2.5"/>
              <rect x="20" y="18" width="72" height="44" rx="4" fill="#0f1419"/>
              <!-- Sad Face on Screen -->
              <circle cx="44" cy="34" r="3.2" fill="#94a3b8"/>
              <circle cx="68" cy="34" r="3.2" fill="#94a3b8"/>
              <path d="M44 50 C49 43, 63 43, 68 50" stroke="#94a3b8" stroke-width="2.8" stroke-linecap="round" fill="none"/>
              <!-- Laptop Base -->
              <path d="M6 68 H106 L112 78 C113 80 111.5 82 109.5 82 H2.5 C0.5 82 -1 80 0 78 L6 68 Z" fill="#2b3138" stroke="#4b5563" stroke-width="2"/>
              <rect x="46" y="72" width="20" height="3.5" rx="1.75" fill="#4b5563"/>
              <!-- Red X Badge Next to Laptop -->
              <circle cx="110" cy="30" r="19" fill="#ef4444"/>
              <circle cx="110" cy="30" r="19" stroke="#fca5a5" stroke-opacity="0.35" stroke-width="3"/>
              <path d="M102 22 L118 38 M118 22 L102 38" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round"/>
            </svg>
          </div>

          <h2 class="err-popup-title">{{ modelErrorPopup.title }}</h2>
          <p class="err-popup-msg">{{ modelErrorPopup.message }}</p>

          <button
            v-if="modelErrorPopup.detail"
            type="button"
            class="err-detail-toggle"
            @click="showErrorDetail = !showErrorDetail"
          >
            {{ showErrorDetail ? 'Hide technical details ▴' : 'Show technical details ▾' }}
          </button>
          <div v-if="showErrorDetail && modelErrorPopup.detail" class="err-detail-box">
            {{ modelErrorPopup.detail }}
          </div>

          <div class="err-popup-actions">
            <button type="button" class="err-btn secondary" @click.stop="chooseDifferentModelFromError()">
              Choose Different Model
            </button>
            <button type="button" class="err-btn primary" @click.stop="retryModelLoad()">
              Try Again
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- First-Time Welcome Modal (Polished 2-Step Onboarding) -->
    <div v-if="showWelcomeModal" class="drive-modal-backdrop welcome-backdrop">
      <div class="drive-modal welcome-modal" role="dialog" aria-modal="true" aria-label="Welcome to LemAI" @click.stop>
        <!-- Ambient Hero Header -->
        <div class="welcome-hero">
          <div class="welcome-hero-glow" aria-hidden="true"></div>
          <div class="welcome-hero-top">
            <div class="welcome-logo-ring">
              <img :src="lemaiLogo" alt="LemAI" class="welcome-logo" />
            </div>
            <div class="welcome-hero-text">
              <span class="welcome-eyebrow">LemHand • Local-First AI</span>
              <h2>Welcome to LemAI</h2>
              <p>Private AI that runs directly on your device. Let's set up your workspace in two quick steps.</p>
            </div>
          </div>

          <!-- Interactive 2-Step Progress Pills -->
          <div class="welcome-stepper" role="tablist" aria-label="Setup steps">
            <button
              type="button"
              role="tab"
              class="ws-step"
              :class="{ active: welcomeStep === 1, done: welcomeStep > 1 }"
              @click="welcomeStep = 1"
            >
              <span class="ws-num">{{ welcomeStep > 1 ? '✓' : '1' }}</span>
              <span>Permissions</span>
            </button>
            <span class="ws-line" :class="{ filled: welcomeStep > 1 }" aria-hidden="true"></span>
            <button
              type="button"
              role="tab"
              class="ws-step"
              :class="{ active: welcomeStep === 2 }"
              @click="welcomeStep = 2"
            >
              <span class="ws-num">2</span>
              <span>Starting Model</span>
            </button>
          </div>
        </div>

        <div class="welcome-body">
          <!-- STEP 1: PERMISSIONS -->
          <div v-if="welcomeStep === 1" class="welcome-pane">
            <div class="welcome-sec-head">
              <div>
                <strong>Choose what LemAI can access</strong>
                <small class="welcome-sec-hint">Each recent chat saves its own permissions automatically.</small>
              </div>
              <div class="welcome-seg" role="group" aria-label="Permission presets">
                <button
                  type="button"
                  class="welcome-seg-btn"
                  :class="{ active: welcomePresetMode === 'default' }"
                  @click="applyPermissionPreset('default')"
                >
                  Balanced
                </button>
                <button
                  type="button"
                  class="welcome-seg-btn"
                  :class="{ active: welcomePresetMode === 'private' }"
                  @click="applyPermissionPreset('private')"
                >
                  Strict Private
                </button>
              </div>
            </div>

            <div class="welcome-perm-list">
              <button type="button" class="wp-row" :class="{ on: knobRag }" @click="togglePermission('webSearch')">
                <span class="wp-ico teal" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                </span>
                <span class="wp-copy">
                  <strong>Live Web Search</strong>
                  <small>Look up current facts, news, and weather when needed</small>
                </span>
                <span class="wp-switch" :class="{ on: knobRag }" aria-hidden="true"><span class="wp-knob"></span></span>
              </button>

              <button type="button" class="wp-row" :class="{ on: knobPyTools }" @click="togglePermission('python')">
                <span class="wp-ico cyan" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                </span>
                <span class="wp-copy">
                  <strong>Python Sandbox</strong>
                  <small>Execute local Pyodide code for exact math and data tasks</small>
                </span>
                <span class="wp-switch" :class="{ on: knobPyTools }" aria-hidden="true"><span class="wp-knob"></span></span>
              </button>

              <button type="button" class="wp-row" :class="{ on: permFiles }" @click="togglePermission('files')">
                <span class="wp-ico blue" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </span>
                <span class="wp-copy">
                  <strong>File Uploads</strong>
                  <small>Attach and analyze PDFs, Word docs, spreadsheets, and code</small>
                </span>
                <span class="wp-switch" :class="{ on: permFiles }" aria-hidden="true"><span class="wp-knob"></span></span>
              </button>

              <button type="button" class="wp-row" :class="{ on: permStudioTools }" @click="togglePermission('studioTools')">
                <span class="wp-ico violet" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
                </span>
                <span class="wp-copy">
                  <strong>Canvas, Quiz &amp; Writer</strong>
                  <small>Split-screen live code previews, study quizzes, and writing studio</small>
                </span>
                <span class="wp-switch" :class="{ on: permStudioTools }" aria-hidden="true"><span class="wp-knob"></span></span>
              </button>

              <button type="button" class="wp-row" :class="{ on: permPrivacy }" @click="togglePermission('privacy')">
                <span class="wp-ico amber" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                </span>
                <span class="wp-copy">
                  <strong>Private Mode</strong>
                  <small>Keep conversations ephemeral — don't save to Recent Chats</small>
                </span>
                <span class="wp-switch" :class="{ on: permPrivacy }" aria-hidden="true"><span class="wp-knob"></span></span>
              </button>
            </div>
          </div>

          <!-- STEP 2: CHOOSE STARTING MODEL -->
          <div v-else class="welcome-pane">
            <div class="welcome-sec-head">
              <div>
                <strong>Select your starting AI model</strong>
                <small class="welcome-sec-hint">Switch models or connect Ollama / LM Studio anytime from the model selector.</small>
              </div>
            </div>

            <!-- Smart Device Detection Card -->
            <div class="device-card" :class="deviceProfile ? 'tier-' + deviceProfile.tier : ''">
              <div v-if="deviceScanning" class="device-scan"><span class="csb-spinner"></span> Checking your device...</div>
              <template v-else-if="deviceProfile">
                <div class="device-top">
                  <div class="device-title">
                    <strong>Your device: {{ deviceProfile.tierLabel }}</strong>
                    <small>
                      {{ deviceProfile.cores ? deviceProfile.cores + ' CPU cores' : 'CPU unknown' }} •
                      {{ deviceProfile.ramGB ? (deviceProfile.ramCapped ? '8+ GB' : deviceProfile.ramGB + ' GB') + ' memory' : 'memory unknown' }} •
                      {{ deviceProfile.webgpu ? 'WebGPU ready' + (deviceProfile.gpuName ? ' (' + deviceProfile.gpuName + ')' : '') : 'No WebGPU' }}
                    </small>
                  </div>
                  <button
                    v-if="recommendedKey && welcomeSelectedModelId !== recommendedKey"
                    type="button"
                    class="device-use-btn"
                    @click="pickWelcomeModel(recommendedKey)"
                  >
                    Use {{ recommendedModelName }}
                  </button>
                  <span v-else-if="recommendedKey" class="device-ok">✓ Best pick selected</span>
                </div>
                <small v-if="deviceProfile.reasons.length" class="device-note">{{ deviceProfile.reasons.join(' • ') }}</small>
              </template>
              <small v-else class="device-note">Couldn't read device specs — pick any model below.</small>
            </div>

            <div class="wm-group-label">LemAI Built-in Models</div>
            <div class="welcome-model-grid">
              <button
                v-for="m in currentModels"
                :key="m.id"
                type="button"
                class="welcome-model-card"
                :class="{ selected: welcomeSelectedModelId === m.id }"
                @click="pickWelcomeModel(m.id)"
              >
                <div class="wm-top">
                  <div class="wm-title-wrap">
                    <strong>{{ m.name }}</strong>
                    <span v-if="recommendedKey === m.id" class="wm-rec best">★ Best for your device</span>
                    <span v-else-if="m.id === 'lemai-1-5-mini'" class="wm-rec">Fast Default</span>
                  </div>
                  <span class="wm-radio" :class="{ checked: welcomeSelectedModelId === m.id }">
                    <span v-if="welcomeSelectedModelId === m.id">✓</span>
                  </span>
                </div>
                <small class="wm-sub">{{ m.subtitle }}</small>
                <div class="wm-meta">
                  <span class="wm-pill">{{ m.sizeLabel }}</span>
                  <span v-if="deviceProfile" class="wm-pill fit" :class="getFit(m).level">{{ getFit(m).label }}</span>
                  <span v-else class="wm-pill subtle">Built-in</span>
                </div>
              </button>
            </div>

            <div class="wm-group-label">Open &amp; Qwen Models (In-Browser WebGPU)</div>
            <div class="welcome-model-grid">
              <button
                v-for="q in welcomeQwenPresets"
                :key="q.repoId"
                type="button"
                class="welcome-model-card"
                :class="{ selected: welcomeSelectedModelId === q.repoId }"
                @click="pickWelcomeModel(q.repoId)"
              >
                <div class="wm-top">
                  <div class="wm-title-wrap">
                    <strong>{{ q.name }}</strong>
                    <span v-if="recommendedKey === q.repoId" class="wm-rec best">★ Best for your device</span>
                  </div>
                  <span class="wm-radio" :class="{ checked: welcomeSelectedModelId === q.repoId }">
                    <span v-if="welcomeSelectedModelId === q.repoId">✓</span>
                  </span>
                </div>
                <small class="wm-sub">{{ q.subtitle }}</small>
                <div class="wm-meta">
                  <span class="wm-pill">{{ q.sizeLabel }}</span>
                  <span v-if="deviceProfile" class="wm-pill fit" :class="getFit(q, true).level" :title="getFit(q, true).note">{{ getFit(q, true).label }}</span>
                  <span v-else class="am-badge">{{ q.tag }}</span>
                </div>
              </button>
            </div>
          </div>
        </div>

        <!-- Clean Action Footer -->
        <div class="welcome-foot">
          <button
            v-if="welcomeStep === 2"
            type="button"
            class="welcome-back-btn"
            @click="welcomeStep = 1"
          >
            ← Back
          </button>
          <span v-else class="welcome-foot-note">You can change these anytime in Permissions.</span>

          <button
            v-if="welcomeStep === 1"
            type="button"
            class="drive-search-btn welcome-start-btn"
            @click="welcomeStep = 2"
          >
            Next: Choose Model →
          </button>
          <button
            v-else
            type="button"
            class="drive-search-btn welcome-start-btn"
            @click="completeWelcome()"
          >
            Start with {{ welcomeSelectedModelName }} →
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.lemai-root {
  --bg: #000000;
  --rail-bg: #353536;
  --rail-fg: rgba(255, 255, 255, 0.9);
  --rail-hover: rgba(255, 255, 255, 0.12);
  --bg-elev: #111312;
  --bg-pill: #232125;
  --bg-pill-hover: #2d2b30;
  --bg-popover: #1b1b1e;
  --border: rgba(255, 255, 255, 0.09);
  --border-strong: rgba(34, 197, 94, 0.38);
  --text: #f3f6f4;
  --text-muted: #9a9da1;
  --accent: #08c652;
  --accent-bright: #4ade80;
  --accent-soft: rgba(8, 198, 82, 0.15);
  --accent-glow: rgba(18, 138, 64, 0.34);
  --user-bubble: #1a241e;
  --user-border: rgba(74, 222, 128, 0.24);
  --user-text: #eef7f1;
  --bot-bubble: #161817;
  --shadow: 0 16px 44px rgba(0, 0, 0, 0.65);

  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: row;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: "Instrument Sans", "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* Complete isolation from global Ubuntu Vanilla Framework CSS */
.lemai-root *,
.lemai-root *::before,
.lemai-root *::after {
  box-sizing: border-box;
}

.lemai-root button,
.lemai-root a,
.lemai-root textarea,
.lemai-root input,
.lemai-root select,
.lemai-root label,
.lemai-root h1,
.lemai-root p,
.lemai-root small,
.lemai-root strong,
.lemai-root pre,
.lemai-root details,
.lemai-root summary {
  margin: 0;
  padding: 0;
  min-height: 0;
  min-width: 0;
  max-width: none;
  box-shadow: none;
}

.lemai-root button {
  line-height: 1.2;
}

.lemai-root :is(button, a, select, summary):focus-visible {
  outline: 2px solid rgba(16, 185, 129, 0.72) !important;
  outline-offset: 2px !important;
}

.lemai-root[data-lemai-theme="light"] {
  --bg: #f6faf7;
  --rail-bg: #e7ede9;
  --rail-fg: #1b2e22;
  --rail-hover: rgba(15, 45, 28, 0.08);
  --bg-elev: #ffffff;
  --bg-pill: #ffffff;
  --bg-pill-hover: #edf5ef;
  --bg-popover: #ffffff;
  --border: rgba(15, 35, 24, 0.1);
  --border-strong: rgba(22, 163, 74, 0.34);
  --text: #112118;
  --text-muted: #5a7064;
  --accent: #08c652;
  --accent-bright: #16a34a;
  --accent-soft: rgba(22, 163, 74, 0.1);
  --accent-glow: rgba(34, 197, 94, 0.22);
  --user-bubble: #e6f6ec;
  --user-border: rgba(22, 163, 74, 0.25);
  --user-text: #0f291a;
  --bot-bubble: #ffffff;
  --shadow: 0 12px 34px rgba(16, 40, 26, 0.12);
}

/* ---------- Left Vertical Sidebar Rail (Click Library to widen; mouseleave closes) ---------- */
.sidebar-rail {
  width: 58px;
  flex-shrink: 0;
  height: 100%;
  background: var(--rail-bg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 14px 0 18px;
  z-index: 35;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  transition: width 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), padding 0.2s ease;
  overflow: hidden;
}

.sidebar-rail.expanded {
  width: 268px;
  align-items: stretch;
  padding: 14px 10px 18px;
  box-shadow: 8px 0 30px rgba(0, 0, 0, 0.48);
}

.rail-top,
.rail-bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
}

.sidebar-rail.expanded .rail-top,
.sidebar-rail.expanded .rail-bottom {
  align-items: stretch;
}

.rail-top {
  gap: 10px;
}

.rail-logo-btn {
  width: 42px;
  height: 42px;
  padding: 0 !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 10px !important;
  background: transparent !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 10px;
  cursor: pointer;
  transition: background 0.15s ease;
}

.sidebar-rail.expanded .rail-logo-btn {
  width: 100% !important;
  justify-content: flex-start !important;
  padding: 0 8px !important;
}

.rail-logo-btn:hover {
  background: var(--rail-hover) !important;
}

.rail-logo {
  width: 34px;
  height: 34px;
  object-fit: contain;
  display: block;
  flex-shrink: 0;
}

.rail-brand-text {
  font-size: 16px;
  font-weight: 600;
  color: var(--rail-fg);
  letter-spacing: -0.02em;
  white-space: nowrap;
}

.rail-divider {
  width: 30px;
  height: 2px;
  border-radius: 2px;
  background: var(--rail-fg);
  opacity: 0.78;
  margin: 2px 0 4px;
}

.sidebar-rail.expanded .rail-divider {
  width: 100%;
  opacity: 0.18;
}

.rail-icon-btn {
  width: 42px;
  height: 42px;
  padding: 0 !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 11px !important;
  background: transparent !important;
  color: var(--rail-fg);
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 11px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.sidebar-rail.expanded .rail-icon-btn {
  width: 100% !important;
  height: 38px !important;
  justify-content: flex-start !important;
  padding: 0 10px !important;
}

.rail-label {
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
}

.rail-icon-btn:hover,
.rail-icon-btn.active {
  background: var(--rail-hover) !important;
  color: #ffffff;
}

.lemai-root[data-lemai-theme="light"] .rail-icon-btn:hover,
.lemai-root[data-lemai-theme="light"] .rail-icon-btn.active {
  color: #0e7c3a;
}

/* Expanded Library Recent Chats Section inside Sidebar */
.rail-library {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin: 12px 0;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
  overflow: hidden;
}

.lemai-root[data-lemai-theme="light"] .rail-library {
  border-top-color: rgba(15, 35, 24, 0.12);
}

.rail-section-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: rgba(255, 255, 255, 0.55);
  padding: 0 8px 8px;
}

.lemai-root[data-lemai-theme="light"] .rail-section-label {
  color: var(--text-muted);
}

.rail-empty {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.52);
  padding: 10px 8px;
  line-height: 1.4;
}

.lemai-root[data-lemai-theme="light"] .rail-empty {
  color: var(--text-muted);
}

.rail-chat-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.rail-chat-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 8px;
  border-radius: 9px;
  color: var(--rail-fg);
  cursor: pointer;
  transition: background 0.12s ease;
}

.rail-chat-item:hover,
.rail-chat-item.current {
  background: var(--rail-hover);
}

.rail-chat-title {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

/* ---------- Sidebar Slide-Out Drawer (Search / Apps / Settings) ---------- */
.rail-drawer {
  position: fixed;
  top: 14px;
  left: 70px;
  width: min(320px, calc(100vw - 84px));
  max-height: calc(100vh - 28px);
  overflow-y: auto;
  padding: 14px 15px;
  border-radius: 18px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rail-drawer.drawer-settings {
  top: auto;
  bottom: 14px;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
}

.drawer-close-btn {
  width: 28px !important;
  height: 28px !important;
  border-radius: 8px !important;
  border: 1px solid transparent !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-size: 18px;
  line-height: 1;
  display: grid !important;
  place-items: center;
  cursor: pointer;
}
.drawer-close-btn:hover {
  background: var(--bg-pill-hover) !important;
  border-color: var(--border) !important;
  color: var(--text) !important;
}

.drawer-search-input {
  width: 100%;
  padding: 9px 12px !important;
  border-radius: 11px !important;
  border: 1px solid var(--border) !important;
  background: rgba(0, 0, 0, 0.35) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 13px;
  outline: none !important;
}

.lemai-root[data-lemai-theme="light"] .drawer-search-input {
  background: #f1f5f2 !important;
}

.drawer-search-input:focus {
  border-color: var(--border-strong) !important;
}

.drawer-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  overflow-y: auto;
}

.drawer-empty {
  font-size: 12.5px;
  color: var(--text-muted);
  padding: 12px 6px;
  text-align: center;
}

.chat-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 11px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.03);
  cursor: pointer;
}

.chat-history-row:hover,
.chat-history-row.current {
  background: var(--accent-soft);
  border-color: var(--border-strong);
}

.chat-history-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.chat-history-info strong {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chat-history-info small {
  font-size: 11px;
  color: var(--text-muted);
}

.chat-del-btn {
  width: 24px;
  height: 24px;
  padding: 0 !important;
  border: none !important;
  border-radius: 6px !important;
  background: transparent !important;
  color: var(--text-muted);
  font-size: 15px;
  cursor: pointer;
  flex-shrink: 0;
}
.chat-del-btn:hover { background: rgba(239, 68, 68, 0.16) !important; color: #f87171; }

.drawer-apps-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.app-card-btn {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  padding: 11px 12px !important;
  border-radius: 13px !important;
  border: 1px solid var(--border) !important;
  background: rgba(255, 255, 255, 0.03) !important;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.app-card-btn:hover,
.app-card-btn.active {
  background: var(--accent-soft) !important;
  border-color: var(--border-strong) !important;
}

.app-card-btn strong { font-size: 13.5px; }
.app-card-btn small { font-size: 11.5px; color: var(--text-muted); line-height: 1.35; }

.app-card-tag {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  margin-bottom: 2px;
}
.app-card-tag.canvas { background: rgba(56, 189, 248, 0.16); color: #38bdf8; }
.app-card-tag.writer { background: rgba(192, 132, 252, 0.16); color: #c084fc; }
.app-card-tag.python { background: rgba(74, 222, 128, 0.16); color: #4ade80; }

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
}

.drawer-danger-btn {
  width: 100%;
  padding: 8px 10px !important;
  border-radius: 10px !important;
  border: 1px solid rgba(239, 68, 68, 0.35) !important;
  background: rgba(239, 68, 68, 0.1) !important;
  color: #f87171;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.drawer-danger-btn:hover { background: rgba(239, 68, 68, 0.2) !important; }

/* ---------- Main Area (Pure Black + Soft Emerald Ambient Glow) ---------- */
.main-area {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}

.main-area::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background: radial-gradient(
    ellipse 68% 58% at 50% 48%,
    rgba(16, 98, 44, 0.65) 0%,
    rgba(9, 48, 22, 0.38) 44%,
    rgba(0, 0, 0, 0) 78%
  );
  opacity: 0.42;
  transition: opacity 0.4s ease;
}

.lemai-root.is-landing .main-area::before {
  opacity: 1;
}

.lemai-root[data-lemai-theme="light"] .main-area::before {
  background: radial-gradient(
    ellipse 62% 52% at 50% 48%,
    rgba(34, 197, 94, 0.16) 0%,
    rgba(16, 185, 129, 0.06) 46%,
    transparent 76%
  );
}

/* ---------- Top-Right Controls: Permissions Pill + Circular Gradient Exit Button ---------- */
.top-right-controls {
  position: absolute;
  top: 18px;
  right: 20px;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 10px;
}

.perm-anchor {
  position: relative;
}

.perm-btn {
  height: 44px;
  padding: 0 15px 0 13px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid var(--border) !important;
  background: rgba(24, 24, 27, 0.82) !important;
  color: var(--text) !important;
  backdrop-filter: blur(10px);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  display: inline-flex !important;
  align-items: center !important;
  gap: 7px;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.lemai-root[data-lemai-theme="light"] .perm-btn {
  background: rgba(255, 255, 255, 0.9) !important;
}

.perm-btn:hover,
.perm-btn.open {
  background: var(--bg-pill-hover) !important;
  border-color: var(--border-strong) !important;
}

.perm-btn.private {
  border-color: rgba(168, 85, 247, 0.5) !important;
}

.perm-priv-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #c084fc;
  box-shadow: 0 0 8px rgba(192, 132, 252, 0.75);
}

.perm-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: 332px;
  max-height: min(74vh, 575px);
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  padding: 10px 11px;
  border-radius: 18px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 60;
}
.perm-popover::-webkit-scrollbar { display: none; }

.perm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px 10px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 8px;
}

.perm-head strong {
  display: block;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text);
}

.perm-head small {
  display: block;
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 1px;
}

.perm-pill-private {
  font-size: 10.5px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(168, 85, 247, 0.16);
  color: #c084fc;
  border: 1px solid rgba(168, 85, 247, 0.35);
}

.perm-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.perm-item {
  width: 100% !important;
  display: flex !important;
  align-items: flex-start !important;
  justify-content: flex-start !important;
  gap: 10px;
  padding: 6px 8px !important;
  margin: 0 !important;
  border-radius: 11px !important;
  border: 1px solid transparent !important;
  background: rgba(255, 255, 255, 0.025) !important;
  color: var(--text) !important;
  font-family: inherit;
  text-align: left !important;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.lemai-root[data-lemai-theme="light"] .perm-item {
  background: rgba(15, 35, 24, 0.03) !important;
}

.perm-item:hover {
  background: var(--bg-pill-hover) !important;
  border-color: var(--border) !important;
}

.perm-item.checked {
  background: rgba(8, 198, 82, 0.08) !important;
  border-color: rgba(8, 198, 82, 0.24) !important;
}

.perm-item.is-privacy {
  background: rgba(168, 85, 247, 0.1) !important;
  border-color: rgba(168, 85, 247, 0.3) !important;
}

.perm-box {
  width: 19px;
  height: 19px;
  margin-top: 1px;
  border-radius: 6px;
  border: 1.5px solid rgba(255, 255, 255, 0.28);
  background: rgba(0, 0, 0, 0.25);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: #ffffff;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
}

.lemai-root[data-lemai-theme="light"] .perm-box:not(.checked) {
  border-color: rgba(15, 35, 24, 0.34);
  background: #ffffff;
}

.perm-box.checked {
  background: linear-gradient(135deg, #08c652 0%, #10b981 100%);
  border-color: transparent;
  box-shadow: 0 2px 8px rgba(8, 198, 82, 0.35);
}

.perm-box.privacy.checked {
  background: linear-gradient(135deg, #a855f7 0%, #7c3aed 100%);
  box-shadow: 0 2px 8px rgba(168, 85, 247, 0.38);
}

.perm-box.cloud.checked {
  background: linear-gradient(135deg, #26a99c 0%, #29b6e0 100%);
  box-shadow: 0 2px 8px rgba(41, 182, 224, 0.35);
}

.perm-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.perm-copy strong {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.perm-copy small {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.32;
}

.perm-tag {
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(41, 182, 224, 0.16);
  color: #38bdf8;
  letter-spacing: 0.02em;
}

.perm-sep {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px 2px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}
.perm-sep::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--border);
}

.perm-foot {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px solid var(--border);
}

.perm-foot-btn {
  padding: 7px 10px !important;
  margin: 0 !important;
  border-radius: 10px !important;
  border: 1px solid var(--border) !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.perm-foot-btn:hover {
  background: var(--bg-pill-hover) !important;
  color: var(--text) !important;
  border-color: var(--border-strong) !important;
}

.perm-foot-btn.private:hover {
  border-color: rgba(168, 85, 247, 0.45) !important;
  color: #c084fc !important;
}

.exit-btn {
  width: 44px;
  height: 44px;
  border-radius: 50% !important;
  background: linear-gradient(135deg, #2f9c66 0%, #26a99c 52%, #29b6e0 100%);
  color: #ffffff !important;
  display: grid;
  place-items: center;
  text-decoration: none;
  box-shadow: 0 4px 18px rgba(38, 170, 156, 0.35) !important;
  transition: transform 0.15s ease, filter 0.15s ease;
}

.exit-btn:hover {
  transform: scale(1.06);
  filter: brightness(1.08);
}

.lemai-root.has-studio .top-right-controls {
  top: 9px;
  right: 12px;
  gap: 6px;
}

.lemai-root.has-studio .perm-btn {
  height: 34px;
  padding: 0 10px !important;
}

.lemai-root.has-studio .perm-label {
  display: none;
}

.lemai-root.has-studio .exit-btn {
  width: 34px;
  height: 34px;
}

/* ---------- Discreet Floating Model Load Pill ---------- */
.load-pill {
  position: absolute;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.85);
  border: 1px solid var(--border);
  backdrop-filter: blur(8px);
  font-size: 12px;
  color: var(--text-muted);
  max-width: min(460px, calc(100% - 130px));
}

.lemai-root[data-lemai-theme="light"] .load-pill {
  background: rgba(255, 255, 255, 0.9);
}

.load-pill.error {
  border-color: rgba(239, 68, 68, 0.38);
  color: #fca5a5;
}
.lemai-root[data-lemai-theme="light"] .load-pill.error {
  color: #b91c1c;
}

.progress-track {
  width: 110px;
  height: 4px;
  border-radius: 999px;
  background: var(--border);
  overflow: hidden;
  flex-shrink: 0;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #08c652, #29b6e0);
  border-radius: 999px;
  transition: width 0.18s ease;
}

/* ---------- Workspace Grid (Full width normally, Split 44/56 when Canvas/Writer open) ---------- */
.workspace-grid {
  position: relative;
  z-index: 10;
  flex: 1;
  min-height: 0;
  display: flex;
  width: 100%;
}

.app-shell {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.lemai-root.has-studio .app-shell {
  flex: 0 0 44%;
  max-width: 560px;
  border-right: 1px solid var(--border);
}

/* Centered clean hero on landing */
.landing-hero {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 24px 12px;
  text-align: center;
}

.landing-hero h1 {
  margin: 0 !important;
  font-size: clamp(2.35rem, 4.8vw, 3.65rem);
  font-weight: 400;
  letter-spacing: -0.015em;
  line-height: 1.18;
  color: #ffffff;
}

.lemai-root[data-lemai-theme="light"] .landing-hero h1 {
  color: #112118;
}

.chat-stage {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 28px 18px 20px;
  scroll-behavior: smooth;
  width: 100%;
}

.chat-column {
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* ---------- Bubbles ---------- */
.msg-row { display: flex; align-items: flex-start; gap: 12px; }
.msg-row.user { justify-content: flex-end; }

.avatar {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border);
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 2px;
}

.avatar-logo {
  width: 22px;
  height: 22px;
  object-fit: contain;
  display: block;
}

.bubble-stack { max-width: min(86%, 640px); display: flex; flex-direction: column; gap: 6px; }
.msg-row.user .bubble-stack { align-items: flex-end; }

.bubble {
  padding: 12px 17px;
  border-radius: 22px;
  font-size: 14.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-wrap: break-word;
}

.msg-row.user .bubble {
  background: var(--user-bubble);
  color: var(--user-text);
  border: 1px solid var(--user-border);
  border-bottom-right-radius: 7px;
}

.msg-row.assistant .bubble {
  background: var(--bot-bubble);
  color: var(--text);
  border: 1px solid var(--border);
  border-top-left-radius: 7px;
}

.bubble.streaming::after {
  content: "";
  display: inline-block;
  width: 7px;
  height: 15px;
  margin-left: 3px;
  vertical-align: -2px;
  border-radius: 2px;
  background: var(--accent-bright);
  animation: blink 0.85s steps(2, start) infinite;
}

@keyframes blink { to { visibility: hidden; } }

.tool-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 12px;
  background: var(--accent-soft);
  border: 1px solid var(--border-strong);
  color: var(--accent-bright);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: 600;
}

.tool-badge-tag {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--accent);
  color: #052e16;
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}

.rag-details {
  border-radius: 14px;
  border: 1px solid var(--border-strong);
  background: var(--accent-soft);
  padding: 9px 15px !important;
  margin: 0 0 4px 0 !important;
  font-size: 12.5px;
  color: var(--text-muted);
}
.rag-details summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--accent-bright);
  list-style: none;
  padding: 0 !important;
  margin: 0 !important;
  display: flex;
  align-items: center;
  gap: 6px;
}
.rag-details summary::-webkit-details-marker { display: none; }
.rag-details summary::before {
  content: "🌐";
  font-size: 12px;
}
.rag-details p { margin: 8px 0 2px !important; padding: 0 !important; line-height: 1.5; color: var(--text); }
.web-sources { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.web-src-link {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px !important;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: rgba(0, 0, 0, 0.25);
  color: var(--accent-bright) !important;
  font-size: 11px;
  font-weight: 600;
  text-decoration: none !important;
}
.web-src-link:hover { background: var(--accent-soft); }
.tool-quick-grid.tool-two-col { grid-template-columns: repeat(2, 1fr); }

.py-code {
  margin: 8px 0 2px !important;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.35);
  color: #bbf7d0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  white-space: pre-wrap;
  overflow-x: auto;
}

.msg-meta { display: flex; align-items: center; gap: 8px; font-size: 11.5px; color: var(--text-muted); padding: 0 4px; flex-wrap: wrap; }

.copy-btn {
  border: none !important;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  padding: 2px 7px !important;
  margin: 0 !important;
  border-radius: 6px !important;
}
.copy-btn:hover { background: var(--accent-soft); color: var(--accent-bright); }

/* ---------- Bottom-Docked Glowing Pill Composer (matches mockup) ---------- */
.composer-dock {
  width: 100%;
  padding: 10px 24px 12px;
  flex-shrink: 0;
}

.composer-wrap {
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
  position: relative;
}

.composer-pill {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
  padding: 9px 11px 9px 18px;
  border-radius: 999px;
  background: var(--bg-pill);
  border: 1px solid rgba(255, 255, 255, 0.06);
  box-shadow: 0 0 40px var(--accent-glow), 0 8px 28px rgba(0, 0, 0, 0.68);
  transition: box-shadow 0.2s ease, border-color 0.2s ease, border-radius 0.18s ease;
}

.composer-pill.is-multiline {
  flex-wrap: wrap;
  align-items: center;
  border-radius: 22px;
  padding: 12px 12px 10px 14px;
  row-gap: 8px;
}

.composer-pill.is-multiline .composer-input {
  order: -1;
  flex: 1 0 100%;
  width: 100%;
  padding: 2px 4px 4px !important;
  max-height: 180px;
}

.composer-pill.is-multiline .model-trigger {
  margin-left: auto !important;
}

.lemai-root[data-lemai-theme="light"] .composer-pill {
  border: 1px solid var(--border);
  box-shadow: 0 0 30px var(--accent-glow), 0 6px 20px rgba(16, 40, 26, 0.08);
}

.composer-pill:focus-within {
  border-color: rgba(34, 197, 94, 0.35);
  box-shadow: 0 0 48px rgba(18, 160, 72, 0.42), 0 10px 30px rgba(0, 0, 0, 0.72);
}

.lemai-root[data-lemai-theme="light"] .composer-pill:focus-within {
  border-color: rgba(16, 185, 129, 0.45);
  box-shadow: 0 0 34px rgba(16, 185, 129, 0.22), 0 8px 24px rgba(16, 40, 26, 0.12);
}

.plus-btn {
  width: 38px;
  height: 38px;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 50% !important;
  border: none !important;
  background: transparent !important;
  color: rgba(255, 255, 255, 0.88);
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}
.plus-btn:hover, .plus-btn.active { background: var(--bg-pill-hover) !important; color: var(--accent-bright); }
.lemai-root[data-lemai-theme="light"] .plus-btn { color: #2a3d31; }

.mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
  background: var(--accent-soft);
  color: var(--accent-bright);
  border: 1px solid var(--border-strong);
}

.mode-pill.mode-canvas { background: rgba(56, 189, 248, 0.16); color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); }
.mode-pill.mode-quiz { background: rgba(245, 158, 11, 0.16); color: #fbbf24; border-color: rgba(245, 158, 11, 0.42); }
.mode-pill.mode-writer { background: rgba(192, 132, 252, 0.16); color: #c084fc; border-color: rgba(192, 132, 252, 0.4); }

.mode-pill-x {
  border: none !important;
  background: transparent !important;
  color: inherit !important;
  font-size: 14px;
  font-weight: 700;
  padding: 0 2px !important;
  margin: 0 !important;
  cursor: pointer;
  line-height: 1;
}

.composer-input {
  flex: 1;
  min-width: 0;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  resize: none;
  overflow-x: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  background: transparent !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 15.5px;
  font-weight: 400;
  line-height: 1.45;
  padding: 6px 4px !important;
  margin: 0 !important;
  max-height: 180px;
  min-height: 36px !important;
  height: 36px;
}

.composer-input:focus,
.composer-input:focus-visible,
.writer-editor:focus,
.writer-editor:focus-visible,
.canvas-code-editor:focus,
.canvas-code-editor:focus-visible {
  outline: none !important;
  box-shadow: none !important;
}
.composer-input::-webkit-scrollbar { display: none; }
.composer-input::placeholder { color: #9c9b9f; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.model-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  background: transparent !important;
  color: rgba(255, 255, 255, 0.92);
  font-family: inherit;
  font-size: 15px;
  font-weight: 400;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background 0.14s ease, color 0.14s ease;
}
.model-trigger:hover,
.model-trigger.active {
  background: var(--bg-pill-hover) !important;
  color: var(--accent-bright) !important;
  border: none !important;
  box-shadow: none !important;
  outline: none !important;
}
.lemai-root[data-lemai-theme="light"] .model-trigger { color: #1b2e22; }

.send-btn {
  width: 44px;
  height: 44px;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 50% !important;
  border: none !important;
  background: #08c652;
  color: #052e16;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: transform 0.14s ease, filter 0.14s ease;
}
.send-btn:hover:not(:disabled) { transform: scale(1.04); filter: brightness(1.06); }
.send-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.lemai-root[data-lemai-theme="light"] .send-btn:disabled {
  background: #cbead7 !important;
  color: #14532d !important;
  opacity: 0.82;
}
.send-btn.stop-mode { background: #ef4444; color: #fff; }

.composer-foot {
  margin-top: 9px;
  text-align: center;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.72);
  letter-spacing: 0.01em;
}
.lemai-root[data-lemai-theme="light"] .composer-foot { color: var(--text-muted); }

/* ---------- Slash Autocomplete Popover ---------- */
.slash-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: min(390px, 100%);
  padding: 8px;
  border-radius: 16px;
  background: var(--bg-popover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow);
  z-index: 45;
}

.pop-section-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 4px 10px 6px;
}

.slash-opt {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 11px !important;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.slash-opt:hover, .slash-opt.selected { background: var(--accent-soft); }

.slash-cmd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--accent-bright);
  min-width: 66px;
}
.slash-info { flex: 1; display: flex; flex-direction: column; line-height: 1.25; }
.slash-info strong { font-size: 13px; }
.slash-info small { font-size: 11.5px; color: var(--text-muted); }
.slash-badge {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg);
  color: var(--text-muted);
  border: 1px solid var(--border);
}

/* ---------- Hidden File Inputs & Attachment Chips ---------- */
.sr-file-input {
  display: none !important;
}

.attachment-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
  padding: 0 6px;
}

.attachment-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 7px;
  border-radius: 999px;
  background: var(--bg-popover);
  border: 1px solid var(--border-strong);
  font-size: 12px;
  color: var(--text);
  max-width: 240px;
}

.att-badge {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-bright);
  flex-shrink: 0;
}
.att-badge.att-code { background: rgba(56, 189, 248, 0.18); color: #38bdf8; }
.att-badge.att-pdf { background: rgba(248, 113, 113, 0.18); color: #f87171; }

.att-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
}
.att-size { font-size: 11px; color: var(--text-muted); flex-shrink: 0; }
.att-x {
  border: none !important;
  background: transparent !important;
  color: var(--text-muted);
  font-size: 14px;
  padding: 0 2px !important;
  margin: 0 !important;
  cursor: pointer;
  line-height: 1;
}
.att-x:hover { color: #f87171; }

/* ---------- '+' Upload & Tools Popover ---------- */
.upload-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: min(275px, 100%);
  padding: 8px;
  border-radius: 16px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 42;
}

.upload-opt {
  width: 100% !important;
  height: auto !important;
  display: flex !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 10px;
  padding: 7px 8px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 10px !important;
  background: transparent !important;
  color: var(--text);
  font-family: inherit;
  text-align: left !important;
  cursor: pointer;
}
.upload-opt:hover { background: var(--bg-pill-hover) !important; }

.upload-ico {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent-bright);
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.upload-ico.code { background: rgba(56, 189, 248, 0.16); color: #38bdf8; }
.upload-ico.pdf { background: rgba(248, 113, 113, 0.16); color: #f87171; }

.upload-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.2;
  gap: 1px;
}
.upload-info strong { font-size: 13px; font-weight: 600; }
.upload-info small { font-size: 11px; color: var(--text-muted); }

/* ---------- Compact Model Popover (strict Vanilla CSS isolation) ---------- */
.model-popover {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 46px;
  width: 318px;
  max-height: 440px;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  padding: 6px;
  border-radius: 14px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  z-index: 42;
}
.model-popover::-webkit-scrollbar { display: none; }

.model-opt {
  width: 100% !important;
  height: auto !important;
  min-height: 0 !important;
  display: flex !important;
  flex-direction: row !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 8px !important;
  padding: 5px 8px !important;
  margin: 0 !important;
  border-radius: 9px !important;
  border: none !important;
  background: transparent !important;
  color: var(--text);
  font-family: inherit;
  text-align: left !important;
  cursor: pointer;
}
.model-opt:hover,
.model-opt.selected { background: var(--bg-pill-hover) !important; }
.model-opt-check { width: 14px; color: var(--accent-bright); font-weight: 700; font-size: 12px; flex-shrink: 0; text-align: center; }
.model-opt-info { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.18 !important; gap: 1px; min-width: 0; }
.model-opt-info strong { font-size: 12.5px; font-weight: 600; color: var(--text); margin: 0 !important; padding: 0 !important; line-height: 1.2 !important; }
.model-opt-info small { font-size: 10.5px; color: var(--text-muted); margin: 0 !important; padding: 0 !important; line-height: 1.2 !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 256px; }

.legacy-toggle {
  width: 100% !important;
  height: auto !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  padding: 5px 8px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 8px !important;
  background: transparent !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.legacy-toggle:hover { background: var(--bg-pill-hover) !important; color: var(--text); }

.legacy-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-top: 2px;
}

.pop-divider { height: 1px; background: var(--border); margin: 5px 4px; }
.pop-thinking-row { padding: 4px 6px 2px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pop-thinking-row span { font-size: 12px; font-weight: 600; color: var(--text-muted); }

.think-pills { display: inline-flex; gap: 2px; background: var(--bg); padding: 2px; border-radius: 999px; border: 1px solid var(--border); }
.think-pill {
  border: none !important;
  background: transparent !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  cursor: pointer;
}
.think-pill.active { background: var(--accent-soft) !important; color: var(--accent-bright); box-shadow: inset 0 0 0 1px var(--border-strong) !important; }

.tool-quick-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 5px;
  padding: 2px 2px 0;
}

.tool-quick-btn {
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-start !important;
  gap: 1px;
  padding: 6px 8px !important;
  margin: 0 !important;
  border-radius: 12px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text);
  cursor: pointer;
  text-align: left;
}
.tool-quick-btn strong { font-size: 12.5px; }
.tool-quick-btn small { font-size: 10.5px; color: var(--text-muted); }
.tool-quick-btn:hover, .tool-quick-btn.active { border-color: var(--border-strong) !important; background: var(--accent-soft) !important; }

.knob-row { display: flex; flex-direction: column; gap: 4px; margin-bottom: 9px; font-size: 12.5px; }
.knob-row-top { display: flex; justify-content: space-between; }
.knob-row-top output { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--accent-bright); font-weight: 600; }
.knob-row input[type="range"] {
  width: 100%;
  height: 5px !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 999px !important;
  background: rgba(255, 255, 255, 0.18) !important;
  accent-color: var(--accent);
  cursor: pointer;
}
.lemai-root[data-lemai-theme="light"] .knob-row input[type="range"] {
  background: rgba(15, 35, 24, 0.15) !important;
}
.knob-check { display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin-top: 6px !important; padding: 0 !important; cursor: pointer; }
.knob-check input { position: static !important; opacity: 1 !important; width: 15px !important; height: 15px !important; margin: 0 !important; accent-color: var(--accent); }

/* ---------- Right Split-Screen Studio Pane (Canvas & Writer) ---------- */
.studio-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-elev);
}

.studio-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.studio-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
  flex-wrap: wrap;
}
.studio-doc-title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 190px;
}

.studio-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  letter-spacing: 0.02em;
  flex-shrink: 0;
}
.studio-badge.canvas { background: rgba(56, 189, 248, 0.16); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); }
.studio-badge.writer { background: rgba(192, 132, 252, 0.16); color: #c084fc; border: 1px solid rgba(192, 132, 252, 0.35); }

.studio-actions { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; flex-shrink: 0; }

.seg-tabs {
  display: inline-flex;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px;
}

.seg-tab {
  border: none !important;
  background: transparent !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 9px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  cursor: pointer;
}
.seg-tab.active { background: var(--accent-soft) !important; color: var(--accent-bright); }

.studio-btn {
  height: 27px;
  padding: 0 8px !important;
  margin: 0 !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.studio-btn:hover, .studio-btn.active { border-color: var(--border-strong) !important; color: var(--text); }
.studio-btn.close { width: 27px; padding: 0 !important; font-size: 15px; }

.studio-select {
  height: 28px;
  padding: 0 8px !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.studio-body { flex: 1; min-height: 0; display: flex; }

.canvas-iframe {
  width: 100%;
  height: 100%;
  border: none;
  background: #ffffff;
}

.canvas-code-editor {
  width: 100%;
  height: 100%;
  border: none !important;
  outline: none !important;
  resize: none;
  padding: 16px !important;
  background: #0b0e0d !important;
  color: #bbf7d0 !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.55;
}

.rubric-drawer {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rubric-label { font-size: 11.5px; font-weight: 600; color: var(--text-muted); display: block; margin-bottom: 5px; }

.rubric-input {
  width: 100%;
  padding: 8px 10px !important;
  border-radius: 10px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg-elev) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.45;
  resize: vertical;
}

.rubric-checks { display: flex; flex-wrap: wrap; gap: 6px; }

.rubric-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-muted);
}

.rubric-pill.met {
  border-color: var(--border-strong);
  background: var(--accent-soft);
  color: var(--accent-bright);
}

.writer-editor {
  width: 100%;
  height: 100%;
  border: none !important;
  outline: none !important;
  resize: none;
  padding: 20px 24px !important;
  background: var(--bg-elev) !important;
  color: var(--text) !important;
  font-family: "Instrument Sans", Georgia, serif;
  font-size: 15.5px;
  line-height: 1.75;
}

.studio-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 14px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-muted);
}

/* ---------- Custom Scrollbars (hidden on popovers/drawers/textarea; sleek 4px dark thumb on chat & library) ---------- */
.upload-popover,
.slash-popover,
.rail-drawer,
.drawer-list {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.upload-popover::-webkit-scrollbar,
.slash-popover::-webkit-scrollbar,
.rail-drawer::-webkit-scrollbar,
.drawer-list::-webkit-scrollbar {
  display: none;
}

.chat-stage,
.rail-chat-list,
.canvas-code-editor,
.writer-editor,
.py-code {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.lemai-root[data-lemai-theme="light"] .chat-stage,
.lemai-root[data-lemai-theme="light"] .rail-chat-list,
.lemai-root[data-lemai-theme="light"] .writer-editor {
  scrollbar-color: rgba(15, 35, 24, 0.22) transparent;
}

.chat-stage::-webkit-scrollbar,
.rail-chat-list::-webkit-scrollbar,
.canvas-code-editor::-webkit-scrollbar,
.writer-editor::-webkit-scrollbar,
.py-code::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}

.chat-stage::-webkit-scrollbar-track,
.rail-chat-list::-webkit-scrollbar-track,
.canvas-code-editor::-webkit-scrollbar-track,
.writer-editor::-webkit-scrollbar-track,
.py-code::-webkit-scrollbar-track {
  background: transparent;
}

.chat-stage::-webkit-scrollbar-thumb,
.rail-chat-list::-webkit-scrollbar-thumb,
.canvas-code-editor::-webkit-scrollbar-thumb,
.writer-editor::-webkit-scrollbar-thumb,
.py-code::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 999px;
}

.chat-stage::-webkit-scrollbar-thumb:hover,
.rail-chat-list::-webkit-scrollbar-thumb:hover,
.canvas-code-editor::-webkit-scrollbar-thumb:hover,
.writer-editor::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.34);
}

.chat-stage::-webkit-scrollbar-button,
.rail-chat-list::-webkit-scrollbar-button,
.canvas-code-editor::-webkit-scrollbar-button,
.writer-editor::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}

.lemai-root[data-lemai-theme="light"] .chat-stage::-webkit-scrollbar-thumb,
.lemai-root[data-lemai-theme="light"] .rail-chat-list::-webkit-scrollbar-thumb,
.lemai-root[data-lemai-theme="light"] .writer-editor::-webkit-scrollbar-thumb {
  background: rgba(15, 35, 24, 0.2);
}

/* ---------- Interactive Quiz Studio ---------- */
.tool-three-col {
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
}
.studio-badge.quiz {
  background: rgba(245, 158, 11, 0.18);
  color: #fbbf24;
  border-color: rgba(245, 158, 11, 0.42);
}
.quiz-head-actions {
  flex-wrap: nowrap !important;
  flex-shrink: 0;
}
.quiz-diff-select {
  width: auto !important;
  min-width: 0 !important;
  max-width: 96px !important;
  padding: 4px 24px 4px 9px !important;
  margin: 0 !important;
  height: 29px !important;
}
.quiz-progress-bar {
  padding: 10px 16px 12px;
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.02);
  flex-shrink: 0;
}
.quiz-progress-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 7px;
}
.quiz-progress-meta strong {
  color: #fbbf24;
  font-weight: 700;
}
.quiz-track {
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.quiz-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #22c55e);
  transition: width 0.25s ease;
}
.quiz-scroll {
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}
.quiz-scroll::-webkit-scrollbar { width: 5px; height: 5px; }
.quiz-scroll::-webkit-scrollbar-track { background: transparent; }
.quiz-scroll::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.2); border-radius: 999px; }
.quiz-scroll::-webkit-scrollbar-button { display: none; width: 0; height: 0; }

.quiz-summary-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border-radius: 16px;
  background: rgba(34, 197, 94, 0.12);
  border: 1px solid rgba(34, 197, 94, 0.36);
}
.quiz-summary-score {
  font-size: 24px;
  font-weight: 800;
  color: var(--accent-bright);
  min-width: 58px;
}
.quiz-summary-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
}
.quiz-summary-info span { color: var(--text-muted); font-size: 12px; }
.quiz-summary-btns { display: flex; gap: 6px; flex-shrink: 0; }

.quiz-card {
  padding: 15px 16px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lemai-root[data-lemai-theme="light"] .quiz-card {
  background: #ffffff;
}
.quiz-q-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.quiz-q-num {
  font-size: 11px;
  font-weight: 800;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.18);
  color: #fbbf24;
}
.quiz-q-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
}
.quiz-q-text {
  margin: 0 !important;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--text);
}
.quiz-choices {
  display: grid;
  grid-template-columns: 1fr;
  gap: 7px;
}
.quiz-choice {
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 10px;
  padding: 9px 12px !important;
  margin: 0 !important;
  border-radius: 11px !important;
  border: 1px solid var(--border) !important;
  background: rgba(255, 255, 255, 0.025) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 13.5px;
  text-align: left !important;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.quiz-choice:hover:not(:disabled) {
  background: var(--bg-pill-hover) !important;
  border-color: rgba(245, 158, 11, 0.5) !important;
}
.quiz-choice:disabled {
  opacity: 0.62 !important;
  cursor: default;
}
.quiz-choice.correct {
  opacity: 1 !important;
  background: rgba(34, 197, 94, 0.18) !important;
  border-color: rgba(34, 197, 94, 0.62) !important;
  color: #dcfce7 !important;
}
.quiz-choice.wrong {
  opacity: 1 !important;
  background: rgba(239, 68, 68, 0.18) !important;
  border-color: rgba(239, 68, 68, 0.62) !important;
  color: #fee2e2 !important;
}
.lemai-root[data-lemai-theme="light"] .quiz-choice.correct { color: #14532d !important; }
.lemai-root[data-lemai-theme="light"] .quiz-choice.wrong { color: #7f1d1d !important; }
.quiz-letter {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.08);
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 800;
  flex-shrink: 0;
}
.quiz-choice-text { flex: 1; line-height: 1.35; }
.quiz-mark { font-weight: 800; font-size: 14px; flex-shrink: 0; }
.quiz-explanation {
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.45;
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.28);
  color: var(--text);
}
.quiz-explanation.ok {
  background: rgba(34, 197, 94, 0.1);
  border-color: rgba(34, 197, 94, 0.28);
}

.nerd-toggle {
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  padding: 8px 10px !important;
  margin: 2px 0 !important;
  border: 1px solid var(--border) !important;
  border-radius: 10px !important;
  background: rgba(255, 255, 255, 0.03) !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.nerd-toggle:hover,
.nerd-toggle.open {
  background: var(--bg-pill-hover) !important;
  border-color: var(--border-strong) !important;
}
.nerd-chevron {
  font-size: 12px;
  color: var(--text-muted);
}
.nerd-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 8px 4px;
  margin-top: 4px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid var(--border);
}
.nerd-reset-btn {
  width: 100% !important;
  padding: 6px 10px !important;
  margin: 4px 0 2px !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.nerd-reset-btn:hover {
  color: var(--text) !important;
  background: var(--bg-pill-hover) !important;
}

.lemai-root.has-studio .studio-head {
  padding-right: 96px;
}

/* ---------- Google Drive Connection Card, Inline Actions & Picker Modal ---------- */
.gdrive-card {
  margin-top: 4px;
  padding: 9px 10px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: rgba(41, 182, 224, 0.05);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gdrive-card.connected {
  border-color: rgba(8, 198, 82, 0.34);
  background: rgba(8, 198, 82, 0.07);
}

.gdrive-connect-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.gdrive-connect-btn {
  width: 100% !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 8px;
  padding: 8px 12px !important;
  margin: 0 !important;
  border-radius: 10px !important;
  border: none !important;
  background: linear-gradient(135deg, #26a99c 0%, #29b6e0 100%) !important;
  color: #ffffff !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  transition: filter 0.14s ease, transform 0.12s ease;
}

.gdrive-connect-btn:hover:not(:disabled) {
  filter: brightness(1.08);
}
.gdrive-connect-btn:disabled {
  opacity: 0.65;
  cursor: wait;
}

.gdrive-cfg-link {
  background: transparent !important;
  border: none !important;
  padding: 2px 0 !important;
  margin: 0 !important;
  color: var(--text-muted) !important;
  font-size: 11px;
  text-align: center;
  cursor: pointer;
}
.gdrive-cfg-link:hover {
  color: var(--text) !important;
  text-decoration: underline;
}

.gdrive-cfg-box {
  display: flex;
  gap: 6px;
  align-items: center;
}

.gdrive-cfg-input {
  flex: 1;
  min-width: 0;
  padding: 6px 8px !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text) !important;
  font-size: 11.5px;
}

.gdrive-connected-row {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.gdrive-acct {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.gdrive-acct strong {
  display: block;
  font-size: 12px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gdrive-acct small {
  display: block;
  font-size: 10.5px;
  color: var(--text-muted);
}

.gdrive-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #08c652;
  box-shadow: 0 0 8px rgba(8, 198, 82, 0.7);
  flex-shrink: 0;
}

.gdrive-acct-btns {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.gdrive-mini-btn {
  padding: 5px 9px !important;
  margin: 0 !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text) !important;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.gdrive-mini-btn.primary {
  background: rgba(41, 182, 224, 0.16) !important;
  border-color: rgba(41, 182, 224, 0.4) !important;
  color: #38bdf8 !important;
}
.gdrive-mini-btn.danger {
  color: #f87171 !important;
  border-color: rgba(248, 113, 113, 0.35) !important;
}

.gdrive-err-box {
  padding: 7px 9px;
  border-radius: 9px;
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.32);
  color: #fca5a5;
  font-size: 11px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}
.lemai-root[data-lemai-theme="light"] .gdrive-err-box {
  color: #b91c1c;
}

.upload-ico.drive {
  background: rgba(255, 255, 255, 0.08);
  color: #38bdf8;
}

.gdrive-svg-ico {
  display: inline-block;
  flex-shrink: 0;
  object-fit: contain;
}
.gdrive-svg-ico.sm { width: 15px; height: 15px; }
.gdrive-svg-ico.btn { width: 15px; height: 15px; }
.gdrive-svg-ico.menu { width: 18px; height: 18px; }
.gdrive-svg-ico.md { width: 20px; height: 20px; }
.gdrive-svg-ico.lg { width: 24px; height: 24px; }

.gdrive-icon-badge {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: #ffffff;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.16);
}

.drive-modal-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drive-chat-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.drive-chat-chip {
  display: inline-flex !important;
  align-items: center !important;
  gap: 6px;
  padding: 5px 10px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid var(--border) !important;
  background: rgba(41, 182, 224, 0.08) !important;
  color: var(--text) !important;
  font-size: 11.5px;
  cursor: pointer;
}
.drive-chat-chip:hover {
  border-color: rgba(41, 182, 224, 0.45) !important;
  background: rgba(41, 182, 224, 0.16) !important;
}

.drive-chip-badge {
  font-size: 9.5px;
  font-weight: 800;
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(41, 182, 224, 0.18);
  color: #38bdf8;
  flex-shrink: 0;
}
.drive-chip-badge.b-gdoc { background: rgba(59, 130, 246, 0.2); color: #60a5fa; }
.drive-chip-badge.b-sheet { background: rgba(34, 197, 94, 0.2); color: #4ade80; }
.drive-chip-badge.b-slides { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
.drive-chip-badge.b-pdf { background: rgba(239, 68, 68, 0.2); color: #f87171; }

.drive-chip-name {
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drive-chip-plus {
  font-size: 10.5px;
  font-weight: 700;
  color: #38bdf8;
}

.drive-saved-bar,
.drive-action-bar {
  margin-top: 6px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.drive-open-link {
  display: inline-flex;
  align-items: center;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid rgba(8, 198, 82, 0.38);
  background: rgba(8, 198, 82, 0.12);
  color: var(--accent-bright) !important;
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
.drive-open-link:hover {
  background: rgba(8, 198, 82, 0.22);
}

.drive-inline-btn {
  padding: 6px 12px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid rgba(41, 182, 224, 0.45) !important;
  background: rgba(41, 182, 224, 0.14) !important;
  color: #38bdf8 !important;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.drive-inline-btn:hover:not(:disabled) {
  background: rgba(41, 182, 224, 0.24) !important;
}

.drive-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(6px);
  display: grid;
  place-items: center;
  padding: 16px;
}

.drive-modal {
  width: min(560px, 100%);
  max-height: min(82vh, 620px);
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  background: var(--bg-popover);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  overflow: hidden;
}

.drive-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
}
.drive-modal-head strong {
  display: block;
  font-size: 14.5px;
  color: var(--text);
}
.drive-modal-head small {
  display: block;
  font-size: 11.5px;
  color: var(--text-muted);
}

.drive-modal-x {
  width: 30px;
  height: 30px;
  border-radius: 9px !important;
  border: 1px solid var(--border) !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-size: 18px;
  cursor: pointer;
}
.drive-modal-x:hover {
  color: var(--text) !important;
  background: var(--bg-pill-hover) !important;
}

.drive-modal-search {
  display: flex;
  gap: 8px;
  padding: 11px 16px;
  border-bottom: 1px solid var(--border);
}

.drive-search-input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px !important;
  border-radius: 10px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text) !important;
  font-size: 13px;
}

.drive-search-btn {
  padding: 0 14px !important;
  margin: 0 !important;
  border-radius: 10px !important;
  border: none !important;
  background: linear-gradient(135deg, #26a99c 0%, #29b6e0 100%) !important;
  color: #ffffff !important;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}

.drive-modal-err {
  margin: 10px 16px 0;
}

.drive-modal-list {
  flex: 1;
  min-height: 180px;
  overflow-y: auto;
  scrollbar-width: none;
  padding: 10px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.drive-modal-list::-webkit-scrollbar { display: none; }

.drive-empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}

.drive-file-row {
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: flex-start !important;
  gap: 10px;
  padding: 9px 11px !important;
  margin: 0 !important;
  border-radius: 12px !important;
  border: 1px solid var(--border) !important;
  background: rgba(255, 255, 255, 0.025) !important;
  color: var(--text) !important;
  text-align: left !important;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.drive-file-row:hover:not(:disabled) {
  background: var(--bg-pill-hover) !important;
  border-color: rgba(41, 182, 224, 0.4) !important;
}
.drive-file-row:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.drive-file-meta {
  flex: 1;
  min-width: 0;
}
.drive-file-meta strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drive-file-meta small {
  display: block;
  font-size: 11px;
  color: var(--text-muted);
}

.drive-file-act {
  font-size: 11.5px;
  font-weight: 700;
  color: #38bdf8;
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .workspace-grid { flex-direction: column; }
  .lemai-root.has-studio .app-shell { flex: 0 0 46%; max-width: none; border-right: none; border-bottom: 1px solid var(--border); }
}

@media (max-width: 640px) {
  .sidebar-rail { width: 48px; padding: 12px 0 14px; }
  .rail-logo { width: 28px; height: 28px; }
  .rail-icon-btn { width: 36px; height: 36px; }
  .rail-drawer { left: 56px; width: calc(100vw - 68px); }
  .composer-dock { padding: 8px 12px 10px; }
  .composer-pill { padding: 7px 9px 7px 12px; gap: 6px; }
  .send-btn { width: 38px; height: 38px; }
  .top-right-controls { top: 12px; right: 12px; gap: 6px; }
  .perm-btn { height: 38px; padding: 0 11px !important; }
  .perm-label { display: none; }
  .perm-popover { width: min(300px, calc(100vw - 24px)); }
  .exit-btn { width: 38px; height: 38px; }
  .model-popover { right: 0; width: min(290px, 100%); }
  .bubble-stack { max-width: 90%; }
}

/* ---------- Custom Local Models & Add Model Modal ---------- */
.model-section-label {
  padding: 4px 10px 2px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.custom-model-row {
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: 9px;
}
.custom-model-row:hover,
.custom-model-row.selected {
  background: var(--bg-pill-hover);
}
.custom-model-btn {
  flex: 1;
  min-width: 0;
  background: transparent !important;
}
.custom-model-btn:hover,
.custom-model-btn.selected {
  background: transparent !important;
}
.model-opt-title-row {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
}
.model-opt-tag {
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(41, 182, 224, 0.16);
  color: #38bdf8;
  flex-shrink: 0;
}
.model-opt-del {
  width: 24px !important;
  height: 24px !important;
  margin-right: 4px !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 6px !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.65;
  flex-shrink: 0;
}
.model-opt-del:hover {
  opacity: 1;
  background: rgba(239, 68, 68, 0.16) !important;
  color: #f87171 !important;
}

.add-model-btn {
  width: 100% !important;
  height: auto !important;
  display: flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 7px 10px !important;
  margin: 0 !important;
  border-radius: 9px !important;
  border: 1px dashed var(--border) !important;
  background: transparent !important;
  color: var(--accent-bright) !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.add-model-btn:hover {
  background: var(--bg-pill-hover) !important;
  border-color: var(--accent-bright) !important;
}
.add-model-btn small {
  margin-left: auto;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-muted);
}

.add-model-modal {
  width: min(580px, 100%);
  max-height: min(86vh, 680px);
}
.am-head-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: linear-gradient(135deg, rgba(38, 169, 156, 0.22), rgba(41, 182, 224, 0.22));
  color: #38bdf8;
  flex-shrink: 0;
}
.am-tabs {
  display: flex;
  gap: 6px;
  padding: 10px 16px 0;
  border-bottom: 1px solid var(--border);
}
.am-tab {
  padding: 8px 14px !important;
  margin: 0 !important;
  border: none !important;
  border-bottom: 2px solid transparent !important;
  border-radius: 8px 8px 0 0 !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.am-tab:hover {
  color: var(--text) !important;
}
.am-tab.active {
  color: var(--text) !important;
  border-bottom-color: #29b6e0 !important;
}

.am-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.am-section-note {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.4;
}
.am-preset-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.am-preset-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--bg);
}
.am-preset-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.am-preset-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.am-preset-meta strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.am-preset-meta small {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.am-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(38, 169, 156, 0.18);
  color: #2dd4bf;
}
.am-size {
  font-size: 10.5px;
  color: var(--text-muted);
}
.am-add-btn {
  padding: 6px 12px !important;
  margin: 0 !important;
  border-radius: 9px !important;
  border: 1px solid rgba(41, 182, 224, 0.4) !important;
  background: rgba(41, 182, 224, 0.14) !important;
  color: #38bdf8 !important;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
}
.am-add-btn:hover {
  background: rgba(41, 182, 224, 0.25) !important;
}
.am-add-btn.added {
  border-color: var(--border) !important;
  background: var(--bg-pill) !important;
  color: var(--text) !important;
}

.am-divider {
  height: 1px;
  background: var(--border);
  margin: 4px 0;
}
.am-expand-btn {
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  padding: 7px 10px !important;
  margin: 0 !important;
  border-radius: 9px !important;
  border: 1px solid var(--border) !important;
  background: transparent !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.am-expand-btn:hover {
  background: var(--bg-pill-hover) !important;
}

.am-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.am-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}
.am-field > span {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
}
.am-field-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.am-field-sm {
  flex: 0 0 150px;
}
.am-select {
  height: 36px;
}
.am-url-row {
  display: flex;
  gap: 8px;
}
.am-scan-btn {
  height: 36px;
  white-space: nowrap;
}
.am-submit-btn {
  height: 36px;
  padding: 0 16px !important;
}
.am-form-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 2px;
}
.am-server-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.am-server-pill {
  padding: 5px 11px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text-muted) !important;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.am-server-pill:hover {
  color: var(--text) !important;
}
.am-server-pill.active {
  border-color: #29b6e0 !important;
  background: rgba(41, 182, 224, 0.16) !important;
  color: #38bdf8 !important;
}
.am-hint {
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.35;
}
.am-found-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
}
.add-model-modal .drive-search-input::placeholder {
  color: var(--text-muted);
  opacity: 0.72;
}

/* ---------- Collapsible <think> Thought Process Dropdown ---------- */
.think-details {
  width: 100%;
  margin-bottom: 6px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--bg-pill);
  overflow: hidden;
}
.think-summary {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 11px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
  list-style: none;
}
.think-summary::-webkit-details-marker { display: none; }
.think-summary:hover { color: var(--text); }
.think-ico { color: #38bdf8; flex-shrink: 0; }
.think-chev {
  margin-left: auto;
  font-size: 11px;
  transition: transform 0.16s ease;
}
.think-details:not([open]) .think-chev { transform: rotate(-90deg); }
.think-pulse {
  color: #38bdf8;
  animation: thinkPulse 1.3s ease-in-out infinite;
}
@keyframes thinkPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}
.think-body {
  padding: 8px 12px 10px;
  border-top: 1px solid var(--border);
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
  white-space: pre-wrap;
  max-height: 260px;
  overflow-y: auto;
}

/* ---------- Clear Model Loading / Error Status Banner ---------- */
.composer-status-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 13px;
  margin-bottom: 8px;
  border-radius: 13px;
  border: 1px solid var(--border);
  background: var(--bg-popover);
  font-size: 12px;
}
.composer-status-banner.loading {
  border-color: rgba(41, 182, 224, 0.35);
}
.composer-status-banner.error {
  border-color: rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.08);
}
.csb-spinner {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid rgba(41, 182, 224, 0.25);
  border-top-color: #29b6e0;
  animation: csbSpin 0.85s linear infinite;
  flex-shrink: 0;
}
@keyframes csbSpin {
  to { transform: rotate(360deg); }
}
.csb-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.csb-copy strong { font-size: 12.5px; color: var(--text); }
.csb-copy small { font-size: 11px; color: var(--text-muted); }
.csb-bar {
  width: 90px;
  height: 6px;
  border-radius: 999px;
  background: var(--bg);
  overflow: hidden;
  flex-shrink: 0;
}
.csb-bar-fill {
  height: 100%;
  background: linear-gradient(90deg, #26a99c, #29b6e0);
  transition: width 0.2s ease;
}
.csb-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.csb-btn {
  padding: 5px 10px !important;
  margin: 0 !important;
  border-radius: 8px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg-pill) !important;
  color: var(--text) !important;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.csb-btn.primary {
  border-color: transparent !important;
  background: linear-gradient(135deg, #26a99c 0%, #29b6e0 100%) !important;
  color: #ffffff !important;
}
.composer-pill.is-loading-locked {
  opacity: 0.74;
}
.composer-pill.is-loading-locked .composer-input {
  cursor: not-allowed;
}

/* ---------- Model Load Error Popup (Sad Laptop + X) ---------- */
.err-popup-modal {
  width: min(440px, 100%);
}
.err-popup-body {
  padding: 26px 24px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}
.sad-laptop-wrap {
  margin-bottom: 4px;
}
.err-popup-title {
  margin: 0 !important;
  font-size: 19px;
  font-weight: 700;
  color: var(--text);
}
.err-popup-msg {
  margin: 0 !important;
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--text-muted);
  max-width: 340px;
}
.err-detail-toggle {
  border: none !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-size: 11.5px;
  cursor: pointer;
  padding: 2px 6px !important;
}
.err-detail-toggle:hover { color: var(--text) !important; }
.err-detail-box {
  width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  text-align: left;
  word-break: break-word;
  max-height: 96px;
  overflow-y: auto;
}
.err-popup-actions {
  width: 100%;
  display: flex;
  gap: 10px;
  margin-top: 8px;
}
.err-btn {
  flex: 1;
  height: 40px;
  border-radius: 11px !important;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.err-btn.secondary {
  border: 1px solid var(--border) !important;
  background: var(--bg-pill) !important;
  color: var(--text) !important;
}
.err-btn.secondary:hover {
  background: var(--bg-pill-hover) !important;
}
.err-btn.primary {
  border: none !important;
  background: linear-gradient(135deg, #26a99c 0%, #29b6e0 100%) !important;
  color: #ffffff !important;
}

/* ---------- First-Time Welcome Modal (Polished 2-Step UI) ---------- */
.welcome-backdrop {
  background: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(12px);
}
.welcome-modal {
  width: min(620px, 100%);
  max-height: min(88vh, 720px);
  border-radius: 24px !important;
  border: 1px solid rgba(255, 255, 255, 0.1) !important;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(41, 182, 224, 0.08) !important;
  animation: welcomePop 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
@keyframes welcomePop {
  from { opacity: 0; transform: translateY(10px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.welcome-hero {
  position: relative;
  flex-shrink: 0;
  padding: 18px 24px 14px;
  border-bottom: 1px solid var(--border);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.welcome-hero-glow {
  position: absolute;
  top: -60px;
  left: -30px;
  width: 280px;
  height: 180px;
  background: radial-gradient(circle, rgba(41, 182, 224, 0.22) 0%, rgba(38, 169, 156, 0.08) 45%, transparent 72%);
  pointer-events: none;
}
.welcome-hero-top {
  position: relative;
  display: flex;
  align-items: center;
  gap: 16px;
}
.welcome-logo-ring {
  width: 54px;
  height: 54px;
  padding: 3px;
  border-radius: 16px;
  background: linear-gradient(135deg, rgba(38, 169, 156, 0.7), rgba(41, 182, 224, 0.7));
  box-shadow: 0 8px 24px rgba(41, 182, 224, 0.22);
  flex-shrink: 0;
}
.welcome-logo {
  width: 100%;
  height: 100%;
  border-radius: 13px;
  object-fit: cover;
  display: block;
}
.welcome-hero-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.welcome-eyebrow {
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #38bdf8;
}
.welcome-hero-text h2 {
  margin: 0 !important;
  font-size: 21px;
  font-weight: 750;
  letter-spacing: -0.02em;
  color: var(--text);
  line-height: 1.2;
}
.welcome-hero-text p {
  margin: 2px 0 0 !important;
  font-size: 13px;
  color: var(--text-muted);
  line-height: 1.4;
}

.welcome-stepper {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
}
.ws-step {
  display: inline-flex !important;
  align-items: center !important;
  gap: 8px !important;
  padding: 5px 12px 5px 6px !important;
  margin: 0 !important;
  border-radius: 999px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  color: var(--text-muted) !important;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
}
.ws-step.active {
  border-color: rgba(41, 182, 224, 0.55) !important;
  background: rgba(41, 182, 224, 0.12) !important;
  color: var(--text) !important;
}
.ws-step.done {
  border-color: rgba(38, 169, 156, 0.45) !important;
  color: var(--text) !important;
}
.ws-num {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  background: var(--bg-pill);
  color: var(--text-muted);
}
.ws-step.active .ws-num {
  background: linear-gradient(135deg, #26a99c, #29b6e0);
  color: #ffffff;
}
.ws-step.done .ws-num {
  background: rgba(38, 169, 156, 0.25);
  color: #2dd4bf;
}
.ws-line {
  flex: 1;
  height: 2px;
  border-radius: 999px;
  background: var(--border);
  transition: background 0.2s ease;
}
.ws-line.filled {
  background: linear-gradient(90deg, #26a99c, #29b6e0);
}

.welcome-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  padding: 14px 24px 18px;
}
.welcome-body::-webkit-scrollbar { display: none; }
.welcome-pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.welcome-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.welcome-sec-head strong {
  display: block;
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}
.welcome-sec-hint {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-muted);
}

.welcome-seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 999px;
  background: var(--bg);
  border: 1px solid var(--border);
  gap: 2px;
}
.welcome-seg-btn {
  padding: 5px 12px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 999px !important;
  background: transparent !important;
  color: var(--text-muted) !important;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.welcome-seg-btn.active {
  background: var(--bg-pill-hover) !important;
  color: var(--text) !important;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
}

.welcome-perm-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.wp-row {
  width: 100% !important;
  display: flex !important;
  align-items: center !important;
  gap: 12px !important;
  padding: 9px 14px !important;
  margin: 0 !important;
  border-radius: 14px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  text-align: left !important;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.wp-row:hover {
  border-color: rgba(41, 182, 224, 0.4) !important;
  background: var(--bg-pill) !important;
}
.wp-row.on {
  border-color: rgba(41, 182, 224, 0.28) !important;
}
.wp-ico {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.wp-ico.teal { background: rgba(38, 169, 156, 0.16); color: #2dd4bf; }
.wp-ico.cyan { background: rgba(41, 182, 224, 0.16); color: #38bdf8; }
.wp-ico.blue { background: rgba(96, 165, 250, 0.16); color: #60a5fa; }
.wp-ico.violet { background: rgba(167, 139, 250, 0.16); color: #c084fc; }
.wp-ico.amber { background: rgba(251, 191, 36, 0.16); color: #fbbf24; }

.wp-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.wp-copy strong {
  font-size: 13px;
  font-weight: 650;
  color: var(--text);
}
.wp-copy small {
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.3;
}

.wp-switch {
  width: 38px;
  height: 22px;
  border-radius: 999px;
  padding: 2px;
  background: var(--bg-pill-hover);
  border: 1px solid var(--border);
  display: inline-flex;
  align-items: center;
  transition: background 0.18s ease, border-color 0.18s ease;
  flex-shrink: 0;
}
.wp-switch.on {
  background: linear-gradient(135deg, #26a99c, #29b6e0);
  border-color: transparent;
}
.wp-knob {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transform: translateX(0);
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
.wp-switch.on .wp-knob {
  transform: translateX(16px);
}

.wm-group-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  margin-top: 4px;
}
.welcome-model-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 540px) {
  .welcome-model-grid { grid-template-columns: 1fr; }
}
.welcome-model-card {
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-start !important;
  gap: 6px !important;
  padding: 13px 14px !important;
  margin: 0 !important;
  border-radius: 14px !important;
  border: 1px solid var(--border) !important;
  background: var(--bg) !important;
  text-align: left !important;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease;
}
.welcome-model-card:hover {
  border-color: rgba(41, 182, 224, 0.45) !important;
  background: var(--bg-pill) !important;
}
.welcome-model-card.selected {
  border-color: #29b6e0 !important;
  background: rgba(41, 182, 224, 0.1) !important;
  box-shadow: 0 0 0 1px rgba(41, 182, 224, 0.3);
}
.wm-top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.wm-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.welcome-model-card strong {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text);
}
.wm-rec {
  font-size: 9.5px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(38, 169, 156, 0.18);
  color: #2dd4bf;
}
.wm-radio {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1.5px solid var(--border);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 800;
  color: #ffffff;
  flex-shrink: 0;
  transition: all 0.15s ease;
}
.wm-radio.checked {
  border-color: transparent;
  background: linear-gradient(135deg, #26a99c, #29b6e0);
}
.wm-sub {
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.35;
}
.wm-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  padding-top: 2px;
}
.wm-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-pill);
  color: var(--text-muted);
}
.wm-pill.fit.great { background: rgba(38, 169, 156, 0.18); color: #2dd4bf; }
.wm-pill.fit.ok { background: rgba(251, 191, 36, 0.16); color: #fbbf24; }
.wm-pill.fit.heavy { background: rgba(239, 68, 68, 0.16); color: #f87171; }
.wm-rec.best {
  background: linear-gradient(135deg, rgba(38, 169, 156, 0.3), rgba(41, 182, 224, 0.3));
  color: #7dd3fc;
}
.device-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 14px;
  border-radius: 14px;
  border: 1px solid rgba(41, 182, 224, 0.3);
  background: rgba(41, 182, 224, 0.07);
}
.device-card.tier-low { border-color: rgba(251, 191, 36, 0.35); background: rgba(251, 191, 36, 0.06); }
.device-scan { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-muted); }
.device-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.device-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.device-title strong { font-size: 13px; color: var(--text); }
.device-title small, .device-note { font-size: 11.5px; color: var(--text-muted); line-height: 1.35; }
.device-use-btn {
  padding: 6px 12px !important;
  margin: 0 !important;
  border: none !important;
  border-radius: 9px !important;
  background: linear-gradient(135deg, #26a99c, #29b6e0) !important;
  color: #fff !important;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.device-ok { font-size: 12px; font-weight: 700; color: #2dd4bf; }
.wm-pill.subtle {
  background: transparent;
  border: 1px solid var(--border);
}

.welcome-foot {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 24px;
  border-top: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.015);
}
.welcome-foot-note {
  font-size: 12px;
  color: var(--text-muted);
}
.welcome-back-btn {
  height: 38px;
  padding: 0 14px !important;
  margin: 0 !important;
  border-radius: 11px !important;
  border: 1px solid var(--border) !important;
  background: transparent !important;
  color: var(--text) !important;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.welcome-back-btn:hover {
  background: var(--bg-pill-hover) !important;
}
.welcome-start-btn {
  height: 40px;
  padding: 0 20px !important;
  border-radius: 11px !important;
  font-size: 13px !important;
  box-shadow: 0 6px 18px rgba(41, 182, 224, 0.25);
}
</style>
