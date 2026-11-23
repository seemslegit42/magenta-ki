# Domain Docs: Mintlify

This repo uses **Mintlify** for documentation. The engineering skills should consume domain documentation as follows:

## Before exploring, read these

- **Mintlify docs site**: The authoritative source for domain concepts, API references, and guides. URL: configured in `mint.json` at repo root.
- **`GLOSSARY.md`** at the repo root (if present): local term definitions that may not yet be in Mintlify.
- **`docs/adr/`**: Architecture Decision Records for significant technical decisions.
- **Mintlify navigation structure**: The sidebar/categories in Mintlify reflect the domain boundaries — use them to understand context separation.

## File structure

```
/
├── mint.json                 # Mintlify config (source of truth for doc structure)
├── GLOSSARY.md               # Local term definitions (supplement to Mintlify)
├── docs/adr/                 # ADRs (numbered: 0001-title.md)
│   ├── 0001-*.md
│   └── ...
├── docs/agents/              # Agent-specific configs (this folder)
└── src/                      # Application code
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in **Mintlify** (primary) or `GLOSSARY.md` (local supplement). Don't drift to synonyms the docs explicitly avoid.

If the concept you need isn't in Mintlify or the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_

## Mintlify-specific notes

- **API references** in Mintlify are generated from OpenAPI specs (`contracts/openapi/webos.v1.yaml`) — prefer those for endpoint/contract details.
- **Versioned docs**: Mintlify supports versioning; check the version dropdown when referencing docs.
- **Edit links**: Mintlify pages show "Edit this page" links pointing to the source (usually the repo) — use them to trace back to source files.