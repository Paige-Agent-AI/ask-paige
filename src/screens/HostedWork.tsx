import { useEffect, useRef, useState } from "react";
import { invoke } from "../adapter/core";
import { HostAdapterError, originalId } from "../adapter/web";
import { decodeHostedEngineeringWork, hostedAppPath, type HostedEngineeringArtifacts, type HostedEngineeringWork } from "../ask/hostedEngineeringWork";
import "./HostedWork.css";

type ReadState = { work: HostedEngineeringWork } | { error: string; signIn?: boolean } | null;
type WorkReadIdentity = Pick<HostedEngineeringWork, "operationId" | "workId" | "workVersion">;

const workStatusText: Record<HostedEngineeringWork["status"], string> = {
  claimed: "Work accepted. Waiting for the saved change and test results.",
  succeeded: "Work completed. Review the saved change and test results.",
  failed: "Tests failed. Review the saved output.",
};

function workReadError(error: unknown): ReadState {
  const status = error instanceof HostAdapterError ? error.httpStatus : undefined;
  if (status === 401) {
    return { error: "Sign in to Ask PAIGE, then return here to check this Work.", signIn: true };
  }
  if (status === 403 || status === 404) {
    return { error: "This Work is unavailable in your current session." };
  }
  return { error: "Couldn’t check this Work. Try checking again." };
}

export function HostedWork({ operationId }: { operationId: string }) {
  const valid = originalId.test(operationId);
  const [state, setState] = useState<ReadState>(null);
  const [check, setCheck] = useState(0);
  const [checking, setChecking] = useState(true);
  const lastRead = useRef<WorkReadIdentity | null>(null);
  useEffect(() => {
    if (!valid) return;
    let current = true;
    void invoke<unknown>("engineering_work_read", { operationId }).then((payload) => {
      if (!current) return;
      try {
        const work = decodeHostedEngineeringWork(payload, operationId);
        const previous = lastRead.current;
        if (previous?.operationId === operationId
          && (work.workId !== previous.workId || work.workVersion < previous.workVersion)) {
          throw new Error("The saved Work could not be verified.");
        }
        lastRead.current = { operationId, workId: work.workId, workVersion: work.workVersion };
        setState({ work });
      } catch (error) {
        setState({ error: error instanceof Error ? error.message : "The saved Work could not be verified." });
      }
    }, (error: unknown) => {
      if (current) setState(workReadError(error));
    }).finally(() => {
      if (current) setChecking(false);
    });
    return () => { current = false; };
  }, [check, operationId, valid]);

  function checkProgress() {
    if (checking) return;
    setChecking(true);
    setCheck((previous) => previous + 1);
  }

  const work = state && "work" in state ? state.work : null;
  const failure = !checking && state && "error" in state ? state : null;
  const progress = checking ? (check === 0 ? "Opening saved Work…" : "Checking saved Work…") :
    work ? workStatusText[work.status] : "";
  return (
    <main className="hosted-work" aria-labelledby="hosted-work-title">
      <a className="hosted-work-back" href={hostedAppPath(window.location.pathname)}>Back to conversation</a>
      <h1 id="hosted-work-title">Saved Work</h1>
      {!valid && <p role="alert">This Work link is invalid.</p>}
      {valid && <div className="hosted-work-progress">
        <div>
          <p role="status">{progress}</p>
          {failure && <p role="alert">{failure.error}</p>}
          {failure?.signIn &&
            <a href="/sign-in" target="_blank" rel="noreferrer">Sign in to Ask PAIGE (opens in a new tab)</a>}
        </div>
        <button type="button" aria-disabled={checking} onClick={checkProgress}>Check progress</button>
      </div>}
      {work && <>
        <dl className="hosted-work-facts">
          <div><dt>Work ID</dt><dd><code>{work.workId}</code></dd></div>
          <div><dt>Version and attempt</dt><dd>{work.workVersion} / {work.workAttempt}</dd></div>
        </dl>
        {work.status !== "claimed" &&
          <EngineeringEvidence result={work.result} evidence={work.evidence} outputTruncated={work.outputTruncated} />}
      </>}
    </main>
  );
}

function EngineeringEvidence({
  result, evidence, outputTruncated,
}: HostedEngineeringArtifacts & { outputTruncated: boolean }) {
  const outputStatus = outputTruncated ? "Output truncated." : result.test.complete ? "Output complete." : "Output incomplete.";
  return (
    <>
      <dl className="hosted-work-facts">
        <div><dt>Review ref</dt><dd><code>{result.reviewRef}</code></dd></div>
        <div><dt>Source base</dt><dd><code>{result.base}</code></dd></div>
        <div><dt>Tested tree</dt><dd><code>{result.tree}</code></dd></div>
        <div><dt>Runner receipt</dt><dd><code>{result.receiptId}</code></dd></div>
      </dl>
      <section className="hosted-work-section" aria-labelledby="saved-change-title">
        <h2 id="saved-change-title">Saved changes</h2>
        <ul>{result.changedPaths.map((path) => <li key={path}><code>{path}</code></li>)}</ul>
        <details>
          <summary>View diff</summary>
          <pre tabIndex={0} aria-label="Saved diff">{evidence.diff}</pre>
        </details>
      </section>
      <section className="hosted-work-section" aria-labelledby="saved-test-title">
        <h2 id="saved-test-title">Saved test run</h2>
        <p><code>{result.test.argv.join(" ")}</code></p>
        <p>Exit code {result.test.exitCode}. {outputStatus}</p>
        {evidence.stdout && <details>
          <summary>Standard output</summary>
          <pre tabIndex={0} aria-label="Saved standard output">{evidence.stdout}</pre>
        </details>}
        {evidence.stderr && <details>
          <summary>Standard error</summary>
          <pre tabIndex={0} aria-label="Saved standard error">{evidence.stderr}</pre>
        </details>}
      </section>
    </>
  );
}
