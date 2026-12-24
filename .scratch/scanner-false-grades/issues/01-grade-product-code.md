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
3. The health, security and quality grades cover product code only. They leave out files that are named
   like tests, Markdown and reStructuredText, and test, docs and example folders at the top of the repository or
   of a package, and the `src/test/<language>/` folders of Maven and Gradle. A file with an unclear role is graded.
4. Product code in folders with such names deeper in the source, such as `app/api/docs/`,
   `app/test/` or `com/example/demo/`, is still graded. So is a Django app, whatever its folder is called.
5. The change to the grades does not shorten the list. If a rule reaches its limit of 15 listed findings,
   product code comes first. The summary and the exports say
   how many findings the grades leave out.
6. A scan without product code, also one that could not load any, is graded on all of its files.
