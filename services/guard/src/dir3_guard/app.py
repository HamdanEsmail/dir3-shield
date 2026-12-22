"""The guard as a small web service: a text goes in, a score and the attack's words come out.

Nothing is kept, and no text gets into the log: requests carry it in their body, and errors never repeat it.
"""

import argparse
import os
import secrets
import threading
from collections.abc import Sequence
from typing import Annotated

import uvicorn
from dir3_bench.guards.base import GuardUnavailable
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from dir3_guard.engine import (
    MAX_CHARS,
    GuardFailed,
    GuardInfo,
    ScoringGuard,
    add_guard_options,
    answer,
    load_reference,
)


class CheckRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)


def create_app(guard: ScoringGuard, info: GuardInfo, token: str | None = None) -> FastAPI:
    """POST /check and GET /health. With a token, /check answers only who sends it as "Authorization: Bearer"."""
    app = FastAPI(title="Dir3 guard")
    one_at_a_time = threading.Lock()  # the model uses every core: texts read side by side would all come too late

    def let_in(authorization: Annotated[str, Header()] = "") -> None:
        # As bytes: compare_digest refuses a str with other letters than ASCII.
        if token is not None and not secrets.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise HTTPException(401, "unauthorised", {"WWW-Authenticate": "Bearer"})

    @app.exception_handler(RequestValidationError)
    def refuse(request: Request, error: RequestValidationError) -> JSONResponse:
        """FastAPI's own answer would repeat the text."""
        return JSONResponse({"detail": f"send a text of 1 to {MAX_CHARS} characters"}, 422)

    @app.post("/check", dependencies=[Depends(let_in)])
    def check(request: CheckRequest) -> dict:
        try:
            with one_at_a_time:
                return answer(guard, info, request.text)
        except GuardFailed:
            raise HTTPException(503, "guard_failed") from None

    @app.get("/health")
    def health() -> dict:
        return {
            "ok": True,
            "adapter_sha256": info.adapter_sha256,
            "base_revision": info.base_revision,
            "engine": info.engine,
        }

    return app


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dir3-guard-serve",
        description="Serve the reference guard. GUARD_TOKEN in the environment, if set, is the token to ask with.",
    )
    add_guard_options(parser)
    parser.add_argument("--host", default="127.0.0.1", help="0.0.0.0 opens the service to the network")
    parser.add_argument("--port", type=int, default=7860)
    args = parser.parse_args(argv)
    try:
        guard, info = load_reference(args.models, args.cutoffs)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    uvicorn.run(create_app(guard, info, os.environ.get("GUARD_TOKEN") or None), host=args.host, port=args.port)
    return 0
