export const managePath = "/indexes/team/manage";
export const indexPath = "/indexes/team/index.json";
export const maxIndexBytes = 256 * 1024;

export type State = {
	revision: number;
	draft: string;
	published: number | null;
	locked: boolean;
	url: string;
};

export type Command =
	| { action: "save"; revision: number; draft: string }
	| { action: "publish" | "withdraw" | "lock" | "unlock"; revision: number };
