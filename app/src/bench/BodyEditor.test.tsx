import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AaPlate } from "../aa/AaPlate";
import { fontSetById } from "../aa/fontSets";
import { useUi } from "../state/ui";
import { BodyEditor } from "./BodyEditor";

const ui0 = useUi.getState();
beforeEach(() => useUi.setState(ui0, true));
afterEach(() => vi.restoreAllMocks());

const box = () => screen.getByRole("textbox", { name: "본문 입력" }) as HTMLTextAreaElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function setup(over: Partial<{ initial: string; onCommit: (b: string) => Promise<void> }> = {}) {
  const onCommit = vi.fn(over.onCommit ?? (async () => undefined));
  const onCancel = vi.fn();
  render(<BodyEditor initial={over.initial ?? "ab"} onCommit={onCommit} onCancel={onCancel} />);
  return { onCommit, onCancel };
}

describe("BodyEditor", () => {
  it("Ctrl+Enter와 Meta+Enter는 입력한 글로 한 번 반영한다", async () => {
    const a = setup();
    fireEvent.change(box(), { target: { value: "xyz" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(a.onCommit).toHaveBeenCalledTimes(1);
    expect(a.onCommit).toHaveBeenCalledWith("xyz");
  });

  it("Meta+Enter도 같다", async () => {
    const a = setup();
    fireEvent.keyDown(box(), { key: "Enter", metaKey: true });
    await settle();
    expect(a.onCommit).toHaveBeenCalledWith("ab");
  });

  it("그냥 Enter는 줄바꿈이어서 반영하지 않는다", async () => {
    const a = setup();
    fireEvent.keyDown(box(), { key: "Enter" });
    await settle();
    expect(a.onCommit).not.toHaveBeenCalled();
  });

  it("Esc는 버리고 반영하지 않는다", async () => {
    const a = setup();
    fireEvent.keyDown(box(), { key: "Escape" });
    await settle();
    expect(a.onCancel).toHaveBeenCalledTimes(1);
    expect(a.onCommit).not.toHaveBeenCalled();
  });

  it("조합 중의 Ctrl+Enter와 Esc는 아무것도 하지 않는다", async () => {
    const a = setup();
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(box(), { key: "Escape", isComposing: true });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true, keyCode: 229 });
    await settle();
    expect(a.onCommit).not.toHaveBeenCalled();
    expect(a.onCancel).not.toHaveBeenCalled();
  });

  it("반영이 실패하면 입력란이 남고 글도 그대로다", async () => {
    const a = setup({ onCommit: async () => { throw new Error("x"); } });
    fireEvent.change(box(), { target: { value: "남아야 함" } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(a.onCommit).toHaveBeenCalledTimes(1);
    expect(box().value).toBe("남아야 함");
    // 다시 시도할 수 있다
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(a.onCommit).toHaveBeenCalledTimes(2);
  });

  it("앞뒤 빈 줄과 줄 끝 공백이 든 글을 그대로 넘긴다", async () => {
    const text = "\n\n ab  \n c \t\n\n";
    const a = setup();
    fireEvent.change(box(), { target: { value: text } });
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await settle();
    expect(a.onCommit).toHaveBeenCalledWith(text);
  });

  it("바깥을 눌러 초점을 잃으면 반영한다. 창이 포커스를 잃었을 때는 하지 않는다", async () => {
    const a = setup();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    fireEvent.blur(box());
    await settle();
    expect(a.onCommit).not.toHaveBeenCalled();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    fireEvent.blur(box());
    await settle();
    expect(a.onCommit).toHaveBeenCalledTimes(1);
  });

  it("Esc로 닫히면서 생기는 blur는 반영하지 않는다", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const a = setup();
    fireEvent.keyDown(box(), { key: "Escape" });
    fireEvent.blur(box());
    await settle();
    expect(a.onCommit).not.toHaveBeenCalled();
  });

  it("높이는 줄 수에 맞춰 늘고 최소 3줄이다", () => {
    setup({ initial: "a" });
    const lh = parseFloat(box().style.lineHeight);
    expect(parseFloat(box().style.height)).toBe(3 * lh);
    fireEvent.change(box(), { target: { value: "1\n2\n3\n4\n5" } });
    expect(parseFloat(box().style.height)).toBe(5 * lh);
  });

  it("글꼴, 글자 크기, 줄 높이, 안쪽 여백이 같은 설정의 판 본문과 같다", () => {
    for (const zoom of [100, 150] as const) {
      useUi.setState({ zoom, fontSetId: ui0.fontSetId });
      const { container, unmount } = render(
        <>
          <AaPlate index={1} title={null} tags={[]} body="ab" fontSet={fontSetById(ui0.fontSetId)} zoom={zoom} selected={false} onSelect={() => {}} onCopyBody={() => {}} />
          <BodyEditor initial="ab" onCommit={async () => undefined} onCancel={() => {}} />
        </>,
      );
      const pre = getComputedStyle(container.querySelector("pre")!);
      const area = getComputedStyle(container.querySelector("textarea")!);
      for (const k of ["fontFamily", "fontSize", "lineHeight", "whiteSpace", "boxSizing"] as const) expect(area[k]).toBe(pre[k]);
      // 여백은 같은 변수에서 오므로 값이 같다
      expect(container.querySelector("textarea")!.style.getPropertyValue("--plate-pad")).toBe(
        container.querySelector<HTMLElement>('[role="listitem"]')!.style.getPropertyValue("--plate-pad"),
      );
      unmount();
    }
  });
});
