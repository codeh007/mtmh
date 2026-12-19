import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { appServicesPanel } from "../navigation.js";
import type {} from "../session.js";
import { codeOf, createRequests } from "./api.js";
import { messages, ns } from "./locale.js";
import { Panel } from "./panel.js";
import { createNavigation } from "./panel-navigation.js";

export const inject = ["slots", "locale", "layout", "gomtmSession"];

export function* apply(ctx: Context) {
	const session = ctx.gomtmSession;
	if (session.signal.aborted) return;
	yield ctx.locale.register(ns, messages);
	yield ctx.slots.inject("main", function* () {
		if (session.signal.aborted) return;
		const lifetime = new AbortController();
		const api = createRequests(session, lifetime.signal);
		const queries = new QueryClient({
			defaultOptions: {
				queries: { retry: false, gcTime: 0 },
				mutations: {
					gcTime: 0,
					onError(error) {
						if (codeOf(error) === "host_unavailable")
							void queries.invalidateQueries({ queryKey: api.hosts.queryKey });
					},
				},
			},
		});
		const navigation = createNavigation(ctx.layout);
		yield ctx.slots.register(
			{ name: "main", key: appServicesPanel, locale: ns },
			({ t }) => (
				<QueryClientProvider client={queries}>
					<Panel
						api={api}
						grant={session.signal}
						t={t}
						navigation={navigation}
						language={ctx.locale.getSnapshot().active}
					/>
				</QueryClientProvider>
			),
		);
		const stop = navigation.start();
		api.signal.addEventListener(
			"abort",
			() => {
				stop();
				queries.clear();
			},
			{ once: true },
		);
		yield () => lifetime.abort();
	});
}
