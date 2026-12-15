import { useEffect, useState } from "react";
import { CircleNotch } from "@phosphor-icons/react";

import { ToastProvider } from "../components/Toast";
import { LoginGate } from "./LoginGate";
import { WorkbenchApp } from "./WorkbenchApp";
import { useWorkbench } from "./useWorkbench";

function BootScreen({ label }: { label: string }) {
  return (
    <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", gap: 12 }}>
      <div style={{ display: "grid", justifyItems: "center", gap: 14 }}>
        <CircleNotch size={22} className="spin" style={{ color: "var(--accent)" }} />
        <p className="eyebrow">{label}</p>
      </div>
    </div>
  );
}

function Shell() {
  const workbench = useWorkbench();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (workbench.booting || !mounted) return <BootScreen label="正在恢复会话" />;

  if (!workbench.authed && !new URLSearchParams(window.location.search).get("email")) {
    return <LoginGate onLogin={workbench.login} onRegister={workbench.register} apiOk={workbench.apiOk} />;
  }

  return <WorkbenchApp workbench={workbench} />;
}

export function SaasApp() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
