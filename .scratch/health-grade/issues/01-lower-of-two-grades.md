# Base the overall health grade on the security and quality grades

Status: resolved

`sindresorhus/ky` showed B for security and B for quality next to a red "F Critical 0/100". Overall health took
2 points off for every minor note, whatever the size of the repository, so about 50 notes made it 0.

## Acceptance criteria

1. The overall health grade is the lower of the security and quality grades.
2. The health score out of 100 is always in the range of the health grade: A from 90, B from 75, C from 60,
   D from 40.
3. A critical security finding in product code still gives an F, with a score of at most 35.
4. The security grade of a scan does not change. Nor does the quality grade if the graded files have 1,000
   lines or more.
5. More quality findings in the same number of lines never give a higher health score.
6. Graded files with fewer than 1,000 lines count as 1,000 lines for the quality grade. A single minor note
   then costs at most 2 points.
