import React from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider } from "./auth";
import { Root } from "./App";
import "./i18n";
import "./styles.css";

// No service worker here: the old UI's worker owns scope "/".
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <Root />
    </AuthProvider>
  </React.StrictMode>,
);
