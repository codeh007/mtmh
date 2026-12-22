import { child, type Environment } from "./child.ts";
import type { Profile } from "./plugins.ts";
import { artifact, blob } from "./release.ts";

export interface Grant {
	space: string;
	generation: number;
	session: string;
	expires: number;
	manage: boolean;
	actions: string[];
}

export interface Scope {
	space: string;
	generation: number;
	revision: number;
	session?: string;
}

export interface Claim {
	attempt: string;
	origin: string;
	revision: number;
	digest: string;
}

interface Authority {
	ready(): Promise<boolean>;
	bootstrap(request: Request, attempt: string): Promise<Response>;
	authenticate(request: Request): Promise<Grant | null>;
	valid(space: string, generation: number, session?: string): Promise<boolean>;
	handle(
		request: Request,
		info: {
			active: boolean;
			revision: number;
			digest: string;
			pending?: Profile["pending"];
			actions: string[];
			scopes: Record<string, string>;
			upgrades: { digest: string; version: string }[];
			unavailable: { version: string; reason: string }[];
		},
	): Promise<{ response: Response; revoked?: string; session?: string }>;
}

export function authority(env: Environment, profile: Profile, probe = false) {
	const selection = profile.authority;
	const pin = selection && profile.installed[selection.name];
	if (!selection || !pin?.enabled) throw new Error("No authority selected");
	return child<Authority>(env, probe ? "check-access" : "access", async () => {
		const provider = await artifact(env.CATALOG, pin.digest);
		const id = provider.authority;
		if (!id || provider.name !== selection.name)
			throw new Error("Authority artifact mismatch");
		return {
			mainModule: "authority.js",
			className: "Authority",
			standalone: true,
			modules: {
				"authority.js": new TextDecoder().decode(await blob(env.CATALOG, id)),
			},
		};
	});
}
