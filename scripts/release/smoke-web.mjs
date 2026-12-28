import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
	mkdirSync,
	mkdtempDisposableSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { readArchive } from "./archive.mjs";
import {
	rpcFor,
	smokePreset,
	smokeRunnerStatus,
	toolModel,
} from "./tool-smoke.mjs";

const release = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const checked = JSON.parse(readFileSync(join(release, "checked.json"), "utf8"));
const packages = ["mtmh-docs", "mtmh-gh-runner", "mtmh-tool-propose-preset"];
const archives = packages.map((name) => {
	const row = checked.find((row) => row.name === name);
	assert(row, `Missing checked archive: ${name}`);
	const { path, integrity } = readArchive(release, row.file);
	assert.equal(integrity, row.integrity, `Digest mismatch: ${row.file}`);
	return path;
});

using consumer = mkdtempDisposableSync(join(tmpdir(), "mtmh-web-"));
const home = consumer.path;
const blocked = join(home, "blocked");
mkdirSync(blocked);
for (const name of ["gh", "docker"])
	writeFileSync(join(blocked, name), "#!/bin/sh\nexit 123\n", { mode: 0o755 });
const env = {
	PATH: `${blocked}:${process.env.PATH}`,
	HOME: home,
	DSH_HOME: join(home, ".dsh"),
	DSH_AGENTS_HOME: join(home, ".agents"),
	DSH_TELEMETRY_DISABLED: "1",
};
const processOptions = { cwd: home, env, timeout: 420_000 };
execFileSync(
	"npm",
	[
		"install",
		"--save-exact",
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		"@deepseek-ai/dsh@0.4.0-alpha.1",
	],
	{ ...processOptions, stdio: "inherit" },
);

const bin = join(home, "node_modules/@deepseek-ai/dsh/lib/bin.js");
const dsh = (...args) =>
	execFileSync(process.execPath, [bin, ...args], processOptions)
		.toString()
		.trim();
const plugin = (...args) => dsh("plugin", "--profile", "web", ...args);
assert.equal(dsh("--version"), "0.4.0-alpha.1");
plugin("add", ...archives);
const workspace = join(home, "workspace");
mkdirSync(workspace);

async function web(callback, model) {
	const child = spawn(
		process.execPath,
		[bin, "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
		{
			cwd: home,
			env: model
				? { ...env, DEEPSEEK_BASE_URL: model, DEEPSEEK_API_KEY: "mock-key" }
				: env,
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	const close = once(child, "close");
	let output = "";
	const launch = Promise.withResolvers();
	for (const stream of [child.stdout, child.stderr]) {
		stream.setEncoding("utf8");
		stream.on("data", (text) => {
			output += text;
			const url = /dsh web: (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\s/.exec(
				output,
			)?.[1];
			if (url) launch.resolve(url);
		});
	}
	const startup = setTimeout(
		() => launch.reject(new Error("DSH Web did not start")),
		60_000,
	);
	try {
		const url = await Promise.race([
			launch.promise,
			close.then(([code]) => {
				throw new Error(`DSH Web exited: ${code}`);
			}),
		]);
		clearTimeout(startup);
		await callback(url);
	} catch (error) {
		console.error(output.replace(/token=[^\s&]+/g, "token=[redacted]"));
		throw error;
	} finally {
		clearTimeout(startup);
		if (child.exitCode === null) child.kill();
		await close;
	}
}

async function smokeRunners(page) {
	const field = (role, name) => page.getByRole(role, { name, exact: true });
	const click = (name) => field("button", name).click();
	await click("Runners");
	const repo = field("textbox", "GitHub repository");
	const concurrency = field("spinbutton", "Concurrency");
	const access = field("combobox", "Agent access");
	assert.equal(await repo.inputValue(), "");
	assert.equal(await concurrency.inputValue(), "1");
	assert.equal(await access.inputValue(), "off");
	await repo.fill("octo/demo");
	await concurrency.fill("3");
	await access.selectOption("read");
	await click("Save settings");
	await page.getByText("Settings saved", { exact: true }).waitFor();
	await concurrency.fill("5");
	await rpcFor(page)("ghRunners/save", {
		patch: { concurrency: 2 },
		revision: 1,
	});
	await page.getByText(/Settings changed elsewhere/).waitFor();
	await click("Discard changes");
	assert.equal(await concurrency.inputValue(), "2");
	await click("Start pool");
	const dialog = page.getByRole("dialog");
	assert(await dialog.getByRole("button", { name: "Start pool" }).isDisabled());
	await click("Cancel");
	await click("Check access");
	await page.getByText(/GitHub request failed/).waitFor();
	await click("Plugins");
	await page.getByText("mtmh-gh-runner").first().click();
	assert.equal(await repo.inputValue(), "octo/demo");
}

const browser = await chromium.launch();
try {
	await using model = await toolModel();
	await web(async (url) => {
		const context = await browser.newContext({ locale: "en-US" });
		try {
			const origin = new URL(url).origin;
			await context.route(/^https?:/, (route) =>
				new URL(route.request().url()).origin === origin
					? route.continue()
					: route.abort(),
			);
			const page = await context.newPage();
			assert((await page.goto(url, { waitUntil: "domcontentloaded" })).ok());
			await page
				.getByRole("dialog", { name: "Preview Notice" })
				.getByRole("button", { name: "Continue", exact: true })
				.click();
			await page
				.getByRole("button", { name: "Add workspace", exact: true })
				.click();
			const picker = page.getByRole("dialog", { name: "Select folder" });
			await picker.getByRole("button", { name: "Edit path" }).click();
			const path = picker.getByRole("textbox", { name: "Edit path" });
			await path.fill(workspace);
			await path.press("Enter");
			await picker.getByRole("button", { name: "Open", exact: true }).click();
			const noContract = await fetch(`${origin}/docs/`);
			assert.equal(noContract.status, 200);
			const editor = page
				.locator('[data-composer-input][contenteditable="true"]')
				.first();
			async function openSearch(query, name, target) {
				await editor.click();
				await page.keyboard.type("/docs");
				await page.getByRole("option", { name: /开发者文档/ }).click();
				await page.getByPlaceholder("搜索指南、操作名或请求路径").fill(query);
				const popup = context.waitForEvent("page");
				await page.getByRole("option", { name }).click();
				const docs = await popup;
				await docs.waitForURL(`${origin}${target}`);
				return docs;
			}
			const docs = await openSearch("API", /API 参考/, "/docs/api");
			await docs
				.getByRole("heading", { name: "API 参考", exact: true })
				.waitFor();
			await docs.getByText(/OpenAPI 契约不可用/).waitFor();
			await docs.close();
			console.log(
				"Installed docs: /docs opens the public web page without an OpenAPI provider",
			);
			await context.route(`${origin}/openapi.json`, (route) =>
				route.fulfill({
					json: {
						openapi: "3.1.0",
						info: { title: "Smoke", version: "1.0" },
						paths: {
							"/fixture": {
								get: {
									operationId: "fixtureOperation",
									responses: { 200: { description: "OK" } },
								},
							},
						},
					},
				}),
			);
			const operation = await openSearch(
				"fixtureOperation",
				/fixtureOperation/,
				"/docs/api/fixtureOperation",
			);
			await operation
				.getByRole("heading", { name: "GET /fixture", exact: true })
				.waitFor();
			await operation.close();
			console.log(
				"Installed docs: same-origin synthetic OpenAPI operation opens directly",
			);
			await smokePreset(page, model.result);
			console.log(
				"Installed Preset author: native tool returned a draft in official Web",
			);
			await smokeRunners(page);
			console.log(
				"Installed Runners: panel, conflicting edits, start confirmation and plugin settings",
			);
		} finally {
			await context.close();
		}
	}, model.url);
	await using reader = await toolModel({
		type: "tool_use",
		id: "runner-smoke",
		name: "gh_runner_status",
		input: {},
	});
	await web(async (url) => {
		const page = await browser.newPage({ locale: "en-US" });
		try {
			assert((await page.goto(url, { waitUntil: "domcontentloaded" })).ok());
			await smokeRunnerStatus(page, reader);
			console.log(
				"Restarted Runners: standard conversation can read the saved pool but cannot manage it",
			);
		} finally {
			await page.close();
		}
	}, reader.url);
} finally {
	await browser.close();
}

plugin("remove", ...packages);
const [profile] = JSON.parse(plugin("list", "--depth", "0", "--json"));
assert(profile);
for (const name of packages)
	assert(!Object.hasOwn(profile.dependencies ?? {}, name));
await web(async (url) => {
	const response = await fetch(new URL("/docs/search.json", url), {
		redirect: "manual",
	});
	assert.notEqual(
		response.headers.get("content-type")?.split(";", 1)[0],
		"application/json",
	);
	console.log("Removed plugins: the public docs index is no longer served");
});
