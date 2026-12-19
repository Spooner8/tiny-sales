//! Keys are stored encrypted for the Windows user (DPAPI): the config file
//! alone, e.g. in a backup or copied to another computer, doesn't reveal them.

use crate::error::AppError;

/// Makes the encrypted data useless for other programs asking DPAPI the same.
const ENTROPY: &[u8] = b"tiny-sales card terminal";

/// `secret` encrypted for the current Windows user, as hex text.
pub fn protect(secret: &str) -> Result<String, AppError> {
    Ok(to_hex(&imp::protect(secret.as_bytes())?))
}

/// The secret `protect` made `stored` of; fails on another computer or user.
pub fn unprotect(stored: &str) -> Result<String, AppError> {
    let bytes = imp::unprotect(&from_hex(stored)?)?;
    String::from_utf8(bytes).map_err(|_| unreadable())
}

fn unreadable() -> AppError {
    AppError::Validation(
        "Der gespeicherte Schlüssel kann auf diesem Computer nicht gelesen werden. Bitte den Schlüssel in den Einstellungen neu eingeben".into(),
    )
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Result<Vec<u8>, AppError> {
    if text.len() % 2 != 0 || !text.is_ascii() {
        return Err(unreadable());
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).map_err(|_| unreadable()))
        .collect()
}

#[cfg(windows)]
mod imp {
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData};

    use super::{ENTROPY, unreadable};
    use crate::error::AppError;

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }

    /// The bytes Windows allocated, copied and freed.
    unsafe fn take(output: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
        unsafe { LocalFree(output.pbData as _) };
        bytes
    }

    pub fn protect(data: &[u8]) -> Result<Vec<u8>, AppError> {
        let input = blob(data);
        let entropy = blob(ENTROPY);
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: the blobs point at slices that outlive the call; Windows fills `output`.
        let ok = unsafe { CryptProtectData(&input, null(), &entropy, null(), null(), 0, &mut output) };
        if ok == 0 {
            return Err(AppError::Config("Der Schlüssel konnte nicht verschlüsselt werden".into()));
        }
        Ok(unsafe { take(output) })
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, AppError> {
        let input = blob(data);
        let entropy = blob(ENTROPY);
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: as in `protect`.
        let ok = unsafe { CryptUnprotectData(&input, null_mut(), &entropy, null(), null(), 0, &mut output) };
        if ok == 0 {
            return Err(unreadable());
        }
        Ok(unsafe { take(output) })
    }
}

#[cfg(not(windows))]
mod imp {
    use crate::error::AppError;

    pub fn protect(_: &[u8]) -> Result<Vec<u8>, AppError> {
        Err(AppError::Config("Schlüssel können nur unter Windows gespeichert werden".into()))
    }

    pub fn unprotect(_: &[u8]) -> Result<Vec<u8>, AppError> {
        Err(AppError::Config("Schlüssel können nur unter Windows gelesen werden".into()))
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_stored_encrypted_and_read_back() {
        let stored = protect("sup_sk_geheim").unwrap();
        assert!(!stored.contains("geheim"));
        assert_ne!(stored, protect("sup_sk_geheim").unwrap(), "every encryption is salted");
        assert_eq!(unprotect(&stored).unwrap(), "sup_sk_geheim");
    }

    #[test]
    fn damaged_data_is_an_error_not_a_crash() {
        assert!(unprotect("zz").is_err());
        assert!(unprotect("abc").is_err());
        assert!(unprotect("00ff00ff").is_err());
    }
}
