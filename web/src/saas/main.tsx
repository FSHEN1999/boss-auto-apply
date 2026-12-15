import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";

import "../styles/base.css";
import "../styles/ui.css";
import "../styles/components.css";
import "../styles/saas.css";

import { SaasApp } from "./SaasApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SaasApp />
  </StrictMode>,
);
