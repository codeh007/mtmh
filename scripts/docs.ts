import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import MarkdownIt from "markdown-it";

const guideNames = ["index", "api"];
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
	return {
		href,
		title,
		description,
		terms: `${title} ${description} ${text}`,
		html:
			markdown.render(text) +
			(name === "api" ? "<div data-api-index></div>" : ""),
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
	function renderPage(page: Omit<Guide, "terms">) {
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
<title>${escapeHtml(page.title)} · DeepSeek Harness</title>
<style>${style}</style>
</head>
<body>
<div class="layout">
<aside class="sidebar">
<a class="brand" href="/docs/">开发者文档</a>
<nav aria-label="文档导航">${nav}</nav>
<search class="search">
<label for="docs-search">搜索文档</label>
<input id="docs-search" data-docs-search type="search" placeholder="标题、操作名或路径">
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
	return { pages, operation: renderPage(apiShell), style, api, search, index };
}
