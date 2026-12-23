import SettingsController from "@deepseek-ai/dsh-api-settings-controller";
import { RemoteError } from "@deepseek-ai/dsh-typert-protocol";

export default class WorkerSettingsController extends SettingsController {
	override describe() {
		return { ...super.describe(), hasDocument: false };
	}

	override async openSettingsDocument(signal: AbortSignal): Promise<never> {
		if (signal.aborted) {
			throw new RemoteError(
				"gateway/cancelled",
				"Settings document open was aborted.",
				{},
			);
		}
		throw new RemoteError(
			"gateway/bad-request",
			"A native Settings document is not available on Cloudflare.",
			{},
		);
	}
}
