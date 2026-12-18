import { readFile, rm } from "node:fs/promises";
import { build } from "esbuild";
import MarkdownIt from "markdown-it";

const { name } = JSON.parse(
	await readFile(new URL("./package.json", import.meta.url), "utf8"),
);
const guideNames = [
	"index",
	"first-request",
	"files",
	"credentials",
	"harness-github-webhook",
	"api",
];
const markdown = new MarkdownIt({ html: false });
const escapeHtml = (value) => markdown.utils.escapeHtml(String(value));

async function readGuide(name) {
	const source = await readFile(
		new URL(`./content/${name}.mdx`, import.meta.url),
		"utf8",
	);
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
	const targets = [];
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

function renderPage(page, guides) {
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

const guides = await Promise.all(guideNames.map(readGuide));
const [style, api, reader] = await Promise.all([
	readFile(new URL("./src/site.css", import.meta.url), "utf8"),
	readFile(new URL("./src/api.js", import.meta.url), "utf8"),
	build({
		entryPoints: ["src/search.js"],
		bundle: true,
		target: "es2022",
		minify: true,
		write: false,
	}),
]);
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
	guides.map((page) => [page.href, renderPage(page, guides)]),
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
await rm(new URL("./dist/", import.meta.url), { recursive: true, force: true });
await Promise.all([
	build({
		entryPoints: ["src/host.ts"],
		outfile: "dist/host.js",
		bundle: true,
		platform: "neutral",
		format: "esm",
		target: "es2022",
		define: {
			SITE: JSON.stringify({
				pages,
				operation: renderPage(apiShell, guides),
				style,
				api,
				search,
				index,
			}),
		},
	}),
	build({
		entryPoints: ["src/client.ts"],
		outfile: "dist/client.js",
		bundle: true,
		format: "iife",
		globalName: "client",
		target: "es2022",
		minify: true,
		banner: {
			js: `window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory: (require) => {`,
		},
		footer: { js: "return client; }});" },
	}),
]);
