import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowsClockwise, LockKey, ShieldCheck } from "@phosphor-icons/react";

import { Aurora } from "../components/Aurora";
import { SplitText } from "../components/SplitText";
import { errorMessage, saas, type HumanCheck } from "./api";

interface SliderCaptchaProps {
  check: HumanCheck | null;
  onVerified: (value: string) => void;
  onReset: () => void;
}

/**
 * Drag-to-gap human check. The server only sends a percentage and a signed
 * token; matching happens client-side within `tolerance`, and the token is
 * verified server-side on submit.
 */
function SliderCaptcha({ check, onVerified, onReset }: SliderCaptchaProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const [percent, setPercent] = useState(0);
  const [status, setStatus] = useState<"idle" | "dragging" | "passed" | "failed">("idle");
  const dragging = useRef(false);

  useEffect(() => {
    setPercent(0);
    setStatus("idle");
  }, [check?.token]);

  const move = (clientX: number, commit: boolean) => {
    const track = trackRef.current;
    const handle = handleRef.current;
    if (!track || !handle) return;
    const rect = track.getBoundingClientRect();
    // The handle travels from 4px to (track width - handle width - 4px); map
    // the pointer's centre onto that range so 0% and 100% land on the ends.
    const travel = Math.max(1, rect.width - handle.offsetWidth - 8);
    const raw = ((clientX - rect.left - handle.offsetWidth / 2 - 4) / travel) * 100;
    const next = Math.max(0, Math.min(100, raw));
    const target = Number(check?.gap_percent ?? 0);
    const tolerance = Number(check?.tolerance ?? 4);
    const passed = commit && Math.abs(next - target) <= tolerance;

    setPercent(passed ? target : next);
    if (passed) {
      setStatus("passed");
      onVerified(String(Math.round(target)));
      return;
    }
    if (commit) {
      setStatus("failed");
      window.setTimeout(() => {
        setStatus((current) => {
          if (current === "passed") return current;
          onReset();
          return "idle";
        });
        setPercent(0);
      }, 500);
    } else if (status !== "passed") {
      setStatus("dragging");
    }
  };

  return (
    <div className="slider">
      <div className="slider-stage" data-status={status}>
        {/* Gap and piece share one travel formula (6px inset, 34px shape), so
            aligning them visually is exactly what the percent check measures. */}
        <span
          className="slider-gap"
          style={{ left: `calc(6px + (100% - 46px) * ${(check?.gap_percent ?? 50) / 100})` }}
        />
        <span className="slider-piece" style={{ left: `calc(6px + (100% - 46px) * ${percent / 100})` }} />
      </div>
      <div className="slider-track" ref={trackRef} style={{ "--slider-progress": `${percent}%` } as React.CSSProperties}>
        <span className="slider-hint">
          {status === "passed" ? "验证通过" : status === "failed" ? "未对齐缺口，再试一次" : "拖动滑块填补空缺"}
        </span>
        <button
          ref={handleRef}
          type="button"
          className="slider-handle"
          aria-label="拖动滑块完成真人验证"
          style={{ left: `calc(4px + (100% - 42px) * ${percent / 100})`, touchAction: "none" }}
          onPointerDown={(event) => {
            if (!check?.token) return;
            dragging.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (status !== "passed") setStatus("dragging");
          }}
          onPointerMove={(event) => {
            if (!dragging.current) return;
            move(event.clientX, false);
          }}
          onPointerUp={(event) => {
            if (!dragging.current) return;
            dragging.current = false;
            move(event.clientX, true);
          }}
          onPointerCancel={() => {
            dragging.current = false;
            onReset();
            setPercent(0);
            setStatus("idle");
          }}
        >
          {status === "passed" ? "✓" : "拖动"}
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export interface LoginGateProps {
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (payload: Record<string, unknown>) => Promise<void>;
  apiOk: boolean | null;
}

export function LoginGate({ onLogin, onRegister, apiOk }: LoginGateProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<HumanCheck | null>(null);
  const [answer, setAnswer] = useState("");

  const loadCheck = useMemo(
    () => async () => {
      try {
        const next = await saas.humanCheck();
        setCheck(next);
        setAnswer("");
      } catch (err) {
        setError(`真人验证加载失败：${errorMessage(err)}`);
      }
    },
    [],
  );

  useEffect(() => {
    if (mode === "register") void loadCheck();
  }, [mode, loadCheck]);

  const submit = async () => {
    setError("");
    if (!email.trim()) return setError("请填写邮箱");
    if (!password) return setError("请填写密码");
    if (mode === "register" && password.length < 8) return setError("密码至少 8 位");

    setBusy(true);
    try {
      if (mode === "register") {
        if (!check?.token) return setError("真人验证未加载，请刷新验证题");
        if (!answer) return setError("请先拖动滑块完成真人验证");
        await onRegister({
          email: email.trim().toLowerCase(),
          password,
          human_check_token: check.token,
          human_check_answer: answer,
        });
      } else {
        await onLogin(email.trim().toLowerCase(), password);
      }
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes("Email already registered")) setError("该邮箱已注册，请返回登录。");
      else if (message.includes("Invalid email or password")) setError("邮箱或密码错误，请使用已注册账号登录。");
      else if (message.includes("Human verification failed")) {
        setError("真人验证错误或已过期，请重新拖动。");
        void loadCheck();
      } else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate">
      <section className="gate-visual">
        <Aurora colors={["#c9f244", "#2b6b47", "#080b09"]} height={0.42} opacity={0.4} speed={0.35} />
        <div className="gate-visual-copy">
          <p className="eyebrow">BOSS host runtime</p>
          <h1>
            <SplitText text="把投递交给" as="span" trigger="load" stagger={0.03} duration={0.9} />
            <br />
            <SplitText
              text="本机执行器"
              as="span"
              trigger="load"
              delay={0.16}
              stagger={0.03}
              duration={0.9}
              style={{ color: "var(--accent)" }}
            />
          </h1>
          <p>画像、任务、扫码登录都在你自己的浏览器里完成。服务端只保存任务状态，不接触你的 BOSS 登录态。</p>
        </div>
        <div className="gate-steps">
          {[
            ["01", "上传简历", "解析岗位方向与技能"],
            ["02", "确认目标", "城市、薪资、投递数"],
            ["03", "扫码登录", "本机受控 Chrome"],
            ["04", "启动投递", "本机 worker 执行"],
          ].map(([index, title, hint]) => (
            <div className="gate-step" key={index}>
              <span>{index}</span>
              <strong>{title}</strong>
              <em>{hint}</em>
            </div>
          ))}
        </div>
      </section>

      <section className="gate-panel">
        <div className="gate-form">
          <div>
            <p className="eyebrow" style={{ marginBottom: 8 }}>
              {mode === "register" ? "Create account" : "Sign in"}
            </p>
            <h2>{mode === "register" ? "注册投递工作台" : "登录投递工作台"}</h2>
            <p style={{ marginTop: 8, color: "var(--muted)", fontSize: 13 }}>
              {mode === "register" ? "填写邮箱、密码并完成真人验证即可开始。" : "使用已注册邮箱和密码进入工作台。"}
            </p>
          </div>

          <label className="field">
            <span>邮箱</span>
            <input
              className="input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
            />
          </label>

          <label className="field">
            <span>密码</span>
            <input
              className="input"
              type="password"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submit();
              }}
              placeholder={mode === "register" ? "至少 8 位" : "输入密码"}
            />
          </label>

          {mode === "register" ? (
            <div className="field">
              <span>真人验证</span>
              <SliderCaptcha check={check} onVerified={setAnswer} onReset={() => setAnswer("")} />
              <button type="button" className="btn btn--ghost btn--sm" style={{ justifySelf: "start" }} onClick={() => void loadCheck()}>
                <ArrowsClockwise size={13} />
                换一个缺口
              </button>
            </div>
          ) : null}

          {error ? <div className="field-error">{error}</div> : null}

          <button type="button" className="btn btn--primary btn--block" onClick={() => void submit()} disabled={busy}>
            {busy ? "正在提交…" : mode === "register" ? "注册并进入" : "登录"}
          </button>

          <div className="gate-switch">
            <span>{mode === "register" ? "已有账号？" : "还没有账号？"}</span>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setMode(mode === "register" ? "login" : "register");
                setError("");
              }}
            >
              {mode === "register" ? "返回登录" : "立即注册"}
            </button>
          </div>

          <div className="gate-foot">
            <LockKey size={13} />
            简历与登录态只在本机流转
            <span>·</span>
            <ShieldCheck size={13} />
            API {apiOk === null ? "检测中" : apiOk ? "正常" : "不可用"}
          </div>
        </div>
      </section>
    </div>
  );
}
