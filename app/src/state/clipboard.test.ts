import { describe, expect, it } from "vitest";
import { createMock } from "../api";
import { clearClipOfRemovedRepos, createClipboardStore } from "./clipboard";
import { createLibraryStore } from "./library";
import type { Carry } from "../transfer/plan";
import { mixedWorld } from "../test/worlds";


const carry: Carry = { repoKey: "@local/sample00001", kind: "bundle", id: "b1" };

describe("useClipboard", () => {
  it("copy는 cut이 아니고, cut은 cut이다", () => {
    const c = createClipboardStore();
    c.getState().copy(carry);
    expect(c.getState().clip).toEqual({ carry, cut: false });
    c.getState().cut(carry);
    expect(c.getState().clip?.cut).toBe(true);
  });
  it("clear는 비우고, 새로 담으면 앞의 것을 덮는다", () => {
    const c = createClipboardStore();
    c.getState().copy(carry);
    c.getState().copy({ ...carry, id: "b2" });
    expect(c.getState().clip?.carry).toEqual({ ...carry, id: "b2" });
    c.getState().clear();
    expect(c.getState().clip).toBeNull();
  });
});

describe("clearClipOfRemovedRepos", () => {
  it("담은 것의 저장소가 목록에서 빠지면 비운다", async () => {
    const mock = createMock(mixedWorld());
    const library = createLibraryStore(mock);
    await library.getState().load();
    const c = createClipboardStore();
    const stop = clearClipOfRemovedRepos(c, library);
    c.getState().copy({ ...carry, repoKey: "someone/샘플" });
    library.setState({ repos: library.getState().repos.filter((r) => r.key !== "@local/sample00001") });
    expect(c.getState().clip).not.toBeNull();
    library.setState({ repos: library.getState().repos.filter((r) => r.key !== "someone/샘플") });
    expect(c.getState().clip).toBeNull();
    stop();
  });
});
