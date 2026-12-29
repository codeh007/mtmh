import {
	type MarketIndex,
	MarketIndexError,
} from "@deepseek-ai/dsh-plugin-market-index";
import { maxIndexBytes } from "./protocol.js";

export class IndexTooLarge extends Error {
	constructor() {
		super(`The index exceeds ${maxIndexBytes / 1024} KiB.`);
	}
}

export function checkSize(text: string) {
	if (new TextEncoder().encode(text).length > maxIndexBytes)
		throw new IndexTooLarge();
}

export function snapshot(index: MarketIndex) {
	for (const [i, plugin] of index.plugins.entries()) {
		for (const field of ["icon", "homepage"] as const) {
			const value = plugin[field];
			if (!value) continue;
			const url = new URL(value);
			if (
				url.username ||
				url.password ||
				url.search ||
				url.hash.includes("=")
			) {
				throw new MarketIndexError(
					`$.plugins[${i}].${field}`,
					"expected a public URL without credentials or parameters",
				);
			}
		}
	}
	const text = JSON.stringify(index);
	checkSize(text);
	return text;
}
