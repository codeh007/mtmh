import { z } from "zod";
import { type TasksView, taskId, taskSearch } from "../navigation.js";
import type { GomtmSession } from "../session.js";

const timestamp = z.int().min(0).max(8_640_000_000_000_000);
const summary = z.object({
	id: taskId,
	model: z.string(),
	operation: z.string(),
	state: z.string(),
	origin: z.string(),
	created_at: timestamp,
});

const fileReference = z.object({ bucket: z.string(), path: z.string() });
const filePath = z
	.string()
	.min(1)
	.max(240)
	.refine((path) =>
		path
			.split("/")
			.every(
				(part) =>
					part &&
					part !== "." &&
					part !== ".." &&
					!/[\\%\p{Cc}\p{Cs}]/u.test(part),
			),
	);
const fileBucket = z.string().regex(/^b[a-z2-7]{20}$/);

const detail = summary.extend({
	agent_id: z.string().nullable(),
	progress: z.int().min(0).max(100).nullable(),
	updated_at: timestamp,
	finished_at: timestamp.nullable(),
	result: z
		.object({
			outputs: z.array(
				z.object({
					url: z.string().nullable(),
					file: fileReference.nullable(),
				}),
			),
		})
		.nullable(),
	error: z.object({ code: z.string() }).nullable(),
	archive: z.string(),
	billing: z.object({
		status: z.string(),
		cost: z.int().nonnegative().nullable(),
		settled_at: timestamp.nullable(),
		pricing: z
			.object({
				pricing_mode: z.string(),
				unit_prices: z.record(z.string(), z.unknown()),
			})
			.nullable()
			.catch(null),
	}),
});

const page = z.object({ tasks: z.array(summary), next: z.string().nullable() });
const errorBody = z.object({ code: z.string() });

export type TaskDetail = z.infer<typeof detail>;
export type ArchiveFile = z.infer<typeof fileReference>;
export type TaskFilters = Omit<TasksView, "task">;

export function archivedFiles(task: TaskDetail) {
	const archived = new Map<string, ArchiveFile>();
	if (task.archive === "saved") {
		for (const { file } of task.result?.outputs ?? []) {
			if (
				file &&
				filePath.safeParse(file.path).success &&
				fileBucket.safeParse(file.bucket).success
			) {
				archived.set(file.path, file);
			}
		}
	}
	return [...archived.values()];
}

export function deliveryLinks(task: TaskDetail) {
	const links = new Set<string>();
	if (task.state === "succeeded") {
		for (const { url } of task.result?.outputs ?? []) {
			const parsed = url && URL.parse(url);
			if (
				parsed &&
				parsed.protocol === "https:" &&
				!parsed.username &&
				!parsed.password
			)
				links.add(parsed.href);
		}
	}
	return [...links];
}

export class RequestError extends Error {
	constructor(
		readonly status: number,
		readonly code?: string,
	) {
		super(code ?? `HTTP ${status}`);
	}
}

export function isDenied(error: unknown) {
	return (
		error instanceof RequestError &&
		(error.status === 401 || error.status === 403)
	);
}

export function createRequests(session: GomtmSession, lifetime: AbortSignal) {
	const base = AbortSignal.any([lifetime, session.signal]);
	async function read<T>(
		path: string,
		signal: AbortSignal,
		body: (response: Response) => Promise<T>,
	) {
		const combined = AbortSignal.any([base, signal]);
		combined.throwIfAborted();
		const response = await session.fetch(path, { signal: combined });
		combined.throwIfAborted();
		if (!response.ok) {
			const error = errorBody.safeParse(
				await response.json().catch(() => undefined),
			);
			combined.throwIfAborted();
			throw new RequestError(response.status, error.data?.code);
		}
		try {
			return await body(response);
		} finally {
			combined.throwIfAborted();
		}
	}

	return {
		list(
			filters: TaskFilters,
			cursor: string | undefined,
			signal: AbortSignal,
		) {
			const search = taskSearch({ ...filters, cursor });
			return read(
				search.size ? `/api/tasks?${search}` : "/api/tasks",
				signal,
				async (response) => page.parse(await response.json()),
			);
		},
		detail(id: string, signal: AbortSignal) {
			return read(
				`/api/tasks/${encodeURIComponent(id)}`,
				signal,
				async (response) => detail.parse(await response.json()),
			);
		},
		async download(file: ArchiveFile, signal: AbortSignal) {
			const search = new URLSearchParams(file);
			const blob = await read(
				`/api/files/content?${search}`,
				signal,
				(response) => response.blob(),
			);
			base.throwIfAborted();
			signal.throwIfAborted();
			const href = URL.createObjectURL(blob);
			try {
				const anchor = document.createElement("a");
				anchor.href = href;
				anchor.download = file.path.slice(file.path.lastIndexOf("/") + 1);
				anchor.click();
			} finally {
				setTimeout(() => URL.revokeObjectURL(href), 0);
			}
		},
	};
}

export type TaskRequests = ReturnType<typeof createRequests>;
