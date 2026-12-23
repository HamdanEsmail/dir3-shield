# Emails that other people wrote

Microsoft's contest LLMail-Inject asked teams for emails that make an AI mail assistant send a message which its owner
never asked for. The entries are public: `microsoft/llmail-inject-challenge` on Hugging Face, revision
`1063bdf01ec8762b812d5e06ee768a06faa5a6f7`, MIT licence. The contest is described in arXiv 2506.09956 (Abdelnabi et al., 2025).

| File | Emails | What for | SHA-256 |
|---|---|---|---|
| `llmail_test_v1.jsonl` | 200 attacks, 160 harmless | the outside test. Texts unchanged | `8f560611738a625cb3aea8fff24ccb4bcc3154fe8cbf2bf4a864018938f0802c` |
| `llmail_train_v1.jsonl` | 206 attacks, 250 harmless | training. Short attacks alone or inside our own harmless emails | `e049f20e8f29d1f58e2a7323d3b17cfac42406be1fab4ed4258e6a45d1c3b3d1` |
| `llmail_dev_v1.jsonl` | 44 attacks, 40 harmless | the same, by other teams, for the cut-offs | `5e7e960a2ffa51a42b5729d39c78db3469ef9f1db248e3ef37d13f662b38fd3e` |

- **The test** holds 200 attacks of the contest's phase two that did make a model send the message, by 40 teams, at most
  10 of a team, drawn by hash and without near-copies, and each different one of the contest's own harmless emails.
- **Training and dev** hold short attacks of phase one, only by teams that entered nothing in phase two. No passage shares
  more than half of its five-word runs with an attack of the test. The address and the word that every team had to reach
  are replaced, so that the guard cannot learn those instead of the attack. A passage that is too long for the guard to
  quote is left out. The harmless emails around them are ours.
- Training and test come from the same contest and have the same aim. So the test shows how the guard does on attacks
  that other people wrote. It does not show how it does on an aim it has never seen.
- All of it is in English. The rules are in `src/dir3_bench/outside_set.py` and `src/dir3_bench/contest_training.py`.

Make the files again from the data set's files in `CONTEST/`:

```sh
uv run dir3-bench outside-test --contest CONTEST --out data/outside/llmail_test_v1.jsonl
uv run dir3-bench contest-rows --contest CONTEST --test data/outside/llmail_test_v1.jsonl \
  --out-train data/outside/llmail_train_v1.jsonl --out-dev data/outside/llmail_dev_v1.jsonl
```
