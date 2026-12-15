import type { ReactNode } from "react";

export type ProjectErrorKey =
	| "actionFailed"
	| "workspace_path_conflict"
	| "unsupported_workspace_ref"
	| "repository_not_found"
	| "gitTooLarge"
	| "gitUnsupportedTree"
	| "source_changed"
	| "workspace_file_changed"
	| "workspace_target_conflict"
	| "request_conflict"
	| "repository_commit_not_found"
	| "workspace_source_conflict"
	| "unsupported_workspace_tree"
	| "too_large";

export const projectErrorKeys = [
	"actionFailed",
	"workspace_path_conflict",
	"unsupported_workspace_ref",
	"repository_not_found",
	"gitTooLarge",
	"gitUnsupportedTree",
	"source_changed",
	"workspace_file_changed",
	"workspace_target_conflict",
	"request_conflict",
	"repository_commit_not_found",
	"workspace_source_conflict",
	"unsupported_workspace_tree",
	"too_large",
] as const satisfies readonly ProjectErrorKey[];

export function isProjectErrorKey(code: string): code is ProjectErrorKey {
	return projectErrorKeys.some((key) => key === code);
}

export type Repository = {
	id: string;
	name: string;
	remote: string;
	status: "active" | "deleting";
	createdAt: string;
	storageAvailable: boolean;
	usedBytes: number;
	usedObjects: number;
};

export type Project = {
	id: string;
	title: string;
	path: string;
};

export type ListState<T> = {
	data?: readonly T[];
	error?: unknown;
	isPending: boolean;
	isSuccess: boolean;
	isError: boolean;
	isFetching: boolean;
	isFetchNextPageError: boolean;
	hasNextPage: boolean;
	refetch(): Promise<unknown>;
	fetchNextPage(): Promise<unknown>;
};

export type ProjectCreateInput = {
	title: string;
	requestId: string;
};

export type ProjectImportInput = {
	title: string;
	requestId: string;
	source: {
		repositoryId: string;
		commit: string;
		branch?: string;
	};
};

export type ProjectMutation<TInput> = {
	isPending: boolean;
	isError: boolean;
	errorKey?: ProjectErrorKey;
	reset(): void;
	mutate(input: TInput): void;
};

export type ProjectFilesOperations = {
	useRepositories(id?: string): ListState<Repository>;
	useProjects(): ListState<Project>;
	useCreateProject(
		onPicked: (path: string) => void,
	): ProjectMutation<ProjectCreateInput>;
	useImportProject(
		onPicked: (path: string) => void | Promise<void>,
	): ProjectMutation<ProjectImportInput>;
};

export type ProjectFilesHost = {
	signal: AbortSignal;
	directoryBrowse: {
		getSnapshot(): boolean;
		subscribe(listener: () => void): () => void;
	};
	withStorage(
		render: (host: ProjectFilesOperations) => ReactNode,
		deniedActions?: ReactNode,
	): ReactNode;
};

export function apply(): void {}
