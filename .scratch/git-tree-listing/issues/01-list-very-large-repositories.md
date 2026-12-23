# List very large repositories with one Git request

Status: ready-for-agent

GitHub's API truncates the file list of a very large repository. Reading the rest folder by folder
takes up to 32 requests and still leaves `elastic/kibana` incomplete.

Commit `653ca3b` solved this on a branch that was never merged. Port it to current master.

## Acceptance criteria

1. `GET /api/github/tree` lists `elastic/kibana` completely, with the same paths, modes, types and SHAs as `git ls-tree -r -t`.
2. A listing that GitHub truncated takes one extra request, also for `torvalds/linux`.
3. A repository that GitHub does not truncate makes no Git request.
4. When the Git listing fails, times out or is malformed, the tree is read folder by folder as before.
5. Sizes that the truncated listing knew are kept. Compare counts files of unknown size as average ones when it estimates lines.
6. The GitHub token goes only to `api.github.com` and `github.com`, and never appears in an error or a log.
7. The branch-aware cache and Compare behaviour that master gained after `653ca3b` still works.
