//! The policy on a model of a chain applying Lattice's transaction rules
//! (spec 6.2, 6.3, 7.2, 7.4).
use super::*;
use std::collections::{BTreeMap, BTreeSet};
type S = String;
pub fn who(n: usize) -> S { format!("bafyrei{}{}{}", (b'a' + (n % 8) as u8) as char, (b'a' + (n / 8) as u8) as char, "a".repeat(50)) }
#[derive(Clone, Debug, Default)]
pub struct Tx { pub signers: Vec<S>, pub actions: Vec<(S, Option<S>, Option<S>)>, pub coin: Vec<(S, i64)> }
fn head(o: &mut Vec<u8>, m: u8, n: u64) { let m = m << 5; match n { 0..=23 => o.push(m | n as u8), 24..=255 => o.extend([m | 24, n as u8]), 256..=65535 => { o.push(m | 25); o.extend((n as u16).to_be_bytes()) } 65536..=0xffff_ffff => { o.push(m | 26); o.extend((n as u32).to_be_bytes()) } _ => { o.push(m | 27); o.extend(n.to_be_bytes()) } } }
fn text(o: &mut Vec<u8>, s: &str) { head(o, 3, s.len() as u64); o.extend(s.as_bytes()); }
fn context(tx: &Tx, height: u64) -> Vec<u8> {
    let mut b = vec![]; head(&mut b, 5, 3);
    text(&mut b, "signers"); head(&mut b, 4, tx.signers.len() as u64); for s in &tx.signers { text(&mut b, s); }
    text(&mut b, "actions"); head(&mut b, 4, tx.actions.len() as u64);
    for (k, old, new) in &tx.actions {
        head(&mut b, 5, 1 + old.is_some() as u64 + new.is_some() as u64); text(&mut b, "key"); text(&mut b, k);
        if let Some(v) = old { text(&mut b, "oldValue"); text(&mut b, v); } if let Some(v) = new { text(&mut b, "newValue"); text(&mut b, v); }
    }
    text(&mut b, "accountActions"); head(&mut b, 4, tx.coin.len() as u64);
    for (o, d) in &tx.coin { head(&mut b, 5, 2); text(&mut b, "owner"); text(&mut b, o); text(&mut b, "delta"); if *d < 0 { head(&mut b, 1, (-1 - d) as u64) } else { head(&mut b, 0, *d as u64) } }
    let mut c = b"LWPCTX".to_vec(); c.extend([0, 2, 0, 1, 0]); c.extend(height.to_be_bytes()); c.extend([0; 8]); c.extend(0u32.to_be_bytes());
    let path = ["Nexus", "storage"]; c.extend((path.len() as u32).to_be_bytes()); for p in path { c.extend((p.len() as u32).to_be_bytes()); c.extend(p.as_bytes()); }
    c.push(1); c.extend((b.len() as u32).to_be_bytes()); c.extend(b); c
}
#[derive(Clone, Default)]
pub struct Chain { pub height: u64, pub state: BTreeMap<S, S>, pub coin: BTreeMap<S, i64> }
impl Chain {
    /// One block at height+1: takes each transaction in order, or says why not (Lattice 6.2, 6.3, 7.2, 7.4).
    pub fn mine(&mut self, txs: &[Tx]) -> Vec<Result<(), &'static str>> {
        let (h, prev) = (self.height + 1, self.state.clone());
        let (mut wrote, mut asserted) = (BTreeSet::new(), BTreeSet::new());
        let out = txs.iter().map(|t| {
            if !validate(&context(t, h), &mut [0; 256]) { return Err("policy"); }
            if t.actions.iter().any(|(k, o, _)| prev.get(k) != o.as_ref()) { return Err("stale"); }
            let (mut w, mut a) = (BTreeSet::new(), BTreeSet::new());
            for (k, o, n) in &t.actions { if o.is_some() && o == n { a.insert(k.clone()); } else if !w.insert(k.clone()) { return Err("duplicate"); } }
            if w.iter().any(|k| wrote.contains(k) || asserted.contains(k) || a.contains(k)) || a.iter().any(|k| wrote.contains(k)) { return Err("conflict"); }
            if t.coin.iter().any(|(o, d)| *d < 0 && !t.signers.contains(o)) { return Err("unsigned debit"); }
            if t.coin.iter().map(|c| c.1 as i128).sum::<i128>() > 0 { return Err("creates coin"); }
            let mut coin = self.coin.clone(); for (o, d) in &t.coin { *coin.entry(o.clone()).or_default() += d; }
            if coin.values().any(|v| *v < 0) { return Err("balance"); }
            self.coin = coin; for (k, _, n) in t.actions.iter().filter(|x| x.1 != x.2) { match n { Some(v) => self.state.insert(k.clone(), v.clone()), None => self.state.remove(k) }; }
            wrote.extend(w); asserted.extend(a); Ok(())
        }).collect();
        self.height = h; out
    }
    pub fn skip_to(&mut self, h: u64) { assert!(h > self.height); self.height = h - 1; self.mine(&[]); }
    pub fn one(&mut self, t: &Tx) -> Result<(), &'static str> { self.mine(&[t.clone()])[0] }
}
pub fn market() -> Chain { let mut c = Chain { height: 9, ..Default::default() }; for i in 0..8 { c.coin.insert(who(i), 1_000_000); } c }
