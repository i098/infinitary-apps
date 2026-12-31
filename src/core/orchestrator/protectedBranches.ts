import { forgeOf } from "@shared/forge";
import type { ApiProject } from "../forge/api";

type NamedRepo = {
  id?: string;
  origin?: string | null;
  workingBranch?: string | null;
  /** The registry's host, already resolved with the known hosts. */
  host?: { kind: string } | null;
};

/** An open task as the guard reads it: its project and the branch its work goes into. */
type IntoTask = { repoId: string | null; shape?: { into?: string } | null };

/**
 * Working branches of registered projects the route names, and the branches
 * their open tasks go into (docs/forge.md, "A task's own branch"), protected
 * as the default branch is.
 */
export function routeWorkingBranches(
  repos: { list(): readonly NamedRepo[] },
  path: string,
  tasks?: { listLive(): readonly IntoTask[] },
): () => Promise<readonly string[]> {
  return async () => {
    const named = repoNamedIn(path);
    const bitbucketId = named?.owner.startsWith("{") || named?.name.startsWith("{");
    const live = tasks?.listLive() ?? [];
    const names = repos.list().flatMap((repo) => {
      const into = live
        .filter((task) => repo.id !== undefined && task.repoId === repo.id)
        .map((task) => task.shape?.into?.trim())
        .filter((name): name is string => !!name);
      const branches = [repo.workingBranch?.trim(), ...into].filter(
        (name): name is string => !!name,
      );
      if (branches.length === 0) return [];
      const parsed = forgeOf(repo.origin);
      if (named && !bitbucketId) {
        if (!parsed.name || parsed.name.toLowerCase() !== named.name.toLowerCase()) return [];
        const owner = parsed.owner?.toLowerCase() ?? "";
        const askedOwner = named.owner.toLowerCase();
        const same = owner === askedOwner || owner.endsWith(`/${askedOwner}`);
        return same ? branches : [];
      }
      // A GitLab route can use the project ID, and a Bitbucket one UUIDs in
      // braces. That ID is not the origin path, and this guard does not read
      // the project, so every registered working branch on that kind of host
      // is protected on that write. The kind comes from the saved host:
      // forgeOf without the known hosts reads GitLab on a company's own
      // server as plain Git.
      const numbered = bitbucketId ? "bitbucket" : gitlabProjectNumber(path) && "gitlab";
      return repo.host?.kind === numbered ? branches : [];
    });
    return [...new Set(names)];
  };
}

/** GitLab's `/projects/123/...`, not Bitbucket Data Center's `/projects/{key}/repos/{slug}`. */
function gitlabProjectNumber(path: string): boolean {
  const parts = path.split("?")[0]?.split("/").filter(Boolean).map(decodePart) ?? [];
  const at = parts.findIndex((part) => part.toLowerCase() === "projects");
  const id = at >= 0 ? parts[at + 1] : undefined;
  return Boolean(id && /^\d+$/.test(id) && parts[at + 2]?.toLowerCase() !== "repos");
}

export function repoNamedIn(path: string): ApiProject | undefined {
  const parts = path.split("?")[0]?.split("/").filter(Boolean).map(decodePart) ?? [];
  const lead = parts[0]?.toLowerCase();
  if ((lead === "repos" || lead === "repositories") && parts[1] && parts[2])
    return { owner: parts[1], name: parts[2] };
  if (lead === "projects" && parts[1]?.includes("/")) {
    const slash = parts[1].lastIndexOf("/");
    return { owner: parts[1].slice(0, slash), name: parts[1].slice(slash + 1) };
  }
  const [, , , root, owner, repos, name] = parts;
  if (lead !== "rest" || repos !== "repos" || !owner || !name) return undefined;
  if (root === "projects") return { owner, name };
  if (root === "users") return { owner: `~${owner}`, name };
  return undefined;
}

function decodePart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
