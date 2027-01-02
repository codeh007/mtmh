import { readContract, renderApi, searchEntries } from "./api.js";

let contract;
function loadContract() {
	contract ??= readContract().catch((error) => {
		contract = undefined;
		throw error;
	});
	return contract;
}

function normalize(value) {
	return value.trim().toLowerCase();
}

function rank(entry, query) {
	if (
		normalize(entry.title).split(" · ")[0] === query ||
		normalize(entry.description) === query
	)
		return 0;
	return normalize(entry.terms).includes(query) ? 1 : 2;
}

const input = document.querySelector("[data-docs-search]");
const status = document.querySelector("[data-search-status]");
const results = document.querySelector("[data-search-results]");
const guides = JSON.parse(document.querySelector("[data-guides]").textContent);
let inputRevision = 0;

async function search() {
	const revision = ++inputRevision;
	const query = normalize(input.value);
	results.replaceChildren();
	if (!query) {
		status.textContent = "";
		return;
	}
	let entries = guides;
	let apiError = false;
	try {
		entries = guides.concat(searchEntries(await loadContract()));
	} catch {
		apiError = true;
	}
	if (revision !== inputRevision) return;
	const words = query.split(/\s+/);
	const matches = entries
		.filter(({ terms }) => {
			const text = normalize(terms);
			return words.every((word) => text.includes(word));
		})
		.sort((left, right) => rank(left, query) - rank(right, query));
	status.textContent = apiError
		? "API 搜索不可用，已显示指南结果。"
		: matches.length === 0
			? "没有匹配结果。"
			: `找到 ${matches.length} 个结果。`;
	for (const entry of matches.slice(0, 24)) {
		const item = document.createElement("li");
		const link = document.createElement("a");
		const description = document.createElement("small");
		link.href = entry.href.slice(1);
		link.textContent = entry.title;
		description.textContent = entry.description;
		item.append(link, description);
		results.append(item);
	}
}

void renderApi(loadContract);
input.value = new URL(location.href).searchParams.get("q") ?? "";
if (input.value) void search();
input.addEventListener("input", () => {
	const url = new URL(location.href);
	if (input.value) url.searchParams.set("q", input.value);
	else url.searchParams.delete("q");
	history.replaceState(null, "", url);
	void search();
});
