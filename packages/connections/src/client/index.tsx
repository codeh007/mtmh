import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type { PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots/client";
import {
	QueryClient,
	QueryObserver,
	useInfiniteQuery,
	useMutation,
	useQuery,
} from "@tanstack/react-query";
import { RequestError } from "mtmh-worker-client";
import { useSyncExternalStore } from "react";
import type { ConnectionRecord } from "../connection-contract.js";
import { en, locale, zh } from "../locale.js";
import { connectionResult } from "../navigation.js";
import { Panel, type PanelHost } from "../panel.js";
import type {} from "../session.js";
import { createRequests, type Requests } from "./api.js";
import { createNavigation, type Navigation, panelId } from "./navigation.js";

export const inject = ["slots", "locale", "layout", "gomtmSession"];
const visibilityKey = ["modules"];
const connectionsKey = ["connections"];
const listKey = [...connectionsKey, "list"];
const connection = ({ id, display_name, external_id }: ConnectionRecord) => ({
	id,
	displayName: display_name,
	externalId: external_id,
});

function panelHost(
	queries: QueryClient,
	api: Requests,
	navigation: Navigation,
	signal: AbortSignal,
): PanelHost {
	return {
		usePage() {
			const view = useSyncExternalStore(
				navigation.subscribe,
				navigation.getSnapshot,
			);
			if (!view || signal.aborted) return { kind: "closed" };
			return view.connection
				? { kind: "detail", id: view.connection }
				: { kind: "list", result: view.result };
		},
		Link({ connection, children }) {
			const view = { connection };
			return (
				<a
					href={navigation.href(view)}
					onClick={(event) => {
						if (
							event.defaultPrevented ||
							event.button ||
							event.ctrlKey ||
							event.metaKey ||
							event.shiftKey ||
							event.altKey
						)
							return;
						event.preventDefault();
						navigation.navigate(view);
					}}
				>
					{children}
				</a>
			);
		},
		reopen: () => location.reload(),
		useList() {
			return useInfiniteQuery(
				{
					queryKey: listKey,
					initialPageParam: null as string | null,
					queryFn: ({ pageParam, signal }) => api.list(pageParam, signal),
					getNextPageParam: (page) => page.next,
					select: ({ pages }) =>
						pages.flatMap((page) => page.connections.map(connection)),
				},
				queries,
			);
		},
		useAuthorize() {
			const authorize = useMutation(
				{
					mutationFn: api.authorize,
					onSuccess(url) {
						if (!signal.aborted) location.assign(url);
					},
				},
				queries,
			);
			return {
				disabled: authorize.isPending || authorize.isSuccess,
				failure: authorize.isError
					? connectionResult(
							authorize.error instanceof RequestError
								? authorize.error.code
								: undefined,
						)
					: undefined,
				start: () => authorize.mutate(),
			};
		},
		useDetail(id) {
			return useQuery(
				{
					queryKey: [...connectionsKey, id],
					queryFn: ({ signal }) => api.detail(id, signal),
					select: (row) => ({ ...connection(row), manageUrl: row.manageUrl }),
				},
				queries,
			);
		},
		useDisconnect(id) {
			const disconnect = useMutation(
				{
					mutationFn: () => api.disconnect(id),
					async onSuccess() {
						if (signal.aborted) return;
						await queries.invalidateQueries({ queryKey: listKey });
						if (signal.aborted) return;
						navigation.navigate({}, true);
						queries.removeQueries({ queryKey: [...connectionsKey, id] });
					},
				},
				queries,
			);
			return {
				pending: disconnect.isPending,
				failed: disconnect.isError,
				reset: disconnect.reset,
				disconnect: () => disconnect.mutate(),
			};
		},
	};
}

function PanelIcon({ size }: PropsRuntime<"sidebar.panellist">) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M10 13.5l4-4m-6 3-2 2a3.5 3.5 0 0 0 5 5l3-3a3.5 3.5 0 0 0 0-5m2 0 2-2a3.5 3.5 0 0 0-5-5l-3 3a3.5 3.5 0 0 0 0 5" />
		</svg>
	);
}

export function* apply(
	ctx: Context,
	config?: { sidebar?: boolean | { get(): boolean | undefined } },
) {
	const session = ctx.gomtmSession;
	if (session.signal.aborted) return;
	yield ctx.locale.register(locale, { en, zh });
	yield ctx.slots.inject("main", function* () {
		if (session.signal.aborted) return;
		const grant = new AbortController();
		const queries = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const policy = new QueryObserver(queries, {
			queryKey: visibilityKey,
			queryFn: ({ signal }) =>
				createRequests(session, grant.signal).visible(signal),
		});
		let withdraw: (() => void) | undefined;
		const hide = () => {
			const dispose = withdraw;
			withdraw = undefined;
			dispose?.();
		};
		queries.mount();
		const unsubscribe = policy.subscribe((result) => {
			if (!result.isSuccess || !result.data) {
				hide();
				return;
			}
			if (withdraw || grant.signal.aborted || session.signal.aborted) return;
			const lifetime = new AbortController();
			const signal = AbortSignal.any([
				session.signal,
				grant.signal,
				lifetime.signal,
			]);
			const api = createRequests(session, signal, () => {
				queries.setQueryData(visibilityKey, false);
				void queries.invalidateQueries({ queryKey: visibilityKey });
			});
			const navigation = createNavigation(ctx.layout);
			const host = panelHost(queries, api, navigation, signal);
			const remove = ctx.slots.register(
				{ name: "main", key: panelId, locale },
				({ t }) => <Panel host={host} t={t} back={navigation.close} />,
			);
			const stop = navigation.start();
			const sidebar = config?.sidebar;
			const removeSidebar = (
				typeof sidebar === "boolean"
					? sidebar
					: sidebar?.get() === true
			)
				? ctx.slots.inject("sidebar.panellist", () =>
						ctx.slots.register(
							{
								name: "sidebar.panellist",
								id: panelId,
								label: () => ctx.locale.bind(locale)("title"),
							},
							PanelIcon,
						),
					)
				: undefined;
			withdraw = () => {
				lifetime.abort();
				stop();
				removeSidebar?.();
				remove();
				queries.removeQueries({ queryKey: connectionsKey });
				queries.getMutationCache().clear();
			};
		});
		const cleanup = () => {
			if (grant.signal.aborted) return;
			grant.abort();
			unsubscribe();
			hide();
			queries.unmount();
			queries.clear();
		};
		session.signal.addEventListener("abort", cleanup, { once: true });
		yield () => {
			session.signal.removeEventListener("abort", cleanup);
			cleanup();
		};
	});
}
