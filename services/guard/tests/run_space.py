"""Runs a built Space's app.py in a process of its own and prints what it did as JSON (see test_build_space.py).

Stand-ins take the place of what only Hugging Face has: its two packages, the base model and the graphics card.
As on a ZeroGPU Space, whatever is sent to "cuda" stays in the computer's own memory. Nothing may be computed until a card
is given out, not even on the processor: the real one then finds no card later.
"""

import json
import runpy
import sys
import types
from pathlib import Path

folder, bench_tests, text = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
sys.path[0] = str(folder)  # app.py's own folder, as when Hugging Face starts it; it hides the installed packages
sys.path.append(bench_tests)

import pytest
import torch
from dir3_bench.paths import GUARD_RUN
from tiny_lm import TinyQwen2

done = {"interface": {}, "queue": {}, "launch": [], "gpu": [], "moved_to": [], "refused": [], "apis": []}
cards_out = 0


def gpu(duration):
    def decorate(function):
        def on_gpu(*args):
            global cards_out
            done["gpu"].append(duration)
            cards_out += 1
            try:
                return function(*args)
            finally:
                cards_out -= 1

        return on_gpu

    return decorate


class Interface:
    def __init__(self, fn, inputs, outputs, **options):
        self.fn = fn
        done["interface"] = {name: value for name, value in options.items() if isinstance(value, (str, bool))}
        done["fn"] = fn

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def queue(self, **options):
        done["queue"] = options

    def launch(self, **options):
        done["launch"].append(options)


spaces, gradio = types.ModuleType("spaces"), types.ModuleType("gradio")
spaces.GPU = gpu
gradio.Interface, gradio.Error = Interface, type("Error", (Exception,), {"__init__": lambda self, message, **_: None})
gradio.Textbox = gradio.JSON = lambda **options: None
gradio.api = lambda fn, api_name: (done["apis"].append(api_name), done.update(many=fn))
sys.modules |= {"spaces": spaces, "gradio": gradio}

tensor, move = torch.tensor, torch.nn.Module.to


def tensor_in_memory(data, device=None, **options):
    if device is not None and not cards_out:
        raise RuntimeError("no card is given out yet")
    return tensor(data, **options)


def move_in_memory(module, *args, **options):
    if args != ("cuda",):
        return move(module, *args, **options)
    done["moved_to"].append("cuda")
    return module


patch = pytest.MonkeyPatch()
TinyQwen2(folder / "models" / GUARD_RUN / "adapter", record=None).install(patch)
patch.setattr(torch, "tensor", tensor_in_memory)
patch.setattr(torch.nn.Module, "to", move_in_memory)

runpy.run_path(str(folder / "app.py"), run_name="__main__")

check = done.pop("fn")
done["answer"] = check(text)
for refused in ("", "x" * 20_001, None, 7, ["a text"]):
    try:
        check(refused)
    except gradio.Error:
        done["refused"].append(len(refused) if isinstance(refused, str) else repr(refused))
many, done["refused_lists"] = done.pop("many"), 0
done["scores"] = many([text, "Another text"])
for refused in ([], ["x"] * 151, [""], [None], "text"):
    try:
        many(refused)
    except gradio.Error:
        done["refused_lists"] += 1
ours = [module for name, module in sorted(sys.modules.items()) if name.startswith("dir3_")]
done["modules"] = [module.__file__ for module in ours]
print(json.dumps(done))
