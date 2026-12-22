import type { ConnectionRecord } from "./connection-contract.js";

export function connectionsList({
	rows,
}: {
	rows: readonly ConnectionRecord[];
}) {
	const last = rows[49];
	return {
		connections: rows.slice(0, 50),
		next: rows.length > 50 ? `${last.created_at}_${last.id}` : null,
	};
}

export function connectionGet({
	record,
	slug,
}: {
	record: ConnectionRecord;
	slug: string | null;
}) {
	return {
		...record,
		manageUrl:
			slug === null
				? null
				: `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`,
	};
}
