export const sizes = ["1280x800", "1440x900", "1920x1080"] as const;
export const viewPath = "/mtmh/local-desktop/view";
export const socketPath = "/mtmh/local-desktop/socket";

export interface Snapshot {
	state:
		| "unavailable"
		| "stopped"
		| "starting"
		| "ready"
		| "stopping"
		| "failed";
	generation: string;
	revision: string;
	control: "user" | "agent";
	assigned: boolean;
	switching: boolean;
	sessionId?: string;
	size: string;
	connected: boolean;
	error?: string;
}
