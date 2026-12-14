import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import { z } from "zod";

export const appServicesPanel = "gomtm-appservices" as MainPanelId;
const cursor = z.string().regex(/^[^_]+_[0-9a-f-]{36}$/);
const view = z.strictObject({
	panel: z.literal("appservices"),
	instance: z.uuid().optional(),
	cursor: cursor.optional(),
});
export type AppServicesView = Omit<z.infer<typeof view>, "panel">;

export function appServicesHref({ instance, cursor }: AppServicesView = {}) {
	const params = new URLSearchParams({ panel: "appservices" });
	if (instance) params.set("instance", instance);
	if (cursor) params.set("cursor", cursor);
	return `/harness/?${params}`;
}

export function parseAppServices(
	search: URLSearchParams,
): AppServicesView | null {
	const fields = Object.fromEntries(search);
	if (search.size !== Object.keys(fields).length) return null;
	const parsed = view.safeParse(fields);
	if (!parsed.success) return null;
	const { panel: _, ...location } = parsed.data;
	return location;
}
