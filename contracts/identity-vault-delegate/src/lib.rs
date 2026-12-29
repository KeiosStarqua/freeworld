//! FreeWorld identity vault-token delegate. The website runs in an opaque
//! sandboxed iframe with no Web Storage, so the 43-char vault key that opens
//! the encrypted identity contract is kept in the node's secret store, one slot
//! per calling web app contract (`MessageOrigin::WebApp`). All input is untrusted.
use freenet_stdlib::prelude::*;
use serde::Deserialize;

const MAX_REQUEST: usize = 256;
const TOKEN_LEN: usize = 43;
const KEY_PREFIX: &[u8] = b"freeworld.vault.token.v1:";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    op: String,
    token: Option<String>,
}

/// Secret storage the delegate logic needs; `DelegateCtx` implements it in the
/// node, tests use an in-memory map.
trait Secrets {
    fn get(&self, key: &[u8]) -> Option<Vec<u8>>;
    fn set(&mut self, key: &[u8], value: &[u8]) -> bool;
    fn remove(&mut self, key: &[u8]) -> bool;
}

impl Secrets for DelegateCtx {
    fn get(&self, key: &[u8]) -> Option<Vec<u8>> {
        self.get_secret(key)
    }
    fn set(&mut self, key: &[u8], value: &[u8]) -> bool {
        self.set_secret(key, value)
    }
    fn remove(&mut self, key: &[u8]) -> bool {
        self.remove_secret(key)
    }
}

fn secret_key(app: &[u8]) -> Vec<u8> {
    let mut k = KEY_PREFIX.to_vec();
    k.extend_from_slice(app);
    k
}

fn valid_token(t: &str) -> bool {
    t.len() == TOKEN_LEN
        && t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn err(reason: &str) -> Vec<u8> {
    format!("{{\"ok\":false,\"error\":\"{reason}\"}}").into_bytes()
}

/// Handle one request for `app` (the attested web app contract id bytes).
fn handle(store: &mut impl Secrets, app: Option<&[u8]>, raw: &[u8]) -> Vec<u8> {
    let Some(app) = app else {
        return err("origin");
    };
    if raw.len() > MAX_REQUEST {
        return err("size");
    }
    let Ok(req) = serde_json::from_slice::<Request>(raw) else {
        return err("request");
    };
    let key = secret_key(app);
    match (req.op.as_str(), req.token) {
        ("get", None) => match store.get(&key) {
            Some(v) => match String::from_utf8(v) {
                Ok(t) if valid_token(&t) => {
                    format!("{{\"ok\":true,\"token\":\"{t}\"}}").into_bytes()
                }
                _ => br#"{"ok":true,"token":null}"#.to_vec(),
            },
            None => br#"{"ok":true,"token":null}"#.to_vec(),
        },
        ("set", Some(token)) => {
            if !valid_token(&token) {
                return err("token");
            }
            if store.set(&key, token.as_bytes()) {
                br#"{"ok":true}"#.to_vec()
            } else {
                err("store")
            }
        }
        ("clear", None) => {
            store.remove(&key);
            br#"{"ok":true}"#.to_vec()
        }
        _ => err("request"),
    }
}

pub struct VaultDelegate;

#[delegate]
impl DelegateInterface for VaultDelegate {
    fn process(
        ctx: &mut DelegateCtx,
        _parameters: Parameters<'static>,
        origin: Option<MessageOrigin>,
        message: InboundDelegateMsg,
    ) -> Result<Vec<OutboundDelegateMsg>, DelegateError> {
        let InboundDelegateMsg::ApplicationMessage(msg) = message else {
            return Ok(vec![]);
        };
        let app = match &origin {
            Some(MessageOrigin::WebApp(id)) => Some(id.as_bytes()),
            _ => None,
        };
        let payload = handle(ctx, app, &msg.payload);
        let mut reply = ApplicationMessage::new(payload);
        reply.context = msg.context;
        reply.processed = true;
        Ok(vec![OutboundDelegateMsg::ApplicationMessage(reply)])
    }
}

#[cfg(test)]
mod tests;
