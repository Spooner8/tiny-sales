import React from "react";
import ReactDOM from "react-dom/client";

import { DisplayApp } from "./DisplayApp";
import "./display.css";

// The customer display (display.html): a tablet showing the customer the
// sale of one till. Served by the main till, separate from the app itself.

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <DisplayApp />
  </React.StrictMode>,
);
