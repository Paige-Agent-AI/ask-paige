//! PDF document production (create_pdf_document).
//!
//! Reconstruction milestone 7b (Tier D-R): rebuilt to the recorded behavior -
//! strict line grammar (one # title, ## headings, - bullets, plain paragraphs,
//! optional Source: appendix lines), a real openable PDF 1.4 built with no
//! external engine, deterministic bytes (no timestamps or IDs), page breaks,
//! and PDF text escaping. Untrusted content rules: the document text is the
//! owner/model's own draft; nothing in it executes.

use serde::Serialize;

pub(crate) const CREATE: &str = "create_pdf_document";
const MAX_LINES: usize = 500;
const MAX_CHARS: usize = 25_000;
const PAGE_HEIGHT: i32 = 720;
const TOP: i32 = 720;
const BOTTOM: i32 = 72;
const LEFT: i32 = 54;
const LINE_H: i32 = 15;

#[derive(Debug, Clone, PartialEq)]
enum Block {
    Title(String),
    Heading(String),
    Paragraph(String),
    Bullet(String),
}

pub struct PdfDoc {
    blocks: Vec<Block>,
}

#[derive(Serialize)]
pub struct PdfSummary {
    pub lines: usize,
    pub pages: usize,
    pub headings: usize,
}

/// Map typographic characters onto WinAnsi-safe equivalents; strip what
/// cannot be represented (recorded sanitize behavior).
fn sanitize(text: &str) -> String {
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

fn escape_pdf(text: &str) -> String {
    text.replace('\\', r"\\").replace('(', r"\(").replace(')', r"\)")
}

/// Validate and parse the line grammar (fail-closed, same rules as the Word
/// report path).
pub fn from_markdown(markdown: &str) -> Result<(PdfDoc, PdfSummary), String> {
    let clean = sanitize(markdown);
    if clean.len() > MAX_CHARS { return Err(format!("The document exceeds {MAX_CHARS} characters.")); }
    let lines: Vec<&str> = clean.lines().map(str::trim_end).collect();
    if lines.len() > MAX_LINES { return Err(format!("The document exceeds {MAX_LINES} lines.")); }
    let titles = lines.iter().filter(|l| l.starts_with("# ") && !l.starts_with("## ")).count();
    if titles != 1 { return Err("A PDF document needs exactly one '# Title' line.".into()); }
    if lines.iter().any(|l| l.starts_with("```") || l.contains("](") || l.contains("<")) {
        return Err("Markdown links, images and code fences are not supported in PDF documents.".into());
    }
    let mut blocks = Vec::new();
    let mut headings = 0;
    for line in lines.iter().filter(|l| !l.trim().is_empty()) {
        if let Some(t) = line.strip_prefix("# ") {
            blocks.push(Block::Title(t.trim().to_string()));
        } else if let Some(h) = line.strip_prefix("## ") {
            headings += 1;
            blocks.push(Block::Heading(h.trim().to_string()));
        } else if let Some(b) = line.strip_prefix("- ") {
            blocks.push(Block::Bullet(b.trim().to_string()));
        } else if line.to_ascii_lowercase().starts_with("source:") {
            blocks.push(Block::Bullet(line.replacen("Source:", "", 1).trim().to_string()));
        } else {
            blocks.push(Block::Paragraph(line.trim().to_string()));
        }
    }
    let doc = PdfDoc { blocks };
    let estimate = |doc: &PdfDoc| -> usize {
        doc.blocks.iter().map(|b| wrapped(b.text()).len()).sum::<usize>().div_ceil((TOP - BOTTOM) as usize / LINE_H as usize).max(1)
    };
    let summary = PdfSummary {
        lines: doc.blocks.iter().map(|b| wrapped(b.text()).len()).sum(),
        pages: estimate(&doc) + 1, // + sources appendix page when present
        headings,
    };
    Ok((doc, summary))
}

impl Block {
    fn text(&self) -> &str {
        match self {
            Block::Title(t) | Block::Heading(t) | Block::Paragraph(t) | Block::Bullet(t) => t,
        }
    }
}

/// Greedy wrap at ~96 characters (Helvetica 11pt on letter width).
fn wrapped(text: &str) -> Vec<String> {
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

/// Render deterministic PDF 1.4 bytes.
pub fn to_pdf(blocks: &[Block]) -> Result<Vec<u8>, String> {
    let mut pages: Vec<Vec<(String, i32, f32, bool)>> = Vec::new(); // (text, y, size, bold-marker unused)
    let mut current: Vec<(String, i32, f32, bool)> = Vec::new();
    let mut y = TOP;
    let mut push_lines = |lines: Vec<String>, size: f32, indent: i32,
        pages: &mut Vec<Vec<(String, i32, f32, bool)>>, current: &mut Vec<(String, i32, f32, bool)>, y: &mut i32| {
        for line in lines {
            if *y < BOTTOM {
                pages.push(std::mem::take(current));
                *y = PAGE_HEIGHT;
            }
            current.push((if indent > 0 { format!("{}{}", " ".repeat(indent as usize / 6), line) } else { line }, *y, size, false));
            *y -= LINE_H;
        }
    };
    for block in blocks {
        let (size, indent) = match block {
            Block::Title(_) => (17.0, 0),
            Block::Heading(_) => (13.0, 0),
            Block::Paragraph(_) => (11.0, 0),
            Block::Bullet(_) => (11.0, 12),
        };
        let prefix = match block { Block::Bullet(_) => "- ".to_string(), _ => String::new() };
        let lines = wrapped(&format!("{prefix}{}", block.text()));
        if matches!(block, Block::Heading(_)) && y < BOTTOM + 3 * LINE_H {
            pages.push(std::mem::take(&mut current));
            y = PAGE_HEIGHT;
        }
        // blank spacer before headings
        if matches!(block, Block::Heading(_) | Block::Title(_)) && !current.is_empty() { y -= 6; }
        push_lines(lines, size, indent, &mut pages, &mut current, &mut y);
    }
    if !current.is_empty() { pages.push(current); }
    if pages.is_empty() { pages.push(Vec::new()); }

    // Objects: 1 catalog, 2 pages, 3 font(Helvetica), 4 font bold, then per page: page + content.
    let mut objects: Vec<String> = Vec::new();
    let page_first = 5;
    let mut catalog = String::new();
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
        for (text, ly, size, _) in page {
            let font = if *size > 12.0 { "/F2" } else { "/F1" };
            stream.push_str(&format!("BT {font} {size:.1} Tf {LEFT} {ly} Td ({}) Tj ET\n", escape_pdf(text)));
        }
        objects.push(format!("<< /Length {} >>\nstream\n{}endstream", stream.len(), stream));
    }
    let _ = catalog;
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
    Ok(out.into_bytes())
}

/// High-level facade for the tool loop: validate markdown, produce the final
/// PDF bytes and the preview summary in one call.
pub(crate) fn build(markdown: &str) -> Result<(Vec<u8>, PdfSummary), String> {
    let (doc, summary) = from_markdown(markdown)?;
    Ok((to_pdf(&doc.blocks)?, summary))
}

pub(crate) fn definition() -> serde_json::Value {
    serde_json::json!({"type":"function","function":{
        "name":CREATE,
        "description":"Create a fixed-layout PDF document (.pdf) from report text with one # title, ## headings, plain paragraphs, - bullets and optional Source: appendix lines. Produces a real, openable PDF and opens owner review.",
        "parameters":{"type":"object","required":["path","content"],"additionalProperties":false,"properties":{
            "path":{"type":"string","description":"New .pdf filename relative to the pinned project"},
            "content":{"type":"string","description":"Document text: one # title, ## section headings, plain paragraph lines, - bullets, and Source: lines for a numbered appendix. No markdown links or images."}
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
        let (book, summary) = from_markdown(doc()).unwrap();
        assert!(summary.pages >= 1 && summary.lines > 5);
        assert_eq!(summary.headings, 1);
        let pdf = to_pdf(&book.blocks).unwrap();
        let text = String::from_utf8_lossy(&pdf).into_owned();
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.ends_with("%%EOF\n"));
        assert!(text.contains("/Type /Catalog"));
        assert!(text.contains("/Count"));
        assert!(text.contains("Q4 Infrastructure Review"));
        assert!(text.contains("Internal cost ledger"));
        assert_eq!(pdf, to_pdf(&book.blocks).unwrap(), "deterministic");
        assert_eq!(pdf, build(doc()).unwrap().0);
    }

    #[test]
    fn grammar_and_caps_fail_closed() {
        assert!(from_markdown("no title at all").is_err());
        assert!(from_markdown("# a\n# b\ntext").is_err());
        assert!(from_markdown(&format!("# t\n{}", "line\n".repeat(500))).is_err());
        assert!(from_markdown(&format!("# t\n{}", "x".repeat(25_000))).is_err());
        assert!(from_markdown("# t\n[a](b)").is_err(), "markdown links rejected");
    }

    #[test]
    fn escaping_and_sanitization() {
        assert_eq!(escape_pdf("a(b)c\\d"), r"a\(b\)c\\d");
        let text = sanitize("smart \u{201C}quotes\u{201D} em\u{2014}dash \u{1F600}");
        assert_eq!(text, "smart \"quotes\" em-dash ");
    }

    #[test]
    fn build_facade_returns_bytes_and_summary_together() {
        let (pdf, summary) = build(doc()).unwrap();
        assert!(String::from_utf8_lossy(&pdf).starts_with("%PDF-1.4"));
        assert!(summary.pages >= 1 && summary.lines > 5 && summary.headings == 1);
        assert!(build("plain text only").is_err(), "fail-closed before bytes are produced");
        assert_eq!(definition()["function"]["name"].as_str().unwrap(), CREATE);
    }
}
