import assert from "node:assert/strict";
import { test } from "node:test";
import {
	formatCreditMicros,
	parseCreditMicros,
	price,
} from "mtmh-platform/gateway-pricing";

const rates = {
	pricing_mode: "token",
	unit_prices: {
		input_price: 1_000_000,
		cached_input_price: 100_000,
		cache_write_price: 2_000_000,
		output_price: 3_000_000,
	},
};

test("total input includes both cache reads and writes", () => {
	const tokens = { input: 100, cached_input: 30, cache_write: 10, output: 10 };
	assert.deepEqual(price(rates, { outputs: 1, tokens }), { cost: 113 });
});

test("incomplete cache writes with a different rate require review", () => {
	const tokens = { input: 100, cache_write_30m: 10, output: 10 };
	assert.equal(price(rates, { outputs: 1, tokens }), "pending_review");
});

test("rounds once per call with a one microcredit minimum for positive costs", () => {
	for (const [count, cost] of [
		[3, 1],
		[14, 1],
		[15, 2],
	]) {
		const tokens = { input: count, cached_input: count, output: 0 };
		assert.deepEqual(price(rates, { outputs: 1, tokens }), { cost });
	}
});

test("a combined tier overrides resolution, quality and the default rate", () => {
	const video = {
		pricing_mode: "per_second",
		unit_prices: { default: 1, high: 3, "2K": 6, "high/2K": 15 },
	};
	const tier = { resolution: "2K", quality: "high" };
	assert.deepEqual(price(video, { outputs: 1, seconds: 0.5, tier }), {
		cost: 8,
	});
});

test("signed credits keep six decimal places beyond safe integer precision", () => {
	assert.equal(parseCreditMicros("-9007199254.740993"), -9007199254740993n);
	assert.equal(formatCreditMicros(-9007199254740993n), "-9007199254.740993");
	assert.equal(parseCreditMicros("0.0000001"), null);
});
