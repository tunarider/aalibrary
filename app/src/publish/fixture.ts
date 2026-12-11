import type { Api, MockApi } from "../api";
import { useEdits } from "../state/edits";
import { useLibrary } from "../state/library";

export const ME = { login: "me", id: 1 };

/** 시험용: 로그인하고 이 컴퓨터의 저장소를 게시해 내 저장소(`me/my-aa`)로 만든다. 목록과 편집 상태를 읽어 둔다 */
export async function publishedRepo(mock: MockApi, opts: { dirty?: boolean; from?: string } = {}): Promise<string> {
  mock.signIn(ME);
  const from = opts.from ?? (await (mock as Api).repos()).find((r) => !r.linked)!.key;
  const info = await mock.firstPublish(from, "My-AA", "처음 게시");
  if (opts.dirty) await mock.edit(info.key, { op: "set_repo_title", title: "바뀐 제목" });
  await useLibrary.getState().load();
  await useEdits.getState().load();
  return info.key;
}
