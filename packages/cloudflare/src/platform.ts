import { AsyncLocalStorage } from "node:async_hooks";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";

export const browser = new AsyncLocalStorage<string | undefined>();

declare module "@deepseek-ai/cordis" {
	interface Context {
		durableObject: DurableObjectState;
		workerEnv: Readonly<Record<string, unknown>>;
		workerManifest: readonly EntryOptions[];
		workerApp: { fetch(request: Request): Response | Promise<Response> };
		workerSockets: {
			message(
				socket: WebSocket,
				message: string | ArrayBuffer,
			): void | Promise<void>;
			close(socket: WebSocket): void | Promise<void>;
		};
	}
	interface Events {
		"worker/ready"(): void | Promise<void>;
	}
}
