/** Types mirror the payloads returned by `dashboard.py` (`/api/snapshot`). */

export type RiskLevel = "low" | "medium" | "high";

export interface MessageRow {
  key?: string;
  company?: string;
  hr_name?: string;
  job_title?: string;
  job_salary?: string;
  stage?: string;
  last_intent?: string;
  last_hr_text?: string;
  my_last_reply?: string;
  suggested_reply?: string;
  updated_at?: string;
  needs_reply?: boolean;
  risk_level?: RiskLevel;
  risk_label?: string;
  risk_action?: string;
  risk_note?: string;
  silent_handled?: boolean;
  manual_review?: boolean;
  manual_tag?: string;
  manual_label?: string;
  manual_risk?: string;
  manual_action?: string;
  manual_note?: string;
}

export interface RunnerProcess {
  pid?: number | string;
  name?: string;
  cmd?: string;
  cwd?: string;
  started_at?: string;
}

export interface JobStats {
  total: number;
  success: number;
  skipped: number;
  failed: number;
  recent: Record<string, string>[];
}

export interface Snapshot {
  status?: {
    stage?: string;
    updated_at?: string;
    applied?: number;
    summary?: { total?: number; success?: number; skipped?: number; failed?: number };
    stop_reason?: string | null;
  };
  jobs?: JobStats;
  conversations?: Record<string, unknown>;
  filtered_email?: string;
  message_rows?: MessageRow[];
  low_auto_rows?: MessageRow[];
  low_silent_rows?: MessageRow[];
  medium_suggestions?: MessageRow[];
  high_alerts?: MessageRow[];
  ai_calls?: Record<string, unknown>[];
  run_log_tail?: string[];
  runner_processes?: RunnerProcess[];
  lock?: Record<string, unknown>;
  need_reply_count?: number;
  low_auto_count?: number;
  low_silent_count?: number;
  medium_suggestion_count?: number;
  high_alert_count?: number;
  manual_review_count?: number;
  strategy_candidate_count?: number;
  todo_count?: number;
  hr_reply_count?: number;
  db_sync?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AgentConfig {
  base_url: string;
  model: string;
  api_key: string;
}

export const AGENT_CONFIG_KEY = "boss_saas_local_agent_config";

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  base_url: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  model: "qwen3.6-plus",
  api_key: "",
};

/** Launch context handed over from the SaaS workbench via query string. */
export function launchParams(): URLSearchParams {
  const source = new URLSearchParams(window.location.search);
  const out = new URLSearchParams();
  ["email", "profile_id", "boss_account_id", "task_id"].forEach((key) => {
    const value = source.get(key);
    if (value) out.set(key, value);
  });
  return out;
}

function withLaunch(path: string): string {
  const params = launchParams();
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(withLaunch(path), {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

export const consoleApi = {
  snapshot: () => request<Snapshot>("/api/snapshot"),
  identity: () => request<{ email?: string; user?: Record<string, unknown> }>("/api/identity"),
  start: (config: AgentConfig) =>
    request<string>("/api/start", {
      method: "POST",
      body: JSON.stringify({
        base_url: config.base_url,
        model: config.model,
        api_key: config.api_key,
      }),
    }),
  saveAgentConfig: (config: AgentConfig) =>
    request<string>("/api/agent-config", {
      method: "POST",
      body: JSON.stringify(config),
    }),
  stop: () => request<string>("/api/stop", { method: "POST" }),
};

export function readAgentConfig(): AgentConfig {
  try {
    const raw = window.localStorage.getItem(AGENT_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_AGENT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AgentConfig>;
    return {
      base_url: parsed.base_url || DEFAULT_AGENT_CONFIG.base_url,
      model: parsed.model || DEFAULT_AGENT_CONFIG.model,
      api_key: parsed.api_key || "",
    };
  } catch {
    return { ...DEFAULT_AGENT_CONFIG };
  }
}

export function writeAgentConfig(config: AgentConfig) {
  window.localStorage.setItem(AGENT_CONFIG_KEY, JSON.stringify(config));
}
