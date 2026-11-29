# Claude implementation handoff

You own **PR-B: Register, merchant experience, PWA and visual system**.

1. Read AGENTS.md, docs/parallel-delivery.md and docs/api-contract.md.
2. Implement the linked GitHub issue titled "PR-B · Claude · Full retail UX, PWA and admin frontend".
3. Work only on feat/pr-b-claude-retail-experience. Keep apps/web/** and packages/ui/** as primary files.
4. PR-A owns all server API, domain, DB migrations and shared Zod schemas. Align against docs/api-contract.md and report necessary contract changes instead of implementing your own insecure mock backend.
5. Preserve polished Warm Minimal aesthetics, responsive desktop/tablet/mobile register, WCAG-friendly interactions, true dark mode, keyboard and barcode workflows.
6. Demo mode MUST be unmistakable. Live mode needs the real session and API, not local fake state for financial operations.
7. Prioritize customer flows, merchant operations and offline UX in the task acceptance criteria. Add Playwright and component tests.
8. If using coding automation, start it explicitly; merely opening an issue or PR does not run an agent.
