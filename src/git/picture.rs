//! Knows which files are pictures. The page gets them as bytes that no browser can run.

const POINTER_START: &[u8] = b"version https://git-lfs.github.com/spec/";
const PLAIN_TEXT: &str = "text/plain; charset=utf-8";

/// The kind of a picture that isn't text, by how it starts. The name can say anything.
pub fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    Some(match bytes {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => "image/png",
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => "image/gif",
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => "image/webp",
        [
            _,
            _,
            _,
            _,
            b'f',
            b't',
            b'y',
            b'p',
            b'a',
            b'v',
            b'i',
            b'f' | b's',
            ..,
        ] => "image/avif",
        [b'B', b'M', _, _, _, _, 0, 0, 0, 0, ..] => "image/bmp",
        [0, 0, 1, 0, ..] => "image/x-icon",
        _ => return None,
    })
}

/// An SVG is a text file. If it can't be drawn, the browser finds out.
pub fn is_svg(path: &str, text: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".svg") && text.contains("<svg")
}

/// The content type to send, or why this isn't a picture.
/// An SVG goes out as plain text, because it can hold scripts.
pub fn content_type(path: &str, bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.starts_with(POINTER_START) {
        let problem = "The repo only has a pointer to this picture. The picture is in Git LFS.";
        return Err(problem.to_string());
    }
    match std::str::from_utf8(bytes) {
        Ok(text) if is_svg(path, text) => Ok(PLAIN_TEXT),
        _ => kind_of(bytes).ok_or("This file isn't a picture that Nitling can show.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_bytes_say_what_a_picture_is_and_nothing_goes_out_as_a_page() {
        let svg = b"<?xml version=\"1.0\"?><svg><script>alert(1)</script></svg>";
        let shown: [(&str, &[u8], &str); 5] = [
            ("a.txt", b"\x89PNG\r\n\x1a\n\0", "image/png"),
            ("a.png", b"\xff\xd8\xff\xe0\0", "image/jpeg"),
            ("a.webp", b"RIFF\x01\0\0\0WEBPVP8 ", "image/webp"),
            ("a.avif", b"\0\0\0\x1cftypavif", "image/avif"),
            ("A.SVG", svg, PLAIN_TEXT),
        ];
        for (path, bytes, expected) in shown {
            assert_eq!(content_type(path, bytes), Ok(expected), "{path}");
        }
        for (path, bytes) in [("a.html", &svg[..]), ("a.png", b"<html>"), ("a.svg", b"")] {
            assert!(content_type(path, bytes).is_err(), "{path}");
        }
        let pointer = b"version https://git-lfs.github.com/spec/v1\noid sha256:12\nsize 5\n";
        assert!(content_type("a.png", pointer).unwrap_err().contains("LFS"));
    }
}
