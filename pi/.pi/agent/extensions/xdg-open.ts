import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";
import { Marked } from "@earendil-works/pi-tui";

const markdown = new Marked({ gfm: true });
const controls = /[\x00-\x1f\x7f-\x9f]/g;

function latestAssistantText(entries: SessionEntry[]): string {
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const text = entry.message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
		if (text.trim()) return text;
	}
	return "";
}

function resolveLink(href: string, base: URL): string | undefined {
	if (!href || /^(#|\?|\/\/)/.test(href) || href !== href.replace(controls, "")) return;
	const url = URL.parse(href, base);
	if (/^https?:\/\/[^/]/i.test(href) && url?.hostname) return url.href;
	if (url?.protocol !== "file:" || url.host) return;

	let path: string;
	try {
		path = fileURLToPath(url);
	} catch {
		// A file link can parse as a URL but still have invalid path escapes.
		return;
	}
	if (path === path.replace(controls, "") && existsSync(path)) return path;
}

export function extractLinks(text: string, cwd: string): string[] {
	const base = pathToFileURL(`${cwd}/`);
	const links = new Set<string>();
	markdown.walkTokens(markdown.lexer(text), (token) => {
		if (token.type !== "link") return;
		const target = resolveLink(token.href, base);
		if (target) links.add(target);
	});
	return [...links];
}

export default function xdgOpenExtension(pi: ExtensionAPI): void {
	pi.registerCommand("xdgopen", {
		description: "Open all links from the latest assistant response",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) return;
			const links = extractLinks(latestAssistantText(ctx.sessionManager.getBranch()), ctx.cwd);
			if (!links.length) {
				ctx.ui.notify("The latest assistant response has no openable links", "warning");
				return;
			}

			for (const target of links) {
				// Some desktop handlers stay running until the opened app is closed.
				const child = spawn("xdg-open", [target], { detached: true, stdio: "ignore" });
				child.once("error", (error) => ctx.ui.notify(`xdg-open: ${error.message}`, "error"));
				child.once("exit", (code, signal) => {
					if (code !== 0) ctx.ui.notify(`Could not open ${target} (${signal ?? `exit ${code}`})`, "error");
				});
				child.unref();
			}
		},
	});
}
