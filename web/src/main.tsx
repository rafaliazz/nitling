/** Starts the page. */

import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { ErrorBoundary } from "./shared/ErrorBoundary.tsx";
import { scrollWhileDragging } from "./shared/scrollWhileDragging.ts";
import "./app/styles.css";

scrollWhileDragging();

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary
    instead={(problem) => (
      <div className="page-message" role="alert">
        <p>Something went wrong. Your comments are kept in this browser.</p>
        <p>{problem}</p>
        <button onClick={() => location.reload()}>Reload the page</button>
      </div>
    )}
  >
    <App />
  </ErrorBoundary>,
);
