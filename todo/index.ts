import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";

type Status = "pending" | "in_progress" | "completed";

type Item = {
	content: string;
	status: Status;
};

const STATUS_BOX: Record<Status, string> = {
	pending: "[ ]",
	in_progress: "[~]",
	completed: "[x]",
};

const RECENT_COMPLETED_LIMIT = 2;

function renderMarkdown(items: Item[]): string {
	if (items.length === 0) return "# TODO\n\n_(no tasks)_\n";
	const lines = ["# TODO", ""];
	for (const item of items) {
		lines.push(`- ${STATUS_BOX[item.status]} ${item.content}`);
	}
	return `${lines.join("\n")}\n`;
}

function renderWidget(items: Item[]): string[] {
	if (items.length === 0) return ["(no tasks)"];
	const inProgress = items.filter((i) => i.status === "in_progress");
	const pending = items.filter((i) => i.status === "pending");
	const completed = items.filter((i) => i.status === "completed");
	const recentCompleted = completed.slice(-RECENT_COMPLETED_LIMIT);
	const hiddenCompleted = completed.length - recentCompleted.length;

	const lines: string[] = [];
	for (const item of inProgress) lines.push(`${STATUS_BOX.in_progress} ${item.content}`);
	for (const item of pending) lines.push(`${STATUS_BOX.pending} ${item.content}`);
	if (recentCompleted.length > 0) {
		if (lines.length > 0) lines.push("");
		if (hiddenCompleted > 0) lines.push(`… ${hiddenCompleted} earlier completed`);
		for (const item of recentCompleted) lines.push(`${STATUS_BOX.completed} ${item.content}`);
	}
	return lines.length > 0 ? lines : ["(no tasks)"];
}

function renderStatus(items: Item[]): string {
	if (items.length === 0) return "todo: empty";
	const counts = { pending: 0, in_progress: 0, completed: 0 };
	for (const item of items) counts[item.status]++;
	const parts: string[] = [];
	if (counts.in_progress) parts.push(`${counts.in_progress} in progress`);
	if (counts.pending) parts.push(`${counts.pending} pending`);
	if (counts.completed) parts.push(`${counts.completed} done`);
	return `todo: ${parts.join(" • ")}`;
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "todo",
		label: "Todo",
		description:
			"Maintain the project TODO.md by breaking the current plan into a flat ordered list of self-contained sub-tasks. Each call replaces the entire list, writes ./TODO.md, and returns the rendered markdown so it appears in the conversation.",
		promptSnippet:
			"todo: persist plan sub-tasks to ./TODO.md (the rendered list is printed in the conversation on every update).",
		promptGuidelines: [
			"Call this tool only after a plan has been sketched and (where needed) clarified with the user. The tool does not perform planning.",
			"Each call replaces the entire list. Always pass every item — including completed ones — in the order you want them displayed.",
			"Each item must be self-contained: actionable on its own, with no implicit dependencies on context that isn't in `content`.",
			"Set exactly one item to `in_progress` at a time; mark it `completed` before starting the next.",
			"The rendered TODO.md is returned as the tool result and is therefore visible in the conversation — you can refer back to it without re-reading the file.",
			"A persistent widget above the editor shows in-progress + pending items plus the last 2 completed items in array order. Place completed items in completion order (newest last) so the widget surfaces your most recent completions.",
		],
		parameters: Type.Object({
			items: Type.Array(
				Type.Object({
					content: Type.String({
						description: "Single-line, self-contained description of the sub-task.",
					}),
					status: Type.Union(
						[Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("completed")],
						{ description: "Current status of the sub-task." },
					),
				}),
				{
					description: "The full ordered list of sub-tasks. Replaces the previous list entirely.",
				},
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const items = params.items as Item[];
			const rendered = renderMarkdown(items);
			const filePath = join(ctx.cwd, "TODO.md");
			await writeFile(filePath, rendered, "utf8");
			ctx.ui.setWidget("todo", renderWidget(items), { placement: "aboveEditor" });
			ctx.ui.setStatus("todo", renderStatus(items));
			return {
				content: [{ type: "text", text: rendered }],
				details: { path: filePath, items },
			};
		},
	});
}
