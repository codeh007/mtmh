import { execFile, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants } from "node:fs";
import { mkdir, mkdtempDisposable, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

export interface Target {
	env: Record<string, string>;
	home: string;
}

const execute = promisify(execFile);
const supervisor = String.raw`
use strict;
use IO::Select;
use POSIX 'WNOHANG';
require 'syscall.ph';
my $PR_SET_CHILD_SUBREAPER = 36;
syscall(&SYS_prctl, $PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) == 0 or die;
my ($owner, $size) = @ARGV;
my $children = "/proc/$$/task/$$/children";
-r $children or die;
my $stop;
$SIG{TERM} = sub { $stop = 1 };
my %roots;
sub start {
  my ($output, @command) = @_;
  my $pid = fork;
  if (!defined $pid) { $stop = 1; return }
  if (!$pid) {
    open STDIN, '<', '/dev/null' or die;
    open STDOUT, '>&', $output or die if $output;
    exec { $command[0] } @command or die;
  }
  $roots{$pid} = 1;
}
pipe my $display, my $notify or die;
start($notify, '/usr/bin/Xvfb', $ENV{DISPLAY}, '-displayfd', 1, '-auth', $ENV{XAUTHORITY},
  '-nolisten', 'tcp', '-noreset', '-screen', 0, $size . 'x24');
close $notify;
my $inputs = IO::Select->new(\*STDIN, $display);
WAIT: until ($stop) {
  for my $input ($inputs->can_read(0.2)) {
    last WAIT if $input != $display;
    my $number = <$display> // last WAIT;
    chomp $number;
    last WAIT unless ":$number" eq $ENV{DISPLAY};
    $inputs->remove($display);
    start(undef, '/usr/bin/dbus-daemon', '--session', '--nofork', '--address=' . $ENV{DBUS_SESSION_BUS_ADDRESS});
    start(undef, '/usr/bin/openbox');
  }
  while ((my $pid = waitpid(-1, WNOHANG)) > 0) {
    last WAIT if $roots{$pid};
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
		"/usr/bin/Xvfb",
		"/usr/bin/openbox",
		"/usr/bin/perl",
		"/usr/bin/xauth",
		"/usr/bin/xprop",
		"/usr/bin/dbus-daemon",
		"/usr/bin/gdbus",
		"/usr/share/dbus-1/services/org.a11y.Bus.service",
		"/proc/thread-self/children",
	]) {
		try {
			accessSync(
				file,
				file.startsWith("/usr/bin/") ? constants.X_OK : constants.R_OK,
			);
		} catch {
			return `Local desktop requires ${file} on the Host.`;
		}
	}
	return undefined;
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
	const timeout = AbortSignal.timeout(20000);
	const startup = AbortSignal.any([signal, timeout]);
	let failure = "Cannot prepare the private desktop home.";
	let started = false;
	let cleanupFailed = false;
	try {
		await using directory = await mkdtempDisposable("/tmp/mtmh-desktop-");
		const home = directory.path;
		const user = userInfo().username;
		const env = {
			PATH: "/usr/local/bin:/usr/bin:/bin",
			LANG: "C.UTF-8",
			HOME: home,
			USER: user,
			LOGNAME: user,
			DISPLAY: `:${randomInt(100, 10000)}`,
			XAUTHORITY: `${home}/.Xauthority`,
			XDG_RUNTIME_DIR: `${home}/run`,
			XDG_SESSION_TYPE: "x11",
			TMPDIR: `${home}/run`,
			DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/run/bus`,
			GTK_A11Y: "atspi",
			QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1",
		};
		await mkdir(env.XDG_RUNTIME_DIR, { mode: 0o700 });
		const options = { cwd: home, env };
		failure = "Cannot prepare X11 authorization.";
		const auth = execute("/usr/bin/xauth", ["-q", "-"], {
			...options,
			signal: startup,
		});
		auth.child.stdin
			?.on("error", () => {})
			.end(`add ${env.DISPLAY} . ${randomBytes(16).toString("hex")}\n`);
		await auth;
		if (!(await stat(env.XAUTHORITY)).size) throw new Error(failure);
		startup.throwIfAborted();
		failure = "Cannot start Xvfb, Openbox or the accessibility bus.";
		const child = spawn(
			"/usr/bin/perl",
			["-e", supervisor, String(process.pid), size],
			{ ...options, detached: true, stdio: ["pipe", "ignore", "ignore"] },
		);
		const exited = new AbortController();
		const closed = once(child, "close")
			.then(
				([code]) => code === 0,
				() => false,
			)
			.finally(() => exited.abort());
		try {
			const probe = AbortSignal.any([startup, exited.signal]);
			const bus = [
				"call",
				"--session",
				"--dest",
				"org.a11y.Bus",
				"--object-path",
				"/org/a11y/bus",
				"--method",
			];
			const check = { ...options, signal: probe };
			for (;;) {
				await delay(100, undefined, { signal: probe });
				const address = await execute(
					"/usr/bin/gdbus",
					[...bus, "org.a11y.Bus.GetAddress"],
					check,
				).catch(() => undefined);
				if (!address?.stdout.includes("unix:")) continue;
				const wm = await execute(
					"/usr/bin/xprop",
					["-root", "_NET_SUPPORTING_WM_CHECK"],
					check,
				);
				if (wm.stdout.includes("# 0x")) break;
			}
			await execute(
				"/usr/bin/gdbus",
				[
					...bus,
					"org.freedesktop.DBus.Properties.Set",
					"org.a11y.Status",
					"IsEnabled",
					"<true>",
				],
				check,
			);
			probe.throwIfAborted();
			failure = "The desktop exited unexpectedly.";
			started = true;
			ready({ home, env });
			const stopped = AbortSignal.any([signal, exited.signal]);
			if (!stopped.aborted) await once(stopped, "abort");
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
