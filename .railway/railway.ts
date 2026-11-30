import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

/**
 * logr on Railway — the Next.js app and the PocketBase it talks to, as two
 * services of one project.
 *
 * Both services build from this repository, so a push to the branch below is
 * what puts a new version live. Move the branch to "main" once the work on it
 * is merged.
 */
const REPO = "citizen-1618033/logr";
const BRANCH = "feat/task-management-kanban";

/**
 * The browser never talks to PocketBase directly, so the two services only
 * have to reach each other over Railway's private network. The private domain
 * is injected into POCKETBASE_URL below — no hostname to keep in step by hand.
 *
 *   railway config plan      # show what would change
 *   railway config apply     # make it so
 *
 * Secrets are not in this file. Set them once per environment in the
 * Railway dashboard; preserve() marks them as yours, so the CLI leaves them
 * alone instead of planning to delete them:
 *
 *   logr       APP_URL — the public origin, https://<domain>. Only needed
 *               for Google sign-in; without it the origin comes from the
 *               forwarded headers.
 *               ANTHROPIC_API_KEY, ATLASSIAN_CLIENT_ID, ATLASSIAN_CLIENT_SECRET
 *               — optional integrations.
 *   pocketbase  PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD — the superuser created
 *               when the database is still empty.
 */
export default defineRailway(() => {
  // The database lives on a volume: PocketBase writes it to /pb_data, and a
  // container's filesystem does not outlive the deployment. The size is
  // capped by the plan — 0.5 GB on Free and Trial, 5 GB on Hobby — and can
  // be raised later without downtime.
  const pocketbaseData = volume("pocketbase-data", { sizeMB: 500 });

  const pocketbase = service("pocketbase", {
    source: github(REPO, { branch: BRANCH }),
    build: {
      buildEnvironment: "V3",
      builder: "DOCKERFILE",
      dockerfilePath: "deploy/pocketbase/Dockerfile",
    },
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    // A volume cannot be shared by replicas, and a second PocketBase writing
    // to the same database would corrupt it.
    replicas: 1,
    volumeMounts: { "/pb_data": pocketbaseData },
    env: {
      // PocketBase serves on 8090 and Railway probes the port it is told
      // to, so the two have to agree instead of leaving the port to chance.
      PORT: "8090",
      PB_PORT: "8090",
      PB_ADMIN_EMAIL: preserve(),
      PB_ADMIN_PASSWORD: preserve(),
    },
  });

  const logr = service("logr", {
    source: github(REPO, { branch: BRANCH }),
    build: {
      buildEnvironment: "V3",
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
    },
    replicas: 1,
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    env: {
      // The standalone server binds $PORT, which Railway injects. It also
      // binds $HOSTNAME, which some runtimes set to the container id — a
      // name that does not resolve, so nothing can connect.
      HOSTNAME: "0.0.0.0",
      // Private network address of the PocketBase service above.
      POCKETBASE_URL: "http://${{pocketbase.RAILWAY_PRIVATE_DOMAIN}}:8090",
      APP_URL: preserve(),
      ANTHROPIC_API_KEY: preserve(),
      ATLASSIAN_CLIENT_ID: preserve(),
      ATLASSIAN_CLIENT_SECRET: preserve(),
    },
  });

  return project("logr", {
    variables: { managed: true },
    resources: [pocketbaseData, pocketbase, logr],
  });
});