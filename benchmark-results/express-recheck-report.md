# CloneProof Setup Verification Report

## Project: express

- **Project folder:** `cloneproof-bench-express` (local benchmark clone)
- **Generated:** 2026-12-11T12:12:46.412Z

## Verification Summary

- **PASS:** 10
- **WARN:** 2
- **FAIL:** 0

> CloneProof performs static checks only by default. It does not install packages or execute project code during static analysis. A PASS does not guarantee that the entire project works on every Windows machine.

## Detailed Findings

| Status | Check | Finding |
|---|---|---|
| **PASS** | package.json exists and is valid | The file was found and parsed successfully. |
| **PASS** | README.md exists | A non-empty README.md was found. This first version does not judge whether every sentence is correct. |
| **PASS** | Package scripts are defined | Found scripts: lint, lint:fix, test, test-ci, test-cov, test-tap. |
| **PASS** | README npm commands match package.json | Checked documented script(s): npm run test. |
| **PASS** | Local script files exist | No missing local files were detected in simple Node.js script commands. |
| **PASS** | Node.js version is documented | Found a version declaration: >= 18. |
| **PASS** | Exact Node.js version declarations are consistent | No conflicting exact Node.js versions were found in the available declarations. |
| **PASS** | Node.js version declarations are compatible | No conflicts were found between exact Node.js versions and version ranges. |
| **PASS** | Node.js version compatibility | Installed Node.js 24.22.0 satisfies the required range >= 18 from package.json engines.node. |
| **WARN** | Dependency lockfile exists | Found 44 direct dependency declaration(s) but no common lockfile. A committed lockfile helps make clean installs repeatable. |
| **WARN** | Declared dependencies are installed | Could not find these declared packages in node_modules: accepts, body-parser, content-disposition, content-type, cookie, cookie-signature, debug, depd, encodeurl, escape-html, etag, finalhandler, fresh, http-errors, merge-descriptors, mime-types, on-finished, once, parseurl, proxy-addr, qs, range-parser, router, send, serve-static, statuses, type-is, vary, after, connect-redis, cookie-parser, cookie-session, ejs, eslint, express-session, hbs, marked, method-override, mocha, morgan, nyc, pbkdf2-password, supertest, vhost. Run npm install and check again. |
| **PASS** | Scripts reviewed for common Windows shell issues | No common Unix-only command patterns were detected. This does not prove every script will work on Windows. |

## Recommended Next Steps

1. Review each WARN finding and decide whether it applies.
2. Inspect test errors and verify dependencies and configuration where relevant.
3. Test in a clean Windows environment before claiming Windows compatibility.
