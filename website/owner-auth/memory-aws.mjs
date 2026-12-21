import { createHostedMemory, createMemoryAccountsExecutor } from "./memory-runtime.mjs";

// The pinned original reviewed service is supplied by the private artifact
// build. A disabled installation does not load it or access the database.
export async function loadHostedMemory({ env = process.env, acceptWithoutMemory } = {}) {
  if (env.ASK_MEMORY_ACCOUNT_GUARD !== "true") {
    if (env.ASK_HOSTED_MEMORY_ENABLED === "true") throw new Error("Ask Memory requires the account guard");
    return null;
  }
  const issuer = env.ASK_MEMORY_ISSUER;
  const cluster = env.CLOUD_DB_CLUSTER_ARN;
  const secretArn = env.ASK_MEMORY_DB_SECRET_ARN;
  const clusterOwner = /^arn:aws:rds:us-east-2:([0-9]{12}):cluster:[a-z0-9-]+$/.exec(cluster ?? "")?.[1];
  const secretOwner = /^arn:aws:secretsmanager:us-east-2:([0-9]{12}):secret:\S+$/.exec(secretArn ?? "")?.[1];
  if (!/^https:\/\/cognito-idp\.us-east-2\.amazonaws\.com\/us-east-2_[A-Za-z0-9]+$/.test(issuer ?? "") ||
      !clusterOwner || clusterOwner !== secretOwner ||
      env.ASK_MEMORY_DB_NAME !== "paige_enterprise_memory" ||
      env.CLOUD_DB_RUNTIME_SECRET_ARN === secretArn || env.CLOUD_ASK_DB_SECRET_ARN === secretArn ||
      (env.CLOUD_DB_NAME !== undefined && env.CLOUD_DB_NAME !== "paige_cloud") ||
      (env.COGNITO_USER_POOL !== undefined && !issuer.endsWith("/" + env.COGNITO_USER_POOL))) {
    throw new Error("Hosted Memory production target is incomplete");
  }
  const reviewed = await import("./paige-memory-review-service.mjs");
  return createHostedMemory({
    // The existing dedicated login can execute the reviewed Accounts ports.
    // Sign-in, registration, gateway and events keep their incumbent roles.
    execute: createMemoryAccountsExecutor({ resourceArn: cluster, secretArn, database: "paige_cloud" }),
    database: { resourceArn: cluster, secretArn, database: env.ASK_MEMORY_DB_NAME },
    reviewed, issuer, organization: env.ASK_SCOPE_ORG, acceptWithoutMemory,
  });
}
