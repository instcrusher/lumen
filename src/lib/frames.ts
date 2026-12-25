export const FRAMES = [
  { id: "1:1", label: "Square" },
  { id: "3:2", label: "Photo" },
  { id: "2:3", label: "Portrait" },
  { id: "4:3", label: "Classic" },
  { id: "16:9", label: "Wide" },
  { id: "9:16", label: "Story" },
  { id: "21:9", label: "Cinema" },
] as const;

export type FrameId = (typeof FRAMES)[number]["id"];

export const RESOLUTIONS = [
  { id: "1k", label: "Standard" },
  { id: "2k", label: "Large" },
] as const;

export type ResolutionId = (typeof RESOLUTIONS)[number]["id"];

export function isFrameId(value: unknown): value is FrameId {
  return FRAMES.some((frame) => frame.id === value);
}

export function isResolutionId(value: unknown): value is ResolutionId {
  return value === "1k" || value === "2k";
}
