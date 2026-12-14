import assert from "node:assert/strict";
import { test } from "node:test";
import { appServicesHref, parseAppServices } from "mtmh-appservices/navigation";

const id = "5cfad650-84f2-4d03-8b88-a5a377a35cbd";
const cursor = "2026-12-14T13:21:00.000Z_5cfad650-84f2-4d03-8b88-a5a377a35cbd";
const parse = (search) => parseAppServices(new URLSearchParams(search));

test("builds and parses canonical list and detail URLs", () => {
	assert.equal(appServicesHref(), "/harness/?panel=appservices");
	assert.equal(
		appServicesHref({ instance: id, cursor }),
		`/harness/?panel=appservices&instance=${id}&cursor=2026-12-14T13%3A21%3A00.000Z_${id}`,
	);
	assert.deepEqual(parse("panel=appservices"), {});
	assert.deepEqual(parse(`panel=appservices&cursor=${cursor}`), { cursor });
	assert.deepEqual(parse(`panel=appservices&instance=${id}&cursor=${cursor}`), {
		instance: id,
		cursor,
	});
});

test("rejects other panels, unknown fields, malformed cursors and duplicate fields", () => {
	for (const search of [
		"panel=tasks",
		`panel=appservices&instance=${id}&extra=x`,
		"panel=appservices&panel=appservices",
		"panel=appservices&panel=resources",
		"panel=appservices&instance=invalid",
		"panel=appservices&cursor=",
		"panel=appservices&cursor=invalid",
		"panel=appservices&cursor=prefix_5cfad650-84f2-4d03-8b88-a5a377a35cbd&cursor=second_5cfad650-84f2-4d03-8b88-a5a377a35cbd",
		`panel=appservices&instance=${id}&instance=${id}`,
	])
		assert.equal(parse(search), null);
});
