declare module "virtual:mtmh-cloudflare/web" {
	export const assetFiles: ReadonlyMap<string, string>;
	export const descriptors: ReadonlyArray<
		readonly [string, () => Promise<unknown>]
	>;
	export function renderWeb(
		access: unknown,
		plugins: Iterable<import("@deepseek-ai/cordis-plugin-loader").Entry>,
		view: string,
	): string;
}
