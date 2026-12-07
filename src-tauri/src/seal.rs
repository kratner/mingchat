// MingChat's end-to-end encryption, format "mc1": the Rust twin of phone/seal.js (read that header for the
// format). The two are held together by the test vector at the bottom, which phone-tests/seal.test.mjs checks too.

use aes_gcm::{
    Aes256Gcm, Key, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::{Deserialize, Serialize};

pub const PREFIX: &str = "mc1:";
pub const FILE_NAME: &str = "mc1.bin";
const AAD_MSG: &[u8] = b"mingchat1";
const AAD_FILE: &[u8] = b"mingchat1-file";

#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Envelope {
    pub v: u8,
    pub from: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
}

impl Envelope {
    pub fn from_computer(text: String) -> Self {
        Envelope { v: 1, from: "computer".into(), text, name: None, mime: None }
    }
    pub fn is_from_computer(&self) -> bool {
        self.from == "computer"
    }
}

pub fn new_key() -> String {
    let mut k = [0u8; 32];
    getrandom::fill(&mut k).expect("the OS random source");
    B64.encode(k)
}

/// Why a key can't be used, or None.
pub fn key_problem(k: &str) -> Option<String> {
    match B64.decode(k) {
        Ok(b) if b.len() == 32 && k.len() == 43 => None,
        _ => Some("that isn't a MingChat key: 43 characters, made by New key".into()),
    }
}

fn cipher(k: &str) -> Result<Aes256Gcm, String> {
    let b = B64.decode(k).map_err(|_| "bad key".to_string())?;
    if b.len() != 32 {
        return Err("bad key".into());
    }
    Ok(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&b)))
}

fn seal_with(k: &str, plain: &[u8], aad: &[u8], nonce: [u8; 12]) -> Result<Vec<u8>, String> {
    let ct = cipher(k)?
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad })
        .map_err(|_| "couldn't encrypt".to_string())?;
    let mut out = nonce.to_vec();
    out.extend_from_slice(&ct);
    Ok(out)
}

fn fresh_nonce() -> [u8; 12] {
    let mut n = [0u8; 12];
    getrandom::fill(&mut n).expect("the OS random source");
    n
}

fn open_with(k: &str, data: &[u8], aad: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 28 {
        return Err("too short".into());
    }
    cipher(k)?
        .decrypt(Nonce::from_slice(&data[..12]), Payload { msg: &data[12..], aad })
        .map_err(|_| "couldn't unlock it (a different key, or changed on the way)".to_string())
}

pub fn is_sealed(s: &str) -> bool {
    s.starts_with(PREFIX)
}

/// An envelope → the text for ntfy's message field.
pub fn seal(k: &str, e: &Envelope) -> Result<String, String> {
    let json = serde_json::to_vec(e).map_err(|e| e.to_string())?;
    Ok(format!("{PREFIX}{}", B64.encode(seal_with(k, &json, AAD_MSG, fresh_nonce())?)))
}

/// ntfy's message field → the envelope.
pub fn open(k: &str, s: &str) -> Result<Envelope, String> {
    let body = s.strip_prefix(PREFIX).ok_or("not an mc1 message")?;
    let data = B64.decode(body).map_err(|_| "not base64url".to_string())?;
    let e: Envelope = serde_json::from_slice(&open_with(k, &data, AAD_MSG)?).map_err(|e| e.to_string())?;
    if e.v != 1 || (e.from != "computer" && e.from != "phone") {
        return Err("odd envelope".into());
    }
    Ok(e)
}

pub fn seal_file(k: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
    seal_with(k, bytes, AAD_FILE, fresh_nonce())
}

pub fn open_file(k: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    open_with(k, data, AAD_FILE)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shared with phone-tests/seal.test.mjs: key = bytes 0..31, nonce = bytes 0..11.
    const KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const PLAIN: &str = r#"{"v":1,"from":"computer","text":"hello https://fourounces.live/"}"#;
    const SEALED: &str = "mc1:AAECAwQFBgcICQoLPCCgOf_U7jnrM_jmk9NaDuy790GEHi1eFEWR4GUdIogjeMuQw64y8ADQD56yqAdegSwS4i-4wL9MuUZwbobazI1YRVNvZRp_AEmh0E5tXskG";

    #[test]
    fn matches_the_javascript_vector() {
        let nonce: [u8; 12] = core::array::from_fn(|i| i as u8);
        let ours = format!("{PREFIX}{}", B64.encode(seal_with(KEY, PLAIN.as_bytes(), AAD_MSG, nonce).unwrap()));
        assert_eq!(ours, SEALED);
        let e = open(KEY, SEALED).unwrap();
        assert_eq!(e, Envelope::from_computer("hello https://fourounces.live/".into()));
    }

    #[test]
    fn round_trips_and_uses_a_new_nonce_each_time() {
        let k = new_key();
        assert_eq!(key_problem(&k), None);
        let mut e = Envelope::from_computer("caption ✓".into());
        e.name = Some("shot.png".into());
        e.mime = Some("image/png".into());
        let a = seal(&k, &e).unwrap();
        assert_ne!(a, seal(&k, &e).unwrap());
        assert_eq!(open(&k, &a).unwrap(), e);
        let f = seal_file(&k, b"\x89PNG bytes").unwrap();
        assert_eq!(open_file(&k, &f).unwrap(), b"\x89PNG bytes");
    }

    #[test]
    fn refuses_wrong_keys_tampering_and_swaps() {
        let k = new_key();
        let s = seal(&k, &Envelope::from_computer("hi".into())).unwrap();
        assert!(open(&new_key(), &s).is_err());
        let mut bytes = s.into_bytes();
        let last = bytes.len() - 2;
        bytes[last] = if bytes[last] == b'A' { b'B' } else { b'A' };
        assert!(open(&k, &String::from_utf8(bytes).unwrap()).is_err());
        // A file can't be passed off as a message, or the other way round.
        let f = seal_file(&k, b"{\"v\":1,\"from\":\"phone\",\"text\":\"x\"}").unwrap();
        assert!(open(&k, &format!("{PREFIX}{}", B64.encode(&f))).is_err());
        assert!(open(&k, "hello").is_err());
        assert!(key_problem("short").is_some());
    }
}
