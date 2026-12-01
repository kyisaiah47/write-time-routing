[← Back to README](../README.md)

# 4. Facts locked, failures open

*A rewrite may not drop a fact, and any failure lets the original write through.*

![Three panels. 1: A green strip exits the arch with only two of its three grey cubes. The third cube has fallen to the floor, and a red X floats above. 2: The strip exits again with all three cubes, and a grey hand takes it. 3: The cracked, unplugged arch sits under a red X, and the robot walks through an open door with its white page unchanged.](../assets/rule-4.png)

A rewriter told to make text clearer will sometimes make it shorter by dropping a number, a step or a name. A hook that runs on every write also has to stay out of the way when the rewriter is missing, slow or broken, or it stops the agent's work.

## The fact lock

The hook checks every rewrite itself after the rewriter answers, so the lock applies to any model or command. The rewrite must include every number, URL, code span, path, identifier and proper noun in the original. A number may change between digits and words, such as 3 and three.

A rewrite that drops one is sent back once with the original, the failed attempt and a list of what it dropped. If the second attempt still drops a fact, the original string is kept, and the agent is told why.

```js
const retry = results.filter((r) => missingFacts(r.before, r.after).length);
// ...sent again with previous_attempt and problems: ['dropped "240"']
for (const r of results) {
  const lost = missingFacts(r.before, r.after);
  if (lost.length) { r.kept = true; r.after = r.before; }
}
```

Set `"fact_lock": false` on a route to accept rewrites as returned, and set `"retries"` to change how many second attempts it gets.

## Fails open

This hook rewrites text. It does not guard anything, so a failure must never block a write. Each of these lets the original write proceed:

- The rewriter command is missing or cannot start.
- The rewriter exits with an error or prints no JSON.
- The rewriter takes longer than `timeout_seconds`.
- The config cannot be read.
- The hook itself crashes.

In each case except a crash, `additionalContext` tells the agent that the write went ahead with its own text and explains why. A crash prints nothing and exits 0.

```text
write-time-routing (docs prose) did not rewrite /work/app/README.md: rewriter did not answer within 240s. The write proceeds with your text for this route.
```

## Every run is logged

Each run appends one row to `runs.jsonl` with the time, session, host, tool, route, files, candidate count, sent count, changed count, kept count, seconds and error. The log holds counts, not text, unless the config sets `"log_text": true`.

```json
{"ts":"2026-11-30T14:02:11.204Z","session":"s1","host":"claude","tool":"Edit","route":"docs prose","files":["/work/app/README.md"],"candidates":3,"sent":1,"changed":1,"kept":0,"seconds":8.4,"error":null}
```

---

[← Prev](03-spliced-never-approved.md) (3. Spliced, never approved) | [Next →](rewriters.md) (Rewriters)
