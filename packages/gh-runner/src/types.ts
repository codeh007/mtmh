export interface RunnerConfig {
	repository: string;
	enabled: boolean;
	concurrency: number;
	labels: string;
	groupId: number;
	agentAccess: "off" | "read" | "manage";
	agentLimit: number;
}

export interface Slot {
	index: number;
	name: string;
	runnerId?: number;
	status: "starting" | "idle" | "busy" | "offline" | "unknown";
	draining: boolean;
	jobUrl?: string;
}

export interface PoolState {
	slots: Slot[];
	lastSync: number | null;
	error?: string;
}

export interface Snapshot extends PoolState {
	config: RunnerConfig;
	revision: number;
}

export const defaults: RunnerConfig = {
	repository: "",
	enabled: false,
	concurrency: 1,
	labels: "",
	groupId: 1,
	agentAccess: "off",
	agentLimit: 1,
};

export function validRepository(repository: string): boolean {
	return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i.test(
		repository,
	);
}

export function repositoryPinned(config: RunnerConfig, pool: PoolState) {
	return (
		!!config.repository &&
		(config.enabled ||
			pool.slots.length > 0 ||
			!!pool.error ||
			pool.lastSync === null)
	);
}

export function runnerLabels(config: RunnerConfig): string[] {
	const labels = [
		"self-hosted",
		"linux",
		"x64",
		config.repository.split("/")[1],
		...config.labels.split(",").map((label) => label.trim()),
	].filter(Boolean);
	const seen = new Set<string>();
	return labels.filter((label) => {
		const key = label.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

export function counts({ slots }: PoolState) {
	return {
		online: slots.filter((s) => s.status === "busy" || s.status === "idle")
			.length,
		busy: slots.filter((s) => s.status === "busy").length,
		draining: slots.filter((s) => s.draining).length,
		unknown: slots.filter((s) => s.status === "unknown").length,
	};
}
