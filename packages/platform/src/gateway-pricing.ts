const MICROS_PER_CREDIT = 1_000_000n;
const resolutions = ["512", "1K", "2K", "4K"] as const;
const qualities = ["low", "medium", "high"] as const;
export const priceTiers = [
	...resolutions,
	...qualities,
	...qualities.flatMap((quality) =>
		resolutions.map((resolution) => `${quality}/${resolution}` as const),
	),
] as const;
export const tokenPriceKeys = [
	"input_price",
	"cached_input_price",
	"cache_write_price",
	"output_price",
] as const;

export type Pricing =
	| {
			pricing_mode: "token";
			unit_prices: Record<(typeof tokenPriceKeys)[number], number | null>;
	  }
	| { pricing_mode: "per_call"; unit_prices: { default: number | null } }
	| {
			pricing_mode: "per_image" | "per_second";
			unit_prices: Partial<
				Record<"default" | (typeof priceTiers)[number], number>
			>;
	  };

export type Measure = {
	tokens?: {
		input: number;
		cached_input?: number;
		cache_write?: number;
		cache_write_30m?: number;
		cache_write_12h?: number;
		output: number;
	};
	outputs: number;
	seconds?: number;
	tier?: {
		resolution?: (typeof resolutions)[number];
		quality?: (typeof qualities)[number];
	};
};

function roundedCost(
	amount: bigint,
	divisor = 1n,
): { cost: number } | "pending_review" {
	if (amount === 0n) return { cost: 0 };
	const rounded = (amount + divisor / 2n) / divisor;
	return rounded > BigInt(Number.MAX_SAFE_INTEGER)
		? "pending_review"
		: { cost: Math.max(1, Number(rounded)) };
}

export function price(
	pricing: Pricing,
	measure: Measure,
): { cost: number } | "pending_review" {
	const { outputs, tokens, seconds, tier } = measure;
	if (!Number.isSafeInteger(outputs) || outputs <= 0) return { cost: 0 };
	const { pricing_mode, unit_prices } = pricing;
	if (pricing_mode === "per_call")
		return unit_prices.default === null
			? "pending_review"
			: { cost: unit_prices.default };
	if (pricing_mode !== "token") {
		const quantity = pricing_mode === "per_image" ? outputs : seconds;
		if (quantity === undefined) return "pending_review";
		const { quality, resolution } = tier ?? {};
		const rate =
			(quality && resolution && unit_prices[`${quality}/${resolution}`]) ??
			(resolution && unit_prices[resolution]) ??
			(quality && unit_prices[quality]) ??
			unit_prices.default;
		if (rate === undefined) return "pending_review";
		if (!Number.isFinite(quantity) || quantity < 0) return { cost: 0 };
		if (Number.isInteger(quantity))
			return roundedCost(BigInt(quantity) * BigInt(rate));
		const [coefficient, exponent = "0"] = String(quantity).split("e");
		const [whole, fraction = ""] = coefficient.split(".");
		const divisor = 10n ** BigInt(fraction.length - Number(exponent));
		return roundedCost(BigInt(whole + fraction) * BigInt(rate), divisor);
	}
	if (!tokens) return "pending_review";
	const {
		input,
		cached_input = 0,
		cache_write_30m,
		cache_write_12h,
		output,
	} = tokens;
	const { input_price, cached_input_price, cache_write_price, output_price } =
		unit_prices;
	if (input_price === null || output_price === null) return "pending_review";
	const cache_write =
		tokens.cache_write ?? (cache_write_30m ?? 0) + (cache_write_12h ?? 0);
	if (
		tokens.cache_write === undefined &&
		(cache_write_30m === undefined) !== (cache_write_12h === undefined) &&
		cache_write < input - cached_input &&
		cache_write_price !== null &&
		cache_write_price !== input_price
	)
		return "pending_review";
	const parts = [
		[input - cached_input - cache_write, input_price],
		[cached_input, cached_input_price ?? input_price],
		[cache_write, cache_write_price ?? input_price],
		[output, output_price],
	];
	if (
		!Number.isSafeInteger(input) ||
		!parts.flat().every((value) => Number.isSafeInteger(value) && value >= 0)
	)
		return { cost: 0 };
	const total = parts.reduce(
		(sum, [count, rate]) => sum + BigInt(count) * BigInt(rate),
		0n,
	);
	return roundedCost(total, MICROS_PER_CREDIT);
}

export function parseCreditMicros(value: string): bigint | null {
	const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(value.trim());
	if (!match) return null;
	const [, sign, whole, fraction = ""] = match;
	const micros =
		BigInt(whole) * MICROS_PER_CREDIT + BigInt(fraction.padEnd(6, "0"));
	return sign ? -micros : micros;
}

export function formatCreditMicros(value: number | bigint): string {
	if (typeof value === "number" && !Number.isSafeInteger(value))
		throw new RangeError("Expected safe integer microcredits");
	const micros = BigInt(value);
	const sign = micros < 0n ? "-" : "";
	const absolute = micros < 0n ? -micros : micros;
	return `${sign}${absolute / MICROS_PER_CREDIT}.${String(absolute % MICROS_PER_CREDIT).padStart(6, "0")}`;
}
