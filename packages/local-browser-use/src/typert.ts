import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-gateway/client";
import type {
	RemoteStreamHandle,
	TypertRemoteMethod,
} from "@deepseek-ai/dsh-typert-protocol";
import { createTypertRemoteInfo } from "@deepseek-ai/dsh-typert-protocol/remote-info";
import { z } from "zod";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface TypertRemoteMap {
		"localBrowserUse/watch": TypertRemoteMethod<
			{ sessionId: string },
			string,
			"stream"
		>;
	}
	interface TypertRemoteNamespaceMap {
		localBrowserUse: {
			watch(
				sessionId: string,
				signal: AbortSignal,
			): RemoteStreamHandle<string, never>;
		};
	}
}
const codec = {
	mode: "strict",
	typeSymbol: "@mtmh/local-browser-use#string",
	create: () => z.string(),
} as const;
const contribution = createTypertRemoteInfo(
	{
		package: "@mtmh/local-browser-use",
		methods: {
			"localBrowserUse/watch": {
				service: "localBrowserUse",
				invocation: { kind: "direct" },
				mode: "stream",
				cancellation: { parameter: "signal" },
				parameters: [
					{ name: "sessionId", source: "json", codec, strictCodec: codec },
				],
				result: codec,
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
