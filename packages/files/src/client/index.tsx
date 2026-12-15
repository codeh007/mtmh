import type { Context, Fiber } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-directory-picker-browse/client";
import { Button } from "@deepseek-ai/dsh-client-ui-primitives/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {
	PropsLocale,
	PropsRenderFactories,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import type { DirectoryFlowSlotName } from "@deepseek-ai/dsh-client-ui-workspace/client";
import { useState, useSyncExternalStore } from "react";
import type { ProjectFilesHost, ProjectFilesOperations } from "../host.js";
import { ProjectPickerDialog } from "./components.js";
import type {} from "./context.js";
import { en, locale, zh } from "./locale.js";

export type { ProjectFilesHost } from "../host.js";
export { en, locale, zh } from "./locale.js";

export const inject = ["slots", "locale", "gomtmProjectFiles"];

type FlowProps = PropsRuntime<DirectoryFlowSlotName> &
	PropsRenderFactories &
	PropsLocale<typeof locale> & {
		host: ProjectFilesHost;
	};

function ProjectPickerWithBrowse(
	props: Omit<FlowProps, "host"> & { host: ProjectFilesOperations },
) {
	const [browsing, setBrowsing] = useState(false);
	if (browsing) {
		return props.renderFactorySlot(
			"directory.browser.web",
			{
				open: props.open,
				busy: props.busy,
				onPicked: props.onPicked,
				onCancel: () => setBrowsing(false),
				onError: props.onError,
			},
			{ fallback: null },
		);
	}
	return (
		<ProjectPickerDialog
			host={props.host}
			busy={props.busy}
			onPicked={props.onPicked}
			onCancel={props.onCancel}
			onBrowse={() => setBrowsing(true)}
			t={props.t}
		/>
	);
}

function ProjectPickerFlow({
	canBrowseDirectories,
	...props
}: Omit<FlowProps, "host"> & {
	host: ProjectFilesOperations;
	canBrowseDirectories: boolean;
}) {
	return canBrowseDirectories ? (
		<ProjectPickerWithBrowse {...props} />
	) : (
		<ProjectPickerDialog
			host={props.host}
			busy={props.busy}
			onPicked={props.onPicked}
			onCancel={props.onCancel}
			t={props.t}
		/>
	);
}

function ProjectDirectoryFlow(props: FlowProps) {
	const canBrowseDirectories = useSyncExternalStore(
		props.host.directoryBrowse.subscribe,
		props.host.directoryBrowse.getSnapshot,
	);
	if (!props.open) return null;
	return props.host.withStorage(
		(host) => (
			<ProjectPickerFlow
				{...props}
				host={host}
				canBrowseDirectories={canBrowseDirectories}
			/>
		),
		<Button onClick={props.onCancel}>{props.t("close")}</Button>,
	);
}

export function apply(
	ctx: Context &
		Pick<Fiber, "effect"> & { gomtmProjectFiles: ProjectFilesHost },
) {
	ctx.effect(() => ctx.locale.register(locale, { en, zh }));
	for (const name of [
		"sidebar.workspaces.directoryFlow",
		"conversation.hero.workspace.directoryFlow",
		"workspace.picker.directoryFlow",
	] as const) {
		ctx.slots.inject(name, () =>
			ctx.slots.register({ name, locale }, (props) => (
				<ProjectDirectoryFlow {...props} host={ctx.gomtmProjectFiles} />
			)),
		);
	}
}
