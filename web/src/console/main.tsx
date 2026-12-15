import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";

import "../styles/base.css";
import "../styles/ui.css";
import "../styles/components.css";
import "../styles/console.css";

import { ToastProvider } from "../components/Toast";
import { ConsoleApp } from "./ConsoleApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <ConsoleApp />
    </ToastProvider>
  </StrictMode>,
);
