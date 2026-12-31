import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
	type Browser,
	type BrowserContext,
	chromium,
	type Page,
} from "playwright-core";
import { Control } from "./control.ts";

function publicUrl(url: string) {
	const parsed = URL.parse(url);
	if (!parsed) return "";
	return ["https:", "http:"].includes(parsed.protocol)
		? parsed.origin + parsed.pathname
		: parsed.protocol;
}
export class BrowserSession extends EventEmitter {
	readonly pages = new Map<string, Page>();
	private readonly titles = new Map<Page, string>();
	private readonly publish: (id: string) => void;
	private readonly signal: AbortSignal;
	readonly control = new Control(() => this.emit("change"));
	private browser?: Browser;
	private context?: BrowserContext;
	private closing?: Promise<void>;
	active: string | null = null;
	generation: string = "";
	constructor(signal: AbortSignal, publish: (id: string) => void) {
		super();
		this.signal = signal;
		this.publish = publish;
	}
	get epoch() {
		return this.control.epoch;
	}
	id(page: Page) {
		for (const [id, item] of this.pages) if (item === page) return id;
		throw new Error("Page has closed.");
	}
	select(tabId: string) {
		const page = this.pages.get(tabId);
		if (!page || page.isClosed())
			throw new Error("Tab closed or unknown. List tabs again.");
		if (this.active !== tabId) {
			this.active = tabId;
			this.emit("change");
		}
		return page;
	}
	describe() {
		return Array.from(this.pages, ([id, page]) => ({
			id,
			title: this.titles.get(page) ?? "",
			url: publicUrl(page.url()),
		}));
	}
	private track(page: Page) {
		const id = randomUUID();
		this.pages.set(id, page);
		page.once("close", () => {
			if (!this.pages.delete(id)) return;
			this.titles.delete(page);
			if (this.active === id)
				this.active = this.pages.keys().next().value ?? null;
			this.emit("change");
		});
		page.once("crash", () => void page.close().catch(() => {}));
		const update = () =>
			void page
				.title()
				.then((title) => {
					if (this.pages.has(id)) {
						this.titles.set(page, title.slice(0, 256));
						this.emit("change");
					}
				})
				.catch(() => {});
		page.on("framenavigated", (frame) => {
			if (frame !== page.mainFrame()) return;
			if (!/^(https?:|about:blank$)/.test(frame.url())) {
				void page.close().catch(() => {});
				return;
			}
			this.titles.delete(page);
			this.emit("change");
			update();
		});
		page.on("load", update);
		this.select(id);
		update();
	}
	async open() {
		await this.closing;
		this.signal.throwIfAborted();
		if (!this.context) {
			const browser = await chromium
				.launch({
					channel: "chrome",
					headless: true,
					chromiumSandbox: true,
					handleSIGINT: false,
					handleSIGTERM: false,
					handleSIGHUP: false,
					env: {
						PATH: process.env.PATH,
						HOME: process.env.HOME,
						LANG: process.env.LANG,
					},
				})
				.catch(() => {
					throw new Error(
						"Cannot launch Google Chrome. Install Chrome stable on the Host and check browser sandbox support.",
					);
				});
			try {
				this.signal.throwIfAborted();
				const context = await browser.newContext({
					viewport: { width: 1280, height: 800 },
					acceptDownloads: false,
					serviceWorkers: "block",
				});
				this.signal.throwIfAborted();
				context.setDefaultTimeout(10000);
				context.on("page", (page) => {
					if (context === this.context && !page.isClosed()) this.track(page);
				});
				this.context = context;
				this.browser = browser;
				this.generation = randomUUID();
				browser.once("disconnected", () => {
					if (this.browser === browser) this.clear();
				});
				this.publish(this.generation);
			} catch (error) {
				await browser.close();
				throw error;
			}
		}
		return this.context.newPage();
	}
	private clear() {
		this.context = undefined;
		this.browser = undefined;
		this.pages.clear();
		this.titles.clear();
		this.active = null;
		this.generation = "";
		this.publish("");
		this.emit("end");
		this.control.reset();
	}
	async close() {
		if (this.closing) return this.closing;
		const browser = this.browser;
		if (!browser) return;
		this.clear();
		this.closing = browser.close().finally(() => {
			this.closing = undefined;
		});
		await this.closing;
	}
}
