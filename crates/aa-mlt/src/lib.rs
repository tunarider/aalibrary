//! MLT(여러 AA를 한 글에 담는 텍스트) 글자 처리. 파일이나 Git은 모른다.

use encoding_rs::{EUC_KR, EncoderResult, SHIFT_JIS, UTF_8};

/// MLT 파일의 글자 인코딩.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Encoding {
    Utf8,
    ShiftJis,
    Cp949,
}

/// 인코딩 판별 결과. `sure`가 거짓이면 사용자가 확인해야 한다.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Detected {
    pub encoding: Encoding,
    pub sure: bool,
}

/// 바이트의 인코딩을 판별한다.
pub fn detect(bytes: &[u8]) -> Detected {
    if std::str::from_utf8(bytes).is_ok() {
        return Detected {
            encoding: Encoding::Utf8,
            sure: true,
        };
    }
    let sjis = SHIFT_JIS
        .decode_without_bom_handling_and_without_replacement(bytes)
        .is_some();
    let cp949 = EUC_KR
        .decode_without_bom_handling_and_without_replacement(bytes)
        .is_some();
    match (sjis, cp949) {
        (true, false) => Detected {
            encoding: Encoding::ShiftJis,
            sure: true,
        },
        (false, true) => Detected {
            encoding: Encoding::Cp949,
            sure: true,
        },
        _ => Detected {
            encoding: Encoding::ShiftJis,
            sure: false,
        },
    }
}

fn codec(encoding: Encoding) -> &'static encoding_rs::Encoding {
    match encoding {
        Encoding::Utf8 => UTF_8,
        Encoding::ShiftJis => SHIFT_JIS,
        Encoding::Cp949 => EUC_KR,
    }
}

/// 바이트를 글자로 바꾼다. BOM은 그대로 두고(나누기에서 뗀다), 대체 문자가 들어갔으면 lossy가 true다.
pub fn decode(bytes: &[u8], encoding: Encoding) -> (String, bool) {
    let (text, had_errors) = codec(encoding).decode_without_bom_handling(bytes);
    (text.into_owned(), had_errors)
}

const MARKER: &str = "[SPLIT]";

/// MLT 글을 AA 본문들로 나눈다.
pub fn split(text: &str) -> Vec<String> {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut blocks = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    for line in text.split('\n') {
        if line.trim_matches(is_blank_char) == MARKER {
            push_block(&mut blocks, &mut current);
        } else {
            current.push(line);
        }
    }
    push_block(&mut blocks, &mut current);
    blocks
}

/// 공백은 ASCII 공백과 탭뿐이다. 전각 공백이나 NBSP는 AA 본문이다.
fn is_blank_char(c: char) -> bool {
    c == ' ' || c == '\t'
}

fn is_blank_line(line: &str) -> bool {
    line.chars().all(is_blank_char)
}

/// 끝의 빈 줄만 떼고, 공백뿐인 조각은 버린다.
fn push_block(blocks: &mut Vec<String>, current: &mut Vec<&str>) {
    while current.last().is_some_and(|l| is_blank_line(l)) {
        current.pop();
    }
    if !current.is_empty() {
        blocks.push(current.join("\n"));
    }
    current.clear();
}

/// 조각들을 MLT 글 하나로 잇는다(줄바꿈 CRLF, BOM 없음).
pub fn join(blocks: &[&str]) -> String {
    let mut out = String::new();
    for (i, block) in blocks.iter().enumerate() {
        if i > 0 {
            out.push_str(MARKER);
            out.push_str("\r\n");
        }
        out.push_str(
            &block
                .replace("\r\n", "\n")
                .replace('\r', "\n")
                .replace('\n', "\r\n"),
        );
        out.push_str("\r\n");
    }
    out
}

/// 인코딩한 결과. `unmappable`은 숫자 참조로 바꾼 글자 수다.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Encoded {
    pub bytes: Vec<u8>,
    pub unmappable: usize,
}

/// 지원하지 않는 인코딩으로 적으려 했다.
#[derive(Debug, thiserror::Error)]
#[error("지원하지 않는 출력 인코딩: {0:?}")]
pub struct UnsupportedEncoding(pub Encoding);

/// Utf8과 ShiftJis만 받는다. ShiftJis로 적을 수 없는 글자는 `&#숫자;`로 적고 센다.
pub fn encode(text: &str, encoding: Encoding) -> Result<Encoded, UnsupportedEncoding> {
    match encoding {
        Encoding::Utf8 => Ok(Encoded {
            bytes: text.as_bytes().to_vec(),
            unmappable: 0,
        }),
        Encoding::ShiftJis => {
            // 바이트는 한 번에 부호화하고(적을 수 없는 글자는 부호기가 `&#N;`로 적는다),
            // 개수는 낮은 수준 부호기로 따로 센다.
            let bytes = SHIFT_JIS.encode(text).0.into_owned();
            let mut encoder = SHIFT_JIS.new_encoder();
            let mut sink = [0u8; 1024];
            let mut rest = text;
            let mut unmappable = 0;
            loop {
                let (result, read, _) =
                    encoder.encode_from_utf8_without_replacement(rest, &mut sink, true);
                rest = &rest[read..];
                match result {
                    EncoderResult::InputEmpty => break,
                    EncoderResult::OutputFull => {}
                    EncoderResult::Unmappable(_) => unmappable += 1,
                }
            }
            Ok(Encoded { bytes, unmappable })
        }
        Encoding::Cp949 => Err(UnsupportedEncoding(encoding)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sjis_bytes(s: &str) -> Vec<u8> {
        encoding_rs::SHIFT_JIS.encode(s).0.into_owned()
    }

    #[test]
    fn detect_ascii_is_utf8_sure() {
        let d = detect(b"hello\n");
        assert_eq!(d.encoding, Encoding::Utf8);
        assert!(d.sure);
    }

    #[test]
    fn detect_utf8_with_bom_is_sure() {
        let d = detect(b"\xEF\xBB\xBFabc");
        assert_eq!(d.encoding, Encoding::Utf8);
        assert!(d.sure);
    }

    #[test]
    fn detect_sjis_only() {
        // 반각 가타카나 한 글자와 히라가나: CP949로는 오류가 난다.
        let bytes = vec![0xB1, 0x82, 0xA0];
        assert!(
            encoding_rs::EUC_KR
                .decode_without_bom_handling_and_without_replacement(&bytes)
                .is_none()
        );
        assert!(
            encoding_rs::SHIFT_JIS
                .decode_without_bom_handling_and_without_replacement(&bytes)
                .is_some()
        );
        let d = detect(&bytes);
        assert_eq!(d.encoding, Encoding::ShiftJis);
        assert!(d.sure);
    }

    #[test]
    fn detect_cp949_only() {
        let bytes = encoding_rs::EUC_KR
            .encode("안녕하세요 테스트")
            .0
            .into_owned();
        assert!(
            encoding_rs::SHIFT_JIS
                .decode_without_bom_handling_and_without_replacement(&bytes)
                .is_none()
        );
        let d = detect(&bytes);
        assert_eq!(d.encoding, Encoding::Cp949);
        assert!(d.sure);
    }

    #[test]
    fn detect_both_valid() {
        // 0xB0 0xA1: Shift_JIS로는 반각 가타카나 두 글자, CP949로는 '가'.
        let bytes = vec![0xB0, 0xA1];
        let d = detect(&bytes);
        assert_eq!(d.encoding, Encoding::ShiftJis);
        assert!(!d.sure);
    }

    #[test]
    fn detect_neither() {
        // 0xFF는 어느 쪽에서도 시작 바이트가 될 수 없다.
        let d = detect(&[0xFF, 0xFF, 0xFF]);
        assert_eq!(d.encoding, Encoding::ShiftJis);
        assert!(!d.sure);
    }

    #[test]
    fn decode_strips_nothing_but_reports_lossy() {
        let (text, lossy) = decode(&[0x61, 0xFF, 0x62], Encoding::ShiftJis);
        assert!(lossy);
        assert!(text.contains('a') && text.contains('b'));
        let (text, lossy) = decode(&sjis_bytes("あいう"), Encoding::ShiftJis);
        assert!(!lossy);
        assert_eq!(text, "あいう");
    }

    #[test]
    fn split_keeps_fullwidth_space_lines() {
        assert_eq!(split("a\n\u{3000}\u{3000}\n"), vec!["a\n\u{3000}\u{3000}"]);
        assert_eq!(split("\u{3000}\n\u{A0}"), vec!["\u{3000}\n\u{A0}"]);
        assert_eq!(split("a\n \t \n"), vec!["a"]);
    }

    #[test]
    fn split_marker_with_fullwidth_space_is_text() {
        assert_eq!(
            split("a\n\u{3000}[SPLIT]\nb"),
            vec!["a\n\u{3000}[SPLIT]\nb"]
        );
    }

    #[test]
    fn split_lone_cr_is_line_break() {
        assert_eq!(split("a\r[SPLIT]\rb"), vec!["a", "b"]);
    }

    #[test]
    fn detect_truncated_multibyte_tail() {
        let mut bytes = sjis_bytes("あいう");
        bytes.pop();
        assert!(std::str::from_utf8(&bytes).is_err());
        // 잘린 끝은 두 쪽 모두 오류이므로 규칙대로 ShiftJis, 확신 없음.
        let d = detect(&bytes);
        assert_eq!(d.encoding, Encoding::ShiftJis);
        assert!(!d.sure);
        let (_, lossy) = decode(&bytes, d.encoding);
        assert!(lossy);
    }

    #[test]
    fn split_basic() {
        assert_eq!(split("a\n[SPLIT]\nb\n"), vec!["a", "b"]);
    }

    #[test]
    fn split_crlf_and_bom() {
        assert_eq!(split("\u{FEFF}a\r\n[SPLIT]\r\nb\rc\r\n"), vec!["a", "b\nc"]);
    }

    #[test]
    fn split_marker_with_spaces() {
        assert_eq!(split("a\n  [SPLIT]  \nb"), vec!["a", "b"]);
    }

    #[test]
    fn split_keeps_leading_blank_lines_and_indent() {
        assert_eq!(
            split("\n  x\n   y\n\n\n[SPLIT]\n\nz"),
            vec!["\n  x\n   y", "\nz"]
        );
    }

    #[test]
    fn split_drops_blank_blocks() {
        assert_eq!(split("[SPLIT]\n\n[SPLIT]\na"), vec!["a"]);
    }

    #[test]
    fn split_marker_inside_line_is_text() {
        assert_eq!(split("x[SPLIT]"), vec!["x[SPLIT]"]);
    }

    #[test]
    fn split_no_marker() {
        assert_eq!(split("a\nb"), vec!["a\nb"]);
    }

    #[test]
    fn split_empty() {
        assert!(split("").is_empty());
        assert!(split("[SPLIT]\n[SPLIT]").is_empty());
    }

    #[test]
    fn join_uses_crlf_and_ends_with_newline() {
        assert_eq!(join(&["a\nb", "c"]), "a\r\nb\r\n[SPLIT]\r\nc\r\n");
        assert_eq!(join(&[]), "");
    }

    #[test]
    fn roundtrip() {
        let xs = vec!["a\nb", "\n  indented\n\nx", "(´∀`)"];
        let joined = join(&xs);
        assert_eq!(split(&joined), xs);
    }

    #[test]
    fn encode_utf8_no_bom() {
        let e = encode("a한", Encoding::Utf8).unwrap();
        assert_eq!(e.bytes, "a한".as_bytes());
        assert_eq!(e.unmappable, 0);
    }

    #[test]
    fn encode_sjis_roundtrip() {
        let text = "(´・ω・`) ｱｯ ヽ(・∀・)ﾉ";
        let e = encode(text, Encoding::ShiftJis).unwrap();
        assert_eq!(e.unmappable, 0);
        let (back, lossy) = decode(&e.bytes, Encoding::ShiftJis);
        assert!(!lossy);
        assert_eq!(back, text);
    }

    #[test]
    fn encode_sjis_unmappable() {
        let e = encode("a\u{1F600}한", Encoding::ShiftJis).unwrap();
        let s = String::from_utf8(e.bytes).unwrap();
        assert_eq!(s, "a&#128512;&#54620;");
        assert_eq!(e.unmappable, 2);
    }

    #[test]
    fn encode_cp949_is_unsupported() {
        assert!(encode("a", Encoding::Cp949).is_err());
    }
}
