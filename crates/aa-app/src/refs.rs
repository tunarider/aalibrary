//! 저장소 하나 안의 ref 이름.
//!
//! - `refs/remotes/<공간>/<b>`: 그 저장소(`origin`)나 내 사본(`fork`)에 올라가 있는 브랜치
//! - `refs/heads/<b>`: 이 서랍이 고칠 수 있는 브랜치의 저장된 모습
//! - `refs/aalib/draft/<b>`: 브랜치 `<b>`의 게시하지 않은 변경

use crate::error::AppError;
use unicode_normalization::UnicodeNormalization;

pub const ORIGIN: &str = "origin";
pub const FORK: &str = "fork";
/// 연동되지 않은 저장소의 기본 브랜치.
pub const LOCAL_DEFAULT: &str = "main";

/// 브랜치 이름의 최대 글자 수.
const MAX_BRANCH_CHARS: usize = 100;

pub fn head_ref(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

pub fn draft_ref(branch: &str) -> String {
    format!("refs/aalib/draft/{branch}")
}

pub fn remote_ref(space: &str, branch: &str) -> String {
    format!("refs/remotes/{space}/{branch}")
}

pub fn pushed_ref(branch: &str) -> String {
    format!("refs/aalib/pushed/{branch}")
}

pub fn brought_ref(branch: &str) -> String {
    format!("refs/aalib/brought/{branch}")
}

pub fn pull_ref(number: u64) -> String {
    format!("refs/aalib/pull/{number}")
}

/// 앞뒤 공백을 떼고 NFC로 맞춘 이름을 돌려준다. 받지 못하면 `InvalidBranchName`.
///
/// 빈 이름, 100자를 넘는 이름, `-`로 시작하는 이름, Git이 ref 이름으로 받지 않는 이름은 받지 않는다.
pub fn clean_branch_name(input: &str) -> Result<String, AppError> {
    let name: String = input.trim().nfc().collect();
    if name.is_empty()
        || name.chars().count() > MAX_BRANCH_CHARS
        || name.starts_with('-')
        || !git2::Reference::is_valid_name(&head_ref(&name))
    {
        return Err(AppError::InvalidBranchName);
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(head_ref("a/b"), "refs/heads/a/b");
        assert_eq!(draft_ref("main"), "refs/aalib/draft/main");
        assert_eq!(remote_ref(ORIGIN, "main"), "refs/remotes/origin/main");
        assert_eq!(remote_ref(FORK, "x"), "refs/remotes/fork/x");
        assert_eq!(pushed_ref("x"), "refs/aalib/pushed/x");
        assert_eq!(brought_ref("x"), "refs/aalib/brought/x");
        assert_eq!(pull_ref(12), "refs/aalib/pull/12");
    }

    #[test]
    fn clean_branch_name_trims_and_normalizes() {
        assert_eq!(clean_branch_name("  고침/하나 ").unwrap(), "고침/하나");
        // 조합형 "한"(ㅎ+ㅏ+ㄴ)은 완성형으로 맞춘다
        let decomposed = "\u{1112}\u{1161}\u{11ab}";
        assert_eq!(clean_branch_name(decomposed).unwrap(), "\u{d55c}");
        assert_eq!(
            clean_branch_name(&"가".repeat(100)).unwrap(),
            "가".repeat(100)
        );
    }

    #[test]
    fn clean_branch_name_refuses_bad_names() {
        for bad in [
            "", "   ", "-x", "a..b", "a b:c", "x.lock", "a//b", "/a", "a/", "a~b", "a^b", "a?b",
            "a*b", "a[b", "a\\b", "a@{b",
        ] {
            assert_eq!(
                clean_branch_name(bad),
                Err(AppError::InvalidBranchName),
                "{bad:?}"
            );
        }
        assert_eq!(
            clean_branch_name(&"가".repeat(101)),
            Err(AppError::InvalidBranchName)
        );
    }
}
