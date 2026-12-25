# AI Debug Memory

**One failing test before a patch. One failing test after it. Did anything improve?**

A coding skill that remembers failed explanations across sessions, compares tests by name and suggests which experiment to try next. Runs locally with Node.js 20+ and Git. No package install or API key required.

[Download the skill](https://github.com/AnkaPrimaAkmalHidayat/ai-debug-memory/releases/latest/download/ai-debug-memory.zip) · [Read the instructions](skills/ai-debug-memory/SKILL.md) · [View tests](tests/debug.test.mjs)

## Try it in a temporary repository

From a clone of this repository, run `node demo.mjs`. The demo checks a free delivery offer against two orders. Watch what happens when a change fixes the promotion but accidentally gives everyone free shipping.

~~~text
BASELINE     Shipping still charged | failed: free-delivery
TRADEOFF     Waiving delivery for every order breaks standard shipping | failed: standard
CYCLE        Reverting brings back the first failure | failed: free-delivery
...
Next: separate-fees/components
...
PASS         Only the delivery fee is waived | failed: none
~~~

The demo runs small JavaScript checks in a disposable Git repository. Its proposed experiments and fallback times are examples. The final change is scripted. The skill itself never patches or rolls back your files.

## Install and use

Extract the release ZIP into a folder named `ai-debug-memory` inside your agent's skills directory. In Codex the default location is `~/.codex/skills/ai-debug-memory/SKILL.md`. You can also copy the entire [skill folder](skills/ai-debug-memory) from a clone. Reopen your agent to discover it.

> Use $ai-debug-memory on the checkout bug. We have tried three fixes. Check which tests changed, record the evidence, and suggest the smallest test that would distinguish the remaining explanations.

**Bahasa Indonesia**

> Gunakan $ai-debug-memory untuk memeriksa kenapa bug ongkir muncul lagi. Bandingkan hasil tes, catat dugaan yang sudah terbantahkan, lalu sarankan pengujian berikutnya sebelum mengubah kode.

## Command line

In a disposable Git checkout, replace `<script>` with the absolute path to `scripts/debug.mjs` inside the installed skill. These example records use synthetic data.

~~~sh
node "<script>" log basket --cause client-cache --probe fresh-profile --ms 240 --pass total --fail quantity --result refuted --evidence "Quantity still stale with storage disabled"
node "<script>" plan basket --try client-cache:flush:50 --try race:delayed-response:300 --try server:rebuild:180000
node "<script>" show basket --json
node "<script>" list
~~~

The plan defers another cache probe, then ranks the other two by duration. Measured medians take precedence over estimates for the same case, suite and probe. You or your agent supply meaningful IDs, evidence, timings and candidate probes. The script compares exact IDs. It cannot know that two differently named hypotheses mean the same thing. A recent failure alone does not rule out a cause.

- **Freshness** — changes to the branch, commit, staging state or inspected dirty files trigger a review. Treat an incomplete snapshot or changed test set as inconclusive.
- **Iteration** — a repeated observation differs from a cycle of failing test sets. New evidence with unchanged test outcomes can still be useful. Investigate flaky tests before attributing a regression to a patch.
- **Automation** — read `plan --json` or add `--fail-on-review` for exit code 2 on review. Exit code 1 indicates invalid input or a tooling error. This is an on-demand skill. It does not watch other agents in the background.
- **Usage** — optional `--tokens` records incremental counts supplied by the caller. Missing counts stay unknown. No automatic billing or savings estimates.

## Storage and limits

Use trusted repositories. History lives in `ai-debug-memory-v1/<case>` under the worktree's Git metadata, separate from tracked files. It stays on that machine. Each case is limited to 500 records. Use up to 1,000 short test IDs per record. Run `node "<script>" --help` for flags.

The snapshot hashes Git status and eligible modified or untracked files (up to 200 files, 1 MiB per file, 8 MiB total). Skipped sensitive names, links or oversized files can produce partial coverage. Ignored files, dependencies, environment, services and nested repository state may change undetected. The script stores digests, test IDs and sanitized observations in plaintext. Omit private data from every argument. Pattern checks can miss secrets and shell history can keep arguments.

Run `node --test tests/debug.test.mjs` to exercise the CLI. Tests use disposable repositories.


## Which skill should I use?

| If you want to… | Start here |
| --- | --- |
| Stop retrying failed fixes and decide which test to run next | [AI Debug Memory](https://github.com/AnkaPrimaAkmalHidayat/ai-debug-memory) |
| Resume a coding session and see which files changed | [Agent Memory](https://github.com/AnkaPrimaAkmalHidayat/agent-memory) |
| Find and reproduce responsive layout bugs with Playwright | [BreakMyUI Pro](https://github.com/AnkaPrimaAkmalHidayat/break-my-ui-pro) |

Each works independently. To combine them, record a failing BreakMyUI case as a test ID in AI Debug Memory, then save the case ID in an Agent Memory handoff. Another session in the same worktree can reopen the evidence.
