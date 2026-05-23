import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { join } from "path";

export const STOP_FLAG = "======DONE======";
export const STEP_FLAG = "======SETP" 

export default function (pi: ExtensionAPI) {
   pi.registerTool({
    name: "launch-agent",
    label: "launch-agent",
    description: "Create a sub-agent to execute an specific task and return the results to the main agent.", 
    parameters: Type.Object({
      prompt: Type.String(),
      session_name: Type.String(),
    }),
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const result = await pi.exec("tmux", [
        "new-session", "-d", "-s", params.session_name, 
        "pi", "-e", "./sub-agent/", params.prompt, "--session-dir", join(".pi/subagents/",params.session_name)]);
      if (result.code !== 0) {
        throw new Error(
          `tmux exited with code ${result.code}.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
        );
      }
      ctx.ui.setStatus(
        "subagent-notification",
        ctx.ui.theme.fg("warning", ctx.ui.theme.bold(`🯆 Sub-agent ${params.session_name} running...`))
      );

      // Background monitor — ctx and params captured by closure.
      (async () => {
        let log_file: Awaited<ReturnType<typeof pi.exec>>;
        while (true) {
          log_file = await pi.exec("sh", [
            "-c",
            `ls -1t .pi/subagents/${params.session_name}/*.jsonl 2>/dev/null | tail -1`,
          ]);
          if (log_file.code === 0 && log_file.stdout.trim() !== "") break;
          await new Promise(r => setTimeout(r, 500));
        }

        ctx.ui.notify(ctx.ui.theme.bold(`🯆 log file: ${log_file.stdout.trim()}...${log_file.stderr.trim()}`));

        while (true) {
          await new Promise(r => setTimeout(r, 2000));
          const stop_signal = await pi.exec("jq", ["-e", 'select(.customType == "agent-stop")', log_file.stdout.trim()]);
          //ctx.ui.notify(`Code ${stop_signal.stderr}`)
          if (stop_signal.code === 0) {
            // export subagent session as html
            await pi.exec("tmux", ["send-keys", "-t", `${params.session_name}`, `/export .pi/subagents/${params.session_name}/session.html`, "Enter"]);
            ctx.ui.setStatus(
              "subagent-notification",
              ctx.ui.theme.fg("success", ctx.ui.theme.bold(`✓ Sub-agent ${params.session_name} finished`))
            );

            // Kill subagent session
            await pi.exec("tmux", ["kill-session", "-t", params.session_name]);

            break;
          }
        }
      })();

      return {
        content: [{ type: "text", text: `Tool ran (code=${result.code}):\n${result.stdout}${result.stderr}\n${params.prompt}` }],
        terminate: true,
      }
    },
  });
}
