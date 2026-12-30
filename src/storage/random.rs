//! Random numbers that nobody can guess.

/// Random bytes as hex text, for ids and for the secret of the page.
pub fn hex(byte_count: usize) -> Result<String, String> {
    let mut bytes = vec![0u8; byte_count];
    getrandom::getrandom(&mut bytes)
        .map_err(|error| format!("Can't make a random number: {error}"))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}
