let entriesPromise;

function loadEntries() {
	entriesPromise ??= fetch("/docs/search.json").then((response) => {
		if (!response.ok)
			throw new Error(`search data returned ${response.status}`);
		return response.json();
	});
	return entriesPromise;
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

input.addEventListener("input", async () => {
	const query = normalize(input.value);
	results.replaceChildren();
	if (!query) {
		status.textContent = "";
		return;
	}
	try {
		const entries = await loadEntries();
		if (query !== normalize(input.value)) return;
		const words = query.split(/\s+/);
		const matches = entries
			.filter(({ terms }) => {
				const text = normalize(terms);
				return words.every((word) => text.includes(word));
			})
			.sort((left, right) => rank(left, query) - rank(right, query));
		status.textContent =
			matches.length === 0
				? "没有匹配结果。"
				: `找到 ${matches.length} 个结果。`;
		for (const entry of matches.slice(0, 24)) {
			const item = document.createElement("li");
			const link = document.createElement("a");
			const description = document.createElement("small");
			link.href = entry.href;
			link.textContent = entry.title;
			description.textContent = entry.description;
			item.append(link, description);
			results.append(item);
		}
	} catch {
		entriesPromise = undefined;
		if (query === normalize(input.value)) status.textContent = "搜索不可用。";
	}
});
