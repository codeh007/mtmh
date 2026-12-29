#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { OFFICIAL_NPM_REGISTRY } from "@deepseek-ai/dsh-plugin-manager/registry";
import {
	marketInstallTarget,
	parseMarketIndex,
} from "@deepseek-ai/dsh-plugin-market-index";
import { snapshot } from "./catalog.js";

function select<T>(
	declarations: Readonly<Record<string, T>>,
	keys: Set<string>,
) {
	return Object.fromEntries([...keys].map((key) => [key, declarations[key]]));
}

function curate(source: string, ...pins: string[]) {
	const url = URL.parse(source);
	if (
		url?.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		!pins.length
	) {
		throw new Error(
			"Usage: mtmh-curate https://host/index.json name@version [...] < index.json",
		);
	}
	const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(
		readFileSync(0),
	);
	const index = parseMarketIndex(JSON.parse(sourceText), url.href);
	const missing = new Set(pins);
	const categories = new Set<string>();
	const labels = new Set<string>();
	const sortKeys = new Set<string>();
	const plugins = [];
	for (const plugin of index.plugins) {
		const versions = plugin.versions.filter((version) => {
			const { source } = version;
			return (
				source.type === "npm" &&
				(source.registry ?? OFFICIAL_NPM_REGISTRY) === OFFICIAL_NPM_REGISTRY &&
				missing.delete(marketInstallTarget(plugin.name, version).spec)
			);
		});
		if (!versions.length) continue;
		plugins.push({ ...plugin, versions });
		const { metadata } = plugin;
		if (metadata.category) categories.add(metadata.category);
		for (const label of metadata.labels) labels.add(label);
		for (const key of Object.keys(metadata.sortKeys)) sortKeys.add(key);
	}
	if (missing.size)
		throw new Error(`Missing public npm versions: ${[...missing].join(", ")}`);
	return snapshot({
		format: 1,
		title: { en: "Team plugins", zh: "团队插件" },
		plugins,
		metadata: {
			categories: select(index.metadata.categories, categories),
			labels: select(index.metadata.labels, labels),
			sortKeys: select(index.metadata.sortKeys, sortKeys),
		},
	});
}

try {
	process.stdout.write(curate(process.argv[2], ...process.argv.slice(3)));
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
