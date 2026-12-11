//! 10자 ID의 생성, 검증, 파생.

use sha2::{Digest, Sha256};

use rand::RngExt;
use rand::rand_core::UnwrapErr;
use rand::rngs::SysRng;

const ALPHABET: &[u8; 36] = b"abcdefghijklmnopqrstuvwxyz0123456789";
const ID_LEN: usize = 10;

/// OS 난수로 영소문자와 숫자 10자의 ID를 만든다.
pub fn new_id() -> String {
    let mut rng = UnwrapErr(SysRng);
    (0..ID_LEN)
        .map(|_| ALPHABET[rng.random_range(0..ALPHABET.len())] as char)
        .collect()
}

/// `[a-z0-9]{10}`일 때만 참이다.
pub fn is_valid_id(s: &str) -> bool {
    s.len() == ID_LEN
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// 같은 입력에서 어느 기기에서나 같은 ID를 만든다.
///
/// 각 부분을 "바이트 길이(u64 리틀 엔디언) + 바이트"로 이어 SHA-256을 구하고,
/// 앞 10바이트를 각각 `바이트 % 36`으로 알파벳에서 고른다.
pub fn derived_id(parts: &[&str]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update((part.len() as u64).to_le_bytes());
        hasher.update(part.as_bytes());
    }
    hasher.finalize()[..ID_LEN]
        .iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_id_is_exactly_ten_lowercase_alnum() {
        assert!(is_valid_id("k3f9x2abcd"));
        for bad in [
            "",
            "k3f9x2abc",
            "k3f9x2abcde",
            "K3f9x2abcd",
            "k3f9x2abc/",
            "k3f9x2abc.",
            "ｋ3f9x2abcd",
        ] {
            assert!(!is_valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn derived_id_known_answers() {
        assert_eq!(
            derived_id(&["keep-both", "k3f9x2abcd", "　　＿＿＿\n　／⌒　⌒＼"]),
            "0yy8489oar"
        );
        assert_eq!(derived_id(&["a", "bc"]), "k4yrcsmkb1");
        assert_eq!(derived_id(&["ab", "c"]), "5w3nngbwhl"); // 부분의 경계가 결과를 바꾼다
        assert!(is_valid_id(&derived_id(&[])));
    }

    #[test]
    fn new_id_is_ten_lowercase_alnum() {
        for _ in 0..1000 {
            let id = new_id();
            assert_eq!(id.len(), 10);
            assert!(
                id.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            );
        }
    }

    #[test]
    fn new_ids_differ() {
        let set: std::collections::HashSet<_> = (0..1000).map(|_| new_id()).collect();
        assert_eq!(set.len(), 1000);
    }
}
