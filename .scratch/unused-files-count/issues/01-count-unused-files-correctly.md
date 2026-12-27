# Count unused files correctly

Status: resolved

The overview of `colinhacks/zod` said that 620 of 636 files are never imported. For `sindresorhus/ky` it was all 108.
Both write their imports with the name of the compiled file (`./a.js` for `a.ts`), which was not matched to a file.

## Acceptance criteria

1. `./a.js`, `./a.jsx`, `./a.mjs` and `./a.cjs` find the TypeScript source if no file has the exact name. The chat tool
   that lists importers does the same.
2. `require('../')` finds an `index` file in the root folder. `export * as name from` counts as an import.
3. `@/…` is looked up in the package of the importing file first, then from the root of the repository.
4. An import that only names types connects two files, but does not make a circular dependency.
5. The list of unused files leaves out what is not found through imports: documents, languages whose imports are not
   resolved, tests, docs, examples, settings, type declarations, and files that Next.js, Python or Django load by name.
   "Dead Module" leaves out the files that are loaded by name. Every screen and report shows the same count.
