import { hash } from "node:crypto";
import { glob, readFile } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Context } from "@deepseek-ai/cordis";
import { type EntryOptions, Loader } from "@deepseek-ai/cordis-plugin-loader";
import {
	bootInjections,
	ClientModuleRegistry,
} from "@deepseek-ai/dsh-client-modules";
import { renderIndexInjections } from "@deepseek-ai/dsh-host-webserver";
import { hostRequire, hostRoot } from "./profile.ts";

const dist = dirname(
	hostRequire.resolve("@deepseek-ai/dsh-web-frontend/dist/index.html"),
);

function revision(data: string | Uint8Array) {
	return hash("sha256", data).slice(0, 24);
}

async function browserModules(modules: ClientModuleRegistry, count: number) {
	const graph = modules.graphFor({ kind: "guest" });
	if (graph.entries.length !== count)
		throw new Error("Incomplete DSH browser profile");
	const bundles = [...graph.entries, ...graph.batches].map(async (row) => {
		const response = await modules.fetchBundle(
			new Request(new URL(row.url, "https://dsh.invalid/")),
		);
		if (!response.ok) throw new Error(`Missing DSH bundle: ${row.url}`);
		const bytes = Buffer.from(
			(await response.text()).replace(/\/\/# sourceMappingURL=.*\n?$/u, ""),
		);
		row.rev = revision(bytes);
		const path = `plugins/${row.rev}.js`;
		row.url =
			"id" in row ? `plugins/??${row.id}/client.js&rev=${row.rev}` : path;
		return [`/${path}`, bytes] as const;
	});
	const files = new Map<string, Uint8Array>(await Promise.all(bundles));
	for (const { id } of graph.entries) {
		const entry = modules.clientPath(id);
		if (!entry) throw new Error(`Missing DSH client: ${id}`);
		const cwd = dirname(entry);
		const exclude = [
			basename(entry),
			"client.node.js",
			"client.node.*.js",
			"**/*.map",
		];
		for await (const file of glob(["client.*.js", "assets/**/*.*"], {
			cwd,
			exclude,
		})) {
			const path = file.split(sep).map(encodeURIComponent).join("/");
			files.set(`/plugins/${id}/${path}`, await readFile(join(cwd, file)));
		}
	}
	graph.rev = revision(
		JSON.stringify({ entries: graph.entries, batches: graph.batches }),
	);
	return { files, graph };
}

export async function buildBrowser(rows: EntryOptions[]) {
	const ctx = new Context();
	try {
		await ctx.plugin(Loader, {
			baseUrl: pathToFileURL(join(hostRoot, "package.json")).href,
		});
		await ctx.loader.root.update(rows);
		await ctx.plugin(ClientModuleRegistry);
		const [{ files, graph }, html, client] = await Promise.all([
			browserModules(ctx.clientModules, rows.length),
			readFile(join(dist, "index.html"), "utf8"),
			readFile(join(hostRoot, "src/browser-client.js"), "utf8"),
		]);
		for await (const file of glob("**/*.*", {
			cwd: dist,
			exclude: ["index.html", "**/*.map"],
		})) {
			files.set(
				`/${file.replaceAll(sep, "/")}`,
				await readFile(join(dist, file)),
			);
		}
		const template = renderIndexInjections(html, [
			...bootInjections(graph).filter(
				(row) => row.kind !== "global" || row.name !== "__DSH_BOOT__",
			),
			{ kind: "script", placement: "head", text: client },
		]);
		return { files, graph, template };
	} finally {
		await ctx.fiber.dispose();
	}
}
