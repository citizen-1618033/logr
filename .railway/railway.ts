import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

/**
 * logr on Railway — the whole stack: the Next.js app and the PocketBase it
 * talks to, as two services of one project.
 *
 * Railway evaluates this file with the CLI:
 *
 *   npm install                       # the `railway` package is required
 *   railway login
 *   railway link                      # pick the project and environment
 *   railway config plan               # show what would change
 *   railway config apply              # make it so
 *
 * The app never talks to PocketBase from the browser, so the two only need
 * to reach each other over Railway's private network. The private domain is
 * injected into POCKETBASE_URL below — no hostname to keep in step by hand.
 *
 * Secrets are not in this file. Set them once per environment in the
 * Railway dashboard; `preserve()` marks them as yours, so the CLI leaves
 * them alone instead of planning to delete them:
 *
 *   app        APP_URL  — the public origin, https://<domain>. Only needed
 *                         for Google sign-in; without it the origin is taken
 *                         from the forwarded headers.
 *              ANTHROPIC_API_KEY, ATLASSIAN_CLIENT_ID, ATLASSIAN_CLIENT_SECRET
 *                         — optional integrations.
 *   pocketbase PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD — the superuser created on
 *                         the first boot of an empty database.
 */

const REPO = "citizen-1618033/logr";

/** The branch Railway builds. Move a merged branch to `main` to go live. */
const BRANCH = "feat/task-management-kanban";

export default defineRailway((ctx) => {
  const production = ctx.environment === "production";

  // PocketBase keeps its database in /pb_data, which needs a volume. The
  // size is capped by the plan — 0.5 GB on Free and Trial, 5 GB on Hobby —
  // and can be raised later without downtime.
  const pocketbaseData = volume("pocketbase-data", { sizeMB: 500 });

  const pocketbase = service("pocketbase", {
    source: github(REPO, { branch: BRANCH, rootDirectory: "." }),
    // The upstream image ships no schema; this one adds the migrations from
    // the repository. The build context is the repository root, so the COPY
    // below reaches pb_migrations.
    build: { builder: "DOCKERFILE", dockerfilePath: "deploy/pocketbase/Dockerfile" },
    start: "--migrationsDir=/pb_migrations",
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    // A volume cannot be shared by replicas, and a second PocketBase writing
    // to the same database would corrupt it.
    replicas: 1,
    volumeMounts: { "/pb_data": pocketbaseData },
    env: {
      // PocketBase serves on 8090 and Railway probes the port it is told to,
      // so the two have to agree instead of leaving the port to chance.
      PORT: "8090",
      PB_PORT: "8090",
      PB_ADMIN_EMAIL: preserve(),
      PB_ADMIN_PASSWORD: preserve(),
    },
  });

  const app = service("app", {
    source: github(REPO, { branch: BRANCH, rootDirectory: "." }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // The app keeps no state on the server — every request opens its own
    // PocketBase client and the session lives in the cookie — so it scales.
    replicas: production ? 2 : 1,
    env: {
      // The standalone server binds $PORT, which Railway injects. It also
      // binds $HOSTNAME, which some runtimes set to the container id
      // instead — a name that does not resolve, so nothing can connect.
      HOSTNAME: "0.0.0.0",
      // Private network address of the PocketBase service above.
      POCKETBASE_URL: "http://${{pocketbase.RAILWAY_PRIVATE_DOMAIN}}:8090",
      APP_URL: preserve(),
      ANTHROPIC_API_KEY: preserve(),
      ATLASSIAN_CLIENT_ID: preserve(),
      ATLASSIAN_CLIENT_SECRET: preserve(),
    },
  });

  return project("logr", { resources: [pocketbaseData, pocketbase, app] });
});
