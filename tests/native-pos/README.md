# Native POS automation boundary

The Windows POS is a native WinForms executable, not a browser page. Playwright tests cover the WebApp and shared API/integration flows; they must not attempt to drive the POS window through browser selectors.

Native POS scenarios from `docs/testplan.md` should be implemented with a Windows UI Automation driver (recommended: FlaUI; alternative: WinAppDriver/Appium) once that runner is installed on the test machine. The existing `pos-windows/build.ps1` `--self-test` remains the deterministic build/checkout smoke gate until the native driver is provisioned.

The repository also includes `ui-training-smoke.ps1`, a Windows UI Automation smoke test that drives the training-mode WinForms window directly. It verifies product selection, SKU search selection, cash payment, UPI payment, split cash/UPI payment, measured grocery quantity, service checkout, sale completion, and the rendered receipt preview without changing live branch/register data. Run `npm run test:pos:self-test` first, then `npm run test:pos:ui-smoke`.

`ui-register-pin-smoke.ps1` covers owner/manager register authorization, saved offline-PIN unlock, and shift-closed startup. It creates a uniquely named test register through the UI, verifies it through the POS admin API, then revokes it in cleanup. Run `npm run test:pos:self-test` first, then `npm run test:pos:register-ui-smoke` with the local backend available.

`ui-offline-shift-sync-smoke.ps1` covers opening a shift, recording cash in/out with reasons, switching the register offline, completing a cash sale, resuming sync, verifying the sale and synchronized movement payload in shared reporting, and closing the shift with exact cash reconciliation. It uses a temporary paired register and revokes it during cleanup. Run `npm run test:pos:self-test` first, then `npm run test:pos:offline-ui-smoke` with the local backend available.

`ui-returns-smoke.ps1` covers a receipt-backed cash refund, stock restoration, and an offline return request that is synchronized for manager review. It uses a temporary paired register and revokes it during cleanup. Run `npm run test:pos:self-test` first, then `npm run test:pos:returns-ui-smoke` with the local backend available.

`ui-supervisor-override-smoke.ps1` pairs a temporary manager-authorized register, exercises the zero-stock manager approval prompt, records an approval reason, restores stock, and revokes the register. Run `npm run test:pos:self-test` first, then `npm run test:pos:supervisor-ui-smoke` with the local backend available.

`storage-permission-smoke.ps1` applies a temporary ACL that denies the current Windows user write access to an isolated POS storage directory, then verifies the executable rejects the directory without reporting a false save. The POS self-test also simulates a quota-like partial write and verifies atomic receipt cleanup. The ACL is removed and the directory is deleted in `finally` cleanup. Run `npm run test:pos:storage-permission-smoke` after `npm run test:pos:self-test`.

`lost-response-smoke.ps1` compiles an isolated native fault-injection harness. It queues two offline sales, simulates an outage, drops the first server acknowledgement after commit, and verifies both receipts remain pending, retry idempotently, and produce exactly two stock deductions. It records sanitized event evidence and revokes its temporary register during cleanup.

Required native suites:

- PIN unlock and register pairing
- Offline checkout, receipt, cash/UPI/split payments
- Returns/refunds and stock restoration
- Cash in/out and shift open/close
- Sync retry, duplicate prevention, and outage recovery

Run all maintained native suites with `npm run test:pos:all`; the gate includes the ACL-denied storage smoke.
