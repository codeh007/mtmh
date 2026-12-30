import { randomUUID } from "node:crypto";
import {
	lstatSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import WebSocket from "ws";
import { connect, loopback } from "./connector.ts";

const platform = "https://yuepa8.com/__mtm/tunnel";
const pairing = /^[a-f0-9]{32}\.[a-f0-9]{64}$/;
type Device = { id: string; token: string; url: string; enabled: boolean };
type Startup = { publicUrl?: string; trustedHosts?: string[] };
function valid(value: Device) {
	return (
		typeof value?.id === "string" &&
		/^[a-f0-9]{32}$/.test(value.id) &&
		typeof value.token === "string" &&
		/^[a-f0-9]{64}$/.test(value.token) &&
		value.url === `https://r-${value.id}.yuepa8.com/`
	);
}
function privatePath(path: string, directory = false) {
	const stat = lstatSync(path, { throwIfNoEntry: false });
	if (!stat) return false;
	if (
		!(directory ? stat.isDirectory() : stat.isFile()) ||
		(process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
	)
		throw new Error();
	return true;
}
function reply(status: number, body: object = {}) {
	return Response.json(body, {
		status,
		headers: { "cache-control": "no-store" },
	});
}
export function createTunnel(
	profile: string,
	origin: string,
	startup: Startup,
	dial: (url: string, options: WebSocket.ClientOptions) => WebSocket = (
		url,
		options,
	) => new WebSocket(url, options),
) {
	const dir = join(profile, "mtmh-tunnel");
	const path = join(dir, "device.json");
	const lifecycle = new AbortController();
	let device: Device | undefined;
	let state = "unpaired";
	let busy = false;
	let socket: WebSocket | undefined;
	let retry: NodeJS.Timeout | undefined;
	let delay = 1000;
	let stop: (() => void) | undefined;
	let local: URL | undefined;
	try {
		local = loopback(origin);
	} catch {
		local = undefined;
	}
	function ready() {
		if (!device || !local) return false;
		const { host, origin } = new URL(device.url);
		return (
			(startup.publicUrl === device.url || startup.publicUrl === origin) &&
			startup.trustedHosts?.includes(host) === true
		);
	}
	function save(next?: Device) {
		if (next) {
			if (!privatePath(dir, true)) mkdirSync(dir, { mode: 0o700 });
			const temp = join(dir, randomUUID());
			try {
				writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
				renameSync(temp, path);
			} finally {
				rmSync(temp, { force: true });
			}
		} else if (privatePath(dir, true)) rmSync(path, { force: true });
		device = next;
	}
	function disconnect() {
		clearTimeout(retry);
		stop?.();
		stop = undefined;
		const active = socket;
		socket = undefined;
		active?.terminate();
	}
	function start() {
		if (!device?.enabled || !ready() || lifecycle.signal.aborted) return;
		state = "connecting";
		const { id, token } = device;
		const active = dial(`wss://yuepa8.com/__mtm/tunnel/connect/${id}`, {
			headers: { Authorization: `Bearer ${token}` },
			handshakeTimeout: 10000,
			maxPayload: 13 * 1024 * 1024,
			perMessageDeflate: false,
		});
		socket = active;
		let opened = 0;
		const lost = (code: number) => {
			if (active !== socket || !device) return;
			disconnect();
			if ([401, 403, 404, 4001, 409, 4002].includes(code)) {
				state = code === 409 || code === 4002 ? "conflict" : "revoked";
				try {
					save({ ...device, enabled: false });
				} catch {
					state = "storage";
				}
				return;
			}
			state = "retrying";
			if (opened && Date.now() - opened > 30000) delay = 1000;
			retry = setTimeout(start, delay + (Math.random() * delay) / 4);
			delay = Math.min(delay * 2, 30000);
		};
		active.on("error", () => {});
		active.once("unexpected-response", (_, response) => {
			response.destroy();
			lost(response.statusCode ?? 0);
		});
		active.once("close", lost);
		active.once("open", () => {
			if (socket !== active) return;
			stop = connect(active, origin, id);
			state = "online";
			opened = Date.now();
		});
	}
	try {
		if (privatePath(dir, true) && privatePath(path)) {
			const saved = JSON.parse(readFileSync(path, "utf8"));
			if (!valid(saved) || typeof saved.enabled !== "boolean")
				throw new Error();
			device = saved;
			state = "disabled";
			if (saved.enabled && ready()) start();
		}
	} catch {
		state = "storage";
	}
	const status = () =>
		reply(200, {
			state,
			origin,
			url: device?.url,
			ready: ready(),
			enabled: device?.enabled ?? false,
		});
	return {
		dispose() {
			lifecycle.abort();
			disconnect();
		},
		async fetch(request: Request) {
			const host = request.headers.get("host");
			if (
				!local ||
				!host ||
				(host !== local.host &&
					host !== `localhost${local.port ? `:${local.port}` : ""}`)
			)
				return reply(403);
			if (request.method === "GET") return status();
			if (
				request.headers.get("origin") !== `${local.protocol}//${host}` ||
				request.headers.get("content-type") !== "application/json"
			)
				return reply(403);
			if (busy || lifecycle.signal.aborted) return reply(409);
			busy = true;
			try {
				const body = await request.json().catch(() => null);
				if (
					!body ||
					lifecycle.signal.aborted ||
					(body.action !== "disable" && body.confirm !== true)
				)
					return reply(400);
				if (body.action === "pair") {
					if (device || state === "storage") return reply(409);
					if (typeof body.code !== "string" || !pairing.test(body.code))
						return reply(400);
					const { code } = body;
					let data: Device;
					try {
						const response = await fetch(`${platform}/claim`, {
							method: "POST",
							redirect: "error",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ code }),
							signal: AbortSignal.any([
								request.signal,
								lifecycle.signal,
								AbortSignal.timeout(15000),
							]),
						});
						if (response.status !== 200) throw new Error();
						data = await response.json();
						if (
							!valid(data) ||
							data.id !== code.slice(0, 32) ||
							lifecycle.signal.aborted
						)
							throw new Error();
					} catch {
						return reply(502);
					}
					save({
						id: data.id,
						token: data.token,
						url: data.url,
						enabled: false,
					});
					state = "disabled";
				} else if (body.action === "enable") {
					if (
						!device ||
						!ready() ||
						socket ||
						state === "retrying" ||
						state === "revoked"
					)
						return reply(409);
					save({ ...device, enabled: true });
					delay = 1000;
					start();
				} else if (body.action === "disable" || body.action === "unpair") {
					disconnect();
					if (body.action === "unpair") {
						save();
						state = "unpaired";
					} else if (device) {
						save({ ...device, enabled: false });
						state = "disabled";
					}
				} else return reply(400);
				return status();
			} catch {
				state = "storage";
				return reply(500);
			} finally {
				busy = false;
			}
		},
	};
}
