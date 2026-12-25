import { createServerFn } from "@tanstack/react-start";
import { isFrameId, isResolutionId, type FrameId, type ResolutionId } from "@/lib/frames";

const HOUR_MS = 60 * 60 * 1000;
const PER_IP = 40;
const GLOBAL_MAX = 120;
const MIN_GAP_MS = 2500;
const MAX_IMAGES = 5;
const MAX_DATA_URL = 1_600_000;

const recentByIp = new Map<string, number[]>();
let globalHits: number[] = [];

export type ImagineInput = {
  prompt: string;
  aspectRatio: FrameId;
  resolution: ResolutionId;
  images: string[];
};

export type ImagineResult =
  | { ok: true; dataUrl: string; mime: string }
  | { ok: false; reason: "credits" | "declined" | "busy" | "unavailable" | "invalid"; message: string };

function parseInput(input: unknown): ImagineInput | { ok: false; reason: "invalid"; message: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, reason: "invalid", message: "That request could not be read." };
  }
  const raw = input as Record<string, unknown>;
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (prompt.length < 2 || prompt.length > 1200) {
    return { ok: false, reason: "invalid", message: "Write a prompt between 2 and 1200 characters." };
  }
  const aspectRatio: FrameId = isFrameId(raw.aspectRatio) ? raw.aspectRatio : "1:1";
  const resolution: ResolutionId = isResolutionId(raw.resolution) ? raw.resolution : "1k";
  const incoming = Array.isArray(raw.images) ? raw.images : [];
  if (incoming.length > MAX_IMAGES) {
    return { ok: false, reason: "invalid", message: "Use up to five photos." };
  }
  const images: string[] = [];
  for (const item of incoming) {
    if (typeof item !== "string" || !/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(item)) {
      return { ok: false, reason: "invalid", message: "Photos must be JPEG, PNG, or WebP." };
    }
    if (item.length > MAX_DATA_URL) {
      return { ok: false, reason: "invalid", message: "A photo is too large. Try a smaller one." };
    }
    images.push(item);
  }
  return { prompt, aspectRatio, resolution, images };
}

function takeSlot(ip: string): boolean {
  const now = Date.now();
  const prune = (stamps: number[]) => stamps.filter((stamp) => now - stamp < HOUR_MS);
  globalHits = prune(globalHits);
  const mine = prune(recentByIp.get(ip) ?? []);
  const last = mine.at(-1);
  if (globalHits.length >= GLOBAL_MAX || mine.length >= PER_IP || (last !== undefined && now - last < MIN_GAP_MS)) {
    recentByIp.set(ip, mine);
    return false;
  }
  mine.push(now);
  globalHits.push(now);
  recentByIp.set(ip, mine);
  return true;
}

type ImageItem = { url?: string; b64_json?: string };

async function imageToDataUrl(item: ImageItem): Promise<{ dataUrl: string; mime: string }> {
  if (item.b64_json) {
    const raw = item.b64_json;
    if (raw.startsWith("data:")) {
      const mime = raw.slice(5, raw.indexOf(";")) || "image/jpeg";
      return { dataUrl: raw, mime };
    }
    return { dataUrl: `data:image/jpeg;base64,${raw}`, mime: "image/jpeg" };
  }
  if (!item.url) throw new Error("empty");
  const response = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("fetch");
  const mime = response.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  if (!mime.startsWith("image/")) throw new Error("type");
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > 12_000_000) throw new Error("size");
  return { dataUrl: `data:${mime};base64,${Buffer.from(buffer).toString("base64")}`, mime };
}

function failureFromApi(status: number, body: string): ImagineResult {
  let code = "";
  let message = body;
  try {
    const parsed = JSON.parse(body) as { code?: string; error?: string; message?: string };
    code = parsed.code ?? "";
    message = parsed.error || parsed.message || body;
  } catch {
    /* plain text */
  }
  const haystack = `${code} ${message}`.toLowerCase();
  if (haystack.includes("spending-limit") || haystack.includes("credit") || haystack.includes("subscription")) {
    return {
      ok: false,
      reason: "credits",
      message: "This studio is connected, but the image account has no credits left.",
    };
  }
  if (
    status === 400 &&
    (haystack.includes("moderation") ||
      haystack.includes("content") ||
      haystack.includes("safety") ||
      haystack.includes("policy") ||
      haystack.includes("violat"))
  ) {
    return {
      ok: false,
      reason: "declined",
      message: "That request was declined. Try a different description.",
    };
  }
  if (status === 429 || status >= 500) {
    return { ok: false, reason: "busy", message: "The studio is busy. Wait a moment and try again." };
  }
  return { ok: false, reason: "unavailable", message: "The picture didn’t come through. Try again." };
}

async function postImagine(path: string, body: unknown, apiKey: string): Promise<Response> {
  const run = () =>
    fetch(`https://api.x.ai${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  const first = await run();
  if (first.status >= 500) return run();
  return first;
}

export const generateImage = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }): Promise<ImagineResult> => {
    const parsed = parseInput(data);
    if ("reason" in parsed) return parsed;

    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return { ok: false, reason: "unavailable", message: "Image generation is not available right now." };
    }

    const { getRequestIP } = await import("@tanstack/react-start/server");
    const ip = getRequestIP({ xForwardedFor: true }) || "local";
    if (!takeSlot(ip)) {
      return {
        ok: false,
        reason: "busy",
        message: "Too many pictures in a short time. Wait a little, then generate again.",
      };
    }

    const prompt =
      parsed.images.length > 0
        ? `Use the attached photo${parsed.images.length > 1 ? "s" : ""} as visual reference. ${parsed.prompt}`
        : parsed.prompt;

    const shared = {
      model: "grok-imagine-image-2.0",
      prompt,
      n: 1,
      aspect_ratio: parsed.aspectRatio,
      resolution: parsed.resolution,
      response_format: "b64_json",
    };

    const payload =
      parsed.images.length === 0
        ? shared
        : parsed.images.length === 1
          ? {
              ...shared,
              image: { type: "image_url", url: parsed.images[0] },
            }
          : {
              ...shared,
              images: parsed.images.map((url) => ({ type: "image_url", url })),
            };

    const path = parsed.images.length === 0 ? "/v1/images/generations" : "/v1/images/edits";

    let response: Response;
    try {
      response = await postImagine(path, payload, apiKey);
    } catch {
      return { ok: false, reason: "unavailable", message: "The picture didn’t come through. Try again." };
    }

    const text = await response.text();
    if (!response.ok) return failureFromApi(response.status, text);

    let item: ImageItem | undefined;
    try {
      const json = JSON.parse(text) as { data?: ImageItem[] };
      item = json.data?.[0];
    } catch {
      return { ok: false, reason: "unavailable", message: "The picture didn’t come through. Try again." };
    }
    if (!item) {
      return { ok: false, reason: "declined", message: "That request was declined. Try a different description." };
    }

    try {
      const image = await imageToDataUrl(item);
      return { ok: true, ...image };
    } catch {
      return { ok: false, reason: "unavailable", message: "The picture didn’t come through. Try again." };
    }
  });
