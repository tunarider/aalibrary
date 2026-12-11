//! 개발 빌드에서 환경 변수 `AALIB_PROFILE`로 자료와 로그인을 따로 쓰는 앱을 띄운다.
//! 배포 빌드는 변수를 듣지 않는다.

const MAX_LEN: usize = 16;
const KEYCHAIN_ACCOUNT: &str = "github";

/// `var`: `AALIB_PROFILE`의 값. `debug`가 false면 값이 무엇이든 `Ok(None)`.
/// 빈 값은 `Ok(None)`. 영문 소문자와 숫자 1~16자가 아니면 `Err(이유)`.
pub fn dev_profile(var: Option<String>, debug: bool) -> Result<Option<String>, String> {
    if !debug {
        return Ok(None);
    }
    let Some(value) = var.filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    let ok = value.len() <= MAX_LEN
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    if ok {
        Ok(Some(value))
    } else {
        Err(format!(
            "AALIB_PROFILE은 영문 소문자와 숫자 1~{MAX_LEN}자여야 합니다."
        ))
    }
}

/// 앱 식별자. 자료 폴더와 한 번만 뜨기가 이 값을 따른다.
pub fn identifier_for(base: &str, profile: Option<&str>) -> String {
    match profile {
        Some(p) => format!("{base}-{p}"),
        None => base.to_string(),
    }
}

/// 키체인 항목의 계정 이름.
pub fn keychain_account(profile: Option<&str>) -> String {
    match profile {
        Some(p) => format!("{KEYCHAIN_ACCOUNT}-{p}"),
        None => KEYCHAIN_ACCOUNT.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_ignores_the_variable() {
        assert_eq!(dev_profile(Some("b".into()), false), Ok(None));
        assert_eq!(dev_profile(Some("B!".into()), false), Ok(None));
    }

    #[test]
    fn unset_or_empty_is_none() {
        assert_eq!(dev_profile(None, true), Ok(None));
        assert_eq!(dev_profile(Some(String::new()), true), Ok(None));
    }

    #[test]
    fn accepts_lowercase_and_digits() {
        for v in ["b", "test2", "a1b2c3d4e5f6g7h8"] {
            assert_eq!(dev_profile(Some(v.into()), true), Ok(Some(v.into())));
        }
    }

    #[test]
    fn refuses_everything_else() {
        for v in ["B", "a-b", "a b", "../x", "한글", "a1b2c3d4e5f6g7h8i"] {
            assert!(dev_profile(Some(v.into()), true).is_err(), "{v}");
        }
    }

    #[test]
    fn identifier_and_keychain_names() {
        let base = "net.tunaground.aalibrary";
        assert_eq!(
            identifier_for(base, Some("b")),
            "net.tunaground.aalibrary-b"
        );
        assert_eq!(identifier_for(base, None), base);
        assert_eq!(keychain_account(Some("b")), "github-b");
        assert_eq!(keychain_account(None), "github");
    }
}
