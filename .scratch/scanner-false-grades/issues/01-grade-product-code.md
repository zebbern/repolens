# Stop false alarms and test code from failing healthy repositories

Status: resolved

`sindresorhus/ky` got an F for security with 0/100. None of its 29 critical and warning security findings was a
vulnerability in ky. All six critical ones were in its tests.

## Acceptance criteria

1. `throws(` and other names that end in `ws` are not reported as a WebSocket server. `new WebSocket`,
   `WebSocketServer` and `app.ws(` still are.
2. `exec()` on a value that is provably a regular expression is not reported as a system command. A receiver
   that is not provably one still is.
3. Test, docs and example folders are recognised at the top level of a repository as well as below it, and
   `tests/` counts as well as `test/`.
4. The health, security and quality grades ignore test, docs and example files, and Markdown such as a README. Their findings stay in the
   list and in the totals, and the summary says how many the grades leave out.
5. A repository that has only such files is still graded on them.
