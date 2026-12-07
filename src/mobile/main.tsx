import React from "react";
import ReactDOM from "react-dom/client";

import { MobileApp } from "./MobileApp";
import "./mobile.css";

// The page phones open from the main till (mobile.html): scan articles and
// send the sale to a till. Separate from the app itself, which runs in the
// window of the desktop app.

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MobileApp />
  </React.StrictMode>,
);
