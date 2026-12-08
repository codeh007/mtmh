import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type { ComponentType, ReactNode } from "react";
import type { ConnectionResult } from "./locale.js";

export type Connection = {
	id: string;
	displayName: string;
	externalId: string;
};

export type ConnectionDetail = Connection & {
	manageUrl: string | null;
};

export type ConnectionsPage =
	| { kind: "closed" }
	| { kind: "denied" }
	| { kind: "list"; result?: ConnectionResult }
	| { kind: "detail"; id: string };

export type ReadState<T> = {
	data?: T;
	status: "pending" | "success" | "error";
	refetch(): void;
};

export type ConnectionsHost = {
	panelId: MainPanelId;
	mount(register: () => () => void): () => void;
	usePage(): ConnectionsPage;
	Link: ComponentType<{ connection?: string; children: ReactNode }>;
	reopen(): void;
	useList(): ReadState<readonly Connection[]> & {
		hasNextPage: boolean;
		isFetching: boolean;
		fetchNextPage(): void;
	};
	useAuthorize(): {
		disabled: boolean;
		failure?: ConnectionResult;
		start(): void;
	};
	useDetail(id: string): ReadState<ConnectionDetail>;
	useDisconnect(id: string): {
		pending: boolean;
		failed: boolean;
		reset(): void;
		disconnect(): void;
	};
};
