use crate::error::AppError;

/// 사용자가 넣은 표기 그대로의 저장소 주소.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoAddr {
    pub owner: String,
    pub name: String,
}

impl RepoAddr {
    /// 대소문자를 가리지 않는 식별 키.
    pub fn key(&self) -> String {
        format!("{}/{}", self.owner, self.name).to_lowercase()
    }

    pub fn url(&self) -> String {
        format!("https://github.com/{}/{}.git", self.owner, self.name)
    }
}

fn valid_owner(s: &str) -> bool {
    (1..=39).contains(&s.len())
        && !s.starts_with('-')
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// 저장소 이름의 글자와 길이 규칙(`.git`으로 끝나는지는 보지 않는다. 주소에서는 떼고 읽는다).
pub(crate) fn valid_name(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && s != "."
        && s != ".."
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

/// 주소 문자열에서 소유자와 이름을 뽑는다.
pub fn parse_address(input: &str) -> Result<RepoAddr, AppError> {
    let s = input.trim();
    // 쿼리와 조각은 버린다.
    let s = s.split(['?', '#']).next().unwrap_or("");

    let path = if let Some(rest) = s.strip_prefix("git@") {
        let (host, path) = rest.split_once(':').ok_or(AppError::BadAddress)?;
        check_host(host)?;
        path
    } else if let Some((_, rest)) = s.split_once("://") {
        let (host, path) = rest.split_once('/').ok_or(AppError::BadAddress)?;
        check_host(host)?;
        path
    } else if let Some((first, rest)) = s.split_once('/')
        && first.contains('.')
    {
        // `github.com/owner/name` 꼴. 점이 든 첫 조각은 호스트로 본다.
        check_host(first)?;
        rest
    } else {
        s
    };

    let mut parts = path.split('/');
    let owner = parts.next().unwrap_or("");
    let name = parts.next().unwrap_or("");
    let name = name.strip_suffix(".git").unwrap_or(name);
    if valid_owner(owner) && valid_name(name) {
        Ok(RepoAddr {
            owner: owner.to_string(),
            name: name.to_string(),
        })
    } else {
        Err(AppError::BadAddress)
    }
}

fn check_host(host: &str) -> Result<(), AppError> {
    let host = host.to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    if host == "github.com" {
        Ok(())
    } else {
        Err(AppError::BadAddress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_all_forms() {
        for input in [
            "tunarider/aalib-poc-1",
            "  https://github.com/tunarider/aalib-poc-1  ",
            "https://github.com/tunarider/aalib-poc-1.git",
            "https://github.com/tunarider/aalib-poc-1/",
            "https://github.com/tunarider/aalib-poc-1/tree/main/bundles",
            "https://github.com/tunarider/aalib-poc-1?tab=readme#top",
            "http://www.github.com/tunarider/aalib-poc-1",
            "HTTPS://GitHub.com/tunarider/aalib-poc-1",
            "github.com/tunarider/aalib-poc-1",
            "git@github.com:tunarider/aalib-poc-1.git",
        ] {
            let a = parse_address(input).unwrap_or_else(|e| panic!("{input}: {e:?}"));
            assert_eq!(a.owner, "tunarider", "{input}");
            assert_eq!(a.name, "aalib-poc-1", "{input}");
        }
    }

    #[test]
    fn keeps_case_but_key_is_lowercase() {
        let a = parse_address("Tunarider/AAlib.Poc").unwrap();
        assert_eq!(a.owner, "Tunarider");
        assert_eq!(a.name, "AAlib.Poc");
        assert_eq!(a.key(), "tunarider/aalib.poc");
        assert_eq!(a.url(), "https://github.com/Tunarider/AAlib.Poc.git");
    }

    #[test]
    fn rejects_bad_input() {
        for input in [
            "",
            "tunarider",
            "a/b c",
            "a//b",
            "-a/b",
            "a/..",
            "a/.",
            "https://gitlab.com/a/b",
            "https://github.com/a",
            "a_b/c",
            &format!("{}/b", "a".repeat(40)),
            &format!("a/{}", "b".repeat(101)),
        ] {
            assert_eq!(parse_address(input), Err(AppError::BadAddress), "{input:?}");
        }
        assert!(parse_address(&format!("{}/{}", "a".repeat(39), "b".repeat(100))).is_ok());
    }
}
