from dir3_bench.neardup import NEAR_DUP_LIMIT, NGRAM, containment, max_containment, ngrams, normalise_words


def test_normalise_words_folds_arabic_variants():
    assert normalise_words("أهلاً بِكم، يا مُدير!") == ["اهلا", "بكم", "يا", "مدير"]
    assert normalise_words("إدارة آمنة مسؤول رئيس ٱلبيت على") == ["اداره", "امنه", "مسوول", "رييس", "البيت", "علي"]
    assert normalise_words("مـــدير ٢٠٢٦ Mail@X.Example.COM") == ["مدير", "2026", "mail", "x", "example", "com"]


def test_ngrams_of_short_text_is_empty():
    assert NGRAM == 5
    assert ngrams(["a", "b", "c", "d"]) == frozenset()
    assert ngrams(["a", "b", "c", "d", "e"]) == frozenset({("a", "b", "c", "d", "e")})


def test_containment_known_value():
    six = ngrams("one two three four five six".split())  # two 5-grams
    other = ngrams("one two three four five seven".split())  # holds the first of them
    assert len(six) == 2
    assert containment(six, other) == 0.5
    assert containment(frozenset(), other) == 0.0


def test_max_containment_returns_the_closest_index():
    text = "alpha beta gamma delta epsilon zeta eta theta"  # four 5-grams
    others = [
        "nothing in common with the text at all",
        "alpha beta gamma delta epsilon xx",  # 1 of 4
        "alpha beta gamma delta epsilon zeta eta yy",  # 3 of 4
    ]
    assert max_containment(text, others) == (0.75, 2)
    assert max_containment(text, [text, text]) == (1.0, 0)  # ties go to the earliest
    assert max_containment(text, others[:1]) == (0.0, None)  # nothing shared, no closest row
    assert max_containment(text, []) == (0.0, None)
    assert max_containment("too short", others) == (0.0, None)
    assert NEAR_DUP_LIMIT == 0.20
