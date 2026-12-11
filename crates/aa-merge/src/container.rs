//! 매니페스트, 폴더, 묶음 메타의 3방향 병합.

use std::collections::BTreeMap;

use aa_format::{BundleMeta, Folder, Manifest};
use serde_json::{Value, json};

use crate::field::{Merger, resolve};
use crate::types::{Choices, Conflict, ConflictKey, Field, Resolution, Target};

pub(crate) fn merge_manifest(
    base: &Manifest,
    published: &Manifest,
    other: &Manifest,
    choices: &Choices,
) -> (Manifest, Vec<Conflict>) {
    let mut m = Merger::new(Target::Manifest, choices);
    let (title, _) = m.field(
        Field::Title,
        Some(&base.title),
        &published.title,
        &other.title,
        |s| json!(s),
    );
    let (description, _) = m.field(
        Field::Description,
        Some(&base.description),
        &published.description,
        &other.description,
        |s| json!(s),
    );
    let (language, _) = m.field(
        Field::Language,
        Some(&base.language),
        &published.language,
        &other.language,
        |s| json!(s),
    );
    let extra = m.extra(Some(&base.extra), &published.extra, &other.extra);
    let merged = Manifest {
        format: published.format.max(other.format),
        title,
        description,
        language,
        extra,
    };
    (merged, m.conflicts)
}

/// 존재 여부를 가른 결과.
enum Presence<'a, T> {
    /// 결과에 없다.
    Absent,
    /// 한쪽 값을 그대로 쓴다.
    Take(&'a T),
    /// 양쪽에 있으니 필드를 병합한다.
    Merge(&'a T, &'a T),
}

/// 폴더와 묶음 메타가 같이 쓰는 존재 여부 규칙. `Merge`가 아니면 필드 병합이 필요 없다.
fn presence<'a, T: PartialEq>(
    target: Target,
    base: Option<&T>,
    published: Option<&'a T>,
    other: Option<&'a T>,
    choices: &Choices,
    to_json: impl Fn(&T) -> Value,
) -> (Presence<'a, T>, Option<Conflict>) {
    let (kept, published_gone) = match (published, other) {
        (None, None) => return (Presence::Absent, None),
        (Some(p), Some(o)) => return (Presence::Merge(p, o), None),
        (Some(p), None) => (p, false),
        (None, Some(o)) => (o, true),
    };
    match base {
        None => (Presence::Take(kept), None),
        Some(b) if b == kept => (Presence::Absent, None),
        Some(_) => {
            let key = ConflictKey {
                target,
                field: Field::Existence,
            };
            let resolution = resolve(&key, choices);
            let (pv, ov) = if published_gone {
                (Value::Null, to_json(kept))
            } else {
                (to_json(kept), Value::Null)
            };
            let result = if resolution == Resolution::Keep {
                Presence::Take(kept)
            } else {
                Presence::Absent
            };
            let conflict = Conflict {
                key,
                published: pv,
                other: ov,
                resolution,
                clone_id: None,
            };
            (result, Some(conflict))
        }
    }
}

fn folder_json(f: &Folder) -> Value {
    json!({"id": f.id, "name": f.name, "parent": f.parent, "extra": f.extra})
}

fn meta_json(m: &BundleMeta) -> Value {
    json!({
        "id": m.id,
        "title": m.title,
        "parent": m.parent,
        "tags": m.tags,
        "source": m.source,
        "extra": m.extra,
    })
}

fn opt_json(v: &Option<String>) -> Value {
    v.as_ref().map_or(Value::Null, |s| json!(s))
}

/// 결과 순서는 게시된 쪽 순서, 그 뒤에 다른 쪽에서만 온 폴더를 다른 쪽 순서대로 붙인다.
pub(crate) fn merge_folders(
    base: &[Folder],
    published: &[Folder],
    other: &[Folder],
    choices: &Choices,
) -> (Vec<Folder>, Vec<Conflict>) {
    let by_id = |list: &'_ [Folder]| -> BTreeMap<String, usize> {
        list.iter()
            .enumerate()
            .map(|(i, f)| (f.id.clone(), i))
            .collect()
    };
    let (bi, pi, oi) = (by_id(base), by_id(published), by_id(other));
    let ids = published.iter().map(|f| &f.id).chain(
        other
            .iter()
            .map(|f| &f.id)
            .filter(|id| !pi.contains_key(*id)),
    );

    let mut out = Vec::new();
    let mut conflicts = Vec::new();
    for id in ids {
        let b = bi.get(id).map(|&i| &base[i]);
        let p = pi.get(id).map(|&i| &published[i]);
        let o = oi.get(id).map(|&i| &other[i]);
        let (presence, conflict) =
            presence(Target::Folder(id.clone()), b, p, o, choices, folder_json);
        conflicts.extend(conflict);
        match presence {
            Presence::Absent => {}
            Presence::Take(f) => out.push(f.clone()),
            Presence::Merge(p, o) => {
                let mut m = Merger::new(Target::Folder(id.clone()), choices);
                let (name, _) = m.field(Field::Name, b.map(|b| &b.name), &p.name, &o.name, |s| {
                    json!(s)
                });
                let (parent, _) = m.field(
                    Field::Parent,
                    b.map(|b| &b.parent),
                    &p.parent,
                    &o.parent,
                    opt_json,
                );
                let extra = m.extra(b.map(|b| &b.extra), &p.extra, &o.extra);
                conflicts.extend(m.conflicts);
                out.push(Folder {
                    id: id.clone(),
                    name,
                    parent,
                    extra,
                });
            }
        }
    }
    (out, conflicts)
}

/// 한쪽에 없으면 `None`. 결과가 `None`이면 묶음을 지운다.
pub(crate) fn merge_bundle_meta(
    id: &str,
    base: Option<&BundleMeta>,
    published: Option<&BundleMeta>,
    other: Option<&BundleMeta>,
    choices: &Choices,
) -> (Option<BundleMeta>, Vec<Conflict>) {
    let target = Target::Bundle(id.to_string());
    let (presence, conflict) = presence(target.clone(), base, published, other, choices, meta_json);
    let mut conflicts: Vec<Conflict> = conflict.into_iter().collect();
    let merged = match presence {
        Presence::Absent => None,
        Presence::Take(m) => Some(m.clone()),
        Presence::Merge(p, o) => {
            let mut m = Merger::new(target, choices);
            let (title, _) = m.field(
                Field::Title,
                base.map(|b| &b.title),
                &p.title,
                &o.title,
                |s| json!(s),
            );
            let (parent, _) = m.field(
                Field::Parent,
                base.map(|b| &b.parent),
                &p.parent,
                &o.parent,
                opt_json,
            );
            let (tags, _) = m.field(Field::Tags, base.map(|b| &b.tags), &p.tags, &o.tags, |t| {
                json!(t)
            });
            let (source, _) = m.field(
                Field::Source,
                base.map(|b| &b.source),
                &p.source,
                &o.source,
                opt_json,
            );
            let extra = m.extra(base.map(|b| &b.extra), &p.extra, &o.extra);
            conflicts.extend(m.conflicts);
            Some(BundleMeta {
                format: p.format.max(o.format),
                id: id.to_string(),
                title,
                parent,
                tags,
                source,
                extra,
            })
        }
    };
    (merged, conflicts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{folder, meta};
    use crate::types::{ConflictKey, Field, Resolution, Target};
    use serde_json::json;

    fn fkey(id: &str, field: Field) -> ConflictKey {
        ConflictKey {
            target: Target::Folder(id.into()),
            field,
        }
    }

    #[test]
    fn folder_rename_on_both_sides_takes_published() {
        let base = vec![folder("a", "0", None)];
        let p = vec![folder("a", "P", None)];
        let o = vec![folder("a", "O", None)];
        let (out, c) = merge_folders(&base, &p, &o, &Choices::new());
        assert_eq!(out[0].name, "P");
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].key, fkey("a", Field::Name));
        assert_eq!((&c[0].published, &c[0].other), (&json!("P"), &json!("O")));
        assert_eq!(c[0].resolution, Resolution::Published);

        let mut choices = Choices::new();
        choices.insert(fkey("a", Field::Name), Resolution::Other);
        let (out, _) = merge_folders(&base, &p, &o, &choices);
        assert_eq!(out[0].name, "O");
    }

    #[test]
    fn folder_rename_and_move_merge() {
        let base = vec![folder("a", "0", None), folder("p", "P", None)];
        let p = vec![folder("a", "N", None), folder("p", "P", None)];
        let o = vec![folder("a", "0", Some("p")), folder("p", "P", None)];
        let (out, c) = merge_folders(&base, &p, &o, &Choices::new());
        assert_eq!(
            (out[0].name.as_str(), out[0].parent.as_deref()),
            ("N", Some("p"))
        );
        assert!(c.is_empty());
    }

    #[test]
    fn folder_deleted_vs_renamed_keeps() {
        let base = vec![folder("a", "0", None)];
        let o = vec![folder("a", "O", None)];
        let (out, c) = merge_folders(&base, &[], &o, &Choices::new());
        assert_eq!(out, o);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].key, fkey("a", Field::Existence));
        assert_eq!(c[0].resolution, Resolution::Keep);
        assert_eq!(c[0].published, json!(null));
        assert_ne!(c[0].other, json!(null));

        let mut choices = Choices::new();
        choices.insert(fkey("a", Field::Existence), Resolution::Delete);
        let (out, _) = merge_folders(&base, &[], &o, &choices);
        assert!(out.is_empty());
    }

    #[test]
    fn folder_deleted_vs_unchanged_is_removed() {
        let base = vec![folder("a", "0", None)];
        let (out, c) = merge_folders(&base, &base, &[], &Choices::new());
        assert!(out.is_empty() && c.is_empty());
    }

    #[test]
    fn folder_added_on_other_is_appended() {
        let p = vec![folder("a", "A", None), folder("b", "B", None)];
        let o = vec![
            folder("n2", "N2", None),
            folder("a", "A", None),
            folder("n1", "N1", None),
        ];
        let (out, c) = merge_folders(&[], &p, &o, &Choices::new());
        let ids: Vec<&str> = out.iter().map(|f| f.id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "n2", "n1"]);
        assert!(c.is_empty());
    }

    #[test]
    fn folder_added_on_both_sides_differing_conflicts() {
        let p = vec![folder("a", "P", None)];
        let o = vec![folder("a", "O", None)];
        let (out, c) = merge_folders(&[], &p, &o, &Choices::new());
        assert_eq!(out[0].name, "P");
        assert_eq!(c.len(), 1);
    }

    #[test]
    fn folder_extra_merges_per_key() {
        let mut base = folder("a", "A", None);
        base.extra.insert("k".into(), json!(1));
        let mut p = base.clone();
        p.extra.insert("k".into(), json!(2));
        let mut o = base.clone();
        o.extra.insert("z".into(), json!(3));
        let (out, c) = merge_folders(&[base], &[p], &[o], &Choices::new());
        assert_eq!(out[0].extra["k"], json!(2));
        assert_eq!(out[0].extra["z"], json!(3));
        assert!(c.is_empty());
    }

    fn bkey(id: &str, field: Field) -> ConflictKey {
        ConflictKey {
            target: Target::Bundle(id.into()),
            field,
        }
    }

    #[test]
    fn bundle_meta_title_parent_conflicts_default_published() {
        let base = meta("x", "0", None);
        let p = meta("x", "P", Some("f1"));
        let o = meta("x", "O", Some("f2"));
        let (out, c) = merge_bundle_meta("x", Some(&base), Some(&p), Some(&o), &Choices::new());
        let out = out.unwrap();
        assert_eq!(
            (out.title.as_str(), out.parent.as_deref()),
            ("P", Some("f1"))
        );
        assert_eq!(c.len(), 2);
        let parent = c
            .iter()
            .find(|c| c.key == bkey("x", Field::Parent))
            .unwrap();
        assert_eq!(
            (&parent.published, &parent.other),
            (&json!("f1"), &json!("f2"))
        );
        assert!(c.iter().any(|c| c.key == bkey("x", Field::Title)));
    }

    #[test]
    fn bundle_source_and_tags_one_side() {
        let base = meta("x", "T", None);
        let mut p = base.clone();
        p.source = Some("s".into());
        let mut o = base.clone();
        o.tags = vec!["t".into()];
        let (out, c) = merge_bundle_meta("x", Some(&base), Some(&p), Some(&o), &Choices::new());
        let out = out.unwrap();
        assert_eq!(
            (out.source.as_deref(), out.tags),
            (Some("s"), vec!["t".to_string()])
        );
        assert!(c.is_empty());
    }

    #[test]
    fn bundle_meta_format_takes_max() {
        let base = meta("x", "T", None);
        let p = base.clone();
        let mut o = base.clone();
        o.format = 2;
        let (out, _) = merge_bundle_meta("x", Some(&base), Some(&p), Some(&o), &Choices::new());
        assert_eq!(out.unwrap().format, 2);
        let mut p2 = base.clone();
        p2.format = 3;
        let (out, _) = merge_bundle_meta("x", Some(&base), Some(&p2), Some(&o), &Choices::new());
        assert_eq!(out.unwrap().format, 3);
    }

    #[test]
    fn bundle_meta_existence_rules() {
        let base = meta("x", "0", None);
        let edited = meta("x", "E", None);
        let c0 = Choices::new();
        assert_eq!(
            merge_bundle_meta("x", None, None, None, &c0),
            (None, vec![])
        );
        let (out, c) = merge_bundle_meta("x", None, None, Some(&edited), &c0);
        assert_eq!((out, c.len()), (Some(edited.clone()), 0));
        let (out, c) = merge_bundle_meta("x", Some(&base), Some(&base), None, &c0);
        assert_eq!((out, c.len()), (None, 0));
        let (out, c) = merge_bundle_meta("x", Some(&base), None, Some(&edited), &c0);
        assert_eq!(out, Some(edited.clone()));
        assert_eq!(c[0].key, bkey("x", Field::Existence));
        assert_eq!(c[0].resolution, Resolution::Keep);
        assert_eq!(c[0].published, json!(null));
        let mut ch = Choices::new();
        ch.insert(bkey("x", Field::Existence), Resolution::Delete);
        let (out, c) = merge_bundle_meta("x", Some(&base), Some(&edited), None, &ch);
        assert_eq!(out, None);
        assert_eq!(c[0].other, json!(null));
        assert_eq!(c[0].resolution, Resolution::Delete);
    }

    #[test]
    fn manifest_title_conflict_default_published_and_choice_other() {
        let base = Manifest::new("0");
        let p = Manifest::new("P");
        let o = Manifest::new("O");
        let (out, c) = merge_manifest(&base, &p, &o, &Choices::new());
        assert_eq!(out.title, "P");
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].key.target, Target::Manifest);
        assert_eq!(c[0].key.field, Field::Title);
        let mut ch = Choices::new();
        ch.insert(c[0].key.clone(), Resolution::Other);
        let (out, _) = merge_manifest(&base, &p, &o, &ch);
        assert_eq!(out.title, "O");
    }

    #[test]
    fn manifest_other_fields_extra_and_format() {
        let base = Manifest::new("T");
        let mut p = base.clone();
        p.description = "d".into();
        let mut o = base.clone();
        o.language = "en".into();
        o.format = 2;
        o.extra.insert("k".into(), json!(1));
        let (out, c) = merge_manifest(&base, &p, &o, &Choices::new());
        assert_eq!(
            (out.description.as_str(), out.language.as_str(), out.format),
            ("d", "en", 2)
        );
        assert_eq!(out.extra["k"], json!(1));
        assert!(c.is_empty());
    }
}
