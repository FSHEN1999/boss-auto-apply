const state = {
  token: localStorage.getItem("boss_saas_token") || "",
  gatewayAuthed: false,
  authMode: "login",
  humanCheck: null,
  user: null,
  resumeId: null,
  profileId: null,
  bossAccountId: null,
  taskId: null,
  jobId: null,
  threadId: null,
  profileSuggestion: null,
  profileReady: false,
  profileFormSignature: "",
  bossLoggedIn: false,
  taskRunning: false,
  localAgentReady: false,
};

const LOCAL_AGENT_CONFIG_KEY = "boss_saas_local_agent_config";
const BROWSER_AGENT_SOURCE = "boss-saas-web";
const BROWSER_AGENT_HELP = "请先安装并启用 browser_agent 浏览器扩展，然后刷新本页再启动任务。";
const LOCAL_WORKER_URL = "http://127.0.0.1:8790";
const LOCAL_WORKER_HELP = "请先在本机打开 BOSS Local Worker Agent，并保持窗口运行；检测到 127.0.0.1:8790 ready 后再启动任务。";
const LOCAL_WORKER_LAUNCH_URL = "boss-worker://start";
const CITY_OPTIONS = Array.isArray(window.CHINA_CITY_AREA_DATA) ? window.CHINA_CITY_AREA_DATA : [];

const $ = (id) => document.getElementById(id);

function on(id, event, handler) {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
}

function syncShellVisibility() {
  const loginScreen = $("loginScreen");
  let appShell = $("appShell");
  if (loginScreen) loginScreen.hidden = state.gatewayAuthed;
  if (state.gatewayAuthed && !appShell) {
    const template = $("appShellTemplate");
    if (template?.content) {
      document.body.insertBefore(template.content.cloneNode(true), $("toast"));
      appShell = $("appShell");
      bind();
      setupCityControls();
    }
  }
  if (!state.gatewayAuthed && appShell) {
    appShell.remove();
  }
  const workspaceIdentityPanel = $("workspaceIdentityPanel");
  if (workspaceIdentityPanel) workspaceIdentityPanel.hidden = true;
}

function splitCsv(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitRequirements(value) {
  return String(value || "")
    .split(/\n|,|，|;|；/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeCityName(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const compact = text.toLowerCase().replace(/\s+/g, "");
  const matched = CITY_OPTIONS.find((city) => {
    const names = [
      city.name,
      city.name.replace(/市$/, "").replace(/地区$/, "").replace(/自治州$/, ""),
      ...(city.aliases || []),
    ];
    return names.some((item) => compact === String(item).toLowerCase().replace(/\s+/g, ""));
  });
  if (matched) return matched.name;
  if (/[省市区县]$/.test(text)) return text;
  return `${text}市`;
}

function citySearchText(city) {
  return [
    city.province,
    city.name,
    city.name?.replace(/市$/, "").replace(/地区$/, "").replace(/自治州$/, ""),
    ...(city.aliases || []),
  ].filter(Boolean).join(" ");
}

function cityMatches(city, keyword) {
  const query = String(keyword || "").trim().toLowerCase().replace(/\s+/g, "");
  if (!query) return true;
  return citySearchText(city).toLowerCase().replace(/\s+/g, "").includes(query);
}

function renderCitySuggestions(open = true) {
  const input = $("cityInput");
  const panel = $("citySuggestions");
  if (!input || !panel) return;
  const keyword = input.value.trim();
  const matches = CITY_OPTIONS
    .filter((city) => cityMatches(city, keyword));

  if (!open || matches.length === 0) {
    panel.hidden = true;
    panel.innerHTML = "";
    panel.style.removeProperty("top");
    panel.style.removeProperty("left");
    panel.style.removeProperty("width");
    return;
  }

  const rect = input.getBoundingClientRect();
  panel.style.top = `${Math.round(rect.bottom + 6)}px`;
  panel.style.left = `${Math.round(rect.left)}px`;
  panel.style.width = `${Math.round(rect.width)}px`;
  panel.innerHTML = matches.map((city) => {
    const aliases = [
      city.province ? `${city.province} · ${city.name}` : city.name,
      ...(city.aliases || []),
    ].join(" / ");
    return `
      <button class="city-suggestion-item" type="button" data-city="${escapeHtml(city.name)}">
        <strong>${escapeHtml(city.name)}</strong>
        <span>${escapeHtml(aliases)}</span>
      </button>
    `;
  }).join("");
  panel.hidden = false;
}

function selectCity(cityName) {
  const input = $("cityInput");
  if (!input) return;
  input.value = normalizeCityName(cityName);
  const districtInput = $("districtInput");
  if (districtInput) districtInput.value = "";
  renderDistrictOptions();
  renderCitySuggestions(false);
}

function selectedCityValues() {
  const city = normalizeCityName($("cityInput")?.value || "深圳市") || "深圳市";
  const district = String($("districtInput")?.value || "").trim();
  if (!district || district === "全市") return [city];
  return [`${city}${district}`];
}

function selectedCityValue() {
  return selectedCityValues()[0] || "深圳市";
}

function currentCityOption() {
  const city = normalizeCityName($("cityInput")?.value || "");
  return CITY_OPTIONS.find((item) => item.name === city) || null;
}

function renderDistrictOptions() {
  const input = $("districtInput");
  const panel = $("districtSuggestions");
  if (!input || !panel) return;
  input.placeholder = "全市";
}

function districtMatches(district, keyword) {
  const query = String(keyword || "").trim().toLowerCase().replace(/\s+/g, "");
  if (!query) return true;
  return String(district || "").toLowerCase().replace(/\s+/g, "").includes(query);
}

function renderDistrictSuggestions(open = true) {
  const input = $("districtInput");
  const panel = $("districtSuggestions");
  if (!input || !panel) return;
  const city = currentCityOption();
  const districts = city?.districts || [];
  const keyword = input.value.trim();
  const matches = districts.filter((district) => districtMatches(district, keyword));
  const optionsHtml = [
    `<button class="city-suggestion-item district-suggestion-item" type="button" data-district="">
      <strong>全市</strong>
      <span>不限制区域</span>
    </button>`,
    ...matches.map((district) => {
      return `
        <button class="city-suggestion-item district-suggestion-item" type="button" data-district="${escapeHtml(district)}">
          <strong>${escapeHtml(district)}</strong>
          <span>点击选择该区域</span>
        </button>
      `;
    }),
  ].join("");

  if (!open) {
    panel.hidden = true;
    panel.innerHTML = "";
    panel.style.removeProperty("top");
    panel.style.removeProperty("left");
    panel.style.removeProperty("width");
    return;
  }

  const rect = input.getBoundingClientRect();
  panel.style.top = `${Math.round(rect.bottom + 6)}px`;
  panel.style.left = `${Math.round(rect.left)}px`;
  panel.style.width = `${Math.round(rect.width)}px`;
  panel.innerHTML = optionsHtml;
  panel.hidden = false;
}

function toggleDistrict(district) {
  const input = $("districtInput");
  if (input) input.value = district || "全市";
  renderDistrictSuggestions(false);
}

function setupCityControls() {
  const input = $("cityInput");
  const districtInput = $("districtInput");
  const suggestions = $("citySuggestions");
  const districtSuggestions = $("districtSuggestions");
  if (!input || input.dataset.bound === "1") {
    renderDistrictOptions();
    renderCitySuggestions(false);
    renderDistrictSuggestions(false);
    return;
  }
  input.dataset.bound = "1";
  input.addEventListener("input", () => {
    renderDistrictOptions();
    if (districtInput) districtInput.value = "";
    renderCitySuggestions(true);
    renderDistrictSuggestions(false);
  });
  input.addEventListener("focus", () => {
    renderCitySuggestions(true);
  });
  window.addEventListener("resize", () => {
    if (!suggestions?.hidden) renderCitySuggestions(true);
    if (!districtSuggestions?.hidden) renderDistrictSuggestions(true);
  });
  window.addEventListener("scroll", () => {
    if (!suggestions?.hidden) renderCitySuggestions(true);
    if (!districtSuggestions?.hidden) renderDistrictSuggestions(true);
  }, true);
  input.addEventListener("blur", () => {
    window.setTimeout(() => {
      const normalized = normalizeCityName(input.value);
      if (normalized) input.value = normalized;
      renderDistrictOptions();
      renderCitySuggestions(false);
      renderDistrictSuggestions(false);
    }, 120);
  });
  suggestions?.addEventListener("mousedown", (event) => {
    const item = event.target.closest(".city-suggestion-item");
    if (!item) return;
    event.preventDefault();
    selectCity(item.dataset.city || "");
  });
  if (districtInput && districtInput.dataset.bound !== "1") {
    districtInput.dataset.bound = "1";
    districtInput.addEventListener("input", () => renderDistrictSuggestions(true));
    districtInput.addEventListener("focus", () => renderDistrictSuggestions(true));
    districtInput.addEventListener("blur", () => {
      window.setTimeout(() => renderDistrictSuggestions(false), 120);
    });
    districtSuggestions?.addEventListener("mousedown", (event) => {
      const item = event.target.closest(".district-suggestion-item");
      if (!item) return;
      event.preventDefault();
      toggleDistrict(item.dataset.district || "");
    });
  }
  renderDistrictOptions();
  renderCitySuggestions(false);
  renderDistrictSuggestions(false);
}

function badgeClass(status) {
  if (["running", "logged_in", "local_confirmed", "active", "sent", "confirmed", "ok"].includes(status)) return "success";
  if (["paused", "pending_qr", "pending_user_login", "pending_confirm", "pending_user_confirm", "pending_local_execution", "draft"].includes(status)) return "warning";
  if (["no_match"].includes(status)) return "warning";
  if (["cancelled", "expired", "failed", "error"].includes(status)) return "error";
  return "info";
}

function setBadge(el, text, status = "info") {
  if (!el) return;
  el.className = `badge ${badgeClass(status)}`;
  el.textContent = text;
}

function setTaskActionState(kind, message = "") {
  const badge = $("activeTaskBadge");
  if (!badge) return;
  const panel = $("taskStatusPanel");
  const title = $("taskStatusTitle");
  const text = $("taskStatusText");
  if (panel) panel.className = `task-status-panel ${kind}`;
  if (kind === "loading") {
    setBadge(badge, message || "任务执行中...", "warning");
    if (title) title.textContent = "任务执行中";
    if (text) text.textContent = message || "系统正在真实筛岗并发起投递，请稍候。";
    return;
  }
  if (kind === "success") {
    setBadge(badge, message || "任务完成", "success");
    if (title) title.textContent = "任务完成";
    if (text) text.textContent = message || "本轮真实投递已经完成。";
    return;
  }
  if (kind === "error") {
    setBadge(badge, message || "任务失败", "error");
    if (title) title.textContent = "任务异常";
    if (text) text.textContent = message || "任务执行失败，请查看错误信息。";
    return;
  }
  if (kind === "warning") {
    setBadge(badge, message || "需要关注", "warning");
    if (title) title.textContent = "本轮候选不足";
    if (text) text.textContent = message || "本轮候选岗位不足，可调整薪资、岗位方向或目标数量后重试。";
    return;
  }
  if (kind === "pending") {
    setBadge(badge, message || "待本地 Agent 执行", "warning");
    if (title) title.textContent = "待本机执行";
    if (text) text.textContent = message || "任务已启动到本机执行队列，等待本机 worker 接入 BOSS 登录态。";
    return;
  }
  if (kind === "idle") {
    setBadge(badge, message || "未选择任务", "info");
    if (title) title.textContent = "等待启动";
    if (text) text.textContent = "生成任务并完成扫码后，可以启动真实投递。";
    return;
  }
}


function updateAutoReplyLink() {
  const link = $("autoReplyBtn");
  if (!link) return;
  const email = state.user?.email || "";
  if (email) {
    try {
      window.localStorage.setItem("boss_saas_current_email", email);
    } catch {}
  }
  const params = new URLSearchParams();
  if (email) params.set("email", email);
  if (state.profileId) params.set("profile_id", String(state.profileId));
  if (state.bossAccountId) params.set("boss_account_id", String(state.bossAccountId));
  if (state.taskId) params.set("task_id", String(state.taskId));
  const query = params.toString() ? `?${params.toString()}` : "";
  if (state.bossLoggedIn) {
    link.href = `http://127.0.0.1:8765/${query}`;
  }
}

function updateActionAvailability() {
  const hasProfile = !!state.profileReady;
  const hasTask = !!state.taskId;
  const isLoggedInBoss = !!state.bossLoggedIn;
  const isRunning = !!state.taskRunning;

  const taskSetupPanel = $("taskSetupPanel");
  const taskSetupLockHint = $("taskSetupLockHint");
  if (taskSetupPanel) taskSetupPanel.classList.toggle("is-locked", !hasProfile);
  if (taskSetupLockHint) taskSetupLockHint.hidden = hasProfile;

  const bossLoginPanel = $("bossLoginPanel");
  const bossLoginLockHint = $("bossLoginLockHint");
  if (bossLoginPanel) bossLoginPanel.classList.toggle("is-locked", !hasTask);
  if (bossLoginLockHint) bossLoginLockHint.hidden = hasTask;

  const createTaskBtn = $("createTaskBtn");
  if (createTaskBtn) createTaskBtn.disabled = !hasProfile || isRunning;

  const prepareLoginBtn = $("prepareLoginBtn");
  if (prepareLoginBtn) {
    prepareLoginBtn.classList.toggle("disabled", !hasTask || isRunning);
    prepareLoginBtn.setAttribute("aria-disabled", !hasTask || isRunning ? "true" : "false");
    prepareLoginBtn.tabIndex = !hasTask || isRunning ? -1 : 0;
    if (!hasTask || isRunning) {
      prepareLoginBtn.removeAttribute("href");
    } else if (!prepareLoginBtn.getAttribute("href")) {
      prepareLoginBtn.href = "https://www.zhipin.com/web/user/";
    }
  }

  const startTaskBtn = $("startTaskBtn");
  if (startTaskBtn) startTaskBtn.disabled = !hasTask || !isLoggedInBoss || isRunning;

  const autoReplyBtn = $("autoReplyBtn");
  if (autoReplyBtn) {
    const disabled = !hasTask || !isLoggedInBoss || isRunning;
    autoReplyBtn.classList.toggle("disabled", disabled);
    autoReplyBtn.setAttribute("aria-disabled", disabled ? "true" : "false");
    autoReplyBtn.tabIndex = disabled ? -1 : 0;
    if (disabled) {
      autoReplyBtn.removeAttribute("href");
    } else {
      updateAutoReplyLink();
    }
  }

  const cancelBtn = $("cancelBtn");
  if (cancelBtn) cancelBtn.disabled = !isRunning;
}

function setUiBusy(disabled) {
  const buttonIds = [
    "quickLocalBtn",
    "registerBtn",
    "loginBtn",
    "logoutBtn",
    "refreshBtn",
    "createResumeBtn",
    "uploadResumeBtn",
    "parseResumeBtn",
    "createTaskBtn",
    "prepareLoginBtn",
    "autoReplyBtn",
    "createThreadBtn",
    "appendMessageBtn",
    "replyBtn",
    "gatewayLoginBtn",
    "refreshHumanCheckBtn",
  ];
  for (const id of buttonIds) {
    const el = $(id);
    if (el) el.disabled = disabled;
  }
  if (disabled) {
    const startTaskBtn = $("startTaskBtn");
    if (startTaskBtn) startTaskBtn.disabled = true;
    const cancelBtn = $("cancelBtn");
    if (cancelBtn) cancelBtn.disabled = !state.taskRunning;
    return;
  }
  updateActionAvailability();
}

function toast(message, type = "info") {
  const el = $("toast");
  el.textContent = message;
  el.dataset.type = type;
  el.hidden = false;
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

function setBossLoginDialog(payload = {}) {
  const dialog = $("bossLoginDialog");
  if (!dialog) return;
  const title = $("bossLoginDialogTitle");
  const status = $("bossLoginDialogStatus");
  const hint = $("bossLoginDialogHint");
  const qrPanel = $("bossLoginQrPanel");
  const qrImage = $("bossLoginQrImage");
  const localActions = $("bossLocalLoginActions");

  dialog.className = `modal-backdrop ${badgeClass(payload.status || "")}`;
  if (title) title.textContent = payload.title || "本机 BOSS 登录确认";
  if (status) status.textContent = payload.status || "等待本机确认";
  if (hint) hint.textContent = payload.hint || "请在本机浏览器确认 BOSS 已登录。";
  if (qrPanel && qrImage) {
    if (payload.screenshotUrl) {
      qrImage.src = `${payload.screenshotUrl}${payload.screenshotUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
      qrPanel.hidden = false;
    } else {
      qrPanel.hidden = true;
    }
  }
  if (localActions) localActions.hidden = !payload.showLocalActions;
  dialog.hidden = false;
}

function closeBossLoginDialog() {
  const dialog = $("bossLoginDialog");
  if (dialog) dialog.hidden = true;
}

function openAgentConfigDialog() {
  const dialog = $("agentConfigDialog");
  if (dialog) dialog.hidden = false;
}

function closeAgentConfigDialog() {
  const dialog = $("agentConfigDialog");
  if (dialog) dialog.hidden = true;
}

function setAgentStatus(kind = "", title = "", message = "") {
  const dialog = $("agentConfigDialog");
  const box = $("agentStatus");
  const titleEl = $("agentStatusTitle");
  const textEl = $("agentStatusText");
  if (!box || !dialog) return;
  dialog.classList.remove("success", "error");
  if (!kind) {
    box.hidden = true;
    return;
  }
  dialog.classList.add(kind);
  box.hidden = false;
  if (titleEl) titleEl.textContent = title;
  if (textEl) textEl.textContent = message;
}

function resetActiveState() {
  state.user = null;
  state.resumeId = null;
  state.profileId = null;
  state.bossAccountId = null;
  state.taskId = null;
  state.jobId = null;
  state.threadId = null;
  state.profileSuggestion = null;
  state.profileReady = false;
  state.profileFormSignature = "";
  state.bossLoggedIn = false;
  const resumeText = $("resumeText");
  if (resumeText) resumeText.value = "";
  setTaskActionState("idle", "未选择任务");
  applyProfileSuggestion(null);
  renderJobs([]);
  updateActionAvailability();
}

function resetDownstreamState(message = "未选择任务") {
  state.profileId = null;
  state.profileFormSignature = "";
  state.bossAccountId = null;
  state.taskId = null;
  state.jobId = null;
  state.threadId = null;
  state.bossLoggedIn = false;
  state.taskRunning = false;
  setTaskActionState("idle", message);
  renderJobs([]);
  updateActionAvailability();
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, { ...options, headers });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    if (response.status === 401) {
      resetActiveState();
      localStorage.removeItem(STORAGE_KEY);
      throw new Error("登录已失效，请重新登录后再上传简历。");
    }
    const detail = payload && payload.detail ? payload.detail : payload;
    throw new Error(errorMessage(detail) || `HTTP ${response.status}`);
  }
  return payload;
}

function browserAgentMessage(type, payload = {}, options = {}) {
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const timeoutMs = Number(options.timeoutMs || 5000);
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error(`浏览器扩展 Agent ${Math.round(timeoutMs / 1000)}秒内未响应`));
    }, timeoutMs);
    function onMessage(event) {
      const data = event.data;
      if (!data || data.source !== "boss-browser-agent" || data.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (data.ok) {
        resolve(data.payload);
      } else {
        reject(new Error(data.payload?.error || "浏览器扩展 Agent 调用失败"));
      }
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: BROWSER_AGENT_SOURCE, requestId, type, ...payload }, "*");
  });
}

async function localWorkerRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${LOCAL_WORKER_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
  } catch (error) {
    throw new Error(`本机 worker 未连接。${LOCAL_WORKER_HELP}`);
  }
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    const detail = payload && payload.detail ? payload.detail : payload;
    throw new Error(errorMessage(detail) || `本机 worker HTTP ${response.status}`);
  }
  return payload;
}

async function checkLocalWorker() {
  const health = await localWorkerRequest("/health");
  state.localAgentReady = health.status === "ok";
  return health;
}

async function waitForLocalWorker(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return await checkLocalWorker();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
  throw lastError || new Error(`本机 worker 未在 ${Math.round(timeoutMs / 1000)} 秒内就绪。${LOCAL_WORKER_HELP}`);
}

function launchLocalWorkerAgent() {
  try {
    window.location.href = LOCAL_WORKER_LAUNCH_URL;
  } catch {
    // Custom protocol launch can be blocked by the browser; polling below still reports the actionable error.
  }
}

async function ensureLocalWorkerReady(timeoutMs = 30000) {
  try {
    return await checkLocalWorker();
  } catch {
    launchLocalWorkerAgent();
  }
  return waitForLocalWorker(timeoutMs);
}

async function runTaskWithLocalWorker(workerPayload) {
  await ensureLocalWorkerReady(30000);
  return localWorkerRequest("/run-task", {
    method: "POST",
    body: JSON.stringify(workerPayload),
  });
}

async function fillAppliedJobsFromLocalWorker(result = {}) {
  if (Array.isArray(result.applied_jobs) && result.applied_jobs.length) return result;
  if (!state.taskId) return result;
  try {
    const progressTask = await api(`/api/delivery-tasks/${state.taskId}/progress`);
    const anchor = progressTask?.progress_json?.log_anchor;
    if (!anchor) return result;
    const limit = Math.max(1, Number(result.applied || result.considered || $("targetCount")?.value || 1));
    const response = await localWorkerRequest("/apply-log-successes", {
      method: "POST",
      body: JSON.stringify({ anchor, limit }),
    });
    if (Array.isArray(response.items) && response.items.length) {
      result.applied_jobs = response.items;
    }
  } catch {
    // Keep the original result; the UI can still show the applied count.
  }
  return result;
}

async function completeTaskFromLocalWorker(result = {}) {
  if (!state.taskId) return;
  const status = result.status === "completed" ? "completed" : result.status === "no_match" ? "no_match" : "failed";
  const appliedJobs = normalizeAppliedJobs(result.applied_jobs);
  const syncedAppliedCount = appliedJobs.length;
  const fallbackMessage = syncedAppliedCount
    ? ""
    : "本机执行已完成，但宿主机 jobs_log.csv 没有新增 success 记录，本轮未形成可展示的投递明细。";
  await api(`/api/delivery-tasks/${state.taskId}/agent-complete`, {
    method: "POST",
    body: JSON.stringify({
      status,
      worker_id: "local-worker",
      message: result.message || fallbackMessage,
      progress: {
        stage: `local_worker_${status}`,
        applied: syncedAppliedCount,
        considered: Number(result.considered || result.raw?.run_summary?.considered || 0),
        skipped: Number(result.raw?.run_summary?.skipped || 0),
        last_note: result.message || fallbackMessage,
      },
      applied_jobs: appliedJobs,
    }),
  });
}

function agentConfigPayload() {
  return {
    provider: $("agentProvider")?.value.trim() || "openai_compatible",
    base_url: $("agentBaseUrl")?.value.trim(),
    api_key: $("agentApiKey")?.value.trim(),
    model: $("agentModel")?.value.trim(),
  };
}

function saveLocalAgentConfigToBrowser(payload) {
  window.localStorage.setItem(LOCAL_AGENT_CONFIG_KEY, JSON.stringify(payload));
}

function loadLocalAgentConfigFromBrowser() {
  try {
    const raw = window.localStorage.getItem(LOCAL_AGENT_CONFIG_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function loadLocalAgentConfig() {
  const config = loadLocalAgentConfigFromBrowser();
  if ($("agentProvider")) $("agentProvider").value = config.provider || "openai_compatible";
  if ($("agentBaseUrl")) $("agentBaseUrl").value = config.base_url || "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
  if ($("agentApiKey")) $("agentApiKey").value = config.api_key || "";
  if ($("agentModel")) $("agentModel").value = config.model || "qwen3.6-plus";
}

async function saveLocalAgentConfig() {
  const payload = agentConfigPayload();
  if (!payload.base_url || !payload.api_key || !payload.model) {
    throw new Error("请先填写本地 Agent 的 API 地址、API Key 和模型名");
  }
  const result = await api("/api/agent/config", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  localWorkerRequest("/config", {
    method: "POST",
    body: JSON.stringify(payload),
  }).catch(() => {});
  saveLocalAgentConfigToBrowser(payload);
  state.localAgentReady = true;
  setAgentStatus("success", "Agent 配置已保存", `后续画像生成和自动回复将使用 ${result.model || payload.model}`);
  toast("Agent 配置已保存", "success");
}

async function testAgentConfig(config) {
  return api("/api/agent/test", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

async function checkLocalAgent() {
  const payload = agentConfigPayload();
  if (!payload.base_url || !payload.api_key || !payload.model) {
    setAgentStatus("error", "该 Agent 无法调用", "请先填写 API 地址、API Key 和模型名");
    throw new Error("请先填写 API 地址、API Key 和模型名");
  }
  setAgentStatus("", "", "");
  try {
    const result = await testAgentConfig(payload);
    state.localAgentReady = true;
    setAgentStatus("success", "Agent 可正常调用", `${result.model || payload.model} 已返回有效响应`);
    toast("Agent 可正常调用", "success");
    return;
  } catch (error) {
    state.localAgentReady = false;
    setAgentStatus("error", "该 Agent 无法调用", errorMessage(error));
    toast("该 Agent 无法调用", "error");
    throw error;
  }
}

async function browserAgentProfileParse(rawText) {
  const config = loadLocalAgentConfigFromBrowser();
  if (!config.base_url || !config.api_key || !config.model) {
    throw new Error("请先保存本地 Agent 配置，再生成画像");
  }
  const url = `${String(config.base_url).replace(/\/$/, "")}/chat/completions`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.api_key}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: "You are a precise JSON-only extraction assistant." },
        {
          role: "user",
          content: [
            "从简历中提取画像，只输出JSON。",
            "字段: name,target_titles,skills,years_experience,summary。",
            "target_titles最多4个，skills最多10个，summary最多60字。",
            `简历:${String(rawText || "").slice(0, 5000)}`,
          ].join(""),
        },
      ],
      temperature: 0.2,
    }),
  });
  const payload = await response.json();
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.detail || JSON.stringify(payload);
    throw new Error(`本地 Agent 模型调用失败：${detail}`);
  }
  const content = payload?.choices?.[0]?.message?.content;
  if (!content) throw new Error("本地 Agent 模型返回为空");
  const match = String(content).match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(match ? match[0] : content);
  return { profile_suggestion: parsed };
}

async function serverFallbackProfileParse(rawText) {
  const result = await api("/api/resumes/text", {
    method: "POST",
    body: JSON.stringify({ raw_text: rawText, file_type: "text" }),
  });
  return {
    resumeResult: result,
    profile_suggestion: result.profile_suggestion,
  };
}

function validationErrorMessage(detail) {
  const errors = Array.isArray(detail) ? detail : Array.isArray(detail?.detail) ? detail.detail : [];
  if (!errors.length) return "";
  const first = errors[0] || {};
  const field = Array.isArray(first.loc) ? first.loc[first.loc.length - 1] : "";
  if (field === "email") return "请输入正确的邮箱地址，例如 name@example.com。";
  if (field === "password") return "密码需要至少 8 位。";
  if (field === "human_check_answer") return "请填写真人验证答案。";
  if (field === "human_check_token") return "真人验证已失效，请刷新验证题。";
  return "提交内容格式不正确，请检查后再试。";
}

function errorMessage(error) {
  if (typeof error === "string") return error;
  if (error && typeof error.message === "string") {
    try {
      const parsed = JSON.parse(error.message);
      const validationMessage = validationErrorMessage(parsed);
      if (validationMessage) return validationMessage;
    } catch {
      // Keep the original message below.
    }
    return error.message;
  }
  if (error && typeof error.detail === "string") return error.detail;
  if (error && Array.isArray(error.detail)) return validationErrorMessage(error.detail);
  if (Array.isArray(error)) return validationErrorMessage(error);
  if (error && typeof error === "object") return JSON.stringify(error);
  return String(error || "");
}

function setLoginError(message = "") {
  const box = $("loginError");
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.hidden = false;
  box.textContent = message;
}

function setSliderPosition(percent, verified = false) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const handle = $("captchaHandle");
  const piece = $("captchaPiece");
  const answer = $("humanCheckAnswer");
  const slider = $("sliderCaptcha");
  if (handle) handle.style.left = `${clamped}%`;
  if (piece) piece.style.left = `${clamped}%`;
  if (answer) answer.value = verified ? String(Math.round(clamped)) : "";
  if (slider) {
    slider.dataset.status = verified ? "passed" : "idle";
    slider.style.setProperty("--captcha-progress", `${clamped}%`);
  }
}

function setSliderPassed() {
  const question = $("humanCheckQuestion");
  const trackText = $("captchaTrackText");
  const handle = $("captchaHandle");
  if (question) question.textContent = "验证通过";
  if (trackText) trackText.textContent = "已通过";
  if (handle) handle.textContent = "通过";
}

function resetSliderCaptcha(result = {}) {
  const gap = $("captchaGap");
  const question = $("humanCheckQuestion");
  const trackText = $("captchaTrackText");
  const handle = $("captchaHandle");
  const gapPercent = Number(result.gap_percent || 50);
  if (gap) gap.style.left = `${gapPercent}%`;
  if (question) question.textContent = result.question || "请拖动滑块到缺口位置";
  if (trackText) trackText.textContent = "拖动滑块填补空缺";
  if (handle) handle.textContent = "拖动";
  setSliderPosition(0, false);
}

function bindSliderCaptcha() {
  const handle = $("captchaHandle");
  const track = handle?.closest(".captcha-track");
  if (!handle || !track || handle.dataset.bound === "1") return;
  handle.dataset.bound = "1";
  let dragging = false;

  function move(clientX, commit = false) {
    const rect = track.getBoundingClientRect();
    const width = Math.max(1, rect.width - handle.offsetWidth);
    const raw = ((clientX - rect.left - handle.offsetWidth / 2) / width) * 100;
    const percent = Math.max(0, Math.min(100, raw));
    const target = Number(state.humanCheck?.gap_percent || 0);
    const tolerance = Number(state.humanCheck?.tolerance || 4);
    const passed = commit && Math.abs(percent - target) <= tolerance;
    setSliderPosition(passed ? target : percent, passed);
    if (!commit && $("sliderCaptcha")?.dataset.status !== "passed") {
      $("sliderCaptcha").dataset.status = "dragging";
    }
    if (passed) {
      setSliderPassed();
      setLoginError("");
    } else if (commit) {
      const slider = $("sliderCaptcha");
      const question = $("humanCheckQuestion");
      const trackText = $("captchaTrackText");
      if (slider) slider.dataset.status = "failed";
      if (question) question.textContent = "还差一点，请重新拖动";
      if (trackText) trackText.textContent = "未对齐缺口";
      window.setTimeout(() => {
        if ($("sliderCaptcha")?.dataset.status !== "passed") resetSliderCaptcha(state.humanCheck || {});
      }, 450);
    }
  }

  handle.addEventListener("pointerdown", (event) => {
    if (!state.humanCheck?.token) return;
    dragging = true;
    const slider = $("sliderCaptcha");
    if (slider?.dataset.status !== "passed") slider.dataset.status = "dragging";
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    move(event.clientX, false);
  });
  handle.addEventListener("pointerup", (event) => {
    if (!dragging) return;
    dragging = false;
    move(event.clientX, true);
  });
  handle.addEventListener("pointercancel", () => {
    dragging = false;
    resetSliderCaptcha(state.humanCheck || {});
  });
}

function setAuthMode(mode) {
  state.authMode = mode === "register" ? "register" : "login";
  const screen = $("loginScreen");
  const title = $("authTitle");
  const subtitle = $("authSubtitle");
  const password = $("gatewayPassword");
  const humanField = $("humanCheckField");
  const action = $("gatewayLoginBtn");
  const switchText = $("authSwitchText");
  const switchBtn = $("registerHintBtn");

  if (screen) screen.dataset.mode = state.authMode;
  if (title) title.textContent = state.authMode === "register" ? "注册投递工作台" : "登录投递工作台";
  if (subtitle) subtitle.textContent = state.authMode === "register" ? "填写邮箱、密码和真人验证后创建账号。" : "使用已注册邮箱和密码进入工作台。";
  if (password) password.autocomplete = state.authMode === "register" ? "new-password" : "current-password";
  if (humanField) humanField.hidden = state.authMode !== "register";
  if (action) action.textContent = state.authMode === "register" ? "注册并进入" : "登录";
  if (switchText) switchText.textContent = state.authMode === "register" ? "已有账号？" : "还没有账号？";
  if (switchBtn) switchBtn.textContent = state.authMode === "register" ? "返回登录" : "立即注册";
  setLoginError("");
  if (state.authMode === "register") {
    loadHumanCheck().catch((error) => setLoginError(`真人验证加载失败：${errorMessage(error)}`));
  }
}

async function loadHumanCheck() {
  const result = await api("/api/auth/human-check");
  state.humanCheck = result;
  resetSliderCaptcha(result);
  bindSliderCaptcha();
  return result;
}

function authFormPayload() {
  const email = $("gatewayEmail")?.value.trim().toLowerCase();
  const password = $("gatewayPassword")?.value || "";
  if (!email) throw new Error("请填写邮箱");
  if (!password) throw new Error("请填写密码");
  if (state.authMode === "register" && password.length < 8) throw new Error("密码至少 8 位");
  const payload = { email, password };
  if (state.authMode === "register") {
    const humanAnswer = $("humanCheckAnswer")?.value.trim() || "";
    if (!state.humanCheck?.token) throw new Error("真人验证未加载，请刷新验证题");
    if (!humanAnswer) throw new Error("请先拖动滑块完成真人验证");
    payload.human_check_token = state.humanCheck.token;
    payload.human_check_answer = humanAnswer;
  }
  return payload;
}

async function safeRun(label, fn) {
  const profileActionLabels = new Set(["保存简历", "上传解析简历", "重解析简历"]);
  try {
    setUiBusy(true);
    const result = await fn();
    toast(`${label}完成`);
    await refreshAll();
    return result;
  } catch (error) {
    if (label === "启动任务") {
      setTaskActionState("error", "任务失败");
    }
    toast(`${label}失败：${errorMessage(error)}`);
    throw error;
  } finally {
    if (state.taskRunning) {
      setUiBusy(true);
    } else {
      setUiBusy(false);
      updateActionAvailability();
      if (profileActionLabels.has(label)) {
        setProfileActionButtonsEnabled();
      }
    }
  }
}

function setProfileActionButtonsEnabled() {
  for (const id of ["createResumeBtn", "uploadResumeBtn", "parseResumeBtn"]) {
    const el = $(id);
    if (el) el.disabled = false;
  }
}

function latestTask(items = []) {
  return Array.isArray(items) && items.length ? items[0] : null;
}

function normalizeAppliedJobs(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map((job) => ({
    title: job?.title || "-",
    company: job?.company || "-",
    salary_text: job?.salary_text || job?.salary || "-",
    city: job?.city || $("cityInput")?.value?.trim() || "",
    chat_message: job?.chat_message || job?.greeting_text || job?.message || "已点击沟通",
  }));
}

function renderJobs(items) {
  const body = $("jobsBody");
  if (!body) return;
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty">暂无成功投递记录</td></tr>';
    return;
  }
  body.innerHTML = items
    .map(
      (job) => `
      <tr>
        <td>${job.title || "-"}</td>
        <td>${job.company || "-"}</td>
        <td>${job.salary_text || "-"}</td>
        <td>${job.city || "-"}</td>
        <td><span class="meta">${job.chat_message || "-"}</span></td>
      </tr>
    `,
    )
    .join("");
}

function displayedAppliedCount() {
  return Array.from($("jobsBody")?.querySelectorAll("tr") || []).filter((row) => !row.querySelector(".empty")).length;
}

function applyProfileSuggestion(profile) {
  state.profileSuggestion = profile || null;
  state.profileReady = !!profile;
  const box = $("profilePreview");
  if (!box) return;
  box.classList.remove("error");
  if (!profile) {
    box.innerHTML = "<strong>画像待生成</strong><span>上传或保存简历后自动生成。</span>";
    updateActionAvailability();
    return;
  }
  const titles = (profile.target_titles || []).join("、") || "待识别";
  const skills = (profile.skills || []).slice(0, 8).join("、") || "待识别";
  const source = profile.source === "ai" ? "AI 解析" : "画像生成";
  box.innerHTML = `
    <strong>${source}：${profile.summary || "已生成候选人画像"}</strong>
    <span>岗位方向：${titles}</span>
    <span>核心技能：${skills}</span>
  `;
  updateActionAvailability();
}

async function restoreLatestResume() {
  if (state.resumeId || $("resumeText")?.value.trim()) return;
  const result = await api("/api/resumes");
  const latest = Array.isArray(result.items) && result.items.length ? result.items[0] : null;
  if (!latest?.id) return;
  const detail = await api(`/api/resumes/${latest.id}`);
  state.resumeId = detail.id;
  if ($("resumeText") && detail.raw_text) $("resumeText").value = detail.raw_text;
  const parsed = detail.parsed_json || {};
  applyProfileSuggestion(parsed.profile || detail.profile_suggestion || null);
  notifyProfileWarning({ profile_warning: (parsed.profile || {}).profile_warning });
}

function profileErrorTitle(message) {
  const text = errorMessage(message);
  if (/登录|token|Unauthorized|401|失效/.test(text)) return "登录状态失效";
  if (/空|Empty file|文件|上传/.test(text)) return "简历上传失败";
  return "AI 画像生成失败";
}

function showProfileGenerationError(message) {
  state.profileSuggestion = null;
  state.profileReady = false;
  resetDownstreamState("画像生成失败");
  const box = $("profilePreview");
  if (!box) return;
  box.classList.add("error");
  const title = profileErrorTitle(message);
  box.innerHTML = `
    <strong>${title}</strong>
    <span>${errorMessage(message)}</span>
  `;
  updateActionAvailability();
  setProfileActionButtonsEnabled();
}

async function pollLoginStatus(accountId, maxRounds = 20) {
  for (let round = 0; round < maxRounds; round += 1) {
    const status = await api(`/api/boss-accounts/${accountId}/login-status`);
    if (status.login_status === "logged_in") return status;
    if (status.login_status === "error") return status;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return await api(`/api/boss-accounts/${accountId}/login-status`);
}

async function pollBossLoginDialog(accountId, loginUrl, maxRounds = 90) {
  for (let round = 0; round < maxRounds; round += 1) {
    const status = await api(`/api/boss-accounts/${accountId}/login-status`);
    const done = status.login_status === "logged_in";
    const failed = status.login_status === "error";
    setBossLoginDialog({
      title: done ? "BOSS 登录完成" : "BOSS 登录状态检查",
      status: status.login_status,
      hint: done
        ? "BOSS 登录状态已确认。"
        : failed
          ? "系统检查登录态失败，请确认本机 BOSS 已登录。"
          : "正在检查本机登录状态。",
    });
    if (done || failed) return status;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return {
    login_status: "pending_qr",
    login_url_or_qr_state: loginUrl,
  };
}

async function pollTaskCompletion(taskId, maxRounds = 180) {
  for (let round = 0; round < maxRounds; round += 1) {
    const task = await api(`/api/delivery-tasks/${taskId}/progress`);
    if (["completed", "failed", "cancelled", "no_match", "pending_local_execution"].includes(task.status)) return task;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return await api(`/api/delivery-tasks/${taskId}/progress`);
}

async function refreshTaskJobs() {
  if (!state.taskId) {
    renderJobs([]);
    return;
  }
  try {
    const jobs = await api(`/api/delivery-tasks/${state.taskId}/applied-jobs`);
    renderJobs(jobs.items || []);
  } catch (error) {
    if (String(error.message || "").includes("record not found")) {
      state.taskId = null;
      state.jobId = null;
      setTaskActionState("idle", "未选择任务");
      renderJobs([]);
      return;
    }
    throw error;
  }
}

async function refreshAll() {
  if (!state.gatewayAuthed) {
    syncShellVisibility();
    return;
  }
  try {
    const health = await api("/api/health");
    setBadge($("apiStatus"), health.status.toUpperCase(), health.status);
  } catch {
    setBadge($("apiStatus"), "API ERROR", "error");
  }

  if (state.token) {
    try {
      const me = await api("/api/auth/me");
      state.user = me.user;
      setBadge($("userStatus"), state.user?.email || "已登录", "success");
      updateAutoReplyLink();
    } catch {
      state.token = "";
      localStorage.removeItem("boss_saas_token");
      state.gatewayAuthed = false;
      syncShellVisibility();
      setBadge($("userStatus"), "未登录", "info");
    }
  } else {
    setBadge($("userStatus"), "未登录", "info");
  }

  if (!state.token) return;

  const [, accounts, tasks] = await Promise.all([
    api("/api/profiles"),
    api("/api/boss-accounts"),
    api("/api/delivery-tasks"),
  ]);
  await restoreLatestResume().catch(() => {});

  if (!state.profileReady) {
    resetDownstreamState("未选择任务");
    const prepareLoginBtn = $("prepareLoginBtn");
    if (prepareLoginBtn) prepareLoginBtn.textContent = "打开 BOSS 登录窗口";
    return;
  }

  const currentBoss = (accounts.items || []).find((item) => item.id === state.bossAccountId);
  if (state.bossAccountId && ["logged_in", "local_confirmed"].includes(currentBoss?.login_status)) {
    try {
      const status = await api(`/api/boss-accounts/${state.bossAccountId}/login-status`);
      state.bossLoggedIn = ["logged_in", "local_confirmed"].includes(status.login_status);
    } catch {
      state.bossLoggedIn = false;
    }
  } else {
    state.bossLoggedIn = false;
  }
  const prepareLoginBtn = $("prepareLoginBtn");
  if (prepareLoginBtn) prepareLoginBtn.textContent = state.bossLoggedIn ? "已本机登录 BOSS" : "打开 BOSS 登录窗口";
  const taskItems = tasks.items || [];
  const currentTaskStillExists = state.taskId && taskItems.some((task) => task.id === state.taskId);
  if (!currentTaskStillExists) {
    const newestTask = latestTask(taskItems);
    state.taskId = newestTask?.id || null;
    state.jobId = null;
    if (!state.taskId) {
      setTaskActionState("idle", "未选择任务");
    }
  }
  if (state.taskId) {
    const activeTask = taskItems.find((task) => task.id === state.taskId);
    if (activeTask?.status === "pending_local_execution") {
      const note = activeTask.progress_json?.last_note || "已进入待本机执行状态";
      setTaskActionState("pending", note);
    } else if (activeTask?.status === "failed") {
      setTaskActionState("error", activeTask.last_error || "任务失败");
    } else if (activeTask?.status === "completed") {
      const applied = Number(activeTask.progress_json?.applied || 0);
      const target = Number(activeTask.target_apply_count || 0);
      const note = activeTask.progress_json?.last_note || (target > applied ? `已完成，已投递 ${applied}/${target}` : `已完成，已投递 ${applied}`);
      setTaskActionState("success", note);
    } else if (activeTask?.status === "no_match") {
      const considered = Number(activeTask.progress_json?.considered || 0);
      const skipped = Number(activeTask.progress_json?.skipped || 0);
      const note = activeTask.progress_json?.last_note || `已检查 ${considered} 个岗位，跳过 ${skipped} 个，暂无符合画像的可投递岗位。`;
      const applied = Number(activeTask.progress_json?.applied || 0);
      setTaskActionState(applied > 0 ? "warning" : "error", note);
    } else {
      setBadge($("activeTaskBadge"), `任务 #${state.taskId}`, "info");
    }
  }
  await refreshTaskJobs();
  updateActionAvailability();
}

async function register(payload = authFormPayload()) {
  const result = await api("/api/auth/register", { method: "POST", body: JSON.stringify(payload) });
  state.token = result.token;
  state.user = result.user;
  localStorage.setItem("boss_saas_token", state.token);
  return result;
}

async function login(payload = authFormPayload()) {
  const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify(payload) });
  state.token = result.token;
  state.user = result.user;
  localStorage.setItem("boss_saas_token", state.token);
  return result;
}

async function restoreSession() {
  if (state.token) {
    try {
      await api("/api/auth/me");
      state.gatewayAuthed = true;
      syncShellVisibility();
      await refreshAll();
      return true;
    } catch {
      state.token = "";
      localStorage.removeItem("boss_saas_token");
    }
  }
  return false;
}

function notifyProfileWarning(result) {
  if (result?.profile_warning) {
    toast("AI 画像不可用，已使用规则画像，可继续创建任务");
  }
}

async function gatewayLogin() {
  setLoginError("");
  try {
    resetActiveState();
    if (state.authMode === "register") {
      await register();
      toast("注册成功，已进入工作台");
    } else {
      await login();
      toast("登录成功");
    }
    state.gatewayAuthed = true;
    syncShellVisibility();
    await refreshAll();
  } catch (error) {
    state.gatewayAuthed = false;
    syncShellVisibility();
    const message = errorMessage(error);
    if (message.includes("Email already registered")) {
      setLoginError("该邮箱已注册，请返回登录。");
    } else if (message.includes("Invalid email or password")) {
      setLoginError("邮箱或密码错误，请使用已注册账号登录。");
    } else if (message.includes("Human verification failed")) {
      setLoginError("真人验证错误或已过期，请重新计算。");
      await loadHumanCheck().catch(() => {});
    } else {
      setLoginError(message);
    }
    throw error;
  }
}

async function createResume() {
  try {
    let profileResult;
    let result;
    try {
      profileResult = await browserAgentMessage("boss-agent:profile-parse", { rawText: $("resumeText").value });
      result = await api("/api/resumes/text", {
        method: "POST",
        body: JSON.stringify({ raw_text: $("resumeText").value, file_type: "text" }),
      });
    } catch {
      try {
        profileResult = await browserAgentProfileParse($("resumeText").value);
        result = await api("/api/resumes/text", {
          method: "POST",
          body: JSON.stringify({ raw_text: $("resumeText").value, file_type: "text" }),
        });
      } catch {
        const fallback = await serverFallbackProfileParse($("resumeText").value);
        profileResult = fallback;
        result = fallback.resumeResult;
      }
    }
    state.resumeId = result.id;
    resetDownstreamState("未选择任务");
    applyProfileSuggestion(profileResult.profile_suggestion || result.profile_suggestion);
    notifyProfileWarning(result);
  } catch (error) {
    showProfileGenerationError(error);
    throw error;
  }
}

async function uploadResume() {
  const input = $("resumeFile");
  if (!input.files || !input.files[0]) throw new Error("请选择简历文件");
  if (input.files[0].size <= 0) throw new Error("简历文件为空，请重新选择真实的 PDF/Word/TXT 文件。");
  const form = new FormData();
  form.append("file", input.files[0]);
  try {
    const result = await api("/api/resumes/upload", { method: "POST", body: form });
    state.resumeId = result.id;
    if (result.raw_text_preview) $("resumeText").value = result.raw_text_preview;
    let profileResult;
    try {
      profileResult = await browserAgentMessage("boss-agent:profile-parse", { rawText: result.raw_text_preview || $("resumeText").value });
    } catch {
      try {
        profileResult = await browserAgentProfileParse(result.raw_text_preview || $("resumeText").value);
      } catch {
        profileResult = { profile_suggestion: result.profile_suggestion };
      }
    }
    resetDownstreamState("未选择任务");
    applyProfileSuggestion(profileResult.profile_suggestion || result.profile_suggestion);
    notifyProfileWarning(result);
  } catch (error) {
    showProfileGenerationError(error);
    throw error;
  }
}

async function parseLatestResume() {
  if (!state.resumeId) throw new Error("请先保存或上传简历");
  try {
    const result = await api(`/api/resumes/${state.resumeId}/parse`, { method: "POST", body: "{}" });
    if (result.raw_text_preview) $("resumeText").value = result.raw_text_preview;
    let profileResult;
    try {
      profileResult = await browserAgentMessage("boss-agent:profile-parse", { rawText: result.raw_text_preview || $("resumeText").value });
    } catch {
      try {
        profileResult = await browserAgentProfileParse(result.raw_text_preview || $("resumeText").value);
      } catch {
        profileResult = { profile_suggestion: result.profile_suggestion };
      }
    }
    resetDownstreamState("未选择任务");
    applyProfileSuggestion(profileResult.profile_suggestion || result.profile_suggestion);
    notifyProfileWarning(result);
  } catch (error) {
    showProfileGenerationError(error);
    throw error;
  }
}

async function createProfile() {
  if (!state.profileReady || !state.profileSuggestion) {
    throw new Error("请先保存或上传简历并生成画像");
  }
  if (!state.resumeId) {
    throw new Error("请先保存或上传简历并生成画像");
  }
  const suggestion = state.profileSuggestion || {};
  const targetTitles = suggestion.target_titles?.length ? suggestion.target_titles : ["测试开发", "自动化测试"];
  const skills = suggestion.skills?.length ? suggestion.skills : ["接口测试", "自动化测试"];
  const expectedSalary = Number($("expectedSalary").value);
  const payload = {
    resume_id: state.resumeId,
    name: suggestion.name || "候选人",
    target_titles: targetTitles,
    target_cities: selectedCityValues(),
    expected_salary_min_k: expectedSalary,
    expected_salary_max_k: expectedSalary,
    years_experience: suggestion.years_experience || null,
    current_status: "在职看机会",
    arrival_time: "可沟通",
    skills,
    company_preferences: splitRequirements($("extraRequirements")?.value || ""),
    blacklist_keywords: [],
  };
  const created = await api("/api/profiles", { method: "POST", body: JSON.stringify(payload) });
  state.profileId = created.id;
  state.profileFormSignature = currentProfileFormSignature();
  await api(`/api/profiles/${state.profileId}/confirm`, { method: "POST", body: "{}" });
}

function currentProfileFormSignature() {
  const suggestion = state.profileSuggestion || {};
  return JSON.stringify({
    resume_id: state.resumeId || null,
    target_titles: suggestion.target_titles?.length ? suggestion.target_titles : ["测试开发", "自动化测试"],
    target_cities: selectedCityValues(),
    expected_salary_k: Number($("expectedSalary")?.value || 0),
    years_experience: suggestion.years_experience || null,
    skills: suggestion.skills?.length ? suggestion.skills : ["接口测试", "自动化测试"],
    company_preferences: splitRequirements($("extraRequirements")?.value || ""),
  });
}

async function createAccount() {
  const created = await api("/api/boss-accounts", {
    method: "POST",
    body: JSON.stringify({ display_name: "BOSS扫码账号", login_status: "not_logged_in" }),
  });
  state.bossAccountId = created.id;
}

async function createTask() {
  if (!state.profileReady || !state.profileSuggestion) {
    throw new Error("请先生成画像，再生成投递任务");
  }
  if (!state.profileId || state.profileFormSignature !== currentProfileFormSignature()) {
    await createProfile();
  }
  if (!state.bossAccountId) await createAccount();
  const result = await api("/api/delivery-tasks", {
    method: "POST",
    body: JSON.stringify({
      boss_account_id: state.bossAccountId,
      profile_id: state.profileId,
      mode: "confirm_apply",
      keywords: state.profileSuggestion?.target_titles?.length ? state.profileSuggestion.target_titles : ["测试开发", "自动化测试"],
      city: selectedCityValues().join(","),
      target_apply_count: Number($("targetCount").value),
    }),
  });
  state.taskId = result.id;
  state.jobId = null;
  setBadge($("activeTaskBadge"), `任务 #${state.taskId}`, "info");
  updateActionAvailability();
}

async function requireTask() {
  if (!state.taskId) throw new Error("请先创建或选择任务");
}

async function requireProfile() {
  if (!state.profileReady || !state.profileId) throw new Error("请先生成画像，再继续操作");
}

async function requireAccount() {
  if (!state.bossAccountId) throw new Error("请先打开 BOSS 登录窗口");
}

async function prepareLogin() {
  await requireProfile();
  await requireTask();
  if (!state.bossAccountId) await createAccount();
  await ensureLocalWorkerReady(30000);
  $("prepareLoginBtn").classList.add("disabled");
  $("prepareLoginBtn").textContent = "等待本机登录";
  setBossLoginDialog({
    status: "local_confirmed",
    hint: "正在打开本机受控 Chrome。请在那个 Chrome 窗口中完成 BOSS 登录。",
  });
  await api(`/api/boss-accounts/${state.bossAccountId}/login-session`, { method: "POST", body: "{}" });
  const localLogin = await localWorkerRequest("/boss-login-open", { method: "POST", body: "{}" });
  const loginUrl = localLogin.login_url || "https://www.zhipin.com/web/user/";
  setBossLoginDialog({
    title: "本机 BOSS 登录确认",
    status: "local_confirmed",
    loginUrl,
    hint: "已打开并置前本机受控 Chrome。请在那个窗口中完成登录，然后回到这里点击确认。",
    showLocalActions: true,
  });
  const replyBox = $("replyBox");
  if (replyBox) {
    replyBox.innerHTML = [
      "本机 BOSS 登录确认已准备",
      "请在本机受控 Chrome 窗口完成 BOSS 登录。",
      "注意：登录二维码或验证页显示在受控 Chrome 中，不显示在工作台弹窗里。",
    ].join("<br>");
  }
  $("prepareLoginBtn").classList.remove("disabled");
  $("prepareLoginBtn").textContent = "已打开 BOSS 登录窗口";
  updateActionAvailability();
}

async function reopenBossLoginWindow() {
  await ensureLocalWorkerReady(30000);
  const btn = $("bossLocalLoginOpen");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "正在打开...";
  }
  try {
    setBossLoginDialog({
      title: "本机 BOSS 登录确认",
      status: "local_confirmed",
      hint: "正在重新打开并置前本机受控 Chrome，请稍等。",
      showLocalActions: true,
    });
    const localLogin = await localWorkerRequest("/boss-login-open", { method: "POST", body: "{}" });
    setBossLoginDialog({
      title: "本机 BOSS 登录确认",
      status: "local_confirmed",
      loginUrl: localLogin.login_url || "https://www.zhipin.com/web/user/",
      hint: "已重新打开并置前本机受控 Chrome。请在那个窗口中完成登录，然后回到这里点击确认。",
      showLocalActions: true,
    });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "重新打开 BOSS 登录窗口";
    }
  }
}

async function confirmLocalLogin() {
  await requireAccount();
  const localStatus = await localWorkerRequest("/boss-login-status");
  if (!localStatus.logged_in) {
    throw new Error("受控浏览器里的 BOSS 还没有登录成功，请先在那个自动化浏览器窗口完成扫码。");
  }
  const result = await api(`/api/boss-accounts/${state.bossAccountId}/local-login-confirm`, { method: "POST", body: "{}" });
  state.bossLoggedIn = ["logged_in", "local_confirmed"].includes(result.login_status);
  $("prepareLoginBtn").textContent = "已登录 BOSS";
  setBossLoginDialog({
    title: "本机 BOSS 登录已确认",
    status: "local_confirmed",
    hint: "已记录本机登录确认。启动任务将调用本机自动投递流程。",
  });
  window.setTimeout(closeBossLoginDialog, 1200);
  updateActionAvailability();
}

async function startTask() {
  await requireProfile();
  await requireTask();
  await requireAccount();
  state.taskRunning = true;
  setUiBusy(true);
  updateActionAvailability();
  setTaskActionState("loading", "任务执行中...");
  const loginStatus = await api(`/api/boss-accounts/${state.bossAccountId}/login-status`);
  state.bossLoggedIn = ["logged_in", "local_confirmed"].includes(loginStatus.login_status);
  if (!state.bossLoggedIn) {
    state.taskRunning = false;
    updateActionAvailability();
    setTaskActionState("error", "请先完成扫码登录");
    throw new Error("请先完成 BOSS 登录，再启动任务");
  }
  const started = await api(`/api/delivery-tasks/${state.taskId}/start`, { method: "POST", body: "{}" });
  if (started.status === "waiting_client_worker") {
    let workerResult;
    try {
      workerResult = await runTaskWithLocalWorker(started.worker_payload || {});
      workerResult = await fillAppliedJobsFromLocalWorker(workerResult);
    } catch (error) {
      try {
        await browserAgentMessage("boss-agent:health", {}, { timeoutMs: 5000 });
        workerResult = await browserAgentMessage("boss-agent:run-task", {
          payload: {
            ...(started.worker_payload || {}),
            saas_base_url: window.location.origin,
            auth_token: state.token,
          },
        }, { timeoutMs: 10 * 60 * 1000 });
        workerResult = await fillAppliedJobsFromLocalWorker(workerResult);
      } catch {
        state.taskRunning = false;
        updateActionAvailability();
        setTaskActionState("error", `未检测到本机 worker。${LOCAL_WORKER_HELP}`);
        throw new Error(`本机 worker 不可用：${errorMessage(error)}`);
      }
    }
    if (workerResult && workerResult.raw) {
      await completeTaskFromLocalWorker(workerResult);
    }
    state.taskRunning = false;
    updateActionAvailability();
    await refreshAll();
    await refreshTaskJobs();
    if (workerResult.status === "completed") {
      const displayedApplied = displayedAppliedCount();
      if (displayedApplied > 0) {
        const target = Number(workerResult.target_count || $("targetCount")?.value || 0);
        const detail = workerResult.message || (target > displayedApplied
          ? `本地 Agent 执行完成，已投递 ${displayedApplied}/${target}`
          : `本地 Agent 执行完成，已投递 ${displayedApplied}`);
        setTaskActionState("success", detail);
      } else {
        setTaskActionState("error", "本地 Agent 已完成，但宿主机没有新增 success 投递记录");
      }
      return;
    }
    if (workerResult.status === "no_match") {
      const displayedApplied = displayedAppliedCount();
      setTaskActionState(
        displayedApplied > 0 ? "warning" : "error",
        workerResult.message || "本地 Agent 执行完成，暂无符合条件岗位",
      );
      return;
    }
    setTaskActionState("error", workerResult.message || "浏览器扩展 Agent 返回失败");
    return;
  }
  const task = await pollTaskCompletion(state.taskId);
  const progress = task.progress_json || {};
  await refreshTaskJobs();
  const displayedApplied = displayedAppliedCount();
  const applied = Number.isFinite(displayedApplied) ? displayedApplied : Number(progress.applied || 0);
  state.taskRunning = false;
  updateActionAvailability();
  if (task.status === "completed") {
    const target = Number(task.target_apply_count || $("targetCount")?.value || 0);
    const note = progress.last_note || (target > applied ? `已完成，已投递 ${applied}/${target}` : `已完成，已投递 ${applied}`);
    setTaskActionState("success", applied > 0 ? note : "已完成");
    return;
  }
  if (task.status === "no_match") {
    const considered = Number(progress.considered || 0);
    const skipped = Number(progress.skipped || 0);
    const note = progress.last_note || `已检查 ${considered} 个岗位，跳过 ${skipped} 个，暂无符合画像的可投递岗位。`;
    setTaskActionState(applied > 0 ? "warning" : "error", note);
    return;
  }
  if (task.status === "cancelled") {
    setTaskActionState("error", "任务已取消");
    return;
  }
  if (task.status === "pending_local_execution") {
    const note = progress.last_note || "已进入待本机执行状态";
    setTaskActionState("pending", note);
    return;
  }
  setTaskActionState("error", "任务失败");
}

async function scanTask() {
  await requireTask();
  await api(`/api/delivery-tasks/${state.taskId}/scan`, {
    method: "POST",
    body: JSON.stringify({ dry_run: true }),
  });
}

async function realScanTask() {
  await requireTask();
  await api(`/api/delivery-tasks/${state.taskId}/scan`, {
    method: "POST",
    body: JSON.stringify({ dry_run: false }),
  });
}

async function matchLatestJob() {
  if (!state.jobId) throw new Error("请先扫描岗位");
  const result = await api(`/api/jobs/${state.jobId}/match`, { method: "POST", body: "{}" });
  toast(`评分 ${result.score}，决策 ${result.decision}`);
}

async function applyLatestJob() {
  if (!state.jobId) throw new Error("请先扫描岗位");
  const result = await api(`/api/jobs/${state.jobId}/confirm-apply`, { method: "POST", body: "{}" });
  $("replyBox").textContent = `投递记录：${result.status}\n${result.greeting_text || ""}`;
}

async function createThread() {
  await requireAccount();
  const result = await api("/api/messages/threads", {
    method: "POST",
    body: JSON.stringify({
      boss_account_id: state.bossAccountId,
      job_snapshot_id: state.jobId,
      company: "SaaS Worker Dry Run",
      hr_name: $("hrName").value.trim(),
      job_title: "测试开发工程师",
    }),
  });
  state.threadId = result.id;
}

async function appendMessage() {
  if (!state.threadId) await createThread();
  await api(`/api/messages/threads/${state.threadId}/messages`, {
    method: "POST",
    body: JSON.stringify({ sender_type: "hr", message_text: $("hrMessage").value }),
  });
}

async function generateReply() {
  if (!state.threadId) await appendMessage();
  const result = await api(`/api/messages/threads/${state.threadId}/reply-suggestions`, { method: "POST", body: "{}" });
  $("replyBox").textContent = [
    `意图：${result.intent}`,
    `风险：${result.risk_level}`,
    `策略：${result.send_policy}`,
    `状态：${result.status}`,
    "",
    result.suggested_text || "(安全过滤后为空)",
  ].join("\n");
}

function bind() {
  on("registerBtn", "click", () => safeRun("注册", register));
  on("loginBtn", "click", () => safeRun("登录", login));
  on("logoutBtn", "click", () => {
    state.token = "";
    state.gatewayAuthed = false;
    localStorage.removeItem("boss_saas_token");
    resetActiveState();
    setBadge($("userStatus"), "未登录", "info");
    syncShellVisibility();
    toast("已退出");
  });
  on("refreshBtn", "click", () => safeRun("刷新", async () => {}));
  on("saveAgentConfigBtn", "click", () => safeRun("保存本地 Agent 配置", saveLocalAgentConfig));
  on("checkAgentBtn", "click", () => safeRun("检测本地 Agent", checkLocalAgent));
  on("agentConfigBtn", "click", openAgentConfigDialog);
  on("agentConfigClose", "click", closeAgentConfigDialog);
  on("reloadTasksBtn", "click", () => safeRun("刷新任务", async () => {}));
  on("createResumeBtn", "click", () => safeRun("保存简历", createResume));
  on("uploadResumeBtn", "click", () => safeRun("上传解析简历", uploadResume));
  on("parseResumeBtn", "click", () => safeRun("重解析简历", parseLatestResume));
  on("createTaskBtn", "click", () => safeRun("创建任务", createTask));
  on("prepareLoginBtn", "click", (event) => {
    if ($("prepareLoginBtn")?.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      toast(state.profileReady ? "请先生成投递任务" : "请先生成画像");
      return;
    }
    event.preventDefault();
    safeRun("准备扫码会话", prepareLogin);
  });
  on("autoReplyBtn", "click", (event) => {
    if ($("autoReplyBtn")?.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      toast(!state.taskId ? "请先生成投递任务" : "请先完成 BOSS 登录，再启动自动回复");
      return;
    }
    updateAutoReplyLink();
  });
  on("startTaskBtn", "click", () => safeRun("启动任务", startTask));
  on("scanBtn", "click", () => safeRun("dry-run 扫描", scanTask));
  on("realScanBtn", "click", () => safeRun("真实扫描", realScanTask));
  on("matchBtn", "click", () => safeRun("岗位评分", matchLatestJob));
  on("applyBtn", "click", () => safeRun("生成投递记录", applyLatestJob));
  on("cancelBtn", "click", () => safeRun("取消任务", async () => {
    if (!state.taskRunning) throw new Error("当前没有运行中的任务");
    await requireTask();
    await api(`/api/delivery-tasks/${state.taskId}/cancel`, { method: "POST", body: "{}" });
    state.taskRunning = false;
    setTaskActionState("error", "任务已取消");
    updateActionAvailability();
  }));
  on("gatewayLoginBtn", "click", () => safeRun(state.authMode === "register" ? "注册" : "登录", gatewayLogin));
  on("registerHintBtn", "click", () => setAuthMode(state.authMode === "register" ? "login" : "register"));
  on("refreshHumanCheckBtn", "click", () => safeRun("刷新真人验证", loadHumanCheck));
  on("gatewayPassword", "keydown", (event) => {
    if (event.key === "Enter") safeRun(state.authMode === "register" ? "注册" : "登录", gatewayLogin);
  });
  on("humanCheckAnswer", "keydown", (event) => {
    if (event.key === "Enter") safeRun("注册", gatewayLogin);
  });
  on("bossLoginDialogClose", "click", closeBossLoginDialog);
  on("bossLocalLoginOpen", "click", () => safeRun("重新打开 BOSS 登录窗口", reopenBossLoginWindow));
  on("bossLocalLoginConfirm", "click", () => safeRun("确认本机 BOSS 登录", confirmLocalLogin));
  setupCityControls();
}

async function init() {
  syncShellVisibility();
  bind();
  setupCityControls();
  setAuthMode("login");
  await restoreSession();
  loadLocalAgentConfig().catch(() => {});
}

init().catch((error) => {
  setLoginError(errorMessage(error));
});
