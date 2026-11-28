---
paths:
  - "docs/**"
  - "*.md"
---

# Documentation rules

- Check the authority map in `docs/README.md`; edit the authoritative document and link to it from others instead of duplicating facts.
- Keep the header line (`Doc version`, `Last reviewed`, status) current; bump the doc version (major/minor/patch semantics in `docs/README.md`).
- Mark statements DOCUMENTED / IMPLEMENTED / VERIFIED accurately. Never describe documented features as implemented.
- Prices: VERIFIED (source + date) vs ESTIMATE. Third-party API capabilities: "to verify" unless verified with a date.
- Terminology from `docs/GLOSSARY.md`; agent task statuses (`QUEUED`…) differ from engineering task statuses (`NOT_STARTED`…).
- No empty sections or placeholders; unresolved items become open decisions (`OD-xxx`) in `docs/DECISIONS.md`.
- Task status changes happen only in `docs/TASKS.md`; reflect progress in `docs/CURRENT.md` and `docs/PROJECT_STATUS.md`.
- No completion dates for future work.
