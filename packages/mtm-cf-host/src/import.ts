import { gunzipSync } from "node:zlib";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";
import type { DshPackageManifest } from "@deepseek-ai/dsh-package-manifest";
import { unpackTar } from "modern-tar";
import satisfies from "semver/functions/satisfies.js";
import { isAlias, isMap, isNode, isScalar, parseDocument, visit } from "yaml";
import { checkClient, checkHost } from "./compiled.ts";
import { peers } from "./peers.ts";
import { validatePlugin, validRowId } from "./plugins.ts";
import type { Manifest } from "./release.ts";

const registry = "https://registry.npmjs.org";
const text = new TextDecoder("utf-8", { fatal: true });

export async function download(url: URL, limit: number): Promise<ArrayBuffer> {
	if (url.protocol !== "https:" || url.username || url.password || url.hash)
		throw new Error("Expected an HTTPS URL");
	const response = await fetch(url, {
		redirect: "manual",
		signal: AbortSignal.timeout(20_000),
	});
	if (
		!response.ok ||
		!response.body ||
		Number(response.headers.get("content-length")) > limit
	) {
		await response.body?.cancel();
		throw new Error(
			`Plugin source unavailable (${response.status}) or larger than ${limit} bytes`,
		);
	}
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.byteLength;
		if (size > limit) throw new Error(`Plugin download exceeds ${limit} bytes`);
		chunks.push(chunk);
	}
	return new Blob(chunks).arrayBuffer();
}

async function archive(name: string, version: string) {
	const url = new URL(`${registry}/${name.replace("/", "%2f")}/${version}`);
	const release = JSON.parse(text.decode(await download(url, 256 * 1024)));
	const tarball = `${registry}/${name}/-/${name.split("/").at(-1)}-${version}.tgz`;
	if (
		release?.name !== name ||
		release.version !== version ||
		release.dist?.tarball !== tarball
	)
		throw new Error("Unexpected npm release or tarball URL");
	const bytes = await download(new URL(tarball), 2_000_000);
	const digest = new Uint8Array(
		await crypto.subtle.digest("SHA-512", bytes),
	).toBase64();
	if (release.dist.integrity !== `sha512-${digest}`)
		throw new Error("npm tarball integrity mismatch");

	const tar = gunzipSync(new Uint8Array(bytes), {
		maxOutputLength: 8 * 1024 * 1024,
	});
	const files = new Map<string, Uint8Array<ArrayBuffer>>();
	const encoder = new TextEncoder();
	for (const { header, data } of await unpackTar(tar, { strict: true })) {
		if (files.size >= 128 || encoder.encode(header.name).length > 1024)
			throw new Error("npm tarball exceeds file or path limit");
		const [root, ...parts] = header.name.split("/");
		const path = parts.join("/");
		if (
			root !== "package" ||
			!path ||
			/[\\\p{Cc}\uFFFD]/u.test(path) ||
			parts.some(
				(part) => !part || [".", "..", "node_modules"].includes(part),
			) ||
			header.type !== "file" ||
			!data ||
			files.has(path)
		)
			throw new Error("Invalid, duplicate or unsupported npm tarball entry");
		files.set(path, data);
	}
	return (path: string, limit: number) => {
		const data = files.get(path.replace(/^\.\//, ""));
		if (!data || data.byteLength > limit)
			throw new Error(`Missing or oversized npm file: ${path}`);
		return data;
	};
}

function fields(
	value: unknown,
	keys?: string[],
): value is Record<string, unknown> {
	return (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		(!keys || Object.keys(value).every((key) => keys.includes(key)))
	);
}

function compatibility(pkg: DshPackageManifest, dsh: string) {
	const { engines = {}, peerDependencies = {} } = pkg;
	if (!fields(engines) || !fields(peerDependencies))
		throw new Error("Invalid npm engines or peerDependencies");
	const matches = (range: string) =>
		typeof range === "string" &&
		range.trim() &&
		satisfies(dsh, range, { includePrerelease: true });
	if (engines.dsh !== undefined && !matches(engines.dsh))
		throw new Error(`Incompatible with DSH ${dsh}: ${engines.dsh}`);
	for (const [peer, range] of Object.entries(peerDependencies)) {
		if (typeof range !== "string")
			throw new Error(`Invalid peer dependency: ${peer}`);
		if (/^@deepseek-ai\/dsh(?:-|$)/.test(peer)) {
			if (
				engines.dsh === undefined &&
				!["workspace:*", "workspace:^", "workspace:~"].includes(range) &&
				!matches(range)
			)
				throw new Error(`Incompatible with DSH ${dsh}: ${peer}@${range}`);
		} else if (!peers.includes(peer) && peer !== "react")
			throw new Error(`Unsupported peer dependency: ${peer}`);
	}
}

export async function npmPlugin(
	spec: string,
	dsh: string,
): Promise<{
	manifest: Omit<Manifest, "host" | "client">;
	host: ArrayBuffer;
	client: ArrayBuffer;
}> {
	const at = spec.lastIndexOf("@");
	if (at < 1) throw new Error("Expected npm name@version");
	const name = spec.slice(0, at);
	const version = spec.slice(at + 1);
	validatePlugin({ name, rowId: name, version }, new Set());
	const file = await archive(name, version);
	const pkg: DshPackageManifest & { exports?: Record<string, unknown> } =
		JSON.parse(text.decode(file("package.json", 16_384)));
	if (pkg?.name !== name || pkg.version !== version)
		throw new Error(`Expected ${spec} in npm archive`);
	const { bundle, client: web } = pkg.dsh ?? {};
	if (!bundle || web?.platform !== "web" || !pkg.exports)
		throw new Error("Expected a DSH bundle and a web client");
	if (bundle.platforms !== undefined)
		throw new Error("Node platform-specific bundles cannot run on workerd");
	if (
		(pkg.description !== undefined && typeof pkg.description !== "string") ||
		!fields(pkg.dsh, ["bundle", "client", "manifestVersion"]) ||
		(pkg.dsh?.manifestVersion !== undefined && pkg.dsh.manifestVersion !== 1) ||
		!fields(bundle, ["patch", "listedByDefault"]) ||
		(bundle.listedByDefault !== undefined && bundle.listedByDefault !== true) ||
		!fields(web, ["platform", "inject", "external", "immediately"]) ||
		!fields(pkg.exports, [".", "./client", "./package.json"]) ||
		(pkg.dependencies !== undefined && !fields(pkg.dependencies, [])) ||
		(pkg.optionalDependencies !== undefined &&
			!fields(pkg.optionalDependencies, [])) ||
		[
			"authority",
			"actions",
			"routes",
			"permissions",
			"capabilities",
			"bundleDependencies",
			"bundledDependencies",
		].some((key) => Object.hasOwn(pkg, key))
	)
		throw new Error(
			"Unsupported DSH platform, dependency, descriptor or permission",
		);
	compatibility(pkg, dsh);

	const patch =
		Array.isArray(bundle.patch) && bundle.patch.length === 1
			? bundle.patch[0]
			: bundle.patch;
	if (typeof patch !== "string") throw new Error("Expected one DSH patch file");
	const document = parseDocument(text.decode(file(patch, 32 * 1024)), {
		resolveKnownTags: false,
	});
	if (document.errors.length || document.warnings.length)
		throw new Error(`Invalid YAML: ${patch}`);
	visit(document, (_, node, parents) => {
		if (
			parents.length > 12 ||
			isAlias(node) ||
			(isNode(node) && (node.tag || node.anchor))
		)
			throw new Error("Expected a static plugin insert");
		if (
			isMap(node) &&
			node.items.some(
				({ key }) =>
					!isScalar(key) ||
					typeof key.value !== "string" ||
					["__jsExpr", "__proto__", "prototype", "constructor", "<<"].includes(
						key.value,
					),
			)
		)
			throw new Error("Invalid plugin configuration key");
	});
	const patches = document.toJS();
	if (!Array.isArray(patches))
		throw new Error(`Expected a patch list in ${patch}`);
	const rows = patches[0]?.insert;
	const row: Partial<EntryOptions> | undefined = rows?.[0];
	if (
		patches.length !== 1 ||
		!fields(patches[0], ["insert"]) ||
		!Array.isArray(rows) ||
		rows.length !== 1 ||
		row?.name !== name ||
		!fields(row, ["name", "id", "config", "disabled"]) ||
		(row.id !== undefined && !validRowId(row.id)) ||
		(row.disabled !== undefined && row.disabled !== false)
	)
		throw new Error(`Expected one enabled ${name} insert`);

	const entry = (target: unknown) => {
		if (
			typeof target !== "string" ||
			!target.startsWith("./") ||
			!/\.m?js$/.test(target)
		)
			throw new Error(
				"Expected a compiled JavaScript export inside the package",
			);
		return file(target, 1024 * 1024);
	};
	const root = pkg.exports["."];
	const browser = pkg.exports["./client"];
	const host = entry(
		fields(root)
			? Object.entries(root).find(
					([key]) => key === "import" || key === "default",
				)?.[1]
			: root,
	);
	const client = entry(fields(browser) ? browser.default : browser);
	const { inject, external, immediately = false } = web;
	const manifest = {
		name,
		rowId: row.id ?? name,
		version,
		description: pkg.description,
		dsh,
		actions: [],
		inject,
		external,
		immediately,
		settings: row.config,
	};
	checkHost(text.decode(host));
	checkClient(text.decode(client), manifest);
	return { manifest, host: host.buffer, client: client.buffer };
}
