import {
  IMAGE_QUALITY,
  MAX_IMAGE_EDGE,
  isAcceptedMimeType,
} from "@/lib/attachments/constants";

/**
 * Browser-side image compression.
 *
 * Uses canvas rather than a library: the whole job is decode, scale, re-encode,
 * and every browser this app supports can encode WebP natively. Adding a
 * dependency for it would cost bundle size to do the same three calls.
 *
 * Compressing HERE rather than on the server is what makes the upload path
 * cheap. The bytes go straight from the browser to Supabase Storage, so they
 * never occupy a Server Action body — which defaults to a 1 MB limit — and are
 * never paid for twice in bandwidth.
 *
 * Browser-only: it touches `createImageBitmap`, `document` and `canvas`, so it
 * may only be imported from a Client Component.
 */

export type CompressedImage = {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  /** Bytes of the file the user picked, for reporting what was saved. */
  originalSize: number;
  /** True when re-encoding would have made the file bigger, so it was kept. */
  keptOriginal: boolean;
};

export class ImageCompressionError extends Error {}

/**
 * Resize to fit `MAX_IMAGE_EDGE` and re-encode as WebP.
 *
 * Returns the ORIGINAL file untouched when compression does not actually help.
 * A 30 KB WebP screenshot re-encoded at quality 0.78 usually comes out larger,
 * and storing the bigger one would defeat the point.
 */
export async function compressImage(file: File): Promise<CompressedImage> {
  if (!isAcceptedMimeType(file.type)) {
    throw new ImageCompressionError(`${file.type || "That file"} is not a supported image.`);
  }

  const keepOriginal = (width: number, height: number): CompressedImage => ({
    blob: file,
    mimeType: file.type,
    width,
    height,
    originalSize: file.size,
    keptOriginal: true,
  });

  let bitmap: ImageBitmap;
  try {
    // `from-image` applies EXIF orientation, without which photos taken in
    // portrait arrive on their side — the canvas ignores the tag otherwise.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImageCompressionError(
      "That image could not be read. It may be corrupt or an unsupported format.",
    );
  }

  try {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return keepOriginal(bitmap.width, bitmap.height);

    // Best-quality downscaling; the default is noticeably rougher on the fine
    // text that makes up most of a screenshot.
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);

    const encoded = await toBlob(canvas, "image/webp", IMAGE_QUALITY);

    // A browser that cannot encode WebP hands back a PNG instead of failing, so
    // trust the type on the blob rather than the type that was requested.
    if (!encoded || encoded.type !== "image/webp") {
      const jpeg = await toBlob(canvas, "image/jpeg", IMAGE_QUALITY);
      if (!jpeg || jpeg.type !== "image/jpeg" || jpeg.size >= file.size) {
        return keepOriginal(bitmap.width, bitmap.height);
      }
      return {
        blob: jpeg,
        mimeType: "image/jpeg",
        width,
        height,
        originalSize: file.size,
        keptOriginal: false,
      };
    }

    if (encoded.size >= file.size) return keepOriginal(bitmap.width, bitmap.height);

    return {
      blob: encoded,
      mimeType: "image/webp",
      width,
      height,
      originalSize: file.size,
      keptOriginal: false,
    };
  } finally {
    // Frees the decoded bitmap immediately instead of waiting for GC. Five
    // full-size photos held at once is real memory on a phone.
    bitmap.close();
  }
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Swap the extension to match what was actually encoded. */
export function storedFileName(original: string, mimeType: string): string {
  const base = original.replace(/\.[^.]+$/, "") || "image";
  const extension =
    mimeType === "image/webp" ? "webp" : mimeType === "image/png" ? "png" : "jpg";
  return `${base}.${extension}`;
}
