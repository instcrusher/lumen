import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, Trash2 } from "lucide-react";
import { toast, Toaster } from "sonner";
import { FRAMES, RESOLUTIONS, type FrameId, type ResolutionId } from "@/lib/frames";
import { dataUrlToBlob, deleteWork, listWorks, saveWork, type SavedWork } from "@/lib/gallery";
import { generateImage } from "@/lib/imagine";
import { blobToDataUrl, fileToDataUrl } from "@/lib/photos";

const STARTERS = [
  "A quiet kitchen at dawn, ceramic bowl, window light, 35mm film",
  "Red sandstone canyon, long shadow, one small figure in the frame",
  "Overhead still life of citrus, linen, and a steel knife",
];

type ReferencePhoto = { id: string; dataUrl: string };

function downloadUrl(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

export function Studio() {
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<FrameId>("3:2");
  const [resolution, setResolution] = useState<ResolutionId>("1k");
  const [refs, setRefs] = useState<ReferencePhoto[]>([]);
  const [works, setWorks] = useState<SavedWork[]>([]);
  const [libraryReady, setLibraryReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ title: string; body: string; href?: string } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancel = false;
    listWorks()
      .then((rows) => {
        if (cancel) return;
        setWorks(rows);
        setActiveId(rows[0]?.id ?? null);
      })
      .catch(() => {
        if (!cancel) toast("This browser blocked the library. Pictures will last for this visit only.");
      })
      .finally(() => {
        if (!cancel) setLibraryReady(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  const urls = useMemo(() => {
    const map = new Map<string, string>();
    for (const work of works) map.set(work.id, URL.createObjectURL(work.blob));
    return map;
  }, [works]);

  useEffect(() => {
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [urls]);

  const active = works.find((work) => work.id === activeId) ?? null;
  const activeUrl = active ? urls.get(active.id) : undefined;

  async function addFiles(files: FileList | File[]) {
    const list = [...files].filter((file) => file.type.startsWith("image/"));
    if (list.length === 0) {
      toast("Choose a photo — JPEG, PNG, or WebP.");
      return;
    }
    const room = 5 - refs.length;
    if (room <= 0) {
      toast("Five photos is the limit. Remove one to add another.");
      return;
    }
    const next: ReferencePhoto[] = [];
    for (const file of list.slice(0, room)) {
      try {
        next.push({ id: crypto.randomUUID(), dataUrl: await fileToDataUrl(file) });
      } catch (error) {
        toast(error instanceof Error ? error.message : "Could not read that photo");
      }
    }
    if (list.length > room) toast("Only the first photos that fit were added.");
    if (next.length) setRefs((current) => [...current, ...next].slice(0, 5));
  }

  async function onGenerate() {
    const text = prompt.trim();
    if (text.length < 2 || pending) return;
    setPending(true);
    setNotice(null);
    try {
      const result = await generateImage({
        data: {
          prompt: text,
          aspectRatio: aspect,
          resolution,
          images: refs.map((photo) => photo.dataUrl),
        },
      });
      if (!result.ok) {
        if (result.reason === "credits") {
          setNotice({
            title: "Pictures are paused",
            body: result.message,
            href: "https://grok.com/?_s=usage",
          });
        } else {
          setNotice({ title: "No picture this time", body: result.message });
        }
        return;
      }
      const { blob, mime } = dataUrlToBlob(result.dataUrl);
      const work: SavedWork = {
        id: crypto.randomUUID(),
        prompt: text,
        aspect,
        createdAt: Date.now(),
        mime,
        blob,
      };
      setWorks((current) => [work, ...current].slice(0, 40));
      setActiveId(work.id);
      try {
        await saveWork(work);
      } catch {
        toast("Showing it here, but this browser blocked saving.");
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      stageRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    } catch {
      setNotice({
        title: "No picture this time",
        body: "The studio couldn’t be reached. Try again.",
      });
    } finally {
      setPending(false);
    }
  }

  async function useAsReference(work: SavedWork) {
    try {
      const dataUrl = await blobToDataUrl(work.blob);
      setRefs([{ id: crypto.randomUUID(), dataUrl }]);
      promptRef.current?.focus();
      toast("Photo is ready. Describe what to change.");
    } catch {
      toast("Could not use that picture as a photo.");
    }
  }

  async function removeWork(id: string) {
    setWorks((current) => current.filter((work) => work.id !== id));
    setActiveId((current) => (current === id ? null : current));
    setConfirmDelete(null);
    try {
      await deleteWork(id);
    } catch {
      toast("Removed here, but it may still be stored on this device.");
    }
  }

  const canGenerate = prompt.trim().length >= 2 && !pending;

  return (
    <div className="min-h-screen">
      <Toaster
        theme="dark"
        position="bottom-center"
        toastOptions={{
          style: {
            background: "var(--color-surface)",
            color: "var(--color-fg)",
            border: "1px solid var(--color-line)",
          },
        }}
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-xl">
            <p className="font-display text-4xl leading-none tracking-tight italic sm:text-5xl">Lumen</p>
            <p className="mt-3 max-w-md text-sm text-pretty text-muted">
              Make a picture from a description, or hand it photos to use. Everything you keep stays on this
              device.
            </p>
          </div>
          <p className="text-sm text-subtle tabular-nums">
            {libraryReady ? `${works.length} saved` : "Library"} · on this device
          </p>
        </header>

        <div className="studio">
          <form
            className="composer flex flex-col gap-5 rounded-xl bg-surface p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void onGenerate();
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              void addFiles(event.dataTransfer.files);
            }}
          >
            <label className="flex flex-col gap-2">
              <span className="text-sm font-medium">Prompt</span>
              <span className="rounded-md border border-line bg-bg focus-within:border-fg">
                <textarea
                  ref={promptRef}
                  value={prompt}
                  rows={5}
                  maxLength={1200}
                  placeholder={
                    refs.length
                      ? "Describe how to use these photos — a new scene, a style, an edit."
                      : "Describe the picture you want."
                  }
                  className="w-full resize-none bg-transparent px-3 py-3 text-base outline-none placeholder:text-subtle"
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      void onGenerate();
                    }
                  }}
                />
              </span>
              <span className="text-xs text-subtle tabular-nums">{prompt.trim().length}/1200</span>
            </label>

            {prompt.trim().length === 0 && refs.length === 0 ? (
              <div className="flex flex-col gap-2">
                {STARTERS.map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    className="press rounded-md border border-line px-3 py-2 text-left text-sm text-muted"
                    onClick={() => setPrompt(starter)}
                  >
                    {starter}
                  </button>
                ))}
              </div>
            ) : null}

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Frame</legend>
              <div className="flex flex-wrap gap-2">
                {FRAMES.map((frame) => {
                  const selected = frame.id === aspect;
                  return (
                    <button
                      key={frame.id}
                      type="button"
                      aria-pressed={selected}
                      className={
                        "press h-11 rounded-md px-3 text-sm " +
                        (selected ? "bg-accent text-accent-fg" : "border border-line bg-surface-2 text-muted")
                      }
                      onClick={() => setAspect(frame.id)}
                    >
                      {frame.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Size</legend>
              <div className="flex gap-2">
                {RESOLUTIONS.map((item) => {
                  const selected = item.id === resolution;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      className={
                        "press h-11 flex-1 rounded-md px-3 text-sm " +
                        (selected ? "bg-accent text-accent-fg" : "border border-line bg-surface-2 text-muted")
                      }
                      onClick={() => setResolution(item.id)}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Photos</p>
                <p className="text-xs text-subtle tabular-nums">{refs.length}/5</p>
              </div>
              <button
                type="button"
                className={
                  "press flex min-h-24 flex-col items-center justify-center gap-2 rounded-md border border-dashed px-3 py-4 text-sm text-muted " +
                  (dragOver ? "border-fg bg-bg" : "border-line bg-bg")
                }
                onClick={() => fileRef.current?.click()}
              >
                <ImagePlus className="size-5" aria-hidden="true" />
                Drop photos to use them, or browse
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/*"
                multiple
                className="sr-only"
                onChange={(event) => {
                  if (event.target.files) void addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              {refs.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {refs.map((photo) => (
                    <li key={photo.id} className="w-20">
                      <img src={photo.dataUrl} alt="" className="aspect-square w-full rounded-sm object-cover" />
                      <button
                        type="button"
                        className="press mt-1 h-11 w-full rounded-sm border border-line text-xs text-muted"
                        onClick={() => setRefs((current) => current.filter((item) => item.id !== photo.id))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-subtle">Up to five. A person, a place, a product, a style.</p>
              )}
            </div>

            <button
              type="submit"
              disabled={!canGenerate}
              className="press h-12 rounded-md bg-accent text-sm font-medium text-accent-fg disabled:cursor-not-allowed disabled:opacity-40"
            >
              {pending ? "Making the picture…" : refs.length ? "Generate with photos" : "Generate"}
            </button>
            <p className="text-xs text-subtle">
              No account. Saved here, and you can download any of them. Some requests are declined by the
              image model.
            </p>
          </form>

          <div className="flex min-w-0 flex-col gap-6">
            <section
              ref={stageRef}
              aria-busy={pending}
              className="overflow-hidden rounded-xl border border-line bg-surface"
            >
              {notice && !pending ? (
                <div
                  className={
                    "flex flex-col justify-end gap-3 p-5 " +
                    (active ? "border-b border-line" : "stage-placeholder")
                  }
                >
                  <h2 className="font-display text-3xl leading-tight tracking-tight italic">{notice.title}</h2>
                  <p className="max-w-md text-sm text-pretty text-muted">{notice.body}</p>
                  {notice.href ? (
                    <a
                      href={notice.href}
                      target="_blank"
                      rel="noreferrer"
                      className="press inline-flex h-11 w-fit items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                    >
                      Add credits
                    </a>
                  ) : null}
                </div>
              ) : null}
              {pending ? (
                <div
                  className="stage-placeholder pulse-soft flex items-end bg-bg p-5"
                  style={{ aspectRatio: aspect.replace(":", " / ") }}
                >
                  <p className="text-sm text-muted">Making the picture</p>
                </div>
              ) : active && activeUrl ? (
                <div className="rise flex flex-col">
                  <img src={activeUrl} alt={active.prompt} className="stage-media" />
                  <div className="flex flex-col gap-4 p-4">
                    <p className="text-sm text-pretty text-muted">{active.prompt}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="press inline-flex h-11 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
                        onClick={() => downloadUrl(activeUrl, `lumen-${active.createdAt}.jpg`)}
                      >
                        <Download className="size-4" aria-hidden="true" />
                        Download
                      </button>
                      <button
                        type="button"
                        className="press inline-flex h-11 items-center gap-2 rounded-md border border-line px-4 text-sm"
                        onClick={() => void useAsReference(active)}
                      >
                        <ImagePlus className="size-4" aria-hidden="true" />
                        Use as photo
                      </button>
                      <button
                        type="button"
                        className="press inline-flex h-11 items-center gap-2 rounded-md border border-line px-4 text-sm text-danger"
                        onClick={() => {
                          if (confirmDelete === active.id) void removeWork(active.id);
                          else setConfirmDelete(active.id);
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        {confirmDelete === active.id ? "Remove it" : "Remove"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : notice ? null : (
                <div
                  className="stage-placeholder flex flex-col justify-end bg-bg p-5"
                  style={{ aspectRatio: aspect.replace(":", " / ") }}
                >
                  <h2 className="font-display text-3xl leading-tight tracking-tight italic">Nothing on the easel</h2>
                  <p className="mt-2 max-w-sm text-sm text-pretty text-muted">
                    Write a prompt, or add photos to use in the picture. Finished work lands in the library.
                  </p>
                </div>
              )}
            </section>

            <section className="flex flex-col gap-3">
              <h2 className="text-sm font-medium">Library</h2>
              {!libraryReady ? (
                <p className="text-sm text-subtle">Opening saved pictures…</p>
              ) : works.length === 0 ? (
                <p className="text-sm text-muted">Nothing saved yet. A generation is kept here automatically.</p>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {works.map((work) => {
                    const url = urls.get(work.id);
                    const selected = work.id === activeId;
                    return (
                      <li key={work.id}>
                        <button
                          type="button"
                          className={
                            "press block w-full overflow-hidden rounded-md bg-surface text-left " +
                            (selected ? "ring-2 ring-fg" : "ring-1 ring-line")
                          }
                          onClick={() => {
                            setActiveId(work.id);
                            setNotice(null);
                          }}
                        >
                          {url ? (
                            <img src={url} alt="" className="aspect-square w-full object-cover" />
                          ) : null}
                          <span className="line-clamp-2 px-3 py-2 text-xs text-muted">{work.prompt}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
