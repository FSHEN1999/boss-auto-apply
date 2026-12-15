import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AGENT_CONFIG_KEY,
  ApiError,
  EMAIL_KEY,
  browserAgentMessage,
  ensureLocalWorkerReady,
  errorMessage,
  getToken,
  localWorkerRequest,
  saas,
  setToken,
  type AppliedJob,
  type AuthUser,
  type DeliveryTask,
  type Json,
  type ProfileSuggestion,
} from "./api";
import { composeCity } from "./cities";

export type Stage = "idle" | "loading" | "pending" | "success" | "warning" | "error";

export interface TaskStatus {
  stage: Stage;
  title: string;
  text: string;
  badge: string;
}

export interface AgentConfig {
  base_url: string;
  model: string;
  api_key: string;
}

const DEFAULT_AGENT: AgentConfig = {
  base_url: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  model: "qwen3.6-plus",
  api_key: "",
};

const IDLE_STATUS: TaskStatus = {
  stage: "idle",
  title: "等待启动",
  text: "确认 BOSS Local Worker Agent 已运行，并完成扫码后，可以启动真实投递。",
  badge: "未选择任务",
};

function splitRequirements(value: string): string[] {
  return String(value ?? "")
    .split(/\n|,|，|;|；/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function latestTask(items: DeliveryTask[]): DeliveryTask | null {
  return items.length ? items[0] : null;
}

function readAgentConfig(): AgentConfig {
  try {
    const raw = localStorage.getItem(AGENT_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_AGENT };
    const parsed = JSON.parse(raw) as Partial<AgentConfig>;
    return {
      base_url: parsed.base_url || DEFAULT_AGENT.base_url,
      model: parsed.model || DEFAULT_AGENT.model,
      api_key: parsed.api_key || "",
    };
  } catch {
    return { ...DEFAULT_AGENT };
  }
}

function launchContext(): { email: string; taskId: number | null } {
  const params = new URLSearchParams(window.location.search);
  const email = params.get("email") ?? "";
  const taskId = Number(params.get("task_id") || 0) || null;
  if (email) localStorage.setItem(EMAIL_KEY, email);
  return { email, taskId };
}

/* -------------------------------------------------------------------------- */

export interface TaskForm {
  city: string;
  district: string;
  expectedSalary: number;
  targetCount: number;
  extraRequirements: string;
}

export function useWorkbench() {
  const [booting, setBooting] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [apiOk, setApiOk] = useState<boolean | null>(null);

  const [resumeText, setResumeText] = useState("");
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [profileSuggestion, setProfileSuggestion] = useState<ProfileSuggestion | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [profileSignature, setProfileSignature] = useState("");
  const [profileError, setProfileError] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);

  const [bossAccountId, setBossAccountId] = useState<number | null>(null);
  const [bossLoggedIn, setBossLoggedIn] = useState(false);
  const [taskId, setTaskId] = useState<number | null>(null);
  const [taskStatus, setTaskStatus] = useState<TaskStatus>(IDLE_STATUS);
  const [taskRunning, setTaskRunning] = useState(false);
  const [appliedJobs, setAppliedJobs] = useState<AppliedJob[]>([]);

  const [agentConfig, setAgentConfig] = useState<AgentConfig>(() => readAgentConfig());

  const [form, setForm] = useState<TaskForm>({
    city: "深圳市",
    district: "",
    expectedSalary: 20,
    targetCount: 3,
    extraRequirements: "",
  });

  const formRef = useRef(form);
  formRef.current = form;

  const profileRef = useRef(profileSuggestion);
  profileRef.current = profileSuggestion;

  const taskIdRef = useRef(taskId);
  taskIdRef.current = taskId;

  const accountRef = useRef(bossAccountId);
  accountRef.current = bossAccountId;

  const resumeIdRef = useRef(resumeId);
  resumeIdRef.current = resumeId;

  const cityValue = useMemo(() => composeCity(form.city, form.district), [form.city, form.district]);

  const profileReady = Boolean(profileSuggestion);

  const signature = useMemo(
    () =>
      JSON.stringify({
        resume_id: resumeId,
        target_titles: profileSuggestion?.target_titles ?? [],
        target_cities: [cityValue],
        expected_salary_k: form.expectedSalary,
        years_experience: profileSuggestion?.years_experience ?? null,
        skills: profileSuggestion?.skills ?? [],
        company_preferences: splitRequirements(form.extraRequirements),
      }),
    [resumeId, profileSuggestion, cityValue, form.expectedSalary, form.extraRequirements],
  );

  /* ----------------------------- session ----------------------------- */

  const refreshSession = useCallback(async () => {
    if (!getToken()) {
      setAuthed(false);
      return false;
    }
    try {
      const me = await saas.me();
      setUser(me.user);
      setAuthed(true);
      return true;
    } catch {
      setToken("");
      setAuthed(false);
      return false;
    }
  }, []);

  const loadAppliedJobs = useCallback(async (id: number) => {
    try {
      const result = await saas.appliedJobs(id);
      setAppliedJobs(result.items ?? []);
    } catch (error) {
      if (error instanceof ApiError && /record not found/i.test(error.message)) {
        setAppliedJobs([]);
        return;
      }
      throw error;
    }
  }, []);

  const restore = useCallback(async () => {
    const [, accounts, tasks] = await Promise.all([saas.profiles(), saas.bossAccounts(), saas.tasks()]);

    if (!resumeIdRef.current && !resumeText) {
      try {
        const list = await saas.resumes();
        const latest = list.items?.[0];
        if (latest?.id) {
          const detail = await saas.resume(latest.id);
          setResumeId(detail.id);
          if (detail.raw_text) setResumeText(detail.raw_text);
          const parsed = (detail.parsed_json ?? {}) as { profile?: ProfileSuggestion };
          if (parsed.profile) setProfileSuggestion(parsed.profile);
        }
      } catch {
        // A missing resume is a normal first-run state.
      }
    }

    const account = (accounts.items ?? []).find((item) => item.id === accountRef.current);
    if (accountRef.current && account && ["logged_in", "local_confirmed"].includes(account.login_status ?? "")) {
      try {
        const status = await saas.loginStatus(accountRef.current);
        setBossLoggedIn(["logged_in", "local_confirmed"].includes(status.login_status));
      } catch {
        setBossLoggedIn(false);
      }
    } else if (!accountRef.current) {
      const newest = (accounts.items ?? [])[0];
      if (newest) {
        setBossAccountId(newest.id);
        setBossLoggedIn(["logged_in", "local_confirmed"].includes(newest.login_status ?? ""));
      }
    }

    const items = tasks.items ?? [];
    const current = taskIdRef.current && items.find((task) => task.id === taskIdRef.current);
    const target = current ?? latestTask(items);
    if (target) {
      setTaskId(target.id);
      if (target.status === "pending_local_execution") {
        const note = String((target.progress_json?.last_note as string) || "已进入待本机执行状态");
        setTaskStatus({ stage: "pending", title: "待本机执行", text: note, badge: "待本机执行" });
      } else if (target.status === "failed") {
        setTaskStatus({ stage: "error", title: "任务异常", text: target.last_error || "任务失败", badge: "任务失败" });
      } else if (target.status === "completed") {
        const applied = Number(target.progress_json?.applied ?? 0);
        const note = String((target.progress_json?.last_note as string) || `已完成，已投递 ${applied}`);
        setTaskStatus({ stage: "success", title: "任务完成", text: note, badge: "任务完成" });
      } else if (target.status === "no_match") {
        const note = String((target.progress_json?.last_note as string) || "暂无符合画像的可投递岗位。");
        setTaskStatus({ stage: "warning", title: "本轮候选不足", text: note, badge: "需要关注" });
      }
      await loadAppliedJobs(target.id).catch(() => {});
    }
  }, [loadAppliedJobs, resumeText]);

  const boot = useCallback(async () => {
    setBooting(true);
    try {
      try {
        const health = await saas.health();
        setApiOk(health.status === "ok");
      } catch {
        setApiOk(false);
      }
      const ok = await refreshSession();
      if (ok) await restore();
      else {
        const { email, taskId: launchTask } = launchContext();
        if (email) setUser({ id: 0, email });
        if (launchTask) setTaskId(launchTask);
      }
    } finally {
      setBooting(false);
    }
  }, [refreshSession, restore]);

  useEffect(() => {
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ----------------------------- auth ----------------------------- */

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await saas.login(email, password);
      setToken(result.token);
      setUser(result.user);
      setAuthed(true);
      await restore();
    },
    [restore],
  );

  const register = useCallback(
    async (payload: Json) => {
      const result = await saas.register(payload);
      setToken(result.token);
      setUser(result.user);
      setAuthed(true);
      await restore();
    },
    [restore],
  );

  const logout = useCallback(() => {
    setToken("");
    setAuthed(false);
    setUser(null);
    setProfileSuggestion(null);
    setProfileId(null);
    setResumeId(null);
    setResumeText("");
    setTaskId(null);
    setTaskStatus(IDLE_STATUS);
    setAppliedJobs([]);
  }, []);

  /* ----------------------------- profile ----------------------------- */

  const applySuggestion = useCallback((suggestion: ProfileSuggestion | null) => {
    setProfileSuggestion(suggestion);
    setProfileError("");
    if (!suggestion) {
      setProfileId(null);
      setProfileSignature("");
    }
  }, []);

  /** Local model call used when the Chrome extension is not installed. */
  const localModelParse = useCallback(
    async (rawText: string): Promise<ProfileSuggestion> => {
      const config = readAgentConfig();
      if (!config.base_url || !config.api_key || !config.model) {
        throw new Error("请先保存本地 Agent 配置，再生成画像");
      }
      const response = await fetch(`${config.base_url.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.api_key}` },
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
                `简历:${rawText.slice(0, 5000)}`,
              ].join(""),
            },
          ],
          temperature: 0.2,
        }),
      });
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        error?: { message?: string };
        detail?: string;
      };
      if (!response.ok) {
        throw new Error(`本地 Agent 模型调用失败：${payload?.error?.message || payload?.detail || "未知错误"}`);
      }
      const content = payload?.choices?.[0]?.message?.content;
      if (!content) throw new Error("本地 Agent 模型返回为空");
      const match = content.match(/\{[\s\S]*\}/);
      return JSON.parse(match ? match[0] : content) as ProfileSuggestion;
    },
    [],
  );

  const generateProfile = useCallback(
    async (rawText: string): Promise<{ suggestion: ProfileSuggestion | null; resumeId?: number; warning?: string }> => {
      try {
        const result = await browserAgentMessage<{ profile_suggestion?: ProfileSuggestion }>(
          "boss-agent:profile-parse",
          { rawText },
        );
        return { suggestion: result.profile_suggestion ?? null };
      } catch {
        try {
          return { suggestion: await localModelParse(rawText) };
        } catch {
          return { suggestion: null };
        }
      }
    },
    [localModelParse],
  );

  const saveResumeText = useCallback(async () => {
    if (!resumeText.trim()) throw new Error("请先粘贴简历文本");
    setProfileBusy(true);
    try {
      const parsed = await generateProfile(resumeText);
      const result = await saas.resumeText(resumeText);
      setResumeId(result.id);
      applySuggestion(parsed.suggestion ?? result.profile_suggestion ?? null);
      setProfileId(null);
      setTaskId(null);
      setTaskStatus(IDLE_STATUS);
      setAppliedJobs([]);
      return result.profile_warning ?? "";
    } catch (error) {
      setProfileError(errorMessage(error));
      applySuggestion(null);
      throw error;
    } finally {
      setProfileBusy(false);
    }
  }, [applySuggestion, generateProfile, resumeText]);

  const uploadResume = useCallback(
    async (file: File) => {
      if (!file) throw new Error("请选择简历文件");
      if (file.size <= 0) throw new Error("简历文件为空，请重新选择真实的 PDF/Word/TXT 文件。");
      setProfileBusy(true);
      try {
        const result = await saas.uploadResume(file);
        setResumeId(result.id);
        if (result.raw_text_preview) setResumeText(result.raw_text_preview);
        const parsed = await generateProfile(result.raw_text_preview || resumeText);
        applySuggestion(parsed.suggestion ?? result.profile_suggestion ?? null);
        setProfileId(null);
        setTaskId(null);
        setTaskStatus(IDLE_STATUS);
        setAppliedJobs([]);
        return result.profile_warning ?? "";
      } catch (error) {
        setProfileError(errorMessage(error));
        applySuggestion(null);
        throw error;
      } finally {
        setProfileBusy(false);
      }
    },
    [applySuggestion, generateProfile, resumeText],
  );

  const reparseResume = useCallback(async () => {
    if (!resumeId) throw new Error("请先保存或上传简历");
    setProfileBusy(true);
    try {
      const result = await saas.parseResume(resumeId);
      if (result.raw_text_preview) setResumeText(result.raw_text_preview);
      const parsed = await generateProfile(result.raw_text_preview || resumeText);
      applySuggestion(parsed.suggestion ?? result.profile_suggestion ?? null);
      setProfileId(null);
      setTaskId(null);
      setTaskStatus(IDLE_STATUS);
      setAppliedJobs([]);
      return result.profile_warning ?? "";
    } catch (error) {
      setProfileError(errorMessage(error));
      applySuggestion(null);
      throw error;
    } finally {
      setProfileBusy(false);
    }
  }, [applySuggestion, generateProfile, resumeId, resumeText]);

  /* ----------------------------- task ----------------------------- */

  const createTask = useCallback(async () => {
    const suggestion = profileRef.current;
    if (!suggestion) throw new Error("请先生成画像，再生成投递任务");
    if (!resumeIdRef.current) throw new Error("请先保存或上传简历并生成画像");

    let activeProfileId = profileId;
    if (!activeProfileId || profileSignature !== signature) {
      const created = await saas.createProfile({
        resume_id: resumeIdRef.current,
        name: suggestion.name || "候选人",
        target_titles: suggestion.target_titles?.length ? suggestion.target_titles : ["测试开发", "自动化测试"],
        target_cities: [cityValue],
        expected_salary_min_k: form.expectedSalary,
        expected_salary_max_k: form.expectedSalary,
        years_experience: suggestion.years_experience ?? null,
        current_status: "在职看机会",
        arrival_time: "可沟通",
        skills: suggestion.skills?.length ? suggestion.skills : ["接口测试", "自动化测试"],
        company_preferences: splitRequirements(form.extraRequirements),
        blacklist_keywords: [],
      });
      activeProfileId = created.id;
      await saas.confirmProfile(created.id);
      setProfileId(created.id);
      setProfileSignature(signature);
    }

    let activeAccountId = accountRef.current;
    if (!activeAccountId) {
      const account = await saas.createBossAccount();
      activeAccountId = account.id;
      setBossAccountId(account.id);
    }

    const created = await saas.createTask({
      boss_account_id: activeAccountId,
      profile_id: activeProfileId,
      mode: "confirm_apply",
      keywords: suggestion.target_titles?.length ? suggestion.target_titles : ["测试开发", "自动化测试"],
      city: cityValue,
      target_apply_count: form.targetCount,
    });
    setTaskId(created.id);
    setTaskStatus({ stage: "idle", title: "任务已创建", text: "下一步打开 BOSS 登录窗口并完成扫码。", badge: `任务 #${created.id}` });
    setAppliedJobs([]);
    return created.id;
  }, [cityValue, form.expectedSalary, form.extraRequirements, form.targetCount, profileId, profileSignature, signature]);

  const prepareLogin = useCallback(async () => {
    if (!taskIdRef.current) throw new Error("请先创建或选择任务");
    let activeAccountId = accountRef.current;
    if (!activeAccountId) {
      const account = await saas.createBossAccount();
      activeAccountId = account.id;
      setBossAccountId(account.id);
    }
    await ensureLocalWorkerReady(30000);
    await saas.prepareLoginSession(activeAccountId);
    const local = await localWorkerRequest<{ login_url?: string }>("/boss-login-open", { method: "POST", body: "{}" });
    return local.login_url || "https://www.zhipin.com/web/user/";
  }, []);

  const confirmLogin = useCallback(async () => {
    if (!accountRef.current) throw new Error("请先打开 BOSS 登录窗口");
    const status = await localWorkerRequest<{ logged_in?: boolean }>("/boss-login-status");
    if (!status.logged_in) {
      throw new Error("受控浏览器里的 BOSS 还没有登录成功，请先在那个自动化浏览器窗口完成扫码。");
    }
    const result = await saas.confirmLocalLogin(accountRef.current);
    setBossLoggedIn(["logged_in", "local_confirmed"].includes(result.login_status));
    return result;
  }, []);

  const startTask = useCallback(async () => {
    const activeTaskId = taskIdRef.current;
    if (!activeTaskId) throw new Error("请先创建或选择任务");
    if (!accountRef.current) throw new Error("请先打开 BOSS 登录窗口");

    setTaskRunning(true);
    setTaskStatus({ stage: "loading", title: "任务执行中", text: "系统正在真实筛岗并发起投递，请稍候。", badge: "任务执行中" });

    try {
      const loginStatus = await saas.loginStatus(accountRef.current);
      const loggedIn = ["logged_in", "local_confirmed"].includes(loginStatus.login_status);
      setBossLoggedIn(loggedIn);
      if (!loggedIn) throw new Error("请先完成 BOSS 登录，再启动任务");

      const started = await saas.startTask(activeTaskId);
      if (started.status === "waiting_client_worker") {
        let workerResult: { status?: string; message?: string; applied_jobs?: AppliedJob[]; raw?: Json } | null = null;
        try {
          await ensureLocalWorkerReady(30000);
          workerResult = await localWorkerRequest("/run-task", {
            method: "POST",
            body: JSON.stringify(started.worker_payload ?? {}),
          });
        } catch {
          try {
            workerResult = await browserAgentMessage(
              "boss-agent:run-task",
              { payload: { ...(started.worker_payload ?? {}), saas_base_url: window.location.origin, auth_token: getToken() } },
              10 * 60 * 1000,
            );
          } catch {
            throw new Error("未检测到本机 worker，请先启动 BOSS Local Worker Agent 或安装 browser_agent 扩展");
          }
        }

        if (workerResult?.raw) {
          const jobs = (workerResult.applied_jobs ?? []) as AppliedJob[];
          const status = workerResult.status === "completed" ? "completed" : workerResult.status === "no_match" ? "no_match" : "failed";
          await saas.agentComplete(activeTaskId, {
            status,
            worker_id: "local-worker",
            message: workerResult.message || "",
            progress: {
              stage: `local_worker_${status}`,
              applied: jobs.length,
              considered: Number((workerResult.raw.run_summary as Json | undefined)?.considered ?? 0),
              skipped: Number((workerResult.raw.run_summary as Json | undefined)?.skipped ?? 0),
              last_note: workerResult.message || "",
            },
            applied_jobs: jobs,
          });
        }

        await loadAppliedJobs(activeTaskId);
        const applied = (workerResult?.applied_jobs ?? []).length;
        if (workerResult?.status === "completed") {
          setTaskStatus({
            stage: "success",
            title: "任务完成",
            text: workerResult.message || `本地 Agent 执行完成，已投递 ${applied}`,
            badge: "任务完成",
          });
        } else if (workerResult?.status === "no_match") {
          setTaskStatus({
            stage: applied > 0 ? "warning" : "error",
            title: "本轮候选不足",
            text: workerResult.message || "本地 Agent 执行完成，暂无符合条件岗位",
            badge: "需要关注",
          });
        } else {
          setTaskStatus({
            stage: "error",
            title: "任务异常",
            text: workerResult?.message || "本机执行器返回失败",
            badge: "任务失败",
          });
        }
        return;
      }

      // Server-side runner path: poll until the task settles.
      for (let round = 0; round < 180; round += 1) {
        const task = await saas.taskProgress(activeTaskId);
        if (["completed", "failed", "cancelled", "no_match", "pending_local_execution"].includes(task.status)) {
          await loadAppliedJobs(activeTaskId);
          const progress = task.progress_json ?? {};
          const applied = Number(progress.applied ?? 0);
          if (task.status === "completed") {
            setTaskStatus({
              stage: "success",
              title: "任务完成",
              text: String(progress.last_note || `已完成，已投递 ${applied}`),
              badge: "任务完成",
            });
          } else if (task.status === "no_match") {
            setTaskStatus({
              stage: applied > 0 ? "warning" : "error",
              title: "本轮候选不足",
              text: String(progress.last_note || "暂无符合画像的可投递岗位。"),
              badge: "需要关注",
            });
          } else if (task.status === "pending_local_execution") {
            setTaskStatus({
              stage: "pending",
              title: "待本机执行",
              text: String(progress.last_note || "已进入待本机执行状态"),
              badge: "待本机执行",
            });
          } else if (task.status === "cancelled") {
            setTaskStatus({ stage: "error", title: "任务已取消", text: "本轮任务已取消。", badge: "已取消" });
          } else {
            setTaskStatus({ stage: "error", title: "任务异常", text: task.last_error || "任务失败", badge: "任务失败" });
          }
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
      setTaskStatus({ stage: "warning", title: "任务超时", text: "任务在 3 分钟内没有结束，请稍后刷新查看结果。", badge: "需要关注" });
    } finally {
      setTaskRunning(false);
    }
  }, [loadAppliedJobs]);

  const cancelTask = useCallback(async () => {
    if (!taskIdRef.current) throw new Error("当前没有运行中的任务");
    await saas.cancelTask(taskIdRef.current);
    setTaskRunning(false);
    setTaskStatus({ stage: "error", title: "任务已取消", text: "本轮任务已取消。", badge: "已取消" });
  }, []);

  /* ----------------------------- agent ----------------------------- */

  const saveAgentConfig = useCallback(async (config: AgentConfig) => {
    if (!config.base_url || !config.api_key || !config.model) {
      throw new Error("请先填写本地 Agent 的 API 地址、API Key 和模型名");
    }
    const result = await saas.saveAgentConfig({ provider: "openai_compatible", ...config });
    localWorkerRequest("/config", { method: "POST", body: JSON.stringify(config) }).catch(() => {});
    localStorage.setItem(AGENT_CONFIG_KEY, JSON.stringify(config));
    setAgentConfig(config);
    return result;
  }, []);

  const testAgentConfig = useCallback(async (config: AgentConfig) => {
    if (!config.base_url || !config.api_key || !config.model) {
      throw new Error("请先填写 API 地址、API Key 和模型名");
    }
    return saas.testAgentConfig({ provider: "openai_compatible", ...config });
  }, []);

  /* ----------------------------- derived ----------------------------- */

  const autoReplyHref = useMemo(() => {
    const params = new URLSearchParams();
    const email = user?.email ?? "";
    if (email) params.set("email", email);
    if (profileId) params.set("profile_id", String(profileId));
    if (bossAccountId) params.set("boss_account_id", String(bossAccountId));
    if (taskId) params.set("task_id", String(taskId));
    const query = params.toString();
    return `http://127.0.0.1:8765/${query ? `?${query}` : ""}`;
  }, [bossAccountId, profileId, taskId, user?.email]);

  const canStart = Boolean(taskId && bossLoggedIn && !taskRunning);
  const canPrepareLogin = Boolean(taskId && !taskRunning);
  const canCreateTask = Boolean(profileReady && !taskRunning);

  return {
    booting,
    authed,
    user,
    apiOk,
    login,
    register,
    logout,

    resumeText,
    setResumeText,
    resumeId,
    profileSuggestion,
    profileError,
    profileBusy,
    profileReady,
    saveResumeText,
    uploadResume,
    reparseResume,

    form,
    setForm,
    cityValue,

    taskId,
    taskStatus,
    taskRunning,
    appliedJobs,
    createTask,
    prepareLogin,
    confirmLogin,
    startTask,
    cancelTask,
    canStart,
    canPrepareLogin,
    canCreateTask,
    bossLoggedIn,
    bossAccountId,

    agentConfig,
    setAgentConfig,
    saveAgentConfig,
    testAgentConfig,

    autoReplyHref,
    refresh: restore,
  };
}

export type Workbench = ReturnType<typeof useWorkbench>;
