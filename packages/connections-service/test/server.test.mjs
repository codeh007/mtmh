import assert from "node:assert/strict";
import { test } from "node:test";
import {
	connectionGet,
	connectionsList,
} from "mtmh-connections-service/server";

function connection(n) {
	const suffix = String(n).padStart(2, "0");
	return Object.freeze({
		id: `00000000-0000-4000-8000-0000000000${suffix}`,
		provider: "github",
		external_id: String(n),
		display_name: `user-${n}`,
		created_at: `2026-12-08T00:00:${suffix}Z`,
	});
}

const page = Object.freeze(
	Array.from({ length: 50 }, (_, i) => connection(51 - i)),
);

test("an owner with no connections gets an empty final page", () => {
	assert.deepEqual(connectionsList({ rows: [] }), {
		connections: [],
		next: null,
	});
});

test("exactly 50 connections fill the final page without a cursor", () => {
	assert.deepEqual(connectionsList({ rows: page }), {
		connections: page,
		next: null,
	});
});

test("the 51st connection signals another page but the cursor names the 50th", () => {
	const rows = Object.freeze([...page, connection(1)]);
	assert.deepEqual(connectionsList({ rows }), {
		connections: page,
		next: "2026-12-08T00:00:02Z_00000000-0000-4000-8000-000000000002",
	});
});

test("the GitHub App slug stays in one URL path segment", () => {
	const record = connection(1);
	assert.deepEqual(connectionGet({ record, slug: "team/app #1" }), {
		...record,
		manageUrl: "https://github.com/apps/team%2Fapp%20%231/installations/new",
	});
});

test("without a GitHub App the public record has no management URL", () => {
	const record = connection(1);
	assert.deepEqual(connectionGet({ record, slug: null }), {
		...record,
		manageUrl: null,
	});
});
