import type { Scope } from "./access.ts";
import type { Catalog } from "./release.ts";

interface Source {
	mainModule: string;
	className: string;
	modules: Record<string, string>;
	standalone?: boolean;
	scope?: Scope;
	namespace?: string;
	props?: object;
}

interface Children {
	change(
		actions: (["delete" | "abort", string] | ["clone", string, string])[],
	): Promise<void>;
	invoke(
		name: string,
		source: () => Promise<Source>,
		method: string,
		args: unknown[],
	): Promise<unknown>;
}

export interface Environment {
	CHILD: Children;
	CATALOG: Catalog;
	SOCKETS: {
		send(id: string, text: string): Promise<void>;
		resetIds(ids: string[], code?: number): Promise<void>;
	};
}

export function child<T extends object>(
	env: Environment,
	name: string,
	source: () => Promise<Source>,
) {
	return new Proxy({} as T, {
		get: (_, method) =>
			typeof method === "string" && method !== "then"
				? (...args: unknown[]) => env.CHILD.invoke(name, source, method, args)
				: undefined,
	});
}
