"""CLI command families. Each module here defines `register(subparsers) -> None`, which adds its
sub-commands with `set_defaults(func=f)`, where `f(args) -> int` is the exit code.

Modules here import torch, transformers, peft, matplotlib and adaption only inside the functions
that use them, so building the parser stays light.
"""

import importlib
import pkgutil
from types import ModuleType


def command_modules() -> list[ModuleType]:
    """The command modules of this package, sorted by name."""
    names = sorted(info.name for info in pkgutil.iter_modules(__path__) if not info.name.startswith("_"))
    modules = [importlib.import_module(f"{__name__}.{name}") for name in names]
    for module in modules:
        if not callable(getattr(module, "register", None)):
            raise TypeError(f"{module.__name__} defines no register(subparsers)")
    return modules
