import assert from "node:assert/strict";
import { test } from "node:test";
import {
	appServiceHostsList,
	appServiceInstance,
	appServiceInstanceCreate,
	appServiceInstancesList,
} from "mtmh-appservices/server";

const record = {
	id: "5cfad650-84f2-4d03-8b88-a5a377a35cbd",
	name: "Workspace",
	hostId: "cloudflare",
	createdAt: "2026-12-14T13:21:00Z",
};
const find = async () => record;

test("only an enabled host admits creation", () => {
	const input = { name: record.name, hostId: record.hostId };
	assert.deepEqual(appServiceHostsList({ enabled: false }), { hosts: [] });
	assert.deepEqual(appServiceInstanceCreate({ enabled: false, ...input }), {
		code: "host_unavailable",
	});
	assert.deepEqual(appServiceHostsList({ enabled: true }), {
		hosts: [{ id: "cloudflare" }],
	});
	assert.deepEqual(
		appServiceInstanceCreate({ enabled: true, ...input }),
		input,
	);
});

test("get and list omit storage fields and the cursor resumes after row 50", async () => {
	const rows = Array.from({ length: 51 }, (_, i) => ({
		...record,
		id: `00000000-0000-4000-8000-${String(51 - i).padStart(12, "0")}`,
		ownerId: "private",
	}));
	const { instances, next } = await appServiceInstancesList(async (limit) =>
		rows.slice(0, limit),
	);
	assert.equal(instances.length, 50);
	assert.equal(next, `${record.createdAt}_${rows[49].id}`);
	const last = { ...record, id: rows[49].id };
	assert.deepEqual(instances.at(-1), last);
	const response = await appServiceInstance({
		operation: "get",
		find: async () => rows[49],
	});
	assert.deepEqual(await response.json(), last);
});

test("stop needs an owned instance but not an enabled host", async () => {
	const stopped = [];
	const stop = async (id) => stopped.push(id);
	const missing = await appServiceInstance({
		operation: "stop",
		find: async () => undefined,
		stop,
	});
	assert.equal(missing.status, 404);
	assert.deepEqual(stopped, []);
	const done = await appServiceInstance({ operation: "stop", find, stop });
	assert.equal(done.status, 204);
	assert.deepEqual(stopped, [record.id]);
});

test("failed retirement leaves the record and reports an unknown outcome", async (t) => {
	const remove = t.mock.fn(async () => true);
	const response = await appServiceInstance({
		operation: "delete",
		find,
		async retire() {
			throw new Error("connection lost");
		},
		remove,
	});
	assert.equal(response.status, 503);
	assert.deepEqual(await response.json(), {
		code: "lifecycle_outcome_unknown",
	});
	assert.equal(remove.mock.callCount(), 0);
});

test("only PUT forwards a body and downloads stream as attachments", async () => {
	const body = new Response("upload").body;
	const file = { operation: "file", find, body };
	const upload = await appServiceInstance({
		...file,
		method: "PUT",
		async send(id, stream) {
			assert.equal(id, record.id);
			assert.equal(stream, body);
			return new Response(null, { status: 204 });
		},
	});
	assert.equal(upload.status, 204);
	const upstream = new Response("download", {
		headers: { "set-cookie": "private" },
	});
	const download = await appServiceInstance({
		...file,
		method: "GET",
		async send(_, stream) {
			assert.equal(stream, null);
			return upstream;
		},
	});
	assert.equal(download.body, upstream.body);
	assert.equal(
		download.headers.get("content-type"),
		"application/octet-stream",
	);
	assert.equal(download.headers.get("content-disposition"), "attachment");
	assert.equal(download.headers.has("set-cookie"), false);
	assert.equal(await download.text(), "download");
});

test("file errors discard private details and distinguish a stopped instance", async () => {
	const upstream = new Response("private", {
		status: 503,
		headers: { "X-AppService-State": "stopped" },
	});
	const response = await appServiceInstance({
		operation: "file",
		find,
		method: "GET",
		body: null,
		send: async () => upstream,
	});
	assert.equal(response.status, 409);
	assert.deepEqual(await response.json(), { code: "instance_stopped" });
	assert.equal(upstream.bodyUsed, true);
});
