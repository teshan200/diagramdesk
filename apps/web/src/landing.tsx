import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { hasServer, MCP_ADDRESS, whoAmI } from "./api.ts";
import { Bench } from "./Bench.tsx";
import { CopyLine } from "./CopyLine.tsx";
import { OwnDiagram } from "./OwnDiagram.tsx";

if (hasServer) {
  void whoAmI().then((account) => {
    if (account) document.getElementById("account-link")!.textContent = "My diagrams";
  });
  createRoot(document.getElementById("mcp-address")!).render(
    <StrictMode>
      <CopyLine label="Connector address" text={MCP_ADDRESS} />
    </StrictMode>,
  );
}

createRoot(document.getElementById("bench")!).render(
  <StrictMode>
    <Bench />
  </StrictMode>,
);
createRoot(document.getElementById("own")!).render(
  <StrictMode>
    <OwnDiagram />
  </StrictMode>,
);
