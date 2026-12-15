import type { ProjectFilesHost } from "../host.js";

declare module "@deepseek-ai/cordis" {
	interface Context {
		gomtmProjectFiles: ProjectFilesHost;
	}
}
