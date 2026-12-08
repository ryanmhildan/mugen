import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES, type ImageUpload } from "@mugen/contracts";

/** An image waiting in the composer. `url` is an object URL for its thumbnail. */
export interface DraftImage extends ImageUpload {
  key: string;
  url: string;
}

const MB = MAX_IMAGE_BYTES / 1024 / 1024;

/**
 * Which of these files can join the `count` images already attached, and why
 * the others can't. Only metadata is checked here; the server checks the bytes.
 */
export function pickImages<F extends { name: string; type: string; size: number }>(
  files: F[],
  count: number,
): { accepted: F[]; note: string | null } {
  const accepted: F[] = [];
  const notes: string[] = [];
  for (const file of files) {
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
      notes.push(`${file.name || "That file"} is not a PNG, JPEG, GIF or WebP image.`);
    } else if (file.size > MAX_IMAGE_BYTES) {
      notes.push(`${file.name || "That image"} is larger than ${MB} MB.`);
    } else if (count + accepted.length >= MAX_IMAGES) {
      notes.push(`Attach at most ${MAX_IMAGES} images to one message.`);
      break;
    } else {
      accepted.push(file);
    }
  }
  return { accepted, note: notes[0] ?? null };
}

/** Base64 of a file, without the data URL prefix. */
function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

let next = 0;

/** Reads the accepted files into draft images. */
export async function readImages(files: File[]): Promise<DraftImage[]> {
  return Promise.all(
    files.map(async (file) => ({
      key: `img-${++next}`,
      // A pasted screenshot is called image.png; keep that, it is what users expect.
      name: file.name || "image.png",
      mimeType: file.type,
      data: await base64(file),
      url: URL.createObjectURL(file),
    })),
  );
}

/** What goes on the wire: the draft without its thumbnail URL. */
export const toUploads = (images: DraftImage[]): ImageUpload[] =>
  images.map(({ name, mimeType, data }) => ({ name, mimeType, data }));

/** Where the server serves an image stored with a message. */
export const attachmentUrl = (threadId: string, id: string) =>
  `/attachments/${encodeURIComponent(threadId)}/${encodeURIComponent(id)}`;
