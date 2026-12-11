//! 화면이 주는 객체를 그대로 저장하는 JSON 파일: 데이터 폴더의 `settings.json`(전역 설정), 서랍의
//! `view.json`(화면 상태). 서고의 다른 JSON 기록도 저장에 이것을 쓴다.

use crate::error::AppError;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal {
        detail: e.to_string(),
    }
}

/// 파일이 없으면 빈 객체. 해석할 수 없거나 객체가 아니면 `<이름>.broken-<유닉스 초>`로
/// 옮겨 두고 빈 객체를 돌려준다. 파일을 읽지 못하면(권한 등) `Internal`.
pub fn load_settings(path: &Path) -> Result<Value, AppError> {
    match std::fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(value) if value.is_object() => Ok(value),
            _ => {
                move_aside(path)?;
                Ok(Value::Object(Map::new()))
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Object(Map::new())),
        Err(e) => Err(internal(e)),
    }
}

/// 읽을 수 없는 파일을 `<이름>.broken-<유닉스 초>`로 옮겨 둔다(지우지 않는다).
pub(crate) fn move_aside(path: &Path) -> Result<(), AppError> {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut target = path.as_os_str().to_owned();
    target.push(format!(".broken-{secs}"));
    std::fs::rename(path, PathBuf::from(target)).map_err(internal)
}

/// 객체가 아니면 `Internal`. 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 덮는다.
pub fn save_settings(path: &Path, value: &Value) -> Result<(), AppError> {
    if !value.is_object() {
        return Err(internal("설정은 객체여야 합니다"));
    }
    let text = serde_json::to_string_pretty(value).map_err(internal)?;
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(internal)?;
    }
    std::fs::write(&tmp, text).map_err(internal)?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        internal(e)
    })
}
