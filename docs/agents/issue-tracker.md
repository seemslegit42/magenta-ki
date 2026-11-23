# Issue tracker: GitLab + Linear

Issues and specs for this repo live in **GitLab Issues** (primary) and **Linear** (triage/planning). Use the `glab` CLI for GitLab operations.

## GitLab (primary)

- **Create an issue**: `glab issue create --title "..." --description "..."`
- **Read an issue**: `glab issue view <number> --json`
- **List issues**: `glab issue list --state opened --json`
- **Comment on an issue**: `glab issue comment <number> --body "..."`
- **Apply / remove labels**: `glab issue update <number> --label "..." / --unlabel "..."`
- **Close**: `glab issue comment <number> --body "..."` then `glab issue close <number>`

Infer the repo from `git remote -v`; `glab` does this automatically when run inside a clone.

## Linear (triage & planning)

- Linear is the **triage surface** — issues are synced or mirrored from GitLab to Linear for planning, prioritization, and assignment.
- Team uses Linear for sprint planning, backlog grooming, and capacity management.
- When a skill says "publish to the issue tracker": create in **GitLab**, then ensure it appears in **Linear** (via sync or manual entry).
- When a skill says "fetch the relevant ticket": read from **Linear** for planning context, **GitLab** for authoritative issue state.

## Pull requests as a triage surface

**PRs as a request surface: no.** (Set to `yes` if this repo treats external PRs as feature requests.)