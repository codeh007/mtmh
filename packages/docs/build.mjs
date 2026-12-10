import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import MarkdownIt from "markdown-it";

const dist = new URL("./dist/", import.meta.url);
const site = new URL("site/", dist);
const guideNames = [
	"index",
	"first-request",
	"files",
	"credentials",
	"harness-github-webhook",
	"api",
];
const mime = {
	html: "text/html; charset=utf-8",
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	json: "application/json",
};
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
							if (target === "/openapi.json")
								return `[${label}](/openapi.json)`;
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
		runtime: name === "api",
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
	const scripts =
		'<script type="module" src="/docs/api.js"></script>\n<script type="module" src="/docs/search.js"></script>';
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(page.title)} · GoMTM</title>
<link rel="stylesheet" href="/docs/site.css">
${scripts}
</head>
<body>
<div class="layout">
<aside class="sidebar">
<a class="brand" href="/docs">GoMTM 开发者文档</a>
<nav aria-label="文档导航">${nav}</nav>
<div class="search" role="search">
<label for="docs-search">搜索文档</label>
<input id="docs-search" data-docs-search type="search" placeholder="createBucket 或钱包">
<p data-search-status role="status"></p>
<ul data-search-results></ul>
</div>
</aside>
<main class="content"><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.description)}</p>${page.html}</main>
</div>
</body>
</html>
`;
}

const guides = await Promise.all(guideNames.map(readGuide));
const apiShell = {
	href: "/docs/api/operation",
	title: "API 操作",
	description: "",
	runtime: true,
	html: "<div data-api-operation></div>",
};
const assets = new Map([
	["/docs/site.css", { file: "site.css", contentType: mime.css }],
	["/docs/search.js", { file: "search.js", contentType: mime.js }],
	["/docs/api.js", { file: "api.js", contentType: mime.js }],
	["/docs/search.json", { file: "search.json", contentType: mime.json }],
]);
for (const page of guides) {
	const file =
		page.href === "/docs"
			? "index.html"
			: `${page.href.slice("/docs/".length)}/index.html`;
	const asset = { file, contentType: mime.html };
	assets.set(page.href, asset);
	assets.set(`${page.href}/`, asset);
}
for (const page of guides) {
	for (const href of page.targets) {
		const pathname = new URL(href, "http://docs.invalid").pathname;
		if (
			!assets.has(pathname) &&
			!/^\/docs\/api\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*\/?$/.test(pathname)
		)
			throw new Error(`${page.href} links to missing page ${pathname}`);
	}
}
await rm(dist, { recursive: true, force: true });
await mkdir(site, { recursive: true });
for (const page of [...guides, apiShell]) {
	const file =
		page === apiShell
			? new URL("api/operation.html", site)
			: new URL(assets.get(page.href).file, site);
	await mkdir(dirname(fileURLToPath(file)), { recursive: true });
	await writeFile(file, renderPage(page, guides));
}
await Promise.all([
	copyFile(
		new URL("./src/site.css", import.meta.url),
		new URL("site.css", site),
	),
	copyFile(
		new URL("./src/search.js", import.meta.url),
		new URL("search.js", site),
	),
	copyFile(new URL("./src/api.js", import.meta.url), new URL("api.js", site)),
	writeFile(
		new URL("search.json", site),
		JSON.stringify(
			guides.map(({ href, title, description, terms }) => ({
				href,
				title,
				description,
				terms,
			})),
		),
	),
	writeFile(
		new URL("routes.json", site),
		JSON.stringify(Object.fromEntries(assets)),
	),
	build({
		entryPoints: [fileURLToPath(new URL("./src/host.ts", import.meta.url))],
		outfile: fileURLToPath(new URL("host.js", dist)),
		platform: "node",
		format: "esm",
		target: "node26",
	}),
]);
console.log(`Built ${guides.length} guides and one runtime API shell.`);
