export const socketPath = "/mtmh/local-browser-use/socket";
export type State = {
	tabs: { id: string; title: string; url: string }[];
	active: string | null;
	view: string | null;
	pin: string | null;
	mode: "agent" | "pending" | "human" | "paused";
	mine: boolean;
	generation: string;
	epoch: number;
	error?: string;
};
