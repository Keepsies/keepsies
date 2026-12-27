//! The rules of the chain that lists Keepsies' keepers.
//!
//! - `keeper/<keeper>`: its entry. The keeper alone writes it.
//! - `root/<keeper>/<owner>`: what the keeper holds for the owner,
//!   `<root> <files> <until> <time>`. Both sign it. A block of data can be asked
//!   for only while its answer is due by height `until`, and gives the keeper
//!   `time` blocks at least.
//! - `ask/<keeper>/<owner>`: a demand for one block, `asked <root> <files>
//!   <file> <block> <by>`, by the owner, who shows the root as it stands and
//!   pays the keeper ASK for its answer. Only the keeper can change it, and only
//!   with the block and its two paths up to the root: to `kept <by> <proof>`, in
//!   time, or `late <by> <proof>`. So one that was never answered stays.
#![no_std]

use lattice_policy_rules::{decimal, is_address, transaction_body, Body};

lattice_policy_rules::lattice_policy_abi!(crate::validate);

/// What an owner pays a keeper to answer: more than its fee.
const ASK: u128 = 10;
const BLOCK: usize = 1024;

pub fn validate(context: &[u8], _scratch: &mut [u32]) -> bool {
    (|| {
        let height = u64::from_be_bytes(context.get(11..19)?.try_into().ok()?);
        let body = Body::parse(transaction_body(context)?)?;
        let mut asks = 0;
        for action in body.actions()? {
            let action = action?;
            // Shown as it stands, changing nothing.
            if action.old_value.is_some() && action.old_value == action.new_value { continue; }
            let mut parts = action.key.split(|&b| b == b'/');
            let (kind, keeper, owner) = (parts.next()?, address(parts.next()?)?, parts.next());
            parts.next().is_none().then_some(())?;
            match (kind, owner) {
                (b"keeper", None) => body.is_signer(keeper)?,
                (b"root", Some(owner)) => {
                    body.is_signer(keeper)?;
                    body.is_signer(address(owner)?)?;
                    root(action.new_value?)?;
                }
                (b"ask", Some(owner)) => {
                    // One a transaction, so that one payment is not counted twice.
                    asks += 1;
                    (asks == 1).then_some(())?;
                    let new = action.new_value?;
                    match action.old_value.filter(|old| old.starts_with(b"asked ")) {
                        Some(old) => { body.is_signer(keeper)?; answer(old, new, height)?; }
                        None => {
                            body.is_signer(address(owner)?)?;
                            (body.credited(keeper)? >= ASK).then_some(())?;
                            ask(&body, new, &action.key[4..], height)?;
                        }
                    }
                }
                _ => return None,
            }
        }
        Some(())
    })()
    .is_some()
}

fn address(text: &[u8]) -> Option<&[u8]> { is_address(text).then_some(text) }

struct Root<'a> { root: &'a [u8], files: u64, until: u64, time: u64 }
fn root(text: &[u8]) -> Option<Root<'_>> {
    let mut w = text.split(|&b| b == b' ');
    let r = Root { root: w.next()?, files: decimal(w.next()?)?, until: decimal(w.next()?)?, time: decimal(w.next()?)? };
    hash(r.root)?;
    (w.next().is_none() && r.files > 0 && r.time > 0).then_some(r)
}
struct Ask<'a> { root: &'a [u8], files: u64, file: u64, block: u64, by: u64 }
fn asked(text: &[u8]) -> Option<Ask<'_>> {
    let mut w = text.split(|&b| b == b' ');
    (w.next()? == b"asked").then_some(())?;
    let a = Ask { root: w.next()?, files: decimal(w.next()?)?, file: decimal(w.next()?)?, block: decimal(w.next()?)?, by: decimal(w.next()?)? };
    w.next().is_none().then_some(a)
}
/// A new demand names the root as this transaction shows it to stand.
fn ask(body: &Body, new: &[u8], id: &[u8], height: u64) -> Option<()> {
    let a = asked(new)?;
    for action in body.actions()? {
        let action = action?;
        if action.key.strip_prefix(b"root/") == Some(id) && action.old_value.is_some() && action.old_value == action.new_value {
            let r = root(action.new_value?)?;
            return (a.root == r.root && a.files == r.files && a.file < r.files && a.by <= r.until && a.by >= height.checked_add(r.time)?).then_some(());
        }
    }
    None
}
fn answer(old: &[u8], new: &[u8], height: u64) -> Option<()> {
    let a = asked(old)?;
    let mut w = new.split(|&b| b == b' ');
    match w.next()? { b"kept" => (height <= a.by).then_some(())?, b"late" => (), _ => return None }
    (decimal(w.next()?)? == a.by).then_some(())?;
    let blocks = decimal(w.next()?)?;
    let file = hash(w.next()?)?;
    let (file_path, block, block_path) = (w.next()?, w.next()?, w.next()?);
    (w.next().is_none() && blocks > 0 && blocks <= u32::MAX as u64).then_some(())?;
    let mut leaf = Sha256::new();
    leaf.add(&[0]); leaf.add(&file); leaf.add(&(blocks as u32).to_be_bytes());
    under(hash(a.root)?, leaf.end(), a.file, a.files, file_path)?;
    let mut leaf = Sha256::new();
    leaf.add(&[0]);
    if block != b"-" {
        (block.len() % 2 == 0 && !block.is_empty() && block.len() <= 2 * BLOCK).then_some(())?;
        for pair in block.chunks_exact(2) { leaf.add(&[byte(pair)?]); }
    }
    // The owner cannot know how many blocks a file has, nor ask for one that is not there.
    under(file, leaf.end(), a.block % blocks, blocks, block_path)
}
/// RFC 9162, 2.1.3.2.
fn under(root: [u8; 32], mut h: [u8; 32], mut i: u64, size: u64, path: &[u8]) -> Option<()> {
    (i < size).then_some(())?;
    let mut last = size - 1;
    let path = if path == b"-" { &path[..0] } else { path };
    (path.len() % 64 == 0).then_some(())?;
    for p in path.chunks_exact(64) {
        (last > 0).then_some(())?;
        let p = hash(p)?;
        let mut node = Sha256::new();
        node.add(&[1]);
        if i & 1 == 1 || i == last {
            node.add(&p); node.add(&h);
            while i & 1 == 0 && i != 0 { i >>= 1; last >>= 1; }
        } else { node.add(&h); node.add(&p); }
        h = node.end();
        i >>= 1; last >>= 1;
    }
    (last == 0 && h == root).then_some(())
}
fn byte(pair: &[u8]) -> Option<u8> {
    let digit = |b: u8| match b { b'0'..=b'9' => Some(b - b'0'), b'a'..=b'f' => Some(b - b'a' + 10), _ => None };
    Some(digit(pair[0])? << 4 | digit(pair[1])?)
}
fn hash(hex: &[u8]) -> Option<[u8; 32]> {
    (hex.len() == 64).then_some(())?;
    let mut out = [0; 32];
    for (o, pair) in out.iter_mut().zip(hex.chunks_exact(2)) { *o = byte(pair)?; }
    Some(out)
}

/// FIPS 180-4.
struct Sha256 { state: [u32; 8], block: [u8; 64], length: u64 }
impl Sha256 {
    fn new() -> Self { Sha256 { state: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], block: [0; 64], length: 0 } }
    fn add(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.block[(self.length % 64) as usize] = b;
            self.length += 1;
            if self.length % 64 == 0 { self.mix(); }
        }
    }
    fn end(mut self) -> [u8; 32] {
        let bits = self.length * 8;
        self.add(&[0x80]);
        while self.length % 64 != 56 { self.add(&[0]); }
        self.add(&bits.to_be_bytes());
        let mut out = [0; 32];
        for (o, s) in out.chunks_exact_mut(4).zip(self.state) { o.copy_from_slice(&s.to_be_bytes()); }
        out
    }
    fn mix(&mut self) {
        let mut w = [0u32; 64];
        for (w, b) in w.iter_mut().zip(self.block.chunks_exact(4)) { *w = u32::from_be_bytes([b[0], b[1], b[2], b[3]]); }
        for i in 16..64 {
            let (a, b) = (w[i - 15], w[i - 2]);
            w[i] = w[i - 16].wrapping_add(a.rotate_right(7) ^ a.rotate_right(18) ^ a >> 3).wrapping_add(w[i - 7]).wrapping_add(b.rotate_right(17) ^ b.rotate_right(19) ^ b >> 10);
        }
        let mut s = self.state;
        for i in 0..64 {
            let [a, b, c, _, e, f, g, h] = s;
            let t = h.wrapping_add(e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25)).wrapping_add(e & f ^ !e & g).wrapping_add(K[i]).wrapping_add(w[i]);
            let u = (a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22)).wrapping_add(a & b ^ a & c ^ b & c);
            s.copy_within(0..7, 1);
            s[4] = s[4].wrapping_add(t);
            s[0] = t.wrapping_add(u);
        }
        for (x, y) in self.state.iter_mut().zip(s) { *x = x.wrapping_add(y); }
    }
}
const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
