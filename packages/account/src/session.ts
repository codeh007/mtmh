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

export interface GomtmSession {
	fetch(input: string, init?: RequestInit): Promise<Response>;
	readonly signal: AbortSignal;
}
