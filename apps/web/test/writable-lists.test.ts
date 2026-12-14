import { Role, type ListSummary } from "@pantry/shared";
import { describe, expect, it } from "vitest";

import {
  listItemsPath,
  writableLists,
} from "@/features/lists/common/writable-lists";

const aList = (id: string, permissions: number): ListSummary => ({
  id,
  name: id,
  createdBy: "me",
  createdByDisplayName: "Me",
  permissions,
  activeSession: null,
});

describe("writable lists", () => {
  const viewer = aList("viewer", Role.Viewer);
  const shopper = aList("shopper", Role.Shopper);
  const editor = aList("editor", Role.Editor);
  const owner = aList("owner", Role.Owner);

  it("keeps only the lists items can be added to, in order", () => {
    expect(writableLists([viewer, editor, shopper, owner])).toEqual([
      editor,
      owner,
    ]);
  });

  it("opens the first writable list", () => {
    expect(listItemsPath([viewer, editor, owner])).toBe("/list-items/editor");
  });

  it("opens the list choice when no list is writable or loaded", () => {
    expect(listItemsPath([viewer, shopper])).toBe("/list-items");
    expect(listItemsPath(undefined)).toBe("/list-items");
  });
});
