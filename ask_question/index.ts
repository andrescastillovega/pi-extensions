/**
 * ask_question tool — interactive Q&A UI invoked by the model.
 *
 * The model calls this whenever it needs user input to proceed.
 * A structured Q&A TUI pops up; the user's answers come back as the tool result.
 */

import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import {
	type Component,
	Editor,
	type EditorTheme,
	Key,
	matchesKey,
	Text,
	truncateToWidth,
	type TUI,
	visibleWidth,
	wrapTextWithAnsi,
} from "@mariozechner/pi-tui";
import { Type } from "typebox";

interface QuestionInput {
	question: string;
	context?: string;
}

interface QAEntry {
	question: string;
	context?: string;
	answer: string;
}

interface AskQuestionDetails {
	cancelled: boolean;
	qa?: QAEntry[];
}

const QuestionSchema = Type.Object({
	question: Type.String({ description: "The question to ask the user." }),
	context: Type.Optional(
		Type.String({
			description:
				"Optional one-line context the user needs to answer (e.g. \"Options: SQLite, PostgreSQL\"). Skip if the question is self-explanatory.",
		}),
	),
});

const AskQuestionParams = Type.Object({
	questions: Type.Array(QuestionSchema, {
		minItems: 1,
		description: "One or more clarifying questions to ask before proceeding. Batch related questions into a single call.",
	}),
});

function formatQA(entries: QAEntry[]): string {
	const parts: string[] = [];
	for (const e of entries) {
		parts.push(`Q: ${e.question}`);
		if (e.context) parts.push(`> ${e.context}`);
		parts.push(`A: ${e.answer}`);
		parts.push("");
	}
	return parts.join("\n").trim();
}

class QnAComponent implements Component {
	private questions: QuestionInput[];
	private answers: string[];
	private currentIndex: number = 0;
	private editor: Editor;
	private tui: TUI;
	private onDone: (result: { answers: string[] } | null) => void;
	private showingConfirmation: boolean = false;

	private cachedWidth?: number;
	private cachedLines?: string[];

	private dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
	private bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
	private cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
	private green = (s: string) => `\x1b[32m${s}\x1b[0m`;
	private yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
	private gray = (s: string) => `\x1b[90m${s}\x1b[0m`;

	constructor(
		questions: QuestionInput[],
		tui: TUI,
		onDone: (result: { answers: string[] } | null) => void,
	) {
		this.questions = questions;
		this.answers = questions.map(() => "");
		this.tui = tui;
		this.onDone = onDone;

		const editorTheme: EditorTheme = {
			borderColor: this.dim,
			selectList: {
				selectedBg: (s: string) => `\x1b[44m${s}\x1b[0m`,
				matchHighlight: this.cyan,
				itemSecondary: this.gray,
			},
		};

		this.editor = new Editor(tui, editorTheme);
		this.editor.disableSubmit = true;
		this.editor.onChange = () => {
			this.invalidate();
			this.tui.requestRender();
		};
	}

	private saveCurrentAnswer(): void {
		this.answers[this.currentIndex] = this.editor.getText();
	}

	private navigateTo(index: number): void {
		if (index < 0 || index >= this.questions.length) return;
		this.saveCurrentAnswer();
		this.currentIndex = index;
		this.editor.setText(this.answers[index] || "");
		this.invalidate();
	}

	private submit(): void {
		this.saveCurrentAnswer();
		this.onDone({ answers: [...this.answers] });
	}

	private cancel(): void {
		this.onDone(null);
	}

	invalidate(): void {
		this.cachedWidth = undefined;
		this.cachedLines = undefined;
	}

	handleInput(data: string): void {
		if (this.showingConfirmation) {
			if (matchesKey(data, Key.enter) || data.toLowerCase() === "y") {
				this.submit();
				return;
			}
			if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c")) || data.toLowerCase() === "n") {
				this.showingConfirmation = false;
				this.invalidate();
				this.tui.requestRender();
				return;
			}
			return;
		}

		if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) {
			this.cancel();
			return;
		}

		if (matchesKey(data, Key.tab)) {
			if (this.currentIndex < this.questions.length - 1) {
				this.navigateTo(this.currentIndex + 1);
				this.tui.requestRender();
			}
			return;
		}
		if (matchesKey(data, Key.shift("tab"))) {
			if (this.currentIndex > 0) {
				this.navigateTo(this.currentIndex - 1);
				this.tui.requestRender();
			}
			return;
		}

		if (matchesKey(data, Key.up) && this.editor.getText() === "") {
			if (this.currentIndex > 0) {
				this.navigateTo(this.currentIndex - 1);
				this.tui.requestRender();
				return;
			}
		}
		if (matchesKey(data, Key.down) && this.editor.getText() === "") {
			if (this.currentIndex < this.questions.length - 1) {
				this.navigateTo(this.currentIndex + 1);
				this.tui.requestRender();
				return;
			}
		}

		if (matchesKey(data, Key.enter) && !matchesKey(data, Key.shift("enter"))) {
			this.saveCurrentAnswer();
			if (this.currentIndex < this.questions.length - 1) {
				this.navigateTo(this.currentIndex + 1);
			} else {
				this.showingConfirmation = true;
			}
			this.invalidate();
			this.tui.requestRender();
			return;
		}

		this.editor.handleInput(data);
		this.invalidate();
		this.tui.requestRender();
	}

	render(width: number): string[] {
		if (this.cachedLines && this.cachedWidth === width) {
			return this.cachedLines;
		}

		const lines: string[] = [];
		const boxWidth = Math.min(width - 4, 120);
		const contentWidth = boxWidth - 4;

		const horizontalLine = (count: number) => "─".repeat(count);

		const boxLine = (content: string, leftPad: number = 2): string => {
			const paddedContent = " ".repeat(leftPad) + content;
			const contentLen = visibleWidth(paddedContent);
			const rightPad = Math.max(0, boxWidth - contentLen - 2);
			return this.dim("│") + paddedContent + " ".repeat(rightPad) + this.dim("│");
		};

		const emptyBoxLine = (): string => {
			return this.dim("│") + " ".repeat(boxWidth - 2) + this.dim("│");
		};

		const padToWidth = (line: string): string => {
			const len = visibleWidth(line);
			return line + " ".repeat(Math.max(0, width - len));
		};

		lines.push(padToWidth(this.dim("╭" + horizontalLine(boxWidth - 2) + "╮")));
		const title = `${this.bold(this.cyan("Questions"))} ${this.dim(`(${this.currentIndex + 1}/${this.questions.length})`)}`;
		lines.push(padToWidth(boxLine(title)));
		lines.push(padToWidth(this.dim("├" + horizontalLine(boxWidth - 2) + "┤")));

		const progressParts: string[] = [];
		for (let i = 0; i < this.questions.length; i++) {
			const answered = (this.answers[i]?.trim() || "").length > 0;
			const current = i === this.currentIndex;
			if (current) {
				progressParts.push(this.cyan("●"));
			} else if (answered) {
				progressParts.push(this.green("●"));
			} else {
				progressParts.push(this.dim("○"));
			}
		}
		lines.push(padToWidth(boxLine(progressParts.join(" "))));
		lines.push(padToWidth(emptyBoxLine()));

		const q = this.questions[this.currentIndex];
		const questionText = `${this.bold("Q:")} ${q.question}`;
		const wrappedQuestion = wrapTextWithAnsi(questionText, contentWidth);
		for (const line of wrappedQuestion) {
			lines.push(padToWidth(boxLine(line)));
		}

		if (q.context) {
			lines.push(padToWidth(emptyBoxLine()));
			const contextText = this.gray(`> ${q.context}`);
			const wrappedContext = wrapTextWithAnsi(contextText, contentWidth - 2);
			for (const line of wrappedContext) {
				lines.push(padToWidth(boxLine(line)));
			}
		}

		lines.push(padToWidth(emptyBoxLine()));

		const answerPrefix = this.bold("A: ");
		const editorWidth = contentWidth - 4 - 3;
		const editorLines = this.editor.render(editorWidth);
		for (let i = 1; i < editorLines.length - 1; i++) {
			if (i === 1) {
				lines.push(padToWidth(boxLine(answerPrefix + editorLines[i])));
			} else {
				lines.push(padToWidth(boxLine("   " + editorLines[i])));
			}
		}

		lines.push(padToWidth(emptyBoxLine()));

		if (this.showingConfirmation) {
			lines.push(padToWidth(this.dim("├" + horizontalLine(boxWidth - 2) + "┤")));
			const confirmMsg = `${this.yellow("Submit all answers?")} ${this.dim("(Enter/y to confirm, Esc/n to cancel)")}`;
			lines.push(padToWidth(boxLine(truncateToWidth(confirmMsg, contentWidth))));
		} else {
			lines.push(padToWidth(this.dim("├" + horizontalLine(boxWidth - 2) + "┤")));
			const controls = `${this.dim("Tab/Enter")} next · ${this.dim("Shift+Tab")} prev · ${this.dim("Shift+Enter")} newline · ${this.dim("Esc")} cancel`;
			lines.push(padToWidth(boxLine(truncateToWidth(controls, contentWidth))));
		}
		lines.push(padToWidth(this.dim("╰" + horizontalLine(boxWidth - 2) + "╯")));

		this.cachedWidth = width;
		this.cachedLines = lines;
		return lines;
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "ask_question",
		label: "Ask Question",
		description:
			"Ask the user one or more clarifying questions through an interactive UI and receive their answers. Use this whenever you need user input to proceed instead of asking the user in plain text.",
		promptSnippet:
			"ask_question: pop up an interactive Q&A UI to ask the user clarifying questions; their answers come back as the tool result.",
		promptGuidelines: [
			"Whenever you would otherwise ask the user a question in your reply, call ask_question instead — the user gets a structured UI and you receive their answers as a tool result.",
			"Batch related questions into a single call by passing them all in `questions[]`. Don't call this tool multiple times in a row for the same decision.",
			"Use `context` only when the user needs a fact to answer (e.g. \"Options: SQLite, PostgreSQL\"). Skip it for self-explanatory questions.",
			"Don't call this tool for rhetorical phrases or confirmations — only when the answer changes what you do next.",
		],
		parameters: AskQuestionParams,
		executionMode: "sequential",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (!ctx.hasUI) {
				return {
					content: [
						{
							type: "text",
							text: "ask_question requires interactive mode (no UI available); ask the question in your reply instead.",
						},
					],
					details: { cancelled: true } satisfies AskQuestionDetails,
				};
			}

			const result = await ctx.ui.custom<{ answers: string[] } | null>((tui, _theme, _kb, done) => {
				return new QnAComponent(params.questions, tui, done);
			});

			if (result === null) {
				return {
					content: [{ type: "text", text: "User cancelled the questions." }],
					details: { cancelled: true } satisfies AskQuestionDetails,
				};
			}

			const qa: QAEntry[] = params.questions.map((q, i) => ({
				question: q.question,
				context: q.context,
				answer: result.answers[i]?.trim() || "(no answer)",
			}));

			return {
				content: [
					{
						type: "text",
						text: "User answered:\n\n" + formatQA(qa),
					},
				],
				details: { cancelled: false, qa } satisfies AskQuestionDetails,
			};
		},
		renderCall(args, theme, _context) {
			const qs = Array.isArray(args.questions) ? args.questions : [];
			let text = theme.fg("toolTitle", theme.bold("ask_question"));
			if (qs.length) {
				const numbered = qs.map((q: QuestionInput, i: number) => `  ${i + 1}. ${q.question}`).join("\n");
				text += "\n" + theme.fg("muted", numbered);
			}
			return new Text(text, 0, 0);
		},
		renderResult(result, _options, theme, _context) {
			const details = result.details as AskQuestionDetails | undefined;
			if (!details || details.cancelled || !details.qa) {
				return new Text(theme.fg("warning", "Cancelled"), 0, 0);
			}
			const lines = details.qa.map(
				(e, i) =>
					`  ${i + 1}. ${theme.fg("muted", e.question)} ${theme.fg("accent", "->")} ${e.answer}`,
			);
			return new Text(
				theme.fg("success", theme.bold(`${details.qa.length} answered`)) + "\n" + lines.join("\n"),
				0,
				0,
			);
		},
	});
}
