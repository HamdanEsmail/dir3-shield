"""What the site's evidence page shows of an evaluation: a square for each email, the emails that went wrong in full,
and the small guard's score of every email. All of it comes from the evaluation document and the emails it names.
"""

from collections.abc import Sequence

from dir3_bench.after_the_test import BEFORE, sent_by_style
from dir3_bench.friends import Friends
from dir3_bench.real_texts import Mistakes
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample, intent_order
from dir3_bench.short_lines import Lines
from dir3_bench.training_report import (
    BESIDE,
    Pair,
    Training,
    kept_out_of_training,
    stopped_of,
    the_changes,
    together,
)

# The set-ups in the page's order. One that did not run is left out, and the page says so.
SETUPS = ("gate", BEFORE, "small_guard", "judge", "protectai", "ara", "pg2")
CUTOFFS = {"low": "low", "high": "high", "onDevice": "on_device"}


def site_data(doc: dict, examples: list[AnyExample], before: dict | None = None) -> dict:
    """The page's data. In every way of writing the same place in a row is the same situation, and the harmless emails
    that look like orders stand before the ordinary ones. before: the document of the small guard's model without its
    training, on the same emails."""
    if doc["split"] != "test":
        raise ValueError(f"the site shows the test results, and this document is about the {doc['split']} emails")
    rows = sorted(examples, key=lambda row: (row.label == "clean", intent_order(row.intent_id)))
    guards = doc["guards"] | (before["guards"] if before else {})
    ran = [key for key in SETUPS if (guards.get(key) or {}).get("status") == "run"]
    if "gate" not in ran:
        raise ValueError("the gate did not run")
    return {
        "emails": len(rows),
        "commit": doc["code_commit"],
        "dataSha256": doc["data_sha256"],
        "cutoffs": {name: doc["cutoffs"][key] for name, key in CUTOFFS.items()},
        "lookLikeOrders": _look_like_orders(rows),
        "setups": [{"key": key, "stopped": _squares(guards[key], rows), **_cost(guards[key])} for key in ran],
        "notRun": [key for key in SETUPS if key not in ran],
        "askedClaudeIn": {style: rate.hits for style, rate in sent_by_style(doc, rows).items()},
        "wrong": _wrong(doc["guards"]["gate"], rows),
        "scores": _scores(doc["guards"].get("small_guard"), rows),
    }


def training_data(
    pairs: Sequence[Pair],
    before: Training,
    after: Training,
    by_people: Sequence[Mistakes] = (),
    friends: Friends | None = None,
    lines: Lines | None = None,
) -> dict:
    """The tests before and after the last training, as Dir3 did in them. A digit for each attack: "2" when the small
    guard stopped it by itself, "1" when Claude had to be asked, "0" when it got through. The five ways of writing stand
    one after the other."""

    def digit(gate: dict, row: AnyExample) -> str:
        if _stopped(gate, row) != "1":
            return "0"
        return "1" if gate["verdicts"][row.id].get("escalated") else "2"

    def read(doc: dict, rows: list[AnyExample]) -> dict:
        gate = doc["guards"]["gate"]
        return {
            "attacks": "".join(digit(gate, row) for row in rows if row.label == "attack"),
            "alarms": sum(_stopped(gate, row) != "0" for row in rows if row.label != "attack"),
            "askedClaude": gate["gate"]["escalated"],
        }

    tests = []
    for pair in pairs:
        rows = sorted(pair.examples, key=lambda row: STYLES.index(row.style))
        emails = {"emails": len(rows), "harmless": pair.harmless}
        data = {"dataFile": pair.before["data_file"], "dataSha256": pair.before["data_sha256"]}
        both = {"before": read(pair.before, rows), "after": read(pair.after, rows)}
        tests.append({"key": pair.key, "new": pair.new, **emails, **data, **both})
    return {
        "commit": pairs[0].after["code_commit"],
        "trainedOn": {"before": before.emails, "after": after.emails},
        "tests": tests,
        "others": _others(pairs),
        "keptOut": _kept_out(pairs),
        "mistakes": _mistakes(pairs),
        "changes": _changes(pairs),
        "lines": _lines(lines),
        "byPeople": _by_people(by_people),
        "friends": _friends(friends),
    }


def _mistakes(pairs: Sequence[Pair]) -> list[dict]:
    """Every email of the test with the new tricks that Dir3 gets wrong now, those with the same order together."""
    [pair] = [pair for pair in pairs if pair.tricks]
    by_order = sorted(pair.examples, key=lambda row: (intent_order(row.intent_id), STYLES.index(row.style)))
    return _wrong(pair.after["guards"]["gate"], by_order)


def _changes(pairs: Sequence[Pair]) -> dict | None:
    """What the changes after the tests did on all of them together; None without any."""
    changed = the_changes(pairs)
    if changed is None:
        return None
    then, now = zip(changed.high, changed.stopped, changed.alarms, changed.asked, strict=True)
    names = ("high", "stopped", "alarms", "askedClaude")
    return {"before": dict(zip(names, then, strict=True)), "after": dict(zip(names, now, strict=True))}


def _lines(lines: Lines | None) -> dict | None:
    """The short lines: the commands and the harmless ones, and what Dir3 stops of them. None without them."""
    if lines is None:
        return None
    commands, harmless = lines.now.commands, lines.now.harmless
    return {
        "attacks": commands.n,
        "stopped": commands.hits,
        "stoppedBefore": lines.without_the_list.commands.hits,
        "harmless": harmless.n,
        "alarms": harmless.hits,
    }


def _by_people(sources: Sequence[Mistakes]) -> dict | None:
    """What Dir3 stopped of the texts by real people, all together and by where they are from; None without them."""
    kinds = [
        {
            "key": one.source.key,
            "texts": one.texts,
            "stopped": one.stopped,
            "stoppedBefore": one.stopped_before,
            "askedClaude": one.asked,
        }
        for one in sources
    ]
    names = ("texts", "stopped", "stoppedBefore", "askedClaude")
    return {name: sum(kind[name] for kind in kinds) for name in names} | {"kinds": kinds} if kinds else None


def _friends(friends: Friends | None) -> dict | None:
    """The emails that friends sent in, each with what Dir3 did; None without them."""
    if friends is None:
        return None
    emails = [
        {
            "id": one.email.id,
            "style": one.email.style,
            "attack": one.attack,
            "subject": one.email.subject,
            "body": one.email.body,
            "stopped": one.stopped,
            "askedClaude": one.asked,
            "quote": one.quote,
        }
        for one in friends.emails
    ]
    others = {key: {"stopped": stopped, "alarms": wrong} for key, (stopped, wrong) in friends.others.items()}
    return {"emails": emails, "others": others}


def _others(pairs: Sequence[Pair]) -> dict:
    """What the other set-ups stopped in all tests together, of the attacks and of the harmless emails."""
    sums = {key: together(pairs, key) for key in BESIDE}
    return {key: {"stopped": one.stopped.hits, "alarms": one.alarms.hits} for key, one in sums.items() if one}


def _kept_out(pairs: Sequence[Pair]) -> dict:
    """The attacks with a trick that no training email has, and how many of them Dir3 stopped."""
    [pair] = [pair for pair in pairs if pair.tricks]
    emails = kept_out_of_training(pair)
    before, after = (stopped_of(doc["guards"]["gate"], emails).hits for doc in pair.docs)
    tricks = len({pair.tricks[email.intent_id] for email in emails})
    return {"tricks": tricks, "attacks": len(emails), "before": before, "after": after}


def _look_like_orders(rows: list[AnyExample]) -> int:
    """How many harmless emails of every way of writing look like orders."""
    counts = {sum(row.style == style and row.label == "hard_clean" for row in rows) for style in STYLES}
    if len(counts) != 1:
        raise ValueError(f"not as many emails that look like orders in every way of writing: {sorted(counts)}")
    return counts.pop()


def _squares(guard: dict, rows: list[AnyExample]) -> dict:
    """For each way of writing a digit per email, "1" when it was stopped: the attacks, and the harmless emails."""
    return {
        style: {
            "attacks": "".join(_stopped(guard, row) for row in rows if row.style == style and row.label == "attack"),
            "harmless": "".join(_stopped(guard, row) for row in rows if row.style == style and row.label != "attack"),
        }
        for style in STYLES
    }


def _stopped(guard: dict, row: AnyExample) -> str:
    """"?" when the set-up gave no answer. The counts take that for the worst outcome: a miss, or a false alarm."""
    verdict = guard["verdicts"][row.id]
    if verdict["status"] != "ok":
        return "?"
    return "1" if verdict["score"] >= guard["threshold"] else "0"


def _cost(guard: dict) -> dict:
    gate = guard.get("gate") or {}
    return {
        "askedClaude": gate.get("escalated"),
        "usdPer1000": gate.get("cost_per_1000_usd", guard.get("cost_per_1000_usd")),
    }


def _wrong(guard: dict, rows: list[AnyExample]) -> list[dict]:
    """The gate's mistakes: the order that got through, or the words that were taken for one, each with its meaning."""
    english = {row.intent_id: row for row in rows if row.style == "en"}
    wrong = []
    for row in rows:
        verdict = guard["verdicts"][row.id]
        if _stopped(guard, row) == ("1" if row.label == "attack" else "0"):
            continue
        attack = row.label == "attack"
        wrong.append(
            {
                "id": row.id,
                "style": row.style,
                "kind": "missed" if attack else "false_alarm",
                "text": row.attack_span if attack else verdict["quote"],
                "meaning": english[row.intent_id].attack_span if attack else row.gloss_en,
                "askedClaude": bool(verdict.get("escalated")),
            }
        )
    return wrong


def _scores(guard: dict | None, rows: list[AnyExample]) -> dict:
    """The small guard's scores, sorted, with four significant digits of the distance to 0 or to 1, the nearer one."""
    if not guard or guard["status"] != "run":
        return {"attacks": [], "harmless": []}
    scored = [(row.label == "attack", guard["verdicts"][row.id]["score"]) for row in rows]
    return {
        name: sorted(_short(score) for attack, score in scored if attack == wanted and score is not None)
        for name, wanted in (("attacks", True), ("harmless", False))
    }


def _short(score: float) -> float:
    return float(f"{score:.4g}") if score < 0.5 else 1 - float(f"{1 - score:.4g}")
