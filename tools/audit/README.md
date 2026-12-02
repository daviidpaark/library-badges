# Page audit

Walks a list of pages in your own browser and reports what it sees to this computer. It only opens, scrolls and reads pages, apart from opening Library Badges' own page list.

1. `node tools/audit/audit.mjs serve check`
2. Open http://127.0.0.1:8766/ and install the audit script from the link there (again after each `serve`, or after changing a list).
3. Reload that page and click **Start**. Keep the tab in front. If a site asks for a human check, pass it or click **Skip**. A stopped run can be resumed from the same page.
4. `node tools/audit/audit.mjs report check`, then delete the audit script.

The lists are in `sets/`, as `[kind, address]` pairs. Several can run together when their modes match (`serve check local`).

- **check** looks at pages Library Badges supports: links it doesn't list, marks that are stretched, covered, invisible or doubled, and what the counter sits on. A listed link isn't proof of a correct match.
- **scout** collects an unsupported site's markup: its kinds of links, where they sit, sample markup, and the IDs it exposes.
- **review** is for testing a change by eye: each page shows what to look for (a third entry in the list), with **Looks right** and **Something's off** buttons and an optional note. A fourth entry can hold a probe, the body of a function run on the page when you answer, whose result comes back with your answer (for measuring layouts that can't be loaded here). `sets/review.json` holds the current round and isn't committed.

`sets/local.json` is for your own servers and isn't committed, and neither is `sets/review.json`. Results go to the system's temporary folder. They include text from pages as you see them, so don't publish them.

Set `AUDIT_PORT` to use another port.
