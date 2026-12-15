import { useEffect, useMemo, useState } from "react";
import { ArrowSquareOut, Gear, MagnifyingGlass, Robot, Warning } from "@phosphor-icons/react";

import { AnimatedContent } from "../components/AnimatedContent";
import { Aurora } from "../components/Aurora";
import { Modal } from "../components/Modal";
import { SplitText } from "../components/SplitText";
import { SpotlightCard } from "../components/SpotlightCard";
import { useToast } from "../components/Toast";
import { usePolling } from "../components/usePolling";
import { consoleApi, launchParams, readAgentConfig, writeAgentConfig, type AgentConfig, type MessageRow, type Snapshot } from "./api";

const POLL_MS = 5000;

const EMPTY: Snapshot = {
  message_rows: [],
  low_auto_rows: [],
  low_silent_rows: [],
  medium_suggestions: [],
  high_alerts: [],
  runner_processes: [],
};

function short(value: string | undefined, max = 160) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function includes(row: MessageRow, needle: string) {
  if (!needle) return true;
  const haystack = [row.company, row.hr_name, row.job_title, row.last_hr_text, row.suggested_reply, row.my_last_reply, row.risk_label]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

function activeRun(snapshot: Snapshot | null) {
  const runners = snapshot?.runner_processes ?? [];
  if (!runners.length) return null;
  const started = runners.map((runner) => runner.started_at).filter(Boolean).sort()[0] ?? "";
  return { count: runners.length, started };
}

/* -------------------------------------------------------------------------- */

function MessageCard({ row }: { row: MessageRow }) {
  const reply = row.suggested_reply || row.my_last_reply || "";
  return (
    <article className="message-card">
      <div className="message-card-top">
        <span className="message-card-title" title={`${row.company || "未知公司"} · ${row.hr_name || "HR"}`}>
          {row.company || "未知公司"} · {row.hr_name || "HR"}
        </span>
        <span className="message-card-time">{(row.updated_at || "").slice(5, 16)}</span>
      </div>
      <div className="message-card-meta">
        <span>{row.job_title || "岗位未标注"}</span>
        <span>{row.job_salary || "薪资未标注"}</span>
        {row.risk_action ? <span>{row.risk_action}</span> : null}
      </div>
      <p className="message-card-text">{short(row.last_hr_text, 180) || "—"}</p>
      {reply ? <p className="message-card-reply">{short(reply, 200)}</p> : null}
      {row.risk_note ? <p className="message-card-note">{row.risk_note}</p> : null}
    </article>
  );
}

interface RiskColumnProps {
  tone: "ok" | "info" | "warn" | "danger";
  title: string;
  rows: MessageRow[];
  emptyText: string;
}

function RiskColumn({ tone, title, rows, emptyText }: RiskColumnProps) {
  return (
    <SpotlightCard className="risk-column" edge intensity={0.9}>
      <div className="risk-column-head" data-tone={tone}>
        <h3>
          <span className="dot" />
          {title}
        </h3>
        <span className="count">{String(rows.length).padStart(2, "0")}</span>
      </div>
      <div className="risk-list">
        {rows.length ? (
          rows.map((row, index) => <MessageCard key={row.key || `${title}-${index}`} row={row} />)
        ) : (
          <div className="empty">{emptyText}</div>
        )}
      </div>
    </SpotlightCard>
  );
}

/* -------------------------------------------------------------------------- */

function AgentDialog({
  open,
  onClose,
  config,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  config: AgentConfig;
  onChange: (next: AgentConfig) => void;
}) {
  const toast = useToast();
  const [status, setStatus] = useState<{ kind: "" | "ok" | "error"; title: string; text: string }>({
    kind: "",
    title: "",
    text: "",
  });

  const save = async () => {
    if (!config.base_url.trim() || !config.model.trim() || !config.api_key.trim()) {
      setStatus({ kind: "error", title: "配置不完整", text: "API 地址、模型名称和 API Key 都需要填写。" });
      return;
    }
    try {
      await consoleApi.saveAgentConfig(config);
      writeAgentConfig(config);
      setStatus({ kind: "ok", title: "配置已保存", text: `${config.model} 将在下一次启动自动回复时生效。` });
      toast("Agent 配置已保存", "ok");
    } catch (error) {
      setStatus({
        kind: "error",
        title: "保存失败",
        text: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Agent 配置" eyebrow="Local model">
      <p className="muted" style={{ fontSize: 12.5, marginBottom: 16 }}>
        自动回复使用本机 Agent 模型生成低风险回复与中风险建议。配置只保存在当前浏览器，不会上传。
      </p>
      <div className="form-grid">
        <label className="field">
          <span>API 地址</span>
          <input
            className="input input--mono"
            value={config.base_url}
            onChange={(event) => onChange({ ...config, base_url: event.target.value })}
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>模型名称</span>
          <input
            className="input input--mono"
            value={config.model}
            onChange={(event) => onChange({ ...config, model: event.target.value })}
            spellCheck={false}
          />
        </label>
        <label className="field">
          <span>API Key</span>
          <input
            className="input input--mono"
            type="password"
            autoComplete="off"
            value={config.api_key}
            onChange={(event) => onChange({ ...config, api_key: event.target.value })}
          />
        </label>
      </div>
      {status.kind ? (
        <div className="agent-status" data-kind={status.kind} style={{ marginTop: 14 }}>
          <Warning size={15} weight="fill" style={{ marginTop: 1 }} />
          <div>
            <strong>{status.title}</strong>
            <span>{status.text}</span>
          </div>
        </div>
      ) : null}
      <div className="actions actions--end" style={{ marginTop: 20 }}>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          取消
        </button>
        <button type="button" className="btn btn--primary" onClick={() => void save()}>
          保存配置
        </button>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */

export function ConsoleApp() {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling(consoleApi.snapshot, POLL_MS);
  const snapshot = data ?? EMPTY;

  const [agentOpen, setAgentOpen] = useState(false);
  const [agentConfig, setAgentConfig] = useState<AgentConfig>(() => readAgentConfig());
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [tableFilter, setTableFilter] = useState("");

  const launch = useMemo(() => launchParams(), []);
  const run = activeRun(snapshot);
  const running = Boolean(run);

  useEffect(() => {
    consoleApi
      .identity()
      .then((identity) => setEmail(launch.get("email") || identity.email || ""))
      .catch(() => setEmail(launch.get("email") || ""));
  }, [launch]);

  const needle = filter.trim().toLowerCase();
  const tableNeedle = tableFilter.trim().toLowerCase();

  const low = (snapshot.low_auto_rows ?? []).filter((row) => includes(row, needle));
  const silent = (snapshot.low_silent_rows ?? []).filter((row) => includes(row, needle));
  const medium = (snapshot.medium_suggestions ?? []).filter((row) => includes(row, needle));
  const high = (snapshot.high_alerts ?? []).filter((row) => includes(row, needle));
  const tableRows = (snapshot.message_rows ?? []).filter((row) => includes(row, tableNeedle));

  const start = async () => {
    if (!agentConfig.api_key.trim()) {
      setAgentOpen(true);
      toast("请先填写并保存 Agent 配置，再启动自动回复", "error");
      return;
    }
    setBusy(true);
    try {
      await consoleApi.start(agentConfig);
      toast("自动回复已启动，正在连接 BOSS 会话", "ok");
      await refresh();
    } catch (err) {
      toast(`启动失败：${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      const message = await consoleApi.stop();
      toast(message || "自动回复已结束", "ok");
      await refresh();
    } catch (err) {
      toast(`结束失败：${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const metrics = [
    { label: "待处理", value: snapshot.need_reply_count ?? 0, hint: "HR 消息等待处理", tone: "" },
    { label: "自动回复", value: snapshot.low_auto_count ?? 0, hint: "低风险已生成回复", tone: "ok" },
    { label: "静默处理", value: snapshot.low_silent_count ?? 0, hint: "低风险无需发送", tone: "info" },
    { label: "中风险", value: snapshot.medium_suggestion_count ?? 0, hint: "建议回复待确认", tone: "warn" },
    { label: "高风险", value: snapshot.high_alert_count ?? 0, hint: "必须人工接管", tone: "danger" },
  ] as const;

  const statusLine = run
    ? `运行中 · ${run.count} 个进程 · 启动于 ${run.started || "未知"}`
    : snapshot.status?.updated_at
      ? `上次投递记录 ${snapshot.status.updated_at}`
      : "等待首次数据";

  return (
    <div className="app-shell console-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Robot size={18} weight="duotone" />
          </span>
          <span className="brand-copy">
            <strong>BOSS 自动回复</strong>
            <span>Local console</span>
          </span>
        </div>
        <div className="topbar-actions">
          <span className={`badge ${running ? "badge--ok" : "badge--info"}`}>
            <span className={`dot ${running ? "dot--live" : ""}`} />
            {running ? "运行中" : "空闲"}
          </span>
          {email ? <span className="badge">{email}</span> : null}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAgentOpen(true)}>
            <Gear size={14} />
            Agent 配置
          </button>
        </div>
      </header>

      <main className="app-main">
        <section className="console-hero">
          <Aurora colors={["#c9f45f", "#2f6b45", "#0a0f0d"]} height={0.3} opacity={0.34} speed={0.4} />
          <div className="console-hero-head">
            <div className="console-hero-title">
              <p className="eyebrow">Unread inbox · auto triage</p>
              <h1>
                <SplitText text="未读消息" as="span" trigger="load" stagger={0.02} duration={0.85} />
                <SplitText text="按风险分流" as="span" trigger="load" delay={0.12} stagger={0.02} duration={0.85} style={{ display: "block", color: "var(--accent)" }} />
              </h1>
              <p className="console-hero-copy">
                低风险消息直接回复或静默处理，中风险只给建议，高风险立刻提醒人工接管。所有动作都留痕在下方队列里。
              </p>
            </div>
            <div className="console-hero-side">
              <div className="console-hero-controls">
                <button type="button" className="btn btn--primary" onClick={start} disabled={running || busy}>
                  {busy && !running ? "正在启动…" : "启动自动回复"}
                </button>
                <button type="button" className="btn btn--danger" onClick={stop} disabled={!running || busy}>
                  结束
                </button>
                {launch.get("task_id") ? (
                  <a className="btn btn--secondary" href="http://127.0.0.1:8787/app" target="_blank" rel="noreferrer">
                    返回工作台
                    <ArrowSquareOut size={13} />
                  </a>
                ) : null}
              </div>
              <dl className="hero-stats">
                <div>
                  <dt>累计投递</dt>
                  <dd className="mono">{snapshot.jobs?.success ?? 0}</dd>
                </div>
                <div>
                  <dt>HR 已回</dt>
                  <dd className="mono">{snapshot.hr_reply_count ?? 0}</dd>
                </div>
                <div>
                  <dt>待人工</dt>
                  <dd className="mono">{snapshot.manual_review_count ?? 0}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className={`live-banner ${running ? "live-banner--running" : snapshot.status?.stage ? "live-banner--ended" : ""}`}>
            <span className={`badge ${running ? "badge--ok" : "badge--info"}`}>
              <span className={`dot ${running ? "dot--live" : ""}`} />
              {running ? "LIVE" : "IDLE"}
            </span>
            <div className="live-banner-text">
              <strong>{running ? "自动回复正在处理未读会话" : "自动回复当前未运行"}</strong>
              <span>{statusLine}</span>
            </div>
            {snapshot.status?.stage ? (
              <span className="badge">
                stage {snapshot.status.stage}
                {typeof snapshot.status.applied === "number" ? ` · ${snapshot.status.applied} applied` : ""}
              </span>
            ) : null}
            {error ? <span className="badge badge--danger">快照读取失败：{short(error, 60)}</span> : null}
          </div>

          <div className="metric-row">
            {metrics.map((metric) => (
              <div key={metric.label} className={`metric ${metric.tone ? `metric--${metric.tone}` : ""}`}>
                <span className="metric-label">{metric.label}</span>
                <span className="metric-value">
                  {loading ? (
                    <span className="skeleton" style={{ width: 34, height: 26, display: "inline-block" }} />
                  ) : (
                    // Rendered straight from the snapshot: these numbers are read
                    // as facts, so they must never lag behind the polled data.
                    <span>{metric.value}</span>
                  )}
                </span>
                <span className="metric-hint">{metric.hint}</span>
              </div>
            ))}
          </div>
        </section>

        <AnimatedContent distance={18} stagger={0.07} style={{ display: "grid", gap: 18 }}>
          <section>
            <div className="panel-head">
              <div>
                <span className="panel-index">01 / 风险队列</span>
                <h2 className="h2">按风险分流的处理结果</h2>
                <p>绿色已自动回复，蓝色静默处理，黄色待确认建议，红色必须人工回复。</p>
              </div>
              <label className="filter-field">
                <MagnifyingGlass size={14} />
                <input
                  className="input"
                  type="search"
                  placeholder="过滤公司 / HR / 岗位 / 消息"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
            </div>
            <div className="risk-board">
              <RiskColumn tone="ok" title="自动回复" rows={low} emptyText="暂无低风险自动回复记录。" />
              <RiskColumn tone="info" title="静默处理" rows={silent} emptyText="暂无低风险静默处理记录。" />
              <RiskColumn tone="warn" title="建议待确认" rows={medium} emptyText="暂无中风险建议。" />
              <RiskColumn tone="danger" title="人工接管" rows={high} emptyText="暂无高风险提醒。" />
            </div>
          </section>

          <section>
            <div className="panel-head">
              <div>
                <span className="panel-index">02 / 全部消息</span>
                <h2 className="h2">HR 会话明细</h2>
                <p>复盘最近拉取与自动回复结果，按更新时间倒序。</p>
              </div>
              <label className="filter-field">
                <MagnifyingGlass size={14} />
                <input
                  className="input"
                  type="search"
                  placeholder="过滤公司 / HR / 消息 / 回复"
                  value={tableFilter}
                  onChange={(event) => setTableFilter(event.target.value)}
                />
              </label>
            </div>
            <div className="table-wrap table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>风险</th>
                    <th>公司</th>
                    <th>HR</th>
                    <th>岗位</th>
                    <th>薪资</th>
                    <th>HR 消息</th>
                    <th>建议 / 已回复</th>
                    <th>更新时间</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.length ? (
                    tableRows.map((row, index) => (
                      <tr key={row.key || `row-${index}`}>
                        <td>
                          <span className="risk-tag" data-level={row.risk_level || "low"}>
                            {row.risk_level === "high" ? "高风险" : row.risk_level === "medium" ? "中风险" : "低风险"}
                          </span>
                        </td>
                        <td className="tight">{row.company || "—"}</td>
                        <td className="tight">{row.hr_name || "—"}</td>
                        <td className="wrap">{row.job_title || "—"}</td>
                        <td className="mono tight">{row.job_salary || "—"}</td>
                        <td className="wrap">{short(row.last_hr_text, 180) || "—"}</td>
                        <td className="wrap">
                          {row.silent_handled ? "静默处理（无需发送）" : short(row.suggested_reply || row.my_last_reply, 180) || "—"}
                        </td>
                        <td className="mono tight">{row.updated_at || "—"}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={8} className="empty">
                        {loading ? "正在读取会话快照…" : "暂无消息记录。"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </AnimatedContent>
      </main>

      <AgentDialog open={agentOpen} onClose={() => setAgentOpen(false)} config={agentConfig} onChange={setAgentConfig} />
    </div>
  );
}
