/** Thin client for `saas_api.py`. Mirrors the contract used by the old app.js. */

export const TOKEN_KEY = "boss_saas_token";
export const EMAIL_KEY = "boss_saas_current_email";
export const AGENT_CONFIG_KEY = "boss_saas_local_agent_config";

export const LOCAL_WORKER_URL = "http://127.0.0.1:8790";
export const LOCAL_WORKER_HELP =
  "请先在本机打开 BOSS Local Worker Agent，并保持窗口运行；检测到 127.0.0.1:8790 ready 后再启动任务。";
export const LOCAL_WORKER_LAUNCH_URL = "boss-worker://start";
export const BROWSER_AGENT_SOURCE = "boss-saas-web";
export const BROWSER_AGENT_HELP = "请先安装并启用 browser_agent 浏览器扩展，然后刷新本页再启动任务。";

export type Json = Record<string, unknown>;

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface AuthUser {
  id: number;
  email: string;
}

export interface ProfileSuggestion {
  name?: string;
  target_titles?: string[];
  skills?: string[];
  years_experience?: number | null;
  summary?: string;
  source?: string;
  profile_warning?: string;
}

export interface ResumeResult {
  id: number;
  parse_status?: string;
  raw_text_preview?: string;
  profile_suggestion?: ProfileSuggestion;
  profile_warning?: string;
}

export interface BossAccount {
  id: number;
  display_name?: string;
  login_status?: string;
  last_login_at?: string;
}

export interface DeliveryTask {
  id: number;
  status: string;
  target_apply_count?: number;
  progress_json?: Json;
  last_error?: string;
}

export interface AppliedJob {
  title: string;
  company: string;
  salary_text: string;
  city: string;
  chat_message: string;
}

export interface HumanCheck {
  challenge_type: string;
  question: string;
  gap_percent: number;
  tolerance: number;
  token: string;
  expires_at: number;
}

/* -------------------------------------------------------------------------- */

let token = localStorage.getItem(TOKEN_KEY) ?? "";

export function getToken() {
  return token;
}

export function setToken(next: string) {
  token = next;
  if (next) localStorage.setItem(TOKEN_KEY, next);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function api<T = Json>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (!(init.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(path, { ...init, headers });
  const contentType = response.headers.get("content-type") ?? "";
  const payload: unknown = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    if (response.status === 401) {
      setToken("");
      throw new ApiError("登录已失效，请重新登录后再试。", 401);
    }
    throw new ApiError(errorMessage(payload) || `HTTP ${response.status}`, response.status);
  }
  return payload as T;
}

/** Flattens FastAPI validation errors into one readable Chinese sentence. */
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message);
      const validation = validationMessage(parsed);
      if (validation) return validation;
    } catch {
      // fall through to the raw message
    }
    return error.message;
  }
  if (error && typeof error === "object") {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
    const validation = validationMessage(detail ?? error);
    if (validation) return validation;
    return JSON.stringify(error);
  }
  return String(error ?? "");
}

function validationMessage(detail: unknown): string {
  const errors = Array.isArray(detail)
    ? detail
    : Array.isArray((detail as { detail?: unknown })?.detail)
      ? ((detail as { detail: unknown[] }).detail)
      : [];
  if (!errors.length) return "";
  const first = (errors[0] ?? {}) as { loc?: unknown[] };
  const field = Array.isArray(first.loc) ? first.loc[first.loc.length - 1] : "";
  if (field === "email") return "请输入正确的邮箱地址，例如 name@example.com。";
  if (field === "password") return "密码需要至少 8 位。";
  if (field === "human_check_answer") return "请填写真人验证答案。";
  if (field === "human_check_token") return "真人验证已失效，请刷新验证题。";
  return "提交内容格式不正确，请检查后再试。";
}

/* -------------------------------------------------------------------------- */

export const saas = {
  health: () => api<{ status: string }>("/api/health"),
  me: () => api<{ user: AuthUser }>("/api/auth/me"),
  humanCheck: () => api<HumanCheck>("/api/auth/human-check"),
  login: (email: string, password: string) =>
    api<{ token: string; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: Json) =>
    api<{ token: string; user: AuthUser }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  resumes: () => api<{ items: { id: number }[] }>("/api/resumes"),
  resume: (id: number) => api<{ id: number; raw_text?: string; parsed_json?: Json }>(`/api/resumes/${id}`),
  resumeText: (rawText: string) =>
    api<ResumeResult>("/api/resumes/text", {
      method: "POST",
      body: JSON.stringify({ raw_text: rawText, file_type: "text" }),
    }),
  uploadResume: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api<ResumeResult>("/api/resumes/upload", { method: "POST", body: form });
  },
  parseResume: (id: number) =>
    api<ResumeResult & { parsed_json?: Json }>(`/api/resumes/${id}/parse`, { method: "POST", body: "{}" }),
  createProfile: (payload: Json) => api<{ id: number }>("/api/profiles", { method: "POST", body: JSON.stringify(payload) }),
  confirmProfile: (id: number) => api<{ id: number }>(`/api/profiles/${id}/confirm`, { method: "POST", body: "{}" }),
  profiles: () => api<{ items: Json[] }>("/api/profiles"),
  bossAccounts: () => api<{ items: BossAccount[] }>("/api/boss-accounts"),
  createBossAccount: () =>
    api<{ id: number; login_status: string }>("/api/boss-accounts", {
      method: "POST",
      body: JSON.stringify({ display_name: "BOSS扫码账号", login_status: "not_logged_in" }),
    }),
  loginStatus: (accountId: number) =>
    api<{ login_status: string; last_url?: string; last_screenshot_url?: string }>(`/api/boss-accounts/${accountId}/login-status`),
  prepareLoginSession: (accountId: number) =>
    api<Json>(`/api/boss-accounts/${accountId}/login-session`, { method: "POST", body: "{}" }),
  confirmLocalLogin: (accountId: number) =>
    api<{ login_status: string }>(`/api/boss-accounts/${accountId}/local-login-confirm`, { method: "POST", body: "{}" }),
  tasks: () => api<{ items: DeliveryTask[] }>("/api/delivery-tasks"),
  createTask: (payload: Json) => api<{ id: number }>("/api/delivery-tasks", { method: "POST", body: JSON.stringify(payload) }),
  startTask: (taskId: number) =>
    api<{ status: string; worker_payload?: Json }>(`/api/delivery-tasks/${taskId}/start`, { method: "POST", body: "{}" }),
  taskProgress: (taskId: number) =>
    api<DeliveryTask & { progress_json?: Json; login_status?: string }>(`/api/delivery-tasks/${taskId}/progress`),
  appliedJobs: (taskId: number) => api<{ items: AppliedJob[] }>(`/api/delivery-tasks/${taskId}/applied-jobs`),
  cancelTask: (taskId: number) => api<Json>(`/api/delivery-tasks/${taskId}/cancel`, { method: "POST", body: "{}" }),
  agentComplete: (taskId: number, payload: Json) =>
    api<Json>(`/api/delivery-tasks/${taskId}/agent-complete`, { method: "POST", body: JSON.stringify(payload) }),
  saveAgentConfig: (payload: Json) => api<{ model?: string }>("/api/agent/config", { method: "POST", body: JSON.stringify(payload) }),
  testAgentConfig: (payload: Json) => api<{ model?: string }>("/api/agent/test", { method: "POST", body: JSON.stringify(payload) }),
};

/* -------------------------------------------------------------------------- */

export async function localWorkerRequest<T = Json>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${LOCAL_WORKER_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw new Error(`本机 worker 未连接。${LOCAL_WORKER_HELP}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  const payload: unknown = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(errorMessage(payload) || `本机 worker HTTP ${response.status}`);
  return payload as T;
}

export async function checkLocalWorker() {
  return localWorkerRequest<{ status?: string }>("/health");
}

export async function waitForLocalWorker(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await checkLocalWorker();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`本机 worker 未在 ${Math.round(timeoutMs / 1000)} 秒内就绪。${LOCAL_WORKER_HELP}`);
}

export async function ensureLocalWorkerReady(timeoutMs = 30000) {
  try {
    return await checkLocalWorker();
  } catch {
    try {
      window.location.href = LOCAL_WORKER_LAUNCH_URL;
    } catch {
      // Browsers can block custom protocol launches; polling below reports the real error.
    }
  }
  return waitForLocalWorker(timeoutMs);
}

/** postMessage bridge to the optional `browser_agent` Chrome extension. */
export function browserAgentMessage<T = Json>(type: string, payload: Json = {}, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error(`浏览器扩展 Agent ${Math.round(timeoutMs / 1000)} 秒内未响应`));
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      const data = event.data as { source?: string; requestId?: string; ok?: boolean; payload?: { error?: string } };
      if (!data || data.source !== "boss-browser-agent" || data.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (data.ok) resolve(data.payload as T);
      else reject(new Error(data.payload?.error || "浏览器扩展 Agent 调用失败"));
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ source: BROWSER_AGENT_SOURCE, requestId, type, ...payload }, "*");
  });
}
