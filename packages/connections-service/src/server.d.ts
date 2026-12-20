type ConnectionRecord = {
	id: string;
	provider: "github";
	external_id: string;
	display_name: string;
	created_at: string;
};

export function connectionsList(input: { rows: readonly ConnectionRecord[] }): {
	connections: ConnectionRecord[];
	next: string | null;
};

export function connectionGet(input: {
	record: ConnectionRecord;
	slug: string | null;
}): ConnectionRecord & { manageUrl: string | null };
