# List very large repositories with one Git request

Status: resolved

GitHub's API truncates the file list of a very large repository. Reading the rest folder by folder
takes up to 32 requests and still leaves `elastic/kibana` incomplete.

Commit `653ca3b` solved this on a branch that was never merged. Port it to current master.

## Acceptance criteria

1. `GET /api/github/tree` lists `elastic/kibana` completely, with the same paths, modes, types and SHAs as `git ls-tree -r -t`.
2. A listing that GitHub truncated takes one extra request, also for `torvalds/linux`. While GitHub does not answer, that request is repeated up to three times.
3. A repository that GitHub does not truncate makes no Git request.
4. When the Git listing fails, times out or is malformed, the tree is read folder by folder as before.
5. Sizes that the truncated listing knew are kept. Compare counts files of unknown size as average ones when it estimates lines.
6. The GitHub token goes only to `api.github.com` and `github.com`, and never appears in an error or a log.
7. The branch-aware cache and Compare behaviour that master gained after `653ca3b` still works.
8. A crafted repository cannot run the server out of memory within the declared limits.
9. A partial tree that follows a failed Git listing is not cached by the CDN.

## Comments

- 8 and 9 were added after the review of the port. A 0.9 MB answer could end the server process.
