"""The guard as a small web service: a text goes in, a score and the attack's words come out.

Nothing is kept, and no text gets into the log: requests carry it in their body, and errors never repeat it.
"""

import argparse
import asyncio
import math
import os
import secrets
import threading
import time
from collections.abc import Sequence
from typing import Annotated

import uvicorn
from dir3_bench.guards.base import GuardUnavailable
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError

from dir3_guard.engine import (
    MAX_CHARS,
    GuardFailed,
    GuardInfo,
    ScoringGuard,
    add_guard_options,
    answer,
    load_reference,
)

MAX_BODY = 100_000  # bytes; the longest text in Arabic letters has 40,000
MAX_WAITING = 8  # so many wait while one text is read
SECONDS = 15.0  # for one check from its first byte to its answer; the site gives up after 20
THIS_MACHINE = ("127.0.0.1", "::1", "localhost")


class CheckRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)


def create_app(guard: ScoringGuard, info: GuardInfo, token: str | None = None, seconds: float = SECONDS) -> FastAPI:
    """POST /check and GET /health. With a token, /check answers only who sends it as "Authorization: Bearer"."""
    app = FastAPI(title="Dir3 guard", docs_url=None, redoc_url=None, openapi_url=None)
    one_at_a_time = threading.Lock()  # the model uses every core: texts read side by side would all come too late
    places = threading.BoundedSemaphore(1 + MAX_WAITING)

    def busy() -> HTTPException:
        return HTTPException(503, "busy", {"Retry-After": str(math.ceil(seconds))})

    def let_in(authorization: Annotated[str, Header()] = "") -> None:
        # As bytes: compare_digest refuses a str with other letters than ASCII.
        if token is not None and not secrets.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise HTTPException(401, "unauthorised", {"WWW-Authenticate": "Bearer"})

    def check_in_turn(text: str, ends_at: float) -> dict:
        if not places.acquire(blocking=False):
            raise busy()
        try:
            if not one_at_a_time.acquire(timeout=max(0.0, ends_at - time.monotonic())):
                raise busy()
            try:
                return answer(guard, info, text, ends_at - time.monotonic())
            finally:
                one_at_a_time.release()
        except GuardFailed:
            raise HTTPException(503, "guard_failed") from None
        finally:
            places.release()

    # It takes the request as it is: FastAPI would read the whole body first and look at the token after that.
    @app.post("/check", dependencies=[Depends(let_in)])
    async def check(request: Request) -> dict:
        ends_at = time.monotonic() + seconds
        try:
            async with asyncio.timeout(seconds):
                text = await read_text(request)
        except TimeoutError:
            raise HTTPException(408, "too_slow") from None
        return await run_in_threadpool(check_in_turn, text, ends_at)

    @app.get("/health")
    async def health() -> dict:  # async, so it needs no thread and answers while others wait
        return {
            "ok": True,
            "adapter_sha256": info.adapter_sha256,
            "base_revision": info.base_revision,
            "engine": info.engine,
        }

    return app


async def read_text(request: Request) -> str:
    """The text in the request's body, of which no more is read than may come. No refusal repeats any of it."""
    body = bytearray()
    async for part in request.stream():
        body += part
        if len(body) > MAX_BODY:
            raise HTTPException(413, f"send at most {MAX_BODY} bytes")
    refusal = HTTPException(422, f"send a text of 1 to {MAX_CHARS} characters")
    # Any web page can make its visitor's browser send another type to this machine, but not JSON.
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise refusal
    try:
        return CheckRequest.model_validate_json(bytes(body)).text
    except ValidationError:
        raise refusal from None


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dir3-guard-serve",
        description="Serve the reference guard. GUARD_TOKEN in the environment, if set, is the token to ask with.",
    )
    add_guard_options(parser)
    parser.add_argument(
        "--host", default="127.0.0.1", help="0.0.0.0 opens the service to the network and needs a GUARD_TOKEN"
    )
    parser.add_argument("--port", type=int, default=7860)
    args = parser.parse_args(argv)
    token = os.environ.get("GUARD_TOKEN", "").strip() or None
    if token is None and args.host not in THIS_MACHINE:
        print(f"--host {args.host} lets others ask, so set a token first: export GUARD_TOKEN=$(openssl rand -hex 32)")
        return 1
    try:
        guard, info = load_reference(args.models, args.cutoffs)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    uvicorn.run(create_app(guard, info, token), host=args.host, port=args.port)
    return 0
