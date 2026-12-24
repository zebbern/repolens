# Stop the false alarms that flask and zod get

Status: resolved

`pallets/flask` and `colinhacks/zod` both got an F for security with 0/100. Of the 6 critical findings that
counted, 2 describe what the code does: flask runs a local startup file and a local config file.

## Acceptance criteria

1. The DES and ECB rules do not match inside other words or hashes, such as `CODES`, `DESC` or a password hash.
2. A credential in a comment or docstring is not reported if its value is at most three plain words, such as
   `'development key'`. The same value in code is, and so is a value in a comment that looks real.
3. The Django view rule needs a Django or Django REST framework import, or a base class of that framework.
4. `exec` as a subcommand of a package runner is not a suspicious lifecycle script. `exec(` and the shell
   command `exec` still are.
5. A package of a workspace needs no lockfile of its own if the workspace root has one. The lockfile names
   include `bun.lock` and `npm-shrinkwrap.json`.
6. `target="_blank"` is not reported if the same tag has `rel` with `noopener` or `noreferrer` on another line.
7. `this.__proto__ = proto` in a class is not reported as prototype pollution. Other `__proto__` writes are.
8. An import of only `spawn`, `execFile` or `fork` is not reported, unless the file asks for a shell.
9. `eval()` and `Function()` that run only text written out on that line are a warning, not critical.
10. `new RegExp(name)` is not reported if `name` is a constant string of the same file and no parameter can hide it.
11. Next.js routes for a `.txt` or `.xml` file are not reported as API routes without authentication.
12. The new checks take time in proportion to the size of the file, in Chrome's and in Safari's engine.
