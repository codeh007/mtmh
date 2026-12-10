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
const operationIdPattern = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;
let contractPromise;

function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function operationRows(spec) {
	if (!isRecord(spec) || !isRecord(spec.paths) || !/^3\.1\./.test(spec.openapi))
		throw new Error("契约不是 OpenAPI 3.1 文档");
	const rows = new Map();
	const tagOrder = Array.isArray(spec.tags)
		? spec.tags
				.filter((tag) => isRecord(tag) && typeof tag.name === "string")
				.map((tag) => tag.name)
		: [];
	const resolve = (value) => {
		if (!value?.$ref?.startsWith("#/")) return value;
		let target = spec;
		for (const part of value.$ref.slice(2).split("/")) {
			const key = decodeURIComponent(part)
				.replaceAll("~1", "/")
				.replaceAll("~0", "~");
			if (!target || !Object.hasOwn(target, key))
				throw new Error(`契约引用不存在：${value.$ref}`);
			target = target[key];
		}
		return target;
	};
	for (const [requestPath, rawPathItem] of Object.entries(spec.paths)) {
		const pathItem = resolve(rawPathItem);
		if (!requestPath.startsWith("/") || !isRecord(pathItem))
			throw new Error(`契约路径无效：${requestPath}`);
		for (const [verb, rawEntry] of Object.entries(pathItem)) {
			if (pathFields.has(verb) || verb.startsWith("x-")) continue;
			if (!methods.has(verb) || !isRecord(rawEntry))
				throw new Error(`契约操作无效：${verb.toUpperCase()} ${requestPath}`);
			const entry = resolve(rawEntry);
			const operationId = entry?.operationId;
			if (
				typeof operationId !== "string" ||
				!operationIdPattern.test(operationId)
			)
				throw new Error(
					`契约 operationId 无效：${verb.toUpperCase()} ${requestPath}`,
				);
			if (rows.has(operationId))
				throw new Error(`契约 operationId 重复：${operationId}`);
			const summary = typeof entry.summary === "string" ? entry.summary : "";
			const description =
				typeof entry.description === "string" ? entry.description : "";
			const tags = Array.isArray(entry.tags)
				? entry.tags.filter((tag) => typeof tag === "string")
				: [];
			rows.set(operationId, {
				operationId,
				method: verb.toUpperCase(),
				requestPath,
				entry,
				pathItem,
				spec,
				resolve,
				tags,
				summary,
				description,
				title:
					summary && summary !== operationId
						? `${operationId} · ${summary}`
						: operationId,
			});
		}
	}
	if (rows.size === 0) throw new Error("契约没有可用操作");
	return { rows, tagOrder };
}

function loadContract() {
	if (contractPromise) return contractPromise;
	const request = fetch("/openapi.json", {
		cache: "no-store",
		credentials: "same-origin",
		redirect: "error",
	}).then(async (response) => {
		if (!response.ok) throw new Error(`OpenAPI 契约返回 ${response.status}`);
		const contentType = response.headers
			.get("content-type")
			?.split(";", 1)[0]
			.trim()
			.toLowerCase();
		if (contentType !== "application/json")
			throw new Error("OpenAPI 契约不是 JSON");
		const location = new URL(response.url, window.location.href);
		if (
			location.origin !== window.location.origin ||
			location.pathname !== "/openapi.json"
		)
			throw new Error("OpenAPI 契约地址不是同源路径");
		const contract = await response.json();
		return operationRows(contract);
	});
	const guarded = request.catch((error) => {
		if (contractPromise === guarded) contractPromise = undefined;
		throw error;
	});
	contractPromise = guarded;
	return guarded;
}

function element(name, text) {
	const node = document.createElement(name);
	if (text !== undefined) node.textContent = String(text);
	return node;
}

function appendCode(parent, value) {
	parent.append(element("code", value));
}

function appendHeading(parent, level, text) {
	parent.append(element(`h${level}`, text));
}

function appendList(parent, items) {
	const list = element("ul");
	for (const fill of items) {
		const item = element("li");
		fill(item);
		list.append(item);
	}
	parent.append(list);
}

function appendDetails(parent, label, fill) {
	const details = element("details");
	const summary = element("summary", label);
	const body = document.createDocumentFragment();
	fill(body);
	details.append(summary, body);
	parent.append(details);
}

function appendPre(parent, value) {
	const pre = element("pre");
	appendCode(pre, value);
	parent.append(pre);
}

function appendSchema(parent, resolve, schema) {
	if (schema === undefined) return;
	appendDetails(parent, "Schema", (body) =>
		appendPre(body, JSON.stringify(resolve(schema), null, 2)),
	);
}

function appendExamples(parent, resolve, item) {
	const examples = [
		item.example,
		...Object.values(item.examples ?? {}).map(
			(example) => resolve(example)?.value,
		),
	];
	for (const example of examples) {
		if (example === undefined) continue;
		appendDetails(parent, "示例", (body) =>
			appendPre(body, JSON.stringify(example, null, 2)),
		);
	}
}

function appendContent(parent, resolve, value) {
	for (const [type, media] of Object.entries(value ?? {})) {
		appendCode(parent, type);
		appendSchema(parent, resolve, media.schema);
		appendExamples(parent, resolve, media);
	}
}

function renderOperation(row) {
	const fragment = document.createDocumentFragment();
	const { entry, pathItem, spec, resolve, method, requestPath } = row;
	const security = Array.isArray(entry.security)
		? entry.security
		: Array.isArray(spec.security)
			? spec.security
			: [];
	appendHeading(fragment, 2, "授权");
	appendList(
		fragment,
		(security.length ? security : [{}]).map((requirement) => (item) => {
			const schemes = Object.entries(requirement);
			schemes.forEach(([name, scopes], index) => {
				if (index > 0) item.append(document.createTextNode(" + "));
				appendCode(item, name);
				if (scopes.length)
					item.append(document.createTextNode(` (${scopes.join(", ")})`));
			});
			if (!schemes.length) item.textContent = "无需授权";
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
	if (parameters.size) {
		appendHeading(fragment, 2, "请求参数");
		appendList(
			fragment,
			[...parameters.values()].map((parameter) => (item) => {
				appendCode(item, parameter.name);
				item.append(
					document.createTextNode(
						` · ${parameter.in}${parameter.required ? " · 必填" : ""}`,
					),
				);
				if (parameter.description)
					item.append(element("p", parameter.description));
				appendSchema(item, resolve, parameter.schema);
				appendExamples(item, resolve, parameter);
			}),
		);
	}
	const body = resolve(entry.requestBody);
	if (body) {
		appendHeading(fragment, 2, "请求主体");
		if (body.description) fragment.append(element("p", body.description));
		if (body.required) fragment.append(element("p", "必填"));
		appendContent(fragment, resolve, body.content);
	}
	const servers = entry.servers ?? pathItem.servers ?? spec.servers;
	const server =
		Array.isArray(servers) && isRecord(servers[0]) ? servers[0] : undefined;
	const serverUrl = new URL(
		typeof server?.url === "string" ? server.url : "/",
		window.location.origin,
	);
	const basePath = serverUrl.pathname.endsWith("/")
		? serverUrl.pathname
		: `${serverUrl.pathname}/`;
	const url = new URL(
		`${basePath}${requestPath.replace(/^\/+/, "")}`,
		window.location.origin,
	);
	let pathname = url.pathname;
	const query = [];
	for (const { in: location, name, required } of parameters.values()) {
		if (location === "path")
			pathname = pathname.replaceAll(encodeURI(`{${name}}`), `<${name}>`);
		if (location === "query" && required)
			query.push(`${encodeURIComponent(name)}=<${name}>`);
	}
	const href = `${url.origin}${pathname}${query.length ? `?${query.join("&")}` : ""}`;
	if (
		security.some((requirement) =>
			Object.hasOwn(requirement, "personalTokenAuth"),
		)
	) {
		appendHeading(fragment, 2, "示例请求");
		appendHeading(fragment, 3, "cURL（个人令牌）");
		appendPre(
			fragment,
			`curl --request ${method} ${shellQuote(href)} \\\n  --header "Authorization: Bearer \${GOMTM_TOKEN:?}"${curlBody(body)}`,
		);
	}
	appendHeading(fragment, 2, "响应主体");
	for (const [status, value] of Object.entries(entry.responses ?? {})) {
		const response = resolve(value);
		const heading = element("h3");
		appendCode(heading, status);
		heading.append(document.createTextNode(` ${response.description ?? ""}`));
		fragment.append(heading);
		const headers = Object.entries(response.headers ?? {});
		if (headers.length) {
			appendList(
				fragment,
				headers.map(([name, value]) => (item) => {
					const header = resolve(value);
					appendCode(item, name);
					if (header.description)
						item.append(document.createTextNode(` ${header.description}`));
					appendSchema(item, resolve, header.schema);
				}),
			);
		}
		appendContent(fragment, resolve, response.content);
	}
	if (entry.description) fragment.prepend(element("p", entry.description));
	return fragment;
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

function renderIndex(contract) {
	const fragment = document.createDocumentFragment();
	const groups = new Map();
	for (const row of contract.rows.values()) {
		for (const tag of row.tags.length ? row.tags : ["其他"]) {
			if (!groups.has(tag)) groups.set(tag, []);
			groups.get(tag).push(row);
		}
	}
	const orderedGroups = [
		...contract.tagOrder.filter((tag) => groups.has(tag)),
		...groups.keys().filter((tag) => !contract.tagOrder.includes(tag)),
	];
	for (const tag of orderedGroups) {
		const group = groups.get(tag);
		appendHeading(fragment, 2, tag);
		appendList(
			fragment,
			group.map((row) => (item) => {
				const anchor = element("a", row.title);
				anchor.href = `/docs/api/${encodeURIComponent(row.operationId)}`;
				item.append(anchor, document.createTextNode(" "));
				appendCode(item, `${row.method} ${row.requestPath}`);
			}),
		);
	}
	return fragment;
}

function searchEntries(contract) {
	return [...contract.rows.values()].map((row) => ({
		href: `/docs/api/${encodeURIComponent(row.operationId)}`,
		title: row.title,
		description: `${row.method} ${row.requestPath}`,
		terms: `${row.operationId} ${row.method} ${row.requestPath} ${row.summary} ${row.description} ${row.tags.join(" ")}`,
	}));
}

async function renderMount(mount, render) {
	mount.replaceChildren(element("p", "正在加载 OpenAPI 契约…"));
	try {
		mount.replaceChildren(render(await loadContract()));
	} catch (error) {
		const message = element(
			"p",
			`OpenAPI 契约不可用。${error instanceof Error ? error.message : String(error)}`,
		);
		message.setAttribute("role", "alert");
		mount.replaceChildren(message);
	}
}

function installApiMount(main, index) {
	const heading = element("h1", index ? "API 参考" : "API 操作");
	const description = element(
		"p",
		index ? "按任务查找操作，核对授权、请求和响应，或下载契约生成客户端。" : "",
	);
	const mount = element("div");
	mount.setAttribute(index ? "data-api-index" : "data-api-operation", "");
	main.replaceChildren(heading, description, mount);
	return mount;
}

globalThis.__docsSearchExtra = () => loadContract().then(searchEntries);
const apiPath = location.pathname.replace(/\/+$/, "") || "/";
if (apiPath === "/docs/api" || apiPath.startsWith("/docs/api/")) {
	const main = document.querySelector("main.content");
	const existingIndex = main?.querySelector("[data-api-index]");
	const existingOperation = main?.querySelector("[data-api-operation]");
	const indexMount =
		existingIndex ??
		(main && !existingOperation
			? installApiMount(main, apiPath === "/docs/api")
			: null);
	const operationMount =
		existingOperation ??
		(main && !existingIndex ? installApiMount(main, false) : null);
	if (indexMount) void renderMount(indexMount, renderIndex);
	if (operationMount) {
		const rawOperationId = location.pathname
			.slice("/docs/api/".length)
			.replace(/\/$/, "");
		let operationId = "";
		try {
			operationId = decodeURIComponent(rawOperationId);
		} catch {
			operationId = rawOperationId;
		}
		void renderMount(operationMount, (contract) => {
			const row = contract.rows.get(operationId);
			const mainElement = operationMount.closest("main");
			const heading = mainElement?.querySelector("h1");
			const description = mainElement?.querySelector(":scope > p");
			if (!row) {
				if (heading) heading.textContent = operationId;
				if (description) description.textContent = "该操作当前未提供";
				return element("p", "该操作当前未提供。");
			}
			if (heading) heading.textContent = `${row.method} ${row.requestPath}`;
			if (description) description.textContent = row.title;
			document.title = `${row.title} · GoMTM`;
			return renderOperation(row);
		});
	}
}
