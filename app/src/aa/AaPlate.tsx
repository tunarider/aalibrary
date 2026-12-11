import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { t } from "../i18n";
import type { FontSet, Zoom } from "./fontSets";
import { scaled } from "./fontSets";
import {
  PLATE_GAP_PX,
  PLATE_LABEL_PX,
  PLATE_PAD_BOTTOM_PX,
  PLATE_PAD_LEFT_PX,
  PLATE_PAD_RIGHT_PX,
  PLATE_PAD_TOP_PX,
  displayColumns,
  lineCount,
} from "./metrics";
import styles from "./AaPlate.module.css";

export interface AaPlateProps {
  /** 묶음 안에서 몇 번째 AA인지(1부터, 구획은 세지 않는다). 모르면 주지 않는다 */
  index?: number;
  title: string | null;
  tags: string[];
  body: string;
  fontSet: FontSet;
  zoom: Zoom;
  selected: boolean;
  /** 판에 줄 tabIndex. 묶음 화면은 한 장만 0으로 둔다(로빙 tabIndex) */
  tabIndex?: number;
  /** 저장 지점 이후에 더하거나 고친 판: 왼쪽 가장자리에 노란 띠 */
  changed?: boolean;
  /** 잘라낸 것으로 담겨 있는 판: 흐리게 */
  cut?: boolean;
  /** 주면 본문 자리에 이것을 그린다(본문 입력란) */
  editor?: ReactNode;
  onSelect(): void;
  /** 판을 두 번 눌렀을 때. 이름표의 단추를 누른 것은 세지 않는다 */
  onOpen?(): void;
  onCopyBody(): void;
  /** 주면 이름표에 "담기" 단추가 붙는다(고칠 수 없는 저장소의 판에서 내 저장소로 담는 길) */
  onPlace?(): void;
  /** 보기만 하는 판(저장 지점의 전후): 이름표가 끄는 손잡이가 아니다 */
  readOnly?: boolean;
  onContextMenu?(e: MouseEvent<HTMLElement>): void;
}

/** 이름표와 여백을 포함한 판 한 장의 높이(px). 묶음 화면의 가상 스크롤이 쓴다. */
export function plateHeightForLines(lines: number, set: FontSet, zoom: Zoom): number {
  const { lineHeightPx } = scaled(set, zoom);
  return PLATE_LABEL_PX + PLATE_PAD_TOP_PX + lines * lineHeightPx + PLATE_PAD_BOTTOM_PX + PLATE_GAP_PX;
}

export function plateHeightPx(body: string, set: FontSet, zoom: Zoom): number {
  return plateHeightForLines(lineCount(body), set, zoom);
}

export function AaPlate(props: AaPlateProps) {
  const { index, title, tags, body, fontSet, zoom, selected, tabIndex, changed, cut, editor, onSelect, onOpen, onCopyBody, onPlace, onContextMenu, readOnly } = props;
  const { fontSizePx, lineHeightPx } = scaled(fontSet, zoom);
  const vars = {
    "--plate-label": `${PLATE_LABEL_PX}px`,
    "--plate-pad": `${PLATE_PAD_TOP_PX}px ${PLATE_PAD_RIGHT_PX}px ${PLATE_PAD_BOTTOM_PX}px ${PLATE_PAD_LEFT_PX}px`,
    "--plate-gap": `${PLATE_GAP_PX}px`,
  } as CSSProperties;

  return (
    // 목록의 한 항목. option으로 두면 안의 복사 단추가 보조 기술에서 숨는다
    <div
      role="listitem"
      aria-current={selected ? "true" : undefined}
      tabIndex={tabIndex}
      data-changed={changed ? "true" : undefined}
      data-cut={cut ? "true" : undefined}
      className={`${styles.plate} ${selected ? styles.pick : ""} ${changed ? styles.changed : ""}`}
      style={vars}
      onClick={onSelect}
      onDoubleClick={(e) => {
        if (!editor && !(e.target as HTMLElement).closest("button")) onOpen?.();
      }}
      onContextMenu={onContextMenu}
    >
      {/* 이름표는 끄는 손잡이다(묶음 화면). 안의 단추를 누른 것은 끌기가 아니다 */}
      <header className={`${styles.label} ${readOnly ? styles.still : ""}`} data-drag-handle={readOnly ? undefined : ""}>
        {index !== undefined && <span className={styles.no}>{index}</span>}
        <span className={styles.title}>{title ?? ""}</span>
        {tags.map((tag) => (
          <span key={tag} className={styles.tag}>
            #{tag}
          </span>
        ))}
        <span className={styles.size}>
          {t("plate.size", { cols: displayColumns(body), lines: lineCount(body) })}
        </span>
        <button
          type="button"
          className={styles.copy}
          onClick={(e) => {
            e.stopPropagation();
            onCopyBody();
          }}
        >
          {t("plate.copyBody")}
        </button>
        {onPlace && (
          <button
            type="button"
            className={styles.copy}
            onClick={(e) => {
              e.stopPropagation();
              onPlace();
            }}
          >
            {t("plate.place")}
          </button>
        )}
      </header>
      {editor ?? (
      <pre
        className={styles.body}
        style={{
          fontFamily: fontSet.family,
          fontSize: `${fontSizePx}px`,
          lineHeight: `${lineHeightPx}px`,
          whiteSpace: "pre",
          boxSizing: "content-box",
          height: `${lineCount(body) * lineHeightPx}px`,
        }}
      >
        {body}
      </pre>
      )}
    </div>
  );
}
