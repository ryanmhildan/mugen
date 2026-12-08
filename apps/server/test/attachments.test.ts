import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_IMAGE_BYTES, MAX_IMAGES, type StoredEvent } from "@mugen/contracts";
import { deleteAttachments, saveImages, serveAttachment, sniffImage, type TurnImage } from "../src/attachments.ts";
import { transcriptContext } from "../src/handoff.ts";
import { acpPrompt } from "../src/providers/antigravity.ts";
import { codexInput } from "../src/providers/codex.ts";
import { claudeMessage } from "../src/providers/claude.ts";

// The smallest valid starts of each format; the server only reads the header.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = Buffer.from("GIF89a\u0001\u0000\u0001\u0000", "latin1");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const upload = (bytes: Buffer, name = "shot.png", mimeType = "image/png") => ({ name, mimeType, data: bytes.toString("base64") });

test("the image type comes from the bytes", () => {
  assert.equal(sniffImage(PNG), "image/png");
  assert.equal(sniffImage(JPEG), "image/jpeg");
  assert.equal(sniffImage(GIF), "image/gif");
  assert.equal(sniffImage(WEBP), "image/webp");
  assert.equal(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(sniffImage(Buffer.from("RIFF\0\0\0\0WAVE")), null);
});

test("saved images are stored under the thread with the sniffed type", () => {
  const thread = randomUUID();
  // The client says JPEG; the bytes are PNG, and the bytes win.
  const { stored, turn } = saveImages(thread, [upload(PNG, "../../etc/a.png", "image/jpeg"), upload(GIF, "", "image/gif")]);
  assert.equal(stored.length, 2);
  assert.deepEqual(stored.map((s) => [s.name, s.mimeType]), [["a.png", "image/png"], ["image", "image/gif"]]);
  assert.ok(turn[0]!.path.endsWith(`${stored[0]!.id}.png`));
  assert.deepEqual(readFileSync(turn[0]!.path), PNG);
  assert.equal(turn[1]!.data, GIF.toString("base64"));
  deleteAttachments(thread);
  assert.equal(existsSync(turn[0]!.path), false);
});

test("refused images store nothing", () => {
  const thread = randomUUID();
  assert.throws(() => saveImages(thread, [upload(PNG), upload(Buffer.from("not an image"), "notes.txt")]), /notes\.txt is not a PNG/);
  assert.throws(() => saveImages(thread, [upload(Buffer.alloc(0))]), /empty/);
  const big = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]);
  assert.throws(() => saveImages(thread, [upload(big)]), /larger than 5 MB/);
  assert.throws(() => saveImages(thread, Array.from({ length: MAX_IMAGES + 1 }, () => upload(PNG))), /at most 4/);
  assert.throws(() => saveImages("../x", [upload(PNG)]), /Unknown thread/);
  const { turn } = saveImages(thread, [upload(PNG)]);
  // Only the one good save is in the folder.
  assert.equal(existsSync(turn[0]!.path), true);
  deleteAttachments(thread);
});

/** Calls serveAttachment with a fake request and collects the answer. */
function get(url: string) {
  const out: { handled: boolean; status?: number; headers?: Record<string, string>; body?: Buffer } = { handled: false };
  const res = {
    writeHead(status: number, headers?: Record<string, string>) {
      out.status = status;
      out.headers = headers;
      return this;
    },
    end(body?: Buffer) {
      out.body = body;
      return this;
    },
  } as unknown as ServerResponse;
  out.handled = serveAttachment({ url } as IncomingMessage, res);
  return out;
}

test("stored images are served by id and nothing else is", () => {
  const thread = randomUUID();
  const { stored } = saveImages(thread, [upload(JPEG, "photo.jpg", "image/jpeg")]);
  const ok = get(`/attachments/${thread}/${stored[0]!.id}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers?.["content-type"], "image/jpeg");
  assert.equal(ok.headers?.["x-content-type-options"], "nosniff");
  assert.deepEqual(ok.body, JPEG);

  assert.equal(get(`/attachments/${thread}/${randomUUID()}`).status, 404);
  assert.equal(get(`/attachments/${thread}/..%2F..%2Fmugen.db`).status, 404);
  // The URL parser resolves the dots, so this is no attachment path at all.
  assert.equal(get(`/attachments/../${stored[0]!.id}`).handled, false);
  assert.equal(get("/assets/index.js").handled, false);
  deleteAttachments(thread);
  assert.equal(get(`/attachments/${thread}/${stored[0]!.id}`).status, 404);
});

const image: TurnImage = { name: "shot.png", mimeType: "image/png", data: "iVBO", path: "C:\\data\\shot.png" };

test("each agent gets the images in its own format, before the text", async () => {
  assert.deepEqual(acpPrompt({ text: "What is this?", images: [image] }), [
    { type: "image", mimeType: "image/png", data: "iVBO" },
    { type: "text", text: "What is this?" },
  ]);
  assert.deepEqual(codexInput({ text: "What is this?", images: [image] }), [
    { type: "localImage", path: "C:\\data\\shot.png" },
    { type: "text", text: "What is this?", text_elements: [] },
  ]);
  const messages = [];
  for await (const m of claudeMessage({ text: "What is this?", images: [image] })) messages.push(m);
  assert.deepEqual(messages, [
    {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBO" } },
          { type: "text", text: "What is this?" },
        ],
      },
    },
  ]);
  // A message of only images sends no empty text block; text alone stays as it was.
  assert.deepEqual(acpPrompt({ text: "", images: [image] }), [{ type: "image", mimeType: "image/png", data: "iVBO" }]);
  assert.deepEqual(codexInput({ text: "hi" }), [{ type: "text", text: "hi", text_elements: [] }]);
});

test("a handoff names the images the user sent", () => {
  const events: StoredEvent[] = [
    { seq: 1, at: "2026-12-09T10:00:00.000Z", event: { kind: "user", text: "Fix this layout", images: [{ id: randomUUID(), name: "bug.png", mimeType: "image/png" }] } },
    { seq: 2, at: "2026-12-09T10:00:01.000Z", event: { kind: "assistant", text: "Done." } },
  ];
  assert.match(transcriptContext(events) ?? "", /## User\nFix this layout\n\[image: bug\.png\]/);
});
