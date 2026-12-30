//! What a comment is, and how an agent gets to read it as text.

use serde::{Deserialize, Serialize};

use super::hidden::hidden_characters;

const LONGEST_QUOTE: usize = 60;
const LINES_AT_EACH_END: usize = 25;

/// What the reviewer sends in one go: some comments, or "Looks good".
#[derive(Serialize, Deserialize)]
pub struct Review {
    pub branch: String,
    pub base: String,
    #[serde(default)]
    pub commit: Option<String>,
    #[serde(default, rename = "looksGood")]
    pub looks_good: bool,
    pub comments: Vec<Comment>,
}

/// One message of the reviewer. With a thread it belongs to an earlier comment.
#[derive(Serialize, Deserialize)]
pub struct Comment {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub thread: Option<String>,
    #[serde(default)]
    pub again: bool,
    #[serde(default)]
    pub kind: Kind,
    #[serde(flatten)]
    pub place: Place,
    pub text: String,
}

/// What the reviewer expects: a change or an answer. A note comes from the agent.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Change,
    Question,
    Note,
}

/// Where on the page the comment was made: Changes, a part since an older version, or Code.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum View {
    #[default]
    Diff,
    Since,
    Code,
}

/// What a comment is about. Without a path, that is the whole branch.
/// The lines are kept as text, so the place can be found again after the code has moved.
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Place {
    #[serde(default)]
    pub view: View,
    pub path: String,
    pub commit: String,
    pub lines: Vec<QuotedLine>,
    #[serde(default)]
    pub before: Vec<QuotedLine>,
    #[serde(default)]
    pub after: Vec<QuotedLine>,
}

/// One line of code, with its number in the old and the new version.
#[derive(Serialize, Deserialize, Clone)]
pub struct QuotedLine {
    pub old: Option<u32>,
    pub new: Option<u32>,
    pub text: String,
}

impl Place {
    /// The file, the commit and the quoted lines, as the agent reads them.
    /// The fence is longer than any row of backticks in the code, so the code can't end the quote.
    pub fn to_text(&self) -> String {
        let commit = printable(&self.commit);
        if self.path.is_empty() {
            return format!("About: the whole branch\nCommit: {commit}\n");
        }
        let mut text = format!("File: {}\nCommit: {commit}\n", printable(&self.path));
        if self.lines.is_empty() {
            return text;
        }

        let old = line_range(self.lines.iter().filter_map(|line| line.old));
        let new = line_range(self.lines.iter().filter_map(|line| line.new));
        text += &match self.view {
            View::Diff => format!("Old lines: {old}\nNew lines: {new}\n"),
            View::Since => format!(
                "Compared with: an earlier version of this branch, not the base. \
                 Lines with - are quotes from that version.\nNew lines: {new}\n"
            ),
            View::Code => format!("Lines: {new}\n"),
        };
        let quote = self.quote();
        let fence = "`".repeat(longest_backtick_run(&quote).max(2) + 1);
        text + &format!("{fence}diff\n{quote}\n{fence}\n")
    }
}

impl Place {
    /// The quoted lines. The middle of a very long quote is left out.
    fn quote(&self) -> String {
        let to_text = |line: &QuotedLine| line.to_text(self.view);
        let mut quote: Vec<String> = self.lines.iter().map(to_text).collect();
        if quote.len() > LONGEST_QUOTE {
            let end = quote.len() - LINES_AT_EACH_END;
            let left_out = with_commas(end - LINES_AT_EACH_END);
            let note = format!("... {left_out} lines left out ...");
            quote.splice(LINES_AT_EACH_END..end, [note]);
        }
        quote.join("\n")
    }
}

/// Writes 1234567 as 1,234,567.
fn with_commas(number: usize) -> String {
    let digits = number.to_string();
    let mut text = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            text.push(',');
        }
        text.push(digit);
    }
    text
}

impl QuotedLine {
    /// The line as in a diff, with `+`, `-` or a space in front.
    fn to_text(&self, view: View) -> String {
        let prefix = match (view, self.old, self.new) {
            (View::Code, _, _) => ' ',
            (_, Some(_), None) => '-',
            (_, None, Some(_)) => '+',
            _ => ' ',
        };
        let is_first = self.old == Some(1) || self.new == Some(1);
        let text = match self.text.strip_prefix('\u{feff}') {
            Some(text) if is_first => text,
            _ => &self.text,
        };
        format!("{prefix}{}", printable(text))
    }
}

/// Writes the first and last number, like 3-7.
fn line_range(numbers: impl Iterator<Item = u32> + Clone) -> String {
    match (numbers.clone().min(), numbers.max()) {
        (Some(first), Some(last)) if first == last => first.to_string(),
        (Some(first), Some(last)) => format!("{first}-{last}"),
        _ => "none".to_string(),
    }
}

/// The most backticks in a row.
fn longest_backtick_run(text: &str) -> usize {
    text.split(|character| character != '`')
        .map(str::len)
        .max()
        .unwrap_or(0)
}

/// Like `printable`, for a text with more lines.
pub fn printable_lines(text: &str) -> String {
    let lines: Vec<String> = text.lines().map(printable).collect();
    lines.join("\n")
}

/// Writes hidden and control characters as codes, so the agent sees them too.
pub fn printable(text: &str) -> String {
    let mut safe = String::new();
    let hidden = hidden_characters(text);
    for (place, character) in text.char_indices() {
        let is_hidden = hidden.binary_search(&place).is_ok();
        if is_hidden || (character.is_control() && character != '\t') {
            safe.extend(character.escape_default());
        } else {
            safe.push(character);
        }
    }
    safe
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_agent_sees_what_the_page_can_not_show() {
        let place = Place {
            path: "a\u{202e}b.py".to_string(),
            lines: vec![QuotedLine {
                old: None,
                new: Some(1),
                text: "# ok\u{e0049}\u{1b}[2J 👩\u{200d}💻".to_string(),
            }],
            ..Place::default()
        };
        let text = place.to_text();
        assert!(text.contains(r"File: a\u{202e}b.py"), "{text}");
        let quote = "+# ok\\u{e0049}\\u{1b}[2J 👩\u{200d}💻\n";
        assert!(text.contains(quote), "{text}");
    }

    #[test]
    fn line_numbers_of_another_version_are_only_given_when_that_is_the_base() {
        let line = |old, new| QuotedLine {
            old,
            new,
            text: "code".to_string(),
        };
        let text = |view| {
            let place = Place {
                view,
                path: "a.py".to_string(),
                lines: vec![line(Some(70), Some(5)), line(Some(71), None)],
                ..Place::default()
            };
            place.to_text()
        };
        for (view, has_old_numbers) in [
            (View::Diff, true),
            (View::Since, false),
            (View::Code, false),
        ] {
            let text = text(view);
            assert_eq!(text.contains("70-71"), has_old_numbers, "{text}");
            assert!(text.contains("ines: 5\n"), "{text}");
        }
    }

    #[test]
    fn a_very_long_quote_keeps_both_ends_and_says_how_much_is_left_out() {
        let line = |number| QuotedLine {
            old: None,
            new: Some(number),
            text: format!("line {number}"),
        };
        let place = Place {
            path: "a.py".to_string(),
            lines: (1..=2050).map(line).collect(),
            ..Place::default()
        };
        let text = place.to_text();
        let quote: Vec<&str> = text.lines().filter(|line| line.contains("line")).collect();
        let cut = quote
            .iter()
            .position(|line| line.contains("2,000"))
            .unwrap();
        assert_eq!((quote[cut - 1], quote[cut + 1]), ("+line 25", "+line 2026"));
        assert!(quote.contains(&"+line 1") && quote.contains(&"+line 2050"));
    }

    #[test]
    fn the_mark_at_the_start_of_a_file_is_not_a_hidden_character() {
        let quote = |number| {
            let line = QuotedLine {
                old: None,
                new: Some(number),
                text: "\u{feff}using System;".to_string(),
            };
            line.to_text(View::Diff)
        };
        assert_eq!(quote(1), "+using System;");
        assert_eq!(quote(2), r"+\u{feff}using System;");
    }
}
