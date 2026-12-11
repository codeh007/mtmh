import { z } from "zod";

export const tasksPanel = "gomtm-tasks";
export const tasksLabel = { en: "Tasks", zh: "任务" };

export const taskFilters = {
	operation: z.enum(["video.generate"]),
	state: z.enum([
		"queued",
		"submitting",
		"running",
		"succeeded",
		"failed",
		"review",
	]),
	origin: z.enum(["api", "mcp", "agent"]),
};

export const taskId = z.uuid();
const tasksView = z.strictObject({
	panel: z.literal("tasks"),
	operation: taskFilters.operation.optional(),
	state: taskFilters.state.optional(),
	origin: taskFilters.origin.optional(),
	task: taskId.optional(),
	cursor: z
		.string()
		.regex(/^[A-Za-z0-9_-]{1,512}$/)
		.optional(),
});

export type TasksView = Omit<z.infer<typeof tasksView>, "panel">;

export function parseResources(search: URLSearchParams) {
	const fields = Object.fromEntries(search);
	if (search.size !== Object.keys(fields).length) return null;
	return tasksView.safeParse(fields).data ?? null;
}

export function taskSearch(view: TasksView) {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(view)) {
		if (value !== undefined) search.set(key, value);
	}
	return search;
}

export function tasksHref(view: TasksView = {}) {
	const search = taskSearch(view);
	search.delete("panel");
	return `/harness/?${new URLSearchParams([["panel", "tasks"], ...search])}`;
}
