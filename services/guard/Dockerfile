# Dir3's guard on your own machine: the service that `uv run dir3-guard-serve` starts.
# Build it from the repository's folder, because the guard's code and files are in bench/. The commands are in README.md.
# It starts only with a GUARD_TOKEN, because it listens to the network.
FROM python:3.13-slim

RUN pip install --no-cache-dir uv==0.11.32
WORKDIR /dir3

COPY bench/pyproject.toml bench/
COPY bench/src bench/src
COPY bench/models/guard_v3.json bench/models/
COPY bench/models/guard_v3/adapter bench/models/guard_v3/adapter
COPY bench/results/guard/cutoffs_v3_raised.json bench/results/guard/
COPY services/guard/pyproject.toml services/guard/uv.lock services/guard/.python-version services/guard/
COPY services/guard/src services/guard/src
RUN uv sync --project services/guard --frozen --no-dev --no-cache

# When the service starts, it writes a copy of the adapter beside it, fitted to the base model, and downloads the base
# model if it is not there yet. A volume keeps the download for the next start.
RUN useradd --create-home guard && chown -R guard bench/models && install -d -o guard /models
ENV HF_HOME=/models
VOLUME /models

USER guard
EXPOSE 7860
CMD ["services/guard/.venv/bin/dir3-guard-serve", "--host", "0.0.0.0"]
