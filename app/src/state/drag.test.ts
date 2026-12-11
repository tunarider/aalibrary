import { describe, expect, it, vi } from "vitest";
import { createMock } from "../api";
import { createEditsStore } from "./edits";
import { createLibraryStore } from "./library";
import { createTabsStore } from "./tabs";
import { createUiStore } from "./ui";
import { planTransfer, type Carry, type Spot } from "../transfer/plan";
import { createTransferRunner } from "../transfer/run";
import { createDragStore } from "./drag";
import { accountWorld } from "../test/worlds";


const LOCAL = "@local/sample00001";

async function setup() {
  const mock = createMock(accountWorld());
  const library = createLibraryStore(mock);
  const tabs = createTabsStore();
  const ui = createUiStore();
  const edits = createEditsStore(mock, { library, tabs, ui });
  const runTransfer = createTransferRunner({ api: mock, edits, tabs, ui, tree: { getState: () => ({ reveal: vi.fn() }) } });
  const run = vi.fn(runTransfer);
  await library.getState().load();
  const folder = (await mock.children(LOCAL, null)).folders[0];
  const bundle = (await mock.children(LOCAL, folder.id)).bundles[0];
  const drag = createDragStore({ repos: () => library.getState().repos, run });
  const carry: Carry = { repoKey: LOCAL, kind: "bundle", id: bundle.id };
  return { mock, library, drag, run, folder, bundle, carry };
}

describe("useDrag", () => {
  it("start하면 든 것과 이름이 있다. hover(spot)의 판단은 planTransfer의 것이고 hover(null)이면 over가 없다", async () => {
    const { drag, library, carry } = await setup();
    expect(drag.getState().carry).toBeNull();
    drag.getState().start(carry, "메모");
    expect(drag.getState().carry).toEqual(carry);
    expect(drag.getState().label).toBe("메모");
    const spot: Spot = { repoKey: LOCAL, kind: "repo" };
    drag.getState().hover(spot);
    expect(drag.getState().over).toEqual({ spot, plan: planTransfer(carry, spot, "drag", library.getState().repos) });
    expect(drag.getState().over?.plan).toMatchObject({ effect: "move" });
    drag.getState().hover(null);
    expect(drag.getState().over).toBeNull();
  });

  it("끌기 전의 hover는 아무것도 하지 않는다", async () => {
    const { drag } = await setup();
    drag.getState().hover({ repoKey: LOCAL, kind: "repo" });
    expect(drag.getState().over).toBeNull();
  });

  it("drop: over가 Plan이면 그 일이 일어나고 끌기가 끝난다", async () => {
    const { drag, mock, run, carry, bundle } = await setup();
    drag.getState().start(carry, "메모");
    drag.getState().hover({ repoKey: LOCAL, kind: "repo" });
    await drag.getState().drop();
    expect(run).toHaveBeenCalledTimes(1);
    expect((await mock.children(LOCAL, null)).bundles.map((b) => b.id)).toEqual([bundle.id]);
    expect(drag.getState().carry).toBeNull();
    expect(drag.getState().over).toBeNull();
    // 놓기가 끝났음을 남긴다. 다음 끌기를 시작하면 비운다
    expect(drag.getState().landed).toEqual({ carry, spot: { repoKey: LOCAL, kind: "repo" } });
    drag.getState().start(carry, "메모");
    expect(drag.getState().landed).toBeNull();
  });

  it("drop: over가 Refusal이거나 없으면 아무 일도 없고 끌기가 끝난다", async () => {
    const { drag, mock, run, carry, folder } = await setup();
    const edit = vi.spyOn(mock, "edit");
    drag.getState().start(carry, "메모");
    drag.getState().hover({ repoKey: "someone/샘플", kind: "repo" });
    expect(drag.getState().over?.plan).toBe("read_only");
    await drag.getState().drop();
    expect(drag.getState().carry).toBeNull();
    drag.getState().start(carry, "메모");
    await drag.getState().drop();
    expect(drag.getState().carry).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    expect(drag.getState().landed).toBeNull();
    expect((await mock.children(LOCAL, folder.id)).bundles).toHaveLength(1);
  });

  it("drop: 일이 실패해도 끌기가 끝나고 오류가 밖으로 새지 않는다", async () => {
    const run = vi.fn().mockRejectedValue({ code: "internal" });
    const library = createLibraryStore(createMock(accountWorld()));
    await library.getState().load();
    const drag = createDragStore({ repos: () => library.getState().repos, run });
    drag.getState().start({ repoKey: LOCAL, kind: "folder", id: "x" }, "x");
    drag.getState().hover({ repoKey: LOCAL, kind: "repo" });
    await expect(drag.getState().drop()).resolves.toBeUndefined();
    expect(run).toHaveBeenCalled();
    expect(drag.getState().carry).toBeNull();
    expect(drag.getState().landed).toBeNull();
  });

  it("cancel하면 carry와 over가 비고, 지나간 자리도 잊는다", async () => {
    const { drag, carry } = await setup();
    drag.getState().start(carry, "메모");
    drag.getState().move(10, 20);
    drag.getState().hover({ repoKey: LOCAL, kind: "repo" });
    drag.getState().cancel();
    expect(drag.getState().landed).toBeNull();
    expect(drag.getState().carry).toBeNull();
    expect(drag.getState().over).toBeNull();
  });

  it("move는 포인터 자리를 적는다", async () => {
    const { drag, carry } = await setup();
    drag.getState().start(carry, "메모");
    drag.getState().move(10, 20);
    expect(drag.getState().point).toEqual({ x: 10, y: 20 });
  });
});
