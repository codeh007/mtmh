import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import MarkdownIt from "markdown-it";

const dist = new URL("./dist/", import.meta.url);
const site = new URL("site/", dist);
const input = new URL("./openapi.json", import.meta.url);
const gomtm = new URL(process.env.GOMTM_ORIGIN ?? "https://beta.yuepa8.com");
const guideNames = [
	"index",
	"first-request",
	"files",
	"credentials",
	"harness-github-webhook",
	"api",
];
const methods = new Set([
	"delete",
	"get",
	"head",
	"options",
	"patch",
	"post",
	"put",
	"trace",
]);
const pathFields = new Set([
	"$ref",
	"summary",
	"description",
	"servers",
	"parameters",
]);
const mime = {
	html: "text/html; charset=utf-8",
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	json: "application/json",
};
const markdown = new MarkdownIt({ html: false });
const escapeHtml = (value) => markdown.utils.escapeHtml(String(value));
const code = (value) => `<code>${escapeHtml(value)}</code>`;
const pre = (value) => `<pre>${code(value)}</pre>`;
const details = (label, body) =>
	`<details><summary>${escapeHtml(label)}</summary>${body}</details>`;

if (
	!["http:", "https:"].includes(gomtm.protocol) ||
	gomtm.href !== `${gomtm.origin}/`
) {
	throw new Error("GOMTM_ORIGIN must be an HTTP or HTTPS origin");
}

function link(href, label) {
	return `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}

function list(items) {
	return `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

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
						/<Callout title="([^"]+)">\s*([\s\S]*?)\s*<\/Callout>/g,
						(_, label, text) =>
							`> **${label}**\n>\n> ${text.replaceAll("\n", "\n> ")}`,
					)
					.replace(
						/<SiteLink href="([^"]+)"(?: download="[^"]+")?>([^<]+)<\/SiteLink>/g,
						(_, target, label) => {
							if (target === "/openapi.json")
								return "[下载与本文档匹配的 OpenAPI 3.1 契约](/openapi.json)";
							return `[${label}](${new URL(target, gomtm).href})`;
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
			const docsHref = `/docs${target}`;
			targets.push(docsHref);
			child.attrSet("href", docsHref);
			if (target === "/openapi.json")
				child.attrSet("download", "gomtmui-openapi.json");
		}
	}
	return {
		href,
		title,
		description,
		terms: `${title} ${description} ${text}`,
		targets,
		html: markdown.renderer.render(tokens, markdown.options, {}),
	};
}

function operationRows(spec) {
	if (!isRecord(spec.paths) || !/^3\.1\./.test(spec.openapi))
		throw new Error("expected OpenAPI 3.1 with paths");
	const pages = [];
	const ids = new Set();
	const resolve = (value) => {
		if (!value?.$ref?.startsWith("#/")) return value;
		let target = spec;
		for (const part of value.$ref.slice(2).split("/")) {
			const key = decodeURIComponent(part)
				.replaceAll("~1", "/")
				.replaceAll("~0", "~");
			if (!target || !Object.hasOwn(target, key))
				throw new Error(`unknown OpenAPI reference ${value.$ref}`);
			target = target[key];
		}
		return target;
	};
	for (const [requestPath, item] of Object.entries(spec.paths)) {
		const pathItem = resolve(item);
		if (!requestPath.startsWith("/") || !isRecord(pathItem))
			throw new Error(`invalid OpenAPI path item ${requestPath}`);
		for (const [verb, entry] of Object.entries(pathItem)) {
			if (pathFields.has(verb) || verb.startsWith("x-")) continue;
			const method = verb.toUpperCase();
			const label = `${method} ${requestPath}`;
			if (!methods.has(verb) || !isRecord(entry))
				throw new Error(`invalid OpenAPI operation ${label}`);
			const { operationId, summary, description = "", tags = [] } = entry;
			if (
				typeof operationId !== "string" ||
				!/^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/.test(operationId)
			)
				throw new Error(`invalid operationId at ${label}`);
			if (ids.has(operationId))
				throw new Error(`duplicate operationId ${operationId} at ${label}`);
			ids.add(operationId);
			const title =
				summary && summary !== operationId
					? `${operationId} · ${summary}`
					: operationId;
			const href = `/docs/api/${operationId}`;
			const html = renderOperation({
				entry,
				pathItem,
				spec,
				resolve,
				method,
				requestPath,
			});
			pages.push({
				href,
				title,
				description: label,
				terms: `${operationId} ${label} ${summary ?? ""} ${description} ${tags.join(" ")}`,
				tags,
				html,
			});
		}
	}
	if (!pages.length) throw new Error("OpenAPI input has no operations");
	return pages;
}

function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function renderOperation({
	entry,
	pathItem,
	spec,
	resolve,
	method,
	requestPath,
}) {
	const showSchema = (schema) =>
		schema === undefined
			? ""
			: details("Schema", pre(JSON.stringify(resolve(schema), null, 2)));
	const showExamples = (item) =>
		[
			item.example,
			...Object.values(item.examples ?? {}).map(
				(example) => resolve(example).value,
			),
		]
			.filter((example) => example !== undefined)
			.map((example) => details("示例", pre(JSON.stringify(example, null, 2))))
			.join("");
	const content = (value) =>
		Object.entries(value ?? {})
			.map(
				([type, media]) =>
					`${code(type)}${showSchema(media.schema)}${showExamples(media)}`,
			)
			.join("");
	const security = entry.security ?? spec.security ?? [];
	const authorization = list(
		(security.length ? security : [{}]).map((requirement) => {
			const schemes = Object.entries(requirement).map(
				([name, scopes]) =>
					`${code(name)}${scopes.length ? ` (${scopes.map(code).join(", ")})` : ""}`,
			);
			return schemes.length ? schemes.join(" + ") : "无需授权";
		}),
	);
	const parameters = new Map();
	for (const value of [
		...(pathItem.parameters ?? []),
		...(entry.parameters ?? []),
	]) {
		const parameter = resolve(value);
		parameters.set(`${parameter.in}:${parameter.name}`, parameter);
	}
	const parameterHtml = parameters.size
		? `<h2>请求参数</h2>${list([...parameters.values()].map((parameter) => `${code(parameter.name)} · ${escapeHtml(parameter.in)}${parameter.required ? " · 必填" : ""}${parameter.description ? `<p>${escapeHtml(parameter.description)}</p>` : ""}${showSchema(parameter.schema)}${showExamples(parameter)}`))}`
		: "";
	const body = resolve(entry.requestBody);
	const request = body
		? `<h2>请求主体</h2>${body.description ? `<p>${escapeHtml(body.description)}</p>` : ""}${body.required ? "<p>必填</p>" : ""}${content(body.content)}`
		: "";
	const url = new URL(
		requestPath,
		new URL(
			(entry.servers ?? pathItem.servers ?? spec.servers)?.[0]?.url ?? "/",
			gomtm,
		),
	);
	let pathname = url.pathname;
	const query = [];
	for (const { in: location, name, required } of parameters.values()) {
		if (location === "path") {
			pathname = pathname.replaceAll(encodeURI(`{${name}}`), () => `<${name}>`);
		}
		if (location === "query" && required) {
			query.push(`${encodeURIComponent(name)}=<${name}>`);
		}
	}
	const search = query.length ? `?${query.join("&")}` : "";
	const href = `${url.origin}${pathname}${search}`;
	const curl = security.some((requirement) =>
		Object.hasOwn(requirement, "personalTokenAuth"),
	)
		? `<h2>示例请求</h2><h3>cURL（个人令牌）</h3>${pre(`curl --request ${method} ${shellQuote(href)} \\\n  --header "Authorization: Bearer \${GOMTM_TOKEN:?}"${curlBody(body)}`)}`
		: "";
	const responses = Object.entries(entry.responses ?? {})
		.map(([status, value]) => {
			const response = resolve(value);
			const headers = Object.entries(response.headers ?? {}).map(
				([name, value]) => {
					const header = resolve(value);
					return `${code(name)}${header.description ? ` ${escapeHtml(header.description)}` : ""}${showSchema(header.schema)}`;
				},
			);
			return `<h3>${code(status)} ${escapeHtml(response.description ?? "")}</h3>${headers.length ? list(headers) : ""}${content(response.content)}`;
		})
		.join("");
	return `${entry.description ? `<p>${escapeHtml(entry.description)}</p>` : ""}<h2>授权</h2>${authorization}${parameterHtml}${request}${curl}<h2>响应主体</h2>${responses}`;
}

function shellQuote(value) {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

function curlBody(body) {
	const media = body?.content?.["application/json"];
	if (!media) {
		return body?.content?.["application/octet-stream"]
			? ` \\\n  --header 'Content-Type: application/octet-stream' \\\n  --data-binary ${shellQuote("@<file>")}`
			: "";
	}
	const example =
		media.example ?? Object.values(media.examples ?? {})[0]?.value;
	return ` \\\n  --header 'Content-Type: application/json' \\\n  --data ${shellQuote(example === undefined ? "<JSON>" : JSON.stringify(example))}`;
}

function apiIndex(operations) {
	const groups = new Map();
	for (const page of operations) {
		for (const tag of page.tags.length ? page.tags : ["其他"]) {
			if (!groups.has(tag)) groups.set(tag, []);
			groups.get(tag).push(page);
		}
	}
	return [...groups]
		.map(
			([tag, rows]) =>
				`<h2>${escapeHtml(tag)}</h2>${list(rows.map((page) => `${link(page.href, page.title)} ${code(page.description)}`))}`,
		)
		.join("");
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
<link rel="stylesheet" href="/docs/site.css">
<script type="module" src="/docs/search.js"></script>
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
const contract = await readFile(input);
const operations = operationRows(JSON.parse(contract.toString("utf8")));
const index = guides.find((page) => page.href === "/docs/api");
index.html += `<p>${link(new URL("/openapi.json", gomtm).href, "查看 GoMTM 当前部署的 OpenAPI 契约")}</p>${apiIndex(operations)}`;
const pages = [...guides, ...operations];
const assets = new Map([
	["/docs/site.css", { file: "site.css", contentType: mime.css }],
	["/docs/search.js", { file: "search.js", contentType: mime.js }],
	["/docs/search.json", { file: "search.json", contentType: mime.json }],
	["/docs/openapi.json", { file: "openapi.json", contentType: mime.json }],
]);
for (const page of pages) {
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
		if (!assets.has(pathname))
			throw new Error(`${page.href} links to missing page ${pathname}`);
	}
}
await rm(dist, { recursive: true, force: true });
await mkdir(site, { recursive: true });
for (const page of pages) {
	const file = new URL(assets.get(page.href).file, site);
	await mkdir(dirname(fileURLToPath(file)), { recursive: true });
	await writeFile(file, renderPage(page, guides));
}
await Promise.all([
	writeFile(new URL("openapi.json", site), contract),
	copyFile(
		new URL("./src/site.css", import.meta.url),
		new URL("site.css", site),
	),
	copyFile(
		new URL("./src/search.js", import.meta.url),
		new URL("search.js", site),
	),
	writeFile(
		new URL("search.json", site),
		JSON.stringify(
			pages.map(({ href, title, description, terms }) => ({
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
console.log(
	`Built ${guides.length} guides and ${operations.length} API operation pages.`,
);
