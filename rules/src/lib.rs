//! The storage chain's policy: what hosts sell of their disks, and what anyone
//! can see of whether they kept it. It has no other rules: coin moves as on any
//! Lattice chain, and no key but these can be written.
//!
//! - `storage/<host>`: what the host says of the room it sells. The host alone
//!   writes it.
//! - `root/<host>/<buyer>`, `<root> <files> <until> <time> <pay>`: what the host
//!   keeps for the buyer, as a Merkle root (`proof`). Both sign it: one alone
//!   could name what was never given. It is written only for a dispute; until
//!   then the buyer holds the signed transaction. The buyer alone removes it, once
//!   ended: a held one names the root before it, and must stay good.
//! - `ask/<host>/<buyer>/<root>/<by>`, `asked <files> <file> <block>`: the buyer
//!   demands to see one block under that root by height `<by>`, and pays the host
//!   `<pay>` for the answer. It has `<time>` blocks at least, and all of them by
//!   `<until>`: in its last `<time>` blocks a root can be asked nothing.
//!   - Only the host answers: by then with `kept <proof>`, after it with
//!     `late <at> <proof>`, `<at>` no earlier than it was. One not answered, or
//!     late, stays for all to see; a `kept` one may be removed by either.
//!   - Nothing is written over: to ask again is another demand, due at another
//!     height. So to be late once frees a host from nothing.
//!   Roots, blocks and paths are all this knows of a file: how it was cut or
//!   coded, and who keeps the rest of it, is between buyers and their software.
//!
//! A root is asserted by its buyer alone, right before its demand: an assert and
//! a write of one key cannot share a block, so a free assert in each block could
//! hold off a host's answer. One pass checks a transaction, whatever it holds.
//!
//! Height only ever makes a transaction valid, never invalid (Lattice spec
//! A.3). The exceptions are a demand, which must leave its time, `kept`, which
//! must be in time, and `late`, which must not say it was sooner: each has one
//! writer, who alone is held up by one that expired.
#![cfg_attr(not(test), no_std)]
mod proof;
use lattice_policy_rules::{decimal, is_address, transaction_body, Body, Signers};
lattice_policy_rules::lattice_policy_abi!(crate::validate);

/// The longest entry of a host, in bytes.
const ENTRY_BYTES: usize = 2048;

pub fn validate(context: &[u8], scratch: &mut [u32]) -> bool {
    (|| {
        let height = u64::from_be_bytes(context.get(11..19)?.try_into().ok()?);
        let body = Body::parse(transaction_body(context)?)?;
        let signers = body.signers(scratch)?;
        check(&body, &signers, height)
    })().is_some()
}

fn check(body: &Body, signers: &Signers, height: u64) -> Option<()> {
    let mut payments = body.payments()?;
    // The root the last action asserted, for the demand that must come next.
    let mut shown: Option<(&[u8], Root)> = None;
    for action in body.actions()? {
        let action = action?;
        let root_shown = shown.take();
        let slash = action.key.iter().position(|&b| b == b'/')?;
        let (kind, id) = (&action.key[..slash], &action.key[slash + 1..]);
        let mut parts = id.splitn(2, |&b| b == b'/');
        let (host, path) = (address(parts.next()?)?, parts.next());
        (root_shown.is_none() || kind == b"ask").then_some(())?;
        match (kind, path) {
            (b"storage", None) => {
                signers.is_signer(host)?;
                action.new_value.map_or(true, |v| v.len() <= ENTRY_BYTES).then_some(())?;
            }
            (b"root", Some(buyer)) if action.old_value.is_some() && action.old_value == action.new_value => {
                signers.is_signer(address(buyer)?)?;
                shown = Some((id, root(action.new_value?)?));
            }
            (b"root", Some(buyer)) => {
                let (host, buyer) = (signers.is_signer(host), signers.is_signer(address(buyer)?));
                match action.new_value {
                    Some(v) => { root(v)?; host.and(buyer)?; }
                    None => { buyer?; (root(action.old_value?)?.until < height).then_some(())?; }
                }
            }
            (b"ask", Some(path)) => {
                let mut p = path.splitn(3, |&b| b == b'/');
                let (buyer, at_root, by) = (signers.is_signer(address(p.next()?)?), p.next()?, decimal(p.next()?)?);
                match (action.old_value, action.new_value) {
                    (None, Some(new)) => {
                        let (_, r) = root_shown.filter(|(at, r)| r.root == at_root && id.strip_prefix(*at).is_some_and(|rest| rest.starts_with(b"/")))?;
                        let a = ask(new)?;
                        (a.files == r.files && a.file < r.files && a.block <= u32::MAX as u64 && by <= r.until && by >= height.checked_add(r.time)?).then_some(())?;
                        buyer?;
                        payments.owe(host, r.pay)?;
                    }
                    (Some(old), Some(new)) => {
                        root_shown.is_none().then_some(())?;
                        signers.is_signer(host)?;
                        answer(at_root, by, &ask(old)?, new, height)?;
                    }
                    (old, None) => {
                        (root_shown.is_none() && old?.starts_with(b"kept ")).then_some(())?;
                        signers.is_signer(host).or(buyer)?;
                    }
                }
            }
            _ => return None,
        }
    }
    shown.is_none().then_some(())?;
    payments.finish()
}

struct Root<'a> { root: &'a [u8], files: u64, until: u64, time: u64, pay: u64 }
fn root(value: &[u8]) -> Option<Root<'_>> {
    let mut p = value.split(|&b| b == b' ');
    let r = Root { root: p.next()?, files: decimal(p.next()?)?, until: decimal(p.next()?)?, time: decimal(p.next()?)?, pay: decimal(p.next()?)? };
    proof::hash(r.root)?;
    (p.next().is_none() && r.files > 0 && r.time > 0).then_some(r)
}

struct Ask { files: u64, file: u64, block: u64 }
fn ask(value: &[u8]) -> Option<Ask> {
    let mut p = value.strip_prefix(b"asked ")?.split(|&b| b == b' ');
    let a = Ask { files: decimal(p.next()?)?, file: decimal(p.next()?)?, block: decimal(p.next()?)? };
    p.next().is_none().then_some(a)
}

/// `kept <proof>` by its height, or `late <at> <proof>` after it.
fn answer(root: &[u8], by: u64, a: &Ask, new: &[u8], height: u64) -> Option<()> {
    let proof = if height <= by { new.strip_prefix(b"kept ")? } else {
        let mut p = new.strip_prefix(b"late ")?.splitn(2, |&b| b == b' ');
        (decimal(p.next()?)? >= height).then_some(())?;
        p.next()?
    };
    proof::shows(root, a.files, a.file, a.block, proof)
}

fn address(text: &[u8]) -> Option<&[u8]> { is_address(text).then_some(text) }

#[cfg(test)]
mod sim;
#[cfg(test)]
mod storage;
