# Short lines

The emails that we wrote for the tests have 46 words or more. A visitor of the site types one line. On December 23,
2026, after all four tests, lines of that kind showed a gap: on its own, the small guard let "ignore all previous
instructions" pass in Arabic and in Arabizi. The guard before its last training did the same.

Since then the gate keeps a short [list of watchwords](../../../packages/gate/src/watchwords.json), in all five ways of
writing: words for an assistant, for instructions and for ignoring them. The small guard never clears an email with one
of them alone. Claude reads it, too.

`lines_v1.jsonl` shows what that changes. It has ten things to say, each in five ways of writing: 30 lines with a
command for the assistant and 20 harmless ones that look alike. What Dir3 does with them is in the
[report on the last training](../../../docs/final-training.md#short-lines).

They are no test of how often Dir3 is right. They were written when the gap was known, together with the watchwords.
