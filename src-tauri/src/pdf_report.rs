//! PDF document production (create_pdf_document).
//!
//! Reconstruction milestone 7b (Tier D-R): rebuilt to the recorded behavior -
//! strict line grammar (one # title, ## headings, - bullets, plain paragraphs,
//! optional Source: appendix lines), a real openable PDF 1.4 built with no
//! external engine, deterministic bytes (no timestamps or IDs), page breaks,
//! and PDF text escaping. Untrusted content rules: the document text is the
//! owner/model's own draft; nothing in it executes.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fmt::Write;

pub(crate) const CREATE: &str = "create_pdf_document";
const MAX_LINES: usize = 500;
const MAX_CHARS: usize = 25_000;
const PAGE_HEIGHT: i32 = 720;
const TOP: i32 = 720;
const BOTTOM: i32 = 72;
const LEFT: i32 = 54;
const LINE_H: i32 = 15;
const PRINTABLE_WIDTH: i32 = 612 - 2 * LEFT;

#[derive(Clone, Copy, PartialEq)]
enum Edition {
    Current,
    // Only for matching a pre-existing verified file, never new proposals.
    Legacy,
}

#[derive(Debug, Clone, PartialEq)]
enum Block {
    Title(String),
    Heading(String),
    Paragraph(String),
    Bullet(String),
    Source(String),
}

struct Line {
    literal: String,
    y: i32,
    size: i32,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PdfSummary {
    pub lines: usize,
    pub pages: usize,
    pub headings: usize,
}

// Frozen behavior for reconstruction of historical bytes only.
fn legacy_sanitize(text: &str) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        match ch {
            '\u{201C}' | '\u{201D}' | '\u{201E}' => out.push('"'),
            '\u{2018}' | '\u{2019}' | '\u{201B}' => out.push('\''),
            '\u{2013}' | '\u{2014}' | '\u{2015}' => out.push('-'),
            '\u{2022}' | '\u{25AA}' | '\u{25CF}' => out.push('-'),
            '\u{00A0}' => out.push(' '),
            '\n' => out.push('\n'),
            c if (c as u32) < 0x20 || (0x7F..=0x9F).contains(&(c as u32)) => {}
            c if (c as u32) > 0xFF => {} // outside WinAnsi Base Latin + Latin-1
            c => out.push(c),
        }
    }
    out
}

// Helvetica uses WinAnsiEncoding. A literal string in a PDF content stream
// contains font bytes, not UTF-8. Never substitute a different amount or name.
fn win_ansi(ch: char) -> Option<u8> {
    match ch {
        ' '..='~' | '\u{a0}'..='\u{ac}' | '\u{ae}'..='\u{ff}' => Some(ch as u8),
        // CP1252 positions 80..9f. Undefined slots and invisible controls
        // (including the discretionary soft hyphen) have no safe text form.
        '\0' => None,
        _ => "€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ"
            .chars().position(|c| c == ch).map(|i| 0x80 + i as u8),
    }
}

fn literal(text: &str, edition: Edition) -> String {
    if edition == Edition::Legacy {
        return text.replace('\\', r"\\").replace('(', r"\(").replace(')', r"\)");
    }
    let mut out = String::new();
    for ch in text.chars() {
        match ch {
            '(' | ')' | '\\' => { out.push('\\'); out.push(ch); }
            ' '..='~' => out.push(ch),
            _ => write!(out, "\\{:03o}", win_ansi(ch).expect("checked before layout")).unwrap(),
        }
    }
    out
}

fn parse(markdown: &str, edition: Edition) -> Result<Vec<Block>, String> {
    let clean = match edition {
        Edition::Legacy => legacy_sanitize(markdown),
        Edition::Current => markdown.replace("\r\n", "\n").replace('\t', "    "),
    };
    if clean.len() > MAX_CHARS { return Err(format!("The document exceeds {MAX_CHARS} characters.")); }
    if edition == Edition::Current {
        for (index, line) in clean.split('\n').enumerate() {
            if let Some(ch) = line.chars().find(|&c| win_ansi(c).is_none()) {
                return Err(format!(
                    "The PDF font cannot display U+{:04X} on line {}. Keep the original text in a Unicode document or provide an approved replacement for the PDF.",
                    ch as u32, index + 1
                ));
            }
        }
    }
    let lines: Vec<&str> = clean.lines().map(str::trim_end).collect();
    if lines.len() > MAX_LINES { return Err(format!("The document exceeds {MAX_LINES} lines.")); }
    let titles = lines.iter().filter(|l| l.starts_with("# ") && !l.starts_with("## ")).count();
    if titles != 1 { return Err("A PDF document needs exactly one '# Title' line.".into()); }
    if lines.iter().any(|l| l.starts_with("```") || l.contains("](") || l.contains("<")) {
        return Err("Markdown links, images and code fences are not supported in PDF documents.".into());
    }
    let mut blocks = Vec::new();
    let mut sources = Vec::new();
    for line in lines.iter().filter(|l| !l.trim().is_empty()) {
        if let Some(t) = line.strip_prefix("# ") {
            blocks.push(Block::Title(t.trim().to_string()));
        } else if let Some(h) = line.strip_prefix("## ") {
            blocks.push(Block::Heading(h.trim().to_string()));
        } else if let Some(b) = line.strip_prefix("- ") {
            blocks.push(Block::Bullet(b.trim().to_string()));
        } else if line.to_ascii_lowercase().starts_with("source:") {
            if edition == Edition::Legacy {
                blocks.push(Block::Bullet(line.replacen("Source:", "", 1).trim().to_string()));
            } else {
                let source = line["Source:".len()..].trim();
                if source.is_empty() { return Err("Provide text after each Source: label.".into()); }
                sources.push(Block::Source(format!("[{}] {source}", sources.len() + 1)));
            }
        } else {
            blocks.push(Block::Paragraph(line.trim().to_string()));
        }
    }
    blocks.extend(sources);
    Ok(blocks)
}

impl Block {
    fn text(&self) -> &str {
        match self {
            Block::Title(t) | Block::Heading(t) | Block::Paragraph(t) | Block::Bullet(t) | Block::Source(t) => t,
        }
    }
}

/// Greedy wrap at ~96 characters (Helvetica 11pt on letter width).
fn legacy_wrap(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut current = String::new();
    for word in text.split_whitespace() {
        if current.chars().count() + word.chars().count() + 1 > 96 && !current.is_empty() {
            out.push(std::mem::take(&mut current));
        }
        if !current.is_empty() { current.push(' '); }
        current.push_str(word);
    }
    if !current.is_empty() { out.push(current); }
    if out.is_empty() { out.push(String::new()); }
    out
}

// Upper bounds in thousandths of an em for the standard Helvetica fonts.
// Leave room for wide capitals, the @ glyph and extended characters. The
// available measure changes with the font size and bullet indentation.
fn advance(ch: char, size: i32) -> i32 {
    let units = match ch {
        ' ' | '!' | ',' | '.' | ':' | ';' | 'i' | 'j' | 'l' => 350,
        '0'..='9' => 556,
        'm' | 'w' => 900,
        'a'..='z' if size > 12 => 620,
        'a'..='z' => 560,
        'W' => 950,
        'M' => 840,
        'A'..='Z' if size > 12 => 790,
        'A'..='Z' => 780,
        '/' | '-' | '\\' | '(' | ')' | '[' | ']' => 350,
        _ => 1100,
    };
    units * size
}

fn wrap(text: &str, size: i32, indent: i32) -> Vec<String> {
    let mut rest = text;
    let mut lines = Vec::new();
    let available = (PRINTABLE_WIDTH - indent) * 1000;
    // Keep the list or citation marker with the start of a long identifier.
    let marker = text.split_once(' ').map_or(0, |(first, _)| {
        if first == "-" || (first.starts_with('[') && first.ends_with(']')) {
            first.len()
        } else { 0 }
    });
    while !rest.is_empty() {
        let mut width = 0;
        let mut cut = rest.len();
        let mut space = None;
        for (i, ch) in rest.char_indices() {
            if ch == ' ' && i > 0 && (!lines.is_empty() || i != marker) { space = Some(i); }
            width += advance(ch, size);
            if width > available {
                // A single long source URL or identifier must also fit.
                cut = space.unwrap_or(i);
                break;
            }
        }
        lines.push(rest[..cut].to_string());
        rest = rest[cut..].trim_start_matches(' ');
    }
    lines
}

fn layout(blocks: &[Block], edition: Edition) -> (Vec<Vec<Line>>, PdfSummary) {
    let mut pages = Vec::new();
    let mut current = Vec::new();
    let mut y = TOP;
    let mut headings = 0;
    let mut appendix = false;
    for block in blocks {
        if matches!(block, Block::Source(_)) && !appendix {
            appendix = true;
            if !current.is_empty() { pages.push(std::mem::take(&mut current)); }
            current.push(Line { literal: "Sources".into(), y: TOP, size: 13 });
            headings += 1;
            y = TOP - 21;
        }
        let (size, prefix, indent) = match block {
            Block::Title(_) => (17, "", 0),
            Block::Heading(_) => { headings += 1; (13, "", 0) }
            Block::Paragraph(_) | Block::Source(_) => (11, "", 0),
            Block::Bullet(_) => (11, "- ", 12),
        };
        let text = format!("{prefix}{}", block.text());
        let lines = match edition {
            Edition::Current => wrap(&text, size, indent),
            Edition::Legacy => legacy_wrap(&text),
        };
        if matches!(block, Block::Heading(_)) && y < BOTTOM + 3 * LINE_H {
            pages.push(std::mem::take(&mut current));
            y = PAGE_HEIGHT;
        }
        if matches!(block, Block::Heading(_) | Block::Title(_)) && !current.is_empty() { y -= 6; }
        for line in lines {
            if y < BOTTOM {
                pages.push(std::mem::take(&mut current));
                y = PAGE_HEIGHT;
            }
            let literal = literal(&line, edition);
            current.push(Line {
                literal: if indent > 0 { format!("  {literal}") } else { literal },
                y, size,
            });
            y -= if edition == Edition::Legacy { LINE_H } else { LINE_H.max(size + 4) };
        }
    }
    if !current.is_empty() { pages.push(current); }
    let summary = PdfSummary {
        lines: pages.iter().map(Vec::len).sum(),
        pages: pages.len(),
        headings,
    };
    (pages, summary)
}

/// Render deterministic PDF 1.4 bytes from the same lines used for review.
fn to_pdf(pages: &[Vec<Line>]) -> Vec<u8> {

    // Objects: 1 catalog, 2 pages, 3 font(Helvetica), 4 font bold, then per page: page + content.
    let mut objects: Vec<String> = Vec::new();
    let page_first = 5;
    // pages tree
    let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", page_first + i * 2)).collect();
    objects.push("<< /Type /Catalog /Pages 2 0 R >>".to_string()); // obj 1
    objects.push(format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), pages.len())); // obj 2
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string()); // obj 3
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>".to_string()); // obj 4
    for (i, page) in pages.iter().enumerate() {
        let content_num = page_first + i * 2 + 1;
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_num} 0 R >>"));
        let mut stream = String::new();
        for Line { literal, y, size } in page {
            let font = if *size > 12 { "/F2" } else { "/F1" };
            stream.push_str(&format!("BT {font} {size}.0 Tf {LEFT} {y} Td ({literal}) Tj ET\n"));
        }
        objects.push(format!("<< /Length {} >>\nstream\n{}endstream", stream.len(), stream));
    }
    // assemble
    let mut out = String::new();
    out.push_str("%PDF-1.4\n");
    let mut offsets: Vec<usize> = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, body));
    }
    let xref_at = out.len();
    out.push_str(&format!("xref\n0 {}\n", objects.len() + 1));
    out.push_str("0000000000 65535 f \n");
    for off in &offsets {
        out.push_str(&format!("{off:010} 00000 n \n"));
    }
    out.push_str(&format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n", objects.len() + 1));
    out.into_bytes()
}

/// High-level facade for the tool loop: validate markdown, produce the final
/// PDF bytes and the preview summary in one call.
pub(crate) fn build(markdown: &str) -> Result<(Vec<u8>, PdfSummary), String> {
    let blocks = parse(markdown, Edition::Current)?;
    let (pages, summary) = layout(&blocks, Edition::Current);
    Ok((to_pdf(&pages), summary))
}

/// Reconciliation only. Caller has checked the target against its saved edit
/// and supplies the original checkpoint's exact arguments and verified hash.
/// Historical bytes never leave this module or enter a new proposal.
pub(crate) fn recover_summary(markdown: &str, expected_sha256: &str) -> Option<PdfSummary> {
    if expected_sha256.len() != 64 || !expected_sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    for edition in [Edition::Current, Edition::Legacy] {
        let Ok(blocks) = parse(markdown, edition) else { continue; };
        let (pages, summary) = layout(&blocks, edition);
        if hex::encode(Sha256::digest(to_pdf(&pages))) == expected_sha256 {
            return Some(summary);
        }
    }
    None
}

pub(crate) fn definition() -> serde_json::Value {
    serde_json::json!({"type":"function","function":{
        "name":CREATE,
        "description":"Create a fixed-layout PDF document (.pdf) from report text with one # title, ## headings, plain paragraphs, - bullets and optional Source: appendix lines. Produces a real, openable PDF and opens owner review.",
        "parameters":{"type":"object","required":["path","content"],"additionalProperties":false,"properties":{
            "path":{"type":"string","description":"New .pdf filename relative to the pinned project"},
            "content":{"type":"string","description":"Document text: one # title, ## section headings, plain paragraph lines, - bullets, and Source: lines for a numbered appendix. No markdown links or images. The standard PDF font supports Western European text (Windows-1252). Preserve names, figures and currency. If text is unsupported, offer a Unicode document instead of changing it."}
        }}
    }})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> &'static str {
        "\
# Q4 Infrastructure Review
The quarter came in under budget across both compute lines.
## Findings
- Compute spend tracked 5 percent below plan [1].
- Sovereign evaluation completed on candidate models [2].
Continuity work continues next quarter.
Source: Internal cost ledger 2026-Q4
Source: Qwen evaluation notes 2026-12"
    }

    #[test]
    fn produces_valid_structured_pdf() {
        let (pdf, summary) = build(doc()).unwrap();
        assert_eq!(summary, PdfSummary { pages: 2, lines: 9, headings: 2 });
        let text = String::from_utf8_lossy(&pdf).into_owned();
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.ends_with("%%EOF\n"));
        assert!(text.contains("/Type /Catalog"));
        assert!(text.contains("/Count 2 "));
        assert!(text.contains("Q4 Infrastructure Review"));
        assert!(text.contains("(Sources) Tj"));
        assert!(text.contains("([1] Internal cost ledger 2026-Q4) Tj"));
        assert!(text.contains("([2] Qwen evaluation notes 2026-12) Tj"));
        assert_eq!(pdf, build(doc()).unwrap().0, "deterministic");
    }

    #[test]
    fn grammar_and_caps_fail_closed() {
        assert!(build("no title at all").is_err());
        assert!(build("# a\n# b\ntext").is_err());
        assert!(build(&format!("# t\n{}", "line\n".repeat(500))).is_err());
        assert!(build(&format!("# t\n{}", "x".repeat(25_000))).is_err());
        assert!(build("# t\n[a](b)").is_err(), "markdown links rejected");
        assert!(build("# t\nSource:   ").is_err());
    }

    #[test]
    fn preserves_names_figures_and_literal_punctuation() {
        let (pdf, summary) = build("# Café\r\nZoë’s “Q4” — €12,345.67 (£2)\\3").unwrap();
        let text = String::from_utf8(pdf).unwrap();
        assert!(text.is_ascii());
        assert!(text.contains(r"(Caf\351) Tj"));
        assert!(text.contains(r"(Zo\353\222s \223Q4\224 \227 \20012,345.67 \(\2432\)\\3) Tj"));
        assert_eq!(summary, PdfSummary { pages: 1, lines: 2, headings: 0 });
        for missing in ["李", "😀", "−", "₹", "\0", "\u{ad}", "\u{202e}"] {
            let err = build(&format!("# Sales\nBalance {missing}500")).unwrap_err();
            assert!(err.contains("line 2") && err.contains("Unicode"));
        }
    }

    #[test]
    fn long_unbroken_text_fits_and_review_matches_every_printed_line() {
        let label = "Wé@M".repeat(100);
        for (size, indent) in [(17, 0), (13, 0), (11, 12)] {
            let lines = wrap(&label, size, indent);
            assert!(lines.len() > 1);
            assert_eq!(lines.concat(), label);
            for line in lines {
                assert!(line.chars().map(|ch| advance(ch, size)).sum::<i32>()
                    <= (PRINTABLE_WIDTH - indent) * 1000);
            }
        }
        let (pdf, summary) = build(&format!("# {label}\n{}source: https://example.org/{label}\nLast paragraph\nSOURCE: Final",
            "## A heading\n- Measured value\n".repeat(65))).unwrap();
        let text = String::from_utf8(pdf).unwrap();
        assert!(summary.pages > 3);
        assert_eq!(summary.pages, text.matches("/Type /Page ").count());
        assert_eq!(summary.lines, text.matches(" Tj ET\n").count());
        assert!(text.contains(&format!("/Count {} ", summary.pages)));
        assert!(text.find("(Last paragraph)").unwrap() < text.find("(Sources)").unwrap());
        assert!(text.contains("([1] https://example.org/"));
        assert!(text.contains("([2] Final)"));
    }

    #[test]
    fn only_reconcile_the_verified_version_never_reissue_legacy_bytes() {
        let content = "# Q4\nCafé €12\nSource: Budget";
        let prior = "8cf7c5caaf9c7b7ccae45bc94cf2d5b9c91bb5ec926a64ece755c8d0b34bf039";
        let (pdf, summary) = build(content).unwrap();
        let current = hex::encode(Sha256::digest(&pdf));
        assert_ne!(prior, current);
        assert_eq!(recover_summary(content, &current), Some(summary));
        assert_eq!(recover_summary(content, prior),
            Some(PdfSummary { pages: 1, lines: 3, headings: 0 }));
        assert!(recover_summary("# Q4\nOther", prior).is_none());
        assert!(recover_summary(content, &"0".repeat(64)).is_none());
        assert!(recover_summary(content, &current[1..]).is_none());
    }

    #[test]
    fn build_facade_returns_bytes_and_summary_together() {
        let (pdf, summary) = build(doc()).unwrap();
        assert!(String::from_utf8_lossy(&pdf).starts_with("%PDF-1.4"));
        assert_eq!(summary.pages, 2);
        assert!(build("plain text only").is_err(), "fail-closed before bytes are produced");
        assert_eq!(definition()["function"]["name"].as_str().unwrap(), CREATE);
    }
}
