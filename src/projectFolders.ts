const SAVED_PROJECTS = "paige.savedProjectFolders";
// A catalog entry is only a navigation hint. Native grants remain authoritative.
export const folderKey = (path: string) => path.replace(/\//g, "\\")
  .replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "").replace(/\\+$/, "").toLowerCase();

export function folderChoices(...sources: (string | null | undefined)[][]): string[] {
  const byPath = new Map<string, string>();
  for (const root of sources.flat()) {
    if (typeof root !== "string" || !root.trim()) continue;
    const key = folderKey(root);
    if (key && !byPath.has(key)) byPath.set(key, root);
  }
  return [...byPath.values()];
}

export function forgetFolder(root: string) {
  const folders = savedFolders().filter(path => folderKey(path) !== folderKey(root));
  localStorage.setItem(SAVED_PROJECTS, JSON.stringify(folders));
  return folders;
}

export function savedFolders(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_PROJECTS) ?? "[]");
    if (Array.isArray(value)) return value.filter((path): path is string => typeof path === "string");
  } catch { /* An unreadable preference grants no file access. */ }
  return [];
}

export function rememberFolder(root: string): string[] {
  const folders = savedFolders();
  if (folders.some(saved => folderKey(saved) === folderKey(root))) return folders;
  const next = [...folders, root];
  localStorage.setItem(SAVED_PROJECTS, JSON.stringify(next));
  return next;
}

export function folderName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
