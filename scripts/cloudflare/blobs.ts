import { hash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function blobStore(dist: string) {
	const blobs = join(dist, "blobs");
	await rm(blobs, { recursive: true, force: true });
	await mkdir(blobs, { recursive: true });
	return async (contents: string | Uint8Array) => {
		const id = hash("sha256", contents);
		await writeFile(join(blobs, id), contents);
		return id;
	};
}
