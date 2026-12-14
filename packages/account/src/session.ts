import type { ReactNode } from "react";
import type { DeveloperApi } from "./client/developer-api.js";
import type { ProfileApi } from "./client/profile-api.js";

export type AccountUser = {
	id: string;
	email: string;
	displayName: string | null;
	emailVerified: boolean;
	phase: "anonymous" | "registered";
	role: "member" | "admin";
};

type SessionView = { user: AccountUser | null };
type IdentityState = (
	| { phase: "loading" }
	| { phase: "unavailable" }
	| { phase: "ready"; session: SessionView }
) & { revision: number };

export interface AccountIdentity {
	getSnapshot(): IdentityState;
	subscribe(listener: () => void): () => void;
	refresh(): Promise<SessionView | undefined>;
	profileChanged(): Promise<SessionView | undefined>;
	signOut(): Promise<void>;
}

export interface AccountNavigationHost {
	openWorkspace?: () => void;
}

export interface AccountSettingsHost {
	readonly developer: DeveloperApi;
	readonly profile: ProfileApi;
	readonly scopes: readonly string[];
	readonly archiveTitle: Record<"en" | "zh", string>;
	renderArchive(language: "en" | "zh"): ReactNode;
	renderEnvironments(language: "en" | "zh"): ReactNode;
}
