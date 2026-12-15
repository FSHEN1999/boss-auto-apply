import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowSquareOut, CheckCircle, CircleNotch, Gear, MagnifyingGlass, WarningCircle } from "@phosphor-icons/react";

import { AnimatedContent } from "../components/AnimatedContent";
import { Modal } from "../components/Modal";
import { useToast } from "../components/Toast";
import { cityLabel, cityMatches, CHINA_CITY_AREA_DATA, findCity, normalizeCityName } from "./cities";
import { errorMessage } from "./api";
import type { Workbench } from "./useWorkbench";

/* -------------------------------------------------------------------------- */

function CityCombo({
  value,
  onChange,
  placeholder,
  options,
  onPick,
  renderOption,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  options: string[];
  onPick: (next: string) => void;
  renderOption?: (option: string) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  return (
    <div className="combo" ref={rootRef}>
      <input
        className="input"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && options.length ? (
        <div className="combo-panel" role="listbox">
          {options.slice(0, 40).map((option) => (
            <button
              key={option}
              type="button"
              className="combo-item"
              role="option"
              aria-selected={false}
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(option);
                setOpen(false);
              }}
            >
              {renderOption ? renderOption(option) : <strong>{option}</strong>}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function AgentDialog({ workbench, open, onClose }: { workbench: Workbench; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(workbench.agentConfig);
  const [state, setState] = useState<{ kind: "" | "ok" | "error"; title: string; text: string }>({
    kind: "",
    title: "",
    text: "",
  });
  const [busy, setBusy] = useState<"" | "save" | "test">("");

  useEffect(() => {
    if (open) setDraft(workbench.agentConfig);
  }, [open, workbench.agentConfig]);

  const test = async () => {
    setBusy("test");
    setState({ kind: "", title: "", text: "" });
    try {
      const result = await workbench.testAgentConfig(draft);
      setState({ kind: "ok", title: "Agent 可正常调用", text: `${result.model || draft.model} 已返回有效响应。` });
      toast("Agent 可正常调用", "ok");
    } catch (error) {
      setState({ kind: "error", title: "该 Agent 无法调用", text: errorMessage(error) });
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("save");
    try {
      const result = await workbench.saveAgentConfig(draft);
      setState({ kind: "ok", title: "配置已保存", text: `画像生成与自动回复将使用 ${result.model || draft.model}。` });
      toast("Agent 配置已保存", "ok");
    } catch (error) {
      setState({ kind: "error", title: "保存失败", text: errorMessage(error) });
    } finally {
      setBusy("");
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Agent 配置" eyebrow="Local agent">
      <p className="muted" style={{ fontSize: 12.5, marginBottom: 16 }}>
        画像生成与自动回复都使用这组模型。默认预填千问兼容模式。
      </p>
      <div className="form-grid">
        <label className="field">
          <span>API 地址</span>
          <input
            className="input input--mono"
            value={draft.base_url}
            spellCheck={false}
            onChange={(event) => setDraft({ ...draft, base_url: event.target.value })}
          />
        </label>
        <label className="field">
          <span>模型名称</span>
          <input
            className="input input--mono"
            value={draft.model}
            spellCheck={false}
            onChange={(event) => setDraft({ ...draft, model: event.target.value })}
          />
        </label>
        <label className="field">
          <span>API Key</span>
          <input
            className="input input--mono"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={draft.api_key}
            onChange={(event) => setDraft({ ...draft, api_key: event.target.value })}
          />
        </label>
      </div>
      {state.kind ? (
        <div className={`agent-status`} data-kind={state.kind} style={{ marginTop: 14 }}>
          {state.kind === "ok" ? <CheckCircle size={15} weight="fill" style={{ marginTop: 1 }} /> : <WarningCircle size={15} weight="fill" style={{ marginTop: 1 }} />}
          <div>
            <strong>{state.title}</strong>
            <span>{state.text}</span>
          </div>
        </div>
      ) : null}
      <div className="actions actions--end" style={{ marginTop: 20 }}>
        <button type="button" className="btn btn--secondary" onClick={() => void test()} disabled={busy !== ""}>
          {busy === "test" ? <CircleNotch size={14} className="spin" /> : null}
          检测 Agent
        </button>
        <button type="button" className="btn btn--primary" onClick={() => void save()} disabled={busy !== ""}>
          {busy === "save" ? <CircleNotch size={14} className="spin" /> : null}
          保存配置
        </button>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */

function LoginDialog({
  open,
  onClose,
  onConfirm,
  onReopen,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
  onReopen: () => Promise<unknown>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<"" | "confirm" | "reopen">("");

  return (
    <Modal open={open} onClose={onClose} title="BOSS 登录窗口" eyebrow="Login session">
      <div className="agent-note" style={{ marginBottom: 16 }}>
        登录二维码显示在本机受控 Chrome 窗口中，不在这个弹窗里。完成扫码后回到这里点“我已完成登录”。
      </div>
      <div className="actions actions--end">
        <button
          type="button"
          className="btn btn--secondary"
          disabled={busy !== ""}
          onClick={async () => {
            setBusy("reopen");
            try {
              await onReopen();
              toast("已重新打开并置前本机受控 Chrome", "ok");
            } catch (error) {
              toast(errorMessage(error), "error");
            } finally {
              setBusy("");
            }
          }}
        >
          重新打开登录窗口
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy !== ""}
          onClick={async () => {
            setBusy("confirm");
            try {
              await onConfirm();
              toast("BOSS 登录已确认", "ok");
              onClose();
            } catch (error) {
              toast(errorMessage(error), "error");
            } finally {
              setBusy("");
            }
          }}
        >
          我已完成登录
        </button>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */

export function WorkbenchApp({ workbench }: { workbench: Workbench }) {
  const toast = useToast();
  const [agentOpen, setAgentOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [cityQuery, setCityQuery] = useState(workbench.form.city);
  const [districtQuery, setDistrictQuery] = useState(workbench.form.district);
  const [busy, setBusy] = useState<"" | "resume" | "upload" | "reparse" | "task" | "login" | "start" | "cancel">("");

  const {
    user,
    form,
    setForm,
    profileSuggestion,
    profileReady,
    profileError,
    taskStatus,
    taskRunning,
    appliedJobs,
    taskId,
    bossLoggedIn,
    canStart,
    canCreateTask,
  } = workbench;

  const cityOptions = useMemo(() => {
    const matches = CHINA_CITY_AREA_DATA.filter((city) => cityMatches(city, cityQuery));
    return matches.map((city) => city.name);
  }, [cityQuery]);

  const districtOptions = useMemo(() => {
    const city = findCity(form.city);
    const list = city?.districts ?? [];
    const query = districtQuery.trim();
    return query ? list.filter((item) => item.includes(query)) : list;
  }, [districtQuery, form.city]);

  const run = async <T,>(kind: typeof busy, label: string, fn: () => Promise<T>) => {
    setBusy(kind);
    try {
      const result = await fn();
      toast(`${label}完成`, "ok");
      return result;
    } catch (error) {
      toast(`${label}失败：${errorMessage(error)}`, "error");
      throw error;
    } finally {
      setBusy("");
    }
  };

  const stepsDone = [profileReady, Boolean(taskId), bossLoggedIn, appliedJobs.length > 0];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <MagnifyingGlass size={17} weight="bold" />
          </span>
          <span className="brand-copy">
            <strong>BOSS 投递工作台</strong>
            <span>Host runtime</span>
          </span>
        </div>
        <div className="topbar-actions">
          <span className={`badge ${workbench.apiOk ? "badge--ok" : workbench.apiOk === false ? "badge--danger" : ""}`}>
            <span className="dot" />
            API {workbench.apiOk === null ? "检测中" : workbench.apiOk ? "正常" : "不可用"}
          </span>
          {user?.email ? <span className="badge">{user.email}</span> : null}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAgentOpen(true)}>
            <Gear size={14} />
            Agent 配置
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={workbench.logout}>
            退出
          </button>
        </div>
      </header>

      <main className="app-main">
        <div className="workbench">
          <section className="workbench-hero">
            <div className="workbench-hero-copy">
              <p className="eyebrow">Three steps, one local worker</p>
              <h1>
                上传简历
                <br />
                <span className="accent">剩下的交给本机</span>
              </h1>
              <p>画像由模型生成，投递目标由你确认，点击投递发生在你自己的 Chrome 里。</p>
            </div>
            <div className="workbench-hero-side">
              <div className="pipeline">
                {["画像", "任务", "扫码", "投递"].map((step, index) => (
                  <span key={step} data-done={stepsDone[index]}>
                    {step}
                  </span>
                ))}
              </div>
              {taskId ? <span className="badge badge--accent">任务 #{taskId}</span> : <span className="badge">未选择任务</span>}
            </div>
          </section>

          <AnimatedContent distance={16} stagger={0.06} style={{ display: "grid", gap: 18 }}>
            {/* ---------------- step 1 ---------------- */}
            <section className="step-panel" data-active={!profileReady}>
              <div className="step-rail">
                <span className="step-rail-index">01</span>
                <span className="step-rail-line" />
              </div>
              <div className="step-body">
                <div className="step-head">
                  <div>
                    <h2>上传简历并生成画像</h2>
                    <p>上传文件或直接粘贴文本，系统会解析岗位方向与核心技能。</p>
                  </div>
                  {profileReady ? (
                    <span className="badge badge--ok">
                      <CheckCircle size={12} weight="fill" />
                      画像就绪
                    </span>
                  ) : null}
                </div>

                <div className="form-grid form-grid--2">
                  <label className="field">
                    <span>简历文本</span>
                    <textarea
                      className="textarea"
                      value={workbench.resumeText}
                      placeholder="粘贴简历文本…"
                      onChange={(event) => workbench.setResumeText(event.target.value)}
                    />
                  </label>
                  <div className="stack">
                    <label className="field">
                      <span>简历文件</span>
                      <input
                        className="input"
                        type="file"
                        accept=".txt,.md,.pdf,.doc,.docx"
                        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                      />
                      <span className="field-hint">支持 PDF / Word / TXT，最大 10MB。</span>
                    </label>
                    <div
                      className="profile-card"
                      data-empty={!profileReady}
                      data-error={Boolean(profileError)}
                    >
                      {profileError ? (
                        <>
                          <strong>画像生成失败</strong>
                          <span>{profileError}</span>
                        </>
                      ) : profileSuggestion ? (
                        <>
                          <strong>{profileSuggestion.summary || "已生成候选人画像"}</strong>
                          <span>岗位方向：{(profileSuggestion.target_titles ?? []).join("、") || "待识别"}</span>
                          <span>核心技能：{(profileSuggestion.skills ?? []).slice(0, 8).join("、") || "待识别"}</span>
                          <div className="profile-tags">
                            {(profileSuggestion.target_titles ?? []).slice(0, 4).map((title) => (
                              <span className="profile-tag" key={title}>
                                {title}
                              </span>
                            ))}
                          </div>
                        </>
                      ) : (
                        <>
                          <strong>画像待生成</strong>
                          <span>上传或保存简历后自动生成。</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={workbench.profileBusy || busy !== ""}
                    onClick={() =>
                      void run("resume", "保存简历", async () => {
                        const warning = await workbench.saveResumeText();
                        if (warning) toast("AI 画像不可用，已使用规则画像，可继续创建任务", "info");
                      })
                    }
                  >
                    {workbench.profileBusy && busy === "resume" ? <CircleNotch size={14} className="spin" /> : null}
                    保存文本并生成画像
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={!file || workbench.profileBusy || busy !== ""}
                    onClick={() =>
                      void run("upload", "上传解析简历", async () => {
                        if (!file) return;
                        const warning = await workbench.uploadResume(file);
                        if (warning) toast("AI 画像不可用，已使用规则画像，可继续创建任务", "info");
                      })
                    }
                  >
                    {busy === "upload" ? <CircleNotch size={14} className="spin" /> : null}
                    上传简历并生成画像
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={!workbench.resumeId || workbench.profileBusy || busy !== ""}
                    onClick={() => void run("reparse", "重新生成画像", () => workbench.reparseResume())}
                  >
                    重新生成画像
                  </button>
                </div>
              </div>
            </section>

            {/* ---------------- step 2 ---------------- */}
            <section className={`step-panel ${profileReady ? "" : "panel-locked"}`} data-active={profileReady && !taskId}>
              <div className="step-rail">
                <span className="step-rail-index">02</span>
                <span className="step-rail-line" />
              </div>
              <div className="step-body">
                <div className="step-head">
                  <div>
                    <h2>设置投递目标</h2>
                    <p>只需要确认城市、期望薪资和目标投递数，其它配置由画像自动生成。</p>
                  </div>
                </div>

                <div className="form-grid form-grid--4">
                  <label className="field">
                    <span>城市</span>
                    <CityCombo
                      value={cityQuery}
                      placeholder="深圳市"
                      options={cityOptions}
                      onChange={setCityQuery}
                      onPick={(next) => {
                        const city = normalizeCityName(next);
                        setCityQuery(city);
                        setDistrictQuery("");
                        setForm({ ...form, city, district: "" });
                      }}
                      renderOption={(option) => {
                        const city = CHINA_CITY_AREA_DATA.find((item) => item.name === option);
                        return (
                          <>
                            <strong>{option}</strong>
                            <span>{city ? cityLabel(city) : ""}</span>
                          </>
                        );
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>区域</span>
                    <CityCombo
                      value={districtQuery}
                      placeholder="全市"
                      options={["全市", ...districtOptions]}
                      onChange={setDistrictQuery}
                      onPick={(next) => {
                        const district = next === "全市" ? "" : next;
                        setDistrictQuery(district);
                        setForm({ ...form, district });
                      }}
                      renderOption={(option) => (
                        <>
                          <strong>{option}</strong>
                          <span>{option === "全市" ? "不限制区域" : "点击选择该区域"}</span>
                        </>
                      )}
                    />
                  </label>
                  <label className="field">
                    <span>期望薪资 K</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={form.expectedSalary}
                      onChange={(event) => setForm({ ...form, expectedSalary: Number(event.target.value) || 1 })}
                    />
                  </label>
                  <label className="field">
                    <span>目标投递数</span>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={500}
                      value={form.targetCount}
                      onChange={(event) => setForm({ ...form, targetCount: Number(event.target.value) || 1 })}
                    />
                  </label>
                </div>

                <label className="field">
                  <span>其他要求</span>
                  <textarea
                    className="textarea"
                    rows={3}
                    style={{ minHeight: 88 }}
                    placeholder="例如：双休、公司人数大于 200、希望有年终奖、不接受外包"
                    value={form.extraRequirements}
                    onChange={(event) => setForm({ ...form, extraRequirements: event.target.value })}
                  />
                </label>

                <div className="actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={!canCreateTask || busy !== ""}
                    onClick={() => void run("task", "创建任务", () => workbench.createTask())}
                  >
                    {busy === "task" ? <CircleNotch size={14} className="spin" /> : null}
                    生成投递任务
                  </button>
                  <span className="field-hint">
                    {profileReady ? `将投递到 ${workbench.cityValue}` : "先在上方生成画像，再创建投递任务。"}
                  </span>
                </div>
              </div>
            </section>

            {/* ---------------- step 3 ---------------- */}
            <section className={`step-panel ${taskId ? "" : "panel-locked"}`} data-active={Boolean(taskId)}>
              <div className="step-rail">
                <span className="step-rail-index">03</span>
                <span className="step-rail-line" />
              </div>
              <div className="step-body">
                <div className="step-head">
                  <div>
                    <h2>扫码登录并启动投递</h2>
                    <p>先运行 BOSS Local Worker Agent，再打开本机受控 Chrome 完成扫码；登录态用于扫描、投递和消息处理。</p>
                  </div>
                  <span className={`badge ${bossLoggedIn ? "badge--ok" : "badge--warn"}`}>
                    <span className={`dot ${bossLoggedIn ? "dot--live" : ""}`} />
                    {bossLoggedIn ? "BOSS 已登录" : "等待扫码"}
                  </span>
                </div>

                <div className="actions">
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={!workbench.canPrepareLogin || busy !== ""}
                    onClick={() =>
                      void run("login", "准备登录会话", async () => {
                        await workbench.prepareLogin();
                        setLoginOpen(true);
                      })
                    }
                  >
                    {busy === "login" ? <CircleNotch size={14} className="spin" /> : null}
                    {bossLoggedIn ? "重新打开 BOSS 登录窗口" : "打开 BOSS 登录窗口"}
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={!canStart || busy !== ""}
                    onClick={() => void run("start", "启动任务", () => workbench.startTask())}
                  >
                    {busy === "start" || taskRunning ? <CircleNotch size={14} className="spin" /> : null}
                    启动任务
                  </button>
                  <a
                    className={`btn btn--ghost ${bossLoggedIn && taskId ? "" : "disabled"}`}
                    aria-disabled={!(bossLoggedIn && taskId)}
                    href={bossLoggedIn && taskId ? workbench.autoReplyHref : undefined}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      if (!bossLoggedIn || !taskId) event.preventDefault();
                    }}
                  >
                    启动自动回复
                    <ArrowSquareOut size={13} />
                  </a>
                  <button
                    type="button"
                    className="btn btn--danger"
                    disabled={!taskRunning || busy !== ""}
                    onClick={() => void run("cancel", "取消任务", () => workbench.cancelTask())}
                  >
                    取消
                  </button>
                </div>

                <div className="task-card" data-stage={taskStatus.stage}>
                  <span className="task-card-icon">
                    {taskStatus.stage === "success" ? (
                      <CheckCircle size={16} weight="fill" />
                    ) : taskStatus.stage === "error" || taskStatus.stage === "warning" ? (
                      <WarningCircle size={16} weight="fill" />
                    ) : (
                      <CircleNotch size={16} />
                    )}
                  </span>
                  <div className="task-card-copy">
                    <strong>{taskStatus.title}</strong>
                    <span>{taskStatus.text}</span>
                  </div>
                  <span className="badge">{taskStatus.badge}</span>
                </div>

                <div>
                  <div className="panel-head panel-head--tight" style={{ marginBottom: 10 }}>
                    <div>
                      <h3 className="h3">本轮成功投递</h3>
                      <p>来自宿主机 jobs_log.csv 的 success 记录。</p>
                    </div>
                    <span className="badge badge--accent">{appliedJobs.length} 个岗位</span>
                  </div>
                  <div className="job-list">
                    {appliedJobs.length ? (
                      appliedJobs.map((job, index) => (
                        <div className="job-row" key={`${job.company}-${index}`}>
                          <strong>{job.title || "—"}</strong>
                          <span>{job.company || "—"}</span>
                          <span className="mono">{job.salary_text || "—"}</span>
                          <span>{job.city || "—"}</span>
                        </div>
                      ))
                    ) : (
                      <div className="empty">暂无成功投递记录。</div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </AnimatedContent>
        </div>
      </main>

      <AgentDialog workbench={workbench} open={agentOpen} onClose={() => setAgentOpen(false)} />
      <LoginDialog
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onConfirm={workbench.confirmLogin}
        onReopen={workbench.prepareLogin}
      />
    </div>
  );
}
