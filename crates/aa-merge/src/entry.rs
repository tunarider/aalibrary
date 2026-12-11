//! 항목(AA 또는 구획) 하나의 3방향 병합.

use aa_format::{Aa, Entry, Section, derived_id};
use serde_json::{Value, json};

use crate::field::{Merger, Pick, resolve, three_way};
use crate::types::{Choices, Conflict, ConflictKey, Field, Resolution, Target};

pub(crate) struct EntryOutcome {
    /// `None`이면 결과에서 지운다.
    pub(crate) entry: Option<Entry>,
    /// 둘 다 남기기로 생긴 사본. 원본 바로 뒤에 놓는다.
    pub(crate) clone: Option<Aa>,
    pub(crate) conflicts: Vec<Conflict>,
}

pub(crate) fn merge_entry(
    id: &str,
    base: Option<&Entry>,
    published: Option<&Entry>,
    other: Option<&Entry>,
    choices: &Choices,
) -> EntryOutcome {
    let plain = |entry: Option<Entry>| EntryOutcome {
        entry,
        clone: None,
        conflicts: Vec::new(),
    };
    match (published, other) {
        (None, None) => plain(None),
        (Some(p), None) => one_side_gone(id, base, p, Gone::Other, choices),
        (None, Some(o)) => one_side_gone(id, base, o, Gone::Published, choices),
        (Some(Entry::Aa(p)), Some(Entry::Aa(o))) => {
            let base = match base {
                Some(Entry::Aa(b)) => Some(b),
                _ => None,
            };
            merge_aa(id, base, p, o, choices)
        }
        (Some(Entry::Section(p)), Some(Entry::Section(o))) => {
            let base = match base {
                Some(Entry::Section(b)) => Some(b),
                _ => None,
            };
            merge_section(id, base, p, o, choices)
        }
        (Some(p), Some(o)) => merge_kinds(id, base, p, o, choices),
    }
}

/// 어느 쪽에서 항목이 없어졌는가.
enum Gone {
    Published,
    Other,
}

/// 한쪽에만 남은 항목을 다룬다. 추가, 변경 없는 삭제, 삭제와 수정의 겹침.
fn one_side_gone(
    id: &str,
    base: Option<&Entry>,
    kept: &Entry,
    gone: Gone,
    choices: &Choices,
) -> EntryOutcome {
    let mut out = EntryOutcome {
        entry: None,
        clone: None,
        conflicts: Vec::new(),
    };
    match base {
        None => out.entry = Some(kept.clone()),
        Some(b) if b == kept => {}
        Some(_) => {
            let key = item_key(id, Field::Existence);
            let resolution = resolve(&key, choices);
            let (published, other) = match gone {
                Gone::Published => (Value::Null, entry_json(kept)),
                Gone::Other => (entry_json(kept), Value::Null),
            };
            if resolution == Resolution::Keep {
                out.entry = Some(kept.clone());
            }
            out.conflicts.push(Conflict {
                key,
                published,
                other,
                resolution,
                clone_id: None,
            });
        }
    }
    out
}

/// 양쪽의 종류(AA와 구획)가 다른 항목. 필드가 아니라 항목 전체를 3방향으로 비교한다.
/// 양쪽이 다르게 바꿨으면 `Body` 겹침 하나로 낸다.
fn merge_kinds(
    id: &str,
    base: Option<&Entry>,
    p: &Entry,
    o: &Entry,
    choices: &Choices,
) -> EntryOutcome {
    let mut out = EntryOutcome {
        entry: Some(p.clone()),
        clone: None,
        conflicts: Vec::new(),
    };
    match three_way(base, p, o) {
        Pick::Same | Pick::Published => {}
        Pick::Other => out.entry = Some(o.clone()),
        Pick::Conflict => {
            let key = item_key(id, Field::Body);
            let resolution = resolve(&key, choices);
            match resolution {
                Resolution::Other => out.entry = Some(o.clone()),
                // 구획에는 본문이 없으므로 다른 쪽이 AA일 때만 사본을 만든다.
                Resolution::KeepBoth => {
                    if let Entry::Aa(oa) = o {
                        out.clone = Some(keep_both_copy(id, oa));
                    }
                }
                _ => {}
            }
            out.conflicts.push(Conflict {
                key,
                published: entry_json(p),
                other: entry_json(o),
                resolution,
                clone_id: out.clone.as_ref().map(|c| c.id.clone()),
            });
        }
    }
    out
}

/// 둘 다 남기기에서 다른 쪽 AA로 만드는 사본. ID만 새로 짓고 나머지는 다른 쪽 것이다.
fn keep_both_copy(id: &str, o: &Aa) -> Aa {
    Aa {
        id: derived_id(&["keep-both", id, &o.body]),
        title: o.title.clone(),
        tags: o.tags.clone(),
        body: o.body.clone(),
        extra: o.extra.clone(),
    }
}

fn item_key(id: &str, field: Field) -> ConflictKey {
    ConflictKey {
        target: Target::Item(id.to_string()),
        field,
    }
}

fn merge_aa(id: &str, base: Option<&Aa>, p: &Aa, o: &Aa, choices: &Choices) -> EntryOutcome {
    let mut m = Merger::new(Target::Item(id.to_string()), choices);
    let (title, _) = m.field(
        Field::Title,
        base.map(|b| &b.title),
        &p.title,
        &o.title,
        |t| t.as_ref().map_or(Value::Null, |s| json!(s)),
    );
    let (tags, _) = m.field(Field::Tags, base.map(|b| &b.tags), &p.tags, &o.tags, |t| {
        json!(t)
    });
    let (body, body_resolution) =
        m.field(Field::Body, base.map(|b| &b.body), &p.body, &o.body, |s| {
            json!(s)
        });
    let extra = m.extra(base.map(|b| &b.extra), &p.extra, &o.extra);
    let mut conflicts = m.conflicts;

    let clone = (body_resolution == Resolution::KeepBoth).then(|| keep_both_copy(id, o));
    if let Some(c) = &clone {
        let body_conflict = conflicts
            .iter_mut()
            .find(|c| c.key.field == Field::Body)
            .expect("KeepBoth는 본문 겹침에서만 나온다");
        body_conflict.clone_id = Some(c.id.clone());
    }
    EntryOutcome {
        entry: Some(Entry::Aa(Aa {
            id: id.to_string(),
            title,
            tags,
            body,
            extra,
        })),
        clone,
        conflicts,
    }
}

fn merge_section(
    id: &str,
    base: Option<&Section>,
    p: &Section,
    o: &Section,
    choices: &Choices,
) -> EntryOutcome {
    let mut m = Merger::new(Target::Item(id.to_string()), choices);
    let (title, _) = m.field(
        Field::Title,
        base.map(|b| &b.title),
        &p.title,
        &o.title,
        |s| json!(s),
    );
    let extra = m.extra(base.map(|b| &b.extra), &p.extra, &o.extra);
    EntryOutcome {
        entry: Some(Entry::Section(Section {
            id: id.to_string(),
            title,
            extra,
        })),
        clone: None,
        conflicts: m.conflicts,
    }
}

/// 겹친 항목의 한쪽 값으로 보여 줄 항목의 JSON.
fn entry_json(entry: &Entry) -> Value {
    match entry {
        Entry::Aa(a) => json!({
            "id": a.id,
            "title": a.title,
            "tags": a.tags,
            "body": a.body,
            "extra": a.extra,
        }),
        Entry::Section(s) => json!({
            "id": s.id,
            "title": s.title,
            "extra": s.extra,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{aa, aa_t, sec};
    use aa_format::{Aa, derived_id};
    use serde_json::json;

    const X: &str = "aaaaaaaaaa";

    fn key(field: Field) -> ConflictKey {
        ConflictKey {
            target: Target::Item(X.to_string()),
            field,
        }
    }

    fn as_aa(e: Option<Entry>) -> Aa {
        match e {
            Some(Entry::Aa(a)) => a,
            other => panic!("AA가 아님: {other:?}"),
        }
    }

    fn with_tags(e: Entry, tags: &[&str]) -> Entry {
        let Entry::Aa(a) = e else { panic!() };
        Entry::Aa(Aa {
            tags: tags.iter().map(|t| t.to_string()).collect(),
            ..a
        })
    }

    fn with_extra(e: Entry, pairs: &[(&str, &str)]) -> Entry {
        let Entry::Aa(mut a) = e else { panic!() };
        for (k, v) in pairs {
            a.extra.insert(k.to_string(), json!(v));
        }
        Entry::Aa(a)
    }

    #[test]
    fn body_changed_on_both_sides_keeps_both_by_default() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa_t(X, "게시", "P")),
            Some(&aa_t(X, "다른", "O")),
            &Choices::new(),
        );
        let Some(Entry::Aa(orig)) = out.entry else {
            panic!()
        };
        assert_eq!(
            (orig.id.as_str(), orig.body.as_str(), orig.title.as_deref()),
            (X, "P", Some("게시"))
        );
        let clone = out.clone.unwrap();
        assert_eq!(clone.id, derived_id(&["keep-both", X, "O"]));
        assert_eq!(
            (clone.body.as_str(), clone.title.as_deref()),
            ("O", Some("다른"))
        );
        let body = out
            .conflicts
            .iter()
            .find(|c| c.key.field == Field::Body)
            .unwrap();
        assert_eq!(
            (body.resolution.clone(), body.clone_id.clone()),
            (Resolution::KeepBoth, Some(clone.id))
        );
        assert!(
            out.conflicts
                .iter()
                .any(|c| c.key.field == Field::Title && c.resolution == Resolution::Published)
        );
    }

    #[test]
    fn one_side_change_is_taken() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "0")),
            Some(&aa(X, "O")),
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "O");
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn different_fields_merge_without_conflict() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa_t(X, "T", "0")),
            Some(&aa(X, "O")),
            &Choices::new(),
        );
        let a = as_aa(out.entry);
        assert_eq!((a.title.as_deref(), a.body.as_str()), (Some("T"), "O"));
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn same_change_on_both_sides_is_not_a_conflict() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "N")),
            Some(&aa(X, "N")),
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "N");
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn body_choice_other_replaces_original() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Body), Resolution::Other);
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "P")),
            Some(&aa(X, "O")),
            &choices,
        );
        assert_eq!(as_aa(out.entry).body, "O");
        assert!(out.clone.is_none());
        assert_eq!(out.conflicts[0].resolution, Resolution::Other);
    }

    #[test]
    fn body_choice_published_drops_other() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Body), Resolution::Published);
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "P")),
            Some(&aa(X, "O")),
            &choices,
        );
        assert_eq!(as_aa(out.entry).body, "P");
        assert!(out.clone.is_none());
    }

    #[test]
    fn title_and_tags_conflict_default_published() {
        let base = with_tags(aa_t(X, "0", "b"), &["t0"]);
        let p = with_tags(aa_t(X, "P", "b"), &["tp"]);
        let o = with_tags(aa_t(X, "O", "b"), &["to"]);
        let out = merge_entry(X, Some(&base), Some(&p), Some(&o), &Choices::new());
        let a = as_aa(out.entry);
        assert_eq!((a.title.as_deref(), a.tags), (Some("P"), vec!["tp".into()]));
        assert_eq!(out.conflicts.len(), 2);
        let title = out
            .conflicts
            .iter()
            .find(|c| c.key.field == Field::Title)
            .unwrap();
        assert_eq!((&title.published, &title.other), (&json!("P"), &json!("O")));
        let tags = out
            .conflicts
            .iter()
            .find(|c| c.key.field == Field::Tags)
            .unwrap();
        assert_eq!(
            (&tags.published, &tags.other),
            (&json!(["tp"]), &json!(["to"]))
        );
    }

    #[test]
    fn extra_keys_merge_per_key() {
        let base = with_extra(aa(X, "b"), &[("meta_a", "0"), ("meta_b", "0"), ("zz", "z")]);
        let p = with_extra(aa(X, "b"), &[("meta_a", "P"), ("meta_b", "0"), ("zz", "z")]);
        let o = with_extra(aa(X, "b"), &[("meta_a", "0"), ("meta_b", "O"), ("zz", "z")]);
        let out = merge_entry(X, Some(&base), Some(&p), Some(&o), &Choices::new());
        let a = as_aa(out.entry);
        assert_eq!(a.extra["meta_a"], json!("P"));
        assert_eq!(a.extra["meta_b"], json!("O"));
        assert_eq!(a.extra["zz"], json!("z"));
        assert!(out.conflicts.is_empty());
    }

    #[test]
    fn extra_key_removed_vs_changed_is_conflict_with_absent_value() {
        let base = with_extra(aa(X, "b"), &[("meta_a", "0")]);
        let p = aa(X, "b");
        let o = with_extra(aa(X, "b"), &[("meta_a", "O")]);
        let out = merge_entry(X, Some(&base), Some(&p), Some(&o), &Choices::new());
        assert!(as_aa(out.entry).extra.is_empty());
        let c = &out.conflicts[0];
        assert_eq!(c.key.field, Field::Extra("meta_a".into()));
        assert_eq!((&c.published, &c.other), (&json!(null), &json!("O")));
    }

    #[test]
    fn delete_vs_edit_keeps_by_default() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            None,
            Some(&aa(X, "O")),
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "O");
        let c = &out.conflicts[0];
        assert_eq!(c.key.field, Field::Existence);
        assert_eq!(c.resolution, Resolution::Keep);
        assert_eq!(c.published, json!(null));
        assert_ne!(c.other, json!(null));
    }

    #[test]
    fn delete_vs_edit_choice_delete() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Existence), Resolution::Delete);
        let out = merge_entry(X, Some(&aa(X, "0")), None, Some(&aa(X, "O")), &choices);
        assert!(out.entry.is_none());
        assert_eq!(out.conflicts[0].resolution, Resolution::Delete);
    }

    #[test]
    fn edit_vs_delete_on_other_side() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "P")),
            None,
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "P");
        let c = &out.conflicts[0];
        assert_eq!(c.other, json!(null));
        assert_ne!(c.published, json!(null));
    }

    #[test]
    fn delete_vs_unchanged_deletes() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            None,
            Some(&aa(X, "0")),
            &Choices::new(),
        );
        assert!(out.entry.is_none() && out.conflicts.is_empty());
    }

    #[test]
    fn deleted_on_both_sides() {
        let out = merge_entry(X, Some(&aa(X, "0")), None, None, &Choices::new());
        assert!(out.entry.is_none() && out.conflicts.is_empty());
    }

    #[test]
    fn added_on_one_side() {
        let out = merge_entry(X, None, None, Some(&aa(X, "O")), &Choices::new());
        assert_eq!(as_aa(out.entry).body, "O");
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn added_on_both_sides_differently() {
        let out = merge_entry(
            X,
            None,
            Some(&aa(X, "P")),
            Some(&aa(X, "O")),
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "P");
        assert_eq!(out.clone.unwrap().body, "O");
    }

    #[test]
    fn kind_mismatch_conflict_keeps_section_and_aa_copy() {
        let other = with_extra(with_tags(aa_t(X, "다른", "O"), &["to"]), &[("k", "v")]);
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&sec(X, "구획")),
            Some(&other),
            &Choices::new(),
        );
        assert_eq!(out.entry, Some(sec(X, "구획")));
        let clone = out.clone.expect("다른 쪽 AA의 사본");
        assert_eq!(clone.id, derived_id(&["keep-both", X, "O"]));
        assert_eq!(
            (clone.body.as_str(), clone.title.as_deref()),
            ("O", Some("다른"))
        );
        // 사본의 태그와 extra는 다른 쪽 것이다.
        assert_eq!(
            (clone.tags.clone(), clone.extra["k"].clone()),
            (vec!["to".to_string()], json!("v"))
        );
        assert_eq!(out.conflicts.len(), 1);
        let c = &out.conflicts[0];
        assert_eq!(c.key, key(Field::Body));
        assert_eq!(
            (c.resolution.clone(), c.clone_id.clone()),
            (Resolution::KeepBoth, Some(clone.id))
        );
        assert_eq!(
            (&c.published, &c.other),
            (&entry_json(&sec(X, "구획")), &entry_json(&other))
        );
    }

    #[test]
    fn kind_mismatch_conflict_aa_published_keeps_only_aa() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "P")),
            Some(&sec(X, "구획")),
            &Choices::new(),
        );
        assert_eq!(out.entry, Some(aa(X, "P")));
        assert!(out.clone.is_none());
        assert_eq!(out.conflicts.len(), 1);
        let c = &out.conflicts[0];
        assert_eq!(c.key, key(Field::Body));
        assert_eq!(
            (c.resolution.clone(), c.clone_id.clone()),
            (Resolution::KeepBoth, None)
        );
    }

    #[test]
    fn kind_change_on_other_side_only_is_taken() {
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&aa(X, "0")),
            Some(&sec(X, "구획")),
            &Choices::new(),
        );
        assert_eq!(out.entry, Some(sec(X, "구획")));
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn kind_change_on_published_side_only_is_kept() {
        let out = merge_entry(
            X,
            Some(&sec(X, "구획")),
            Some(&aa(X, "P")),
            Some(&sec(X, "구획")),
            &Choices::new(),
        );
        assert_eq!(out.entry, Some(aa(X, "P")));
        assert!(out.conflicts.is_empty() && out.clone.is_none());
    }

    #[test]
    fn kind_mismatch_choice_other_takes_other_entry() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Body), Resolution::Other);
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&sec(X, "구획")),
            Some(&aa(X, "O")),
            &choices,
        );
        assert_eq!(out.entry, Some(aa(X, "O")));
        assert!(out.clone.is_none());
        assert_eq!(out.conflicts[0].resolution, Resolution::Other);
    }

    #[test]
    fn kind_mismatch_choice_published_takes_published_entry() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Body), Resolution::Published);
        let out = merge_entry(
            X,
            Some(&aa(X, "0")),
            Some(&sec(X, "구획")),
            Some(&aa(X, "O")),
            &choices,
        );
        assert_eq!(out.entry, Some(sec(X, "구획")));
        assert!(out.clone.is_none());
        assert_eq!(out.conflicts[0].resolution, Resolution::Published);
    }

    #[test]
    fn base_of_other_kind_counts_as_no_base() {
        // 조상은 구획, 양쪽은 AA. 조상이 없는 것으로 보고 본문을 비교한다.
        let out = merge_entry(
            X,
            Some(&sec(X, "구획")),
            Some(&aa(X, "P")),
            Some(&aa(X, "O")),
            &Choices::new(),
        );
        assert_eq!(as_aa(out.entry).body, "P");
        assert_eq!(out.clone.unwrap().body, "O");
        assert_eq!(out.conflicts[0].key, key(Field::Body));
    }

    #[test]
    fn section_title_conflict_and_extra() {
        let out = merge_entry(
            X,
            Some(&sec(X, "0")),
            Some(&sec(X, "P")),
            Some(&sec(X, "O")),
            &Choices::new(),
        );
        assert_eq!(out.entry, Some(sec(X, "P")));
        assert_eq!(out.conflicts[0].key.field, Field::Title);
    }

    #[test]
    fn invalid_choice_falls_back_to_default() {
        let mut choices = Choices::new();
        choices.insert(key(Field::Title), Resolution::KeepBoth);
        let out = merge_entry(
            X,
            Some(&aa_t(X, "0", "b")),
            Some(&aa_t(X, "P", "b")),
            Some(&aa_t(X, "O", "b")),
            &choices,
        );
        assert_eq!(as_aa(out.entry).title.as_deref(), Some("P"));
        assert_eq!(out.conflicts[0].resolution, Resolution::Published);
    }
}
