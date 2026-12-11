import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { setMacForTests } from "./actions/platform";
import { createMock, setApiForTests } from "./api";
import { useLibrary } from "./state/library";
import { useUi } from "./state/ui";

const install = vi.fn();
vi.mock("./actions/nativeMenu", () => ({ installNativeMenu: () => install() }));

const ui0 = useUi.getState();
const lib0 = useLibrary.getState();

beforeEach(() => {
  setApiForTests(createMock());
  useUi.setState(ui0, true);
  useLibrary.setState(lib0, true);
  setMacForTests(true);
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  install.mockReset();
});
afterEach(() => {
  setMacForTests(null);
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("시스템 메뉴", () => {
  it("만들어지면 창 안의 메뉴 막대는 없다", async () => {
    install.mockResolvedValue(() => {});
    render(<App />);
    await screen.findByRole("tree");
    await waitFor(() => expect(install).toHaveBeenCalled());
    expect(screen.queryByRole("menubar")).toBeNull();
  });

  it("만들지 못하면 창 안의 메뉴 막대로 대신한다", async () => {
    install.mockRejectedValue(new Error("no menu"));
    render(<App />);
    expect(await screen.findByRole("menubar")).toBeInTheDocument();
  });
});
