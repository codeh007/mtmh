let entriesPromise;

function loadEntries() {
	entriesPromise ??= fetch("/docs/search.json", { redirect: "error" })
		.then((response) => {
			if (!response.ok)
				throw new Error(`search data returned ${response.status}`);
			return response.json();
		})
		.then((guides) =>
			(globalThis.__docsSearchExtra?.() ?? Promise.resolve([]))
				.then((operations) => ({ entries: [...guides, ...operations] }))
				.catch(() => ({ entries: guides, apiError: true })),
		);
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
let inputRevision = 0;

input.addEventListener("input", async () => {
	const revision = ++inputRevision;
	const query = normalize(input.value);
	results.replaceChildren();
	if (!query) {
		status.textContent = "";
		return;
	}
	let request;
	try {
		request = loadEntries();
		const { entries, apiError } = await request;
		if (revision !== inputRevision) return;
		if (apiError && entriesPromise === request) entriesPromise = undefined;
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
			link.href = entry.href;
			link.textContent = entry.title;
			description.textContent = entry.description;
			item.append(link, description);
			results.append(item);
		}
	} catch {
		if (entriesPromise === request) entriesPromise = undefined;
		if (revision === inputRevision) status.textContent = "搜索不可用。";
	}
});
