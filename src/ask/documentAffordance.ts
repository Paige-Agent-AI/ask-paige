/**
 * Render decisions for the answer-level document controls.
 *
 * Extracted 2026-12-29 under the Desktop Testing & Qualification Standard (L2: frontend component and
 * IPC integration). The owner's complaint was that the export affordance appeared under every reply,
 * implying a document existed when none did - and that decision previously lived inline in JSX, where
 * it could only be observed by launching the app. Over the WebView2 CDP channel that is currently
 * blocked, so the rule needs to be testable on its own terms.
 *
 * The function stays pure: it takes the evidence the app already computes and returns whether the
 * control renders. It decides nothing about authority, tools or spend.
 */

export interface DocumentAffordanceInput {
  /** An assistant message with a turn identity is required before any per-turn control renders. */
  isAssistant: boolean;
  turnId?: string | null;
  /** The reply text has been persisted for this turn. */
  replySaved: boolean;
  /** A committed document-producing tool outcome exists for this turn. */
  hasCommittedDocument: boolean;
  /** A real saved artifact can be previewed for this turn. */
  savedReport?: { path?: string; sha?: string } | null;
}

/**
 * The export and open controls render only when the turn actually carries a document. `savedReport`
 * without `hasCommittedDocument` is still enough, because the Review-file link already treats a saved
 * artifact as authoritative for this turn.
 */
export function showsDocumentCopy(input: DocumentAffordanceInput): boolean {
  if (!input.isAssistant || !input.turnId || !input.replySaved) return false;
  // An object with no path is not a document. Truthiness of a container is not evidence of content -
  // this was caught by the L2 unit test rather than by reading the code.
  return input.hasCommittedDocument === true || showsSavedReportLink({ savedReport: input.savedReport });
}

/** Whether the "Review <file>" link may render: it needs a real saved artifact, never an intent. */
export function showsSavedReportLink(input: { savedReport?: { path?: string; sha?: string } | null }): boolean {
  const report = input.savedReport;
  return Boolean(report && report.path && report.sha);
}
