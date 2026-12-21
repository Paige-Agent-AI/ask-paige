import { useWorkspaceHistory } from "../workspaceNavigation";

export function WorkspaceHistoryButtons() {
  const history = useWorkspaceHistory();
  if (!history) return null;
  return (
    <div className="workspace-history-controls" role="group" aria-label="Workspace history">
      <button className="workspace-history-button" type="button" disabled={!history.canBack}
        aria-label="Go back" title="Go back" onClick={history.back}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M19 12H5m6 6-6-6 6-6" />
        </svg>
      </button>
      <button className="workspace-history-button" type="button" disabled={!history.canForward}
        aria-label="Go forward" title="Go forward" onClick={history.forward}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14m-6-6 6 6-6 6" />
        </svg>
      </button>
    </div>
  );
}
