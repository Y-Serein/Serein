import type { VaultTreeEntry } from "../../app/types";

export type FileBrowserPreferences = { view: "tree" | "list"; sort: "original" | "name" | "descending" };
export const FILE_BROWSER_STORAGE_KEY = "serein.fileBrowser.v1";
export function readFileBrowserPreferences(): FileBrowserPreferences {
  try {
    const value = JSON.parse(window.localStorage.getItem(FILE_BROWSER_STORAGE_KEY) ?? "{}");
    return { view: value?.view === "list" ? "list" : "tree",
      sort: value?.sort === "name" || value?.sort === "descending" ? value.sort : "original" };
  } catch { return { view: "tree", sort: "original" }; }
}

export function sortedEntries(entries: VaultTreeEntry[], sort: FileBrowserPreferences["sort"]) {
  if (sort === "original") return entries;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...entries].sort((a, b) => a.kind !== b.kind ? (a.kind === "directory" ? -1 : 1)
    : collator.compare(a.name, b.name) * (sort === "descending" ? -1 : 1));
}

export function fileNameParts(name: string) {
  return [name, ""];
}
