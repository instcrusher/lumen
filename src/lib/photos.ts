const MAX_EDGE = 1024;
const MAX_DATA_URL = 1_500_000;

async function drawCompressed(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not read that photo");
  ctx.drawImage(source, 0, 0, w, h);
  let url = canvas.toDataURL("image/jpeg", 0.82);
  if (url.length > MAX_DATA_URL) url = canvas.toDataURL("image/jpeg", 0.66);
  if (url.length > MAX_DATA_URL) throw new Error("That photo is still too large");
  return url;
}

export async function fileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Use a JPEG, PNG, or WebP photo");
  }
  try {
    const bitmap = await createImageBitmap(file);
    try {
      return await drawCompressed(bitmap, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  } catch (error) {
    if (error instanceof Error && error.message === "That photo is still too large") throw error;
    throw new Error("That photo format isn’t supported. Try JPEG or PNG.");
  }
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    return await drawCompressed(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}
