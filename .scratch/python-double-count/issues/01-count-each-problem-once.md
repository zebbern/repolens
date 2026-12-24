# Count a problem once when two scan engines find it

Status: resolved

`pallets/flask` showed 4 critical findings for 2 lines. A pattern rule and a tree-sitter rule both reported each
`exec()` and `eval()`, so each took 60 points off the security score instead of 30.

## Acceptance criteria

1. A tree-sitter finding is left out if a finding of another engine has the same file, line, category and weakness
   (CWE), and is at least as severe. A hardcoded password and a hardcoded credential are the same weakness.
2. Rules without a CWE name the pattern rule that finds the same problem: the rules for a bare `except`, a TODO,
   an empty Java `catch` and a discarded Go error do.
3. Different problems on one line are all reported.
4. The finding that stays takes over the higher confidence, so that the list does not hide it.
5. `exec(compile(...))` and `eval(compile(...))` count once, also over several lines.
