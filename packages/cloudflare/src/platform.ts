import type { Context } from "@deepseek-ai/cordis";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";

export const admissionHeader = "x-mtm-workbench-admission";

export interface WorkbenchAdmission {
	userId: string;
	sessionId: string;
	expiresAt: number;
}

type WorkspaceStub = {
	fetch(request: Request): Promise<Response>;
	revoke(sessionId?: string): Promise<void>;
};

export function workspaces(namespace: {
	getByName(userId: string): WorkspaceStub;
}): Context["workerWorkspaces"] {
	return {
		get(userId) {
			const object = namespace.getByName(userId);
			return {
				fetch(request, admission) {
					if (admission.userId !== userId)
						throw new Error("Invalid workspace admission");
					const headers = new Headers(request.headers);
					headers.delete("cookie");
					headers.delete("authorization");
					headers.set(admissionHeader, JSON.stringify(admission));
					return object.fetch(
						new Request(request, { headers, redirect: "manual" }),
					);
				},
				revoke: (sessionId) => object.revoke(sessionId),
			};
		},
	};
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		durableObject: DurableObjectState;
		workerEnv: Readonly<Record<string, unknown>>;
		workerManifest: readonly EntryOptions[];
		workerApp: { fetch(request: Request): Response | Promise<Response> };
		workerWorkspaces: {
			get(userId: string): {
				fetch(
					request: Request,
					admission: WorkbenchAdmission,
				): Promise<Response>;
				revoke(sessionId?: string): Promise<void>;
			};
		};
		workerSockets: {
			message(
				socket: WebSocket,
				message: string | ArrayBuffer,
			): void | Promise<void>;
			close(socket: WebSocket): void | Promise<void>;
			revoke(sessionId?: string): Promise<void>;
			expire(): Promise<void>;
		};
	}
	interface Events {
		"worker/ready"(): void | Promise<void>;
	}
}
