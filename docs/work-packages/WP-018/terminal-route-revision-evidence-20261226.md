# Authored ceiling terminal: declared service revision evidence (2026-12-26)

WP-015/018; REQ-010/021/023/024; SCN-003/004/008. Claim #54, comment 8078531100. Fixed base 37d01015b61a22f02f5e6671f309eba31ee7c408. Existing #644 is merged; PR run 51261350088 and base push run 51274599658 completed success.

## Defect and narrow correction
The existing terminal receiver consumes the duct receiver's checked room volumes but discards its per-room checks after deciding scopeClear. The revision snapshot contains terminal obstacles only when a terminal is bound. A same-status route move can therefore be absent from the revision record of a room without a terminal. Preserve the actual existing finished/target route checks (local endpoints, zone, source, wrapping, clearance, status and witnesses) as serviceChecks in the room manifest and before/after snapshots. All quantities and review decisions are unchanged. This records recalculated evidence, not a new geometric engine or a complete dependency graph. All selected rooms on the affected floor are rechecked; unaffected levels should remain equal. The ceiling-only DXF does not depict route geometry and need not change its room primitives for this edit. New manifest field is additive; integration owner must verify consuming tools and output-size constraints.

## Public synthetic regression and independent reference
Reuse existing native two-floor source replay with explicitly declared duct cross-section 0.4 x 0.2 m, centre height 3.05 m, wrapping 0.02 m, required clearance 0.03 m. Independently edit floor 0 by -0.05 m and floor 1 by -0.10 m in separate copies, preserving original bytes, fixed conditions and cost rates. Rebind project revision and digest. No new actual project information.

Actual independent integer-millimetre calculation executed with Python: bare vertical gap = centre - half-height - ceiling; wrapped gap = bare - wrapping; vertical clearance margin = wrapped - declared allowance. Results:

| Ceiling (m) | Route move (m) | Bare gap before/after (m) | Wrapped gap before/after (m) | Clearance margin before/after (m) |
|---|---|---|---|---|
| 2.50 | -0.05 | 0.45 / 0.40 | 0.43 / 0.38 | 0.40 / 0.35 |
| 2.60 | -0.10 | 0.35 / 0.25 | 0.33 / 0.23 | 0.30 / 0.20 |

Both vertical separations stay positive. The new native regression asserts actual receiver witnesses for the route-crossed room, evidence changes for both rooms on the selected floor (including unbound-terminal room), unchanged other floor, identical finish quantities and totals, no room drawing geometry change, current manifest equality, JSON digest, stale revision rejection, immutable prior input and no engineering approval. Two separate edit cases in one synthetic project family; not independent building-use validation.

Reproduce from repository root:
- node --test tests/mep-layout/authored-ceiling-terminal.test.mjs
- node --test tests/interiors/reviewed-floor-finish-handoff.test.mjs
- npm run plan:check
- npm run plan:render -- --check

Native git ls-remote failed: Could not resolve host github.com. Connector readback performed; full native regression and plan checks not executed locally, exact PR CI required. No new workbench action, shared registry, target CAD/BIM client, private project, merge or deployment. No formal approval. Inputs use existing normalized metric BIM, fixed finishOptions, routes and terminals. Result is existing ceiling-terminal-revision.json plus current manifest and ceiling DXFs/CSV. Next integration review: expose evidence in current task receiver, then verify actual client and independent project families; fittings, service-to-service checks, access routes and complete coverage remain unsupported.
