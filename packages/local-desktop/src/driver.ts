import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import type { Target } from "./runtime.ts";

const operation = z.enum([
	"list_windows",
	"get_desktop_state",
	"get_window_state",
	"launch_app",
	"bring_to_front",
	"click",
	"double_click",
	"right_click",
	"move_cursor",
	"drag",
	"scroll",
	"press_key",
	"type_text",
	"set_value",
]);
const id = z.int().positive().max(0xffffffff);
const pixel = z.int().nonnegative();
const launch = z
	.string()
	.regex(/^\/usr\/(?:local\/)?bin\/[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/);
const fields = z
	.strictObject({
		pid: id,
		window_id: id,
		launch_path: launch.describe(
			"Single GUI executable in /usr/bin or /usr/local/bin. No arguments.",
		),
		element_token: z
			.string()
			.regex(/^s[0-9a-f]{8}:[0-9]+$/)
			.describe("Token from the latest get_window_state; use instead of x,y."),
		x: pixel.describe("Window screenshot pixel, not screen coordinate."),
		y: pixel,
		from_x: pixel,
		from_y: pixel,
		to_x: pixel,
		to_y: pixel,
		button: z.enum(["left", "right", "middle"]),
		direction: z.enum(["up", "down", "left", "right"]),
		amount: z.int().min(1).max(50),
		modifiers: z.array(z.enum(["ctrl", "alt", "shift", "super"])).max(4),
		key: z.string().min(1).max(48),
		text: z.string().max(16384),
		value: z.string().max(16384).describe("For set_value with element_token."),
		query: z
			.string()
			.max(256)
			.describe("Filter get_window_state controls by label."),
	})
	.partial();
export const inputSchema: Record<string, unknown> = z.toJSONSchema(
	fields.extend({
		action: z.enum([...operation.options, "stop"]),
		revision: z
			.string()
			.optional()
			.describe(
				"Latest desktop revision, required for each mutation including stop.",
			),
	}),
	{ target: "draft-7" },
);

export function driver({ home, env }: Target) {
	if (!env.DISPLAY || !env.XAUTHORITY || !env.DBUS_SESSION_BUS_ADDRESS)
		throw new Error("Missing private desktop environment.");
	const client = new Client({ name: "mtmh-local-desktop", version: "1" });
	let connecting: Promise<void> | undefined;
	let closing: Promise<void> | undefined;
	function close() {
		closing ??= client.close();
		return closing;
	}
	async function invoke(
		name: string,
		args: Record<string, unknown>,
		signal: AbortSignal,
	) {
		signal.throwIfAborted();
		if (closing)
			throw new Error(
				"Desktop driver closed. Stop the desktop and start again.",
			);
		try {
			connecting ??= client.connect(
				new StdioClientTransport({
					command: "cua-driver",
					args: ["mcp", "--direct"],
					cwd: home,
					env: { ...env, CUA_DRIVER_RS_TELEMETRY_ENABLED: "false" },
					stderr: "ignore",
				}),
				{ timeout: 15000 },
			);
			await connecting;
			if (!signal.aborted)
				return await client.callTool(
					{ name, arguments: args },
					{ timeout: 20000 },
				);
		} catch (error) {
			await close();
			throw new Error(
				"Desktop driver failed. Check cua-driver installation, stop the desktop and start again.",
				{ cause: error },
			);
		}
		throw signal.reason;
	}
	async function call(
		action: string,
		args: Record<string, unknown>,
		signal: AbortSignal,
	): Promise<unknown> {
		const name = operation.parse(action);
		const { pid, window_id, launch_path, ...input } = fields.parse(args);
		if (name === "list_windows" || name === "get_desktop_state")
			return invoke(name, {}, signal);
		if (name === "launch_app")
			return invoke(name, { launch_path: launch.parse(launch_path) }, signal);
		if (!pid || !window_id)
			throw new Error("Specify pid and window_id from list_windows.");
		if (
			(input.x === undefined) !== (input.y === undefined) ||
			(input.element_token && input.x !== undefined) ||
			(name.endsWith("click") && !input.element_token && input.x === undefined)
		)
			throw new Error(
				"Specify either an element_token or a pair of window coordinates x and y.",
			);
		const list = await invoke("list_windows", {}, signal);
		const windows = z
			.object({
				windows: z.array(
					z.object({ pid: z.number().nullish(), window_id: z.number() }),
				),
			})
			.parse(list.structuredContent).windows;
		if (!windows.some((w) => w.pid === pid && w.window_id === window_id))
			throw new Error(
				"Use a current pid and window_id pair from list_windows.",
			);
		const window = { pid, window_id };
		if (name === "get_window_state") {
			const result = await invoke(
				name,
				{ ...window, max_elements: 500, query: input.query },
				signal,
			);
			const snapshot = z
				.object({ snapshot_id: z.string() })
				.safeParse(result.structuredContent).data?.snapshot_id;
			if (typeof snapshot === "string")
				result.content.unshift({
					type: "text",
					text: `For control [N] use element_token ${snapshot}:N.`,
				});
			return result;
		}
		if (name === "bring_to_front") return invoke(name, window, signal);
		if (name === "move_cursor")
			return invoke(
				name,
				{ target: { kind: "window", ...window }, x: input.x, y: input.y },
				signal,
			);
		if (name === "set_value") {
			if (!input.element_token)
				throw new Error("set_value requires element_token.");
			return invoke(
				name,
				{ ...window, element_token: input.element_token, value: input.value },
				signal,
			);
		}
		return invoke(
			name,
			{
				...window,
				...input,
				delivery_mode: input.element_token ? "background" : "foreground",
			},
			signal,
		);
	}
	return { call, close };
}
