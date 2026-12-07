import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { initConnection } from "./lib/connection";
import { initTheme } from "./lib/theme";
import { router } from "./router";
import "./styles.css";

initTheme();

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
