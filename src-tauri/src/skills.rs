//! Bundled chat guidance. Skill selection supplies context to the existing
//! Ask runner and has no effect on tool access or approval.

pub(crate) const UI_DESIGN_STANDARD: &str = include_str!("../../docs/UI-DESIGN.md");

#[derive(serde::Deserialize)]
pub(crate) struct ComposerSkill {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) guidance: String,
    #[serde(default)]
    pub(crate) design: bool,
    pub(crate) source: Option<String>,
}

pub(crate) fn composer_skill(id: &str) -> Result<ComposerSkill, String> {
    serde_json::from_str::<Vec<ComposerSkill>>(include_str!("../../src/skills.json"))
        .map_err(|_| "Could not load the built-in skills.")?
        .into_iter().find(|skill| skill.id == id)
        .ok_or_else(|| "That skill is not available in Ask PAIGE.".into())
}

pub(crate) fn resolve(app: &tauri::AppHandle, id: &str) -> Result<ComposerSkill, String> {
    if id.starts_with("github-") {
        crate::github_skills::installed_skill(app, id)
    } else {
        composer_skill(id)
    }
}

pub(crate) fn skills_for_turn(
    selected: Option<ComposerSkill>, message: &str, visual_qa: bool,
) -> Result<Vec<(ComposerSkill, &'static str)>, String> {
    let explicit = selected;
    let selected_design = explicit.as_ref().is_some_and(|skill| skill.design);
    let mut skills: Vec<_> = explicit.into_iter().map(|skill| (skill, "manual")).collect();
    if !selected_design && let Some(id) = design_skill_for_request(message, visual_qa) {
        skills.push((composer_skill(id)?, "automatic"));
    }
    Ok(skills)
}

// Post-routing guidance only. Never used for eligibility, mode, tool selection
// or approval. Reuse the shipped catalog, never a similarly named remote skill.
pub(crate) fn assurance_for_work(
    message: &str, workflow: Option<crate::workflows::WorkflowTemplate>,
    engineering: bool, selected: Option<&str>,
) -> Result<Vec<ComposerSkill>, String> {
    use crate::workflows::WorkflowTemplate::*;
    if message.trim_start().starts_with('/') { return Ok(Vec::new()); }
    let words = message.split(|ch: char| !ch.is_alphanumeric())
        .filter(|part| !part.is_empty()).map(str::to_lowercase).collect::<Vec<_>>();
    let text = format!(" {} ", words.join(" "));
    let has = |phrases: &[&str]| phrases.iter().any(|p| text.contains(&format!(" {p} ")));
    // "Fix my workbook" calls for calculation and version checks. Keep software
    // assurance when the defect is in the software handling the output.
    let output = has(&["workbook", "spreadsheet", "financial model", "budget", "invoices",
        "invoice", "pdf", "word document", "document", "presentation", "slides", "report",
            "check the totals", "check totals", "verify totals", "verify the totals"])
        && has(&["create", "make", "prepare", "produce", "draft", "write", "export",
            "reopen", "revise", "correct", "update", "fix", "audit", "verify", "edit", "restore", "check", "reconcile"])
        && !has(&["renderer", "parser", "exporter", "generator", "compiler", "source code",
            "test failure", "stack trace", "regression", "crash", "debug", "bug", "codebase",
            "unit test", "code review", "pull request", "api endpoint"]);
    let change = engineering || matches!(workflow,Some(EngineeringV1 | VisualQaV1))
        || (!output && has(&["fix"]))
        || has(&["debug", "reproduce", "regression", "fails", "crash", "refactor",
            "implement", "run tests", "test failure", "broken", "build a website"]);
    let review = change || (!output && has(&["audit"])) || has(&["code review", "review the diff", "review this patch",
        "security", "permissions", "independent review", "access control", "privacy",
        "dependency review", "check dependencies", "inspect dependencies", "package lock json"]);
    let research = output || workflow == Some(ResearchV1) || has(&["research", "benchmark",
        "cite", "find evidence", "verify sources", "verify citations", "verify the citations", "primary sources", "compare", "fact check", "verify the source"]);
    [(change, "regression-testing"), (review, "code-review"), (research, "source-verification"),
        (output, "artifact-verification")]
        .into_iter().filter(|(apply,id)| *apply && selected != Some(*id))
        .map(|(_,id)| composer_skill(id)).collect()
}

fn design_skill_for_request(message: &str, visual_qa: bool) -> Option<&'static str> {
    if message.trim_start().starts_with('/') { return visual_qa.then_some("game-ui-ux"); }
    let words = message.split(|ch: char| !ch.is_alphanumeric())
        .filter(|part| !part.is_empty()).map(str::to_lowercase).collect::<Vec<_>>();
    let text = format!(" {} ", words.join(" "));
    let includes = |phrases: &[&str]| phrases.iter().any(|phrase| text.contains(&format!(" {phrase} ")));
    let interface = visual_qa || includes(&[
        "ui", "ux", "interface", "screen", "layout", "sidebar", "workbench", "composer", "dashboard",
        "popup", "popover", "modal", "dialog", "dropdown", "toast", "button", "menu", "settings",
        "keyboard focus", "window fit", "windows scaling", "design system", "typography", "website",
        "loading state", "empty state", "visual hierarchy", "reduced motion", "prefers reduced motion",
    ]);
    let journey = includes(&[
        "onboarding", "first run", "sign up flow", "signup flow", "checkout flow", "approval journey",
        "user journey", "navigation flow", "step by step flow", "backtracking",
    ]);
    let design_action = includes(&[
        "design", "redesign", "build", "create", "improve", "fix", "adjust", "refine", "polish", "rework",
        "review", "audit", "inspect", "critique", "evaluate", "prototype", "animate", "add", "change",
        "remove", "map", "plan", "simplify", "make", "tighten", "smooth",
    ]);
    if !visual_qa && (!design_action || !(interface || journey)) { return None; }

    if (interface || journey) && includes(&[
        "animate", "animation", "animations", "motion", "transition", "transitions", "easing",
        "microinteraction", "micro interaction",
    ]) {
        Some("animate")
    } else if journey {
        Some("level-design")
    } else {
        Some("game-ui-ux")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn work_assurance_composes_existing_skills_without_altering_chat_classification() {
        use crate::workflows::WorkflowTemplate::*;
        let ids = |msg: &str, flow, engineering, selected: Option<&str>| {
            assurance_for_work(msg,flow,engineering,selected).unwrap().into_iter()
                .map(|s|s.id).collect::<Vec<_>>()
        };
        assert_eq!(ids("The checkout fails on mobile",None,false,None),["regression-testing","code-review"]);
        assert_eq!(ids("Update this",None,true,None),["regression-testing","code-review"]);
        assert_eq!(ids("Check the permissions",None,false,None),["code-review"]);
        assert_eq!(ids("Prepare a supplier brief",Some(ResearchV1),false,None),["source-verification"]);
        assert_eq!(ids("Fix it and cite sources",Some(VisualQaV1),false,Some("code-review")),
            ["regression-testing","source-verification"]);
        for message in ["Hello", "Find the Saturday catering batch", "List the prefixes", "/linear audit"] {
            assert!(ids(message,None,false,None).is_empty());
        }
        assert!(skills_for_turn(None,"Fix a test failure",false).unwrap().is_empty());
    }

    #[test]
    fn verifies_business_outputs_without_misclassifying_corrections_as_code_review() {
        let ids = |request: &str, selected| assurance_for_work(request,None,false,selected)
            .unwrap().into_iter().map(|s|s.id).collect::<Vec<_>>();
        for request in ["Fix the totals in my workbook", "Audit the supplier invoices",
            "Revise my financial model", "Reopen the PDF and verify the amounts",
            "Update my slides", "Create a Word document", "Have the team check the workbook formulas",
            "Ask my team to check the totals", "Have the team reconcile invoices"] {
            assert_eq!(ids(request,None),["source-verification","artifact-verification"],"{request}");
        }
        assert_eq!(ids("Ask my team to find evidence",None),["source-verification"]);
        assert_eq!(ids("Fix the PDF renderer regression",None),["regression-testing","code-review"]);
        assert_eq!(ids("Fix the bug in the spreadsheet",None),["regression-testing","code-review"]);
        assert_eq!(ids("Run tests and create a PDF",None),
            ["regression-testing","code-review","source-verification","artifact-verification"]);
        assert_eq!(ids("Create a workbook",Some("artifact-verification")),["source-verification"]);
        assert_eq!(ids("Reopen the report",Some("source-verification")),["artifact-verification"]);
        for request in ["What is a PDF?", "Compare my options later please", "/web fix the workbook"] {
            assert!(!ids(request,None).iter().any(|id| id == "artifact-verification"));
        }
    }

    #[test]
    fn everyday_design_requests_apply_one_relevant_skill() {
        let cases = [
            ("Make the Settings screen easier to scan and improve keyboard focus.", "game-ui-ux"),
            ("Redesign our first-run onboarding so people can go back a step.", "level-design"),
            ("Animate the approval toast and account for reduced motion.", "animate"),
            ("Animate onboarding between steps.", "animate"),
            ("Create a responsive website for our team.", "game-ui-ux"),
        ];
        for (request, id) in cases {
            let skills = skills_for_turn(None, request, false).unwrap();
            assert_eq!(skills.len(), 1, "{request}");
            assert_eq!(skills[0].0.id, id);
            assert!(skills[0].0.design && skills[0].0.source.is_some());
            assert_eq!(skills[0].1, "automatic");
        }
        assert!(skills_for_turn(None, "Fix the database migration.", false).unwrap().is_empty());
        assert!(skills_for_turn(None, "Which screen is open?", false).unwrap().is_empty());
        assert!(skills_for_turn(None, "/linear ANT-147", false).unwrap().is_empty());
    }

    #[test]
    fn visual_qa_and_manual_selection_use_the_same_catalog() {
        let visual = skills_for_turn(None, "Look at this screenshot and propose a fix.", true).unwrap();
        assert_eq!(visual[0].0.id, "game-ui-ux");
        let visual_with_motion = skills_for_turn(Some(composer_skill("animate").unwrap()), "Look at this screenshot and propose a fix.", true).unwrap();
        assert_eq!(visual_with_motion.len(), 1);
        assert_eq!(visual_with_motion[0].0.id, "animate");
        assert_eq!(visual_with_motion[0].1, "manual");
        let explicit = skills_for_turn(Some(composer_skill("level-design").unwrap()), "Review this modal animation.", false).unwrap();
        assert_eq!(explicit.len(), 1);
        assert_eq!(explicit[0].0.id, "level-design");
        assert_eq!(explicit[0].1, "manual");
        let with_review = skills_for_turn(Some(composer_skill("code-review").unwrap()), "Review the Settings screen layout.", false).unwrap();
        assert_eq!(with_review.iter().filter(|(skill, _)| skill.design).count(), 1);
        assert!(composer_skill("../SKILL.md").is_err());
    }
}
