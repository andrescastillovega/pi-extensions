import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { STOP_FLAG } from "../index.ts";

export default function (pi: ExtensionAPI) {
  pi.on("agent_end", async (_event, ctx) => {
     ctx.sessionManager.appendCustomMessageEntry(
       "agent-stop",
       STOP_FLAG,
       true, // display in UI / include in future context
    );
   });

  }
