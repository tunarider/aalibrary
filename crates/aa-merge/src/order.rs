//! 묶음 안 항목 순서의 3방향 병합.

use std::collections::BTreeSet;

fn id_set(list: &[String]) -> BTreeSet<&String> {
    list.iter().collect()
}

/// 조상, 게시된 쪽, 다른 쪽의 순서를 병합한다. 결과는 `members`의 순열이다.
pub(crate) fn merge_order(
    base: &[String],
    published: &[String],
    other: &[String],
    members: &BTreeSet<String>,
) -> Vec<String> {
    // 1. 세 목록 모두에 있고 members에 드는 ID만 남겨 순서를 바꿨는지 본다.
    let (base_set, published_set, other_set) = (id_set(base), id_set(published), id_set(other));
    let common: BTreeSet<&String> = members
        .iter()
        .filter(|id| base_set.contains(id) && published_set.contains(id) && other_set.contains(id))
        .collect();
    let only_common = |list: &'_ [String]| -> Vec<String> {
        list.iter()
            .filter(|id| common.contains(id))
            .cloned()
            .collect()
    };
    let base_order = only_common(base);
    let published_changed = only_common(published) != base_order;
    let other_changed = only_common(other) != base_order;

    // 2. 뼈대와 손님을 정한다.
    let guest_is_other = published_changed || !other_changed;
    let (skeleton, guest) = if guest_is_other {
        (published, other)
    } else {
        (other, published)
    };

    // 3. 뼈대에서 members에 드는 것만 남긴다(중복은 첫 번째만).
    let mut result: Vec<String> = Vec::new();
    let mut in_result: BTreeSet<String> = BTreeSet::new();
    for id in skeleton {
        if members.contains(id) && in_result.insert(id.clone()) {
            result.push(id.clone());
        }
    }

    // 4, 5. 손님 목록의 새 ID를 가까운 앞 이웃 뒤에 끼운다.
    let guest_set = id_set(guest);
    for (index, id) in guest.iter().enumerate() {
        if !members.contains(id) || in_result.contains(id) {
            continue;
        }
        let mut position = guest[..index]
            .iter()
            .rev()
            .find(|prev| in_result.contains(*prev))
            .and_then(|anchor| result.iter().position(|r| r == anchor))
            .map_or(0, |at| at + 1);
        if guest_is_other {
            while position < result.len() && !guest_set.contains(&result[position]) {
                position += 1;
            }
        }
        result.insert(position, id.clone());
        in_result.insert(id.clone());
    }

    // 6. 어느 목록에도 없는 members는 ID 오름차순으로 맨 끝에 붙인다.
    result.extend(
        members
            .iter()
            .filter(|id| !in_result.contains(*id))
            .cloned(),
    );
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &str) -> Vec<String> {
        s.split_whitespace().map(String::from).collect()
    }

    fn m(s: &str) -> BTreeSet<String> {
        s.split_whitespace().map(String::from).collect()
    }

    fn check(base: &str, published: &str, other: &str, members: &str, expected: &str) {
        let got = merge_order(&v(base), &v(published), &v(other), &m(members));
        assert_eq!(got, v(expected));
    }

    #[test]
    fn both_append_published_first() {
        check("a b", "a b p", "a b o", "a b p o", "a b p o");
    }

    #[test]
    fn insert_after_same_anchor_published_first() {
        check("a b", "a p b", "a o b", "a b p o", "a p o b");
    }

    #[test]
    fn other_inserts_at_front() {
        check("a", "a", "o a", "a o", "o a");
    }

    #[test]
    fn both_insert_at_front_published_first() {
        check("a", "p a", "o a", "a p o", "p o a");
    }

    #[test]
    fn other_reorders_published_untouched() {
        check("a b c", "a b c", "c a b", "a b c", "c a b");
    }

    #[test]
    fn other_reorders_and_published_adds() {
        check("a b c", "a b p c", "c a b", "a b c p", "c a b p");
    }

    #[test]
    fn both_reorder_published_wins() {
        check("a b c", "b a c", "c b a", "a b c", "b a c");
    }

    #[test]
    fn removed_members_are_dropped() {
        check("a b c", "a b c", "a c", "a c", "a c");
    }

    #[test]
    fn anchor_missing_falls_back_to_earlier_anchor() {
        check("a b", "a", "a b o", "a o", "a o");
    }

    #[test]
    fn unknown_members_go_last_sorted() {
        check("a", "a", "a", "a z y", "a y z");
    }

    #[test]
    fn empty_everything() {
        check("", "", "", "", "");
    }
}
