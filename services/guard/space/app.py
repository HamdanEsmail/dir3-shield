"""Dir3's small guard on the graphics cards that Hugging Face shares out: one function, called over the Space's API.

POST /gradio_api/call/check {"data": [text]} gives an event_id. GET /gradio_api/call/check/<event_id> gives the answer.
"""

import copy
import functools
from pathlib import Path

import gradio as gr
import spaces  # before anything that loads torch: until a card is given out, it stands in for one

from dir3_guard.engine import MAX_CHARS, answer, load_for_card

HERE = Path(__file__).resolve().parent

MAX_TEXTS = 150

guard, info = load_for_card(HERE / "models", HERE / "cutoffs.json")
scorer = copy.copy(guard)  # the same model, but it writes no quotes
scorer.quote_from = None


@functools.cache
def try_out() -> None:
    """Once in every process that gets a card: does the adapter change the model's answers?"""
    guard.check_adapter_acts()


@spaces.GPU(duration=15)
def check_on_card(text: str) -> dict:
    try_out()
    # Hugging Face stops whatever runs longer than the card was asked for, and part of that goes by before this line.
    return answer(guard, info, text, seconds=10)


@spaces.GPU(duration=60)
def score_on_card(texts: list[str]) -> list[dict]:
    try_out()
    return [answer(scorer, info, text) for text in texts]


def is_text(text: object) -> bool:
    return isinstance(text, str) and 1 <= len(text) <= MAX_CHARS


def check(text: str) -> dict:
    """The guard's answer. A text that has none is refused here, before it takes any of the day's few minutes."""
    if not is_text(text):
        raise gr.Error(f"Send a text of 1 to {MAX_CHARS} characters.", print_exception=False)
    return check_on_card(text)


def scores(texts: list[str]) -> list[dict]:
    """The answers to many texts, without quotes. dir3-guard-space-scores asks this way; the site never does."""
    if not isinstance(texts, list) or not 1 <= len(texts) <= MAX_TEXTS or not all(map(is_text, texts)):
        raise gr.Error(f"Send 1 to {MAX_TEXTS} texts of 1 to {MAX_CHARS} characters.", print_exception=False)
    return score_on_card(texts)


demo = gr.Interface(
    fn=check,
    inputs=gr.Textbox(label="Email: subject, empty line, text", lines=8),
    outputs=gr.JSON(label="Answer"),
    title="Dir3 guard",
    description="Finds orders to an AI assistant that are hidden in an email. No text is written to a file or to the log.",
    api_name="check",
    flagging_mode="never",  # the flag button would write the text to a file
    deep_link=False,  # so would the link for sharing, which Gradio adds on Hugging Face, and it shows it to anyone
    analytics_enabled=False,
)
with demo:
    gr.api(scores, api_name="scores")
demo.queue(max_size=8)  # a text comes after 20 seconds of waiting too late for the site

if __name__ == "__main__":
    demo.launch(
        run_history=False,  # a list of texts in the visitor's browser
        state_session_capacity=8,  # so many callers' last texts stay in memory
        max_file_size="1kb",  # nobody has to upload anything
    )
