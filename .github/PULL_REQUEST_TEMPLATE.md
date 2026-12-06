<!-- PR title follows Conventional Commits: feat|fix|docs|chore|refactor(scope): summary -->

## What and why

<!-- What does this change, and what problem does it solve? Link the issue: closes #NNN -->

## Checklist

- [ ] Linked to an issue or discussion (for non-trivial changes)
- [ ] Tests added or updated where behavior changed
- [ ] Schema changes come with a new migration; committed migrations are untouched
- [ ] New environment variables are in `packages/config/src/env/` (gathered by `schema.ts`), and `.env.example` is regenerated (`bun run docs:env`)
- [ ] No API keys, secrets or personal data in code, fixtures or logs
- [ ] My contributor agreement with Cyryx Labs LLC ([CLA.md](https://github.com/CyryxLabs/Orbit/blob/main/CLA.md)) is signed
