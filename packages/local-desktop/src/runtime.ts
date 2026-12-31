import { execFile, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants } from "node:fs";
import {
	chmod,
	mkdir,
	mkdtempDisposable,
	readdir,
	readFile,
	readlink,
	writeFile,
} from "node:fs/promises";
import { get } from "node:http";
import { hostname, userInfo } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

export interface Target {
	port: number;
	authorization: string;
}

const execute = promisify(execFile);
const defaults = "/usr/share/kasmvnc/kasmvnc_defaults.yaml";
const loopback = "127.0.0.1";
const supervisor = String.raw`
use strict;
use IO::Select;
use IO::Socket::INET;
use POSIX 'WNOHANG';
require 'syscall.ph';
my $PR_SET_CHILD_SUBREAPER = 36;
syscall(&SYS_prctl, $PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) == 0 or die;
my $owner = getppid;
my $blockWebUDP = IO::Socket::INET->new(Proto => 'udp', LocalAddr => '127.0.0.1', LocalPort => 0) or die;
my $children = "/proc/$$/task/$$/children";
-r $children or die;
my $root = fork // die;
if (!$root) {
  open STDIN, '<', '/dev/null' or die;
  exec { $ARGV[0] } @ARGV, '-udpPort', $blockWebUDP->sockport or die;
}
my $harness = IO::Select->new(\*STDIN);
my $stop;
$SIG{TERM} = sub { $stop = 1 };
WAIT: until ($stop || $harness->can_read(0.2)) {
  while ((my $pid = waitpid(-1, WNOHANG)) > 0) {
    last WAIT if $pid == $root;
  }
}
for my $round (1..100) {
  my $pid;
  do { $pid = waitpid(-1, WNOHANG) } while $pid > 0;
  if ($pid == -1) {
    if (getppid != $owner) {
      chdir '/' or die;
      require File::Path;
      File::Path::remove_tree($ENV{HOME});
    }
    exit 0;
  }
  open my $list, '<', $children or die;
  my @pids = split ' ', scalar <$list>;
  my $signal = $round <= 50 ? 'TERM' : 'KILL';
  kill $signal, @pids;
  select undef, undef, undef, 0.02;
}
exit 1;
`;

export function availability(): string | undefined {
	if (process.platform !== "linux") return "Local desktop requires Linux.";
	if (!process.getuid?.() || !process.geteuid?.())
		return "Run Harness as a non-root Linux user to start a local desktop.";
	for (const file of [
		"/usr/bin/kasmvncserver",
		"/usr/bin/kasmvncpasswd",
		"/usr/bin/Xvnc",
		"/usr/bin/vncpasswd",
		"/usr/bin/openssl",
		"/usr/bin/perl",
		"/usr/bin/xauth",
		"/usr/bin/xprop",
		"/usr/bin/xdpyinfo",
		"/usr/bin/dbus-run-session",
		"/usr/bin/xfce4-session",
		"/usr/bin/xfwm4",
		defaults,
		"/usr/share/kasmvnc/www/index.html",
		"/proc/thread-self/children",
		"/proc/net/tcp",
	]) {
		try {
			accessSync(
				file,
				file.startsWith("/usr/bin/") ? constants.X_OK : constants.R_OK,
			);
		} catch {
			return `Local desktop requires ${file}. Install KasmVNC 1.5.2, XFCE and D-Bus on the host.`;
		}
	}
	return undefined;
}

async function serverPort(pidFile: string, supervisorPid: number) {
	const pid = (await readFile(pidFile, "utf8")).trim();
	if (!/^[1-9]\d*$/.test(pid)) return;
	const children = await readFile(
		`/proc/${supervisorPid}/task/${supervisorPid}/children`,
		"utf8",
	);
	if (!children.split(" ").includes(pid)) return;
	const dir = `/proc/${pid}/fd`;
	const sockets = new Set(
		await Promise.all(
			(await readdir(dir)).map((fd) => readlink(`${dir}/${fd}`)),
		),
	);
	for (const row of (await readFile("/proc/net/tcp", "utf8")).split("\n")) {
		const fields = row.trim().split(/\s+/);
		if (
			fields[3] === "0A" &&
			fields[1].startsWith("0100007F:") &&
			sockets.has(`socket:[${fields[9]}]`)
		)
			return Number.parseInt(fields[1].slice(9), 16);
	}
	return undefined;
}

function authenticated({ port, authorization }: Target, signal: AbortSignal) {
	return new Promise<boolean>((resolve) => {
		get(
			{
				host: loopback,
				port,
				headers: { authorization },
				signal,
				agent: false,
			},
			(response) => {
				response.resume();
				resolve(response.statusCode === 200);
			},
		).on("error", () => resolve(false));
	});
}

export async function runDesktop(
	signal: AbortSignal,
	size: string,
	ready: (target: Target) => void,
): Promise<void> {
	if (signal.aborted) return;
	const problem = availability();
	if (problem) throw new Error(problem);
	if (!/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size))
		throw new Error("Invalid desktop resolution.");
	const [width, height] = size.split("x");
	const display = `:${randomInt(100, 10000)}`;
	const timeout = AbortSignal.timeout(20000);
	const startup = AbortSignal.any([signal, timeout]);
	let started = false;
	let cleanupFailed = false;
	let failure = "Cannot prepare the private desktop home.";
	try {
		await using directory = await mkdtempDisposable("/tmp/mtmh-desktop-");
		const home = directory.path;
		const user = userInfo().username;
		const env = {
			PATH: "/usr/bin:/bin",
			LANG: "C.UTF-8",
			HOME: home,
			USER: user,
			LOGNAME: user,
			XDG_RUNTIME_DIR: `${home}/run`,
			TMPDIR: `${home}/run`,
		};
		const options = { cwd: home, env, signal: startup };
		failure = "Local desktop requires KasmVNC 1.5.2 as Xvnc.";
		const version = await execute("/usr/bin/Xvnc", ["-version"], options);
		if (!/^Xvnc KasmVNC 1\.5\.2(?:\.|\s)/m.test(version.stderr))
			throw new Error();
		failure = "Cannot configure the private KasmVNC session.";
		await mkdir(env.XDG_RUNTIME_DIR, { mode: 0o700 });
		await mkdir(`${home}/.vnc`, { mode: 0o700 });
		const config = `${home}/.vnc/kasmvnc.yaml`;
		await writeFile(
			config,
			`desktop:
  allow_resize: false
  resolution:
    width: ${width}
    height: ${height}
network:
  interface: ${loopback}
  websocket_port: 0
  use_ipv6: false
  udp:
    public_ip: ${loopback}
  ssl:
    require_ssl: false
    pem_certificate: ${home}/cert.pem
    pem_key: ${home}/key.pem
user_session:
  session_type: shared
data_loss_prevention:
  clipboard:
    server_to_client:
      enabled: false
    client_to_server:
      enabled: false
runtime_configuration:
  allow_client_to_override_kasm_server_settings: false
  allow_override_list:
    - pointer.enabled
command_line:
  prompt: false
`,
			{ mode: 0o600 },
		);
		await writeFile(
			`${home}/.vnc/xstartup`,
			"#!/bin/sh\nexec /usr/bin/dbus-run-session -- /usr/bin/xfce4-session\n",
			{ mode: 0o700 },
		);
		await execute(
			"/usr/bin/openssl",
			[
				"req",
				"-newkey",
				"ed25519",
				"-x509",
				"-nodes",
				"-subj",
				"/CN=localhost",
				"-out",
				"cert.pem",
				"-keyout",
				"key.pem",
			],
			options,
		);
		const password = randomBytes(24).toString("hex");
		const authorization = `Basic ${Buffer.from(`desktop:${password}`).toString("base64")}`;
		const credentials = execute(
			"/usr/bin/kasmvncpasswd",
			["-u", "desktop", "-w"],
			options,
		);
		credentials.child.stdin
			?.on("error", () => {})
			.end(`${password}\n${password}\n`);
		await credentials;
		await chmod(`${home}/.kasmpasswd`, 0o600);
		startup.throwIfAborted();
		failure = "KasmVNC or XFCE exited before the desktop was ready.";
		const child = spawn(
			"/usr/bin/perl",
			[
				"-e",
				supervisor,
				"/usr/bin/kasmvncserver",
				display,
				"-fg",
				"-config",
				`${defaults},${config}`,
				"-nolisten",
				"tcp",
				"-DisableBasicAuth",
				"0",
			],
			{ cwd: home, env, detached: true, stdio: ["pipe", "ignore", "ignore"] },
		);
		const exited = new AbortController();
		const closed = once(child, "close")
			.then(
				([code]) => code === 0,
				() => false,
			)
			.finally(() => exited.abort());
		try {
			if (!child.pid) throw new Error();
			const probe = AbortSignal.any([startup, exited.signal]);
			const pidFile = `${home}/.vnc/${hostname()}${display}.pid`;
			for (;;) {
				await delay(150, undefined, { signal: probe });
				const port = await serverPort(pidFile, child.pid).catch(
					() => undefined,
				);
				if (!port) continue;
				const wm = await execute(
					"/usr/bin/xprop",
					["-display", display, "-root", "_NET_SUPPORTING_WM_CHECK"],
					{ ...options, signal: probe },
				).catch(() => undefined);
				const target = { port, authorization };
				if (
					!wm?.stdout.includes("# 0x") ||
					!(await authenticated(target, probe))
				)
					continue;
				probe.throwIfAborted();
				failure = "KasmVNC or XFCE exited unexpectedly.";
				started = true;
				ready(target);
				const stopped = AbortSignal.any([signal, exited.signal]);
				if (!stopped.aborted) await once(stopped, "abort");
				break;
			}
		} finally {
			child.stdin.destroy();
			cleanupFailed = !(await closed);
		}
		if (!signal.aborted || cleanupFailed) throw new Error();
	} catch (error) {
		if (cleanupFailed)
			throw new Error("Local desktop supervisor could not confirm cleanup.");
		if (signal.aborted) {
			if (
				signal.reason === error ||
				(error instanceof Error && error.name === "AbortError")
			)
				return;
			throw new Error("Could not clean up the private desktop session.");
		}
		throw new Error(
			!started && timeout.aborted
				? "Local desktop startup timed out."
				: failure,
		);
	}
}
