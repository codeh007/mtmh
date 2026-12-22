import {
	type AppServiceInstance,
	type FileMethod,
	type Hosts,
	hostId,
	instance,
	type NewInstance,
	page,
	type Status,
} from "./contract.js";

export type { AppServiceInstance } from "./contract.js";

export function appServiceHostsList({ enabled }: { enabled: boolean }): Hosts {
	return { hosts: enabled ? [{ id: hostId }] : [] };
}

export function appServiceInstanceCreate({
	enabled,
	name,
	hostId,
}: NewInstance & { enabled: boolean }):
	| NewInstance
	| { code: "host_unavailable" } {
	return enabled ? { name, hostId } : { code: "host_unavailable" };
}

export async function appServiceInstancesList(
	newestFirst: (limit: number) => Promise<AppServiceInstance[]>,
) {
	const limit = 50;
	const rows = await newestFirst(limit + 1);
	const instances = rows.slice(0, limit);
	const last = instances.at(-1);
	return page.parse({
		instances,
		next: rows.length > limit && last ? `${last.createdAt}_${last.id}` : null,
	});
}

type StartResult =
	| "ready"
	| "host_unavailable"
	| "capacity_exhausted"
	| "retired";

type InstanceRequest = { find(): Promise<AppServiceInstance | undefined> } & (
	| { operation: "get" }
	| { operation: "status"; read(id: string): Promise<Status> }
	| { operation: "start"; start(id: string): Promise<StartResult> }
	| { operation: "stop"; stop(id: string): Promise<void> }
	| {
			operation: "delete";
			retire(id: string): Promise<void>;
			remove(id: string): Promise<boolean>;
	  }
	| {
			operation: "file";
			method: FileMethod;
			body: Request["body"];
			send(id: string, body: Request["body"]): Promise<Response>;
	  }
);

const notFound = () => Response.json({ code: "not_found" }, { status: 404 });
const unavailable = () =>
	Response.json({ code: "instance_unavailable" }, { status: 503 });

export async function appServiceInstance(
	request: InstanceRequest,
): Promise<Response> {
	const row = await request.find();
	if (!row) return notFound();
	if (request.operation === "get") return Response.json(instance.parse(row));
	const { id } = row;
	if (request.operation === "status") {
		try {
			return Response.json({ status: await request.read(id) });
		} catch {
			return unavailable();
		}
	}
	if (request.operation === "file") {
		let response: Response;
		try {
			response = await request.send(
				id,
				request.method === "PUT" ? request.body : null,
			);
		} catch {
			return unavailable();
		}
		return fileResponse(request.method, response);
	}
	try {
		if (request.operation === "start") {
			const result = await request.start(id);
			if (result === "retired") return notFound();
			if (result !== "ready")
				return Response.json({ code: result }, { status: 409 });
		} else if (request.operation === "stop") {
			await request.stop(id);
		} else {
			await request.retire(id);
			if (!(await request.remove(id))) return notFound();
		}
	} catch {
		return Response.json(
			{ code: "lifecycle_outcome_unknown" },
			{ status: 503 },
		);
	}
	return new Response(null, { status: 204 });
}

function fileResponse(method: FileMethod, response: Response) {
	if (method === "GET" && response.status === 200) {
		return new Response(response.body, {
			headers: {
				"Content-Type": "application/octet-stream",
				"Content-Disposition": "attachment",
			},
		});
	}
	void response.body?.cancel().catch(() => undefined);
	if (method !== "GET" && response.status === 204)
		return new Response(null, { status: 204 });
	switch (response.status) {
		case 400:
			return Response.json({ code: "invalid_request" }, { status: 400 });
		case 403:
			return Response.json({ code: "file_access_denied" }, { status: 403 });
		case 404:
			return Response.json({ code: "file_not_found" }, { status: 404 });
		case 409:
			return Response.json({ code: "not_regular_file" }, { status: 409 });
		case 413:
			if (method === "PUT")
				return Response.json({ code: "file_too_large" }, { status: 413 });
			break;
		case 503:
			if (response.headers.get("X-AppService-State") === "stopped")
				return Response.json({ code: "instance_stopped" }, { status: 409 });
	}
	return unavailable();
}
