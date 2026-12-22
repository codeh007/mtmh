import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import MarkdownIt from "markdown-it";

const guideNames = [
	"index",
	"first-request",
	"files",
	"credentials",
	"harness-github-webhook",
	"api",
];
const markdown = new MarkdownIt({ html: false });
const { escapeHtml } = markdown.utils;

async function readGuide(dir: string, name: string) {
	const source = await readFile(join(dir, `content/${name}.mdx`), "utf8");
	const frontmatter = /^---\ntitle: (.+)\ndescription: (.+)\n---\n/.exec(
		source,
	);
	if (!frontmatter) throw new Error(`invalid frontmatter in guide ${name}`);
	const [, title, description] = frontmatter;
	const href = name === "index" ? "/docs" : `/docs/${name}`;
	const text = source.slice(frontmatter[0].length);
	const content = text.split(/^```.*$/m).map((part, index) =>
		index % 2 === 1
			? part
			: part
					.replace(/<\/?Cards>\s*/g, "")
					.replace(
						/<Card title="([^"]+)" href="([^"]+)" description="([^"]+)"\s*\/>/g,
						(_, label, target, info) => `- [${label}](${target})。${info}`,
					)
					.replace(
						/<Callout title="([^"]+)">([\s\S]*?)<\/Callout>/g,
						(_, label, body) =>
							`> **${label}**\n>\n> ${body.trim().replaceAll("\n", "\n> ")}`,
					)
					.replace(
						/<SiteLink href="([^"]+)"(?: download="[^"]+")?>([^<]+)<\/SiteLink>/g,
						(_, target, label) => {
							if (!target.startsWith("/") || target.startsWith("//"))
								throw new Error(`SiteLink must be same-origin: ${target}`);
							return `[${label}](${target})`;
						},
					),
	);
	const fences = text.match(/^```.*$/gm) ?? [];
	const tokens = markdown.parse(
		content.map((part, index) => part + (fences[index] ?? "")).join(""),
		{},
	);
	const targets: string[] = [];
	for (const token of tokens) {
		for (const child of token.children ?? []) {
			if (child.type !== "link_open") continue;
			const target = child.attrGet("href");
			if (!target?.startsWith("/") || target.startsWith("//")) continue;
			if (target === "/openapi.json") {
				child.attrSet("download", "gomtmui-openapi.json");
				continue;
			}
			if (target.startsWith("/harness/") || target.startsWith("/.well-known/"))
				continue;
			const docsHref = `/docs${target}`;
			targets.push(docsHref);
			child.attrSet("href", docsHref);
		}
	}
	let html = markdown.renderer.render(tokens, markdown.options, {});
	if (name === "api")
		html = html.replace("<p>API_INDEX_MOUNT</p>", "<div data-api-index></div>");
	return {
		href,
		title,
		description,
		terms: `${title} ${description} ${text}`,
		targets,
		html,
	};
}

type Guide = Awaited<ReturnType<typeof readGuide>>;

export async function docsSite(dir: string) {
	const [guides, style, api, reader] = await Promise.all([
		Promise.all(guideNames.map((name) => readGuide(dir, name))),
		readFile(join(dir, "src/site.css"), "utf8"),
		readFile(join(dir, "src/api.js"), "utf8"),
		build({
			absWorkingDir: dir,
			entryPoints: ["src/search.js"],
			bundle: true,
			target: "es2022",
			minify: true,
			write: false,
		}),
	]);
	function renderPage(page: Omit<Guide, "targets" | "terms">) {
		const nav = guides
			.map(
				(guide) =>
					`<a href="${guide.href}"${guide.href === page.href ? ' aria-current="page"' : ""}>${escapeHtml(guide.title)}</a>`,
			)
			.join("");
		return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)} · GoMTM</title>
<style>${style}</style>
</head>
<body>
<div class="layout">
<aside class="sidebar">
<a class="brand" href="/docs">GoMTM 开发者文档</a>
<nav aria-label="文档导航">${nav}</nav>
<search class="search">
<label for="docs-search">搜索文档</label>
<input id="docs-search" data-docs-search type="search" placeholder="createBucket 或钱包">
<p data-search-status role="status"></p>
<ul data-search-results></ul>
</search>
</aside>
<main class="content"><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.description)}</p>${page.html}</main>
</div>
`;
	}

	const search = reader.outputFiles[0].text;
	const index = JSON.stringify(
		guides.map(({ href, title, description, terms }) => ({
			href,
			title,
			description,
			terms,
		})),
	);
	const apiShell = {
		href: "/docs/api/operation",
		title: "API 操作",
		description: "",
		html: "<div data-api-operation></div>",
	};
	const pages = Object.fromEntries(
		guides.map((page) => [page.href, renderPage(page)]),
	);
	for (const page of guides) {
		for (const href of page.targets) {
			const pathname = new URL(href, "http://docs.invalid").pathname;
			if (
				!Object.hasOwn(pages, pathname.replace(/\/$/, "")) &&
				!/^\/docs\/api\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*\/?$/.test(pathname)
			)
				throw new Error(`${page.href} links to missing page ${pathname}`);
		}
	}
	return { pages, operation: renderPage(apiShell), style, api, search, index };
}
