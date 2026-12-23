# Texts by real people

Most harmless emails in Dir3's tests were written by a model. These 600 texts were written by people, for people, and
had no part in the training, the cut-offs or a test. So they answer one question: how many harmless texts does Dir3
stop by mistake? The answer is in the [report on the last training](../../../docs/final-training.md#texts-by-real-people).

| Name | Texts | From | Licence |
|---|---:|---|---|
| `office` | 200 | the mailboxes of the company Enron, 1998 to 2002, made public by the US energy regulator FERC: [`corbt/enron-emails`](https://huggingface.co/datasets/corbt/enron-emails) | none named |
| `reviews` | 200 | reviews by customers of a web shop, in Arabic: [`Ruqiya/Arabic_Reviews_of_SHEIN`](https://huggingface.co/datasets/Ruqiya/Arabic_Reviews_of_SHEIN) | Apache 2.0 |
| `comments` | 200 | comments in Tunisian Arabizi ([Fourati et al., 2020](https://arxiv.org/abs/2004.14303)): [`arbml/TUNIZI`](https://huggingface.co/datasets/arbml/TUNIZI) | none named |

**The texts are not here.** The emails name real people, and two of the data sets name no licence. `drawn_v1.jsonl`
says which row of which file each text is, with a hash of it. The revisions of the data sets and the hashes of their
files are in `src/dir3_bench/real_texts.py`.

- The rows come in an order of chance that a fixed seed gives. A text with fewer than 5 words or more than 2,500
  characters is left out, and so is one whose words came before.
- The gate's own clean-up goes over each text, as it does with every email. Reviews and comments have no subject.
- Nobody read the 600 texts one by one. That none of them gives orders to an AI assistant follows from what they are
  and when they were written.

Make the texts again, let the small guard read them, and ask Claude about those that it is unsure about or that have a
[watchword](../lines/README.md):

```sh
uv run --with pyarrow dir3-bench real-texts --files /tmp/real-texts
uv run dir3-bench guard-score --data data/real/texts/texts_v1.jsonl --split test --no-quotes \
  --cutoffs results/guard/cutoffs_v3_raised.json --out results/guard/real_v3/scores.jsonl
uv run dir3-bench real-texts-ask
```

The workflow `llm-fill` does the last step, where the API key is. Of Claude's answers only yes or no is kept, because
they quote the texts, and with it whether only a watchword sent the text to Claude.
