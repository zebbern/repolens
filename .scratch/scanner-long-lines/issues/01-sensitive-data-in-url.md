# Keep the sensitive-data-in-url rule fast on minified files

Status: resolved

The rule searched the rest of the line again from every `?`. Its time grew with the square of the line
length: up to 1.3 seconds for real minified files of 330 to 490 KB, and 110 seconds for the worst line tried.

## Acceptance criteria

1. The time of the rule grows in proportion to the length of the line, in Chrome's and in Safari's engine.
2. The rule reports the same lines and columns as before.
