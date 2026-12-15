import {
	Button,
	Input,
	Modal,
} from "@deepseek-ai/dsh-client-ui-primitives/client";
import { useId, useRef, useState } from "react";
import type { ListState, ProjectFilesOperations, Repository } from "../host.js";
import type { ProjectLocale } from "./locale.js";
import css from "./project-picker.css";

export type {
	ListState,
	Project,
	ProjectCreateInput,
	ProjectErrorKey,
	ProjectFilesHost,
	ProjectFilesOperations,
	ProjectImportInput,
	ProjectMutation,
	Repository,
} from "../host.js";
export type { ProjectLocale } from "./locale.js";
export { locale } from "./locale.js";

export function useRepositories(host: ProjectFilesOperations, id?: string) {
	return host.useRepositories(id);
}

function useProjects(host: ProjectFilesOperations) {
	return host.useProjects();
}

function useCreateProject(
	host: ProjectFilesOperations,
	onPicked: (path: string) => void,
) {
	return host.useCreateProject(onPicked);
}

function useImportProject(
	host: ProjectFilesOperations,
	onPicked: (path: string) => void | Promise<void>,
) {
	return host.useImportProject(onPicked);
}

function canImport(repository: Repository) {
	return repository.storageAvailable && repository.status !== "deleting";
}

export function RepositorySelect({
	repositoryId,
	selectedName,
	onChange,
	repositories,
	disabled,
	t,
}: ProjectLocale & {
	repositoryId: string;
	selectedName?: string;
	onChange: (repository: Repository) => void;
	repositories: ListState<Repository>;
	disabled: boolean;
}) {
	const id = useId();
	const placeholder = repositories.isPending
		? "loading"
		: repositories.data?.length === 0
			? "noRepositories"
			: "chooseRepository";
	const actionsDisabled = disabled || repositories.isFetching;
	const retry = repositories.isFetchNextPageError
		? repositories.fetchNextPage
		: repositories.refetch;
	return (
		<>
			<label htmlFor={`${id}-repository`}>{t("repository")}</label>
			<select
				id={`${id}-repository`}
				value={repositoryId}
				required
				disabled={disabled}
				onChange={(event) => {
					const selected = repositories.data?.find(
						(repo) => repo.id === event.currentTarget.value,
					);
					if (selected) onChange(selected);
				}}
			>
				<option value="" disabled>
					{t(placeholder)}
				</option>
				{repositoryId &&
					!repositories.data?.some((repo) => repo.id === repositoryId) && (
						<option value={repositoryId}>{selectedName ?? repositoryId}</option>
					)}
				{repositories.data?.map((repo) => (
					<option key={repo.id} value={repo.id} disabled={!canImport(repo)}>
						{repo.name}
					</option>
				))}
			</select>
			{repositories.isError && (
				<div role="alert">
					{t("failed")}
					<Button disabled={actionsDisabled} onClick={() => void retry()}>
						{t("retry")}
					</Button>
				</div>
			)}
			{repositories.hasNextPage && !repositories.isError && (
				<Button
					variant="outline"
					disabled={actionsDisabled}
					onClick={() => void repositories.fetchNextPage()}
				>
					{t("loadMore")}
				</Button>
			)}
		</>
	);
}

function ProjectList({
	projects,
	disabled,
	onPicked,
	t,
}: ProjectLocale & {
	projects: ListState<{ id: string; title: string; path: string }>;
	disabled: boolean;
	onPicked: (path: string) => void;
}) {
	return (
		<>
			{projects.isPending && <p role="status">{t("loading")}</p>}
			{projects.isSuccess && projects.data?.length === 0 && (
				<p>{t("noProjects")}</p>
			)}
			{projects.data && projects.data.length > 0 && (
				<ul
					style={{
						display: "grid",
						gap: 8,
						listStyle: "none",
						margin: 0,
						padding: 0,
					}}
				>
					{projects.data.map((project) => (
						<li key={project.id}>
							<Button
								variant="outline"
								className="gomtm-project-choice"
								disabled={disabled}
								onClick={() => onPicked(project.path)}
							>
								<span>{project.title}</span>
							</Button>
						</li>
					))}
				</ul>
			)}
			{projects.isError && (
				<div role="alert">
					{t(projects.isFetchNextPageError ? "moreFailed" : "failed")}
					<Button
						variant="outline"
						disabled={projects.isFetching}
						onClick={() =>
							void (projects.isFetchNextPageError
								? projects.fetchNextPage()
								: projects.refetch())
						}
					>
						{t("retry")}
					</Button>
				</div>
			)}
			{projects.hasNextPage && !projects.isError && (
				<Button
					variant="outline"
					disabled={projects.isFetching}
					onClick={() => void projects.fetchNextPage()}
				>
					{t(projects.isFetching ? "loading" : "loadMore")}
				</Button>
			)}
		</>
	);
}

export function ProjectPickerDialog({
	host,
	busy,
	onPicked,
	onCancel,
	onBrowse,
	t,
}: ProjectLocale & {
	host: ProjectFilesOperations;
	busy: boolean;
	onPicked: (path: string) => void;
	onCancel: () => void;
	onBrowse?: () => void;
}) {
	const id = useId();
	const [title, setTitle] = useState<string | null>(null);
	const projects = useProjects(host);
	const attempt = useRef<{ title: string; requestId: string }>(null);
	const create = useCreateProject(host, onPicked);
	const pending = busy || create.isPending;
	const name = title?.trim() ?? "";
	const ready = !pending && name !== "";
	const close = () => {
		if (!pending) onCancel();
	};
	return (
		<Modal
			open
			title={t(title === null ? "chooseProject" : "createProject")}
			closeLabel={t("close")}
			className="gomtm-project-picker"
			contentClassName="gomtm-project-picker-content"
			onClose={close}
			footer={
				title === null ? (
					<>
						{onBrowse && (
							<Button variant="outline" disabled={pending} onClick={onBrowse}>
								{t("browseDirectories")}
							</Button>
						)}
						<Button variant="outline" disabled={pending} onClick={close}>
							{t("cancel")}
						</Button>
						<Button
							variant="primary"
							disabled={pending}
							onClick={() => setTitle("")}
						>
							{t("createProject")}
						</Button>
					</>
				) : (
					<>
						<Button
							variant="outline"
							disabled={pending}
							onClick={() => setTitle(null)}
						>
							{t("backToProjects")}
						</Button>
						<Button variant="primary" type="submit" form={id} disabled={!ready}>
							{t(pending ? "saving" : "createProject")}
						</Button>
					</>
				)
			}
		>
			<style>{css}</style>
			{title === null ? (
				<ProjectList
					projects={projects}
					disabled={pending}
					onPicked={onPicked}
					t={t}
				/>
			) : (
				<form
					id={id}
					style={{ display: "grid", gap: 8 }}
					onChange={() => {
						if (create.isError) create.reset();
					}}
					onSubmit={(event) => {
						event.preventDefault();
						if (!ready) return;
						if (attempt.current?.title !== name)
							attempt.current = {
								title: name,
								requestId: crypto.randomUUID(),
							};
						create.mutate({
							title: name,
							requestId: attempt.current.requestId,
						});
					}}
				>
					<label htmlFor={`${id}-title`}>{t("projectName")}</label>
					<Input
						id={`${id}-title`}
						required
						maxLength={80}
						data-modal-autofocus
						disabled={pending}
						value={title}
						onChange={(event) => setTitle(event.currentTarget.value)}
					/>
					{create.isError && (
						<p role="alert">{t(create.errorKey ?? "actionFailed")}</p>
					)}
				</form>
			)}
		</Modal>
	);
}

export function ProjectImportDialog({
	host,
	repository,
	onPicked,
	onCancel,
	t,
}: ProjectLocale & {
	host: ProjectFilesOperations;
	repository: Repository;
	onPicked: (path: string) => void | Promise<void>;
	onCancel: () => void;
}) {
	const id = useId();
	const [title, setTitle] = useState(repository.name);
	const [branch, setBranch] = useState("main");
	const [commit, setCommit] = useState("");
	const attempt = useRef<{ key: string; requestId: string }>(null);
	const create = useImportProject(host, onPicked);
	const pending = create.isPending;
	const name = title.trim();
	const ready = !pending && name !== "" && /^[0-9a-f]{40}$/iu.test(commit);
	const close = () => {
		if (!pending) onCancel();
	};
	return (
		<Modal
			open
			title={t("importNamed", { name: repository.name })}
			closeLabel={t("close")}
			onClose={close}
			footer={
				<>
					<Button variant="outline" disabled={pending} onClick={close}>
						{t("cancel")}
					</Button>
					<Button variant="primary" type="submit" form={id} disabled={!ready}>
						{t(pending ? "saving" : "importGit")}
					</Button>
				</>
			}
		>
			<form
				id={id}
				style={{ display: "grid", gap: 8 }}
				onChange={() => {
					if (create.isError) create.reset();
				}}
				onSubmit={(event) => {
					event.preventDefault();
					if (!ready) return;
					const draft = {
						title: name,
						source: {
							repositoryId: repository.id,
							commit: commit.toLowerCase(),
							branch: branch || undefined,
						},
					};
					const key = JSON.stringify(draft);
					if (attempt.current?.key !== key)
						attempt.current = { key, requestId: crypto.randomUUID() };
					create.mutate({
						...draft,
						requestId: attempt.current.requestId,
					});
				}}
			>
				<label htmlFor={`${id}-title`}>{t("projectName")}</label>
				<Input
					id={`${id}-title`}
					required
					maxLength={80}
					data-modal-autofocus
					disabled={pending}
					value={title}
					onChange={(event) => setTitle(event.currentTarget.value)}
				/>
				<label htmlFor={`${id}-branch`}>{t("gitBranch")}</label>
				<Input
					id={`${id}-branch`}
					value={branch}
					onChange={(event) => setBranch(event.currentTarget.value)}
					placeholder="main"
					maxLength={255}
					autoCapitalize="none"
					spellCheck={false}
					disabled={pending}
				/>
				<label htmlFor={`${id}-commit`}>{t("commit")}</label>
				<Input
					id={`${id}-commit`}
					value={commit}
					onChange={(event) => setCommit(event.currentTarget.value)}
					pattern="[0-9a-fA-F]{40}"
					autoCapitalize="none"
					spellCheck={false}
					required
					disabled={pending}
				/>
				{create.isError && (
					<p role="alert">{t(create.errorKey ?? "actionFailed")}</p>
				)}
			</form>
		</Modal>
	);
}
