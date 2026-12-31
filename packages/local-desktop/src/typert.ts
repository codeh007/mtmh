import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {
	RemoteResult,
	RemoteStreamHandle,
	TypertRemoteMethod,
} from "@deepseek-ai/dsh-typert-protocol";
import { createTypertRemoteInfo } from "@deepseek-ai/dsh-typert-protocol/remote-info";
import { z } from "zod";
import { type Snapshot, sizes } from "./types.js";

const control = z.enum(["agent", "user"]);

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteMap {
		"localDesktop/watch": TypertRemoteMethod<
			Record<string, never>,
			Snapshot,
			"stream"
		>;
		"localDesktop/start": TypertRemoteMethod<{ size: string }, Snapshot>;
		"localDesktop/stop": TypertRemoteMethod<{ generation: string }, Snapshot>;
		"localDesktop/control": TypertRemoteMethod<
			Pick<Snapshot, "generation" | "revision" | "control">,
			Snapshot
		>;
	}
	interface TypertRemoteNamespaceMap {
		localDesktop: {
			watch(signal: AbortSignal): RemoteStreamHandle<Snapshot, never>;
			start(size: string): Promise<RemoteResult<Snapshot>>;
			stop(generation: string): Promise<RemoteResult<Snapshot>>;
			control(
				generation: string,
				revision: string,
				control: Snapshot["control"],
			): Promise<RemoteResult<Snapshot>>;
		};
	}
}

function codec(name: string, schema: z.ZodType) {
	return {
		mode: "strict" as const,
		typeSymbol: `@mtmh/local-desktop#${name}`,
		create: () => schema,
	};
}

function input(name: string, schema: z.ZodType) {
	const value = codec(name, schema);
	return { name, source: "json" as const, codec: value, strictCodec: value };
}

const direct = {
	service: "localDesktop",
	invocation: { kind: "direct" },
	result: codec(
		"Snapshot",
		z.strictObject({
			state: z.enum([
				"unavailable",
				"stopped",
				"starting",
				"ready",
				"stopping",
				"failed",
			]),
			generation: z.string(),
			revision: z.string(),
			control,
			assigned: z.boolean(),
			switching: z.boolean(),
			sessionId: z.string().optional(),
			size: z.string(),
			connected: z.boolean(),
			error: z.string().optional(),
		}) satisfies z.ZodType<Snapshot>,
	),
} as const;

const contribution = createTypertRemoteInfo(
	{
		package: "@mtmh/local-desktop",
		methods: {
			"localDesktop/watch": {
				...direct,
				mode: "stream",
				cancellation: { parameter: "signal" },
				parameters: [],
			},
			"localDesktop/start": {
				...direct,
				parameters: [input("size", z.enum(sizes))],
			},
			"localDesktop/stop": {
				...direct,
				parameters: [input("generation", z.uuid())],
			},
			"localDesktop/control": {
				...direct,
				parameters: [
					input("generation", z.uuid()),
					input("revision", z.string()),
					input("control", control),
				],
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
