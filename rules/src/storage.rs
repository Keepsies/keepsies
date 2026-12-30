//! The rules on a model chain: each rule by hand, then hostile traffic.
use super::proof::Sha256;
use super::sim::*;
type H = [u8; 32];
fn hash(parts: &[&[u8]]) -> H { let mut s = Sha256::new(); for p in parts { s.add(p); } s.end() }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
fn or_dash(s: String) -> String { if s.is_empty() { "-".into() } else { s } }
/// The root over `leaves`, and the hashes beside leaf `i`'s way up.
fn tree(leaves: &[Vec<u8>], mut i: usize) -> (H, String) {
    let mut row: Vec<H> = leaves.iter().map(|l| hash(&[&[0], l])).collect(); let mut path = String::new();
    while row.len() > 1 { if let Some(h) = row.get(i ^ 1) { path += &hex(h); } row = row.chunks(2).map(|c| if c.len() == 2 { hash(&[&[1], &c[0], &c[1]]) } else { c[0] }).collect(); i >>= 1; }
    (row[0], path)
}
fn blocks(file: usize) -> Vec<Vec<u8>> { (0..file * 2 + 1).map(|b| vec![(file * 16 + b) as u8; if b == file * 2 { 7 } else { 1024 }]).collect() }
fn leaf(file: usize) -> Vec<u8> { let b = blocks(file); let mut l = tree(&b, 0).0.to_vec(); l.extend((b.len() as u32).to_be_bytes()); l }
const FILES: usize = 5;
fn top() -> String { static T: std::sync::OnceLock<String> = std::sync::OnceLock::new(); T.get_or_init(|| hex(&tree(&(0..FILES).map(leaf).collect::<Vec<_>>(), 0).0)).clone() }
fn shown(file: usize, block: usize) -> String {
    let b = blocks(file); let i = block % b.len(); let (root, path) = tree(&b, i); let (_, up) = tree(&(0..FILES).map(leaf).collect::<Vec<_>>(), file);
    format!("{} {} {} {} {}", b.len(), hex(&root), or_dash(up), hex(&b[i]), or_dash(path))
}
const HOST: usize = 0; const BUYER: usize = 1; const OTHER: usize = 2;
fn rk() -> String { format!("root/{}/{}", who(HOST), who(BUYER)) }
fn at(by: u64) -> String { format!("ask/{}/{}/{}/{by}", who(HOST), who(BUYER), top()) }
fn ak() -> String { at(40) }
fn rv(until: u64) -> String { format!("{} {FILES} {until} 20 30", top()) }
fn av(file: usize, block: usize) -> String { format!("asked {FILES} {file} {block}") }
fn write(c: &Chain, by: &[usize], key: String, new: Option<String>) -> Tx { Tx { signers: by.iter().map(|&n| who(n)).collect(), actions: vec![(key.clone(), c.state.get(&key).cloned(), new)], coin: vec![(who(by[0]), -1)] } }
fn demand(c: &Chain, by: u64, value: String, pay: i64) -> Tx { let r = c.state.get(&rk()).cloned(); Tx { signers: vec![who(BUYER)], actions: vec![(rk(), r.clone(), r), (at(by), c.state.get(&at(by)).cloned(), Some(value))], coin: vec![(who(BUYER), -pay - 1), (who(HOST), pay)] } }
/// A market where the root stands, and at `asked` a demand for block 3 of file 2 by height 40.
fn disputed(asked: bool) -> Chain { let mut c = market(); let t = write(&c, &[BUYER, HOST], rk(), Some(rv(200))); assert_eq!(c.one(&t), Ok(())); if asked { let t = demand(&c, 40, av(2, 3), 30); assert_eq!(c.one(&t), Ok(())); } c }
const BAD: Result<(), &str> = Err("policy");

#[test] fn an_entry_is_its_hosts_alone() {
    let mut c = market(); let k = format!("storage/{}", who(HOST));
    let t = write(&c, &[OTHER], k.clone(), Some("x".into())); assert_eq!(c.one(&t), BAD); let t = write(&c, &[HOST], k.clone(), Some("x".repeat(100_000))); assert_eq!(c.clone().one(&t), Ok(()), "how long is for the chain's own limits");
    let t = write(&c, &[HOST], k.clone(), Some("x".into())); assert_eq!(c.one(&t), Ok(())); let t = write(&c, &[OTHER], k.clone(), Some("x".into())); assert_eq!(c.one(&t), BAD, "nor held still by another"); let t = write(&c, &[HOST], k, None); assert_eq!(c.one(&t), Ok(()));
}
#[test] fn a_root_takes_both() {
    let c = market(); for by in [&[HOST][..], &[BUYER], &[BUYER, OTHER]] { let t = write(&c, by, rk(), Some(rv(200))); assert_eq!(c.clone().one(&t), BAD); }
    for bad in ["x", &rv(200).to_uppercase(), &format!("{} 1", rv(200)), &rv(200).replace(" 20 ", " 0 "), &rv(200).replace(" 5 ", " 0 ")] { let t = write(&c, &[BUYER, HOST], rk(), Some(bad.into())); assert_eq!(c.clone().one(&t), BAD, "{bad}"); }
    let mut c = disputed(false); let t = write(&c, &[BUYER, HOST], rk(), None); assert_eq!(c.one(&t), BAD, "not removed while it runs"); c.skip_to(200); let t = write(&c, &[BUYER], rk(), None); assert_eq!(c.clone().one(&t), Ok(())); let t = write(&c, &[HOST], rk(), None); assert_eq!(c.clone().one(&t), BAD, "nor by the host"); let t = write(&c, &[OTHER], rk(), None); assert_eq!(c.one(&t), BAD);
}
#[test] fn a_demand_is_the_buyers_paid_and_leaves_time() {
    let c = disputed(false); let h = c.height + 1;
    for (by, v, pay, want) in [(h + 20, av(2, 3), 30, Ok(())), (h + 20, av(2, 3), 29, BAD), (h + 19, av(2, 3), 30, BAD), (200, av(2, 3), 30, Ok(())), (201, av(2, 3), 30, BAD), (40, av(5, 3), 30, BAD), (40, av(2, 4294967295), 30, Ok(())), (40, av(2, 4294967296), 30, BAD), (40, av(2, 3).replace(" 5 ", " 6 "), 30, BAD), (40, av(2, 3) + " 1", 30, BAD), (40, format!("kept {}", shown(2, 3)), 30, BAD)] { let t = demand(&c, by, v.clone(), pay); assert_eq!(c.clone().one(&t), want, "{by} {v} {pay}"); }
    let good = demand(&c, 40, av(2, 3), 30);
    let mut t = good.clone(); t.signers = vec![who(OTHER)]; t.coin[0].0 = who(OTHER); assert_eq!(c.clone().one(&t), BAD); let mut t = good.clone(); t.actions.remove(0); assert_eq!(c.clone().one(&t), BAD, "the root is not shown"); let mut t = good.clone(); t.actions.reverse(); assert_eq!(c.clone().one(&t), BAD);
    for k in [format!("{}/1", ak()), ak().replace("/40", ""), ak().replace("/40", "/"), ak().replace("/40", "/040"), ak().to_uppercase(), ak().replace(&top(), &"0".repeat(64)), ak().replace(&who(BUYER), &who(OTHER))] { let mut t = good.clone(); t.actions[1].0 = k.clone(); assert_eq!(c.clone().one(&t), BAD, "{k}"); }
}
#[test] fn nobody_holds_off_an_answer_with_free_asserts() {
    let c = disputed(true);
    for by in [HOST, BUYER, OTHER] { for k in [rk(), ak()] { let v = c.state[&k].clone(); let t = write(&c, &[by], k.clone(), Some(v)); assert_eq!(c.clone().one(&t), BAD, "{by} {k}"); } }
}
#[test] fn only_the_right_block_answers() {
    for f in 0..FILES { for b in 0..12 {
        let mut c = disputed(false); let t = demand(&c, 40, av(f, b), 30); c.one(&t).unwrap(); let say = |c: &Chain, v: String| { let t = write(c, &[HOST], ak(), Some(v)); c.clone().one(&t) }; let good = shown(f, b);
        let (kept, late) = (format!("kept {good}"), |at: u64| format!("late {at} {good}")); assert_eq!(say(&c, kept.clone()), Ok(())); assert_eq!(say(&c, late(999)), BAD, "not late yet");
        for of in 0..FILES { for ob in 0..of * 2 + 1 { if (of, ob) != (f, b % (f * 2 + 1)) { assert_eq!(say(&c, format!("kept {}", shown(of, ob))), BAD); } } }
        let mut p = kept.clone().into_bytes(); let i = p.len() / 2; p[i] = if p[i] == b'0' { b'1' } else { b'0' }; assert_eq!(say(&c, String::from_utf8(p).unwrap()), BAD);
        let t = write(&c, &[BUYER], ak(), Some(kept.clone())); assert_eq!(c.clone().one(&t), BAD); c.skip_to(39); assert_eq!(say(&c, kept.clone()), Ok(()), "in its last block"); c.skip_to(40); assert_eq!(say(&c, kept), BAD); assert_eq!(say(&c, late(41)), Ok(())); assert_eq!(say(&c, late(40)), BAD, "nor sooner than it was"); assert_eq!(say(&c, format!("late {good}")), BAD);
    } }
}
#[test] fn what_was_not_answered_or_was_late_stays() {
    let mut c = disputed(true); c.skip_to(41); let late = format!("late 42 {}", shown(2, 3)); let mut l = c.clone(); let t = write(&l, &[HOST], ak(), Some(late.clone())); assert_eq!(l.one(&t), Ok(()));
    for c in [&c, &l] { for new in [None, Some("kept x".into()), Some(format!("kept {}", shown(2, 3))), Some(format!("late 41 {}", shown(2, 3))), Some(av(1, 1)), Some(av(2, 3))] { for by in [&[HOST][..], &[BUYER], &[BUYER, HOST]] {
        let t = write(c, by, ak(), new.clone()); assert_eq!(c.clone().one(&t), BAD); let mut t = demand(c, 40, String::new(), 30); t.signers = by.iter().map(|&n| who(n)).collect(); t.actions[1].2 = new.clone(); assert_eq!(c.clone().one(&t), BAD);
    } } }
    let t = demand(&l, 40, av(1, 1), 30); assert_eq!(l.clone().one(&t), BAD);
}
#[test] fn to_be_late_once_frees_a_host_from_nothing() {
    let mut c = disputed(true); c.skip_to(41); let late = format!("late 42 {}", shown(2, 3)); let t = write(&c, &[HOST], ak(), Some(late.clone())); assert_eq!(c.one(&t), Ok(()));
    for by in [70, 90] { let t = demand(&c, by, av(1, 1), 30); assert_eq!(c.one(&t), Ok(()), "asked again, and more than one at a time"); }
    let t = write(&c, &[HOST], at(70), Some(format!("kept {}", shown(1, 1)))); assert_eq!(c.one(&t), Ok(())); let t = write(&c, &[OTHER], at(70), None); assert_eq!(c.clone().one(&t), BAD);
    for by in [HOST, BUYER] { let t = write(&c, &[by], at(70), None); assert_eq!(c.clone().one(&t), Ok(())); } let t = write(&c, &[HOST], at(70), None); assert_eq!(c.one(&t), Ok(())); let t = demand(&c, 70, av(2, 2), 30); assert_eq!(c.one(&t), Ok(()));
    let t = write(&c, &[BUYER, HOST], rk(), Some(rv(900))); assert_eq!(c.one(&t), Ok(())); let t = demand(&c, 900, av(1, 1), 30); assert_eq!(c.one(&t), Ok(()), "under a later signature too"); assert_eq!(c.state[&ak()], late); assert_eq!(c.state[&at(90)], av(1, 1));
    c.skip_to(880); let t = demand(&c, 899, av(1, 1), 30); assert_eq!(c.one(&t), BAD, "too near the end");
}
#[test] fn a_root_held_back_stays_good_after_the_one_before_it_ends() {
    let mut c = disputed(false); c.skip_to(195); let held = write(&c, &[BUYER, HOST], rk(), Some(rv(900))); c.skip_to(200); let t = write(&c, &[HOST], rk(), None); assert_eq!(c.one(&t), BAD); assert_eq!(c.one(&held), Ok(()));
}
#[test] fn two_demands_are_each_paid() {
    let c = disputed(false); let (mut t, d) = (demand(&c, 60, av(2, 3), 30), demand(&c, 61, av(1, 1), 30)); t.actions.extend(d.actions);
    for (pay, want) in [(60, Ok(())), (59, BAD), (30, BAD)] { let mut t = t.clone(); t.coin = vec![(who(BUYER), -pay - 1), (who(HOST), pay)]; assert_eq!(c.clone().one(&t), want, "{pay}"); }
}
#[test] fn nothing_else_is_written_and_coin_moves_freely() {
    let c = market(); for k in ["offer", "lease", "genesis", "storage", "x"] { for k in [k.to_string(), format!("{k}/"), format!("{k}/{}/a", who(HOST)), format!("{k}/x")] { let t = write(&c, &[HOST], k.clone(), Some("x".into())); assert_eq!(c.clone().one(&t), BAD, "{k}"); } }
    for k in ["offer", "lease", "genesis"] { let t = write(&c, &[HOST], format!("{k}/{}", who(HOST)), Some("x".into())); assert_eq!(c.clone().one(&t), BAD, "{k}"); }
    let t = Tx { signers: vec![who(BUYER)], actions: vec![], coin: vec![(who(BUYER), -31), (who(HOST), 30)] }; assert_eq!(c.clone().one(&t), Ok(()));
}
#[test] fn hostile_traffic_never_clears_a_demand() {
    let mut x = 7u64; let mut r = move |n: usize| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; (x % n as u64) as usize }; let (mut answered, mut taken) = (0, 0);
    for run in 0..300 { let mut c = disputed(true); if run % 2 == 0 { c.skip_to(35); } for _ in 0..40 {
        let was = c.state.get(&ak()).cloned(); let (f, b) = (r(FILES), r(12)); let by: Vec<usize> = [HOST, BUYER, OTHER].into_iter().filter(|_| r(2) == 0).collect(); let by = if by.is_empty() { vec![OTHER] } else { by };
        let v = match r(7) { 0 => None, 1 => Some(format!("kept {}", shown(f, b))), 2 => Some(format!("late 999 {}", shown(f, b))), 3 => Some(av(f, b)), 4 => Some(rv(c.height + r(300) as u64)), 5 => was.clone(), _ => Some(format!("late 999 {}", shown(2, 3))) };
        let mut t = if r(3) == 0 { let mut t = demand(&c, if r(2) == 0 { 40 } else { c.height + 21 + r(30) as u64 }, v.clone().unwrap_or_default(), 30); if r(2) == 0 { t.signers = by.iter().map(|&n| who(n)).collect(); } t } else { write(&c, &by, if r(4) == 0 { rk() } else { ak() }, v) }; if r(9) == 0 { t.actions.reverse(); }
        if c.one(&t).is_ok() { taken += 1; } let now = c.state.get(&ak()).cloned();
        if let Some(w) = was.filter(|w| !w.starts_with("kept ") && now.as_ref() != Some(w)) {
            let p: Vec<&str> = w.split(' ').collect(); let n = now.expect("a demand was removed"); let (f, b) = (p[2].parse().unwrap(), p[3].parse().unwrap());
            assert!(t.signers.contains(&who(HOST))); assert!(n == format!("kept {}", shown(f, b)) && c.height <= 40 || n == format!("late 999 {}", shown(f, b)) && c.height > 40, "{w} -> {n}"); answered += 1;
        }
    } }
    assert!(answered > 100 && taken > 200, "{answered} {taken}");
}
