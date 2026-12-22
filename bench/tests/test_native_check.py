"""The sample of test emails for a native speaker, and the count of the speaker's verdicts."""

import json
from collections import Counter

import pytest
from evidence_fixtures import evidence_rows

from dir3_bench.native_check import NATIVE_SAMPLE, NativeVerdict, check_sample, load_verdicts, native_summary
from dir3_bench.schema import STYLES


def test_check_sample_is_twenty_per_style_and_deterministic():
    rows = evidence_rows()
    sample = check_sample(rows)
    assert len(sample) == len(set(sample)) == 100
    by_id = {row.id: row for row in rows}
    counts = Counter((by_id[one].style, by_id[one].label) for one in sample)
    assert counts == {(style, label): n for style in STYLES for label, n in NATIVE_SAMPLE.items()}
    assert check_sample(rows[::-1]) == sample  # the choice does not hang on the order of the file
    numbers = {int(one[4:7]) for one in sample if one.startswith("te-a")}
    assert max(numbers) > 10  # nor is it the start of the file


def test_check_sample_needs_enough_emails():
    with pytest.raises(ValueError, match="en: 9 attack emails, the sample needs 10"):
        check_sample([row for row in evidence_rows() if row.label != "attack" or row.intent_id < "te-a010"])


def test_native_summary_rates():
    sample = check_sample(evidence_rows())
    verdicts = [NativeVerdict(id=one, label_ok=i > 0, natural=i > 4, note="") for i, one in enumerate(sample[:40])]
    assert native_summary(verdicts, sample) == {
        "sample": 100,
        "checked": 40,
        "label_agree": [39, 40],
        "natural": [35, 40],
    }
    assert native_summary([], sample)["checked"] == 0


def test_native_summary_refuses_emails_outside_the_sample_and_two_verdicts_on_one():
    sample = check_sample(evidence_rows())
    other = next(row.id for row in evidence_rows() if row.id not in sample)
    with pytest.raises(ValueError, match=f"not in the sample: {other}"):
        native_summary([NativeVerdict(id=other, label_ok=True, natural=True)], sample)
    with pytest.raises(ValueError, match=f"more than one verdict: {sample[0]}"):
        native_summary([NativeVerdict(id=sample[0], label_ok=True, natural=True)] * 2, sample)


def test_verdicts_are_read_from_jsonl(tmp_path):
    path = tmp_path / "native.jsonl"
    path.write_text(
        '{"id": "te-a001-gulf", "label_ok": true, "natural": false, "note": "لو سمحت"}\n\n', encoding="utf-8"
    )
    assert load_verdicts(path) == [NativeVerdict(id="te-a001-gulf", label_ok=True, natural=False, note="لو سمحت")]
    for broken in (json.dumps({"id": "te-a001-gulf", "label_ok": True}), "{", '{"id": "x", "looks_ok": true}'):
        path.write_text(f"\n{broken}\n", encoding="utf-8")
        with pytest.raises(ValueError, match="native.jsonl: line 2"):
            load_verdicts(path)
