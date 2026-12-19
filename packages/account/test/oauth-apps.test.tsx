import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { createTranslator } from "use-intl/core";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { CreateAppBody, OAuthApp } from "../src/client/developer-api.js";
import { OAuthApps } from "../src/client/oauth-apps.js";
import { en } from "../src/client/oauth-apps-locale.js";
import { developerApi } from "./developer-api-fixture.js";

const t = createTranslator({ locale: "en", messages: en });

beforeAll(() => {
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
	};
});
afterAll(() => {
	Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
	Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it.each([false, true])(
	"registers the available app type and forgets the issued secret after dismissal (admin: %s)",
	async (canCreateMcp) => {
		const app: OAuthApp = {
			clientId: canCreateMcp ? "mcp-local" : "oidc-local",
			name: canCreateMcp ? "Memory reader" : "Example client",
			redirectUrls: ["https://client.example.test/auth/callback"],
			tokenEndpointAuthMethod: "client_secret_post",
			kind: canCreateMcp ? "mcp" : "oidc",
		};
		const secret = crypto.randomUUID();
		const register = vi.fn<(body: CreateAppBody) => void>();
		let items: OAuthApp[] = [];
		vi.stubGlobal("fetch", () =>
			Response.json({
				issuer: location.origin,
				scopes_supported: ["openid", "profile"],
			}),
		);
		const client = developerApi(async (path, init) => {
			if (path !== "/api/identity/oauth-apps")
				throw new Error("Unexpected operation");
			if (init?.method === "GET")
				return Response.json({ items, canCreate: true, canCreateMcp });
			if (init?.method !== "POST") throw new Error("Unexpected operation");
			register(JSON.parse(String(init.body)));
			items = [app];
			return Response.json({ app, clientSecret: secret });
		});
		const queries = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		render(
			<QueryClientProvider client={queries}>
				<OAuthApps client={client} t={t} />
			</QueryClientProvider>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Register app" }),
		);
		const registration = within(
			screen.getByRole("dialog", { name: "Register app" }),
		);
		fireEvent.change(registration.getByLabelText("App name"), {
			target: { value: app.name },
		});
		if (canCreateMcp) {
			const kind = screen.getByLabelText("App type");
			expect(kind).toHaveProperty("value", "oidc");
			fireEvent.change(kind, { target: { value: "mcp" } });
		} else {
			expect(screen.queryByLabelText("App type")).toBeNull();
		}
		fireEvent.change(screen.getByLabelText("Callback URLs"), {
			target: { value: app.redirectUrls[0] },
		});
		fireEvent.click(registration.getByRole("button", { name: "Register app" }));
		const issued = await screen.findByRole("dialog", { name: "Client secret" });
		expect(within(issued).getByLabelText("Client secret")).toHaveProperty(
			"value",
			secret,
		);
		expect(register).toHaveBeenCalledWith({
			name: app.name,
			redirectUrls: app.redirectUrls,
			tokenEndpointAuthMethod: app.tokenEndpointAuthMethod,
			...(canCreateMcp ? { kind: "mcp" } : {}),
		});
		fireEvent.click(within(issued).getByRole("button", { name: "Done" }));
		await waitFor(() => {
			expect(screen.queryByDisplayValue(secret)).toBeNull();
			const data = [
				...queries.getQueryCache().getAll(),
				...queries.getMutationCache().getAll(),
			].map(({ state }) => state.data);
			expect(JSON.stringify(data).includes(secret)).toBe(false);
		});
	},
);
