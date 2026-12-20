import React from "react";
import ReactDOM from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { initConnection } from "./lib/connection";
import { initTheme } from "./lib/theme";
import { router } from "./router";
import "./styles.css";

initTheme();

// By default the cache tells React about a change in a later task (setTimeout 0).
// A text field that is fed from the cache (open sales: note, label, discount...)
// is then reset to its old text right after each keystroke, and the cursor jumps
// to the end. Delivering at once keeps the field in step with what was typed.
notifyManager.setScheduler((callback) => callback());

const queryClient = new QueryClient();

// Every command goes to this computer or the main till it is connected to:
// that must be known before the first one.
void initConnection().then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </React.StrictMode>,
  );
});
