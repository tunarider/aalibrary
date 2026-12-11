import type { RepoInfo } from "./types";

/** 고칠 수 있는 저장소: 지금 브랜치를 고칠 수 있고, 비지 않았고, 앱이 읽을 수 있는 형식이다. 모든 read_only 판단이 이 한 곳을 따른다 */
export const isEditable = (repo: RepoInfo | undefined): boolean =>
  !!repo && repo.editable && !repo.empty && !repo.needsAppUpdate;
/** 고친 것을 초안(게시하지 않은 변경)으로 갖는 저장소: 지금 브랜치를 고칠 수 있다 */
export const keepsDraft = (repo: RepoInfo): boolean => repo.editable;
/** GitHub의 저장소와 이어져 있다 */
export const isPublished = (repo: RepoInfo | undefined): boolean => !!repo?.linked;
