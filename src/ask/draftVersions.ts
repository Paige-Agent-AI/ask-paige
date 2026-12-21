type DraftFormat = "markdown" | "text" | "website";

export interface DraftVersion {
  id: string;
  name: string;
  format: DraftFormat;
  body: string;
  original: Blob;
}

const maxFileBytes = 2 * 1024 * 1024;
const maxReviewBytes = 8 * 1024 * 1024;

function draftFormat(name: string): DraftFormat {
  if (/\.html?$/i.test(name)) return "website";
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.txt$/i.test(name)) return "text";
  throw new Error("Choose Markdown, text, or standalone HTML draft files.");
}

export async function readDraftVersions(files: readonly File[], existing: readonly DraftVersion[]): Promise<DraftVersion[]> {
  const inputs = files.map((file) => ({ file, format: draftFormat(file.name) }));
  const formats = [...existing, ...inputs].map(({ format }) => format === "website" ? "website" : "document");
  if (new Set(formats).size > 1) throw new Error("Open document and website versions in separate reviews.");
  if (files.some(({ size }) => size === 0 || size > maxFileBytes)) {
    throw new Error("Choose nonempty drafts no larger than 2 MB each.");
  }
  if (files.reduce((bytes, file) => bytes + file.size, 0) > maxReviewBytes) {
    throw new Error("Open up to 8 MB of drafts at a time.");
  }

  const versions = new Map(existing.map((version) => [version.id, version]));
  for (const { file, format } of inputs) {
    let bytes: ArrayBuffer;
    let body: string;
    try {
      bytes = await file.arrayBuffer();
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("A draft could not be read. Choose a UTF-8 Markdown, text, or HTML file.");
    }
    if (!body.trim()) throw new Error("A selected draft is empty.");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const id = format + ":" + Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (!versions.has(id)) {
      const original = new Blob([bytes], { type: "application/octet-stream" });
      versions.set(id, { id, name: file.name, format, body, original });
    }
  }
  const history = [...versions.values()];
  if (history.reduce((bytes, version) => bytes + version.original.size, 0) > maxReviewBytes) {
    throw new Error("This review can hold up to 8 MB. Clear the current review to open another set.");
  }
  return history;
}

const presentationalAttributes = new Set([
  "alt", "checked", "class", "colspan", "cols", "dir", "disabled", "for", "height", "hidden", "id", "lang",
  "max", "min", "multiple", "name", "open", "placeholder", "reversed", "role", "rows", "rowspan", "scope", "selected",
  "span", "start", "step", "style", "title", "type", "value", "width",
]);
const embeddedRaster = /^data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z0-9+/=\s]+$/i;
const inactiveElements = "base, embed, frame, frameset, iframe, link, math, meta, object, portal, script, source, svg, template, track";
const previewPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

export function staticWebsitePreview(markup: string): string {
  // Template contents are inert. Only the filtered markup enters the sandboxed preview.
  const template = document.createElement("template");
  template.innerHTML = markup;
  template.content.querySelectorAll(inactiveElements).forEach((element) => element.remove());
  for (const element of template.content.querySelectorAll("*")) {
    for (const { name, value } of Array.from(element.attributes)) {
      const embeddedImage = element.localName === "img" && name === "src" && embeddedRaster.test(value);
      if (!embeddedImage && !presentationalAttributes.has(name) && !name.startsWith("aria-") && !name.startsWith("data-")) {
        element.removeAttribute(name);
      }
    }
    if (element.localName === "input" && element.getAttribute("type")?.toLowerCase() === "file") {
      element.setAttribute("disabled", "");
    }
  }
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${previewPolicy}">` +
    template.innerHTML;
}
