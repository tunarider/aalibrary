// 지금 열려 있는 본문 편집기. 브랜치를 바꾸기 전에 고친 글을 어떻게 할지 묻는 데 쓴다. 편집기는 한 번에 하나다
export interface OpenBody {
  /** 처음 글과 달라졌다(줄바꿈은 LF로 맞춰 견준다) */
  changed(): boolean;
  /** 고친 글을 반영한다. 반영했으면 true, 실패해 열어 두었으면 false */
  save(): Promise<boolean>;
  /** 고친 글을 버린다. 편집기가 닫힐 때 반영하지 않는다 */
  discard(): void;
}

let open: OpenBody | null = null;

/** 열린 본문 편집기. 없으면 null */
export const openBody = (): OpenBody | null => open;

/** 편집기가 열릴 때 자기를 적고, 닫힐 때 null로 지운다(자기 것일 때만) */
export function setOpenBody(body: OpenBody | null, owner?: OpenBody): void {
  if (body === null && owner !== undefined && open !== owner) return;
  open = body;
}
