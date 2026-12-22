export default function workbenchAccess(
	{
		space,
		generation,
		actions,
	}: { space: string; generation: number; actions: string[] },
	{
		global,
		workspace,
		session,
		extensions,
	}: Record<"global" | "workspace" | "session" | "extensions", string[]>,
) {
	const allowed = extensions.filter((action) => actions.includes(action));
	return {
		principal: { kind: "account", space, generation },
		global: [...global, ...allowed],
		workspace: [...workspace, ...allowed],
		session: [...session, ...allowed],
	};
}
