//! Editable Word reports built from bounded Markdown and verified sources.
use crate::workbench_plan::Source;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    io::{Cursor, Write},
};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

pub(crate) const CREATE: &str = "create_word_report";

pub(crate) fn definition() -> serde_json::Value {
    serde_json::json!({"type":"function","function":{
        "name":CREATE,
        // F-2 (round-8): the [workbook] sentence REMOVED from the live tool description. The only
// production creation path (report_from_args -> from_markdown) resolves read_official_source
// IDs; the workbook-citation route (from_workbook/authoring) is cfg(test) until the shared
// dispatcher integration lands. Advertising a syntax the product cannot execute burns model
// rounds and misstates the contract - description must equal dispatch, always.
"description":"Prepare an editable Word report and open owner review. Use a new .docx filename and cite read_official_source results using [source_id].",
        "parameters":{"type":"object","required":["path","content"],"additionalProperties":false,"properties":{
            "path":{"type":"string","description":"New .docx filename relative to the pinned project"},
            "content":{"type":"string","description":"Report Markdown with one # title, ## sections, one plain paragraph per line and optional - bullets. Use [source_id] to cite. Omit inline formatting, links and a separate references section."}
        }}
    }})
}

#[derive(Serialize)]
pub(crate) struct Report {
    title: String,
    blocks: Vec<Block>,
    sources: Vec<Source>,
}

#[derive(Serialize)]
struct Block {
    style: &'static str,
    text: String,
}

impl Report {
    /// Called only for a verified workbook selected for this turn. The model
    /// supplies prose and a citation marker, never a digest, filename or URL.
    pub(crate) fn from_workbook(markdown: &str, sha: &str) -> Result<Self, String> {
        Self::local_report(markdown, sha, "workbook")
    }

    fn local_report(markdown: &str, sha: &str, marker: &str) -> Result<Self, String> {
        if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f')) {
            return Err("Reopen the verified workbook before citing it.".into());
        }
        let source = Source {
            title: format!("Selected workbook · version {}", &sha[..12]),
            url: String::new(),
            sha256: sha.to_string(),
        };
        let report = Self::parse(markdown, &BTreeMap::from([(marker.to_owned(), source)]))?;
        if report.title.contains(['[', ']']) ||
            !report.blocks.iter().any(|b| b.style == "paragraph" && b.text.contains("[1]")) {
            return Err("Cite the selected workbook in the report text using [workbook].".into());
        }
        Ok(report)
    }

    /// Return only the text and reference links reproduced in this exact
    /// generated package. Never open a link or surface unrelated source data.
    pub(crate) fn readback(bytes: &[u8], receipt: &serde_json::Value) -> Result<String, String> {
        use std::fmt::Write;
        const BAD: &str = "Could not match the Word preview to this version. Refresh Outputs.";
        let title = receipt["title"].as_str().ok_or(BAD)?;
        let blocks = receipt["blocks"].as_array().filter(|b| b.len() <= 48).ok_or(BAD)?;
        let sources = receipt["sources"].as_array().filter(|s| !s.is_empty()).ok_or(BAD)?;
        // Reuse the numbered citations already in the saved report, including
        // repeated references. Re-running the writer binds both the visible
        // document and the separate Word hyperlink relationships to the file.
        let mut cited = BTreeMap::new();
        for (i, value) in sources.iter().enumerate() {
            let source: Source = serde_json::from_value(value.clone()).map_err(|_| BAD)?;
            cited.insert((i + 1).to_string(), source);
        }
        let mut text = format!("# {title}\n");
        for block in blocks {
            let prefix = match block["style"].as_str() {
                Some("heading") => "## ",
                Some("bullet") => "- ",
                Some("paragraph") => "",
                _ => return Err(BAD.into()),
            };
            let _ = writeln!(text, "{prefix}{}", block["text"].as_str().ok_or(BAD)?);
        }
        let report = if let Some(local) = cited.get("1").filter(|s| s.url.is_empty()) {
            Self::local_report(&text, &local.sha256, "1")
        } else {
            Self::from_markdown(&text, &cited)
        }.map_err(|_| BAD)?;
        if serde_json::to_value(&report).map_err(|_| BAD)? != *receipt || report.to_docx()? != bytes {
            return Err(BAD.into());
        }
        text.push_str("\nSources\n");
        for (i, source) in report.sources.iter().enumerate() {
            let reference = if source.url.is_empty() { &source.sha256 } else { &source.url };
            let _ = writeln!(text, "[{}] {} {}", i + 1, source.title, reference);
        }
        Ok(text)
    }

    pub(crate) fn from_markdown(
        markdown: &str,
        sources: &BTreeMap<String, Source>,
    ) -> Result<Self, String> {
        if sources.values().any(|s| s.url.is_empty()) {
            return Err("Select a verified source for this report.".into());
        }
        Self::parse(markdown, sources)
    }

    fn parse(markdown: &str, sources: &BTreeMap<String, Source>) -> Result<Self, String> {
        if markdown.len() > 12_000
            || markdown.chars().any(|ch| {
                (ch.is_control() && !matches!(ch, '\r' | '\n' | '\t'))
                    || matches!(ch, '\u{fffe}' | '\u{ffff}')
            })
        {
            return Err("Use a plain report under 12,000 bytes.".into());
        }
        let mut lines = markdown
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty());
        let title = lines
            .next()
            .and_then(|line| line.strip_prefix("# "))
            .map(str::trim)
            .filter(|title| !title.is_empty() && title.chars().count() <= 120)
            .ok_or("Start the report with one short # title.")?;
        let mut cited = Vec::new();
        let mut used = Vec::new();
        let mut blocks = Vec::new();
        for line in lines {
            let (style, text) = if let Some(text) = line.strip_prefix("## ") {
                ("heading", text)
            } else if let Some(text) = line.strip_prefix("- ") {
                ("bullet", text)
            } else {
                ("paragraph", line)
            };
            if text.contains("://")
                || text.starts_with(['#', '|', char::from(96)])
                || text.contains("](")
            {
                return Err("Use short prose, headings, bullets, and [source_id] citations. PAIGE supplies the reference links.".into());
            }
            let mut rest = text;
            let mut formatted = String::new();
            while let Some((before, next)) = rest.split_once('[') {
                formatted.push_str(before);
                let (id, tail) = next
                    .split_once(']')
                    .ok_or("Close each [source_id] citation.")?;
                let source = sources
                    .get(id)
                    .ok_or("Use a verified source ID from this turn's read_official_source results.")?; // F-2: [workbook] route pending dispatcher integration
                let index = match used.iter().position(|used| *used == id) {
                    Some(index) => index,
                    None => {
                        used.push(id);
                        cited.push(source.clone());
                        used.len() - 1
                    }
                };
                formatted.push_str(&format!("[{}]", index + 1));
                rest = tail;
            }
            formatted.push_str(rest);
            blocks.push(Block {
                style,
                text: formatted,
            });
        }
        if blocks.len() > 48
            || !blocks.iter().any(|block| block.style == "paragraph")
            || cited.is_empty()
        {
            return Err("Provide report paragraphs and cite an available verified source.".into());
        }
        Ok(Self {
            title: title.into(),
            blocks,
            sources: cited,
        })
    }

    pub(crate) fn to_docx(&self) -> Result<Vec<u8>, String> {
        let mut body = paragraph("Title", &self.title);
        for block in &self.blocks {
            body.push_str(&match block.style {
                "heading" => paragraph("Heading1", &block.text),
                "bullet" => paragraph("Bullet", &format!("•  {}", block.text)),
                _ => paragraph("Normal", &block.text),
            });
        }
        body.push_str(&paragraph("Heading1", "Sources"));
        let mut relations = String::from(STYLES_RELATIONSHIP);
        for (index, source) in self.sources.iter().enumerate() {
            let id = index + 1;
            if source.url.is_empty() {
                body.push_str(&paragraph("Source", &format!("[{id}] {}", source.title)));
                body.push_str(&paragraph("Source", &format!("SHA-256 {}", source.sha256)));
                continue;
            }
            body.push_str(&format!(
                r#"<w:p><w:pPr><w:pStyle w:val="Source"/></w:pPr><w:hyperlink r:id="source{id}"><w:r><w:rPr><w:color w:val="254E79"/><w:u w:val="single"/></w:rPr><w:t>{}</w:t></w:r></w:hyperlink></w:p>"#,
                xml(&format!("[{id}] {}", source.title)),
            ));
            relations.push_str(&format!(
                r#"<Relationship Id="source{id}" Type="{REL_TYPES}/hyperlink" Target="{}" TargetMode="External"/>"#,
                xml(&source.url),
            ));
        }
        word_package(body, relations)
    }
}

// In-memory chat copies use the existing Word package writer. No citations,
// links, active fields or external relationships are inferred from prose.
fn answer_runs(text: &str) -> String {
    let mut rest = text;
    let mut out = String::new();
    let mut run = |text: &str, bold: bool| {
        if !text.is_empty() {
            let style = if bold { "<w:rPr><w:b/></w:rPr>" } else { "" };
            out.push_str(&format!(r#"<w:r>{style}<w:t xml:space="preserve">{}</w:t></w:r>"#,xml(text)));
        }
    };
    while let Some((plain, tail)) = rest.split_once("**") {
        let Some((strong, after)) = tail.split_once("**") else { break };
        if strong.is_empty() { break; }
        run(plain,false);
        run(strong,true);
        rest = after;
    }
    run(rest,false);
    out
}

// Only convert a complete, simple pipe table. Preserve unsupported Markdown
// as literal paragraphs rather than deleting a malformed or untrusted row.
fn answer_table(lines: &[&str]) -> Option<String> {
    if !(3..=102).contains(&lines.len()) { return None; }
    let mut rows = Vec::new();
    for line in lines {
        if line.contains(['\\',char::from(96),'<','>','[',']']) { return None; }
        let cells: Vec<_> = line.trim().strip_prefix('|')?.strip_suffix('|')?.split('|').map(str::trim).collect();
        if !(2..=10).contains(&cells.len()) { return None; }
        rows.push(cells);
    }
    let width = rows[0].len();
    if rows[0].iter().any(|s| s.is_empty()) || rows.iter().any(|r| r.len()!=width) { return None; }
    let mut align = Vec::new();
    for rule in &rows[1] {
        let dashes = rule.strip_prefix(':').unwrap_or(rule);
        let dashes = dashes.strip_suffix(':').unwrap_or(dashes);
        if dashes.len()<3 || !dashes.bytes().all(|b| b==b'-') {return None;}
        align.push(match (rule.starts_with(':'),rule.ends_with(':')) {
            (true,true) => "center", (_,true) => "right", _ => "left"
        });
    }
    let mut out = String::from(r#"<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:bottom w:val="single" w:sz="6" w:color="B9A5B4"/><w:insideH w:val="single" w:sz="4" w:color="E4DDE2"/></w:tblBorders><w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="95" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="95" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>"#);
    let cell_width = 9720 / width;
    for _ in 0..width { out.push_str(&format!(r#"<w:gridCol w:w="{cell_width}"/>"#)); }
    out.push_str("</w:tblGrid>");
    for (i,row) in rows.iter().enumerate() {
        if i==1 { continue; }
        out.push_str("<w:tr><w:trPr><w:cantSplit/>");
        if i==0 { out.push_str("<w:tblHeader/>"); }
        out.push_str("</w:trPr>");
        let fill=if i==0 {"EEDDE7"} else if i%2==0 {"FFFFFF"} else {"FBF8FA"};
        for (cell,alignment) in row.iter().zip(&align) {
            let runs=answer_runs(cell);
            out.push_str(&format!(r#"<w:tc><w:tcPr><w:tcW w:w="{cell_width}" w:type="dxa"/><w:shd w:fill="{fill}"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="{alignment}"/></w:pPr>{runs}</w:p></w:tc>"#));
        }
        out.push_str("</w:tr>");
    }
    out.push_str("</w:tbl>");
    Some(out)
}

fn answer_body(text: &str) -> Result<String,String> {
    if text.trim().is_empty() || text.len()>24_000 || text.lines().count()>500
        || text.replace("\r\n","\n").chars().any(|c| (c.is_control() && c!='\n' && c!='\t')
            || matches!(c,'\u{fffe}'|'\u{ffff}')) {
        return Err("Choose a plain-text answer under 24,000 bytes and 500 lines.".into());
    }
    let lines:Vec<_>=text.lines().collect();
    let mut out=String::new();
    let mut fence:Option<&str>=None;
    let mut skip_to=0;
    for (i,raw) in lines.iter().enumerate() {
        if i<skip_to {continue;}
        let line=raw.trim_end();
        if let Some(marker) = fence {
            out.push_str(&paragraph("Normal",raw));
            if line.trim_start().starts_with(marker) {fence=None;}
            continue;
        }
        if let Some(marker)=["\u{60}\u{60}\u{60}","~~~"].into_iter().find(|m| line.trim_start().starts_with(*m)) {
            fence=Some(marker);
            out.push_str(&paragraph("Normal",raw));
            continue;
        }
        if line.is_empty() {continue;}
        if line.starts_with('|') && (i==0 || lines[i-1].trim().is_empty()) {
            let n=lines[i..].iter().take_while(|s| !s.trim().is_empty()).count();
            if let Some(table)=answer_table(&lines[i..i+n]) {
                out.push_str(&table);
                skip_to=i+n;
                continue;
            }
        }
        if line.trim().starts_with('|') {
            out.push_str(&paragraph("Normal",raw));
            continue;
        }
        let (style,content) = if i==0 && (line.starts_with("# ") ||
            (line.starts_with("**") && line.ends_with("**") && line.len()<=180)) {
            ("Title",line.strip_prefix("# ").unwrap_or(line).to_owned())
        } else if let Some(heading)=line.strip_prefix("## ") {
            ("Heading1",heading.to_owned())
        } else if let Some(item)=line.trim_start().strip_prefix("- ") {
            ("Bullet", format!("{}•  {item}", if line.starts_with(' ') {"    "} else {""}))
        } else { ("Normal",line.to_owned()) };
        let runs=answer_runs(&content);
        out.push_str(&format!(r#"<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr>{runs}</w:p>"#));
    }
    out.push_str(&paragraph("Normal","Ask PAIGE conversation draft. Verify before sharing."));
    Ok(out)
}

pub(crate) fn answer_docx(text:&str) -> Result<Vec<u8>,String> {
    word_package(answer_body(text)?, STYLES_RELATIONSHIP.into())
}

#[cfg(test)]
mod answer_table_tests {
    use super::*;
    #[test]
    fn header_and_numeric_cells_are_editable() {
        let body=answer_body("| Item | Minutes |\n|---|---:|\n| **Total** | **480** |").unwrap();
        assert!(body.contains("<w:tblHeader/>"));
        assert_eq!(body.matches("<w:tr>").count(),2);
        assert_eq!(body.matches("<w:tc>").count(),4);
        assert!(body.contains("w:val=\"right\"") && body.contains(">480</w:t>"));
    }
    #[test]
    fn invalid_or_fenced_tables_remain_literal() {
        for text in ["| A | B |\n|---|---|\n| <unsafe> | x |","| A | B |\n|---|---|\n| x |",
                     "~~~\n\n| A | B |\n|---|---|\n| x | y |\n~~~"] {
            let body=answer_body(text).unwrap();
            assert!(!body.contains("<w:tbl>") && !body.contains("<unsafe>") && body.contains("x"));
        }
    }
}

fn word_package(body: String, relations: String) -> Result<Vec<u8>, String> {
    let document = format!(
        r#"<w:document xmlns:w="{WORD}" xmlns:r="{REL_TYPES}"><w:body>{body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1260" w:bottom="1080" w:left="1260" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>"#,
    );
    let document_rels =
        format!(r#"<Relationships xmlns="{PACKAGE_RELS}">{relations}</Relationships>"#);
    let root_rels = format!(
        r#"<Relationships xmlns="{PACKAGE_RELS}"><Relationship Id="document" Type="{REL_TYPES}/officeDocument" Target="word/document.xml"/></Relationships>"#
    );
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, part) in [
        ("[Content_Types].xml", CONTENT_TYPES),
        ("_rels/.rels", &root_rels),
        ("word/document.xml", &document),
        ("word/styles.xml", STYLES),
        ("word/_rels/document.xml.rels", &document_rels),
    ] {
        archive
            .start_file(name, options)
            .map_err(|error| error.to_string())?;
        archive
            .write_all(part.as_bytes())
            .map_err(|error| error.to_string())?;
    }
    archive
        .finish()
        .map(|archive| archive.into_inner())
        .map_err(|error| error.to_string())
}

fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn paragraph(style: &str, text: &str) -> String {
    format!(
        r#"<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr><w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#,
        xml(text)
    )
}

const WORD: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL_TYPES: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELS: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES: &str = r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"#;
const STYLES_RELATIONSHIP: &str = r#"<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#;
const STYLES: &str = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="150" w:line="275" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="202529"/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:after="300"/></w:pPr><w:rPr><w:b/><w:color w:val="000000"/><w:sz w:val="50"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="110"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="000000"/><w:sz w:val="31"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Report Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="100"/><w:ind w:left="280" w:hanging="220"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Source"><w:name w:val="Report Source"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:sz w:val="21"/></w:rPr></w:style>
</w:styles>"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn workbook_version_is_inert_and_survives_reopen_without_public_sources() {
        let sha = "0123456789abcdef".repeat(4);
        let text = "# Field inventory\nThe count was corrected [workbook].\n## Next\n- Verify the count [workbook].";
        assert!(Report::from_markdown(text, &BTreeMap::new()).is_err());
        let report = Report::from_workbook(text, &sha).unwrap();
        let receipt = serde_json::to_value(&report).unwrap();
        assert_eq!(receipt["sources"], serde_json::json!([{
            "title":"Selected workbook · version 0123456789ab", "url":"", "sha256":sha
        }]));
        let bytes = report.to_docx().unwrap();
        let text = Report::readback(&bytes, &receipt).unwrap();
        assert!(text.contains("corrected [1]."));
        assert!(text.contains(&sha));
        let mut zip = zip::ZipArchive::new(Cursor::new(&bytes)).unwrap();
        let mut rel = String::new();
        zip.by_name("word/_rels/document.xml.rels").unwrap().read_to_string(&mut rel).unwrap();
        assert!(!rel.contains("External"));
        let mut xml = String::new();
        zip.by_name("word/document.xml").unwrap().read_to_string(&mut xml).unwrap();
        assert!(!xml.contains("w:hyperlink"));
        assert!(xml.contains(&sha));
        for (field, value) in [("url","file:///workbook.xlsx"),("title","Unknown"),
                               ("sha256",&format!("{}{}", &sha[..12], "0".repeat(52)))] {
            let mut changed = receipt.clone();
            changed["sources"][0][field] = value.into();
            assert!(Report::readback(&bytes,&changed).is_err());
        }
        for bad in ["# A\nStatus", "# A\nStatus [1]", "# A\n## [workbook]\nStatus",
                    "# A\nStatus [workbook] [other]", "# A\nStatus [workbook] [1]"] {
            assert!(Report::from_workbook(bad, &sha).is_err());
        }
        for bad in ["", "fake", &"A".repeat(64), &"x".repeat(64)] {
            assert!(Report::from_workbook("# A\nStatus [workbook]", bad).is_err());
        }
    }

    #[test]
    fn reopening_preserves_reference_order_and_rejects_unmatched_text_or_links() {
        let sources = BTreeMap::from([
            ("a".into(), Source {title:"A".into(),url:"https://example.org/a".into(),sha256:"private-a".into()}),
            ("b".into(), Source {title:"B".into(),url:"https://example.org/b".into(),sha256:"private-b".into()}),
        ]);
        let report = Report::from_markdown("# Brief\nDecision [b].\n## Evidence\n- Compare [a] & [b].",&sources).unwrap();
        let bytes = report.to_docx().unwrap();
        let mut receipt = serde_json::to_value(&report).unwrap();
        let visible = Report::readback(&bytes,&receipt).unwrap();
        assert_eq!(visible, "# Brief\nDecision [1].\n## Evidence\n- Compare [2] & [1].\n\nSources\n[1] B https://example.org/b\n[2] A https://example.org/a\n");
        receipt["sources"][0]["url"] = serde_json::json!("https://example.org/other");
        assert!(Report::readback(&bytes,&receipt).is_err());
        receipt["sources"][0]["url"] = serde_json::json!("https://example.org/b");
        receipt["blocks"][0]["text"] = serde_json::json!("Different [1].");
        assert!(Report::readback(&bytes,&receipt).is_err());
    }

    #[test]
    fn builds_editable_word_package_and_rejects_ungrounded_citations() {
        let sources = BTreeMap::from([(
            "rust-tests".into(),
            Source {
                title: "Rust & tests".into(),
                url: "https://doc.rust-lang.org/book/".into(),
                sha256: "observed".into(),
            },
        )]);
        assert!(Report::from_markdown("# Test\nA body without citations.", &sources).is_err());
        assert!(Report::from_markdown("# Test\nA body [unread].", &sources).is_err());
        let report = Report::from_markdown(
            "# Test report\nRust uses <tests> [rust-tests].\n## Checks\n- Run tests [rust-tests].",
            &sources,
        )
        .unwrap();
        let docx = report.to_docx().unwrap();
        assert_eq!(docx, report.to_docx().unwrap());
        let mut zip = zip::ZipArchive::new(Cursor::new(docx)).unwrap();
        assert_eq!(zip.len(), 5);
        let mut text = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert!(text.contains(r#"<w:pStyle w:val="Title"/>"#));
        assert!(text.contains("Rust uses &lt;tests&gt; [1]."));
        assert!(text.contains("[1] Rust &amp; tests"));
    }
}
