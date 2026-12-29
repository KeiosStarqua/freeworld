//! Canonical v2 signed body codec. The signed bytes are a fixed-order UTF-8
//! JSON array with no insignificant whitespace. Rust owns the canonical bytes;
//! `decode_verified` rejects any input that differs from canonical re-encoding.
use super::nfc;
use super::profile::{Profile, FORMAT_VERSION};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const MAX_BODY_BYTES: usize = 2048;
pub const MAX_PACKET_BYTES: usize = 4096;
pub const MAX_ROUTE_STEPS: u32 = 64;
pub const MAX_SEQ: u64 = u32::MAX as u64;
pub const MAX_ID_HEX: usize = 64;

pub const ACTION_TAGS: [&str; 20] = [
    "name", "gather", "craft", "build", "remove", "tend", "reap", "home", "nation", "join",
    "law", "leave", "offer", "buy", "cancel", "realm", "travel", "return", "design", "note",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CodecError {
    TooLarge,
    BadShape,
    BadProfile,
    BadDomain,
    BadAuthor,
    BadSeq,
    BadPrevAuthor,
    BadBasis,
    BadRealm,
    BadAction,
    BadArgs,
    BadSignature,
    NonCanonical,
}

impl CodecError {
    pub fn code(self) -> &'static str {
        match self {
            CodecError::TooLarge => "TOO_LARGE",
            CodecError::BadShape => "BAD_BODY",
            CodecError::BadProfile => "BAD_PROFILE",
            CodecError::BadDomain => "BAD_DOMAIN",
            CodecError::BadAuthor => "BAD_AUTHOR",
            CodecError::BadSeq => "BAD_SEQ",
            CodecError::BadPrevAuthor => "BAD_PREV_AUTHOR",
            CodecError::BadBasis => "BAD_BASIS",
            CodecError::BadRealm => "BAD_REALM",
            CodecError::BadAction => "BAD_ACTION",
            CodecError::BadArgs => "BAD_ARGS",
            CodecError::BadSignature => "BAD_SIGNATURE",
            CodecError::NonCanonical => "NON_CANONICAL",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Packet {
    pub m: String,
    pub s: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum V2Action {
    Name { text: String },
    Gather { x: i32, z: i32 },
    Craft { item: String },
    Build { x: i32, z: i32, kind: String, label: String },
    Remove { x: i32, z: i32 },
    Tend { x: i32, z: i32 },
    Reap { x: i32, z: i32 },
    Home { x: i32, z: i32 },
    Nation { name: String },
    Join { owner: String },
    Law { closed: bool },
    Leave,
    Offer { give: String, n: u32, want: String, count: u32, title: String },
    Buy { order: String },
    Cancel { order: String },
    Realm { name: String, seed: u32, yield_rate: u8, grow: u8, commons: bool },
    Travel { x: i32, z: i32 },
    Return,
    Design { name: String, style: u8, material: String, amount: u8 },
    Note { x: i32, z: i32, text: String },
}

impl V2Action {
    pub fn tag(&self) -> &'static str {
        match self {
            V2Action::Name { .. } => "name",
            V2Action::Gather { .. } => "gather",
            V2Action::Craft { .. } => "craft",
            V2Action::Build { .. } => "build",
            V2Action::Remove { .. } => "remove",
            V2Action::Tend { .. } => "tend",
            V2Action::Reap { .. } => "reap",
            V2Action::Home { .. } => "home",
            V2Action::Nation { .. } => "nation",
            V2Action::Join { .. } => "join",
            V2Action::Law { .. } => "law",
            V2Action::Leave => "leave",
            V2Action::Offer { .. } => "offer",
            V2Action::Buy { .. } => "buy",
            V2Action::Cancel { .. } => "cancel",
            V2Action::Realm { .. } => "realm",
            V2Action::Travel { .. } => "travel",
            V2Action::Return => "return",
            V2Action::Design { .. } => "design",
            V2Action::Note { .. } => "note",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Intent {
    pub domain: String,
    pub author: String,
    pub seq: u64,
    pub prev_author: Option<String>,
    pub basis: Option<String>,
    pub realm: String,
    pub action: V2Action,
}

impl Intent {
    pub fn new(
        profile: &Profile,
        author: String,
        seq: u64,
        prev_author: Option<String>,
        basis: Option<String>,
        realm: String,
        action: V2Action,
    ) -> Self {
        Self {
            domain: profile.intent_domain(),
            author,
            seq,
            prev_author,
            basis,
            realm,
            action,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EncodedIntent {
    pub body: String,
    pub id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedIntent {
    pub id: String,
    pub intent: Intent,
    pub signature: String,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn content_id(body: &str) -> String {
    sha256_hex(body.as_bytes())
}

fn is_lower_hex(s: &str) -> bool {
    s.bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_id_hex(s: &str) -> bool {
    s.len() == MAX_ID_HEX && is_lower_hex(s)
}

fn is_realm(s: &str) -> bool {
    let bytes = s.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && bytes[0].is_ascii_alphanumeric()
        && bytes[bytes.len() - 1].is_ascii_alphanumeric()
}

fn is_item_ref(s: &str) -> bool {
    let bytes = s.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 64
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && bytes[0].is_ascii_alphanumeric()
        && bytes[bytes.len() - 1].is_ascii_alphanumeric()
}

fn is_material(s: &str) -> bool {
    let bytes = s.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 32
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && bytes[0].is_ascii_alphanumeric()
}

fn allowed_text(s: &str, max_chars: usize) -> bool {
    !s.trim().is_empty()
        && s.chars().count() <= max_chars
        && s.chars()
            .all(|c| c.is_alphanumeric() || " ,.'!?-+&()".contains(c))
}

fn optional_text(s: &str, max_chars: usize) -> bool {
    s.is_empty() || allowed_text(s, max_chars)
}

fn push_json_string(out: &mut String, value: &str) {
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                const HEX: &[u8; 16] = b"0123456789abcdef";
                let n = c as u32;
                out.push_str("\\u00");
                out.push(HEX[((n >> 4) & 0xf) as usize] as char);
                out.push(HEX[(n & 0xf) as usize] as char);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

pub(crate) fn canonical_value_string(value: &Value) -> Result<String, &'static str> {
    let mut out = String::new();
    write_canonical_value(value, &mut out)?;
    Ok(out)
}

fn write_canonical_value(value: &Value, out: &mut String) -> Result<(), &'static str> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Number(n) => {
            if !(n.is_i64() || n.is_u64()) {
                return Err("BAD_NUMBER");
            }
            out.push_str(&n.to_string());
        }
        Value::String(s) => push_json_string(out, s),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canonical_value(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push('{');
            for (i, key) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_json_string(out, key.as_str());
                out.push(':');
                let value = map.get(*key).ok_or("BAD_NUMBER")?;
                write_canonical_value(value, out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn canonical_text(value: &str, max_chars: usize, optional: bool) -> Result<String, CodecError> {
    let normalized = nfc::normalize(value);
    let ok = if optional {
        optional_text(&normalized, max_chars)
    } else {
        allowed_text(&normalized, max_chars)
    };
    if !ok {
        return Err(CodecError::BadArgs);
    }
    Ok(normalized)
}

fn canonical_ascii(value: &str, check: fn(&str) -> bool) -> Result<String, CodecError> {
    if !check(value) {
        return Err(CodecError::BadArgs);
    }
    Ok(value.to_string())
}

/// Normalize allowed text to NFC and validate the structural action schema.
pub fn canonical_action(action: &V2Action) -> Result<V2Action, CodecError> {
    match action {
        V2Action::Name { text } => Ok(V2Action::Name {
            text: canonical_text(text, 20, false)?,
        }),
        V2Action::Gather { x, z } => Ok(V2Action::Gather { x: *x, z: *z }),
        V2Action::Craft { item } => Ok(V2Action::Craft {
            item: canonical_ascii(item, is_item_ref)?,
        }),
        V2Action::Build { x, z, kind, label } => Ok(V2Action::Build {
            x: *x,
            z: *z,
            kind: canonical_ascii(kind, is_item_ref)?,
            label: canonical_text(label, 64, true)?,
        }),
        V2Action::Remove { x, z } => Ok(V2Action::Remove { x: *x, z: *z }),
        V2Action::Tend { x, z } => Ok(V2Action::Tend { x: *x, z: *z }),
        V2Action::Reap { x, z } => Ok(V2Action::Reap { x: *x, z: *z }),
        V2Action::Home { x, z } => Ok(V2Action::Home { x: *x, z: *z }),
        V2Action::Nation { name } => Ok(V2Action::Nation {
            name: canonical_text(name, 24, false)?,
        }),
        V2Action::Join { owner } => Ok(V2Action::Join {
            owner: canonical_ascii(owner, is_id_hex)?,
        }),
        V2Action::Law { closed } => Ok(V2Action::Law { closed: *closed }),
        V2Action::Leave => Ok(V2Action::Leave),
        V2Action::Offer { give, n, want, count, title } => Ok(V2Action::Offer {
            give: canonical_ascii(give, is_item_ref)?,
            n: *n,
            want: canonical_ascii(want, is_item_ref)?,
            count: *count,
            title: canonical_text(title, 48, true)?,
        }),
        V2Action::Buy { order } => Ok(V2Action::Buy {
            order: canonical_ascii(order, is_id_hex)?,
        }),
        V2Action::Cancel { order } => Ok(V2Action::Cancel {
            order: canonical_ascii(order, is_id_hex)?,
        }),
        V2Action::Realm { name, seed, yield_rate, grow, commons } => Ok(V2Action::Realm {
            name: canonical_text(name, 28, false)?,
            seed: *seed,
            yield_rate: *yield_rate,
            grow: *grow,
            commons: *commons,
        }),
        V2Action::Travel { x, z } => Ok(V2Action::Travel { x: *x, z: *z }),
        V2Action::Return => Ok(V2Action::Return),
        V2Action::Design { name, style, material, amount } => Ok(V2Action::Design {
            name: canonical_text(name, 22, false)?,
            style: *style,
            material: canonical_ascii(material, is_material)?,
            amount: *amount,
        }),
        V2Action::Note { x, z, text } => Ok(V2Action::Note {
            x: *x,
            z: *z,
            text: canonical_text(text, 80, false)?,
        }),
    }
}

fn validate_intent_fields(intent: &Intent) -> Result<(), CodecError> {
    if !is_id_hex(&intent.author) {
        return Err(CodecError::BadAuthor);
    }
    if intent.seq == 0 || intent.seq > MAX_SEQ {
        return Err(CodecError::BadSeq);
    }
    match (&intent.prev_author, intent.seq) {
        (None, 1) => {}
        (Some(id), 2..=MAX_SEQ) if is_id_hex(id) => {}
        _ => return Err(CodecError::BadPrevAuthor),
    }
    match (&intent.basis, intent.seq) {
        (None, 1) => {}
        (Some(id), _) if is_id_hex(id) => {}
        _ => return Err(CodecError::BadBasis),
    }
    if !is_realm(&intent.realm) {
        return Err(CodecError::BadRealm);
    }
    Ok(())
}

fn write_args(action: &V2Action, out: &mut String) {
    out.push('[');
    match action {
        V2Action::Name { text } => push_json_string(out, text),
        V2Action::Gather { x, z } => {
            out.push_str(&format!("{},{}", x, z));
        }
        V2Action::Craft { item } => push_json_string(out, item),
        V2Action::Build { x, z, kind, label } => {
            out.push_str(&format!("{},{},", x, z));
            push_json_string(out, kind);
            out.push(',');
            push_json_string(out, label);
        }
        V2Action::Remove { x, z }
        | V2Action::Tend { x, z }
        | V2Action::Reap { x, z }
        | V2Action::Home { x, z }
        | V2Action::Travel { x, z } => out.push_str(&format!("{},{}", x, z)),
        V2Action::Nation { name } => push_json_string(out, name),
        V2Action::Join { owner } => push_json_string(out, owner),
        V2Action::Law { closed } => out.push_str(if *closed { "true" } else { "false" }),
        V2Action::Leave | V2Action::Return => {}
        V2Action::Offer { give, n, want, count, title } => {
            push_json_string(out, give);
            out.push_str(&format!(",{},", n));
            push_json_string(out, want);
            out.push_str(&format!(",{},", count));
            push_json_string(out, title);
        }
        V2Action::Buy { order } | V2Action::Cancel { order } => push_json_string(out, order),
        V2Action::Realm { name, seed, yield_rate, grow, commons } => {
            push_json_string(out, name);
            out.push_str(&format!(",{},{},{},", seed, yield_rate, grow));
            out.push_str(if *commons { "true" } else { "false" });
        }
        V2Action::Design { name, style, material, amount } => {
            push_json_string(out, name);
            out.push_str(&format!(",{},", style));
            push_json_string(out, material);
            out.push_str(&format!(",{}", amount));
        }
        V2Action::Note { x, z, text } => {
            out.push_str(&format!("{},{},", x, z));
            push_json_string(out, text);
        }
    }
    out.push(']');
}

fn encode_body(intent: &Intent) -> String {
    let mut out = String::from("[");
    out.push_str(&FORMAT_VERSION.to_string());
    out.push(',');
    push_json_string(&mut out, &intent.domain);
    out.push(',');
    push_json_string(&mut out, &intent.author);
    out.push(',');
    push_json_string(&mut out, &intent.seq.to_string());
    out.push(',');
    match &intent.prev_author {
        Some(id) => push_json_string(&mut out, id),
        None => out.push_str("null"),
    }
    out.push(',');
    match &intent.basis {
        Some(id) => push_json_string(&mut out, id),
        None => out.push_str("null"),
    }
    out.push(',');
    push_json_string(&mut out, &intent.realm);
    out.push(',');
    push_json_string(&mut out, intent.action.tag());
    out.push(',');
    write_args(&intent.action, &mut out);
    out.push(']');
    out
}

/// Canonical body bytes for a v2 intent. Text fields are NFC-normalized and
/// all structural bounds are validated before signing/serialization.
pub fn encode_intent(profile: &Profile, intent: &Intent) -> Result<EncodedIntent, CodecError> {
    profile.validate().map_err(|_| CodecError::BadProfile)?;
    if intent.domain != profile.intent_domain() {
        return Err(CodecError::BadDomain);
    }
    let canonical = Intent {
        domain: intent.domain.clone(),
        author: intent.author.clone(),
        seq: intent.seq,
        prev_author: intent.prev_author.clone(),
        basis: intent.basis.clone(),
        realm: intent.realm.clone(),
        action: canonical_action(&intent.action)?,
    };
    validate_intent_fields(&canonical)?;
    let body = encode_body(&canonical);
    if body.len() > MAX_BODY_BYTES {
        return Err(CodecError::TooLarge);
    }
    let id = content_id(&body);
    Ok(EncodedIntent { body, id })
}

pub fn sign_intent(
    profile: &Profile,
    key: &SigningKey,
    intent: &Intent,
) -> Result<Packet, CodecError> {
    let encoded = encode_intent(profile, intent)?;
    let signature = key.sign(encoded.body.as_bytes());
    Ok(Packet {
        m: encoded.body,
        s: hex::encode(signature.to_bytes()),
    })
}

fn nesting_ok(bytes: &[u8], max_depth: usize) -> bool {
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for &b in bytes {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'[' | b'{' => {
                    depth += 1;
                    if depth > max_depth {
                        return false;
                    }
                }
                b']' | b'}' => {
                    if depth == 0 {
                        return false;
                    }
                    depth -= 1;
                }
                _ => {}
            }
        }
    }
    !in_string && depth == 0
}

fn arg_str<'a>(args: &'a [Value], index: usize) -> Result<&'a str, CodecError> {
    args.get(index)
        .and_then(Value::as_str)
        .ok_or(CodecError::BadArgs)
}

fn arg_i32(args: &[Value], index: usize) -> Result<i32, CodecError> {
    let n = args
        .get(index)
        .and_then(Value::as_i64)
        .ok_or(CodecError::BadArgs)?;
    if n < i32::MIN as i64 || n > i32::MAX as i64 {
        return Err(CodecError::BadArgs);
    }
    Ok(n as i32)
}

fn arg_u32(args: &[Value], index: usize) -> Result<u32, CodecError> {
    let n = args
        .get(index)
        .and_then(Value::as_u64)
        .ok_or(CodecError::BadArgs)?;
    if n > u32::MAX as u64 {
        return Err(CodecError::BadArgs);
    }
    Ok(n as u32)
}

fn arg_u8(args: &[Value], index: usize) -> Result<u8, CodecError> {
    let n = args
        .get(index)
        .and_then(Value::as_u64)
        .ok_or(CodecError::BadArgs)?;
    if n > u8::MAX as u64 {
        return Err(CodecError::BadArgs);
    }
    Ok(n as u8)
}

fn arg_bool(args: &[Value], index: usize) -> Result<bool, CodecError> {
    args.get(index)
        .and_then(Value::as_bool)
        .ok_or(CodecError::BadArgs)
}

fn parse_action(tag: &str, args: &[Value]) -> Result<V2Action, CodecError> {
    let action = match tag {
        "name" if args.len() == 1 => V2Action::Name { text: arg_str(args, 0)?.to_string() },
        "gather" if args.len() == 2 => V2Action::Gather { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "craft" if args.len() == 1 => V2Action::Craft { item: arg_str(args, 0)?.to_string() },
        "build" if args.len() == 4 => V2Action::Build {
            x: arg_i32(args, 0)?,
            z: arg_i32(args, 1)?,
            kind: arg_str(args, 2)?.to_string(),
            label: arg_str(args, 3)?.to_string(),
        },
        "remove" if args.len() == 2 => V2Action::Remove { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "tend" if args.len() == 2 => V2Action::Tend { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "reap" if args.len() == 2 => V2Action::Reap { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "home" if args.len() == 2 => V2Action::Home { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "nation" if args.len() == 1 => V2Action::Nation { name: arg_str(args, 0)?.to_string() },
        "join" if args.len() == 1 => V2Action::Join { owner: arg_str(args, 0)?.to_string() },
        "law" if args.len() == 1 => V2Action::Law { closed: arg_bool(args, 0)? },
        "leave" if args.is_empty() => V2Action::Leave,
        "offer" if args.len() == 5 => V2Action::Offer {
            give: arg_str(args, 0)?.to_string(),
            n: arg_u32(args, 1)?,
            want: arg_str(args, 2)?.to_string(),
            count: arg_u32(args, 3)?,
            title: arg_str(args, 4)?.to_string(),
        },
        "buy" if args.len() == 1 => V2Action::Buy { order: arg_str(args, 0)?.to_string() },
        "cancel" if args.len() == 1 => V2Action::Cancel { order: arg_str(args, 0)?.to_string() },
        "realm" if args.len() == 5 => V2Action::Realm {
            name: arg_str(args, 0)?.to_string(),
            seed: arg_u32(args, 1)?,
            yield_rate: arg_u8(args, 2)?,
            grow: arg_u8(args, 3)?,
            commons: arg_bool(args, 4)?,
        },
        "travel" if args.len() == 2 => V2Action::Travel { x: arg_i32(args, 0)?, z: arg_i32(args, 1)? },
        "return" if args.is_empty() => V2Action::Return,
        "design" if args.len() == 4 => V2Action::Design {
            name: arg_str(args, 0)?.to_string(),
            style: arg_u8(args, 1)?,
            material: arg_str(args, 2)?.to_string(),
            amount: arg_u8(args, 3)?,
        },
        "note" if args.len() == 3 => V2Action::Note {
            x: arg_i32(args, 0)?,
            z: arg_i32(args, 1)?,
            text: arg_str(args, 2)?.to_string(),
        },
        _ if ACTION_TAGS.contains(&tag) => return Err(CodecError::BadArgs),
        _ => return Err(CodecError::BadAction),
    };
    canonical_action(&action)
}

fn parse_seq_value(value: &Value) -> Result<u64, CodecError> {
    let s = value.as_str().ok_or(CodecError::BadSeq)?;
    let bytes = s.as_bytes();
    if bytes.is_empty()
        || bytes.len() > 10
        || bytes[0] == b'0'
        || !bytes.iter().all(|b| b.is_ascii_digit())
    {
        return Err(CodecError::BadSeq);
    }
    let seq = s.parse::<u64>().map_err(|_| CodecError::BadSeq)?;
    if seq == 0 || seq > MAX_SEQ {
        return Err(CodecError::BadSeq);
    }
    Ok(seq)
}

fn parse_optional_id(value: &Value, error: CodecError) -> Result<Option<String>, CodecError> {
    match value {
        Value::Null => Ok(None),
        Value::String(s) if is_id_hex(s) => Ok(Some(s.to_string())),
        _ => Err(error),
    }
}

fn parse_body(profile: &Profile, body: &str) -> Result<Intent, CodecError> {
    if body.len() > MAX_BODY_BYTES {
        return Err(CodecError::TooLarge);
    }
    if !nesting_ok(body.as_bytes(), 4) {
        return Err(CodecError::BadShape);
    }
    let value: Value = serde_json::from_str(body).map_err(|_| CodecError::BadShape)?;
    let array = value.as_array().ok_or(CodecError::BadShape)?;
    if array.len() != 9 {
        return Err(CodecError::BadShape);
    }
    if array[0].as_u64() != Some(FORMAT_VERSION as u64) {
        return Err(CodecError::BadShape);
    }
    let domain = array[1].as_str().ok_or(CodecError::BadShape)?;
    if profile.intent_domain() != domain {
        return Err(CodecError::BadDomain);
    }
    let author = array[2].as_str().ok_or(CodecError::BadAuthor)?;
    if !is_id_hex(author) {
        return Err(CodecError::BadAuthor);
    }
    let seq = parse_seq_value(&array[3])?;
    let prev_author = parse_optional_id(&array[4], CodecError::BadPrevAuthor)?;
    let basis = parse_optional_id(&array[5], CodecError::BadBasis)?;
    let realm = array[6].as_str().ok_or(CodecError::BadRealm)?;
    if !is_realm(realm) {
        return Err(CodecError::BadRealm);
    }
    let tag = array[7].as_str().ok_or(CodecError::BadAction)?;
    let args = array[8].as_array().ok_or(CodecError::BadArgs)?;
    let action = parse_action(tag, args)?;
    let intent = Intent {
        domain: domain.to_string(),
        author: author.to_string(),
        seq,
        prev_author,
        basis,
        realm: realm.to_string(),
        action,
    };
    validate_intent_fields(&intent)?;
    let canonical = encode_body(&intent);
    if canonical != body {
        return Err(CodecError::NonCanonical);
    }
    Ok(intent)
}

fn verify_signature(body: &str, author: &str, signature: &str) -> Result<(), CodecError> {
    if signature.len() != 128 || !is_lower_hex(signature) {
        return Err(CodecError::BadSignature);
    }
    let mut pk = [0u8; 32];
    hex::decode_to_slice(author, &mut pk).map_err(|_| CodecError::BadAuthor)?;
    let mut sig = [0u8; 64];
    hex::decode_to_slice(signature, &mut sig).map_err(|_| CodecError::BadSignature)?;
    let key = VerifyingKey::from_bytes(&pk).map_err(|_| CodecError::BadSignature)?;
    key.verify_strict(body.as_bytes(), &Signature::from_bytes(&sig))
        .map_err(|_| CodecError::BadSignature)
}

pub fn decode_packet(bytes: &[u8]) -> Result<Packet, CodecError> {
    if bytes.len() > MAX_PACKET_BYTES {
        return Err(CodecError::TooLarge);
    }
    serde_json::from_slice::<Packet>(bytes).map_err(|_| CodecError::BadShape)
}

/// Authenticate and canonical-check a v2 envelope. Any error means the packet
/// is not admitted and can never change protocol or game state.
pub fn decode_verified(profile: &Profile, packet: &Packet) -> Result<VerifiedIntent, CodecError> {
    profile.validate().map_err(|_| CodecError::BadProfile)?;
    if packet.m.len() > MAX_BODY_BYTES || packet.s.len() != 128 {
        return Err(if packet.m.len() > MAX_BODY_BYTES {
            CodecError::TooLarge
        } else {
            CodecError::BadSignature
        });
    }
    let intent = parse_body(profile, &packet.m)?;
    verify_signature(&packet.m, &intent.author, &packet.s)?;
    Ok(VerifiedIntent {
        id: content_id(&packet.m),
        intent,
        signature: packet.s.clone(),
    })
}
