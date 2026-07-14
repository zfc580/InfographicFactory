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
  activeSourceTab: "preset",
  customModules: [],
  selectedCustomModuleIds: new Set(),
  models: [],
  selectedModel: ""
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
  generatedFilter: document.querySelector("#generatedFilter"),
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
  if (token) {
    if (!options.headers) {
      options.headers = {};
    }
    options.headers["Authorization"] = `Bearer ${token}`;
  }
  const response = await fetch(url, options);
  
  // If unauthorized, clear local session and prompt login
  if (response.status === 401 || response.status === 403) {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
    localStorage.removeItem("quota");
    updateAuthUI();
    showAuthModal();
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "请先登录账户");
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
    const isPreset = ["dall-e-3", "gpt-image-2", "flux", "wanx-v1"].includes(savedModel);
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
  state.activeSourceTab = tabName;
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
      state.selectedStyleId = customPlan.defaultStyleId || state.styles[0]?.id || "";
      renderPlans();
      renderStyles();
    }
  } else {
    // Switch back to preset mode: restore appropriate plan for the active pack
    const firstPlan = plansForActivePack()[0];
    if (firstPlan && state.selectedPlanId === "custom_single_page") {
      state.selectedPlanId = firstPlan.id;
      state.selectedStyleId = firstPlan.defaultStyleId || state.styles[0]?.id || "";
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
    els.planStat.textContent = plan ? `${plan.pages.length} 页/条` : "未选择";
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
    ? `${pack.description} 当前共有 ${pack.itemCount} 条内容，已生成 ${pack.generatedCount || 0} 条。`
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
        <small>${plan.pages.length} 页/条 · ${escapeHtml(purposeText(plan.purpose))}</small>
      </div>
      <p>${escapeHtml(plan.description)}</p>
      <span>${escapeHtml(plan.includedFields.slice(0, 5).join(" / "))}</span>
    `;
    button.addEventListener("click", () => setPlan(plan.id));
    els.planGrid.append(button);
  }
  const plan = activePlan();
  els.planMeta.textContent = plan ? `${plan.pages.length} 页/条 · ${plan.suitableFor}` : "选择用途";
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
  const generated = els.generatedFilter.value;

  state.filteredItems = state.items.filter((item) => {
    const matchesKeyword = !keyword || String(item.searchText || "").toLowerCase().includes(keyword);
    const matchesSubject = subject === "all" || item.subject === subject;
    const matchesGrade = grade === "all" || item.grade === grade;
    const matchesGenerated = generated === "all"
      || generated === "generated" && item.generated
      || generated === "ungenerated" && !item.generated;
    return matchesKeyword && matchesSubject && matchesGrade && matchesGenerated;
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
        <em>${item.generated ? "已生成" : "未生成"}</em>
      </div>
      <div class="item-row-meta">${escapeHtml(item.subtitle || "")} · ${escapeHtml((item.tags || []).slice(0, 4).join(" / "))}</div>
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
    button.innerHTML = `
      <div class="style-preview" style="background: ${style.preview.background}">
        <span>${escapeHtml(style.preview.label)}</span>
      </div>
      <div>
        <h3>${escapeHtml(style.name)}</h3>
        <p>${escapeHtml(style.description)}</p>
      </div>
    `;
    button.addEventListener("click", () => {
      state.selectedStyleId = style.id;
      renderStyles();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.styleGrid.append(button);
  }
}

function renderRatios() {
  els.ratioGroup.innerHTML = "";
  for (const ratio of state.ratios) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `ratio-button ${ratio === state.selectedRatio ? "active" : ""}`;
    button.textContent = ratio;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(ratio === state.selectedRatio));
    button.addEventListener("click", () => {
      state.selectedRatio = ratio;
      renderRatios();
      updateRunSummary();
      updateGenerateButtons();
    });
    els.ratioGroup.append(button);
  }
}

function renderImageSizes() {
  els.imageSizeGroup.innerHTML = "";
  for (const size of state.imageSizes) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `resolution-button ${size.value === state.selectedImageSize ? "active" : ""}`;
    button.innerHTML = `${escapeHtml(size.label)}<span>${escapeHtml(size.description)}</span>`;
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
  els.lightboxDownloadLink.href = url;
  els.lightboxDownloadLink.setAttribute("download", title ? `${title}.png` : "infographic.png");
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
      downloadBtn.href = item.previewUrl;
      downloadBtn.download = item.fileName;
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
      <span>方案：${escapeHtml(plan.name)}，${plan.pages.length} 页/模块</span>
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
    <span>方案：${escapeHtml(plan.name)}，${plan.pages.length} 页/条</span>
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
  if (state.isGenerating) missing.push("当前正在生成，请等待完成");
  if (isCustom) {
    if (state.selectedCustomModuleIds.size === 0) missing.push("请先上传文件或输入内容并拆分，然后勾选模块");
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
    let pointsPerImage = 1;
    if (state.selectedModel === "z-image-turbo" || state.selectedModel === "z-image") {
      if (state.selectedImageSize === "512") {
        pointsPerImage = 1;
      } else {
        pointsPerImage = 2;
      }
    } else if (state.selectedModel === "dall-e-3" || state.selectedModel === "gpt-image-2") {
      if (state.selectedImageSize === "512") {
        pointsPerImage = 5;
      } else {
        pointsPerImage = 10;
      }
    }
    const totalPoints = estimateOutputCount() * pointsPerImage;
    els.generateHint.textContent = `已满足生成条件，本次任务预计消耗 ${totalPoints} 积分（单张 ${pointsPerImage} 积分）。`;
  } else {
    els.generateHint.textContent = `还需要：${missing.join("、")}`;
  }
  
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
  state.selectedStyleId = plan.defaultStyleId || state.selectedStyleId || state.styles[0]?.id || "";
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
  state.selectedStyleId = firstPlan?.defaultStyleId || state.styles[0]?.id || "";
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

async function generate() {
  if (!localStorage.getItem("token")) {
    showAuthModal();
    logMessage("请先登录账户再开始批量生成项目图片。");
    showNotification("请先登录账户");
    return;
  }
  if (!canGenerate()) {
    logMessage("请确认已选择内容包、生成方案、内容、风格、图片比例、分辨率、输出目录。");
    return;
  }

  state.isGenerating = true;
  if (typeof switchToMobileTab === "function") switchToMobileTab("result");
  state.generatedOutputs = [];
  renderPreview();
  els.previewStatus.textContent = "生成中";
  updateGenerateButtons();
  const itemIds = state.activeSourceTab === "custom"
    ? Array.from(state.selectedCustomModuleIds)
    : Array.from(state.selectedItemIds);
  const contentPackId = state.activeSourceTab === "custom" ? "custom" : state.activeContentPackId;
  const estimatedTotal = estimateOutputCount();
  setProgress(0, estimatedTotal, "生成中");
  logMessage("正在按内容包、生成方案和风格包组装 Prompt...");

  try {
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
        model: state.selectedModel
      })
    });
    state.generatedOutputs = result.outputs || [];
    renderPreview();
    await loadItems();
    
    if (result.remainingQuota !== undefined) {
      localStorage.setItem("quota", result.remainingQuota);
      updateAuthUI();
    }
    
    setProgress(result.total, result.total, "已完成");
    logMessage([
      `生成完成：${result.itemTotal} 条内容，共 ${result.total} 张图片`,
      `内容包：${result.contentPackName}`,
      `生成方案：${result.planName}`,
      `输出目录：${result.outputDir}`,
      `风格包：${result.styleId}`,
      `图片比例：${result.ratio}`,
      `图片分辨率：${result.imageSize}`,
      "Prompt 已保存到 .local/runs/latest-prompts.json"
    ].join("\n"));
  } catch (error) {
    setProgress(0, estimatedTotal, "失败");
    logMessage(error.message);
  } finally {
    state.isGenerating = false;
    updateSelectionCount();
  }
}

function renderCustomWarnings(warnings) {
  els.customWarnings.innerHTML = warnings.map(w => `<div class="custom-warning-item">${escapeHtml(w)}</div>`).join("");
}

function renderCustomModules() {
  const modules = state.customModules;
  els.customModuleList.innerHTML = "";
  els.customItemCount.textContent = `${modules.length} 个模块`;

  if (modules.length === 0) {
    els.customModuleList.innerHTML = '<div class="list-empty">上传文件或输入内容后，拆分结果会显示在这里</div>';
    updateSelectionCount();
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const mod of modules) {
    const label = document.createElement("label");
    label.className = "custom-module-card";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.selectedCustomModuleIds.has(mod.id);
    input.addEventListener("change", () => {
      if (input.checked) state.selectedCustomModuleIds.add(mod.id);
      else state.selectedCustomModuleIds.delete(mod.id);
      els.customItemCount.textContent = `${state.selectedCustomModuleIds.size} / ${modules.length} 已选`;
      updateSelectionCount();
    });

    const body = document.createElement("div");
    body.className = "custom-module-body";
    body.innerHTML = `
      <div class="custom-module-title">${escapeHtml(mod.title)}</div>
      <div class="custom-module-preview">${escapeHtml(mod.content)}</div>
    `;

    const meta = document.createElement("span");
    meta.className = "custom-module-meta";
    meta.textContent = `${mod.charCount} 字`;

    label.append(input, body, meta);
    fragment.append(label);
  }
  els.customModuleList.append(fragment);

  if (state.selectedCustomModuleIds.size === 0) {
    for (const mod of modules) state.selectedCustomModuleIds.add(mod.id);
    renderCustomModules();
    return;
  }
  els.customItemCount.textContent = `${state.selectedCustomModuleIds.size} / ${modules.length} 已选`;
  updateSelectionCount();
}

function getFileExt(fileName) {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : "";
}

async function uploadFile(file) {
  if (!file) return;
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

  els.uploadStatus.textContent = "正在上传和解析...";
  els.uploadStatus.className = "upload-status loading";
  els.uploadDropZone.style.pointerEvents = "none";
  els.uploadDropZone.style.opacity = "0.7";

  try {
    const formData = new FormData();
    formData.append("file", file);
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

    state.customModules = data.modules || [];
    state.selectedCustomModuleIds.clear();
    renderCustomWarnings(data.warnings || []);
    renderCustomModules();
    els.uploadStatus.textContent = `已解析：${file.name}，拆分为 ${state.customModules.length} 个模块`;
    els.uploadStatus.className = "upload-status success";

    await syncCustomItemsToServer();
  } catch (error) {
    els.uploadStatus.textContent = error.message;
    els.uploadStatus.className = "upload-status error";
  } finally {
    els.uploadDropZone.style.pointerEvents = "";
    els.uploadDropZone.style.opacity = "";
  }
}

async function parseTextInput() {
  const text = els.customTextarea.value.trim();
  if (!text) {
    els.customWarnings.innerHTML = '<div class="custom-warning-item">请先输入内容</div>';
    return;
  }

  els.parseTextButton.disabled = true;
  els.parseTextButton.textContent = "解析中...";

  try {
    const headers = { "Content-Type": "application/json" };
    const token = localStorage.getItem("token");
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const response = await fetch("/api/parse-text", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ text })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "解析失败");

    state.customModules = data.modules || [];
    state.selectedCustomModuleIds.clear();
    renderCustomWarnings(data.warnings || []);
    renderCustomModules();

    if (state.customModules.length === 0) {
      els.parseTextButton.textContent = "解析并拆分";
      els.parseTextButton.disabled = false;
      return;
    }
    await syncCustomItemsToServer();
  } catch (error) {
    els.customWarnings.innerHTML = `<div class="custom-warning-item">${escapeHtml(error.message)}</div>`;
  } finally {
    els.parseTextButton.textContent = "解析并拆分";
    els.parseTextButton.disabled = false;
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
      example: "",
      steps: [],
      answer: "",
      pitfall: "",
      mnemonic: "",
      practice: []
    },
    source: mod
  }));

  const headers = { "Content-Type": "application/json" };
  const token = localStorage.getItem("token");
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  await fetch("/api/custom-items", {
    method: "POST",
    headers: headers,
    body: JSON.stringify({ items })
  });
}

// --- Auth Subsystem ---

function showAuthModal() {
  const modal = document.getElementById("authModal");
  if (modal) modal.hidden = false;
  
  const loginSec = document.getElementById("loginFormSection");
  const regSec = document.getElementById("registerFormSection");
  if (loginSec) loginSec.style.display = "block";
  if (regSec) regSec.style.display = "none";
  
  const title = document.getElementById("authModalTitle");
  if (title) title.textContent = "用户登录";
  
  const loginErr = document.getElementById("loginError");
  const regErr = document.getElementById("registerError");
  if (loginErr) loginErr.style.display = "none";
  if (regErr) regErr.style.display = "none";
}

function hideAuthModal() {
  const modal = document.getElementById("authModal");
  if (modal) modal.hidden = true;
}

function updateAuthUI() {
  const token = localStorage.getItem("token");
  const username = localStorage.getItem("username");
  const quota = localStorage.getItem("quota");

  const loginBtn = document.getElementById("loginButton");
  const userInfoDiv = document.getElementById("userInfo");
  const loggedInUserSpan = document.getElementById("loggedInUser");
  const userQuotaSpan = document.getElementById("userQuota");

  if (token) {
    if (loginBtn) loginBtn.style.display = "none";
    if (userInfoDiv) userInfoDiv.style.display = "inline-flex";
    if (loggedInUserSpan) loggedInUserSpan.textContent = username;
    if (userQuotaSpan) userQuotaSpan.textContent = `积分: ${quota ?? "--"} 分`;
  } else {
    if (loginBtn) loginBtn.style.display = "inline-flex";
    if (userInfoDiv) userInfoDiv.style.display = "none";
  }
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
    loginBtn.addEventListener("click", showAuthModal);
  }

  const closeAuthBtn = document.getElementById("closeAuthButton");
  if (closeAuthBtn) {
    closeAuthBtn.addEventListener("click", hideAuthModal);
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
      renderCustomModules();
      showNotification("已安全退出登录");
    });
  }

  const switchRegisterLink = document.getElementById("switchToRegister");
  if (switchRegisterLink) {
    switchRegisterLink.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById("loginFormSection").style.display = "none";
      document.getElementById("registerFormSection").style.display = "block";
      document.getElementById("authModalTitle").textContent = "注册账号";
      document.getElementById("registerError").style.display = "none";
    });
  }

  const switchLoginLink = document.getElementById("switchToLogin");
  if (switchLoginLink) {
    switchLoginLink.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById("loginFormSection").style.display = "block";
      document.getElementById("registerFormSection").style.display = "none";
      document.getElementById("authModalTitle").textContent = "用户登录";
      document.getElementById("loginError").style.display = "none";
    });
  }

  // Login handler
  const submitLoginBtn = document.getElementById("submitLoginButton");
  if (submitLoginBtn) {
    submitLoginBtn.addEventListener("click", async () => {
      const u = document.getElementById("loginUsername").value.trim();
      const p = document.getElementById("loginPassword").value.trim();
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
        hideAuthModal();
        showNotification("登录成功！");
        document.getElementById("loginUsername").value = "";
        document.getElementById("loginPassword").value = "";
        
        // Reload settings and configurations
        const catalogData = await getJson("/api/content-packs");
        state.contentPacks = catalogData.contentPacks || [];
        renderContentPackSelect();
      } catch (err) {
        errDiv.textContent = err.message || "登录失败";
        errDiv.style.display = "block";
      }
    });
  }

  // Register handler
  const submitRegisterBtn = document.getElementById("submitRegisterButton");
  if (submitRegisterBtn) {
    submitRegisterBtn.addEventListener("click", async () => {
      const u = document.getElementById("registerUsername").value.trim();
      const p = document.getElementById("registerPassword").value.trim();
      const pc = document.getElementById("registerPasswordConfirm").value.trim();
      const errDiv = document.getElementById("registerError");

      if (!u || !p) {
        errDiv.textContent = "用户名和密码不能为空";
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
        hideAuthModal();
        showNotification("注册成功！已为您赠送免费额度。");
        document.getElementById("registerUsername").value = "";
        document.getElementById("registerPassword").value = "";
        document.getElementById("registerPasswordConfirm").value = "";
        if (codeInput) codeInput.value = "";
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
  state.styles = catalogData.styles || [];
  state.ratios = catalogData.ratios || [];
  state.imageSizes = catalogData.imageSizes || [];
  state.config = { ...configData, apiKey: configData.apiKey || "" };
  state.defaultOutputDir = configData.defaultOutputDir || "";
  state.activeContentPackId = state.contentPacks[0]?.id || "";
  const firstPlan = plansForActivePack()[0];
  state.selectedPlanId = firstPlan?.id || "";
  state.selectedStyleId = firstPlan?.defaultStyleId || state.styles[0]?.id || "";

  els.outputDirInput.value = "default_saas_output";

  if (state.config.provider === "evolink" || state.config.provider === "z-image-turbo") {
    if (els.modelSection) els.modelSection.style.display = "block";
    state.models = [
      { value: "z-image-turbo", label: "Z Image Turbo", description: "极速生成 · 高清画质 (消耗 1 ~ 2 积分 / 张)" },
      { value: "gpt-image-2", label: "GPT Image 2", description: "复杂语义 · 顶级拟真 (消耗 5 ~ 10 积分 / 张)" }
    ];
    state.selectedModel = state.config.model || "z-image-turbo";
    renderModels();
  } else {
    if (els.modelSection) els.modelSection.style.display = "none";
    state.selectedModel = "";
  }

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
  logMessage(`内容配置已加载：${state.contentPacks.length} 个内容包，${state.generationPlans.length} 个生成方案。`);
}

els.settingsButton.addEventListener("click", openSettings);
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
    const isPreset = ["dall-e-3", "gpt-image-2", "flux", "wanx-v1"].includes(savedModel);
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
  updateGenerateButtons();
});

els.modelSelect.addEventListener("change", () => {
  els.customModelLabel.style.display = els.modelSelect.value === "custom" ? "" : "none";
});
els.apiKeyInput.addEventListener("input", updateGenerateButtons);
els.outputDirInput.addEventListener("input", updateGenerateButtons);
els.presetContentTab.addEventListener("click", () => setSourceTab("preset"));
els.customContentTab.addEventListener("click", () => setSourceTab("custom"));
els.contentPackSelect.addEventListener("change", () => {
  logToServer(`contentPackSelect change triggered: val=${els.contentPackSelect.value}`);
  setContentPack(els.contentPackSelect.value).catch((error) => {
    logToServer(`contentPackSelect catch: ${error.message} - stack: ${error.stack}`);
    logMessage(error.message);
  });
});
els.searchButton.addEventListener("click", filterItems);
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
