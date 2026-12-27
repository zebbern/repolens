# AGENTS.md — RepoLens

## PROJECT_IDENTITY

**RepoLens** is an AI-powered GitHub repository analysis tool built with Next.js. Users paste a GitHub URL (or navigate to `mgithub.com/owner/repo`) to instantly browse code, scan for issues, generate documentation, create architecture diagrams, and chat with AI about any codebase. Repository indexing and most analysis run locally against an in-browser code index. GitHub data is fetched through RepoLens proxy routes, and selected or pinned content plus local tool results can pass through the server to the selected AI provider; users bring their own API keys.

## TECH_STACK

| Category | Technology | Version |
| -------- | --------- | ------- |
| Framework | Next.js (App Router) | 16.3.2 |
| Language | TypeScript | ^5 |
| UI Library | React | ^19 |
| Styling | Tailwind CSS | ^4.2.2 |
| Component Library | shadcn/ui + Radix UI | Multiple primitives |
| AI SDK | Vercel AI SDK (`ai`) | ^6.0.158 |
| AI Providers | `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google` | ^3.x |
| Auth | NextAuth (next-auth) | 5.0.0-beta.32 |
| AST Parsing | `@babel/parser`, `@babel/traverse` | ^7.29.x |
| Diagrams | Mermaid.js | ^11.17.0 |
| Syntax Highlighting | Shiki | ^4.0.1 |
| Markdown | react-markdown | ^10.1.0 |
| Markdown plugins | remark-gfm, rehype-raw | ^4.0.1 / ^7.0.0 |
| Forms | react-hook-form + zod | ^7.72.1 / ^4.0 |
| Charts | Recharts | ^3.8.0 |
| Icons | lucide-react | ^1.8.0 |
| Archive Handling | fflate | ^0.8.2 |
| Package Manager | pnpm | — |
| Unit Testing | Vitest + Testing Library | ^4.1.4 |
| E2E Testing | Playwright | ^1.59.1 |
| Analytics | @vercel/analytics | ^2.0.1 |

## STRUCTURE

```text
repolens/                       # Next.js application root
├── app/                        # App Router pages and API routes
│   ├── layout.tsx              # Root layout (fonts, metadata, Providers wrapper)
│   ├── page.tsx                # Home page — chat sidebar + preview panel
│   ├── error.tsx               # Global error boundary
│   ├── not-found.tsx           # 404 page
│   ├── loading.tsx             # Global loading fallback
│   ├── globals.css             # CSS variables, Tailwind base, theme tokens
│   ├── [owner]/[repo]/page.tsx # Re-exports the home page
│   ├── compare/                # Repository comparison page
│   └── api/                    # API route handlers
│       ├── auth/               # NextAuth routes (GitHub OAuth)
│       ├── changelog/          # AI changelog generation endpoint
│       ├── chat/               # AI chat streaming endpoint
│       ├── deps/               # Dependency health endpoint
│       │   └── cve/            # CVE proxy for OSV API
│       ├── docs/               # AI documentation generation endpoint
│       ├── github/             # GitHub API proxy routes (repo, tree, file, blame, commits, commit/[sha], tags, branches, compare, pulls, pulls/[number], pulls/[number]/files, validate-token, zipball)
│       ├── inline-actions/     # Inline code action AI endpoint
│       ├── issues/             # Issues-related API routes
│       ├── skills/             # Skills discovery API endpoint
│       └── models/             # AI model listing endpoint
├── components/
│   ├── layout/                 # App shell — header, resizable split layout
│   ├── ui/                     # shadcn/ui primitives (button, dialog, card, etc.)
│   │   └── sonner.tsx          # Toaster wrapper (mounted in root layout; call toast() from sonner)
│   ├── icons/                  # Custom icons (GitHub mark; lucide-react 1.x has no brand icons)
│   ├── theme-toggle.tsx        # Theme switcher dropdown (rendered in header)
│   ├── theme-provider.tsx      # Unused next-themes wrapper (providers/index.tsx uses next-themes directly)
│   └── features/               # Feature-specific components
│       ├── auth/               # Login button, user menu
│       ├── changelog/          # AI changelog generator
│       │   ├── changelog-viewer.tsx # Main viewer with history sidebar
│       │   ├── new-changelog-view.tsx # Generation form with ref/quality selectors
│       │   └── changelog-helpers.tsx # Shared sub-components
│       ├── chat/               # Chat sidebar, message display, input, model selector
│       ├── code/               # Code browser, file tree, syntax viewer
│       ├── command-palette/    # Global command palette (mounted in providers/index.tsx)
│       ├── compare/            # Side-by-side repo comparison UI
│       │   └── similarity-section.tsx # Similarity/clone detection UI section
│       ├── deps/               # Dependency health dashboard
│       │   ├── deps-panel.tsx      # Main deps container
│       │   ├── deps-summary.tsx    # Overall health summary
│       │   ├── deps-table.tsx      # Sortable package table
│       │   ├── deps-detail-drawer.tsx # Package detail drawer
│       │   ├── health-badge.tsx    # A-F health grade badge
│       │   └── download-sparkline.tsx # Download trend sparkline chart
│       ├── diagrams/           # Mermaid diagram viewer/generator
│       ├── docs/               # Documentation viewer
│       ├── export/             # Export menu (markdown, JSON, clipboard, URL)
│       ├── files/              # File explorer, search, outline
│       ├── git-history/        # Git history and blame explorer
│       │   ├── git-history-panel.tsx # Main container with view switching
│       │   ├── blame-view.tsx      # Line-by-line blame with age heatmap
│       │   ├── commit-timeline.tsx # Commit list grouped by date
│       │   ├── load-more-commits.tsx # "Load more" footer of the commit lists
│       │   ├── file-history-list.tsx # File-specific commit history
│       │   ├── commit-detail-view.tsx # Commit detail with unified diffs
│       │   ├── git-history-helpers.tsx # AuthorAvatar, CommitRow, DiffStats
│       │   ├── insights-view.tsx    # Insights container/orchestrator
│       │   ├── insights-pulse-cards.tsx # Summary metric cards
│       │   ├── insights-hours-chart.tsx # Estimated hours over time chart
│       │   ├── insights-punchcard.tsx # Day × hour activity heatmap
│       │   └── insights-author-chart.tsx # Per-author contribution breakdown
│       ├── issues/             # Issue scanner results display
│       ├── landing/            # Landing page hero/CTA
│       ├── loading/            # Loading skeletons and progress indicators
│       ├── pr-review/          # Pull request review panel (PR selector, file navigator, diff viewer)
│       ├── preview/            # Main preview panel (tab-based content area)
│       ├── repo/               # Repository info display
│       ├── settings/           # Settings modal (API keys, preferences)
│       └── tours/              # Code tour list, generation dialog, playback
├── providers/                  # React Context providers
│   ├── index.tsx               # Composed provider tree (see ARCHITECTURE)
│   ├── api-keys-provider.tsx   # API key storage/validation (localStorage)
│   ├── repository-provider.tsx # Repo fetching, file indexing, code index state
│   ├── tours-provider.tsx      # Tour CRUD and playback state
│   ├── docs-provider.tsx       # Documentation generation state
│   ├── changelog-provider.tsx  # Changelog generation state (split contexts)
│   ├── app-provider.tsx        # Global UI state (selected file, preview URL, sidebar width, chat collapse/focus)
│   ├── comparison-provider.tsx # Comparison feature state
│   ├── pr-review-provider.tsx  # PR review state (mounted in preview-panel.tsx)
│   └── github-token-provider.tsx # GitHub token management for authenticated API access
├── lib/                        # Core business logic (non-UI)
│   ├── utils.ts                # cn() helper (clsx + tailwind-merge)
│   ├── ai/                     # AI integration
│   │   ├── providers.ts        # AI model factory (OpenAI, Anthropic, Google, OpenRouter)
│   │   ├── tool-definitions.ts # Vercel AI SDK tool declarations (no execute — client-side)
│   │   ├── tool-schemas.ts     # Zod schemas for tool inputs
│   │   ├── client-tool-executor.ts  # Client-side tool execution against CodeIndex
│   │   ├── tool-call-handler.ts # Bridges useChat tool calls to executeToolLocally
│   │   ├── structural-index.ts # Structural summary builder for AI context
│   │   ├── context-compactor.ts # Context window management
│   │   ├── agent-transport.ts  # Chat transport: compacts before sending, waits out 429 responses
│   │   ├── request-compactor.ts # Trims old tool results to the model and request-size budget
│   │   ├── model-lookup.ts     # Model ID matching for the context-window and price tables
│   │   ├── token-cost.ts       # Approximate per-model token pricing
│   │   ├── message-usage.ts    # Token usage per model call: reported by the chat route, added up in the chat
│   │   ├── image-attachment.ts # Shrinks and converts chat images to fit the request limits
│   │   ├── tour-schemas.ts     # Zod schemas for tour creation tool
│   │   ├── agent/              # ToolLoopAgent AI system
│   │   │   ├── agent.ts        # ToolLoopAgent singleton with all tools
│   │   │   ├── agent-tools.ts  # agentTools (codeTools + discoverSkills/loadSkill) and AgentToolName
│   │   │   ├── route-tools.ts  # AGENT_ROUTE_TOOLS for validating replayed UI tool parts
│   │   │   ├── prompt-context.ts # Untrusted repository/commit context messages
│   │   │   ├── options.ts      # callOptionsSchema (discriminated union for chat/docs/changelog)
│   │   │   ├── prepare-call.ts # Mode-based model, prompt, and stop conditions
│   │   │   ├── prepare-step.ts # Per-step pruneMessages + progressive tool disclosure
│   │   │   ├── middleware.ts   # Logging middleware wrapper
│   │   │   └── prompts/        # Composable system prompt builders
│   │   │       ├── shared.ts   # Shared sections (Mermaid rules, self-verification, untrusted-data policy, structural-index guidance, skill discovery)
│   │   │       ├── chat.ts     # Chat mode system prompt
│   │   │       ├── docs.ts     # Documentation mode system prompt
│   │   │       └── changelog.ts# Changelog mode system prompt
│   │   └── skills/             # AI skills system
│   │       ├── types.ts        # SkillDefinition, SkillSummary, StandardReference types
│   │       ├── registry.ts     # SkillRegistry with lazy loading and freshness metadata
│   │       ├── skill-tools.ts  # discoverSkills and loadSkill server-executed tools
│   │       ├── index.ts        # Barrel exports
│   │       └── definitions/    # Skill definition .md files with YAML frontmatter
│   ├── api/                    # API utilities
│   │   ├── ai-request.ts       # Bounded AI request body reading + UI message validation
│   │   ├── ai-request-limits.ts # AI request size limits shared by routes and browser
│   │   ├── agent-request.ts    # Agent turn admission: rate limits, replayed tool results
│   │   ├── error.ts            # Standardized API error responses
│   │   ├── github-cache.ts     # Cache headers for GitHub proxy responses
│   │   ├── json-body.ts        # Bounded JSON body helpers
│   │   └── rate-limit.ts       # Rate limiting for API routes
│   ├── api-keys/               # Provider/model constants, key storage, model fetching
│   ├── auth/                   # NextAuth config (GitHub OAuth provider)
│   ├── cache/                  # Caching infrastructure
│   │   ├── repo-cache.ts       # IndexedDB repo caching (v2, includes tours store)
│   │   ├── tour-cache.ts       # IndexedDB tour CRUD operations
│   │   ├── cache-mutation-lock.ts # Cache mutation lock (Web Locks, local mutex fallback)
│   │   └── memory-cache.ts     # In-memory FIFO cache with TTL and SWR
│   ├── changelog/              # Changelog generation
│   │   ├── types.ts            # Changelog types and presets
│   │   ├── preset-config.ts    # CHANGELOG_PRESETS
│   │   ├── prompt-builder.ts   # AI prompt construction
│   │   └── index.ts            # Barrel exports
│   ├── code/                   # Code analysis engine
│   │   ├── code-index.ts       # In-memory file index (search, symbol lookup) + async content access helpers
│   │   ├── content-store.ts    # ContentStore abstraction (InMemory + IDB + Lazy)
│   │   ├── fetch-queue.ts      # Priority-based fetch queue for lazy content loading
│   │   ├── import-parser.ts    # Dependency graph analysis
│   │   ├── issue-scanner.ts    # Tree-shakable re-export facade for scanner/ (orchestration is in scanner/scanner.ts)
│   │   ├── search.worker.ts    # Content search Web Worker
│   │   ├── search-worker-client.ts # searchInWorker() client for the search worker
│   │   ├── search-path-filter.ts # Include-path rules evaluated in the search worker
│   │   ├── fuzzy-match.ts      # Fuzzy file path matching
│   │   ├── rename-files.ts     # Session-local file rename helpers
│   │   ├── cve-proxy-client.ts # OSV lookups via the same-origin CVE proxy route
│   │   ├── language-colors.ts  # Extension → language color map
│   │   ├── open-indexed-db.ts  # Cancellable IndexedDB open helper
│   │   ├── yield.ts            # yieldToEventLoop() for sliced main-thread loops
│   │   ├── parser/             # Language-specific AST parsers
│   │   └── scanner/            # Security/quality scanner (regex, composite, and tree-sitter rules)
│   │       ├── scanner.ts            # Main scanner entry (assembles RULES, orchestrates scans)
│   │       ├── scanner.worker.ts     # Web Worker entry for async scans
│   │       ├── scanner-client.ts     # Dispatches scans to the worker (in-thread fallback)
│   │       ├── serialization.ts      # Worker-boundary serialization helpers
│   │       ├── rules-security.ts     # Security vulnerability rules
│   │       ├── rules-security-lang.ts # Language-specific security rules
│   │       ├── rules-quality.ts      # Code quality rules
│   │       ├── rules-framework.ts    # Framework-specific rules
│   │       ├── rules-composite.ts    # File-level composite rules (co-occurring patterns)
│   │       ├── rules-tree-sitter.ts  # Tree-sitter query rules (non-JS/TS languages)
│   │       ├── tree-sitter-scanner.ts # Runs tree-sitter query rules
│   │       ├── known-problems.ts     # Drops tree-sitter findings that a pattern rule already reported
│   │       ├── ast-analyzer.ts       # AST-based analysis
│   │       ├── ast-parser.ts         # AST parsing and caching
│   │       ├── ast-analysis.ts       # Babel traversal issue detection
│   │       ├── taint-tracker.ts      # Taint tracking for data flow
│   │       ├── cve-lookup.ts         # CVE database matching
│   │       ├── compliance-matrix.ts  # OWASP/CWE compliance mapping
│   │       ├── structural-scanner.ts # Structural code analysis (circular deps, coupling)
│   │       ├── supply-chain-scanner.ts # Dependency/supply chain analysis
│   │       ├── entropy.ts            # Shannon entropy for secret detection
│   │       ├── context-classifier.ts # Line context classification for FP reduction
│   │       ├── risk-scorer.ts        # CVSS-based risk scoring
│   │       ├── graded-files.ts       # Chooses the files that count towards the grades
│   │       ├── safe-matches.ts       # Recognises harmless code that a rule's pattern matches
│   │       ├── workspaces.ts         # Finds monorepo packages that the root lockfile covers
│   │       ├── fix-generator.ts      # Code fix suggestion generation
│   │       ├── ai-validator.ts       # LLM-based finding validation
│   │       ├── constants.ts          # Shared constants (file filters, thresholds)
│   │       ├── types.ts              # Scanner type definitions
│   │       └── index.ts              # Barrel exports
│   ├── compare/                # Repository comparison logic
│   │   ├── dependency-utils.ts # Shared/unique dependency comparison across repos
│   │   └── similarity-utils.ts # Multi-signal repo similarity/clone detection scoring
│   ├── deps/                   # Dependency health scoring
│   │   ├── types.ts            # Dependency health types
│   │   ├── constants.ts        # Dependency API batch/rate limits
│   │   ├── health-scorer.ts    # Health scoring algorithm
│   │   ├── version-checker.ts  # Semver version comparison
│   │   ├── npm-client.ts       # npm registry API client
│   │   └── index.ts            # Barrel exports
│   ├── diagrams/               # Mermaid diagram generation
│   ├── docs/                   # Documentation presets (DOC_PRESETS) and prompt builder
│   ├── export/                 # Export formats (markdown, JSON, clipboard, URL)
│   ├── git-history/            # Git history processing
│   │   ├── types.ts            # Internal blame/commit types
│   │   ├── blame-utils.ts      # Blame range expansion/stats
│   │   ├── commit-utils.ts     # Commit grouping/stats
│   │   ├── diff-utils.ts       # Unified diff parsing
│   │   ├── hours-estimation.ts # Session-based coding hours estimation algorithm
│   │   └── index.ts            # Barrel exports
│   ├── github/                 # GitHub API client
│   │   ├── client.ts           # Authenticated GitHub API wrapper + cached proxy functions
│   │   ├── fetcher.ts          # Repo metadata, tree, file, blame, commit detail fetching
│   │   ├── graphql.ts          # GitHub GraphQL API utility
│   │   ├── indexing-pipeline.ts # Zipball download → CodeIndex build, per-file fetch fallback, caching
│   │   ├── tree-resolver.ts    # resolveRepoTree(): bounded repo tree resolution
│   │   ├── git-tree.ts         # fetchGitTree(): whole tree of a very large repo in one Git request (server only)
│   │   ├── linked-tree.ts      # Branch, tag or commit of a GitHub link; getRepoRef()
│   │   ├── request-signal.ts   # fetchGitHub() with caller cancellation and timeout
│   │   ├── fetch-utils.ts      # Concurrency-limited parallel task executor
│   │   ├── validation.ts       # Shared GITHUB_NAME_RE constant
│   │   ├── parser.ts           # GitHub URL parsing
│   │   ├── index.ts            # Barrel exports
│   │   └── zipball.ts          # Streaming zipball extraction (fflate Unzip API) + indexability helpers (isFileIndexable, isProbablyBinaryContent, MAX_FILE_SIZE)
│   ├── github-token/           # GitHub token localStorage helpers
│   ├── repository/             # Repository state types, indexing progress, coverage helpers
│   ├── stubs/                  # Empty browser stubs for Node built-ins (turbopack resolveAlias)
│   ├── lazy-recharts.ts        # Lazy Recharts loader
│   └── parsers/                # tree-sitter.ts (web-tree-sitter AST, main thread + worker)
├── hooks/                      # Custom React hooks
│   ├── use-changelog-engine.ts # Changelog generation lifecycle
│   ├── use-docs-engine.ts      # Documentation generation hook
│   ├── use-git-history.ts      # Git history state management
│   ├── use-mobile.ts           # Mobile breakpoint detection
│   ├── use-skills.ts           # Skills discovery and caching hook
│   └── use-batch-operations.ts # Batch operation utilities
├── types/                      # Shared TypeScript type definitions
│   ├── types.ts                # Core app types (AI providers, API keys, etc.)
│   ├── repository.ts           # Repository-related types (FileNode, GitHubRepo)
│   ├── comparison.ts           # Comparison feature types (includes SimilarityResult, SimilaritySignals, SimilarityLabel, treeItems)
│   ├── pr-review.ts            # Pull request metadata, file, and comment types
│   ├── tours.ts                # Tour and stop types
│   └── git-history.ts          # Blame and commit detail types
├── config/
│   └── constants.ts            # Layout and UI constants
├── test/
│   └── setup.ts                # Vitest global setup
├── e2e/
│   ├── fixtures/               # Mocked GitHub repository routes for deterministic tests
│   ├── trustworthy-analysis.spec.ts # Deterministic desktop and mobile flows
│   └── live.spec.ts            # Opt-in live GitHub flows
├── proxy.ts                    # URL rewriting (owner/repo → /?repo=...) + security headers
├── next.config.mjs             # Next.js config (CSP, image optimization, package imports)
├── tsconfig.json                # TypeScript config (strict, path alias @/*)
├── vitest.config.ts             # Vitest config (jsdom, path alias, coverage)
└── playwright.config.ts         # Desktop, mobile, and live projects (default port 3100)
```

## CONVENTIONS

### File Organization

- **Feature-based grouping**: UI components live in `components/features/<feature>/`, business logic in `lib/<domain>/`.
- **Barrel exports**: Scanner and export modules use `index.ts` barrel files.
- **Co-located tests**: Test files sit next to their source (`*.test.ts`, `*.test.tsx`), except E2E tests in `e2e/`.
- **`__tests__/` folders**: Used for larger test suites within a module (e.g., `lib/code/scanner/__tests__/`).

### Naming

- **Files**: kebab-case everywhere (`chat-sidebar.tsx`, `code-index.ts`).
- **Components**: PascalCase exports (`ChatSidebar`, `PreviewPanel`).
- **Utilities/lib**: camelCase function exports (`code-index.ts → createEmptyIndex()`).
- **Types**: PascalCase interfaces and types (`FileNode`, `GitHubRepo`, `CodeIndex`).
- **Constants**: UPPER_SNAKE_CASE (`SIDEBAR_CONFIG`, `DB_NAME`, `MAX_REPOS`).
- **CSS variables**: kebab-case with semantic names (`--text-primary`, `--interactive-hover`).

### Imports

- Path alias: `@/*` maps to the project root (`@/components/ui/button`, `@/lib/ai/providers`).
- Group order: React/Next.js → external packages → `@/` internal imports → relative imports.
- Prefer named imports over default imports (except for page/layout components).

### Component Patterns

- All page-level and interactive components use the `"use client"` directive.
- UI primitives (`components/ui/`) follow the shadcn/ui pattern: `cn()` for class merging, `cva()` for variants, `Slot` for composition.
- Feature components receive data via context providers, not prop drilling.
- Icons come from `lucide-react` exclusively.

### Styling

- Tailwind utility classes with the `cn()` helper for conditional merging.
- Semantic color tokens defined as CSS custom properties in `app/globals.css` and mapped to Tailwind colors as `--color-<name>: hsl(var(--<name>))` in its Tailwind v4 `@theme` block (there is no `tailwind.config` file).
- Dark mode via `class` strategy (controlled by `next-themes`).
- No CSS modules or styled-components.

## ARCHITECTURE_DECISIONS

### Client-Side Tool Execution

AI tools (file reading, search, symbol lookup, issue scanning, diagram generation) are defined without `execute` functions in the Vercel AI SDK. The server streams tool call requests, and the client executes them locally against the in-memory `CodeIndex`. This avoids server-side repository indexing. Selected or pinned repository content and local tool results can still pass through the RepoLens server to the selected AI provider.

### ToolLoopAgent Architecture

AI routes (chat, docs, changelog) use a single `ToolLoopAgent` instance from `lib/ai/agent/agent.ts`. The agent handles:
- **Mode dispatch** via `prepareCall`: Selects model, system prompt, and stop conditions based on the `callOptionsSchema` discriminated union (chat/docs/changelog modes).
- **Per-step processing** via `prepareStep`: Applies `pruneMessages` for context window management and progressive tool disclosure (skills tools unlocked only after `loadSkill` results detected).
- **Composable prompts**: System prompts are built in `lib/ai/agent/prompts/` from shared sections in `shared.ts` (Mermaid rules, self-verification, untrusted-data policy, structural-index guidance, skill discovery) plus a role and instructions defined per mode, doc type, or changelog preset in `chat.ts`, `docs.ts`, and `changelog.ts`.
- **Tool repair**: Stateless `experimental_repairToolCall` for malformed tool invocations.
- **Browser tool loop**: Local tools run in the browser, so every tool call sends one more request with the whole conversation. `lib/ai/agent-transport.ts` compacts old tool results to `AI_REQUEST_LIMITS` before sending. `lib/api/agent-request.ts` rebuilds replayed skill results from the server's registry and never trusts the browser's copy.
- **Model limits**: Context windows come from the provider's model list (`contextWindow` in the request) or the table in `lib/ai/providers.ts`. Prices are in `lib/ai/token-cost.ts`; an unknown model shows no price. Update both tables when models change.
- **Logging middleware**: Wraps the model with logging via `wrapLanguageModel`.

Routes use `createAgentUIStreamResponse` to stream agent responses; handlers mainly validate the request body and UI messages, apply rate limiting, and delegate to `repoLensAgent`.

### Skills System

The skills system provides specialized analysis methodologies that the AI can load on-demand:
- **Skill definitions** stored as markdown files with YAML frontmatter in `lib/ai/skills/definitions/` (the full ID list is `KNOWN_SKILL_IDS` in `lib/ai/skills/__tests__/registry.test.ts`).
- **SkillRegistry**: Lazy-loads and caches skill definitions. Validates frontmatter via Zod schema. Enforces filename-to-ID consistency.
- **Server-executed tools**: `discoverSkills` lists available skills; `loadSkill` returns full instructions wrapped in `<skill-instructions>` provenance tags.
- **Freshness metadata**: Each skill has `lastReviewed` date, `reviewCycleDays`, and optional `standardsReferenced` with pinned versions. `loadSkill` injects temporal context (current date, review date, staleness warning).
- **UI**: `SkillSelector` component (Popover + Command) lets users pre-select skills. Active skills are sent with chat requests.

### Rate Limiting

All AI API routes apply rate limiting via `lib/api/rate-limit.ts` using `applyRateLimit()`. Agent routes (chat, docs, changelog) use two limits from `lib/api/agent-request.ts`: `AGENT_TURN_LIMIT` for new turns and the higher `AGENT_REQUEST_LIMIT` for all requests, because each tool call is a request. The tree, tags and branches routes are charged their worst-case GitHub cost and refund the unused part with `refundRateLimit()`. Error responses use the standardized `apiError()` helper from `lib/api/error.ts`.

### BYOK (Bring Your Own Key)

Users provide their own API keys for AI providers (OpenAI, Anthropic, Google, OpenRouter). Keys are stored in `localStorage` via `APIKeysProvider` and sent per-request to the API routes. No server-side key management.

### Provider Nesting Order

```text
SessionProvider → ThemeProvider → APIKeysProvider → GitHubTokenProvider → RepositoryProvider → ToursProvider → DocsProvider → ChangelogProvider → AppProvider
```

Each provider has a clear dependency chain. `RepositoryProvider` depends on no AI state; `ToursProvider` depends on repository context for file lookups; `DocsProvider` and `ChangelogProvider` depend on repository context; `AppProvider` provides global UI state. `ComparisonProvider` is used locally on the `/compare` page, not in the global tree.

### Repository Loading Pipeline

1. Parse GitHub URL → fetch metadata → fetch tree via API or zipball download (zipball for repos under 250 MB)
2. Extract files → build `CodeIndex` (in-memory search index) → cache in IndexedDB
3. On repeat visits, compare tree SHA to serve from cache (LRU, max 5 entries; each cached branch is one)

### Streaming Zipball Extraction

The zipball pipeline uses streaming extraction to reduce peak memory. The server route (`app/api/github/zipball/route.ts`) streams the GitHub zipball response body directly to the client without buffering. On the client, `streamUnzipFiles()` in `lib/github/zipball.ts` uses fflate's streaming `Unzip` + `UnzipInflate` API to extract files as chunks arrive and hands each one to a callback in `indexing-pipeline.ts` that collects it; once extraction completes, the pipeline builds the `CodeIndex` with `batchIndexFiles()`. This reduces peak memory from ~3–4× zip size to ~1×. Protection mechanisms include `MAX_FILE_SIZE` (500 KB), `MAX_TOTAL_EXTRACTED_SIZE` (200 MB), path traversal rejection, a 120-second fetch timeout, and `AbortSignal` support. On failure, the pipeline falls back to per-file fetching.

### URL Rewriting

Proxy (`proxy.ts`) rewrites `/:owner/:repo` paths, and GitHub's pages below them, to `/?repo=https://github.com/owner/repo...`, enabling clean URLs like `mgithub.com/facebook/react`. Reserved segments (`api`, `_next`, `compare`, etc.) are excluded. The browser keeps the original path, and `parseShareableUrl()` reads it.

- `isRepositoryPath()` and `parseGitHubUrl()` in `lib/github/parser.ts` define which pages are accepted and what they open: `/tree` and `/blob` load the linked branch, tag or commit and open the file (with its `#L10` line), `/pull/N` opens that pull request, `/commits` opens Git History, and any other page opens the overview.
- `fetchLinkedTree()` in `lib/github/linked-tree.ts` finds where the branch name ends, since branch names can contain slashes. A missing ref falls back to the default branch with a warning.
- `GitHubRepo.ref` is set when the loaded ref is not the default branch. Use `getRepoRef(repo)`, not `repo.defaultBranch`, to fetch anything from GitHub.
- `PreviewPanel` writes the open branch, file and pull request back to the address bar with `updateUrlState()`.

### Security Headers

Security headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`) are applied in the proxy. CSP is configured in `next.config.mjs`: `script-src` allows `unsafe-inline` (Next.js inline scripts), `unsafe-eval` (Mermaid), and `wasm-unsafe-eval` (Shiki's Oniguruma WASM engine); `style-src` allows `unsafe-inline` (Mermaid style injection).

### ContentStore (Tiered Content Storage)

Three-tier content storage routes repos by size: below the effective IDB threshold → `InMemoryContentStore` (zero-overhead `Map`), from that threshold to 250 MB → `IDBContentStore` (IndexedDB-backed), and 250 MB or larger → `LazyContentStore` (on-demand fetching via `FetchQueue`). The default IDB threshold is 50 MB and drops to 25 MB on devices reporting at most 4 GB of memory. All three stores implement the `ContentStore` interface (`lib/code/content-store.ts`). `CodeIndex` holds `CodeIndexMeta` records (path, name, language, line count, and count availability) for all files regardless of store type; aggregate line totals remain explicitly partial until unavailable counts are resolved. Thresholds are configured via `IDB_CONTENT_STORE_THRESHOLD_KB` and `LAZY_CONTENT_THRESHOLD_KB` (250 MB) in `config/constants.ts`. Search and scanner workers use IDB directly for IDB-tier repositories. For lazy repositories, `batchIndexMetadataOnly()` creates records with content omitted; async search reports unsearched paths when source is not resident.

**Content access pattern**: `IndexedFile.content` is optional — for IDB-tier repos, content is stripped from heap after indexing and lives only in IndexedDB. Main-thread consumers use the async helpers in `code-index.ts`: `getFileContent(index, path)` (async, works with all tiers), `getFileContentSync(index, path)` (sync fast path for InMemory-tier), and `getFileLinesAsync(index, path)` (async, returns split lines). Search, scanner, dependency, and structural-index paths resolve content through bounded async batches.

### Scanner Architecture

The issue scanner combines regex rule sets (security, language-specific security, quality = bad-practice + reliability, framework), file-level composite rules, and tree-sitter query rules (`rules-tree-sitter.ts`, run by `tree-sitter-scanner.ts` for non-JS/TS languages). It supports AST-based analysis via Babel for JS/TS, taint tracking for data flow vulnerabilities, CVE lookup, and maps findings to OWASP Top 10 and CWE Top 25 standards.

### Provider Split Contexts

`DocsProvider` and `ChangelogProvider` use split contexts to minimize re-renders. State that changes infrequently (list of items, active ID) lives in a State context; rapidly-changing streaming state (messages, status) lives in a Chat context. `RepositoryProvider` (Data/Actions/Progress) and `PRReviewProvider` (State/Actions) also split their contexts; `ToursProvider` uses a single context. Components subscribe only to the context they need.

### GraphQL Blame

The GitHub REST API does not support blame. `lib/github/graphql.ts` provides a lightweight utility for GitHub GraphQL API calls, used by the `/api/github/blame` route to fetch line-by-line blame data via `repository.object.blame.ranges`.

### In-Memory SWR Cache

`lib/cache/memory-cache.ts` provides a FIFO cache with configurable TTL and stale-while-revalidate semantics. GitHub API proxy functions in `lib/github/client.ts` use it to cache responses, serving stale data immediately while revalidating in the background. Max 500 entries (FIFO eviction). There is no default TTL: every `setCache()` call passes one (the `CACHE_TTL_*` constants in `lib/github/client.ts`, 30 seconds to 10 minutes; `lib/deps/npm-client.ts` uses its own 10-minute `CACHE_TTL_MS`). There is no fixed SWR window: `cachedProxyFetch()` and the blame fetch serve a stale entry of any age while revalidating.

## BUILD_AND_TEST

### Prerequisites

- Node.js 22.12+
- pnpm

### Commands

| Command | Description |
| ------- | ----------- |
| `pnpm install` | Install dependencies |
| `pnpm dev` | Start dev server (localhost:3000) |
| `pnpm build` | Production build (cleans `.next` first via rimraf) |
| `pnpm start` | Start production server |
| `pnpm lint` | Run ESLint |
| `pnpm test` | Run unit tests (Vitest) |
| `pnpm test:watch` | Run tests in watch mode |
| `pnpm test:coverage` | Run tests with V8 coverage |
| `pnpm test:ui` | Open Vitest UI |
| `pnpm test:e2e` | Run deterministic desktop and mobile Playwright tests (starts the production server on port 3100) |

### Environment Variables

- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — GitHub OAuth (optional, for authenticated API access)
- `AUTH_SECRET` — NextAuth secret
- `NEXT_PUBLIC_AUTH_ENABLED` — Set to `"true"` to show the login button

### Test Configuration

- **Unit tests (Vitest)**: jsdom environment, `@/` path alias, files matched from `lib/`, `app/`, `components/`, `hooks/`, `providers/`, `types/`. Setup in `test/setup.ts`.
- **E2E tests (Playwright)**: Desktop Chromium and Pixel 5 projects run deterministic tests in `e2e/`; an opt-in desktop project runs `@live` tests. Playwright starts the production server on port 3100 by default, configurable with `PLAYWRIGHT_PORT`.
- **Coverage**: V8 provider, reporters: text, lcov, json-summary. CI runs `pnpm test:coverage` and fails below the floors in `vitest.config.ts`.

## KEY_PATTERNS

### Adding a New AI Tool

1. Define the Zod input schema in `lib/ai/tool-schemas.ts`.
2. Add the tool declaration (`tool({ description, inputSchema })`, no `execute`) to the `codeTools` object in `lib/ai/tool-definitions.ts`. `lib/ai/agent/agent-tools.ts` spreads `codeTools` into `agentTools`, which registers it on `repoLensAgent` and in `AGENT_ROUTE_TOOLS` for the chat, docs, and changelog routes.
3. Implement local execution as a `case` in the `executeToolLocally` switch in `lib/ai/client-tool-executor.ts` (validate input with the step 1 schema). `lib/ai/tool-call-handler.ts` routes client tool calls there.
4. Add the tool name to `CORE_TOOLS` (always offered) or to a skill's entry in `SKILL_TOOLS` (offered after that skill is loaded) in `lib/ai/agent/prepare-step.ts`. `prepareStep` sets `activeTools` on every step, so a tool listed in neither is registered but never offered to the model.
5. Describe the tool in the hand-written tool list under "Your Capabilities" in `lib/ai/agent/prompts/chat.ts` (the count there comes from `codeTools`, the list does not), and in the tool lists in `prompts/docs.ts` and `prompts/changelog.ts` if those modes should use it.
6. Update the tool counts asserted in `lib/ai/__tests__/client-tool-executor.test.ts` (`codeTools`) and `lib/ai/agent/__tests__/agent-integration.test.ts` (all agent tools), and the `CORE_TOOLS` copy in `lib/ai/agent/__tests__/prepare-step.test.ts` if you changed it. Optionally add an icon/label in `components/features/chat/chat-message.tsx` (`TOOL_ICONS`, `buildToolLabel`) and a renderer in `components/features/chat/tool-renderers/index.ts` (`TOOL_RENDERERS`); both fall back to defaults.

### Adding a New Scanner Rule

1. Append the rule to an existing exported array in `lib/code/scanner/`: `SECURITY_RULES` (`rules-security.ts`), `SECURITY_LANG_RULES` (`rules-security-lang.ts`), `BAD_PRACTICE_RULES` or `RELIABILITY_RULES` (`rules-quality.ts`), or `FRAMEWORK_RULES` (`rules-framework.ts`).
2. Each rule is a `ScanRule` (`lib/code/scanner/types.ts`) with required `id`, `category`, `severity`, `title`, and `description`, plus a `pattern` (rules without one are skipped). `pattern` is matched as a case-insensitive literal unless `patternOptions` sets `regex: true` (and/or `caseSensitive: true`). Optional fields include `fileFilter` (extensions, e.g. `JS_TS` from `constants.ts`), `excludePattern`, `excludeFiles`, `suggestion`, `cwe`, `owasp`, `confidence`, `fix`, and `fixDescription`.
3. Those five arrays are spread by hand into `RULES` in `scanner.ts` (also returned by `getAllRules()`); a new array or file is not picked up until it is added to that spread. File-level co-occurrence rules use a different interface (`CompositeRule`) and go in `COMPOSITE_RULES` in `rules-composite.ts` (run by `scanCompositeRules()`); tree-sitter query rules (`TreeSitterRule`) go in the arrays in `rules-tree-sitter.ts`.

### Adding a New Provider

1. Add context, state interface, and hook in `providers/<name>-provider.tsx`.
2. Nest it in the provider tree in `providers/index.tsx`.
3. Re-export the hook from `providers/index.tsx`.

### Adding a New Feature Tab

1. Create components in `components/features/<feature>/`.
2. Add the tab to `PREVIEW_TABS` in `components/features/preview/tab-config.ts` (icon from `lucide-react`).
3. Add lazy import + tab case in `components/features/preview/preview-panel.tsx` with `FeatureErrorBoundary` + `Suspense`.
4. Add skeleton to `components/features/loading/tab-skeleton.tsx`.
5. Add the view ID to the `ViewId` union in `lib/export/shareable-url.ts`.
6. Add any business logic in `lib/<feature>/`.
7. If the feature needs shared state, create a provider (see above).

### Adding a New Changelog Preset

1. Add the preset key to the `ChangelogType` union in `lib/changelog/types.ts`.
2. Add an entry (`id`, `label`, `description`, `icon: null`, `prompt`) to `CHANGELOG_PRESETS` in `lib/changelog/preset-config.ts`. `prompt` is the user-message instruction: `buildChangelogPrompt()` in `lib/changelog/prompt-builder.ts` prepends a "Changes from `<fromRef>` to `<toRef>`" label to it. There is no placeholder interpolation; commit data is sent separately as `commitData`.
3. Add the preset's system prompt to `CHANGELOG_BASE_PROMPTS` in `lib/ai/agent/prompts/changelog.ts` and its icon to `CHANGELOG_PRESET_ICONS` in `components/features/changelog/changelog-helpers.tsx` (both are `Record<ChangelogType, ...>`, so type-checking fails until they are added).
4. Add the key to the `changelogType` `z.enum` in both `lib/ai/agent/options.ts` and `app/api/changelog/generate/route.ts`; otherwise requests for the preset are rejected.
5. The preset then appears automatically in the `NewChangelogView` component selector.
6. Update the preset count and the preset id list in `lib/changelog/__tests__/preset-config.test.ts`.

### Adding a New API Route

1. Create `app/api/<route>/route.ts`.
2. Export named handlers (`GET`, `POST`, etc.).
3. API keys are passed in request headers/body from the client — never stored server-side.
4. Leave out `export const runtime`: the Edge runtime is deprecated, and the default Node.js runtime can stream.
5. For AI routes, use `repoLensAgent` with `createAgentUIStreamResponse` (see chat/docs/changelog routes for the pattern). Apply rate limiting via `applyRateLimit()` from `lib/api/rate-limit.ts`.

### Adding a New Skill

1. Create a `.md` file in `lib/ai/skills/definitions/<skill-id>.md` with YAML frontmatter (`id`, `name`, `description`, `trigger`, `relatedTools`, `lastReviewed`, `reviewCycleDays`, optional `standardsReferenced`).
2. The filename must match the `id` field (e.g., `security-audit.md` → `id: security-audit`).
3. Write methodology instructions in the markdown body (phases, severity tables, thresholds, examples, false positives).
4. The skill is auto-discovered by `SkillRegistry` — no registration needed.
5. Update `KNOWN_SKILL_IDS` and test counts in `lib/ai/skills/__tests__/registry.test.ts`.

### CSS Theming

- Add new color tokens as CSS custom properties in `globals.css` (both light and dark variants).
- Register them in the `@theme` block in `globals.css` with the `--color-token: hsl(var(--token))` pattern.
- Use semantic names (e.g., `--status-error`, `--interactive-hover`), not color values.

## Agent skills

### Issue tracker

Local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default role names, unchanged. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
