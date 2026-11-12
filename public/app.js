import { defaultModel, imageModels, generationSizes, generationRatios, zImageDimensions, imagePoints } from "./image-models.js?v=2.2.0";
import { parsePages, mergePageOutputs } from "./page-content.js";
import { makeDownloadUrl, safeDownloadName } from "./download.js";
import { needsEnrichment, contentLength } from "./content-policy.js";

function pageReady(page) {
  return Boolean(page?.title.trim() && page?.content.trim()) || Boolean(page && needsEnrichment(page, state.contentPolicy));
}
async function enrichSelectedContent(ids, force = false) {
  for (const mod of state.customModules.filter(p => ids.includes(p.id))) {
    const policy = force ? "enrich" : state.contentPolicy;
    if (!needsEnrichment(mod, policy)) continue;
    const result = await getJson("/api/enrich-content", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: mod.title, content: mod.content, policy }) });
    if (result.enriched) Object.assign(mod, { ...result, originalTitle: mod.originalTitle ?? mod.title });
  }
  if (state.customMode === "pages") updateCustomWorkspace(); else renderCustomModules();
}

function contentDraftKey(itemId) { return [state.activeContentPackId, state.selectedPlanId, itemId].join(":"); }
async function loadPresetDraft(itemId) {
  const dialog = document.querySelector("#contentDraftDialog");
  const status = dialog.querySelector("#contentDraftStatus");
  const fields = dialog.querySelector("#contentDraftFields");
  const save = dialog.querySelector("#saveContentDraft");
  save.disabled = true; fields.replaceChildren(); status.textContent = "正在准备文案…";
  const key = contentDraftKey(itemId);
  const result = await getJson("/api/prepare-preset", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentPackId: state.activeContentPackId, planId: state.selectedPlanId, itemId }) });
  if (document.querySelector("#draftItemSelect").value !== itemId) return;
  const draft = structuredClone(state.contentDrafts[key] || result.draft);
  const editors = [];
  for (const [name, label] of [["translation","白话大意"],["annotations","字词注释（每行一条）"],["theme","主题理解"],["studyNotes","理解要点（每行一条）"]]) {
    if (!draft[name]) continue;
    const field = document.createElement("label"); field.textContent = label;
    const input = document.createElement("textarea"); input.value = Array.isArray(draft[name]) ? draft[name].join("\n") : draft[name];
    const limits = draft.limits || {};
    input.maxLength = name === 'translation' ? (limits.translation || 120) : name === 'theme' ? (limits.theme || 35) : name === 'annotations' ? 100 : 70; field.append(input); fields.append(field);
    editors.push(() => { draft[name] = Array.isArray(draft[name]) ? input.value.split("\n").map(s=>s.trim()).filter(Boolean) : input.value; });
  }
  for (const exercise of draft.exercises || []) {
    const section = document.createElement("fieldset"), legend = document.createElement("legend");
    legend.textContent = exercise.id + " · " + exercise.question; section.append(legend);
    for (const [name,label] of [["answer","答案"],["explanation","解析"]]) {
      const field = document.createElement("label");field.textContent=label;
      const input = document.createElement("textarea");input.value=exercise[name];input.maxLength=state.activeContentPackId === 'primary_poems_75' ? 400 : (draft.limits?.[name] || 90);
      input.readOnly=state.activeContentPackId==="primary_poems_75";
      field.append(input);section.append(field);editors.push(()=>exercise[name]=input.value);
    }
    fields.append(section);
  }
  if (!editors.length) fields.textContent = "这个方案直接使用原文和已有资料，没有需要补写的文案。";
  status.textContent = result.notice;
  save.disabled = false;
  save.onclick = async () => {
    save.disabled = true;
    try {
      editors.forEach(fn=>fn());
      const saved = await getJson("/api/prepare-preset", {method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({contentPackId:state.activeContentPackId,planId:state.selectedPlanId,itemId,draft})});
      state.contentDrafts[key] = saved.draft; status.textContent = "文案已保存，本方案生成时会使用这些内容。";
    } catch(error) { status.textContent=error.message; } finally { save.disabled=false; }
  };
}

function newPage() { return { id: crypto.randomUUID(), title: '', content: '', visualNotes: '', mode: 'pages' }; }
function restorePageDraft() {
  const owner = localStorage.getItem('username') || 'guest';
  if (state.draftOwner === owner) return;
  const guestPages = state.draftOwner === 'guest' && owner !== 'guest' && state.pageDrafts.some(p=>p.title || p.content) ? state.pageDrafts : null;
  state.draftOwner = owner; state.pageDrafts = [newPage()]; state.activePage = 0;
  state.contentDrafts = {};
  state.autoModules = []; state.customModules = []; state.generatedOutputs = []; state.filePagesImported = false;
  try {
    const draft = JSON.parse(sessionStorage.getItem(`page-draft:${owner}`) || 'null');
    if (draft?.pages?.length > 0 && draft.pages.length <= 50 && draft.pages.every(p => typeof p.id === 'string' && typeof p.title === 'string' && typeof p.content === 'string')) {
      state.pageDrafts = draft.pages; state.activePage = draft.activePage || 0;
    }
  } catch { /* A malformed session draft must not prevent startup. */ }
  if (guestPages) state.pageDrafts = guestPages;
  return true;
}
function replacePages(pages) {
  if (state.pageDrafts.some(p => p.title || p.content || p.visualNotes) && !confirm('导入将替换当前页面内容。是否继续？')) return false;
  state.pageDrafts = pages; state.activePage = 0;
  updateCustomWorkspace(); return true;
}
function setCustomMode(mode) {
  if (state.isGenerating || state.isPreparing || mode === state.customMode) return;
  if (state.customMode === 'auto') state.autoModules = state.customModules;
  state.customMode = mode;
  state.customModules = mode === 'pages' ? state.pageDrafts : state.autoModules;
  state.selectedCustomModuleIds = new Set(state.customModules.map(p => p.id));
  updateCustomWorkspace();
  if (mode === 'auto') renderCustomModules();
}
function pageCost() { return imagePoints(state.selectedModel, state.selectedImageSize); }
function availableSizes() { return generationSizes(state.config.provider, state.selectedModel); }
function validPageLength(page) { return page.textMode === 'summarize' || contentLength(page.content) <= 800; }
function updateSeriesActions() {
  const all = document.querySelector('#generateSeries'), one = document.querySelector('#generateCurrent');
  if (!all) return;
  const autoButton = document.querySelector('#generateAuto');
  autoButton.hidden = state.customMode !== 'auto'; autoButton.disabled = !canGenerate();
  autoButton.textContent = `生成已选 ${estimateOutputCount()} 张 · ${estimateOutputCount() * pageCost()} 积分`;
  all.hidden = state.customMode !== 'pages'; one.hidden = state.customMode !== 'pages';
  const p = state.pageDrafts[state.activePage], count = state.pageDrafts.length;
  const ready = state.activeSourceTab === 'custom' && state.customMode === 'pages';
  all.textContent = `生成整套 ${count} 张 · ${count * pageCost()} 积分`;
  one.textContent = `仅生成当前页 · ${pageCost()} 积分`;
  all.disabled = !ready || state.isGenerating || state.isPreparing || state.pageDrafts.some(p => !pageReady(p) || !validPageLength(p)) || !state.config.hasApiKey && state.config.provider !== 'mock';
  one.disabled = !ready || state.isGenerating || state.isPreparing || !pageReady(p) || !validPageLength(p);
  document.querySelector('#seriesCost').textContent = state.isGenerating ? '正在生成，请保持页面打开…' : '未生成成功的图片退还积分';
  document.querySelectorAll('#customContentPane input, #customContentPane textarea, #customContentPane select, #customContentPane button, #pageOutline button').forEach(el => {
    if (state.isGenerating || state.isPreparing) {
      if (!el.dataset.generationLocked) el.dataset.previousDisabled = String(el.disabled);
      el.dataset.generationLocked = 'true'; el.disabled = true;
    }
  });
}
function updateCustomWorkspace(fillEditor = true) {
  if (!state.isPreparing && !state.isGenerating) document.querySelectorAll('[data-generation-locked]').forEach(el => {
    el.disabled = el.dataset.previousDisabled === 'true'; delete el.dataset.generationLocked; delete el.dataset.previousDisabled;
  });
  const custom = state.activeSourceTab === 'custom', pages = state.customMode === 'pages';
  document.querySelector('#customTitle').textContent = pages ? '编辑页面内容' : '自定义内容';
  document.querySelector('#bulkPages').hidden = !pages;
  els.customItemCount.hidden = pages;
  document.querySelector('#pageOutline').hidden = !custom || !pages;
  document.querySelector('#seriesActions').hidden = !custom;
  document.querySelector('.app-shell').classList.toggle('is-series', custom && pages);
  for (const [id, selected] of [['sourceText',state.inputSource === 'text'],['sourceFile',state.inputSource === 'file'],['modeAuto',!pages],['modePages',pages]]) document.getElementById(id).setAttribute('aria-pressed', String(selected));
  document.querySelector('#fileSourcePanel').hidden = state.inputSource !== 'file';
  document.querySelector('#autoTextPanel').hidden = pages || state.inputSource !== 'text';
  document.querySelector('#pageEditor').hidden = !pages || state.inputSource === 'file' && !state.filePagesImported;
  document.querySelector('#pageCountLabel').hidden = !pages;
  els.customModuleList.hidden = pages;
  document.querySelector('#modeDescription').textContent = pages ? '每页对应一张图片，不再拆分' : '短主题可丰富，500 字以内不自动拆页';
  if (pages) {
    state.customModules = state.pageDrafts;
    state.selectedCustomModuleIds = new Set(state.pageDrafts.map(p => p.id));
    state.activePage = Math.max(0, Math.min(state.activePage, state.pageDrafts.length - 1));
    const current = state.pageDrafts[state.activePage];
    try { sessionStorage.setItem(`page-draft:${state.draftOwner || 'guest'}`, JSON.stringify({pages:state.pageDrafts,activePage:state.activePage})); } catch { /* Editing remains available when storage is full. */ }
    document.querySelector('#pageCount').value = state.pageDrafts.length;
    document.querySelector('#outlineCount').textContent = `${state.pageDrafts.length} 张`;
    els.customItemCount.textContent = `${state.pageDrafts.length} 张图`;
    document.querySelector('#editingPageLabel').textContent = `第 ${state.activePage + 1} 张 / 共 ${state.pageDrafts.length} 张`;
    const list = document.querySelector('#pageList'); list.replaceChildren();
    state.pageDrafts.forEach((p, i) => {
      const button = document.createElement('button'); button.type = 'button';
      button.className = 'page-list-item'; button.setAttribute('aria-current', String(i === state.activePage));
      button.innerHTML = `<span class="page-number">${String(i+1).padStart(2,'0')}</span><span><strong>${escapeHtml(p.title || '未命名图片')}</strong><small>${p.content.trim() ? `${Array.from(p.content.replace(/\s/gu,'')).length} 字 · 已填写` : '待填写内容'}</small></span>`;
      button.addEventListener('click', () => {state.activePage = i; updateCustomWorkspace();}); list.append(button);
    });
    if (fillEditor) { document.querySelector('#pageTitle').value = current.title; document.querySelector('#pageBody').value = current.content; document.querySelector('#pageVisual').value = current.visualNotes || ''; }
    document.querySelector('#pageWordCount').textContent = `${Array.from(current.content.replace(/\s/gu,'')).length} 字${current.content.length > 500 ? ' · 内容较多，建议精简后生成' : ''}`;
    document.querySelector('#pageUp').disabled = state.activePage === 0;
    document.querySelector('#pageDown').disabled = state.activePage === state.pageDrafts.length - 1;
    document.querySelector('#pageDelete').disabled = state.pageDrafts.length === 1;
    document.querySelector('#addPage').disabled = state.pageDrafts.length >= 50;
  }
  const select = document.querySelector('#compactStyleSelect');
  document.querySelector('#contentPolicy').value = state.contentPolicy;
  if (pages) {
    const current = state.pageDrafts[state.activePage];
    document.querySelector('#pageTextMode').value = current.textMode || 'verbatim';
    document.querySelector('#restorePageSource').hidden = !current.enriched;
    document.querySelector('#enrichmentStatus').textContent = current.enriched ? '已补充，可继续编辑；生图时不再扩写' : '';
    document.querySelector('#enrichPage').disabled = state.isPreparing || state.isGenerating || current.enriched || !contentLength(current.content || current.title);
  }
  if (select.options.length !== state.styles.length) select.replaceChildren(...state.styles.map(style => new Option(style.name, style.id)));
  select.value = state.selectedStyleId;
  document.querySelector('#seriesModel').value = state.selectedModel;
  document.querySelector('#seriesRatio').value = state.selectedRatio;
  const sizes = document.querySelector('#seriesSize');
  sizes.replaceChildren(...availableSizes().map(v=>new Option(state.selectedModel === 'z-image-turbo' ? v + ' · ' + zImageDimensions(state.selectedRatio, v).replace('x','×') : v,v)));
  sizes.value = state.selectedImageSize;
  updateSelectionCount();
}
function logToServer(message) {
  fetch("/api/log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message })
  }).catch(() => {});
}
window.onerror = function(message, source, lineno, colno, error) {
  logToServer(`GLOBAL ERROR: ${message} at ${source}:${lineno}:${colno} - Stack: ${error ? error.stack : ""}`);
};
window.onunhandledrejection = function(event) {
  logToServer(`GLOBAL REJECTION: ${event.reason} - Stack: ${event.reason ? event.reason.stack : ""}`);
};

function parseDbDate(dateStr) {
  if (!dateStr) return new Date();
  if (typeof dateStr === "string" && !dateStr.includes("T") && !dateStr.includes("Z")) {
    return new Date(dateStr.replace(" ", "T") + "Z");
  }
  return new Date(dateStr);
}


/** Boss fills this later — one obvious placeholder for Xiaohongshu contact. */
// 老板补上小红书号后填在这里（例如 "小红书号：12345678"）；留空时引导弹窗和注册页都会隐藏小红书入口。
const XHS_PLACEHOLDER = "";
const WECHAT_ID = "zfc580";

/** Homepage + auth-guide sample strip. Order: scene, recite, explain, review, then math 4. */
const SAMPLE_GALLERY_ITEMS = [
  { file: "p-poem_scene_illustration.jpg", planId: "poem_scene_illustration", topic: "poem", topicLabel: "古诗", subject: "静夜思" },
  { file: "p-poem_recite_checkin.jpg", planId: "poem_recite_checkin", topic: "poem", topicLabel: "古诗", subject: "静夜思" },
  { file: "p-poem_explain_card.jpg", planId: "poem_explain_card", topic: "poem", topicLabel: "古诗", subject: "静夜思" },
  { file: "p-poem_review_card.jpg", planId: "poem_review_card", topic: "poem", topicLabel: "古诗", subject: "静夜思" },
  { file: "m-knowledge_flash_card.jpg", planId: "knowledge_flash_card", topic: "math", topicLabel: "数学", subject: "凑十法" },
  { file: "m-knowledge_example_explain.jpg", planId: "knowledge_example_explain", topic: "math", topicLabel: "数学", subject: "凑十法" },
  { file: "m-knowledge_daily_practice.jpg", planId: "knowledge_daily_practice", topic: "math", topicLabel: "数学", subject: "凑十法" },
  { file: "m-knowledge_visual_explain.jpg", planId: "knowledge_visual_explain", topic: "math", topicLabel: "数学", subject: "凑十法" }
];

const SAMPLE_PLAN_NAMES = {
  poem_scene_illustration: "诗意插画图",
  poem_recite_checkin: "背诵自测图",
  poem_explain_card: "注释译文讲解图",
  poem_review_card: "收藏复习图",
  knowledge_flash_card: "知识速记图",
  knowledge_example_explain: "例题讲解图",
  knowledge_daily_practice: "随堂自测图",
  knowledge_visual_explain: "知识图解图"
};

function sampleCaption(item) {
  const planName = SAMPLE_PLAN_NAMES[item.planId] || item.planId;
  return `${item.subject} · ${planName}`;
}

function sampleSrc(item) {
  return `/samples/${item.file}`;
}

function buildSampleCard(item, { compact = false } = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sample-card";
  btn.dataset.topic = item.topic;
  btn.dataset.planId = item.planId;
  btn.setAttribute("role", "listitem");
  btn.setAttribute("aria-label", sampleCaption(item));
  const img = document.createElement("img");
  img.src = sampleSrc(item);
  img.alt = sampleCaption(item);
  img.width = compact ? 72 : 120;
  img.height = compact ? 96 : 160;
  img.loading = "lazy";
  img.onerror = () => {
    btn.classList.add("is-placeholder");
    img.removeAttribute("src");
  };
  btn.append(img);
  if (!compact) {
    const caption = document.createElement("span");
    caption.className = "sample-caption";
    caption.textContent = sampleCaption(item);
    btn.append(caption);
  }
  btn.addEventListener("click", () => showImagePreview(sampleSrc(item), sampleCaption(item)));
  return btn;
}

function renderAuthGuideSamples() {
  const wrap = document.getElementById("authGuideSamples");
  if (!wrap) return;
  wrap.innerHTML = "";
  // Show all 8; scrollable. Spec allows at least 4.
  for (const item of SAMPLE_GALLERY_ITEMS) {
    wrap.append(buildSampleCard(item, { compact: true }));
  }
}

function applyXhsPlaceholders() {
  for (const id of ["guideXhsId", "registerXhsId"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = XHS_PLACEHOLDER;
  }
  for (const id of ["guideXhsCard", "registerXhsHelper", "guideXhsPhrase"]) {
    const el = document.getElementById(id);
    if (el) el.hidden = !XHS_PLACEHOLDER;
  }
  const wechatEls = ["guideWechatId", "wechatIdVal"];
  for (const id of wechatEls) {
    const el = document.getElementById(id);
    if (el) el.textContent = WECHAT_ID;
  }
}

function copyText(value, okMsg) {
  const text = String(value || "").trim();
  if (!text) return;
  const done = () => showNotification(okMsg);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => {
      showNotification("复制失败，请手动选择复制。");
    });
  } else {
    showNotification("复制失败，请手动选择复制。");
  }
}

const state = {
  contentPacks: [],
  generationPlans: [],
  items: [],
  filteredItems: [],
  styles: [],
  ratios: [],
  imageSizes: [],
  selectedItemIds: new Set(),
  activeContentPackId: "",
  selectedPlanId: "",
  selectedStyleId: "",
  selectedRatio: "3:4",
  selectedImageSize: "1K",
  generatedOutputs: [],
  config: { provider: "mock", hasApiKey: false, apiKey: "" },
  defaultOutputDir: "",
  isGenerating: false,
  isPreparing: false,
  contentPolicy: "auto",
  contentDrafts: {},
  styleManuallySelected: false,
  activeSourceTab: "preset",
  customModules: [],
  customMode: "pages",
  inputSource: "text",
  filePagesImported: false,
  pageDrafts: [{id: crypto.randomUUID(), title: "", content: "", visualNotes: "", mode: "pages"}],
  activePage: 0,
  autoModules: [],
  selectedCustomModuleIds: new Set(),
  models: [],
  selectedModel: defaultModel,
  pendingGenerateAfterAuth: false
};

const els = {
  configStatus: document.querySelector("#configStatus"),
  totalContentStat: document.querySelector("#totalContentStat"),
  planStat: document.querySelector("#planStat"),
  outputStat: document.querySelector("#outputStat"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsModal: document.querySelector("#settingsModal"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  saveStatus: document.querySelector("#saveStatus"),
  providerSelect: document.querySelector("#providerSelect"),
  apiKeyInput: document.querySelector("#apiKeyInput"),
  toggleKeyButton: document.querySelector("#toggleKeyButton"),
  saveConfigButton: document.querySelector("#saveConfigButton"),
  modelSelectLabel: document.querySelector("#modelSelectLabel"),
  modelSelect: document.querySelector("#modelSelect"),
  customModelLabel: document.querySelector("#customModelLabel"),
  customModelInput: document.querySelector("#customModelInput"),
  selectedCount: document.querySelector("#selectedCount"),
  presetContentTab: document.querySelector("#presetContentTab"),
  customContentTab: document.querySelector("#customContentTab"),
  presetContentPane: document.querySelector("#presetContentPane"),
  customContentPane: document.querySelector("#customContentPane"),
  packMeta: document.querySelector("#packMeta"),
  contentPackSelect: document.querySelector("#contentPackSelect"),
  packDescription: document.querySelector("#packDescription"),
  planMeta: document.querySelector("#planMeta"),
  planGrid: document.querySelector("#planGrid"),
  flowPanel: document.querySelector("#flowPanel"),
  itemMeta: document.querySelector("#itemMeta"),
  searchInput: document.querySelector("#searchInput"),
  searchButton: document.querySelector("#searchButton"),
  subjectFilter: document.querySelector("#subjectFilter"),
  gradeFilter: document.querySelector("#gradeFilter"),
  itemList: document.querySelector("#itemList"),
  runSummary: document.querySelector("#runSummary"),
  styleGrid: document.querySelector("#styleGrid"),
  ratioGroup: document.querySelector("#ratioGroup"),
  imageSizeGroup: document.querySelector("#imageSizeGroup"),
  modelSection: document.querySelector("#modelSection"),
  modelGroup: document.querySelector("#modelGroup"),
  outputDirInput: document.querySelector("#outputDirInput"),
  progressBar: document.querySelector("#progressBar"),
  progressText: document.querySelector("#progressText"),
  runStatus: document.querySelector("#runStatus"),
  previewStatus: document.querySelector("#previewStatus"),
  generateHint: document.querySelector("#generateHint"),
  generateButton: document.querySelector("#generateButton"),
  generateTopButton: document.querySelector("#generateTopButton"),
  previewGrid: document.querySelector("#previewGrid"),
  messageBox: document.querySelector("#messageBox"),
  fileInput: document.querySelector("#fileInput"),
  uploadDropZone: document.querySelector("#uploadDropZone"),
  uploadStatus: document.querySelector("#uploadStatus"),
  customTextarea: document.querySelector("#customTextarea"),
  parseTextButton: document.querySelector("#parseTextButton"),
  customWarnings: document.querySelector("#customWarnings"),
  customModuleList: document.querySelector("#customModuleList"),
  customItemCount: document.querySelector("#customItemCount"),
  historyButton: document.querySelector("#historyButton"),
  historyModal: document.querySelector("#historyModal"),
  closeHistoryButton: document.querySelector("#closeHistoryButton"),
  historyGrid: document.querySelector("#historyGrid"),
  lightboxModal: document.querySelector("#lightboxModal"),
  closeLightboxButton: document.querySelector("#closeLightboxButton"),
  lightboxImage: document.querySelector("#lightboxImage"),
  lightboxCaption: document.querySelector("#lightboxCaption"),
  lightboxDownloadLink: document.querySelector("#lightboxDownloadLink"),
  topupButton: document.querySelector("#topupButton"),
  topupModal: document.querySelector("#topupModal"),
  closeTopupButton: document.querySelector("#closeTopupButton"),
  payMethodAlipay: document.querySelector("#payMethodAlipay"),
  payMethodWechat: document.querySelector("#payMethodWechat"),
  submitPayButton: document.querySelector("#submitPayButton")
};

async function getJson(url, options = {}) {
  const token = localStorage.getItem("token");
  const headers = { ...(options.headers || {}) };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  let response = await fetch(url, { ...options, headers });
  
  // If unauthorized, clear local session and prompt login
  if (response.status === 401 && !url.startsWith("/api/auth/login")) {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
    localStorage.removeItem("quota");
    updateAuthUI();
    // If it is a public catalog or config endpoint, retry once anonymously
    if (url.startsWith("/api/content-packs") || url.startsWith("/api/content-items") || url.startsWith("/api/config")) {
      const cleanHeaders = { ...(options.headers || {}) };
      delete cleanHeaders["Authorization"];
      response = await fetch(url, { ...options, headers: cleanHeaders });
    } else {
      showAuthModal();
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "请先登录账户");
    }
  }

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "请求失败");
  }
  return data;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function logMessage(message) {
  els.messageBox.textContent = message;
}

function activePack() {
  return state.contentPacks.find((pack) => pack.id === state.activeContentPackId);
}

function activePlan() {
  return state.generationPlans.find((plan) => plan.id === state.selectedPlanId);
}

function plansForActivePack() {
  if (state.activeSourceTab === "custom") {
    return state.generationPlans;
  }
  try {
    return state.generationPlans.filter((plan) => (plan.contentPackIds || []).includes(state.activeContentPackId));
  } catch (e) {
    logToServer(`plansForActivePack error: ${e.message} - stack: ${e.stack}`);
    throw e;
  }
}

function estimateOutputCount() {
  const plan = activePlan();
  const itemCount = state.activeSourceTab === "custom"
    ? state.selectedCustomModuleIds.size
    : state.selectedItemIds.size;
  return itemCount * (plan?.pages?.length || 0);
}

function openSettings() {
  els.settingsModal.hidden = false;
  els.providerSelect.focus();
}

function closeSettings() {
  els.settingsModal.hidden = true;
}

function updateConfigStatus() {
  const hasKey = state.config.provider === "mock" || state.config.hasApiKey || Boolean(state.config.apiKey);
  els.configStatus.textContent = hasKey ? `已配置 ${state.config.provider.toUpperCase()}` : "未配置 API Key";
  els.providerSelect.value = state.config.provider;
  if (els.providerSelect.selectedIndex === -1) {
    els.providerSelect.value = "gpt";
  }
  els.apiKeyInput.value = state.config.apiKey || "";

  // Handle sub-model view states for Yunwu
  const showModel = state.config.provider === "yunwu";
  els.modelSelectLabel.style.display = showModel ? "" : "none";
  
  if (showModel) {
    let savedModel = state.config.model || "dall-e-3";
    if (savedModel === "gpt-image2") {
      savedModel = "gpt-image-2";
    }
    const isPreset = ["dall-e-3", defaultModel, "gpt-image-2", "flux", "wanx-v1"].includes(savedModel);
    if (isPreset) {
      els.modelSelect.value = savedModel;
      els.customModelLabel.style.display = "none";
      els.customModelInput.value = "";
    } else {
      els.modelSelect.value = "custom";
      els.customModelLabel.style.display = "";
      els.customModelInput.value = savedModel;
    }
  } else {
    els.customModelLabel.style.display = "none";
  }

  updateGenerateButtons();
}

function setSourceTab(tabName) {
  if (state.isGenerating || state.isPreparing) return;
  state.activeSourceTab = tabName;
  document.querySelector(".app-shell").classList.toggle("is-custom", tabName === "custom");
  updateCustomWorkspace();
  const isPreset = tabName === "preset";
  els.presetContentTab.classList.toggle("active", isPreset);
  els.customContentTab.classList.toggle("active", !isPreset);
  els.presetContentTab.setAttribute("aria-selected", String(isPreset));
  els.customContentTab.setAttribute("aria-selected", String(!isPreset));
  els.presetContentPane.classList.toggle("active", isPreset);
  els.customContentPane.classList.toggle("active", !isPreset);

  // Hide the "内容方案" panel in custom mode — it only applies to preset content
  els.flowPanel.style.display = isPreset ? "" : "none";

  const elIndexSettings = document.querySelector("#indexSettings");
  if (elIndexSettings) {
    elIndexSettings.textContent = isPreset ? "03" : "02";
  }

  if (!isPreset) {
    // Switch to custom mode: auto-select the dedicated custom plan
    const customPlan = state.generationPlans.find((p) => p.id === "custom_single_page");
    if (customPlan) {
      state.selectedPlanId = customPlan.id;
      if (!state.styleManuallySelected) state.selectedStyleId = customPlan.defaultStyleId || state.styles[0]?.id || "";
      renderPlans();
      renderStyles();
    }
  } else {
    // Switch back to preset mode: restore appropriate plan for the active pack
    const firstPlan = plansForActivePack()[0];
    if (firstPlan && state.selectedPlanId === "custom_single_page") {
      state.selectedPlanId = firstPlan.id;
      if (!state.styleManuallySelected) state.selectedStyleId = firstPlan.defaultStyleId || state.styles[0]?.id || "";
      renderPlans();
      renderStyles();
    }
  }

  updateRunSummary();
  updateGenerateButtons();
}

function updateSelectionCount() {
  const count = state.activeSourceTab === "custom"
    ? state.selectedCustomModuleIds.size
    : state.selectedItemIds.size;
  const outputCount = estimateOutputCount();
  els.selectedCount.textContent = `已选 ${count} 条，预计 ${outputCount} 张`;
  updateRunSummary();
  updateOverviewStats();
  updateGenerateButtons();
}

function updateOverviewStats() {
  const packTotal = state.contentPacks.reduce((sum, pack) => sum + Number(pack.itemCount || 0), 0);
  const plan = activePlan();
  if (els.totalContentStat) {
    els.totalContentStat.textContent = packTotal > 0 ? `${packTotal} 条` : "加载中";
  }
  if (els.planStat) {
    els.planStat.textContent = plan ? '1 张/条' : "未选择";
  }
  if (els.outputStat) {
    els.outputStat.textContent = `${estimateOutputCount()} 张`;
  }
}

function fillSelect(select, values, allLabel) {
  const current = select.value || "all";
  select.innerHTML = `<option value="all">${allLabel}</option>`;
  for (const value of values) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  select.value = values.includes(current) ? current : "all";
}

function populateFilters() {
  const subjects = [...new Set(state.items.map((item) => item.subject).filter(Boolean))].sort();
  const grades = [...new Set(state.items.map((item) => item.grade).filter(Boolean))].sort();
  fillSelect(els.subjectFilter, subjects, "全部学科");
  fillSelect(els.gradeFilter, grades, "全部年级");
}

function renderContentPackSelect() {
  const current = state.activeContentPackId;
  els.contentPackSelect.innerHTML = "";
  for (const pack of state.contentPacks) {
    const option = document.createElement("option");
    option.value = pack.id;
    option.textContent = pack.name;
    els.contentPackSelect.append(option);
  }
  els.contentPackSelect.value = current;
  const pack = activePack();
  els.packMeta.textContent = pack ? `${pack.itemCount} 条内容` : "等待加载";
  els.packDescription.textContent = pack
    ? `${pack.description} 当前共有 ${pack.itemCount} 条内容。`
    : "选择一个内置资料库后，下方会显示对应的生成方案。";
  updateOverviewStats();
}

function renderPlans() {
  const plans = plansForActivePack();
  els.planGrid.innerHTML = "";
  for (const plan of plans) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `plan-card ${plan.id === state.selectedPlanId ? "active" : ""}`;
    button.innerHTML = `
      <div>
        <strong>${escapeHtml(plan.name)}</strong>
        <small>1 张/条 · ${escapeHtml(purposeText(plan.purpose))}</small>
      </div>
      <p>${escapeHtml(plan.description)}</p>
      <span>${escapeHtml(plan.includedFields.slice(0, 5).join(" / "))}</span>
    `;
    button.addEventListener("click", () => setPlan(plan.id));
    els.planGrid.append(button);
  }
  const plan = activePlan();
  els.planMeta.textContent = plan ? '每条内容生成 1 张图片' : "选择用途";
  updateOverviewStats();
}

function purposeText(purpose) {
  const map = {
    memory: "记忆型",
    explain: "讲解型",
    practice: "练习型",
    understand: "理解型",
    combo: "组合型"
  };
  return map[purpose] || purpose;
}

function filterItems() {
  const keyword = els.searchInput.value.trim().toLowerCase();
  const subject = els.subjectFilter.value;
  const grade = els.gradeFilter.value;


  state.filteredItems = state.items.filter((item) => {
    const matchesKeyword = !keyword || String(item.searchText || "").toLowerCase().includes(keyword);
    const matchesSubject = subject === "all" || item.subject === subject;
    const matchesGrade = grade === "all" || item.grade === grade;
    return matchesKeyword && matchesSubject && matchesGrade;
  });
  renderItems();
}

function renderItems() {
  els.itemList.innerHTML = "";
  els.itemMeta.textContent = `${state.filteredItems.length} 条可选`;
  if (state.filteredItems.length === 0) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "没有符合筛选条件的内容。";
    els.itemList.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of state.filteredItems) {
    const label = document.createElement("label");
    label.className = "item-row";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.selectedItemIds.has(item.id);
    input.addEventListener("change", () => {
      if (input.checked) {
        state.selectedItemIds.add(item.id);
      } else {
        state.selectedItemIds.delete(item.id);
      }
      updateSelectionCount();
    });

    const body = document.createElement("div");
    body.className = "item-row-body";
    body.innerHTML = `
      <div class="item-row-title">
        <span>${item.sequence}. ${escapeHtml(item.title)}</span>

      </div>
      <div class="item-row-meta">${escapeHtml(item.subtitle || "")} · ${escapeHtml((item.tags || []).filter(tag => !String(item.subtitle).includes(tag)).join(" / "))}</div>
      <p>${escapeHtml(item.previewText || "")}</p>
    `;
    label.append(input, body);
    fragment.append(label);
  }
  els.itemList.append(fragment);
}

function renderStyles() {
  els.styleGrid.innerHTML = "";
  for (const style of state.styles) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `style-card ${style.id === state.selectedStyleId ? "active" : ""}`;
    button.setAttribute("aria-pressed", String(style.id === state.selectedStyleId));
    button.innerHTML = `
      <div class="style-preview">
        <img src="${escapeHtml(style.preview.image)}" alt="${escapeHtml(style.name)}纯画面示意" width="640" height="400" decoding="async" />
      </div>
      <div>
        <h3>${escapeHtml(style.name)}</h3>
        <p>${escapeHtml(style.preview.label)}</p>
      </div>
    `;
    button.addEventListener("click", () => {
      state.selectedStyleId = style.id;
      state.styleManuallySelected = true;
      renderStyles();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.styleGrid.append(button);
  }
}

function renderRatios() {
  els.ratioGroup.innerHTML = "";
  const available = generationRatios(state.config.provider, state.ratios);
  if (!available.includes(state.selectedRatio)) state.selectedRatio = available[0];
  document.querySelector('#seriesRatio').replaceChildren(...available.map(r=>new Option(r,r)));
  document.querySelector('#seriesRatio').value = state.selectedRatio;
  for (const ratio of available) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `ratio-button ${ratio === state.selectedRatio ? "active" : ""}`;
    button.textContent = ratio;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(ratio === state.selectedRatio));
    button.addEventListener("click", () => {
      state.selectedRatio = ratio;
      renderRatios();
      renderImageSizes();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.ratioGroup.append(button);
  }
}

function renderImageSizes() {
  els.imageSizeGroup.innerHTML = "";
  if (!availableSizes().includes(state.selectedImageSize)) state.selectedImageSize = '1K';
  for (const size of state.imageSizes.filter(size => availableSizes().includes(size.value))) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `resolution-button ${size.value === state.selectedImageSize ? "active" : ""}`;
    const description = state.config.provider === 'yunwu' ? '兼容模式 · 1024×1024 方图' : state.selectedModel === 'z-image-turbo' ? zImageDimensions(state.selectedRatio, size.value).replace('x','×') + ' 像素' : size.description;
    button.innerHTML = `${escapeHtml(size.label)}<span>${escapeHtml(description)}</span>`;
    button.title = size.value;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(size.value === state.selectedImageSize));
    button.addEventListener("click", () => {
      state.selectedImageSize = size.value;
      renderImageSizes();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.imageSizeGroup.append(button);
  }
}

function renderModels() {
  if (!els.modelGroup) return;
  els.modelGroup.innerHTML = "";
  for (const model of state.models) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `resolution-button ${model.value === state.selectedModel ? "active" : ""}`;
    button.innerHTML = `${escapeHtml(model.label)}<span>${escapeHtml(model.description)}</span>`;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(model.value === state.selectedModel));
    button.addEventListener("click", () => {
      state.selectedModel = model.value;
      if (!availableSizes().includes(state.selectedImageSize)) state.selectedImageSize = "1K";
      renderImageSizes();
      renderModels();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.modelGroup.append(button);
  }
}

function showImagePreview(url, title) {
  if (!els.lightboxModal) return;
  els.lightboxImage.src = url;
  els.lightboxCaption.textContent = title || "图片预览";
  const fileName = safeDownloadName(title);
  els.lightboxDownloadLink.href = makeDownloadUrl(url, fileName);
  els.lightboxDownloadLink.setAttribute("download", fileName);
  els.lightboxModal.hidden = false;
}

function closeImagePreview() {
  if (els.lightboxModal) els.lightboxModal.hidden = true;
}

async function openHistory() {
  if (!els.historyModal) return;
  els.historyGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 20px; color: var(--text-muted); font-weight: 800; font-size: 13px;">正在加载历史记录...</div>';
  els.historyModal.hidden = false;

  try {
    const data = await getJson("/api/history");
    const list = data.history || [];
    els.historyGrid.innerHTML = "";

    if (list.length === 0) {
      els.historyGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-muted); font-weight: 800; font-size: 13px;">暂无任何成功生图记录。</div>';
      return;
    }

    for (const item of list) {
      const card = document.createElement("div");
      card.className = "preview-card";
      
      const img = document.createElement("img");
      img.src = item.previewUrl;
      img.alt = item.itemTitle || item.fileName;
      img.style.cursor = "pointer";
      
      // Click card image to trigger Lightbox preview
      img.addEventListener("click", (e) => {
        e.stopPropagation();
        showImagePreview(item.previewUrl, item.itemTitle || item.fileName);
      });

      const titleSpan = document.createElement("span");
      titleSpan.textContent = item.itemTitle || item.fileName;
      titleSpan.style.fontWeight = "800";
      titleSpan.style.marginTop = "4px";

      const detailDiv = document.createElement("div");
      detailDiv.className = "history-card-details";
      detailDiv.style.fontSize = "11px";
      detailDiv.style.color = "var(--text-muted)";
      detailDiv.style.marginTop = "2px";
      detailDiv.style.lineHeight = "1.35";
      detailDiv.innerHTML = `
        方案: ${escapeHtml(item.planName)}<br/>
        风格: ${escapeHtml(item.styleName)} (${escapeHtml(item.ratio)})<br/>
        时间: ${escapeHtml(parseDbDate(item.createdAt).toLocaleString())}
      `;

      const actionDiv = document.createElement("div");
      actionDiv.style.display = "flex";
      actionDiv.style.gap = "6px";
      actionDiv.style.marginTop = "6px";

      const previewBtn = document.createElement("button");
      previewBtn.type = "button";
      previewBtn.className = "secondary-button compact";
      previewBtn.style.flex = "1";
      previewBtn.style.minHeight = "28px";
      previewBtn.style.fontSize = "11px";
      previewBtn.textContent = "预览";
      previewBtn.addEventListener("click", () => {
        showImagePreview(item.previewUrl, item.itemTitle || item.fileName);
      });

      const downloadBtn = document.createElement("a");
      const fileName = safeDownloadName(item.fileName || item.itemTitle);
      downloadBtn.href = makeDownloadUrl(item.previewUrl, fileName);
      downloadBtn.download = fileName;
      downloadBtn.className = "primary-button compact";
      downloadBtn.style.flex = "1";
      downloadBtn.style.minHeight = "28px";
      downloadBtn.style.fontSize = "11px";
      downloadBtn.style.textDecoration = "none";
      downloadBtn.style.display = "inline-flex";
      downloadBtn.style.alignItems = "center";
      downloadBtn.style.justifyContent = "center";
      downloadBtn.textContent = "下载";

      actionDiv.appendChild(previewBtn);
      actionDiv.appendChild(downloadBtn);

      card.appendChild(img);
      card.appendChild(titleSpan);
      card.appendChild(detailDiv);
      card.appendChild(actionDiv);

      els.historyGrid.appendChild(card);
    }
  } catch (e) {
    els.historyGrid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; padding: 20px; color: #ef4444; font-weight: 800; font-size: 13px;">加载历史失败：${escapeHtml(e.message)}</div>`;
  }
}

function renderPreview() {
  document.querySelector(".app-shell").classList.toggle("has-results", state.generatedOutputs.length > 0);
  els.previewGrid.innerHTML = "";
  els.previewStatus.textContent = state.generatedOutputs.length > 0 ? `${state.generatedOutputs.length} 张图片` : "等待生成";
  updateOverviewStats();
  if (state.generatedOutputs.length === 0) {
    const empty = document.createElement("div");
    empty.className = "preview-empty";
    empty.innerHTML = "<strong>暂无生成结果</strong><span>选择内容、方案和风格后，图片会在这里预览。</span>";
    els.previewGrid.append(empty);
    return;
  }

  for (const output of state.generatedOutputs) {
    const card = document.createElement("div");
    card.className = "preview-card";
    card.style.cursor = "pointer";
    card.innerHTML = `
      <img src="${output.previewUrl}" alt="${escapeHtml(output.fileName)}" />
      <span>${escapeHtml(output.itemTitle || output.fileName)} · ${escapeHtml(output.pageName || "")}</span>
    `;
    card.addEventListener("click", () => {
      showImagePreview(output.previewUrl, output.itemTitle || output.fileName);
    });
    els.previewGrid.append(card);
  }
}

function updateRunSummary() {
  const plan = activePlan();
  const style = state.styles.find((item) => item.id === state.selectedStyleId);

  if (state.activeSourceTab === "custom") {
    const moduleCount = state.selectedCustomModuleIds.size;
    const total = moduleCount * (plan?.pages?.length || 0);
    if (moduleCount === 0 || !plan) {
      els.runSummary.innerHTML = "<strong>生成清单</strong><span>请先上传文件或输入内容并完成拆分，然后勾选模块。</span>";
      return;
    }
    els.runSummary.innerHTML = `
      <strong>生成清单</strong>
      <span>模式：自定义内容</span>
      <span>方案：${escapeHtml(plan.name)}，1 张/项</span>
      <span>风格：${escapeHtml(style?.name || "未选择")}</span>
      <span>已选：${moduleCount} 个模块，预计输出 ${total} 张</span>
    `;
    return;
  }

  const pack = activePack();
  if (!pack || !plan) {
    els.runSummary.innerHTML = "<strong>生成清单</strong><span>先选择内容包和生成方案。</span>";
    return;
  }
  const selectedCount = state.selectedItemIds.size;
  const total = estimateOutputCount();
  els.runSummary.innerHTML = `
    <strong>生成清单</strong>
    <span>内容包：${escapeHtml(pack.name)}</span>
    <span>方案：${escapeHtml(plan.name)}，1 张/条</span>
    <span>风格：${escapeHtml(style?.name || "未选择")}</span>
    <span>已选：${selectedCount} 条，预计输出 ${total} 张</span>
    <small>${escapeHtml(plan.pages.map((page) => page.name).join(" / "))}</small>
  `;
}

function setProgress(done, total, status) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  els.progressBar.style.width = `${percent}%`;
  els.progressText.textContent = `已完成 ${done} / ${total}`;
  els.runStatus.textContent = status;
}

function getMissingRequirements() {
  const missing = [];
  const hasConfig = state.config.provider === "mock" || state.config.hasApiKey;
  const isCustom = state.activeSourceTab === "custom";
  if (state.isGenerating || state.isPreparing) missing.push("当前正在准备或生成，请等待完成");
  if (isCustom) {
    if (state.selectedCustomModuleIds.size === 0) missing.push("请填写图片内容，或切换自动整理导入原文");
    if (state.customModules.some(m => state.selectedCustomModuleIds.has(m.id) && !pageReady(m))) missing.push("请填写主题，或补全标题和正文");
    if (state.customMode === "pages" && state.customModules.some(m => state.selectedCustomModuleIds.has(m.id) && m.textMode !== "summarize" && contentLength(m.content) > 800)) missing.push("完整保留每页最多800字，请精简或选择允许概括");
    // In custom mode, plan is auto-assigned; only check it exists in generationPlans
    const customPlan = state.generationPlans.find((p) => p.id === "custom_single_page");
    if (!customPlan) missing.push("自定义生成方案未加载，请刷新页面");
  } else {
    if (!state.activeContentPackId) missing.push("选择内容包");
    if (state.selectedItemIds.size === 0) missing.push("选择至少一条内容");
    if (!state.selectedPlanId) missing.push("选择生成方案");
  }
  if (!hasConfig) missing.push("后台生图服务未就绪");
  if (!state.selectedStyleId) missing.push("选择一个视觉风格");
  if (!state.selectedRatio) missing.push("选择一个图片比例");
  if (!state.selectedImageSize) missing.push("选择一个图片分辨率");
  if (!els.outputDirInput.value.trim()) missing.push("填写本地输出目录");
  return missing;
}

function canGenerate() {
  return getMissingRequirements().length === 0;
}

function updateGenerateButtons() {
  const enabled = canGenerate();
  els.generateButton.disabled = !enabled;
  els.generateTopButton.disabled = !enabled;
  const missing = getMissingRequirements();
  els.generateHint.classList.toggle("ready", enabled);
  
  if (enabled) {
    const pointsPerImage = pageCost();
    const totalPoints = estimateOutputCount() * pointsPerImage;
    els.generateHint.textContent = `已满足生成条件，本次任务预计消耗 ${totalPoints} 积分（单张 ${pointsPerImage} 积分）。`;
  } else {
    els.generateHint.textContent = `还需要：${missing.join("、")}`;
  }

  if (els.generateButton && !state.isGenerating) {
    els.generateButton.classList.remove("is-loading");
    els.generateButton.removeAttribute("aria-busy");
    els.generateButton.textContent = "开始生成";
  }
  
  updateSeriesActions();
  els.generateButton.title = enabled ? "" : missing.join("、");
  els.generateTopButton.title = enabled ? "" : missing.join("、");
}

async function saveConfig() {
  const provider = els.providerSelect.value;
  const apiKey = els.apiKeyInput.value.trim();
  if (provider !== "mock" && !apiKey) {
    els.saveStatus.textContent = "请填写 API Key";
    return;
  }
  
  let model = undefined;
  if (provider === "yunwu") {
    model = els.modelSelect.value === "custom" ? els.customModelInput.value.trim() : els.modelSelect.value;
    if (!model) {
      els.saveStatus.textContent = "请指定子模型名称";
      return;
    }
  }

  const data = await getJson("/api/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, apiKey, model })
  });
  state.config = { provider: data.provider, hasApiKey: data.hasApiKey, apiKey, model: data.model };
  els.saveStatus.textContent = "配置已保存";
  updateConfigStatus();
}

function setPlan(planId) {
  const plan = state.generationPlans.find((item) => item.id === planId);
  if (!plan) return;
  state.selectedPlanId = plan.id;
  if (!state.styleManuallySelected) state.selectedStyleId = plan.defaultStyleId || state.selectedStyleId || state.styles[0]?.id || "";
  renderPlans();
  renderStyles();
  updateSelectionCount();
}

async function setContentPack(packId) {
  logToServer(`setContentPack start: packId=${packId}, current activeContentPackId=${state.activeContentPackId}`);
  if (state.activeContentPackId === packId && state.items.length > 0) {
    logToServer(`setContentPack early return`);
    return;
  }
  state.activeContentPackId = packId;
  state.selectedItemIds.clear();
  const firstPlan = plansForActivePack()[0];
  state.selectedPlanId = firstPlan?.id || "";
  if (!state.styleManuallySelected) state.selectedStyleId = firstPlan?.defaultStyleId || state.styles[0]?.id || "";
  logToServer(`setContentPack loaded plan: selectedPlanId=${state.selectedPlanId}, selectedStyleId=${state.selectedStyleId}`);
  await loadItems();
  logToServer(`setContentPack loadItems done`);
  renderContentPackSelect();
  renderPlans();
  renderStyles();
  updateSelectionCount();
  logToServer(`setContentPack finish`);
}

async function loadItems() {
  const data = await getJson(`/api/content-items?packId=${encodeURIComponent(state.activeContentPackId)}`);
  state.items = data.items || [];
  const validIds = new Set(state.items.map((item) => item.id));
  state.selectedItemIds = new Set([...state.selectedItemIds].filter((id) => validIds.has(id)));
  populateFilters();
  filterItems();
}

function setSelection(items) {
  state.selectedItemIds.clear();
  for (const item of items) {
    state.selectedItemIds.add(item.id);
  }
  renderItems();
  updateSelectionCount();
}

async function generate(onlyPageId = null) {
  if (typeof onlyPageId !== "string") onlyPageId = null;
  if (!localStorage.getItem("token")) {
    state.pendingGenerateAfterAuth = true;
    showAuthModal("guide");
    logMessage("注册后即可生成，内容已为你留好。");
    return;
  }
  if (onlyPageId) state.selectedCustomModuleIds = new Set([onlyPageId]);
  if (!canGenerate()) {
    logMessage("请确认已选择内容包、生成方案、内容、风格、图片比例、分辨率、输出目录。");
    if (onlyPageId) {state.selectedCustomModuleIds = new Set(state.pageDrafts.map(p => p.id));updateSelectionCount();}
    return;
  }

  state.isGenerating = true;
  renderCustomWarnings([]);
  if (typeof switchToMobileTab === "function") switchToMobileTab("result");
  if (state.activeSourceTab !== "custom") state.generatedOutputs = [];
  renderPreview();
  els.previewStatus.textContent = "生成中";
  if (els.generateButton) {
    els.generateButton.classList.add("is-loading");
    els.generateButton.setAttribute("aria-busy", "true");
    els.generateButton.textContent = "生成中…";
  }
  updateGenerateButtons();
  const itemIds = state.activeSourceTab === "custom"
    ? Array.from(state.selectedCustomModuleIds)
    : Array.from(state.selectedItemIds);
  const contentPackId = state.activeSourceTab === "custom" ? "custom" : state.activeContentPackId;
  const estimatedTotal = estimateOutputCount();
  setProgress(0, estimatedTotal, "生成中");
  logMessage("正在准备画面内容，生成需要一些时间，请保持页面打开…");

  try {
    if (contentPackId === "custom") {
      await enrichSelectedContent(itemIds);
      await syncCustomItemsToServer();
    }
    const result = await getJson("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contentPackId,
        itemIds,
        planId: state.selectedPlanId,
        styleId: state.selectedStyleId,
        ratio: state.selectedRatio,
        imageSize: state.selectedImageSize,
        outputDir: els.outputDirInput.value.trim(),
        model: state.selectedModel,
        contentDrafts: Object.fromEntries(itemIds.map(id=>[id,state.contentDrafts[contentDraftKey(id)]]).filter(([,draft])=>draft))
      })
    });
    state.generatedOutputs = contentPackId === "custom" ? mergePageOutputs(state.generatedOutputs, result.outputs || [], state.customModules.map(m => m.id)) : (result.outputs || []);
    renderPreview();
    await loadItems();
    
    if (result.remainingQuota !== undefined) {
      localStorage.setItem("quota", result.remainingQuota);
      updateAuthUI();
    }
    
    setProgress(result.total, estimatedTotal, result.error ? "部分完成" : "已完成");
    logMessage(result.error || `已完成 ${result.total} 张图片。点击图片放大预览或下载，也可在历史记录中查看。`);
    if (result.error) renderCustomWarnings([result.error]);
    if (contentPackId === "custom") document.querySelector(".result-column").scrollIntoView({behavior:"smooth", block:"start"});
  } catch (error) {
    setProgress(0, estimatedTotal, "失败");
    logMessage(error.message);
    if (contentPackId === 'custom') renderCustomWarnings([error.message]);
  } finally {
    await refreshUserProfile();
    state.isGenerating = false;
    if (state.customMode === "pages") state.selectedCustomModuleIds = new Set(state.pageDrafts.map(p => p.id));
    updateCustomWorkspace(false);
    updateSelectionCount();
  }
}

function renderCustomWarnings(warnings) {
  els.customWarnings.innerHTML = warnings.map(w => `<div class="custom-warning-item">${escapeHtml(w)}</div>`).join("");
}

function renderCustomModules() {
  if (state.customMode === "pages") { updateCustomWorkspace(); return; }
  const modules = state.customModules;
  els.customModuleList.innerHTML = "";
  els.customItemCount.textContent = `${modules.length} 张图`;

  if (modules.length === 0) {
    els.customModuleList.innerHTML = '<div class="list-empty">上传文件或输入内容后，待生成的图文内容会显示在这里</div>';
    updateSelectionCount();
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const mod of modules) {
    const label = document.createElement("div");
    label.className = "custom-module-card";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.selectedCustomModuleIds.has(mod.id);
    input.setAttribute("aria-label", `选择 ${mod.title}`);
    input.addEventListener("change", () => {
      if (input.checked) state.selectedCustomModuleIds.add(mod.id);
      else state.selectedCustomModuleIds.delete(mod.id);
      els.customItemCount.textContent = `${state.selectedCustomModuleIds.size} / ${modules.length} 已选`;
      updateSelectionCount();
    });

    const body = document.createElement("div");
    body.className = "custom-module-body";
    const titleInput=document.createElement("input");titleInput.value=mod.title;titleInput.maxLength=100;titleInput.setAttribute("aria-label","图片标题");
    const contentInput=document.createElement("textarea");contentInput.value=mod.content;contentInput.maxLength=15000;contentInput.setAttribute("aria-label","图片正文");
    titleInput.addEventListener("input",()=>{mod.title=titleInput.value;updateSelectionCount();});
    contentInput.addEventListener("input",()=>{mod.content=contentInput.value;mod.charCount=contentLength(mod.content);meta.textContent=mod.charCount+" 字 · 可编辑";updateSelectionCount();});
    body.append(titleInput,contentInput);
    if(mod.enriched){
      const restore=document.createElement("button");restore.type="button";restore.className="secondary-button compact";restore.textContent="恢复原文";
      restore.addEventListener("click",()=>{mod.content=mod.originalContent || "";mod.enriched=false;mod.charCount=contentLength(mod.content);state.contentPolicy="strict";renderCustomModules();updateCustomWorkspace(false);});
      body.append(restore);
    }

    const meta = document.createElement("span");
    meta.className = "custom-module-meta";
    meta.textContent = contentLength(mod.content)+" 字 · "+(mod.enriched ? "AI已补充，可校对" : "原文")+" · 1 张图";

    label.append(input, body, meta);
    fragment.append(label);
  }
  els.customModuleList.append(fragment);

  els.customItemCount.textContent = `${state.selectedCustomModuleIds.size} / ${modules.length} 已选`;
  updateSelectionCount();
}

function getFileExt(fileName) {
  const safeName = String(fileName ?? "");
  const dot = safeName.lastIndexOf(".");
  return dot >= 0 ? safeName.slice(dot).toLowerCase() : "";
}

async function uploadFile(file) {
  if (!file || state.isPreparing || state.isGenerating) return;
  const ext = getFileExt(file.name);
  const allowed = [".pdf", ".md", ".docx", ".txt"];
  if (!allowed.includes(ext)) {
    els.uploadStatus.textContent = `不支持的格式：${ext}`;
    els.uploadStatus.className = "upload-status error";
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    els.uploadStatus.textContent = "文件大小超过 5MB 限制";
    els.uploadStatus.className = "upload-status error";
    return;
  }

  state.isPreparing = true; updateCustomWorkspace(false);
  els.uploadStatus.textContent = "正在上传和解析...";
  els.uploadStatus.className = "upload-status loading";
  els.uploadDropZone.style.pointerEvents = "none";
  els.uploadDropZone.style.opacity = "0.7";

  try {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("mode", state.customMode);
    formData.append("policy", state.contentPolicy);
    const headers = {};
    const token = localStorage.getItem("token");
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const response = await fetch("/api/upload-document", { 
      method: "POST", 
      body: formData,
      headers: headers
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "上传失败");

    if (state.customMode === "pages") {
      const pages = parsePages(data.text);
      if (!replacePages(pages)) return;
      state.filePagesImported = true;
      updateCustomWorkspace();
      els.uploadStatus.textContent = `已导入 ${file.name}，共 ${pages.length} 页，可逐页编辑。`;
      return;
    }
    state.customModules = data.modules || [];
    state.selectedCustomModuleIds = new Set(state.customModules.map(m => m.id));
    renderCustomWarnings(data.warnings || []);
    renderCustomModules();
    els.uploadStatus.textContent = `已解析：${file.name}，整理为 ${state.customModules.length} 张图`;
    els.uploadStatus.className = "upload-status success";

    await syncCustomItemsToServer();
  } catch (error) {
    els.uploadStatus.textContent = error.message;
    els.uploadStatus.className = "upload-status error";
  } finally {
    els.uploadDropZone.style.pointerEvents = "";
    els.uploadDropZone.style.opacity = "";
    state.isPreparing = false; updateCustomWorkspace(false);
  }
}

async function parseTextInput() {
  if (state.isPreparing || state.isGenerating) return;
  const text = els.customTextarea.value.trim();
  if (!text) {
    els.customWarnings.innerHTML = '<div class="custom-warning-item">请先输入内容</div>';
    return;
  }

  state.isPreparing = true; updateCustomWorkspace(false);
  els.parseTextButton.disabled = true;
  els.customTextarea.readOnly = true;
  els.parseTextButton.textContent = "整理中…";

  try {
    const headers = { "Content-Type": "application/json" };
    const token = localStorage.getItem("token");
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const response = await fetch("/api/parse-text", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ text, policy: state.contentPolicy })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "解析失败");

    state.customModules = data.modules || [];
    state.selectedCustomModuleIds = new Set(state.customModules.map(m => m.id));
    renderCustomWarnings(data.warnings || []);
    renderCustomModules();

    if (state.customModules.length === 0) {
      els.parseTextButton.textContent = "整理成图";
      els.parseTextButton.disabled = false;
      return;
    }
    await syncCustomItemsToServer();
  } catch (error) {
    els.customWarnings.innerHTML = `<div class="custom-warning-item">${escapeHtml(error.message)}</div>`;
  } finally {
    els.customTextarea.readOnly = false;
    els.parseTextButton.textContent = "整理成图";
    els.parseTextButton.disabled = false;
    state.isPreparing = false; updateCustomWorkspace(false);
  }
}

async function syncCustomItemsToServer() {
  const items = state.customModules.map((mod, idx) => ({
    id: mod.id,
    sequence: idx + 1,
    type: "custom",
    title: mod.title,
    subtitle: "自定义内容",
    subject: "自定义",
    grade: "通用",
    semester: "通用",
    unit: "自定义",
    tags: ["自定义"],
    searchText: mod.content,
    previewText: mod.content.slice(0, 200),
    fields: {
      body: mod.content,
      visualNotes: mod.visualNotes || "",
      example: "",
      steps: [],
      answer: "",
      pitfall: "",
      mnemonic: "",
      practice: []
    },
    source: { ...mod, mode: state.customMode, pageNumber: idx + 1, pageCount: state.customModules.length }
  }));

  const headers = { "Content-Type": "application/json" };
  const token = localStorage.getItem("token");
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch("/api/custom-items", {
    method: "POST",
    headers: headers,
    body: JSON.stringify({ items })
  });
  if (!response.ok) { const data = await response.json(); throw new Error(data.error || "保存内容失败"); }
}

// --- Auth Subsystem ---

function showAuthModal(mode = "login", notice = "") {
  // Accept showAuthModal("login") or showAuthModal({ mode: "guide", notice: "..." })
  let options = mode;
  if (typeof mode === "string") {
    options = { mode, notice };
  } else if (!mode || typeof mode !== "object") {
    options = { mode: "login", notice: "" };
  }
  const view = options.mode || "login";
  const noticeText = options.notice || "";

  const modal = document.getElementById("authModal");
  if (modal) modal.hidden = false;
  const loginSec = document.getElementById("loginFormSection");
  const regSec = document.getElementById("registerFormSection");
  const guideSec = document.getElementById("authGuideSection");
  const showGuide = view === "guide";
  const showRegister = view === "register";
  const showLogin = !showGuide && !showRegister;

  if (guideSec) guideSec.style.display = showGuide ? "block" : "none";
  if (loginSec) loginSec.style.display = showLogin ? "block" : "none";
  if (regSec) regSec.style.display = showRegister ? "block" : "none";

  const title = document.getElementById("authModalTitle");
  if (title) {
    title.textContent = showGuide ? "先看看能做出什么" : (showRegister ? "注册账号" : "登录");
  }
  const noticeEl = document.getElementById("authNotice");
  if (noticeEl) {
    noticeEl.textContent = noticeText;
    noticeEl.hidden = !noticeText;
  }

  if (showGuide) {
    renderAuthGuideSamples();
    applyXhsPlaceholders();
    const guidePts = document.getElementById("guideWelcomePoints");
    if (guidePts && Number.isSafeInteger(state.config?.welcomePoints)) {
      guidePts.textContent = state.config.welcomePoints;
    }
  }

  const loginErr = document.getElementById("loginError");
  const regErr = document.getElementById("registerError");
  if (loginErr) loginErr.style.display = "none";
  if (regErr) regErr.style.display = "none";
}

function hideAuthModal(opts = {}) {
  const modal = document.getElementById("authModal");
  if (modal) modal.hidden = true;
  // Closing without successful auth clears pending auto-generate (avoid surprise billing).
  if (!opts.keepPending) state.pendingGenerateAfterAuth = false;
}

function updateAuthUI() {
  const changedOwner = restorePageDraft();
  const token = localStorage.getItem("token");
  const username = localStorage.getItem("username");
  const quota = localStorage.getItem("quota");

  const loginBtn = document.getElementById("loginButton");
  const userInfoDiv = document.getElementById("userInfo");
  const loggedInUserSpan = document.getElementById("loggedInUser");
  const userQuotaSpan = document.getElementById("userQuota");

  const guestHistoryBtn = document.getElementById("historyButtonGuest");
  if (token) {
    if (loginBtn) loginBtn.style.display = "none";
    if (userInfoDiv) userInfoDiv.style.display = "inline-flex";
    if (loggedInUserSpan) loggedInUserSpan.textContent = username;
    if (userQuotaSpan) userQuotaSpan.textContent = `积分: ${quota ?? "--"} 分`;
    if (guestHistoryBtn) guestHistoryBtn.style.display = "none";
  } else {
    if (loginBtn) loginBtn.style.display = "inline-flex";
    if (userInfoDiv) userInfoDiv.style.display = "none";
    if (guestHistoryBtn) guestHistoryBtn.style.display = "inline-flex";
  }
  if (changedOwner && state.activeSourceTab === 'custom' && state.styles.length) {updateCustomWorkspace();renderPreview();}
  updateGenerateButtons();
}

async function refreshUserProfile() {
  const token = localStorage.getItem("token");
  if (!token) return;
  try {
    const data = await getJson("/api/auth/me");
    localStorage.setItem("quota", data.quota);
    updateAuthUI();
  } catch (error) {
    console.error("Failed to refresh user profile:", error.message);
    if (error.message.includes("401") || error.message.includes("404") || error.message.includes("token") || error.message.includes("用户不存在")) {
      localStorage.removeItem("token");
      localStorage.removeItem("username");
      localStorage.removeItem("quota");
      updateAuthUI();
    }
  }
}

function setupAuthEvents() {
  const loginBtn = document.getElementById("loginButton");
  if (loginBtn) {
    loginBtn.addEventListener("click", () => showAuthModal("login"));
  }

  const guestHistoryBtn = document.getElementById("historyButtonGuest");
  if (guestHistoryBtn) {
    guestHistoryBtn.addEventListener("click", () => {
      showAuthModal("login", "登录后可查看你的生成历史");
    });
  }

  const closeAuthBtn = document.getElementById("closeAuthButton");
  if (closeAuthBtn) {
    closeAuthBtn.addEventListener("click", () => hideAuthModal());
  }

  const guideGoRegister = document.getElementById("guideGoRegister");
  if (guideGoRegister) {
    guideGoRegister.addEventListener("click", () => {
      showAuthModal("register");
    });
  }
  const guideGoLogin = document.getElementById("guideGoLogin");
  if (guideGoLogin) {
    guideGoLogin.addEventListener("click", () => {
      showAuthModal("login");
    });
  }
  const guideCopyWechat = document.getElementById("guideCopyWechat");
  if (guideCopyWechat) {
    guideCopyWechat.addEventListener("click", () => copyText(WECHAT_ID, "已复制微信号"));
  }
  const guideCopyXhs = document.getElementById("guideCopyXhs");
  if (guideCopyXhs) {
    guideCopyXhs.addEventListener("click", () => copyText(XHS_PLACEHOLDER, "已复制小红书号"));
  }
  const registerCopyXhs = document.getElementById("registerCopyXhs");
  if (registerCopyXhs) {
    registerCopyXhs.addEventListener("click", () => copyText(XHS_PLACEHOLDER, "已复制小红书号"));
  }

  const logoutBtn = document.getElementById("logoutButton");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      localStorage.removeItem("token");
      localStorage.removeItem("username");
      localStorage.removeItem("quota");
      updateAuthUI();
      // Reset custom list state
      state.customModules = [];
      state.pageDrafts = [newPage()]; state.activePage = 0; state.autoModules = []; state.generatedOutputs = [];
      renderPreview();
      renderCustomModules();
      showNotification("已安全退出登录");
    });
  }

  const switchRegisterLink = document.getElementById("switchToRegister");
  if (switchRegisterLink) {
    switchRegisterLink.addEventListener("click", (e) => {
      e.preventDefault();
      showAuthModal("register");
    });
  }

  const switchLoginLink = document.getElementById("switchToLogin");
  if (switchLoginLink) {
    switchLoginLink.addEventListener("click", (e) => {
      e.preventDefault();
      showAuthModal("login");
    });
  }

  // Login handler
  const submitLoginBtn = document.getElementById("submitLoginButton");
  if (submitLoginBtn) {
    submitLoginBtn.addEventListener("click", async () => {
      const u = document.getElementById("loginUsername").value.trim();
      const p = document.getElementById("loginPassword").value;
      const errDiv = document.getElementById("loginError");

      if (!u || !p) {
        errDiv.textContent = "用户名和密码不能为空";
        errDiv.style.display = "block";
        return;
      }

      try {
        const res = await getJson("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: u, password: p })
        });
        localStorage.setItem("token", res.token);
        localStorage.setItem("username", res.username);
        localStorage.setItem("quota", res.quota);
        updateAuthUI();
        const shouldGenerate = state.pendingGenerateAfterAuth;
        hideAuthModal({ keepPending: shouldGenerate });
        showNotification("登录成功！");
        document.getElementById("loginUsername").value = "";
        document.getElementById("loginPassword").value = "";
        
        // Reload settings and configurations
        const catalogData = await getJson("/api/content-packs");
        state.contentPacks = catalogData.contentPacks || [];
        renderContentPackSelect();
        updateSelectionCount();
        updateGenerateButtons();
        if (shouldGenerate) {
          state.pendingGenerateAfterAuth = false;
          generate();
        }
      } catch (err) {
        errDiv.textContent = err.message || "登录失败";
        errDiv.style.display = "block";
      }
    });
  }

  // Live register field hints
  const setHint = (id, text, ok) => { const el = document.getElementById(id); if (!el) return; el.textContent = text; el.classList.toggle("ok", ok === true); el.classList.toggle("bad", ok === false); };
  const checkRegisterFields = () => {
    const u = document.getElementById("registerUsername")?.value.trim() || "";
    const p = document.getElementById("registerPassword")?.value || "";
    const pc = document.getElementById("registerPasswordConfirm")?.value || "";
    if (!u) setHint("registerUsernameHint", "", null);
    else if (/^[a-zA-Z0-9_]{3,20}$/.test(u)) setHint("registerUsernameHint", "✓ 用户名可用格式", true);
    else setHint("registerUsernameHint", "用户名需 3—20 位字母、数字或下划线", false);
    const len = Array.from(p).length;
    if (!len) setHint("registerPasswordHint", "至少 8 个字符", null);
    else if (len < 8) setHint("registerPasswordHint", `还差 ${8 - len} 个字符`, false);
    else if (len > 128) setHint("registerPasswordHint", "密码不能超过 128 个字符", false);
    else setHint("registerPasswordHint", "✓ 密码长度符合要求", true);
    if (!pc) setHint("registerConfirmHint", "", null);
    else if (pc === p) setHint("registerConfirmHint", "✓ 两次输入一致", true);
    else setHint("registerConfirmHint", "两次输入的密码不一致", false);
  };
  ["registerUsername", "registerPassword", "registerPasswordConfirm"].forEach(id => document.getElementById(id)?.addEventListener("input", checkRegisterFields));

  // Register handler
  const submitRegisterBtn = document.getElementById("submitRegisterButton");
  if (submitRegisterBtn) {
    submitRegisterBtn.addEventListener("click", async () => {
      const u = document.getElementById("registerUsername").value.trim();
      const p = document.getElementById("registerPassword").value;
      const pc = document.getElementById("registerPasswordConfirm").value;
      const errDiv = document.getElementById("registerError");

      if (!u || !p) {
        errDiv.textContent = "用户名和密码不能为空";
        errDiv.style.display = "block";
        return;
      }
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(u)) {
        errDiv.textContent = "用户名需 3—20 位字母、数字或下划线";
        errDiv.style.display = "block";
        return;
      }
      if (Array.from(p).length < 8 || Array.from(p).length > 128) {
        errDiv.textContent = "密码需要 8—128 个字符";
        errDiv.style.display = "block";
        return;
      }
      if (p !== pc) {
        errDiv.textContent = "两次输入的密码不一致";
        errDiv.style.display = "block";
        return;
      }

      const codeInput = document.getElementById("registerCode");
      const registrationCode = codeInput ? codeInput.value.trim() : "";

      try {
        const res = await getJson("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: u, password: p, registrationCode })
        });
        localStorage.setItem("token", res.token);
        localStorage.setItem("username", res.username);
        localStorage.setItem("quota", res.quota);
        updateAuthUI();
        const shouldGenerate = state.pendingGenerateAfterAuth;
        hideAuthModal({ keepPending: shouldGenerate });
        showNotification(`注册成功！${state.config?.welcomePoints ?? res.quota}积分已到账。`);
        document.getElementById("registerUsername").value = "";
        document.getElementById("registerPassword").value = "";
        document.getElementById("registerPasswordConfirm").value = "";
        if (codeInput) codeInput.value = "";
        updateSelectionCount();
        updateGenerateButtons();
        if (shouldGenerate) {
          state.pendingGenerateAfterAuth = false;
          generate();
        }
      } catch (err) {
        errDiv.textContent = err.message || "注册失败";
        errDiv.style.display = "block";
      }
    });
  }

  // Copy WeChat ID handler
  const wechatCopyBtn = document.getElementById("wechatCopyBtn");
  if (wechatCopyBtn) {
    wechatCopyBtn.addEventListener("click", () => {
      const wechatId = document.getElementById("wechatIdVal").textContent;
      navigator.clipboard.writeText(wechatId).then(() => {
        const originalText = wechatCopyBtn.textContent;
        wechatCopyBtn.textContent = "已复制！";
        wechatCopyBtn.style.background = "#10b981";
        setTimeout(() => {
          wechatCopyBtn.textContent = originalText;
          wechatCopyBtn.style.background = "";
        }, 1500);
      }).catch(err => {
        console.error("Failed to copy WeChat ID:", err);
        showNotification("复制失败，请手动选择微信号复制。");
      });
    });
  }

  // WeChat QR Code Click Preview handler
  const wechatQrImg = document.querySelector(".wechat-qr-img");
  if (wechatQrImg) {
    wechatQrImg.addEventListener("click", () => {
      showImagePreview("/wechat-qr.jpg", "管理员微信二维码 (扫码索要验证码)");
    });
  }

  // History Modal handlers
  if (els.historyButton) {
    els.historyButton.addEventListener("click", openHistory);
  }
  if (els.closeHistoryButton) {
    els.closeHistoryButton.addEventListener("click", () => {
      els.historyModal.hidden = true;
    });
  }

  // Lightbox Modal handlers
  if (els.closeLightboxButton) {
    els.closeLightboxButton.addEventListener("click", closeImagePreview);
  }
  if (els.lightboxModal) {
    els.lightboxModal.addEventListener("click", (e) => {
      // Close lightbox when clicking the backdrop, but not the container itself
      if (e.target === els.lightboxModal) {
        closeImagePreview();
      }
    });
  }
}

// --- Top-up & Payment UI Logic ---

let topupState = {
  selectedAmount: "9.9",
  selectedPoints: 100,
  paymentMethod: "alipay"
};

function openTopup() {
  if (els.topupModal) {
    els.topupModal.hidden = false;
    resetTopupModalSelection();
  }
}

function closeTopup() {
  if (els.topupModal) {
    els.topupModal.hidden = true;
  }
}

function resetTopupModalSelection() {
  const packages = els.topupModal.querySelectorAll(".style-card-btn");
  packages.forEach(pkg => {
    const amt = pkg.getAttribute("data-amount");
    if (amt === "9.9") {
      pkg.classList.add("active");
    } else {
      pkg.classList.remove("active");
    }
  });

  topupState.selectedAmount = "9.9";
  topupState.selectedPoints = 100;
  topupState.paymentMethod = "alipay";

  els.payMethodAlipay.classList.add("active");
  els.payMethodWechat.classList.remove("active");

  els.submitPayButton.textContent = `立即支付 ￥9.9 元`;
}

function setupTopupEvents() {
  if (!els.topupModal) return;

  const packages = els.topupModal.querySelectorAll(".style-card-btn");
  packages.forEach(pkg => {
    pkg.addEventListener("click", () => {
      packages.forEach(p => p.classList.remove("active"));
      pkg.classList.add("active");

      topupState.selectedAmount = pkg.getAttribute("data-amount");
      topupState.selectedPoints = parseInt(pkg.getAttribute("data-points"), 10);
      els.submitPayButton.textContent = `立即支付 ￥${topupState.selectedAmount} 元`;
    });
  });

  els.payMethodAlipay.addEventListener("click", () => {
    els.payMethodAlipay.classList.add("active");
    els.payMethodWechat.classList.remove("active");
    topupState.paymentMethod = "alipay";
  });

  els.payMethodWechat.addEventListener("click", () => {
    els.payMethodAlipay.classList.remove("active");
    els.payMethodWechat.classList.add("active");
    topupState.paymentMethod = "wechat";
  });

  els.closeTopupButton.addEventListener("click", closeTopup);
  els.topupButton.addEventListener("click", openTopup);

  els.submitPayButton.addEventListener("click", async () => {
    try {
      els.submitPayButton.disabled = true;
      els.submitPayButton.textContent = "创建支付中...";

      const res = await getJson("/api/payment/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: parseFloat(topupState.selectedAmount),
          points: topupState.selectedPoints,
          paymentMethod: topupState.paymentMethod
        })
      });

      if (res.error) {
        alert("创建订单失败: " + res.error);
        return;
      }

      // Open cashier in new window
      const payWindow = window.open(res.payUrl, "_blank");

      // Polling or check focus to refresh points when they return
      const checkInterval = setInterval(async () => {
        if (!payWindow || payWindow.closed) {
          clearInterval(checkInterval);
          // Refresh user profile/points info!
          await refreshUserProfile();
        }
      }, 1000);

    } catch (err) {
      alert("支付发起失败: " + err.message);
    } finally {
      els.submitPayButton.disabled = false;
      els.submitPayButton.textContent = `立即支付 ￥${topupState.selectedAmount} 元`;
    }
  });
}

function showNotification(msg) {
  const box = document.createElement("div");
  box.style.position = "fixed";
  box.style.bottom = "20px";
  box.style.right = "20px";
  box.style.background = "#1e293b";
  box.style.color = "#ffffff";
  box.style.padding = "10px 20px";
  box.style.borderRadius = "6px";
  box.style.boxShadow = "0 10px 15px -3px rgba(0, 0, 0, 0.1)";
  box.style.zIndex = "9999";
  box.style.fontSize = "13px";
  box.style.fontWeight = "700";
  box.textContent = msg;
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3000);
}

/** 展示页的「登录 / 注册 / 历史记录」跳到 /create?auth=login|register 或 ?open=history。 */
function applyLandingIntent() {
  const params = new URLSearchParams(window.location.search);
  const auth = params.get("auth");
  const open = params.get("open");
  if (!auth && !open) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  const loggedIn = Boolean(localStorage.getItem("token"));
  if (open === "history") {
    if (loggedIn) openHistory();
    else showAuthModal("login");
  } else if (!loggedIn && (auth === "login" || auth === "register")) {
    showAuthModal(auth);
  }
}

async function init() {
  setupAuthEvents();
  setupTopupEvents();
  updateAuthUI();
  refreshUserProfile().catch(() => {});

  const [catalogData, configData] = await Promise.all([
    getJson("/api/content-packs"),
    getJson("/api/config")
  ]);

  state.contentPacks = catalogData.contentPacks || [];
  state.generationPlans = catalogData.generationPlans || [];
  for (const plan of state.generationPlans) {
    if (plan?.id && plan?.name) SAMPLE_PLAN_NAMES[plan.id] = plan.name;
  }
  state.styles = catalogData.styles || [];
  state.ratios = catalogData.ratios || [];
  state.imageSizes = catalogData.imageSizes || [];
  state.config = { ...configData, apiKey: configData.apiKey || "" };
  state.defaultOutputDir = configData.defaultOutputDir || "";
  const welcomeEl = document.getElementById("welcomePointsText");
  if (welcomeEl && Number.isSafeInteger(configData.welcomePoints)) welcomeEl.textContent = configData.welcomePoints;
  state.activeContentPackId = state.contentPacks[0]?.id || "";
  const firstPlan = plansForActivePack()[0];
  state.selectedPlanId = firstPlan?.id || "";
  state.selectedStyleId = firstPlan?.defaultStyleId || state.styles[0]?.id || "";

  els.outputDirInput.value = "default_saas_output";

  if (state.config.provider === "evolink" || state.config.provider === "z-image-turbo") {
    if (els.modelSection) els.modelSection.style.display = "block";
    state.models = imageModels;
    state.selectedModel = defaultModel;
    renderModels();
  } else {
    if (els.modelSection) els.modelSection.style.display = "none";
    state.selectedModel = defaultModel;
  }

  applyXhsPlaceholders();
  renderContentPackSelect();
  renderPlans();
  renderStyles();
  renderRatios();
  renderImageSizes();
  renderPreview();
  updateConfigStatus();
  updateOverviewStats();
  setProgress(0, 0, "等待开始");
  await loadItems();
  updateSelectionCount();
  setupMobileNav();
  applyLandingIntent();
  logMessage(`内容配置已加载：${state.contentPacks.length} 个内容包，${state.generationPlans.length} 个生成方案。`);
}

els.settingsButton.addEventListener("click", openSettings);
document.querySelector('#contentPolicy').addEventListener('change', e => { state.contentPolicy=e.target.value;updateCustomWorkspace(false); });
document.querySelector('#pageTextMode').addEventListener('change', e => { state.pageDrafts[state.activePage].textMode=e.target.value;updateCustomWorkspace(false); });
document.querySelector('#enrichPage').addEventListener('click', async () => {
  if (state.isPreparing || state.isGenerating) return;
  state.isPreparing=true;updateCustomWorkspace(false);
  try { await enrichSelectedContent([state.pageDrafts[state.activePage].id], true); }
  catch(error) { renderCustomWarnings([error.message]); }
  finally { state.isPreparing=false;updateCustomWorkspace(); }
});
document.querySelector('#restorePageSource').addEventListener('click', () => {
  const page=state.pageDrafts[state.activePage];
  if (!page.enriched) return;
  page.content=page.originalContent || ''; page.title=page.originalTitle ?? page.title;page.enriched=false;
  delete page.additions; delete page.notice; state.contentPolicy = 'strict'; updateCustomWorkspace();
});
document.querySelector('#previewContentDraft').addEventListener('click', async () => {
  const items=state.items.filter(i=>state.selectedItemIds.has(i.id));
  if (!items.length) { showNotification('请先选择需要生成的内容'); return; }
  const select=document.querySelector('#draftItemSelect');
  select.replaceChildren(...items.map(i=>new Option(i.title,i.id)));
  document.querySelector('#contentDraftDialog').showModal();
  try { await loadPresetDraft(items[0].id); } catch(error) { document.querySelector('#contentDraftStatus').textContent=error.message; }
});
document.querySelector('#draftItemSelect').addEventListener('change', async e => {
  try { await loadPresetDraft(e.target.value); } catch(error) { document.querySelector('#contentDraftStatus').textContent=error.message; }
});
els.closeSettingsButton.addEventListener("click", closeSettings);
els.providerSelect.addEventListener("change", () => {
  state.config.provider = els.providerSelect.value;
  const showModel = state.config.provider === "yunwu";
  els.modelSelectLabel.style.display = showModel ? "" : "none";
  if (showModel) {
    let savedModel = state.config.model || "dall-e-3";
    if (savedModel === "gpt-image2") {
      savedModel = "gpt-image-2";
    }
    const isPreset = ["dall-e-3", defaultModel, "gpt-image-2", "flux", "wanx-v1"].includes(savedModel);
    if (isPreset) {
      els.modelSelect.value = savedModel;
      els.customModelLabel.style.display = "none";
    } else {
      els.modelSelect.value = "custom";
      els.customModelLabel.style.display = "";
      els.customModelInput.value = savedModel;
    }
  } else {
    els.customModelLabel.style.display = "none";
  }
  renderRatios(); renderImageSizes(); updateCustomWorkspace(false);
  updateGenerateButtons();
});

els.modelSelect.addEventListener("change", () => {
  els.customModelLabel.style.display = els.modelSelect.value === "custom" ? "" : "none";
});
els.apiKeyInput.addEventListener("input", updateGenerateButtons);
els.outputDirInput.addEventListener("input", updateGenerateButtons);
els.presetContentTab.addEventListener("click", () => setSourceTab("preset"));
els.customContentTab.addEventListener("click", () => setSourceTab("custom"));
document.querySelector('#sourceText').addEventListener('click', () => { state.inputSource = 'text'; updateCustomWorkspace(); });
document.querySelector('#sourceFile').addEventListener('click', () => { state.inputSource = 'file'; updateCustomWorkspace(); });
document.querySelector('#modeAuto').addEventListener('click', () => setCustomMode('auto'));
document.querySelector('#modePages').addEventListener('click', () => setCustomMode('pages'));
document.querySelector('#compactStyleSelect').addEventListener('change', e => { state.styleManuallySelected = true; state.selectedStyleId = e.target.value; renderStyles(); updateSelectionCount(); });
document.querySelector('#seriesModel').addEventListener('change', e => {state.selectedModel=e.target.value;if(!availableSizes().includes(state.selectedImageSize))state.selectedImageSize='1K';renderModels();renderImageSizes();updateCustomWorkspace(false);});
document.querySelector('#seriesRatio').addEventListener('change', e => {state.selectedRatio=e.target.value;renderRatios();renderImageSizes();updateCustomWorkspace(false);});
document.querySelector('#seriesSize').addEventListener('change', e => {state.selectedImageSize=e.target.value;renderImageSizes();updateSelectionCount();});
document.querySelector('#pageCount').addEventListener('change', e => {
  const count = Number(e.target.value), old = state.pageDrafts.length;
  if (!Number.isInteger(count) || count < 1 || count > 50) { e.target.value = old; showNotification('图片数量请输入1—50的整数'); return; }
  if (count < old && state.pageDrafts.slice(count).some(p => p.title || p.content || p.visualNotes) && !confirm(`将移除最后 ${old-count} 页及其编辑内容，是否继续？`)) {e.target.value=old;return;}
  state.pageDrafts = state.pageDrafts.slice(0,count);
  while(state.pageDrafts.length < count) state.pageDrafts.push(newPage());
  updateCustomWorkspace();
});
document.querySelector('#addPage').addEventListener('click', () => { if(state.pageDrafts.length < 50) {state.pageDrafts.push(newPage());state.activePage=state.pageDrafts.length-1;updateCustomWorkspace();} });
document.querySelector('#pageDelete').addEventListener('click', () => {
  const p = state.pageDrafts[state.activePage];
  if (state.pageDrafts.length < 2 || (p.title || p.content || p.visualNotes) && !confirm('删除这一页及其编辑内容？其他页不会改变。')) return;
  state.pageDrafts.splice(state.activePage,1);updateCustomWorkspace();
});
for(const [id,delta] of [['pageUp',-1],['pageDown',1]]) document.getElementById(id).addEventListener('click', () => {
  const next = state.activePage+delta;if(next<0 || next>=state.pageDrafts.length)return;
  [state.pageDrafts[next],state.pageDrafts[state.activePage]]=[state.pageDrafts[state.activePage],state.pageDrafts[next]];state.activePage=next;updateCustomWorkspace();
  state.generatedOutputs=mergePageOutputs(state.generatedOutputs,[],state.pageDrafts.map(p=>p.id));renderPreview();
});
for(const [id,key] of [['pageTitle','title'],['pageBody','content'],['pageVisual','visualNotes']]) document.getElementById(id).addEventListener('input', e => {state.pageDrafts[state.activePage][key]=e.target.value;updateCustomWorkspace(false);});
document.querySelector('#bulkPages').addEventListener('click', () => document.querySelector('#bulkDialog').showModal());
document.querySelector('#importPages').addEventListener('click', () => {
  try { const pages=parsePages(document.querySelector('#bulkText').value); if(replacePages(pages)) {state.inputSource='text';updateCustomWorkspace();document.querySelector('#bulkDialog').close();} }
  catch(e) {document.querySelector('#bulkStatus').textContent=e.message;}
});
document.querySelector('#generateSeries').addEventListener('click', () => {state.selectedCustomModuleIds=new Set(state.pageDrafts.map(p=>p.id));generate();});
document.querySelector('#generateCurrent').addEventListener('click', () => generate(state.pageDrafts[state.activePage].id));
document.querySelector('#generateAuto').addEventListener('click', () => generate());
els.contentPackSelect.addEventListener("change", () => {
  logToServer(`contentPackSelect change triggered: val=${els.contentPackSelect.value}`);
  setContentPack(els.contentPackSelect.value).catch((error) => {
    logToServer(`contentPackSelect catch: ${error.message} - stack: ${error.stack}`);
    logMessage(error.message);
  });
});
els.searchButton.addEventListener("click", filterItems);
els.searchInput.addEventListener("input", filterItems);
document.querySelector('#topicShortcuts').addEventListener('click', e => {
  const button=e.target.closest('button[data-topic]'); if(!button)return;
  els.searchInput.value=button.dataset.topic;filterItems();
});
document.querySelector('#selectVisible').addEventListener('click',()=>{state.filteredItems.forEach(item=>state.selectedItemIds.add(item.id));renderItems();updateSelectionCount();});
document.querySelector('#clearSelected').addEventListener('click',()=>{state.selectedItemIds.clear();renderItems();updateSelectionCount();});
els.searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    filterItems();
  }
});
els.saveConfigButton.addEventListener("click", () => saveConfig().catch((error) => {
  els.saveStatus.textContent = error.message;
}));
els.toggleKeyButton.addEventListener("click", () => {
  const show = els.apiKeyInput.type === "password";
  els.apiKeyInput.type = show ? "text" : "password";
  els.toggleKeyButton.textContent = show ? "隐藏" : "显示";
});
els.generateButton.addEventListener("click", generate);
els.generateTopButton.addEventListener("click", generate);

els.fileInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  // Reset value immediately so re-selecting the same file triggers change again,
  // and prevents the OS dialog from re-opening on subsequent uploadDropZone clicks.
  els.fileInput.value = "";
  if (file) uploadFile(file);
});

els.uploadDropZone.addEventListener("click", (event) => {
  if (event.target !== els.fileInput) {
    els.fileInput.click();
  }
});

els.uploadDropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  els.uploadDropZone.classList.add("dragover");
});

els.uploadDropZone.addEventListener("dragleave", () => {
  els.uploadDropZone.classList.remove("dragover");
});

els.uploadDropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  els.uploadDropZone.classList.remove("dragover");
  if (event.dataTransfer.files[0]) uploadFile(event.dataTransfer.files[0]);
});

els.parseTextButton.addEventListener("click", parseTextInput);

init().catch((error) => {
  logMessage(`初始化失败：${error.message}`);
});

window.switchToMobileTab = switchToMobileTab;

function switchToMobileTab(tab) {
  const appShell = document.querySelector(".app-shell");
  if (appShell) {
    appShell.setAttribute("data-mobile-tab", tab);
    const navItems = document.querySelectorAll(".mobile-nav-item");
    navItems.forEach(item => {
      if (item.getAttribute("data-tab") === tab) {
        item.classList.add("active");
      } else {
        item.classList.remove("active");
      }
    });
  }
}

function setupMobileNav() {
  const mobileNavItems = document.querySelectorAll(".mobile-nav-item");
  mobileNavItems.forEach(item => {
    item.addEventListener("click", () => {
      const tab = item.getAttribute("data-tab");
      switchToMobileTab(tab);
    });
  });
}

// Refresh balances after an administrator adds points, without requiring sign-out.
window.addEventListener("focus", () => refreshUserProfile());
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshUserProfile(); });
setInterval(() => { if (!document.hidden) refreshUserProfile(); }, 15000);
els.customTextarea.addEventListener("input", () => {
  if (state.customMode !== "auto") return;
  if (state.customModules.length) {
    state.customModules = [];
    state.selectedCustomModuleIds.clear();
    renderCustomModules();
    renderCustomWarnings(["内容已更新，请重新整理成图。"]);
  }
  const count = Array.from(els.customTextarea.value.replace(/\s/gu, "")).length;
  document.getElementById("sourceCharCount").textContent = `${count} 字 · ${count <= 500 ? "单张视觉摘要" : "按主题整理"}`;
});
