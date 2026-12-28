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
import { presetModel, smokePreset } from "./preset-smoke.mjs";

const release = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const dshVersion = "0.4.0-rc.1";
const checked = JSON.parse(readFileSync(join(release, "checked.json"), "utf8"));
const packages = ["mtmh-docs", "mtmh-tool-propose-preset"];
const archives = packages.map((name) => {
	const row = checked.find((row) => row.name === name);
	assert(row, `Missing checked archive: ${name}`);
	const { path, integrity } = readArchive(release, row.file);
	assert.equal(integrity, row.integrity, `Digest mismatch: ${row.file}`);
	return path;
});

using consumer = mkdtempDisposableSync(join(tmpdir(), "mtmh-web-"));
const home = consumer.path;
const env = {
	PATH: process.env.PATH,
	HOME: home,
	TMPDIR: home,
	DSH_HOME: join(home, ".dsh"),
	DSH_AGENTS_HOME: join(home, ".agents"),
	DSH_TELEMETRY_DISABLED: "1",
};
const processOptions = { cwd: home, env, timeout: 180_000 };
execFileSync(
	"npm",
	[
		"install",
		"--prefix",
		home,
		"--save-exact",
		"--ignore-scripts",
		"--no-audit",
		"--no-fund",
		`@deepseek-ai/dsh@${dshVersion}`,
	],
	{ ...processOptions, stdio: "inherit" },
);

const bin = join(home, "node_modules/@deepseek-ai/dsh/lib/bin.js");
const dsh = (...args) =>
	execFileSync(process.execPath, [bin, ...args], processOptions)
		.toString()
		.trim();
const plugin = (...args) => dsh("plugin", "--profile", "web", ...args);
assert.equal(dsh("--version"), dshVersion);
plugin("add", ...archives);
const workspace = join(home, "workspace");
mkdirSync(workspace);

async function web(preset, callback) {
	await using model = await presetModel(preset);
	const context = await browser.newContext({ locale: "en-US" });
	const child = spawn(
		process.execPath,
		[bin, "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
		{
			cwd: home,
			env: {
				...env,
				DEEPSEEK_BASE_URL: model.url,
				DEEPSEEK_API_KEY: "mock-key",
			},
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
		const origin = new URL(url).origin;
		await context.route(/^https?:/, (route) =>
			new URL(route.request().url()).origin === origin
				? route.continue()
				: route.abort(),
		);
		const page = await context.newPage();
		assert((await page.goto(url, { waitUntil: "domcontentloaded" })).ok());
		await callback(page, origin);
		return await smokePreset(page, model);
	} catch (error) {
		console.error(output.replace(/token=[^\s&]+/g, "token=[redacted]"));
		throw error;
	} finally {
		clearTimeout(startup);
		if (child.exitCode === null) child.kill();
		await Promise.all([close, context.close()]);
	}
}

const browser = await chromium.launch();
try {
	const draft = await web("proposal", async (page, origin) => {
		const context = page.context();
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
	});
	console.log(
		"Installed Preset author: native tool returned a draft without activating it",
	);
	plugin("remove", ...packages);
	const [profile] = JSON.parse(plugin("list", "--depth", "0", "--json"));
	assert(profile);
	for (const name of packages)
		assert(!Object.hasOwn(profile.dependencies ?? {}, name));
	writeFileSync(
		join(env.DSH_HOME, "profiles/web/cordis.patch.yml"),
		JSON.stringify([{ insert: [draft] }]),
	);
	await web("proofreader", async (_page, origin) => {
		const response = await fetch(`${origin}/docs/search.json`, {
			redirect: "manual",
		});
		assert.notEqual(
			response.headers.get("content-type")?.split(";", 1)[0],
			"application/json",
		);
		console.log("Removed plugins: the public docs index is no longer served");
	});
	console.log(
		"Restarted Web: reviewed preset ran todo_write without Preset author",
	);
} finally {
	await browser.close();
}
