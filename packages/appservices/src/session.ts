export type Read<T> = {
	data: T | undefined;
	error: unknown;
	isError: boolean;
	isRefetchError: boolean;
	isFetching: boolean;
	refetch(): void;
};

export type Command<T> = {
	run(input: T): void;
	reset(): void;
	isPending: boolean;
	isSuccess: boolean;
	error: unknown;
};

export type Instance = {
	id: string;
	name: string;
	hostId: string;
	createdAt: string;
};

export type InstancePage = {
	instances: readonly Instance[];
	next: string | null;
};

export type InstanceStatus =
	| "ready"
	| "stopped"
	| "transitioning"
	| "unavailable";

export type AppServicesSession = {
	denied(): boolean;
	subscribe(listener: () => void): () => void;
	useList(cursor?: string): Read<InstancePage>;
	useHosts(): Read<{ hosts: readonly { id: "cloudflare" }[] }>;
	useInstance(id: string): Read<Instance>;
	useStatus(id: string): Read<{ status: InstanceStatus }>;
	useCreate(
		onCreated: (id: string) => void,
		refreshHosts: () => void,
	): Command<{
		hostId: "cloudflare";
		name: string;
	}>;
	useStart(
		id: string,
		refreshStatus: () => void,
		refreshHosts: () => void,
	): Command<void>;
	useStop(id: string, refreshStatus: () => void): Command<void>;
	useRemove(id: string, onDeleted: () => void): Command<void>;
	useTextFile(
		id: string,
		onDeleted: () => void,
	): {
		read(path: string): Promise<string>;
		write: Command<{ path: string; text: string }>;
		remove: Command<string>;
	};
};

declare module "@deepseek-ai/cordis" {
	interface Context {
		gomtmAppServices: AppServicesSession;
	}
}
