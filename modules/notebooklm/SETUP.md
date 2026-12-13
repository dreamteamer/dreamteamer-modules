# Setting up notebooklm

One setup unit (`dt status` lists it as `notebooklm`), three rows in `dt doctor`:

- **notebooklm CLI** — the vendor CLI on PATH; `blocked` until installed with `uv tool install "notebooklm-py[browser]"`.
- **login browser** — what `notebooklm login` opens, read from the CLI's own interpreter (its shebang, or the
  `#!/bin/sh` launcher pip and uv write for a long path): Playwright importable there, and a finished Chromium build
  (its `INSTALLATION_COMPLETE` marker) at the folder Playwright's dry run names for its revision. `missing` (the
  line reads DEGRADED; every other command still works) until both are there, and its fix names the exact commands.
  `dt setup notebooklm --allow machine --allow network` runs them: the CLI reinstalled with its `[browser]` extra at
  the installed version (`uv tool install --force` for a uv tool, `pip` in the CLI's own environment otherwise), then
  `python -m playwright install chromium` with the CLI's own python, each only when it is missing. Once Chromium is installed, if it crashes (macOS 15 or
  later), the vendor's `notebooklm login --browser chrome` uses Google Chrome instead; any `notebooklm login` can print a
  false "Already logged in." that only `notebooklm auth check --test` catches.
- **Google login** — nothing local can prove it, so it reads `unverified` until a notebook is actually reached. The
  sign-in is the owner's, through the vendor CLI (`notebooklm login`); no action of the unit performs it.
