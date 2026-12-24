# Show every commit in Git History

Status: resolved

"Load more" asked GitHub for the history of the last listed commit. That history leaves out commits on
parallel branches, so commits went missing without a sign: 9 of the next 30 for `kubernetes/kubernetes`.
File History stopped at 30 commits, and Insights did not say that it covers only the loaded commits.

## Acceptance criteria

1. "Load more" adds the next commits of GitHub's list for the ref, in its order. The timeline still groups them by author date.
2. A commit pushed between two loads neither repeats nor hides a commit.
3. "Load more" continues at the right page after the tab was closed and opened again.
4. File History can load all commits of a file. While there are more, its count says so ("30+ commits").
5. Going back from a commit's details keeps the file commits that were loaded.
6. File History never shows the commits of another file, also when loading fails.
7. Insights says how many commits it covers while there are more, and can load more.
