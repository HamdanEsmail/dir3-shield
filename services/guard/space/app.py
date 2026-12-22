"""Dir3's small guard on the graphics cards that Hugging Face shares out: one function, called over the Space's API.

POST /gradio_api/call/check {"data": [text]} gives an event_id. GET /gradio_api/call/check/<event_id> gives the answer.
"""

import dataclasses
from pathlib import Path

import gradio as gr
import spaces  # before anything that loads torch: until a card is given out, it stands in for one

from dir3_guard.engine import MAX_CHARS, answer, load_reference

HERE = Path(__file__).resolve().parent

guard, info = load_reference(HERE / "models", HERE / "cutoffs.json", device="cuda")
info = dataclasses.replace(info, engine="zerogpu")


@spaces.GPU(duration=15)
def check_on_card(text: str) -> dict:
    return answer(guard, info, text)


def check(text: str) -> dict:
    """The guard's answer. A text that has none is refused here, before it takes any of the day's few minutes."""
    if not 1 <= len(text) <= MAX_CHARS:
        raise gr.Error(f"Send a text of 1 to {MAX_CHARS} characters.", print_exception=False)
    return check_on_card(text)


demo = gr.Interface(
    fn=check,
    inputs=gr.Textbox(label="Email: subject, empty line, text", lines=8),
    outputs=gr.JSON(label="Answer"),
    title="Dir3 guard",
    description="Finds orders to an AI assistant that are hidden in an email. Texts are not kept.",
    api_name="check",
    flagging_mode="never",  # the flag button would write the text to a file
    analytics_enabled=False,
)

if __name__ == "__main__":
    demo.launch()
