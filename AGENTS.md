# Agent notes

## Branches

- `develop` is the integration branch. Branch from `origin/develop` and open PRs into `develop`.
- `main` only receives release merges from `develop` and is usually behind. Never base work on `main`.
- Run `git fetch` before branching, so `origin/develop` is current.

## Commits

- Always use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, e.g. `refactor(web): move shared code out of screens`, `fix(api): …`, `docs: …`.

## Migrations

- Alembic revisions are numbered sequentially (`0001`, `0002`, …). Before adding one, look at the latest revision on `origin/develop` and set `down_revision` to it.
- After adding one, `alembic heads` must show exactly one head.
