\# Benchmark 2: Express



\- Repository: https://github.com/expressjs/express

\- Commit: 1c6f1b0fe4000977b9a7b4f34097e4d527dd9824

\- Project version: 5.3.0

\- Project type: Node.js web framework

\- CloneProof result after wording fix: 6 PASS, 2 WARN, 1 FAIL

\- Dependencies installed: No

\- Project scripts executed: No

- README finding: The flagged `npm start` command belongs to the README tutorial for a separately generated application, not the Express repository itself. This was an initial false positive.

\- Lockfile warning: No common lockfile found at the repository root.

\- Missing dependencies warning: Expected because dependencies were not installed for this static-only benchmark.

\- Limitation: One additional repository does not establish overall detection accuracy.


## Recheck: December 11, 2026

- Repository commit: 1c6f1b0fe4000977b9a7b4f34097e4d527dd9824
- Project version: 5.3.0
- CloneProof result: 10 PASS, 2 WARN, 0 FAIL
- Dependencies installed: No
- Project scripts executed: No
- README command finding: The updated analysis recognizes the documented `npm run test` command.
- Remaining warnings: No common lockfile found; declared dependencies are not installed.
- Report: `express-recheck-report.md`
- Method: Static analysis only.
- Limitation: This is a recheck of one repository, not a measurement of overall detection accuracy.
