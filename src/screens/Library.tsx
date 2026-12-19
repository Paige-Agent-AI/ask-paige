import { hostAdapter } from "../adapter";
import { BookIcon } from "../components/Icons";
import { Button } from "../components/Button";

/**
 * Library — the future home of saved drafts, documents and reusable artifacts.
 * Honest today: draft reviews live in Workbench → Versions; nothing is
 * fabricated here. Offers the one genuine, supported action.
 */
export function Library({ onOpenWorkbench }: { onOpenWorkbench: () => void }) {
  const hosted = !hostAdapter.isNative;
  return (
    <div className="library-empty">
      <span className="library-empty-mark" aria-hidden="true"><BookIcon width={22} height={22} /></span>
      <h2>Your library is being prepared</h2>
      <p>
        Saved drafts, documents and reusable artifacts will gather here. For now, open and review
        Markdown, text and standalone HTML drafts in the Workbench’s Versions tab — your work stays
        on this {hosted ? "workspace" : "computer"} until you choose to share it.
      </p>
      <Button variant="primary" onClick={onOpenWorkbench}>Open Workbench Versions</Button>
    </div>
  );
}