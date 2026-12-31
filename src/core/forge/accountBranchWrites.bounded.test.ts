import { join } from "node:path";
import type { HostCapabilities } from "@core/host";
import { afterEach, expect, it, vi } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { clickKeptWrite } from "../../../tests/helpers/taskDelivery";
import { GithubGatewayService } from "../orchestrator/githubGateway";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import type { GithubWriteInput } from "./api";
import { startHomeForges } from "./homeForges";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Write = [method: GithubWriteInput["method"], rest: string, body?: Record<string, unknown>];

type Host = {
  kind: "github" | "gitlab" | "bitbucket";
  address: string;
  key: string;
  env: string;
  api: string;
  origin: string;
  lookalike: string;
  spellings: string[];
  unreadable: string;
  answersByPath: Record<string, unknown>;
  held: Write[];
  other: Write[];
  noBranch: Write[];
};

const SHA = "b".repeat(40);
const commit = { message: "docs: update", content: "IyBNZXRlcgo=" };

const GITLAB_PROJECT = { id: 41, path_with_namespace: "octo/tools/meter", default_branch: "trunk" };

const HOSTS: Record<string, Host> = {
  GitHub: {
    kind: "github",
    address: "github.example.com",
    key: "ghp_disposable_first_key_0001",
    env: "INFINITARY_GITHUB_ENTERPRISE_API_URL",
    api: "https://api.github.test",
    origin: "https://github.example.com/octo/meter.git",
    lookalike: "https://github.com/octo/meter.git",
    spellings: [
      "/repos/octo/meter",
      "repos/octo/meter",
      "/repos/Octo/Meter",
      "/repos/%6Fcto/meter",
    ],
    unreadable: "/repos/octo/locked",
    answersByPath: {
      "/user": { login: "octo", id: 1 },
      "/repos/octo/meter": { default_branch: "trunk" },
    },
    held: [
      ["PUT", "/pulls/12/merge", {}],
      ["PATCH", "", { default_branch: "draft" }],
      ["PUT", "/contents/README.md", { ...commit, branch: "trunk" }],
      ["PUT", "/contents/README.md", commit],
      ["PATCH", "/git/refs/heads/trunk", { sha: SHA }],
      ["DELETE", "/git/refs/heads/staging"],
      ["DELETE", "/git/refs/heads/hotfix"],
      ["POST", "/branches/draft/rename", { new_name: "trunk" }],
    ],
    other: [
      ["PUT", "/contents/README.md", { ...commit, branch: "draft" }],
      ["PATCH", "/git/refs/heads/draft", { sha: SHA }],
      ["DELETE", "/git/refs/heads/release"],
      ["POST", "/git/refs", { ref: "refs/heads/next", sha: SHA }],
      ["POST", "/branches/draft/rename", { new_name: "next" }],
    ],
    noBranch: [["POST", "/issues/1/comments", { body: "Thanks" }]],
  },
  GitLab: {
    kind: "gitlab",
    address: "gitlab.com",
    key: "glpat-disposable_first_key",
    env: "INFINITARY_GITLAB_API_URL",
    api: "https://api.gitlab.test/api/v4",
    origin: "https://gitlab.com/octo/tools/meter.git",
    lookalike: "https://gitlab.com/team/octo/tools/meter.git",
    spellings: ["/projects/octo%2Ftools%2Fmeter", "projects/octo%2ftools%2fmeter", "/projects/41"],
    unreadable: "/projects/octo%2Flocked",
    answersByPath: {
      "/user": { username: "octo", id: 1 },
      "/projects/octo/tools/meter": GITLAB_PROJECT,
      "/projects/41": GITLAB_PROJECT,
    },
    held: [
      ["PUT", "/merge_requests/3/merge", {}],
      ["DELETE", "/repository/branches/trunk"],
      ["DELETE", "/repository/branches/staging"],
      ["DELETE", "/repository/branches/hotfix"],
      ["POST", "/repository/commits", { branch: "trunk", commit_message: "x", actions: [] }],
      ["POST", "/repository/commits", { commit_message: "x", actions: [] }],
    ],
    other: [
      ["POST", "/repository/branches", { branch: "next", ref: "trunk" }],
      ["POST", "/repository/commits", { branch: "draft", commit_message: "x", actions: [] }],
      ["DELETE", "/repository/branches/draft"],
      ["DELETE", "/repository/branches/release"],
    ],
    noBranch: [["POST", "/issues/1/notes", { body: "Thanks" }]],
  },
  "Bitbucket Cloud": {
    kind: "bitbucket",
    address: "bitbucket.org",
    key: "ATATT3xFfGF0disposable_first-key=0A1B2C3D",
    env: "INFINITARY_BITBUCKET_API_URL",
    api: "https://api.bitbucket.test/2.0",
    origin: "https://bitbucket.org/octo/meter.git",
    lookalike: "https://github.com/octo/meter.git",
    spellings: [
      "/repositories/octo/meter",
      "repositories/octo/meter",
      "/repositories/%6Fcto/meter",
      "/repositories/%7B7c1e%7D/%7B9b2f%7D",
      "/repositories/octo/%7B9b2f%7D",
    ],
    unreadable: "/repositories/octo/locked",
    answersByPath: {
      "/user": { username: "octo", uuid: "{7c1e}" },
      "/repositories/octo/meter": { mainbranch: { name: "trunk" } },
      "/repositories/{7c1e}/{9b2f}": { mainbranch: { name: "trunk" } },
      "/repositories/octo/{9b2f}": { mainbranch: { name: "trunk" } },
    },
    held: [
      ["POST", "/pullrequests/3/merge", {}],
      ["PUT", "", { mainbranch: { name: "draft" } }],
      ["DELETE", "/refs/branches/trunk"],
      ["DELETE", "/refs/branches/staging"],
      ["DELETE", "/refs/branches/hotfix"],
      ["POST", "/src", { branch: "trunk", message: "x" }],
      ["POST", "/src", { message: "x" }],
    ],
    other: [
      ["POST", "/refs/branches", { name: "next", target: { hash: SHA } }],
      ["POST", "/src", { branch: "draft", message: "x" }],
      ["DELETE", "/refs/branches/draft"],
      ["DELETE", "/refs/branches/release"],
    ],
    noBranch: [["POST", "/issues/1/comments", { content: { raw: "Thanks" } }]],
  },
  "Bitbucket Data Center": {
    kind: "bitbucket",
    address: "bitbucket.example.com",
    key: "disposable-first-key",
    env: "INFINITARY_BITBUCKET_DATA_CENTER_URL",
    api: "https://bitbucket.example.test",
    origin: "https://bitbucket.example.com/scm/~octo/meter.git",
    lookalike: "https://bitbucket.example.com/scm/octo/meter.git",
    spellings: [
      "/rest/MODULE/latest/projects/~octo/repos/meter",
      "rest/MODULE/latest/projects/~OCTO/repos/Meter",
      "/rest/MODULE/latest/projects/%7Eocto/repos/meter",
      "/rest/MODULE/latest/users/octo/repos/meter",
    ],
    unreadable: "/rest/MODULE/latest/projects/OPS/repos/locked",
    answersByPath: {
      "/rest/api/latest/application-properties": { version: "8.19.4", displayName: "Bitbucket" },
      "/rest/api/latest/users": { values: [] },
      "/rest/api/latest/projects/~octo/repos/meter/default-branch": { displayId: "trunk" },
    },
    held: [
      ["POST", "api/pull-requests/3/merge", {}],
      ["PUT", "api", { defaultBranch: "draft" }],
      ["PUT", "api/default-branch", { id: "refs/heads/draft" }],
      ["DELETE", "branch-utils/branches", { name: "refs/heads/trunk" }],
      ["DELETE", "branch-utils/branches", { name: "refs/heads/staging" }],
      ["DELETE", "branch-utils/branches", { name: "refs/heads/hotfix" }],
      ["PUT", "api/browse/README.md", { branch: "trunk", message: "x" }],
      ["PUT", "api/browse/README.md", { message: "x" }],
    ],
    other: [
      ["POST", "api/branches", { name: "next", startPoint: "trunk" }],
      ["POST", "branch-utils/branches", { name: "next", startPoint: "trunk" }],
      ["PUT", "api/browse/README.md", { branch: "draft", message: "x" }],
      ["DELETE", "branch-utils/branches", { name: "refs/heads/release" }],
    ],
    noBranch: [["POST", "api/pull-requests/3/comments", { text: "Thanks" }]],
  },
};

type Home = Awaited<ReturnType<typeof home>>;
type Caller = (home: Home, host: string, input: GithubWriteInput) => Promise<string>;

const CALLERS: Record<string, Caller> = {
  "a task through the integration": ({ gateway }, host, input) =>
    gateway.write("task-1", input, { host }, true),
  "a task's kept write, clicked": async ({ gateway, tasks }, host, input) => {
    const kept = await gateway.write("task-1", input, { host });
    const ask = tasks.get("task-1")?.delivery?.writeAsks?.find((entry) => !entry.outcome);
    return ask ? JSON.stringify(await clickKeptWrite(gateway, tasks, "task-1", ask.id)) : kept;
  },
  "the first mate": ({ gateway }, host, input) => gateway.writeAsSeat(input, host),
  "a panel": ({ gateway }, host, input) => gateway.writeAsPanel("board", input, host),
};

async function home(host: Host) {
  vi.stubEnv(host.env, host.api);
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input).slice(host.api.length).split("?")[0] ?? "";
      if ((init?.method ?? "GET") !== "GET") {
        writes.push(`${init?.method} ${path}`);
        return Response.json({}, { status: 201 });
      }
      const answer = host.answersByPath[decodeURIComponent(path).toLowerCase()];
      const headers = { "X-AUSERNAME": "octo" };
      return Response.json(answer ?? {}, { status: answer ? 200 : 404, headers });
    }),
  );
  const ctx = setup(fakeCrewmate());
  const forges = startHomeForges({
    host: {
      app: { packaged: false, appDir: ctx.paths.fleetDir, resourcesDir: ctx.paths.fleetDir },
    } as unknown as Pick<HostCapabilities, "app">,
    paths: ctx.paths,
    repos: ctx.repos,
    push: () => {},
  });
  expect(await forges.signIns.signInWithKey(host)).toMatchObject({ ok: true });
  for (const [id, origin, workingBranch, into] of [
    ["repo-1", host.origin, "staging", "hotfix"],
    ["repo-2", host.lookalike, "draft", "release"],
  ] as const) {
    seedProject(ctx.db, { id, name: id, path: join(ctx.paths.fleetDir, id), origin, addedAt: 1 });
    ctx.repos.configure(id, { workingBranch });
    seedTask(ctx.tasks, {
      id: `${id}-into`,
      title: "Ship",
      status: "idle",
      repoId: id,
      shape: { into },
    });
  }
  seedTask(ctx.tasks, {
    id: "task-1",
    title: "Fix",
    status: "idle",
    repoId: "repo-1",
    branch: "fm/task-1",
    worktreeDir: ctx.paths.fleetDir,
  });
  const gateway = new GithubGatewayService({
    tasks: ctx.tasks,
    repos: ctx.repos,
    forgeFor: forges.forgeFor,
    accountForge: forges.accountForge,
    readChecks: async () => "",
    now: Date.now,
    sleep: async () => {},
  });
  return { gateway, tasks: ctx.tasks, writes };
}

function pathWithModule(repository: string, rest: string): string {
  if (!repository.includes("MODULE")) return `${repository}${rest}`;
  const [module = "", ...below] = rest.split("/");
  return [repository.replace("MODULE", module), ...below].join("/");
}

it.each(Object.entries(HOSTS))(
  "sends a connection's write on %s unless it merges or moves the named repository's default or working branch or one its open task goes into, or that branch cannot be read (issue 1746)",
  async (_name, host) => {
    const app = await home(host);
    const { writes } = app;
    const outcomes: string[] = [];
    const wanted: string[] = [];
    const check = async (repositories: string[], cases: Write[], outcome: "sent" | "held") => {
      for (const [caller, send] of Object.entries(CALLERS))
        for (const repository of repositories)
          for (const [method, rest, body] of cases) {
            writes.length = 0;
            const path = pathWithModule(repository, rest);
            const answer = await send(app, host.address, {
              method,
              path,
              reason: "The captain asked for it.",
              ...(body ? { body: JSON.stringify(body) } : {}),
            }).catch((caught: unknown) => String(caught));
            const refused = answer.includes("requires the merge card");
            const got =
              writes.length === 1 && !refused
                ? "sent"
                : writes.length === 0 && refused
                  ? "held"
                  : answer;
            const line = `${caller}: ${method} ${path} ${JSON.stringify(body)}`;
            outcomes.push(`${line}: ${got}`);
            wanted.push(`${line}: ${outcome}`);
          }
    };
    await check(host.spellings, host.held, "held");
    await check(host.spellings, [...host.other, ...host.noBranch], "sent");
    await check([host.unreadable], [...host.held, ...host.other], "held");
    await check([host.unreadable], host.noBranch, "sent");
    expect(outcomes).toEqual(wanted);
  },
);
