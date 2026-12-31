import { describe, expect, it } from "vitest";
import type { ApiRoute } from "../forge/api";
import { guardApiWrite, MERGE_WRITE_REFUSAL } from "../forge/apiWriteGuard";
import { routeWorkingBranches } from "./protectedBranches";

const GITHUB = { kind: "github", host: "github.com" } as const;
const GITLAB = { kind: "gitlab", host: "gitlab.com" } as const;
const COMPANY_GITLAB = { kind: "gitlab", host: "git.company.example" } as const;
const BITBUCKET = { kind: "bitbucket", host: "bitbucket.org" } as const;
const DATA_CENTER = { kind: "bitbucket", host: "bitbucket.example.com" } as const;

const route = (rest: string): ApiRoute => ({
  method: "DELETE",
  write: true,
  path: `/repos/examples/meter/${rest}`,
  rest,
  rerun: false,
  own: true,
});

// Every write, a task's, a seat's or a panel's, names a repository in its
// route, so the working branch it must protect is that registered project's.
describe("routeWorkingBranches", () => {
  it("protects the working branch of the project the route names, and not another project's", async () => {
    const protect = routeWorkingBranches(
      {
        list: () => [
          { origin: "https://github.com/examples/meter.git", workingBranch: "staging" },
          { origin: "https://github.com/examples/other.git", workingBranch: "release" },
        ],
      },
      GITHUB,
      "/repos/examples/meter/git/refs/heads/staging",
    );
    await expect(
      guardApiWrite(
        "github",
        route("git/refs/heads/staging"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).rejects.toMatchObject({ failure: "refused", message: MERGE_WRITE_REFUSAL });
    await expect(
      guardApiWrite(
        "github",
        route("git/refs/heads/release"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).resolves.toBeUndefined();
  });

  it("protects a registered GitLab working branch when the route uses the project ID", async () => {
    const protect = routeWorkingBranches(
      {
        list: () => [
          {
            origin: "https://git.company.example/examples/meter.git",
            host: { kind: "gitlab", name: "git.company.example" },
            workingBranch: "staging",
          },
          {
            origin: "https://github.com/examples/meter.git",
            host: { kind: "github", name: "github.com" },
            workingBranch: "release",
          },
        ],
      },
      COMPANY_GITLAB,
      "/projects/123/repository/branches/staging",
    );
    const numbered = (rest: string): ApiRoute => ({
      method: "DELETE",
      write: true,
      path: `/projects/123/${rest}`,
      rest,
      rerun: false,
      own: false,
    });
    await expect(
      guardApiWrite(
        "gitlab",
        numbered("repository/branches/staging"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).rejects.toMatchObject({ failure: "refused", message: MERGE_WRITE_REFUSAL });
    await expect(
      guardApiWrite(
        "gitlab",
        numbered("repository/branches/release"),
        undefined,
        () => Promise.resolve("main"),
        protect,
      ),
    ).resolves.toBeUndefined();
  });

  it.each([
    [BITBUCKET, "/repositories/%7B7c1e%7D/%7B9b2f%7D/src", ["staging"]],
    [BITBUCKET, "/repositories/octo/%7B9b2f%7D/src", ["staging"]],
    [BITBUCKET, "/repositories/octo/meter/src", ["staging"]],
    [DATA_CENTER, "/rest/api/latest/projects/~octo/repos/meter/browse", ["beta"]],
    [DATA_CENTER, "/rest/api/latest/users/octo/repos/meter/browse", ["beta"]],
    [DATA_CENTER, "/rest/api/latest/users/jane/repos/meter/browse", []],
  ])("reads the working branches a write on %o protects from %s", async (at, path, branches) => {
    const list = () => [
      {
        origin: "https://bitbucket.org/octo/meter.git",
        host: { kind: "bitbucket", name: "bitbucket.org" },
        workingBranch: "staging",
      },
      {
        origin: "https://bitbucket.example.com/scm/~octo/meter.git",
        host: { kind: "bitbucket", name: "bitbucket.example.com" },
        workingBranch: "beta",
      },
      {
        origin: "https://github.com/examples/meter.git",
        host: { kind: "github", name: "github.com" },
        workingBranch: "release",
      },
    ];
    await expect(routeWorkingBranches({ list }, at, path)()).resolves.toEqual(branches);
  });

  it.each([
    ["https://github.com/octo/meter.git", "github", "github.com", true],
    ["https://github.example.com/octo/meter.git", "github", "github.example.com", false],
    ["https://gitlab.com/octo/meter.git", "gitlab", "gitlab.com", false],
    ["ssh://git@ssh.github.com:443/octo/meter.git", "git", "ssh.github.com", true],
    ["ssh://git@ssh.github.com:443/team/meter.git", "git", "ssh.github.com", false],
  ])(
    "on a GitHub write to octo/meter, protects the branch of %s (%s): %s %s",
    async (origin, kind, name, held) => {
      const list = () => [{ origin, host: { kind, name }, workingBranch: "staging" }];
      await expect(
        routeWorkingBranches({ list }, GITHUB, "/repos/octo/meter/git/refs")(),
      ).resolves.toEqual(held ? ["staging"] : []);
    },
  );

  it.each([
    [
      GITLAB,
      "/projects/octo%2Fmeter/repository/branches",
      "https://gitlab.com/octo/meter.git",
      true,
    ],
    [
      GITLAB,
      "/projects/octo%2Fmeter/repository/branches",
      "https://gitlab.com/team/octo/meter.git",
      false,
    ],
    [
      DATA_CENTER,
      "/rest/api/latest/projects/OPS/repos/meter/branches",
      "https://bitbucket.example.com/scm/ops/meter.git",
      true,
    ],
    [
      DATA_CENTER,
      "/rest/api/latest/projects/OPS/repos/meter/branches",
      "ssh://git@bitbucket.example.com:7999/ops/meter.git",
      true,
    ],
    [
      DATA_CENTER,
      "/rest/api/latest/projects/SCM/repos/meter/branches",
      "https://bitbucket.example.com/scm/scm/meter.git",
      true,
    ],
    [
      DATA_CENTER,
      "/rest/api/latest/projects/SCM/repos/meter/branches",
      "ssh://git@bitbucket.example.com:7999/scm/meter.git",
      true,
    ],
    [
      DATA_CENTER,
      "/rest/api/latest/projects/SCM/repos/meter/branches",
      "https://bitbucket.example.com/scm/ops/meter.git",
      false,
    ],
  ])("on %o, a write to %s protects the branch of %s: %s", async (at, path, origin, held) => {
    const host = { kind: at.kind, name: at.host };
    const list = () => [{ origin, host, workingBranch: "staging" }];
    await expect(routeWorkingBranches({ list }, at, path)()).resolves.toEqual(
      held ? ["staging"] : [],
    );
  });
});
