export function connectionsList({ rows }) {
	const last = rows[49];
	return {
		connections: rows.slice(0, 50),
		next: rows.length > 50 ? `${last.created_at}_${last.id}` : null,
	};
}

export function connectionGet({ record, slug }) {
	return {
		...record,
		manageUrl:
			slug === null
				? null
				: `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`,
	};
}
