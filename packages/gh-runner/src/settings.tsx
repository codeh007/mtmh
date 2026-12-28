import { Button } from "@deepseek-ai/dsh-client-ui-primitives/client";
import { useState } from "react";
import type { RunnerProps } from "./runner-panel.tsx";
import {
	type RunnerConfig,
	repositoryPinned,
	runnerLabels,
	type Snapshot,
	validRepository,
} from "./types.ts";

function fields({ config, revision }: Snapshot) {
	return {
		revision,
		repository: config.repository,
		concurrency: String(config.concurrency),
		groupId: String(config.groupId),
		labels: config.labels,
		agentAccess: config.agentAccess,
		agentLimit: String(config.agentLimit),
	};
}

export function Settings({
	state,
	t,
	check,
	save,
}: RunnerProps & { state: Snapshot }) {
	const [draft, setDraft] = useState<ReturnType<typeof fields>>();
	const [pending, setPending] = useState(false);
	const [message, setMessage] = useState("");
	const values = draft ?? fields(state);
	const stale = values.revision !== state.revision;
	const pinned = repositoryPinned(state.config, state);
	const repository = values.repository.trim();
	const locked = pending || state.revision < 0 || stale;
	const canSave =
		draft && !locked && (!repository || validRepository(repository));
	const patch = {
		repository,
		concurrency: Number(values.concurrency),
		groupId: Number(values.groupId),
		labels: values.labels.trim(),
		agentAccess: values.agentAccess,
		agentLimit: Number(values.agentLimit),
	};
	function edit(changes: Partial<typeof values>) {
		setDraft({ ...values, ...changes });
		setMessage("");
	}
	async function submit(preflight: boolean) {
		setPending(true);
		setMessage("");
		try {
			if (preflight) {
				const result = await check(repository);
				setMessage(result.ok ? result.value : result.error.message);
			} else {
				const result = await save(patch, values.revision);
				if (result.ok) setDraft(undefined);
				setMessage(result.ok ? t("saved") : result.error.message);
			}
		} catch {
			setMessage(t("connection"));
		} finally {
			setPending(false);
		}
	}
	return (
		<form
			className="ghr-settings"
			onSubmit={(event) => {
				event.preventDefault();
				if (canSave) void submit(false);
			}}
		>
			<h2>{t("setup")}</h2>
			<fieldset disabled={locked}>
				<div className="ghr-repository">
					<label>
						{t("repository")}
						<input
							value={values.repository}
							placeholder="owner/repo"
							autoComplete="off"
							spellCheck={false}
							disabled={pinned}
							onChange={(e) => edit({ repository: e.target.value })}
						/>
					</label>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!validRepository(repository)}
						onClick={() => void submit(true)}
					>
						{t("check")}
					</Button>
				</div>
				{pinned && <p>{t("pinned")}</p>}
				<div className="ghr-pair">
					<label>
						{t("concurrency")}
						<input
							type="number"
							min="1"
							max="32"
							required
							value={values.concurrency}
							onChange={(e) => edit({ concurrency: e.target.value })}
						/>
					</label>
					<label>
						{t("group")}
						<input
							type="number"
							min="1"
							required
							value={values.groupId}
							onChange={(e) => edit({ groupId: e.target.value })}
						/>
					</label>
				</div>
				<label>
					{t("labels")}
					<input
						value={values.labels}
						maxLength={1024}
						placeholder="ci, build"
						onChange={(e) => edit({ labels: e.target.value })}
					/>
				</label>
				<p>
					{t("labelHint")}{" "}
					<code>{runnerLabels({ ...state.config, ...patch }).join(", ")}</code>
				</p>
				<div className="ghr-pair">
					<label>
						{t("access")}
						<select
							value={values.agentAccess}
							onChange={(e) =>
								edit({
									agentAccess: e.target.value as RunnerConfig["agentAccess"],
								})
							}
						>
							<option value="off">{t("off")}</option>
							<option value="read">{t("read")}</option>
							<option value="manage">{t("manage")}</option>
						</select>
					</label>
					{values.agentAccess === "manage" && (
						<label>
							{t("limit")}
							<input
								type="number"
								min="1"
								max="32"
								required
								value={values.agentLimit}
								onChange={(e) => edit({ agentLimit: e.target.value })}
							/>
						</label>
					)}
				</div>
				<p>{t("permissions")}</p>
			</fieldset>
			<div className="ghr-actions">
				<Button type="submit" variant="primary" size="sm" disabled={!canSave}>
					{t("save")}
				</Button>
				{draft && (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={pending}
						onClick={() => {
							setDraft(undefined);
							setMessage("");
						}}
					>
						{t("reset")}
					</Button>
				)}
			</div>
			{(stale || message) && (
				<p role="status">{stale ? t("conflict") : message}</p>
			)}
		</form>
	);
}
