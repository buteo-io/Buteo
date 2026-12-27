import React from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "./auth";
import { Root } from "./App";
import "./i18n";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow/700.css";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/fraunces";
import "./styles.css";

// No service worker here: the old UI's worker owns scope "/".
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
);
