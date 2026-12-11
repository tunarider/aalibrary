import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { scaled, fontSetById } from "../aa/fontSets";
import {
  PLATE_PAD_BOTTOM_PX,
  PLATE_PAD_LEFT_PX,
  PLATE_PAD_RIGHT_PX,
  PLATE_PAD_TOP_PX,
  displayColumns,
  lineCount,
} from "../aa/metrics";
import { t } from "../i18n";
import { useUi } from "../state/ui";
import styles from "./BodyEditor.module.css";
import { setOpenBody, type OpenBody } from "./openBody";

/** 입력란의 가장 작은 높이(줄 수) */
export const EDITOR_MIN_LINES = 3;
/** 가장 긴 줄이 짧아도 이만큼의 칸은 넓이를 준다 */
const MIN_COLUMNS = 24;

export interface BodyEditorProps {
  initial: string;
  /** 실패하면(던지면) 입력란이 열려 있고 글도 그대로다 */
  onCommit(body: string): Promise<void>;
  onCancel(): void;
  /** 입력란의 줄 수가 바뀔 때(처음 포함). 부른 쪽이 가상 스크롤의 줄 높이를 다시 잰다 */
  onLines?(lines: number): void;
}

/** 판 안에서 본문을 고치는 입력란. 글꼴, 글자 크기, 줄 높이, 안쪽 여백이 판과 같다 */
export function BodyEditor({ initial, onCommit, onCancel, onLines }: BodyEditorProps) {
  const fontSetId = useUi((s) => s.fontSetId);
  const zoom = useUi((s) => s.zoom);
  const fontSet = fontSetById(fontSetId);
  const { fontSizePx, lineHeightPx } = scaled(fontSet, zoom);
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  // 반영하거나 버린 뒤에는 초점을 잃어도(닫히면서 생기는 blur 포함) 다시 반영하지 않는다
  const closed = useRef(false);

  // 닫힐 때(탭을 닫거나 바꿀 때) 고친 글이 남아 있으면 반영한다
  const latest = useRef({ value, initial, onCommit });
  latest.current = { value, initial, onCommit };
  useEffect(
    () => () => {
      const { value: v, initial: i, onCommit: commitNow } = latest.current;
      if (closed.current || busy.current || v.replace(/\r\n?/g, "\n") === i.replace(/\r\n?/g, "\n")) return;
      closed.current = true;
      void commitNow(v).catch(() => undefined);
    },
    [],
  );

  const lines = Math.max(EDITOR_MIN_LINES, lineCount(value));

  // 브랜치를 바꾸기 전에 고친 글을 어떻게 할지 물을 수 있게 자기를 적어 둔다
  const commitRef = useRef<() => Promise<boolean>>(async () => false);
  useEffect(() => {
    const me: OpenBody = {
      changed: () => {
        const { value: v, initial: i } = latest.current;
        return !closed.current && v.replace(/\r\n?/g, "\n") !== i.replace(/\r\n?/g, "\n");
      },
      save: () => commitRef.current(),
      discard: () => {
        closed.current = true;
      },
    };
    setOpenBody(me);
    return () => setOpenBody(null, me);
  }, []);
  useLayoutEffect(() => {
    onLines?.(lines);
  }, [lines, onLines]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const commit = async (): Promise<boolean> => {
    if (busy.current || closed.current) return false;
    busy.current = true;
    try {
      await onCommit(value);
      closed.current = true;
      return true;
    } catch {
      // 열어 둔다. 알림은 부른 쪽이 낸다
      return false;
    } finally {
      busy.current = false;
    }
  };

  commitRef.current = commit;

  /** 닫힌 뒤에도 키보드로 이어 갈 수 있게 초점을 판으로 돌려준다 */
  const back = (): void => ref.current?.closest<HTMLElement>('[role="listitem"]')?.focus();

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    // 한글과 일본어 입력기의 조합 중에 누른 Enter와 Esc는 조합을 끝내는 키다
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const plate = ref.current?.closest<HTMLElement>('[role="listitem"]');
      void commit().then((ok) => {
        if (ok) plate?.focus();
      });
    } else if (e.key === "Escape") {
      e.preventDefault();
      closed.current = true;
      back();
      onCancel();
    }
  };

  const cols = Math.max(MIN_COLUMNS, displayColumns(value) + 2);
  const style = {
    fontFamily: fontSet.family,
    fontSize: `${fontSizePx}px`,
    lineHeight: `${lineHeightPx}px`,
    whiteSpace: "pre",
    boxSizing: "content-box",
    width: `${Math.ceil((cols * fontSizePx) / 2)}px`,
    height: `${lines * lineHeightPx}px`,
    "--plate-pad": `${PLATE_PAD_TOP_PX}px ${PLATE_PAD_RIGHT_PX}px ${PLATE_PAD_BOTTOM_PX}px ${PLATE_PAD_LEFT_PX}px`,
  } as CSSProperties;

  return (
    <textarea
      ref={ref}
      className={styles.editor}
      style={style}
      value={value}
      aria-label={t("plate.editor")}
      spellCheck={false}
      wrap="off"
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      // 판 바깥을 누르면 반영한다. 창이 포커스를 잃어서 생긴 blur는 그대로 둔다
      onBlur={() => {
        if (closed.current || !document.hasFocus()) return;
        void commit();
      }}
    />
  );
}
