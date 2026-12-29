import type { FileAttachmentRef } from "@deepseek-ai/dsh-attachment";

export const privateHeaders = {
	"cache-control": "private, no-store",
	"content-security-policy": "sandbox; default-src 'none'",
	"x-content-type-options": "nosniff",
};

function mediaType(header: Uint8Array) {
	const text = String.fromCharCode(...header);
	if (text.startsWith("\x1a\x45\xdf\xa3") && text.includes("\x42\x82\x84webm"))
		return "video/webm";
	if (text.slice(4, 8) === "ftyp") {
		const size = new DataView(header.buffer).getUint32(0);
		if (size < 16 || size % 4 || size > header.length) return;
		const brand = text.slice(8, 12);
		if (/^M4[AB] $/u.test(brand)) return "audio/mp4";
		if (/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/u.test(brand))
			return "video/mp4";
	}
	if (text.startsWith("RIFF") && text.slice(8, 12) === "WAVE")
		return "audio/wav";
	if (text.startsWith("fLaC") && (header[4] & 127) === 0 && header[7] === 34)
		return "audio/flac";
	if (text.startsWith("OggS\0") && header[5] === 2) {
		const packet = text.slice(27 + header[26]);
		if (packet.startsWith("OpusHead") || packet.startsWith("\x01vorbis"))
			return "audio/ogg";
		if (packet.startsWith("\x80theora")) return "video/ogg";
	}
	if (
		text.startsWith("ID3") &&
		text.length >= 10 &&
		header[3] >= 2 &&
		header[3] <= 4
	)
		return "audio/mpeg";
	if (header[0] === 0xff && header.length >= 7) {
		if ((header[1] & 0xf6) === 0xf0 && ((header[2] >> 2) & 15) <= 12)
			return "audio/aac";
		if (
			(header[1] & 0xe6) === 0xe2 &&
			(header[1] & 0x18) !== 8 &&
			(header[2] & 12) !== 12 &&
			header[2] < 240
		)
			return "audio/mpeg";
	}
	return undefined;
}

function selection(request: Request, size: number) {
	const range = request.headers.get("range");
	if (
		request.method !== "GET" ||
		!range ||
		!/^bytes=/iu.test(range) ||
		request.headers.has("if-range")
	)
		return { start: 0, end: size };
	const match = /^bytes=(\d*)-(\d*)$/iu.exec(range);
	if (!match) return;
	const start = match[1]
		? Number(match[1])
		: Math.max(0, size - Number(match[2]));
	const end =
		match[1] && match[2] ? Math.min(size, Number(match[2]) + 1) : size;
	if (start >= end) return;
	return { start, end, range: `bytes ${start}-${end - 1}/${size}` };
}

export async function fileResponse(
	request: Request,
	ref: FileAttachmentRef,
	download: boolean,
	chunks: AsyncGenerator<Uint8Array, void>,
) {
	const headers = new Headers({ ...privateHeaders, "accept-ranges": "bytes" });
	const part = selection(request, ref.bytes);
	if (!part) {
		headers.set("content-range", `bytes */${ref.bytes}`);
		return new Response(null, { status: 416, headers });
	}
	const { start, end, range } = part;
	const prefix = new Uint8Array(Math.min(ref.bytes, 512));
	const pending: Uint8Array[] = [];
	let size = 0;
	do {
		const { value, done } = await chunks.next();
		if (done) break;
		prefix.set(value.subarray(0, prefix.length - size), size);
		pending.push(value);
		size += value.length;
	} while (size < prefix.length);
	const type = mediaType(prefix);
	const disposition = type && !download ? "inline" : "attachment";
	const filename = encodeURIComponent(ref.name.toWellFormed()).replace(
		/['()*]/gu,
		(c) => `%${c.charCodeAt(0).toString(16)}`,
	);
	headers.set(
		"content-disposition",
		`${disposition}; filename*=UTF-8''${filename}`,
	);
	headers.set("content-type", type ?? "application/octet-stream");
	headers.set("content-length", String(end - start));
	if (range) headers.set("content-range", range);
	if (request.method === "HEAD") {
		await chunks.return();
		return new Response(null, { headers });
	}
	let offset = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				if (request.signal.aborted) {
					await chunks.return();
					throw request.signal.reason;
				}
				for (;;) {
					const chunk = pending.shift() ?? (await chunks.next()).value;
					if (!chunk) return controller.close();
					const from = offset;
					offset += chunk.length;
					if (offset <= start) continue;
					controller.enqueue(
						chunk.subarray(Math.max(0, start - from), end - from),
					);
					if (offset >= end && end < ref.bytes) {
						await chunks.return();
						controller.close();
					}
					return;
				}
			},
			async cancel() {
				await chunks.return();
			},
		},
		{ highWaterMark: 0 },
	);
	return new Response(body, { status: range ? 206 : 200, headers });
}
