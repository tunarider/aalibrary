// macOS의 시스템 메뉴. Tauri 안에서만 동적으로 불러온다(App.tsx)
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import { t, type MessageKey } from "../i18n";
import { ACTIONS, actionLabel, currentContext, runAction, type Action } from "./registry";
import { useUi } from "../state/ui";
import { subscribeActionState } from "./useActionState";

const REFRESH_DEBOUNCE_MS = 50;
type Entry = Awaited<ReturnType<typeof MenuItem.new>> | Awaited<ReturnType<typeof CheckMenuItem.new>>;

const MENUS: { name: NonNullable<Action["menu"]>; labelKey: MessageKey }[] = [
  { name: "file", labelKey: "menu.file" },
  { name: "edit", labelKey: "menu.edit" },
  { name: "view", labelKey: "menu.view" },
  { name: "repo", labelKey: "menu.repo" },
];

/**
 * 시스템 메뉴를 만들어 앱 메뉴로 올린다. 해제하는 함수를 돌려준다.
 * 단축키(accelerator)는 붙이지 않는다: 키는 창의 keydown 하나가 처리하므로 같은 키가 두 번 도는 일이 없다
 */
export async function installNativeMenu(): Promise<() => void> {
  const entries = new Map<Action, Entry>();
  const predefined = (item: "Copy" | "Cut" | "Paste" | "SelectAll" | "Undo" | "Redo" | "Separator", text?: string) =>
    PredefinedMenuItem.new({ item, text });

  const submenus: Submenu[] = [
    await Submenu.new({
      text: t("app.name"),
      items: [
        await PredefinedMenuItem.new({ item: { About: null } }),
        await predefined("Separator"),
        await PredefinedMenuItem.new({ item: "Hide" }),
        await PredefinedMenuItem.new({ item: "HideOthers" }),
        await PredefinedMenuItem.new({ item: "ShowAll" }),
        await predefined("Separator"),
        await PredefinedMenuItem.new({ item: "Quit" }),
      ],
    }),
  ];

  const ctx = currentContext();
  for (const m of MENUS) {
    const items: (Entry | PredefinedMenuItem)[] = [];
    for (const a of ACTIONS.filter((x) => x.menu === m.name)) {
      const base = { id: a.id, text: actionLabel(a, ctx), enabled: a.enabled(ctx) && !useUi.getState().dialog, action: () => {
        // 시스템 메뉴는 창이 열려 있어도 눌린다: 열린 창을 덮어쓰지 않게 무시한다
        if (useUi.getState().dialog) return;
        void runAction(a.id).finally(refresh);
      } };
      const entry = a.checked
        ? await CheckMenuItem.new({ ...base, checked: a.checked() })
        : await MenuItem.new(base);
      entries.set(a, entry);
      items.push(entry);
    }
    // 입력란의 복사와 붙여넣기가 계속 되도록 편집 메뉴에 기본 항목을 둔다. 앱의 실행 취소와 다시 실행이 맨 위에 있고, 입력란의 글자에 대한 것은 기본 항목(WKWebView가 이 항목의 키를 쓴다)이 맡는다
    if (m.name === "edit") {
      items.push(
        await predefined("Separator"),
        await predefined("Undo", t("menu.inputUndo")), await predefined("Redo", t("menu.inputRedo")),
        await predefined("Separator"),
        await predefined("Cut", t("menu.inputCut")), await predefined("Copy", t("menu.inputCopy")), await predefined("Paste", t("menu.inputPaste")), await predefined("SelectAll"),
      );
    }
    submenus.push(await Submenu.new({ text: t(m.labelKey), items }));
  }

  const menu = await Menu.new({ items: submenus });
  await menu.setAsAppMenu();

  let timer: ReturnType<typeof setTimeout> | undefined;
  // 운영체제는 체크 항목을 누르면 상태가 그대로여도 표시를 뒤집는다. 누른 뒤에는 늘 다시 맞춘다
  function refresh(): void {
    const c = currentContext();
    const modal = useUi.getState().dialog !== null;
    for (const [a, entry] of entries) {
      void entry.setEnabled(a.enabled(c) && !modal);
      if (a.checked && "setChecked" in entry) void entry.setChecked(a.checked());
    }
  }
  const off = subscribeActionState(() => {
    clearTimeout(timer);
    timer = setTimeout(refresh, REFRESH_DEBOUNCE_MS);
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}
