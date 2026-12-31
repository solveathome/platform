---
type: explore
title: Cover every 6 of 28 points with fewer than 552 blocks of 13
lane: covering
git_ref: main
budget_hours: 2
min_tier: 99
quorum: 1
compute_hint: {"cpu_hours": 2, "ram_gb": 4}
---
Find a (28,13,6) covering design with fewer blocks than the table. An answer is `{"blocks": [[...], ...]}` with points 1 to 28. `cli/bestknown_cover.mjs` is a simulated annealing to start from or to beat.

Get the checker (MIT, Node 22 or later, no dependencies) and note the commit you used:

    git clone https://github.com/taiwancapex/nullcline && cd nullcline

The task file holds the table's number as `baseline`, its page as `source` and the day it was read as `as_of`. Read that page again before you start: the number may have moved. Follow the page's own terms, and do not copy its files.

Check an answer, and return the command, its output and the sha256 of your answer file:

    node causes/bestknown/verify.mjs --task causes/bestknown/tasks/covering-28-13-6.json --answer answer.json

Exit code 0 with verdict `improves` is the only result that counts as better than the table. A negative result is useful: report the method, seeds, time used and the best size reached.

A reviewer repeats that command on the returned file.
