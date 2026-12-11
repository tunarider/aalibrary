import { beforeEach, describe, expect, it } from "vitest";
import { currentRepoKey } from "./currentRepo";
import { useTabs } from "./tabs";
import { useUi } from "./ui";

const ui0 = useUi.getState();
const tabs0 = useTabs.getState();

beforeEach(() => {
  useUi.setState(ui0, true);
  useTabs.setState(tabs0, true);
});

describe("currentRepoKey", () => {
  it("the tree selection wins over the active tab; with no selection the active tab's repo is used", () => {
    expect(currentRepoKey()).toBeNull();
    useTabs.getState().pin({ kind: "bundle", repoKey: "a/tab", id: "b1" });
    expect(currentRepoKey()).toBe("a/tab");
    useUi.getState().select({ repoKey: "b/tree", kind: "folder", id: "f1" });
    expect(currentRepoKey()).toBe("b/tree");
    useUi.getState().select(null);
    expect(currentRepoKey()).toBe("a/tab");
  });
});
