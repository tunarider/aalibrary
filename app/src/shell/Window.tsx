import { useEffect, type ReactNode } from "react";
import { t } from "../i18n";
import { useTabs } from "../state/tabs";
import { useUi } from "../state/ui";
import { DragGhost } from "../transfer/DragGhost";
import { OptionsBar } from "./OptionsBar";
import type { TabKind } from "./OptionsBar";
import { Splitter } from "./Splitter";
import { StatusBar } from "./StatusBar";
import { ToolStrip } from "./ToolStrip";
import styles from "./Window.module.css";

interface Props {
  menu: ReactNode;
  nav: ReactNode;
  bench: ReactNode;
  side: ReactNode;
  /** 속성 위에 고정하는 칸(지금 다루는 저장소와 브랜치) */
  sideTop?: ReactNode;
  /** 속성 아래에 쌓는 조각(저장 지점 이후 변경) */
  sideExtra?: ReactNode;
  statusLeft: ReactNode;
  tabKind?: TabKind | null;
}

export function Window({ menu, nav, bench, side, sideTop = null, sideExtra = null, statusLeft, tabKind = null }: Props) {
  const navOpen = useUi((s) => s.navOpen);
  const sideOpen = useUi((s) => s.sideOpen);
  const navWidth = useUi((s) => s.navWidth);
  const sideWidth = useUi((s) => s.sideWidth);
  const setNavWidth = useUi((s) => s.setNavWidth);
  const setSideWidth = useUi((s) => s.setSideWidth);
  const activeId = useTabs((s) => s.activeId);
  // 검토 탭의 수락과 거절은 오른쪽 패널에만 있다: 검토 탭이 활성이 될 때 닫혀 있으면 연다(그 뒤 사람이 닫으면 둔다)
  useEffect(() => {
    if (tabKind === "review" && !useUi.getState().sideOpen) useUi.getState().toggleSide();
  }, [activeId, tabKind]);
  return (
    <div className={`${styles.win} ${menu === null ? styles.noMenu : ""}`}>
      {menu !== null && <div className={styles.menu}>{menu}</div>}
      <OptionsBar tabKind={tabKind} />
      <div
        className={styles.main}
        style={{ gridTemplateColumns: `38px ${navOpen ? navWidth : 0}px minmax(0, 1fr) ${sideOpen ? sideWidth : 0}px` }}
      >
        <ToolStrip />
        <div className={styles.slot}>
          <div className={styles.inner}>{navOpen && nav}</div>
          {navOpen && <Splitter panel="left" width={navWidth} label={t("splitter.nav")} onChange={setNavWidth} />}
        </div>
        <div className={styles.bench}>{bench}</div>
        <div className={styles.slot}>
          <div className={styles.inner}>{sideOpen && <div className={styles.stack}>{sideTop}{side}{tabKind === "review" ? null : sideExtra}</div>}</div>
          {sideOpen && <Splitter panel="right" width={sideWidth} label={t("splitter.side")} onChange={setSideWidth} />}
        </div>
      </div>
      <StatusBar left={statusLeft} />
      <DragGhost />
    </div>
  );
}
