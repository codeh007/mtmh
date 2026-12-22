import { z } from "zod";

export const instance = z.object({
	id: z.uuid(),
	name: z.string(),
	hostId: z.string(),
	createdAt: z.iso.datetime({ offset: true }),
});
export const page = z.object({
	instances: z.array(instance),
	next: z.string().nullable(),
});
export const hostId = "cloudflare";
export const hosts = z.object({
	hosts: z.array(z.object({ id: z.literal(hostId) })),
});
export const status = z.object({
	status: z.enum(["ready", "stopped", "transitioning", "unavailable"]),
});

export type AppServiceInstance = z.infer<typeof instance>;
export type Hosts = z.infer<typeof hosts>;
export type NewInstance = { name: string; hostId: typeof hostId };
export type Status = z.infer<typeof status>["status"];
export type FileMethod = "GET" | "PUT" | "DELETE";
