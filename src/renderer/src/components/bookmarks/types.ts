import type { BookmarkFolder } from "@shared/types";

export type BookmarkSelection = { kind: "all" } | { kind: "folder"; id: string };

export type BookmarkDragKind = "bookmark" | "folder";

export interface BookmarkDragState {
  kind: BookmarkDragKind;
  id: string;
}

export interface DropFolderEdge {
  id: string;
  side: "before" | "after";
}

export interface BookmarkTreeRow {
  folder: BookmarkFolder;
  depth: number;
  hasChildren: boolean;
}

export interface BookmarkCrumb {
  label: string;
  select: BookmarkSelection;
}

export interface FolderSelectOption {
  value: string;
  label: string;
}

export function bookmarkPickKey(kind: "folder" | "bookmark", id: string): string {
  return `${kind[0]}:${id}`;
}
