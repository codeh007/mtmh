import assert from "node:assert/strict";
import test from "node:test";
import { reserve, reserveConfiguration } from "../src/budget.ts";

function storage() {
	const values = new Map<string, unknown>();
	return {
		get: <T>(key: string) => structuredClone(values.get(key)) as T | undefined,
		put: (key: string, value: unknown) =>
			values.set(key, structuredClone(value)),
	};
}

const settings = "/api/settings/mutate";
const key = "/api/credentials/set";
const discover = "/api/llm/discoverModels";
const minute = 60_000;
const midnight = Date.UTC(2026, 0, 2);

test("one space cannot exhaust the shared minute or block key removal", async () => {
	const kv = storage();
	const now = midnight - minute - 1;
	for (const path of [discover, settings, key, discover, settings]) {
		assert.equal(reserveConfiguration(kv, path, "a", now), undefined);
	}
	const denied = reserveConfiguration(kv, key, "a", now);
	assert.equal(denied?.status, 429);
	assert.equal(denied.headers.get("retry-after"), "1");
	assert.match(
		await denied.text(),
		/space.*minute.*retry.*1.*edit the existing provider/i,
	);
	for (let i = 0; i < 5; i++)
		assert.equal(reserveConfiguration(kv, settings, "b", now), undefined);
	const shared = reserveConfiguration(kv, discover, "c", now);
	assert.equal(shared?.status, 429);
	assert.match(await shared.text(), /shared.*minute/i);
	assert.equal(
		reserveConfiguration(kv, "/api/credentials/unset", "a", now),
		undefined,
	);
	assert.equal(reserveConfiguration(kv, key, "a", now + 1), undefined);
});

test("guest calls use only the shared budget and shared denials do not consume a space's day", async () => {
	const kv = storage();
	const now = midnight - 13 * minute;
	for (let i = 0; i < 10; i++)
		assert.equal(reserveConfiguration(kv, discover, undefined, now), undefined);
	assert.equal(reserveConfiguration(kv, key, "a", now)?.status, 429);
	for (let i = 0; i < 50; i++) {
		const time = now + (1 + Math.floor(i / 5)) * minute;
		assert.equal(reserveConfiguration(kv, settings, "a", time), undefined);
	}
	const last = midnight - 105_001;
	for (let i = 0; i < 10; i++)
		assert.equal(
			reserveConfiguration(kv, discover, undefined, last),
			undefined,
		);
	const denied = reserveConfiguration(kv, settings, "a", last);
	assert.equal(denied?.status, 429);
	assert.equal(denied.headers.get("retry-after"), "106");
	assert.match(await denied.text(), /space.*UTC day/i);
	assert.equal(reserveConfiguration(kv, settings, "a", midnight), undefined);
});

test("the shared day outlasts a space's minute and resets at UTC midnight", async () => {
	const kv = storage();
	const now = midnight - 11 * minute;
	for (let i = 0; i < 90; i++) {
		assert.equal(
			reserveConfiguration(
				kv,
				settings,
				undefined,
				now + Math.floor(i / 10) * minute,
			),
			undefined,
		);
	}
	const last = midnight - 100_500;
	for (const space of ["a", "b"]) {
		for (let i = 0; i < 5; i++)
			assert.equal(reserveConfiguration(kv, key, space, last), undefined);
	}
	const denied = reserveConfiguration(kv, settings, "a", last);
	assert.equal(denied?.status, 429);
	assert.equal(denied.headers.get("retry-after"), "101");
	assert.match(await denied.text(), /shared.*UTC day/i);
	assert.equal(
		reserveConfiguration(kv, discover, undefined, midnight - 1)?.status,
		429,
	);
	assert.equal(
		reserveConfiguration(kv, discover, undefined, midnight),
		undefined,
	);
});

test("management, uploads and sessions keep independent minute and day limits", () => {
	const kv = storage();
	assert.equal(reserveConfiguration(kv, settings, "a", 0), undefined);
	for (const [name, count] of [
		["management", 10],
		["uploads", 10],
		["sessions", 20],
	] as const) {
		for (let m = 0; m < 10; m++) {
			for (let i = 0; i < count; i++)
				assert.equal(reserve(kv, name, m * minute), true);
			assert.equal(reserve(kv, name, m * minute), false);
		}
		assert.equal(reserve(kv, name, 10 * minute), false);
	}
});
