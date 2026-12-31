import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import { CallError } from "./client.ts";
import "./styles.css";

const queries = new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => error instanceof CallError && error.code === "offline" && count < 2 } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode><QueryClientProvider client={queries}><BrowserRouter><App /></BrowserRouter></QueryClientProvider></StrictMode>,
);
