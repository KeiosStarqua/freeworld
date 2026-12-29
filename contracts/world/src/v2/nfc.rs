//! Bounded NFC normalization for v2 signed text fields.
//! Tables are generated from Unicode 16.0.0 (`nfc_data.rs`); no new dependency.
use super::nfc_data::{CCC, COMP, DECOMP};

const S_BASE: u32 = 0xAC00;
const L_BASE: u32 = 0x1100;
const V_BASE: u32 = 0x1161;
const T_BASE: u32 = 0x11A7;
const L_COUNT: u32 = 19;
const V_COUNT: u32 = 21;
const T_COUNT: u32 = 28;
const N_COUNT: u32 = V_COUNT * T_COUNT;
const S_COUNT: u32 = L_COUNT * N_COUNT;

fn decomposition(cp: u32) -> Option<&'static [u32]> {
    DECOMP
        .binary_search_by_key(&cp, |&(key, _)| key)
        .ok()
        .map(|i| DECOMP[i].1)
}

fn combining_class(cp: u32) -> u8 {
    CCC.binary_search_by_key(&cp, |&(key, _)| key)
        .map(|i| CCC[i].1)
        .unwrap_or(0)
}

fn hangul_compose(a: u32, b: u32) -> Option<u32> {
    if (L_BASE..L_BASE + L_COUNT).contains(&a) && (V_BASE..V_BASE + V_COUNT).contains(&b) {
        return Some(S_BASE + ((a - L_BASE) * V_COUNT + (b - V_BASE)) * T_COUNT);
    }
    if (S_BASE..S_BASE + S_COUNT).contains(&a)
        && (a - S_BASE) % T_COUNT == 0
        && b > T_BASE
        && b < T_BASE + T_COUNT
    {
        return Some(a + (b - T_BASE));
    }
    None
}

fn compose(a: u32, b: u32) -> Option<u32> {
    if let Some(cp) = hangul_compose(a, b) {
        return Some(cp);
    }
    COMP.binary_search_by_key(&(a, b), |&(x, y, _)| (x, y))
        .ok()
        .map(|i| COMP[i].2)
}

/// Returns the NFC form of `s`. Unpaired or unassigned scalars are impossible in
/// a Rust `str`; every table entry is a valid scalar value.
pub fn normalize(s: &str) -> String {
    let mut decomposed: Vec<u32> = Vec::new();
    for ch in s.chars() {
        let cp = ch as u32;
        if (S_BASE..S_BASE + S_COUNT).contains(&cp) {
            let index = cp - S_BASE;
            let l = L_BASE + index / N_COUNT;
            let v = V_BASE + (index % N_COUNT) / T_COUNT;
            let t = T_BASE + index % T_COUNT;
            decomposed.push(l);
            decomposed.push(v);
            if t != T_BASE {
                decomposed.push(t);
            }
        } else if let Some(parts) = decomposition(cp) {
            decomposed.extend_from_slice(parts);
        } else {
            decomposed.push(cp);
        }
    }
    // Canonical ordering: stable insertion sort of nonstarters by class.
    let mut i = 0;
    while i < decomposed.len() {
        let cc = combining_class(decomposed[i]);
        if cc != 0 {
            let mut k = i;
            while k > 0 {
                let prev = combining_class(decomposed[k - 1]);
                if prev == 0 || prev <= cc {
                    break;
                }
                decomposed.swap(k - 1, k);
                k -= 1;
            }
        }
        i += 1;
    }
    let mut composed: Vec<u32> = Vec::with_capacity(decomposed.len());
    let mut starter: Option<usize> = None;
    let mut last_cc: u8 = 0;
    for cp in decomposed {
        let cc = combining_class(cp);
        if let Some(starter_index) = starter {
            if last_cc == 0 || last_cc < cc {
                if let Some(pair) = compose(composed[starter_index], cp) {
                    composed[starter_index] = pair;
                    continue;
                }
            }
        }
        if cc == 0 {
            starter = Some(composed.len());
        }
        composed.push(cp);
        last_cc = cc;
    }
    let mut out = String::with_capacity(s.len());
    for cp in composed {
        if let Some(ch) = char::from_u32(cp) {
            out.push(ch);
        }
    }
    out
}
