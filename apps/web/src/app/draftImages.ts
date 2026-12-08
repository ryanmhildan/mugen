import { useCallback, useEffect, useRef, useState } from "react";
import { pickImages, readImages, type DraftImage } from "./images.ts";

/** Images attached in a composer, with their thumbnails freed when they go. */
export function useDraftImages() {
  const [images, setImages] = useState<DraftImage[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const live = useRef(images);
  live.current = images;
  useEffect(() => () => live.current.forEach((i) => URL.revokeObjectURL(i.url)), []);

  const add = useCallback(async (files: File[]) => {
    const { accepted, note } = pickImages(files, live.current.length);
    setNote(note);
    if (!accepted.length) return;
    try {
      const read = await readImages(accepted);
      setImages((list) => [...list, ...read]);
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  }, []);
  const remove = useCallback((key: string) => {
    setNote(null);
    setImages((list) => {
      const gone = list.find((i) => i.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return list.filter((i) => i.key !== key);
    });
  }, []);
  const clear = useCallback(() => {
    setNote(null);
    setImages((list) => {
      list.forEach((i) => URL.revokeObjectURL(i.url));
      return [];
    });
  }, []);
  return { images, note, add, remove, clear };
}

export type DraftImages = ReturnType<typeof useDraftImages>;
