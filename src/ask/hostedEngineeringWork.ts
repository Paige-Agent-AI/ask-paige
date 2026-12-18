import { originalId } from "../adapter/web";

type WorkIdentity = {
  operationId: string;
  workId: string;
  workVersion: number;
  workAttempt: number;
};

type WorkResult = WorkIdentity & {
  receiptId: string;
  base: string;
  reviewRef: string;
  tree: string;
  changedPaths: string[];
  diffDigest: string;
  test: {
    tree: string;
    argv: string[];
    exitCode: number;
    complete: boolean;
    timedOut: boolean;
    outputDigest: string;
  };
};

export type HostedEngineeringArtifacts = {
  result: WorkResult;
  evidence: { diff: string; stdout: string; stderr: string };
};

export type HostedEngineeringWork = WorkIdentity & (
  | { status: "claimed" }
  | ({ status: "succeeded" | "failed"; outputTruncated: boolean } & HostedEngineeringArtifacts)
);

const gitObject = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const truncationMarker = /^\.\.\. \[output truncated at [0-9]+ bytes\]\r?$/m;

export function hostedAppPath(pathname: string): "/" | "/app/" {
  return pathname === "/app" || pathname.startsWith("/app/") ? "/app/" : "/";
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0
    && value.every((item) => typeof item === "string" && item.length > 0);
}

export function workSelector(search: string): string | null {
  const values = new URLSearchParams(search).getAll("work");
  if (!values.length) return null;
  return values.length === 1 ? values[0] : "";
}

export function acceptsHostedWorkRead(previous: WorkIdentity | null, current: WorkIdentity): boolean {
  if (!previous || previous.operationId !== current.operationId) return true;
  return current.workId === previous.workId
    && current.workVersion >= previous.workVersion
    && (current.workVersion !== previous.workVersion || current.workAttempt === previous.workAttempt);
}

export function decodeHostedEngineeringWork(value: unknown, operationId: string): HostedEngineeringWork {
  const work = value as (WorkIdentity & {
    status: unknown; dispatchMarked?: boolean;
  } & Partial<HostedEngineeringArtifacts>) | null;
  const unavailable = () => new Error("The saved Work could not be verified.");
  if (!work || work.operationId !== operationId || !originalId.test(operationId)
    || typeof work.workId !== "string" || !originalId.test(work.workId)
    || !Number.isSafeInteger(work.workVersion) || work.workVersion < 1
    || !Number.isSafeInteger(work.workAttempt) || work.workAttempt < 1) throw unavailable();

  const { workId, workVersion, workAttempt, status } = work;
  const identity = { operationId, workId, workVersion, workAttempt };
  if (status === "claimed") return { ...identity, status };
  if (status !== "succeeded" && status !== "failed") throw unavailable();

  const { result, evidence } = work;
  const test = result?.test;
  if (!result || !evidence || !test || work.dispatchMarked !== true
    || result.operationId !== operationId || result.workId !== workId
    || result.workAttempt !== workAttempt || workVersion < 3 || result.workVersion !== workVersion - 1
    || typeof result.receiptId !== "string" || !result.receiptId
    || typeof result.reviewRef !== "string" || !result.reviewRef.startsWith("refs/heads/")
    || typeof result.base !== "string" || !gitObject.test(result.base)
    || typeof result.tree !== "string" || !gitObject.test(result.tree) || test.tree !== result.tree
    || !strings(result.changedPaths) || new Set(result.changedPaths).size !== result.changedPaths.length
    || typeof result.diffDigest !== "string" || !digest.test(result.diffDigest)
    || typeof evidence.diff !== "string" || typeof evidence.stdout !== "string" || typeof evidence.stderr !== "string"
    || !strings(test.argv) || !Number.isInteger(test.exitCode) || test.exitCode < 0 || test.exitCode > 255
    || typeof test.complete !== "boolean" || test.timedOut !== false
    || typeof test.outputDigest !== "string" || !digest.test(test.outputDigest)
    || (status === "succeeded" ? test.exitCode !== 0 || !test.complete : test.exitCode === 0)) throw unavailable();

  const outputTruncated = truncationMarker.test(evidence.stdout) || truncationMarker.test(evidence.stderr);
  if (status === "succeeded" && outputTruncated) {
    throw new Error("Truncated test output cannot verify a pass.");
  }
  return { ...identity, status, result, evidence, outputTruncated };
}
