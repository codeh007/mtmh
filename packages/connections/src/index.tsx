import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type { ConnectionsHost } from "./host.js";
import { en, locale, zh } from "./locale.js";
import { Panel } from "./panel.js";

export type {
	Connection,
	ConnectionDetail,
	ConnectionsHost,
	ConnectionsPage,
	ReadState,
} from "./host.js";
export type { ConnectionResult } from "./locale.js";

export const inject = ["slots", "locale", "layout"];

export function apply(ctx: Context, host: ConnectionsHost): void {
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	ctx.slots.inject("main", () =>
		host.mount(() =>
			ctx.slots.register(
				{ name: "main", key: host.panelId, locale },
				({ t }) => (
					<Panel host={host} t={t} back={() => ctx.layout.selectPanel(null)} />
				),
			),
		),
	);
}
