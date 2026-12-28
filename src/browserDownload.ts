import { isTauri, listen } from "./adapter/core";

interface DownloadReceipt { url: string; complete: boolean; name: string }

// A chat reply and its Workbench preview represent the same document.
const inFlight = new Map<string, Promise<string>>();

export function downloadBlob(file: Blob, name: string, current = () => true, identity?: string): Promise<string> {
  if (!identity) return save(file, name, current);
  const existing = inFlight.get(identity);
  if (existing) return existing;
  const operation = save(file, name, current).finally(() => inFlight.delete(identity));
  inFlight.set(identity, operation);
  return operation;
}

async function save(file: Blob, name: string, current: () => boolean): Promise<string> {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  const pending = "Check Downloads for “" + name + "”.";
  let unlisten: (() => void) | undefined;
  let timeout: number | undefined;
  let finish!: (message: string) => void;
  const receipt = new Promise<string>(resolve => { finish = resolve; });
  try {
    if (isTauri()) {
      try {
        unlisten = await listen<DownloadReceipt>("paige-document-download", ({ payload }) => {
          if (!payload || payload.url !== url) return;
          if (payload.complete === false) finish("Download interrupted. Check Downloads before trying again.");
          else if (payload.complete === true) {
            const saved = typeof payload.name === "string" && payload.name && !/[\\/\u0000-\u001f]/.test(payload.name)
              ? payload.name : name;
            finish("Downloaded “" + saved + "”.");
          }
        });
      } catch { /* Saving still works if the completion observer is unavailable. */ }
    }
    if (!current()) return "";
    document.body.append(link);
    link.click();
    if (!unlisten) return pending;
    timeout = window.setTimeout(() => finish("Couldn’t confirm the save. " + pending), 12000);
    return await receipt;
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
    unlisten?.();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
