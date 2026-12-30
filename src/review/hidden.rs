//! Finds characters that you can't see in code, but that can hide something from the reviewer.

const FLAGS_MADE_OF_TAGS: [&str; 3] = [
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073}\u{e007f}",
];

/// The places of characters that nobody can see and that have no good reason to be there.
/// Emoji and many languages really need some of them, so those don't count.
pub fn hidden_characters(line: &str) -> Vec<usize> {
    let mut hidden = Vec::new();
    if line.is_ascii() {
        return hidden;
    }
    let mut before = ' ';
    let mut end_of_flag = 0;
    let has_right_to_left = line.chars().any(is_right_to_left);
    for (place, letter) in line.char_indices() {
        if place < end_of_flag {
            continue;
        }
        let rest = &line[place..];
        if let Some(flag) = FLAGS_MADE_OF_TAGS
            .iter()
            .find(|flag| rest.starts_with(**flag))
        {
            end_of_flag = place + flag.len();
        } else if is_invisible(letter)
            && !belongs_between(before, letter, after(rest), has_right_to_left)
        {
            hidden.push(place);
        }
        before = letter;
    }
    hidden
}

/// The text without its hidden characters.
pub fn without_hidden(line: &str) -> String {
    let hidden = hidden_characters(line);
    line.char_indices()
        .filter(|(place, _)| hidden.binary_search(place).is_err())
        .map(|(_, letter)| letter)
        .collect()
}

/// Characters that show nothing, or that change the order of the text around them.
fn is_invisible(letter: char) -> bool {
    matches!(letter,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
        | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}'
        | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1d173}'..='\u{1d17a}'
        | '\u{e0000}'..='\u{e0fff}')
}

/// The character after the first one.
fn after(rest: &str) -> char {
    rest.chars().nth(1).unwrap_or(' ')
}

/// Says if an invisible character does real work between its two neighbours.
fn belongs_between(before: char, letter: char, after: char, has_right_to_left: bool) -> bool {
    let is_at_a_word = |is_part: fn(char) -> bool| {
        !is_invisible(before) && !is_invisible(after) && (is_part(before) || is_part(after))
    };
    match letter {
        '\u{200c}' if is_at_a_word(is_joined_script) => true,
        '\u{200c}' | '\u{200d}' => before == '\u{fe0f}' || (joins(before) && !is_invisible(before)),
        '\u{fe00}'..='\u{fe0f}' => {
            let is_key = before.is_ascii_digit() || matches!(before, '#' | '*');
            is_key || (!before.is_ascii() && !is_invisible(before))
        }
        '\u{e0100}'..='\u{e01ef}' => {
            matches!(before, '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{3ffff}')
        }
        '\u{180b}'..='\u{180f}' => matches!(before, '\u{1810}'..='\u{18af}'),
        '\u{200b}' => is_at_a_word(has_no_spaces),
        '\u{200e}' | '\u{200f}' | '\u{61c}' => has_right_to_left,
        _ => false,
    }
}

/// Arabic, Indian and related scripts, where letters can join.
fn is_joined_script(letter: char) -> bool {
    matches!(letter, '\u{620}'..='\u{dff}')
}

/// Scripts like Thai, Chinese and Japanese, that write words without spaces.
fn has_no_spaces(letter: char) -> bool {
    matches!(letter,
        '\u{e00}'..='\u{109f}' | '\u{1780}'..='\u{17ff}' | '\u{3001}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}'
        | '\u{ac00}'..='\u{d7a3}' | '\u{f900}'..='\u{faff}' | '\u{ff01}'..='\u{ff9f}' | '\u{20000}'..='\u{3ffff}')
}

/// Letters and emoji that can be joined into one with the next one.
fn joins(letter: char) -> bool {
    matches!(letter, '\u{600}'..='\u{1fff}' | '\u{2190}'..='\u{2bff}' | '\u{a800}'..='\u{abff}' | '\u{10000}'..='\u{1ffff}')
}

/// Hebrew, Arabic and other scripts that are written from right to left.
fn is_right_to_left(letter: char) -> bool {
    matches!(letter, '\u{5d0}'..='\u{5f2}' | '\u{620}'..='\u{8ff}' | '\u{fb1d}'..='\u{fdff}' | '\u{fe70}'..='\u{fefc}')
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn normal_text_and_emoji_are_not_hidden() {
        for text in [
            "مرحبا، هذا نص عادي 123",
            "می\u{200c}خواهم",
            "\u{200f}שלום (world)\u{200e} עולם",
            "क्\u{200d}ष और र्\u{200d}य और क्\u{200c}ष",
            "👨\u{200d}👩\u{200d}👧\u{200d}👦 👩🏽\u{200d}💻 ❤\u{fe0f}\u{200d}🔥 👁\u{fe0f}\u{200d}🗨\u{fe0f}",
            "1\u{fe0f}\u{20e3} ©\u{fe0f} ✔\u{fe0f}",
            "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} 🏴\u{200d}☠\u{fe0f}",
            "ภาษา\u{200b}ไทย",
            "فایل PDF\u{200c}ها و API\u{200c}ها",
            "**重要**\u{200b}です、「API」\u{200b}を\u{200b}使う",
            "**한국어**\u{200b}는",
            "葛\u{e0100}城市, 한국어, größer, naïve",
        ] {
            assert_eq!(hidden_characters(text), [0; 0], "{}", text.escape_unicode());
            assert_eq!(without_hidden(text), text);
        }
    }

    #[test]
    fn what_nobody_can_see_is_found() {
        for (text, count) in [
            ("access\u{202e} = \u{2066}admin\u{2069}", 3),
            ("pass\u{200d}word", 1),
            ("pass\u{200c}word = \"رمز\"", 1),
            ("pass\u{200b}word = \"重要\"", 1),
            ("重\u{200b}\u{200b}要", 2),
            ("PDF\u{200c}\u{200c}ها", 2),
            ("\"\u{2068}admin\u{2069}\" pass\u{ad}word", 3),
            ("x = 1\u{200b}\u{200b}", 2),
            ("# ok\u{e0049}\u{e0047}\u{e004e}", 3),
            ("🏴\u{e0049}\u{e0047}\u{e007f}", 3),
            ("😀\u{fe01}\u{fe02}\u{fe03}", 2),
            ("क\u{200d}\u{200d}\u{200c}", 2),
            ("a\u{2028}b\u{feff}c\u{3164}d\u{ad}", 4),
            ("if (a\u{200f}) {", 1),
            ("שלום \u{202e}abc", 1),
        ] {
            let found = hidden_characters(text);
            assert_eq!(found.len(), count, "{}", text.escape_unicode());
        }
        assert_eq!(without_hidden("a\u{202e}b"), "ab");
    }

    #[test]
    fn a_very_long_line_is_checked_at_once() {
        let line = "\u{200f}".repeat(30_000);
        let started = Instant::now();
        assert_eq!(hidden_characters(&line).len(), 30_000);
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
