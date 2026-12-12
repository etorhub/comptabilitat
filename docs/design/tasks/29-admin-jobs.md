# 29. One jobs table

Status: ready
Depends: none
Touches: src/routes/jobs/
Screen: Administració

Story: `SCREENS.md` §8, Tasques. Route: `/administracio/tasques`.

## Do

One table: Tasca, Horari, Darrera execució, Estat, Executa. A run started by hand is in the same history as a scheduled run. "Cap error en 24 h" when that is true. The shell command moves to a details line, not the subtitle.

## Do not

Do not put `bun run jobs` or any other developer command in the subtitle. Do not add a second list of the same runs. Polling stays on the existing bounded poll.

## Done when

- There is one table, and a manual sync appears in it.
- The visible subtitle has no developer command.
- The 24-hour line matches the runs.

## Verify

On `/administracio/tasques`, run a job and see it in the same history. The subtitle can be read without knowing the repository.
