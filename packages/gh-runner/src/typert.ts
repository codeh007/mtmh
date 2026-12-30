import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {
	RemoteResult,
	RemoteStreamHandle,
	TypertRemoteCodecSpec,
	TypertRemoteMethod,
} from "@deepseek-ai/dsh-typert-protocol";
import { createTypertRemoteInfo } from "@deepseek-ai/dsh-typert-protocol/remote-info";
import { z } from "zod";
import type { RunnerConfig, Snapshot } from "./types.js";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteMap {
		"ghRunners/watch": TypertRemoteMethod<
			Record<string, never>,
			Snapshot,
			"stream"
		>;
		"ghRunners/check": TypertRemoteMethod<{ repository: string }, string>;
		"ghRunners/save": TypertRemoteMethod<
			{ patch: Partial<RunnerConfig>; revision: number },
			Snapshot
		>;
	}
	interface TypertRemoteNamespaceMap {
		ghRunners: {
			watch(signal: AbortSignal): RemoteStreamHandle<Snapshot, never>;
			check(
				repository: string,
				signal?: AbortSignal,
			): Promise<RemoteResult<string>>;
			save(
				patch: Partial<RunnerConfig>,
				revision: number,
			): Promise<RemoteResult<Snapshot>>;
		};
	}
}

const config = z.strictObject({
	repository: z.string(),
	enabled: z.boolean(),
	concurrency: z.number(),
	labels: z.string(),
	groupId: z.number(),
	agentAccess: z.enum(["off", "read", "manage"]),
	agentLimit: z.number(),
}) satisfies z.ZodType<RunnerConfig>;

function codec(symbol: string, schema: z.ZodType): TypertRemoteCodecSpec {
	return {
		mode: "strict",
		typeSymbol: `@mtmh/gh-runner#${symbol}`,
		create: () => schema,
	};
}

function input(name: string, schema: z.ZodType) {
	const value = codec(name, schema);
	return { name, source: "json" as const, codec: value, strictCodec: value };
}

const snapshot = codec(
	"Snapshot",
	z.strictObject({
		config,
		revision: z.int(),
		lastSync: z.number().nullable(),
		error: z.string().optional(),
		slots: z.array(
			z.strictObject({
				index: z.int(),
				name: z.string(),
				runnerId: z.int().optional(),
				status: z.enum(["starting", "idle", "busy", "offline", "unknown"]),
				draining: z.boolean(),
				jobUrl: z.string().optional(),
			}),
		),
	}) satisfies z.ZodType<Snapshot>,
);

const direct = {
	service: "ghRunners",
	invocation: { kind: "direct" },
} as const;
const contribution = createTypertRemoteInfo(
	{
		package: "@mtmh/gh-runner",
		methods: {
			"ghRunners/watch": {
				...direct,
				mode: "stream",
				cancellation: { parameter: "signal" },
				parameters: [],
				result: snapshot,
			},
			"ghRunners/check": {
				...direct,
				cancellation: { parameter: "signal" },
				parameters: [input("repository", z.string())],
				result: codec("summary", z.string()),
			},
			"ghRunners/save": {
				...direct,
				parameters: [
					input("patch", config.partial()),
					input("revision", z.int()),
				],
				result: snapshot,
			},
		},
	},
	z,
);

export const TYPERT = {
	package: contribution.package,
	face: "host",
	schemas: [],
	model: { services: [], events: [], objects: [] },
	invocations: contribution.descriptors,
};

export function mountRemote(ctx: Context) {
	return ctx.remote.$mount(contribution);
}
