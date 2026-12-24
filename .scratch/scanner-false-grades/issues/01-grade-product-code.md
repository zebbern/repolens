# Stop false alarms and test code from failing healthy repositories

Status: resolved

`sindresorhus/ky` got an F for security with 0/100. None of its 29 critical and warning security findings was a
vulnerability in ky. All six critical ones were in its tests.

## Acceptance criteria

1. `throws(` and other names that end in `ws` are not reported as a WebSocket server. `new WebSocket`,
   `WebSocketServer` and `app.ws(` still are.
2. The taint tracker does not report `exec()` on a value that is provably a regular expression, and still
   reports a receiver that is not. The template literal rule does not report `exec()` on a regular expression
   literal. The two line-based and file-based rules cannot follow variables, so they still can.
3. The health, security and quality grades cover product code only. They leave out tests at any depth,
   Markdown, and docs and example folders at the top of the repository or of a package.
4. Product code in folders with such names deeper in the source, such as `app/api/docs/` or
   `com/example/demo/`, is still graded.
5. The change to the grades removes no finding from the list or the totals. The summary and the exports say
   how many findings the grades leave out.
6. A scan without product code is graded on all of its files.
