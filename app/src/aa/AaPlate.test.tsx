import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AaPlate, plateHeightPx } from "./AaPlate";
import { FONT_SETS } from "./fontSets";

const base = {
  index: 3,
  title: "우는 얼굴" as string | null,
  tags: ["표정"],
  body: "ab\nc",
  fontSet: FONT_SETS[0],
  zoom: 100 as const,
  selected: false,
  onSelect: () => {},
  onCopyBody: () => {},
};

describe("AaPlate", () => {
  it("본문은 pre 안에 그대로 있고 이름표에 번호, 제목, 태그, 크기가 보인다", () => {
    const { container } = render(<AaPlate {...base} />);
    const pre = container.querySelector("pre")!;
    expect(pre.textContent).toBe("ab\nc");
    expect(pre.style.whiteSpace).toBe("pre");
    expect(pre.style.fontSize).toBe("15px");
    expect(pre.style.lineHeight).toBe("16px");
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("우는 얼굴")).toBeInTheDocument();
    expect(screen.getByText("#표정")).toBeInTheDocument();
    expect(screen.getByText("2×2")).toBeInTheDocument();
  });

  it("제목이 null이면 제목 자리가 비어 있다", () => {
    const { container } = render(<AaPlate {...base} title={null} />);
    expect(container.querySelector(".title")!.textContent).toBe("");
  });

  it("pre의 높이는 줄 수 × 줄 높이(여백 제외)이고 빈 본문과 끝 개행도 같다", () => {
    for (const [body, lines] of [["", 1], ["a\n", 2]] as const) {
      const { container, unmount } = render(<AaPlate {...base} body={body} />);
      const pre = container.querySelector("pre")!;
      expect(pre.style.height).toBe(`${lines * 16}px`);
      expect(pre.style.boxSizing).toBe("content-box");
      unmount();
    }
  });

  it("목록의 한 항목이고, 고른 판은 aria-current가 true이며 aria-selected는 쓰지 않는다", () => {
    const { rerender } = render(<AaPlate {...base} selected />);
    const plate = screen.getByRole("listitem");
    expect(plate).toHaveAttribute("aria-current", "true");
    expect(plate).not.toHaveAttribute("aria-selected");
    rerender(<AaPlate {...base} selected={false} />);
    expect(screen.getByRole("listitem")).not.toHaveAttribute("aria-current");
  });

  it("tabIndex를 판에 그대로 주고, 복사 단추는 탭으로 닿는 진짜 단추로 남는다", () => {
    const { rerender } = render(<AaPlate {...base} tabIndex={0} />);
    expect(screen.getByRole("listitem")).toHaveAttribute("tabindex", "0");
    const copy = screen.getByRole("button", { name: "본문 복사" });
    expect(copy.tagName).toBe("BUTTON");
    expect(copy).not.toHaveAttribute("tabindex");
    rerender(<AaPlate {...base} tabIndex={-1} />);
    expect(screen.getByRole("listitem")).toHaveAttribute("tabindex", "-1");
  });

  it("판을 누르면 onSelect, 복사 버튼은 onCopyBody만 한 번 부른다", () => {
    const onSelect = vi.fn();
    const onCopyBody = vi.fn();
    render(<AaPlate {...base} onSelect={onSelect} onCopyBody={onCopyBody} />);
    fireEvent.click(screen.getByRole("listitem"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "본문 복사" }));
    expect(onCopyBody).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe("plateHeightPx", () => {
  it("줄 수만큼만 늘어난다", () => {
    const set = FONT_SETS[0];
    expect(plateHeightPx("a\nb\nc", set, 100) - plateHeightPx("a", set, 100)).toBe(32);
    expect(plateHeightPx("a\nb\nc", set, 200) - plateHeightPx("a", set, 200)).toBe(64);
  });
});
