//! 필드 하나의 3방향 비교와 선택 해석.

use aa_format::Extra;
use serde_json::Value;

use crate::types::{Choices, Conflict, ConflictKey, Field, Resolution, Target};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Pick {
    /// 양쪽이 같다.
    Same,
    /// 게시된 쪽 값을 쓴다.
    Published,
    /// 다른 쪽 값을 쓴다.
    Other,
    /// 양쪽이 서로 다르게 바꿨다.
    Conflict,
}

/// 조상이 없으면(양쪽이 새로 만든 것) 같을 때만 `Same`이고 다르면 `Conflict`다.
pub(crate) fn three_way<T: PartialEq>(base: Option<&T>, published: &T, other: &T) -> Pick {
    if published == other {
        Pick::Same
    } else if base == Some(published) {
        Pick::Other
    } else if base == Some(other) {
        Pick::Published
    } else {
        Pick::Conflict
    }
}

/// `choices`의 값이 그 필드에서 허용되면 그것을, 아니면 기본값을 돌려준다.
pub(crate) fn resolve(key: &ConflictKey, choices: &Choices) -> Resolution {
    let allowed = key.field.allowed();
    match choices.get(key) {
        Some(r) if allowed.contains(r) => r.clone(),
        _ => allowed[0].clone(),
    }
}

/// 필드 하나를 병합한다. 겹치면 `Conflict`를 쌓고 적용한 해결을 함께 돌려준다.
pub(crate) struct Merger<'a> {
    target: Target,
    choices: &'a Choices,
    pub(crate) conflicts: Vec<Conflict>,
}

impl<'a> Merger<'a> {
    pub(crate) fn new(target: Target, choices: &'a Choices) -> Self {
        Merger {
            target,
            choices,
            conflicts: Vec::new(),
        }
    }
}

impl Merger<'_> {
    pub(crate) fn field<T: PartialEq + Clone>(
        &mut self,
        field: Field,
        base: Option<&T>,
        published: &T,
        other: &T,
        to_json: impl Fn(&T) -> Value,
    ) -> (T, Resolution) {
        match three_way(base, published, other) {
            Pick::Same | Pick::Published => (published.clone(), Resolution::Published),
            Pick::Other => (other.clone(), Resolution::Other),
            Pick::Conflict => {
                let key = ConflictKey {
                    target: self.target.clone(),
                    field,
                };
                let resolution = resolve(&key, self.choices);
                self.conflicts.push(Conflict {
                    key,
                    published: to_json(published),
                    other: to_json(other),
                    resolution: resolution.clone(),
                    clone_id: None,
                });
                let value = if resolution == Resolution::Other {
                    other.clone()
                } else {
                    published.clone()
                };
                (value, resolution)
            }
        }
    }

    /// `extra`를 키마다 병합한다. 키가 없는 것도 값으로 친다.
    pub(crate) fn extra(
        &mut self,
        base: Option<&Extra>,
        published: &Extra,
        other: &Extra,
    ) -> Extra {
        let mut keys: Vec<&String> = published.keys().chain(other.keys()).collect();
        if let Some(b) = base {
            keys.extend(b.keys());
        }
        keys.sort();
        keys.dedup();
        let mut merged = Extra::new();
        for k in keys {
            let b = base.map(|b| b.get(k));
            let (value, _) = self.field(
                Field::Extra(k.clone()),
                b.as_ref(),
                &published.get(k),
                &other.get(k),
                |v| v.cloned().unwrap_or(Value::Null),
            );
            if let Some(v) = value {
                merged.insert(k.clone(), v.clone());
            }
        }
        merged
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_way_cases() {
        assert_eq!(three_way(Some(&0), &1, &1), Pick::Same);
        assert_eq!(three_way(Some(&0), &0, &2), Pick::Other);
        assert_eq!(three_way(Some(&0), &1, &0), Pick::Published);
        assert_eq!(three_way(Some(&0), &1, &2), Pick::Conflict);
        assert_eq!(three_way(None, &1, &1), Pick::Same);
        assert_eq!(three_way(None, &1, &2), Pick::Conflict);
    }

    #[test]
    fn resolve_uses_valid_choice_else_default() {
        let key = |field| ConflictKey {
            target: Target::Item("x".into()),
            field,
        };
        let mut choices = Choices::new();
        choices.insert(key(Field::Title), Resolution::KeepBoth);
        choices.insert(key(Field::Tags), Resolution::Other);
        assert_eq!(resolve(&key(Field::Title), &choices), Resolution::Published);
        assert_eq!(resolve(&key(Field::Tags), &choices), Resolution::Other);
        assert_eq!(resolve(&key(Field::Body), &choices), Resolution::KeepBoth);
        assert_eq!(resolve(&key(Field::Existence), &choices), Resolution::Keep);
    }
}
