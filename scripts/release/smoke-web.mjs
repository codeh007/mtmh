import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
	mkdirSync,
	mkdtempDisposableSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { readArchive } from "./archive.mjs";
import { smokeAuth } from "./smoke-auth.mjs";
import {
	programResult,
	rpcFor,
	smokePreset,
	smokeRunnerStatus,
	toolModel,
	toolOutput,
} from "./tool-smoke.mjs";

const release = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const dshVersion = "0.4.1-alpha.1";
const checked = JSON.parse(readFileSync(join(release, "checked.json"), "utf8"));
const packages = [
	"@mtmh/attachments",
	"@mtmh/auth",
	"@mtmh/docs",
	"@mtmh/gh-runner",
	"@mtmh/plugin-index",
	"@mtmh/profile-export",
	"@mtmh/tool-propose-preset",
	"@mtmh/tunnel",
];
const archives = packages.map((name) => {
	const row = checked.find((row) => row.name === name);
	assert(row, `Missing checked archive: ${name}`);
	const { path, integrity } = readArchive(release, row.file);
	assert.equal(integrity, row.integrity, `Digest mismatch: ${row.file}`);
	return path;
});

using consumer = mkdtempDisposableSync(join(homedir(), ".mtmh-web-"));
const home = consumer.path;
const temp = join(home, "tmp");
mkdirSync(temp);
const blocked = join(home, "blocked");
mkdirSync(blocked);
for (const name of ["gh", "docker"])
	writeFileSync(join(blocked, name), "#!/bin/sh\nexit 123\n", { mode: 0o755 });
const env = {
	PATH: `${blocked}:${process.env.PATH}`,
	HOME: home,
	TMPDIR: temp,
	DSH_HOME: join(home, ".dsh"),
	DSH_AGENTS_HOME: join(home, ".agents"),
	DSH_TELEMETRY_DISABLED: "1",
};
const processOptions = { cwd: home, env, timeout: 420_000 };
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

async function web(scenario, callback) {
	await using model = await toolModel(scenario);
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
		return await callback(page, model, origin);
	} catch (error) {
		console.error(output.replace(/token=[^\s&]+/g, "token=[redacted]"));
		throw error;
	} finally {
		clearTimeout(startup);
		if (child.exitCode === null) child.kill();
		await Promise.all([close, context.close()]);
	}
}

async function smokeAttachment(page, model) {
	const notice = page.getByRole("dialog", { name: "Preview Notice" });
	await page.addLocatorHandler(notice, () =>
		notice.getByRole("button", { name: "Continue", exact: true }).click(),
	);
	await page
		.getByRole("button", { name: "New session", exact: true })
		.last()
		.click();
	const editor = page
		.locator('[data-composer-input][contenteditable="true"]')
		.first();
	await editor.waitFor();
	const name = "notes.txt";
	const text = `Project notes: ${crypto.randomUUID()}`;
	const buffer = Buffer.from(text);
	await page.locator('input[type="file"]').first().setInputFiles({
		name,
		mimeType: "text/plain",
		buffer,
	});
	await page.getByTitle(name).first().waitFor();
	await editor.fill("Read my notes.");
	await page.getByRole("button", { name: "Send message", exact: true }).click();
	const link = page.getByRole("link", { name: `Download ${name}` });
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		link.click(),
	]);
	assert.equal(download.suggestedFilename(), name);
	assert.deepEqual(readFileSync(await download.path()), buffer);
	const output = await toolOutput(model.result, "read_attachment");
	assert.equal(programResult(output), text);
	await page.getByText("Done", { exact: true }).last().waitFor();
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
}

async function smokeSettings(page, origin) {
	const url = `${origin}/indexes/team/index.json`;
	const button = (name) => page.getByRole("button", { name, exact: true });
	await button("Account menu").click();
	await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
	await button("Plugin index").click();
	await page
		.getByRole("textbox", { name: "Private draft (JSON)" })
		.fill(
			JSON.stringify({ format: 1, title: "Reviewed releases", plugins: [] }),
		);
	await button("Save draft").click();
	await button("Publish index").click();
	const dialog = page.getByRole("dialog", { name: "Publish index" });
	await dialog.waitFor();
	assert.equal((await fetch(url, { redirect: "error" })).status, 404);
	await dialog.getByRole("button", { name: "Publish index" }).click();
	await page.getByRole("link", { name: url }).waitFor();
	const index = await fetch(url, { redirect: "error" });
	assert.equal(index.status, 200);
	assert.equal((await index.json()).title, "Reviewed releases");
	console.log("Installed Plugin index: only the confirmed draft is public");

	await button("Customization export").click();
	await rpcFor(page)("settings/update", {
		ns: "agent-loop",
		patch: { maxParallelToolCalls: 1 },
	});
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		button("Download customization").click(),
	]);
	assert.equal(
		download.suggestedFilename(),
		"mtmharness-customization-v1.json",
	);
	const bundle = JSON.parse(readFileSync(await download.path(), "utf8"));
	assert.equal(bundle.kind, "mtmharness.customization");
	assert.equal(bundle.schemaVersion, 1);
	assert(bundle.bundleOrder.includes("@mtmh/profile-export"));
	assert(
		bundle.settings.some(
			({ entryId, fields }) =>
				entryId === "agent-loop" &&
				fields.some(
					({ path, value }) =>
						path.join(".") === "maxParallelToolCalls" && value === 1,
				),
		),
	);
	await page.getByText("Customization downloaded.", { exact: true }).waitFor();
	await button("Remote tunnel").click();
	const code = page.getByLabel("One-time pairing code", { exact: true });
	assert.equal(await code.getAttribute("type"), "password");
	await code.fill("invalid-test-code");
	await button("Pair device").click();
	const confirm = page.getByRole("dialog", { name: "Pair device" });
	assert(
		await confirm.getByRole("button", { name: "Pair device" }).isDisabled(),
	);
	await confirm.getByRole("checkbox").click();
	await confirm.getByRole("button", { name: "Pair device" }).click();
	await page.getByText(/Check the code or generate/).waitFor();
	assert.equal(await code.inputValue(), "");
	console.log(
		"Installed Remote tunnel: confirmed invalid code cleared, not paired",
	);
	await page
		.getByRole("dialog", { name: "Settings" })
		.getByRole("button", { name: "Close", exact: true })
		.click();
	console.log(
		"Installed Customization export: owner downloaded a versioned JSON snapshot",
	);
}

async function smokePlugins(page) {
	const rpc = rpcFor(page);
	const bundles = await rpc("pluginManager/listBundles", {
		options: { names: packages },
	});
	await page.getByRole("button", { name: "Plugins", exact: true }).click();
	for (const name of packages) {
		const bundle = bundles.find((item) => item.name === name);
		assert(
			bundle?.installed && bundle.enabled && !bundle.error,
			`Unavailable plugin: ${name}`,
		);
		const { meta } = bundle;
		assert(
			meta?.icon && !meta.error,
			`${name}: ${meta?.error ?? "missing icon"}`,
		);
		for (const lang of ["en", "zh", "de", "es", "fr", "ja", "pt", "ru"]) {
			assert(
				meta.title?.[lang] && meta.description?.[lang],
				`${name}: missing ${lang} metadata`,
			);
		}
		const [en, zh] = await Promise.all(
			["en-US", "zh-CN"].map((language) =>
				rpc("pluginManager/readBundleDetail", { name, language }),
			),
		);
		assert.equal(en.origin, "locale", `${name}: missing English overview`);
		assert.equal(zh.origin, "locale", `${name}: missing Chinese overview`);
		assert.notEqual(zh.markdown, en.markdown, `${name}: untranslated overview`);
		const title = { name: meta.title.en, exact: true };
		const card = page.getByRole("button", title);
		await card.locator("img").evaluate((image) => image.decode());
		await card.click();
		if (name === "@mtmh/gh-runner") {
			const repo = page.getByRole("textbox", { name: "GitHub repository" });
			assert.equal(await repo.inputValue(), "octo/demo");
		}
		await page
			.getByRole("tablist", title)
			.getByRole("tab", { name: "Overview" })
			.click();
		const previews = page
			.getByRole("tabpanel", { name: "Overview" })
			.getByRole("img");
		await previews.first().waitFor();
		for (const preview of await previews.all()) {
			await preview.evaluate((image) => image.decode());
		}
		console.log(
			`Installed ${name}: localized metadata, icon and overview screenshot`,
		);
	}
}

const browser = await chromium.launch();
try {
	const draft = await web("proposal", async (page, model, origin) => {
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
		const draft = await smokePreset(page, model);
		console.log(
			"Installed Preset author: native tool returned a draft without activating it",
		);
		await smokeSettings(page, origin);
		await smokeRunners(page);
		await smokePlugins(page);
		console.log(
			"Installed Runners: panel, conflicting edits, start confirmation and plugin settings",
		);
		return draft;
	});
	await web("attachment", smokeAttachment);
	console.log(
		"Installed Attachment history: uploaded file matches browser download and tool output",
	);
	await web("runner", async (page, model, origin) => {
		await smokeRunnerStatus(page, model);
		await smokeAuth(page, origin);
	});
	console.log(
		"Restarted Runners: Agent mode can read the saved pool but cannot manage it",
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
	await web("proofreader", async (page, model, origin) => {
		const response = await fetch(`${origin}/docs/search.json`, {
			redirect: "manual",
		});
		assert.notEqual(
			response.headers.get("content-type")?.split(";", 1)[0],
			"application/json",
		);
		console.log("Removed plugins: the public docs index is no longer served");
		const snapshot = await page.request.get(
			`${origin}/api/customization/export`,
		);
		assert.equal(snapshot.status(), 404);
		assert.equal(
			(await page.request.get(`${origin}/api/mtmh/tunnel`)).status(),
			404,
		);
		await smokePreset(page, model);
	});
	console.log(
		"Restarted Web: reviewed preset ran todo_write without Preset author",
	);
} finally {
	await browser.close();
}
