import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "wouter";
import ClientDetail from "../src/pages/ClientDetail";
import "../src/index.css";

// Test-only entry, loaded by intercepted HTML; all APIs stay in the fixture.
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <Route path="/clients/:id" component={ClientDetail} />
  </QueryClientProvider>,
);