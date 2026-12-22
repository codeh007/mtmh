export function uniqueSearchFields(search: URLSearchParams) {
	const fields = Object.fromEntries(search);
	return Object.keys(fields).length === search.size ? fields : null;
}
