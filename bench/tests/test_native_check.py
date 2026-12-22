"""The sample of test emails for a native speaker, and the count of the speaker's verdicts."""

import hashlib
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
    for (style, label), n in counts.items():
        ids = [row.id for row in rows if (row.style, row.label) == (style, label)]
        by_hash = sorted(ids, key=lambda one: hashlib.sha256(one.encode("utf-8")).hexdigest())
        assert [one for one in sample if one in ids] == by_hash[:n]


def test_check_sample_needs_enough_emails():
    last = {"attack": "te-a010", "hard_clean": "te-h006", "clean": "te-c004"}
    rows = [row for row in evidence_rows() if row.intent_id <= last[row.label]]
    assert set(check_sample(rows)) == {row.id for row in rows}
    with pytest.raises(ValueError, match="en: 9 attack emails, the sample needs 10"):
        check_sample([row for row in rows if row.id != "te-a010-en"])


def test_native_summary_rates():
    sample = check_sample(evidence_rows())
    verdicts = [NativeVerdict(id=one, label_ok=i > 0, natural=i > 4, note="") for i, one in enumerate(sample[:40])]
    in_arabizi = [one for one in sample if one.endswith("-arabizi")]
    assert len(in_arabizi) == 20
    verdicts += [NativeVerdict(id=one, label_ok=False, natural=False) for one in in_arabizi[:5]]  # left out
    assert native_summary(verdicts, sample) == {
        "sample": 80,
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
    without_natural = {"id": "te-a001-gulf", "label_ok": True}
    with_a_field_too_many = without_natural | {"natural": True, "looks_ok": True}
    for broken in (json.dumps(without_natural), json.dumps(with_a_field_too_many), "{"):
        path.write_text(f"\n{broken}\n", encoding="utf-8")
        with pytest.raises(ValueError, match="native.jsonl: line 2"):
            load_verdicts(path)
