import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES,
  type ImageAttachment,
  type ImageType,
  type ImageUpload,
} from "@mugen/contracts";
import { DATA_DIR } from "./db.ts";

// Images sent with a message are kept with the thread, so the transcript can
// show them again. Agents get them as bytes (Claude, Antigravity) or as a file
// path (Codex).

const ROOT = join(DATA_DIR, "attachments");
const ID = /^[0-9a-f-]{36}$/;
const EXT: Record<ImageType, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

/** An image for the turn that is about to run. */
export interface TurnImage {
  name: string;
  mimeType: ImageType;
  /** Base64 of the file. */
  data: string;
  /** Where the server stored it. */
  path: string;
}

/** The image type the bytes start with, whatever the client called it. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  // RIFF....WEBP
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}

/** A file name safe to show and to log: no folders, no control characters. */
function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);
  return clean || "image";
}

/**
 * Checks and stores the images of one message. Throws, storing nothing, when
 * any of them is not an image Mugen accepts or is too large.
 */
export function saveImages(threadId: string, uploads: ImageUpload[]): { stored: ImageAttachment[]; turn: TurnImage[] } {
  if (!ID.test(threadId)) throw new Error("Unknown thread.");
  if (uploads.length > MAX_IMAGES) throw new Error(`Send at most ${MAX_IMAGES} images with one message.`);
  const checked = uploads.map((upload) => {
    const name = cleanName(upload.name);
    const bytes = Buffer.from(upload.data, "base64");
    if (bytes.length === 0) throw new Error(`${name} is empty.`);
    if (bytes.length > MAX_IMAGE_BYTES) {
      throw new Error(`${name} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
    }
    const mimeType = sniffImage(bytes);
    if (!mimeType) throw new Error(`${name} is not a PNG, JPEG, GIF or WebP image.`);
    return { name, bytes, mimeType };
  });

  const dir = join(ROOT, threadId);
  const stored: ImageAttachment[] = [];
  const turn: TurnImage[] = [];
  for (const { name, bytes, mimeType } of checked) {
    mkdirSync(dir, { recursive: true });
    const id = randomUUID();
    const path = join(dir, id + EXT[mimeType]);
    writeFileSync(path, bytes);
    stored.push({ id, name, mimeType });
    turn.push({ name, mimeType, data: bytes.toString("base64"), path });
  }
  return { stored, turn };
}

/** Removes every image of a thread. */
export function deleteAttachments(threadId: string): void {
  if (!ID.test(threadId)) return;
  rmSync(join(ROOT, threadId), { recursive: true, force: true });
}

/**
 * Serves `/attachments/<threadId>/<id>`. Returns false for other paths. Only
 * ids Mugen made are looked up, so nothing outside the folder can be read.
 */
export function serveAttachment(req: IncomingMessage, res: ServerResponse): boolean {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  const match = /^\/attachments\/([^/]+)\/([^/]+)$/.exec(path);
  if (!match) return false;
  const [, threadId, id] = match;
  const file =
    ID.test(threadId!) && ID.test(id!)
      ? Object.entries(EXT)
          .map(([type, ext]) => ({ type, file: join(ROOT, threadId!, id + ext) }))
          .find((f) => existsSync(f.file))
      : undefined;
  if (!file) {
    res.writeHead(404).end();
    return true;
  }
  res.writeHead(200, {
    "content-type": file.type,
    "x-content-type-options": "nosniff",
    // An image never changes under its id.
    "cache-control": "private, max-age=31536000, immutable",
  });
  res.end(readFileSync(file.file));
  return true;
}
