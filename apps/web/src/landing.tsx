import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource/commit-mono/400.css";
import "./styles.css";
import "./landing.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Bench } from "./Bench.tsx";

createRoot(document.getElementById("bench")!).render(
  <StrictMode>
    <Bench />
  </StrictMode>,
);
