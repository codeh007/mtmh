import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { relative, resolve, sep } from "node:path";
import { build, type Plugin } from "esbuild";
import { peers } from "../../packages/mtm-cf-host/src/peers.ts";
import { hostRoot, hostRequire as require } from "./profile.ts";

const root = resolve(hostRoot, "src");

function adapt(
	name: string,
	changes: [string | RegExp, string][],
	prefix = "",
) {
	const path = require.resolve(name);
	const { version } = require(`${name}/package.json`);
	const expected =
		name === "@deepseek-ai/cordis-plugin-loader" ? "1.2.1" : "0.3.0-rc.4";
	if (version !== expected)
		throw new Error(
			`Review the ${name}@${version} adapter (expected ${expected})`,
		);
	let contents = readFileSync(path, "utf8");
	for (const [from, to] of changes) {
		if (contents.split(from).length !== 2)
			throw new Error(`Review the ${name} adapter: ${from}`);
		contents = contents.replace(from, to);
	}
	return [path, { contents: prefix + contents }] as const;
}

const cloud = (composition: string): Plugin => ({
	name: "workerd",
	setup(b) {
		b.onResolve({ filter: /^\.\/composition\.js$/ }, ({ importer }) =>
			importer === resolve(root, "boot.ts")
				? { path: "composition", namespace: "static" }
				: undefined,
		);
		b.onLoad({ filter: /^composition$/, namespace: "static" }, () => ({
			contents: composition,
			resolveDir: root,
		}));
		b.onResolve({ filter: /^@earendil-works\/pi-ai\/providers\/all$/ }, () => ({
			path: "catalog",
			namespace: "static",
		}));
		b.onLoad({ filter: /^catalog$/, namespace: "static" }, () => ({
			resolveDir: root,
			contents: `export { createModels as builtinModels } from "@earendil-works/pi-ai/models";
        export const builtinProviders = () => [], getBuiltinModels = builtinProviders, getAllBuiltinModels = builtinProviders;`,
		}));
		b.onResolve({ filter: /^@deepseek-ai\/dsh-app-boot$/ }, ({ importer }) =>
			importer === require.resolve("@deepseek-ai/dsh-agent-preset-registry")
				? { path: resolve(root, "profile.ts") }
				: undefined,
		);
		const adapters = new Map([
			adapt("@deepseek-ai/dsh-llm-pi-ai", [
				["let directoryFacts;", "let directoryFacts = [];"],
			]),
			adapt("@deepseek-ai/cordis-plugin-loader", [
				[
					'new Function("ctx", "expr", `\n  with (ctx) {\n    return eval(expr)\n  }\n`)',
					'() => { throw new Error("Cloud profiles require static values"); }',
				],
			]),
			adapt(
				"@deepseek-ai/dsh-api-gateway",
				[
					[
						'answers: peer.principal.kind === "owner"',
						'answers: peer.interactions === "answer"',
					],
					[
						"if (!client.answers) {",
						'if (client.principal.kind !== "owner") {',
					],
					[
						"deliverRemoteEvent(pending, client) {",
						"$& if (!canAnswerQuestion(this.ctx.remoteAccess, client, pending.frame)) return;",
					],
					[
						'if (peer.principal.kind !== "owner") throw new TypertGatewayError("gateway/invocation-unavailable", endpoint, "only owner Peers answer forwarded Remote events");',
						"",
					],
					[
						"this.receiveRemoteEventResult(client, result);",
						`if (!canAnswerQuestion(this.ctx.remoteAccess, client, client.deliveries.get(result.eventId)?.frame))
            throw new TypertGatewayError("gateway/interactions-forbidden", endpoint, "Question is not available to this Peer");
          $&`,
					],
				],
				`import { canAnswerQuestion } from ${JSON.stringify(resolve(root, "mux.ts"))};\n`,
			),
			adapt("@deepseek-ai/dsh-client-connection", [
				[
					/const fetchHandler = rpcFetchHandler\(channel, handler\);[\s\S]*?`client-connection: \$\{channel\} rpc channel`\);/,
					"return this.registerChannel(owner, channel, () => true, handler);",
				],
				[
					`if (channel !== "/api") throw new Error(\`connection: invalid shared RPC channel \${JSON.stringify(channel)}\`);`,
					"$& return this.registerChannel(owner, channel, matches, handler); } registerChannel(owner, channel, matches, handler) {",
				],
			]),
		]);
		b.onLoad({ filter: /\.[cm]?js$/, namespace: "file" }, ({ path }) =>
			adapters.get(path),
		);
		b.onEnd(({ metafile }) => {
			for (const path of adapters.keys()) {
				if (
					metafile &&
					!Object.hasOwn(
						metafile.inputs,
						relative(root, path).replaceAll(sep, "/"),
					)
				)
					throw new Error(`Unused Host adapter: ${path}`);
			}
		});
		b.onResolve({ filter: /^node:module$/ }, ({ importer }) =>
			importer === require.resolve("@deepseek-ai/dsh-llm")
				? { path: "llm-version", namespace: "static" }
				: undefined,
		);
		b.onLoad({ filter: /^llm-version$/, namespace: "static" }, () => ({
			resolveDir: root,
			contents: `import { version } from "@deepseek-ai/dsh-llm/package.json";
        export const createRequire = () => path => {
          if (path !== "../package.json") throw new Error("Unknown LLM module");
          return { version };
        };`,
		}));
		const files = [
			require.resolve("@deepseek-ai/dsh-workspace"),
			require.resolve("@deepseek-ai/dsh-api-session-controller"),
		];
		b.onResolve({ filter: /^node:fs\/promises$/ }, ({ importer }) =>
			files.includes(importer)
				? { path: resolve(root, "files.ts") }
				: undefined,
		);
		b.onResolve({ filter: /^ws$/ }, () => ({
			path: "ws",
			namespace: "static",
		}));
		b.onLoad({ filter: /^ws$/, namespace: "static" }, () => ({
			contents: `export default class WebSocket { constructor() { throw new Error("Use the Site WebSocket carrier"); } }
        export { WebSocket as WebSocketServer };`,
		}));
		b.onResolve(
			{ filter: new RegExp(`^(node:)?(${builtinModules.join("|")})$`) },
			({ path, kind }) => {
				const specifier = path.startsWith("node:") ? path : `node:${path}`;
				return kind === "require-call"
					? { path: specifier, namespace: "builtin" }
					: { path: specifier, external: true };
			},
		);
		b.onLoad({ filter: /.*/, namespace: "builtin" }, ({ path }) => ({
			contents: `export * from "${path}"; export { default } from "${path}";`,
		}));
	},
});

export async function buildHost(composition: string) {
	const { outputFiles, metafile } = await build({
		absWorkingDir: root,
		entryPoints: {
			runtime: "entry.ts",
			harness: "harness.ts",
			...Object.fromEntries(peers.map((name, i) => [`peer${i}`, name])),
		},
		bundle: true,
		splitting: true,
		format: "esm",
		platform: "neutral",
		minifyWhitespace: true,
		supported: { decorators: false },
		mainFields: ["main", "module"],
		conditions: ["workerd", "worker", "import", "default"],
		external: ["cloudflare:*", "./distribution.js", "./extensions.js"],
		plugins: [cloud(composition)],
		outdir: "modules",
		write: false,
		metafile: true,
	});
	const modules: Record<string, string> = Object.fromEntries(
		outputFiles.map(({ path, text }) => [
			relative(resolve(root, "modules"), path),
			text,
		]),
	);
	for (const [i, name] of peers.entries()) {
		const key = `peer${i}.js`;
		const fallback = metafile.outputs[`modules/${key}`].exports.includes(
			"default",
		)
			? `export { default } from "../${key}";`
			: "";
		modules[name] = `export * from "../${key}";${fallback}`;
	}
	return modules;
}
