# Dynamic sensible thermal networks and energy bridge

This implementation adds an actual time-dependent physical calculation to the existing interval energy ledger. It solves explicitly supplied room and construction heat capacitances, conductances, outdoor air exchange, sensible heat gains and thermostat capacity constraints. It then passes the computed delivered sensible service to the existing equipment/photovoltaic/purchased-energy/carbon calculation.

It is a reduced RC model. It is not an EnergyPlus implementation, an independently certified building simulator, a national building energy code check, or a complete HVAC design procedure. The examples are synthetic and contain no private project information.

## Delivered API

`dist/core/building-thermal-tools.js` exports:

| Export / tool | Behavior |
|---|---|
| `normalizeBuildingThermalInput(input)` | Strict input, units, references, calendar timestamps and complete chronological boundary conditions. |
| `simulateBuildingThermal(input)` | Coupled transient solution, bounded thermostat control, heat balance, actual period coverage, explicit timestep refinement and retained failure diagnostics. |
| `buildThermalOperationalEnergyInput(result, accounting)` | Maps an already computed, complete, converged result to the existing energy input schema, preserving actual time boundaries and sensible service. This helper does not authenticate arbitrary caller-provided JSON. |
| `hvac.building-thermal.simulate` | Production tool for thermal calculation and tables/thermal graph/calculation book data. |
| `energy.building-thermal.account` | Production tool that always performs the thermal calculation itself before energy accounting; it does not accept a caller's precomputed result as verified. |
| `listBuildingThermalTools()` / `runBuildingThermalTool(id, input)` | Production integration contract, complete input examples, unit mappings, method references, results, issues, tables and diagram. |

The two descriptors and dispatch are registered through `production-tools.js` and the agent tool catalog in the integration checkout. This module keeps those shared registration changes outside its own implementation files.

Examples:

- `examples/engineering/building-thermal-network.json`
- `examples/engineering/building-thermal-energy.json`

### Delivery treatment of raw time series

`thermal-period-series` carries `drawingPolicy: "report-only"` and an explicit Chinese `drawingReason`. Its complete interval rows belong in the result JSON, calculation-book HTML and table CSV, with the policy and reason recorded in `tables-index.json`. They are not converted into one or more A3 sheets for every hour. There is no row sampling or silent truncation. The ordinary drawing tables still include building period totals, simultaneous heating/cooling peaks, energy and control residuals, coverage, zone service/temperature/unmet summaries and timestep comparisons.

The single-room, 8,760-row annual **data-volume** check runs both tools and the actual energy bridge. It verifies the complete interval count, `checkJSON` with its default 1,200,000-item limit and both 64 MiB calculation and 32 MiB drawing-input byte limits. This check does not establish that arbitrary multi-room annual results or every input/source-text size fit those boundaries. The final production ZIP has separate aggregate size limits; its packaging must also be exercised by the integration gate.

Run `node scripts/validate-building-thermal-annual-volume.mjs --output docs/validation/building-thermal-annual-volume-v020.json` for the actual boundary check. This report also measures the generic standalone calculation book. At the implementation baseline, the fully embedded annual HTML is approximately 74 MB because its complete input and result histories are pretty-printed and escaped. This is recorded as a remaining integration concern for the 128 MiB aggregate production-package limit, rather than being mislabeled a successful annual ZIP delivery. A package may store full raw inputs/results once and link those files from its calculation book while still including every interval in the HTML table and CSV.

The subsequent actual integration run resolved that package-size concern using same-task links to the complete input/execution data and compact serialization of large JSON files. The full `createProductionDelivery` chain was then run with all 8,760 original thermal and accounting records. It generated a 98,362,805-byte ZIP with 34 members, five complete CSV tables, seven CAD sheets and a 1,777,121-byte HTML calculation book. The book still contains the complete hourly table; its three relative links resolve to real package members. The raw hourly table has zero CAD page references, while summaries, simultaneous peaks and residuals have actual drawing references.

The Node full-chain check passed 11 checks. An independent Python standard-library reader passed 12 archive/content checks, including all member CRCs, all manifest SHA-256 values/lengths, the exact archive member set, full original input preservation, every CSV cell, every HTML table row and the actual HTML link targets. This is a single-room annual **data-capacity and delivery-integrity** acceptance using an adiabatic synthetic zone. It is not a validation of actual annual weather, a real building, an arbitrary large annual model, or energy-code compliance. Exact tested source-file hashes and archive digest are recorded in `docs/validation/building-thermal-annual-delivery-v020/`.

Reproduce the integrated check using an empty output directory:

```bash
node scripts/validate-building-thermal-annual-delivery.mjs --output /tmp/thermal-annual-delivery-check
```

The optional `--project-root` points to a separate integration checkout for read-only imports; the default uses the repository containing the script. All generated artifacts are written only under the requested output directory. The Python verifier uses only the standard library, independently of the platform ZIP implementation.

## Physical model

For thermal node i, with heat capacity C in J/K and symmetric conductance G in W/K:

```
C_i dT_i/dt = Σ_j G_ij(T_j − T_i) + Σ_b G_ib(T_b − T_i)
              + Q_internal,i + Q_solar,i + Q_HVAC,i
```

Nodes have positive heat capacities and explicit initial temperatures. `zone` nodes additionally carry floor area and thermostat controls. `mass` nodes represent separate construction or internal thermal storage. A mass can connect to multiple zones or boundaries; internal exchanges are equal and opposite. A boundary prescribes temperature without adding another storage node. A series zone-to-wall and wall-to-outdoor resistance is modeled with two separate conductances and a wall mass, not by duplicating the whole-envelope U×A value on both edges.

Envelope parameters and capacitance reduction are user inputs with provenance. There is no material-property database, automatic multilayer condensation, inferred default wall assembly, or automatic tuning of a zone capacitance multiplier. A perfectly isolated thermal storage node is permitted mathematically. The calculation does not silently add an outdoor connection to it.

Each input interval has complete explicit records for every declared boundary, thermal node gain, air exchange, solar aperture and zone controller. Missing rows or intervals, overlaps and duplicate references are rejected. Boundary conditions are constant in each supplied interval; substepping does not reconstruct missing intra-interval weather or occupancy variation.

### Ventilation and infiltration

Each explicitly declared balanced air exchange contributes:

```
G_air = density × specific_heat × volume_flow × (1 − sensible_recovery_effectiveness)
Q_air = G_air × (boundary_temperature − room_temperature)
```

Use separate air-exchange records to distinguish unrecovered infiltration from heat-recovered ventilation. All flows and recovery effectiveness are explicit in every interval, including zero values. This assumes balanced sensible exchange with a specified temperature boundary. It does not solve wind/stack pressures, interzone air mass transfer, fan heat, latent loads, leakage characteristics, heat-recovery frost limits or ventilation code compliance.

### Solar and internal gains

The aperture calculation is `area × incident irradiance × effective gain factor × shading factor`, applied to the explicitly named receiving thermal node. A transmitted window gain may be allocated to multiple separately declared receiving entries when the input fractions and areas are physically justified. The module does not derive sun angles, external shadow geometry, angular glazing optics or an indoor radiative distribution. Direct `absorbedSolarW` is another explicitly supplied source and must not repeat the same solar gain. Negative `internalSensibleW` is allowed for a physically specified heat-removing process; its provenance must explain the sign.

### Thermostats and capacities

Every zone declares heating and cooling setpoints and capacities for each interval:

- A disabled mode is exactly `{setpointC: null, capacityW: 0}`.
- A finite capacity is an explicit nonnegative number in W.
- `capacityW: null` with an enabled setpoint means an explicit ideal, unlimited-capacity mode.
- A heating setpoint above the cooling setpoint is invalid.

The coupled controller applies no heating/cooling inside the deadband; outside it, it delivers the power necessary to satisfy the implicit substep-end setpoint or reaches the explicit capacity. An active finite-capacity mode may leave the room outside its target. The resulting temperature deficit, elapsed unmet time and degree-hours are retained. Heating and cooling delivered simultaneously to different rooms are separately summed; they are not netted before equipment energy is calculated.

Unmet time and degree-hours use the solved substep-end temperature and substep duration. They are discrete indicators, not exact threshold-crossing times. Abrupt setpoint changes with an ideal unlimited controller can produce a timestep-dependent startup power; the reported substep peak is not a design sizing certificate.

## Numerical method and failure behavior

For each substep the physical equation becomes:

```
(diag(C/Δt) + K) T_new = diag(C/Δt) T_old + f_boundary + Q_gains + Q_HVAC
```

The scheme is first-order backward Euler. The symmetric positive definite matrix is diagonally scaled and solved by Cholesky factorization, without an explicit full matrix inverse. Responses to individual zone heat inputs are obtained by solves with unit right-hand sides. A coupled convex dual coordinate iteration enforces the thermostat deadband and capacity conditions. It checks both power and temperature residuals against explicit user-supplied tolerances. A finite maximum iteration count does not turn a nonconverged state into a passing result.

Energy bookkeeping uses the same implicit temperatures as the solver, so boundary heat, sensible air exchange, gains, heating/cooling and changes in all thermal stores close at each substep. Both the largest substep residual and whole reported-period residual are returned. A relative residual above 1e-7 together with an absolute residual above 1e-5 J stops the numerical result. Ill-conditioned pivots, nonfinite/physically impossible temperatures, control nonconvergence and explicit computational-budget exhaustion also stop it.

Every successful calculation runs at least two time discretizations. It halves the requested maximum substep and compares:

- All node temperatures at every input interval end.
- Separate heating and cooling energies for every zone in every input interval.
- Building interval heating and cooling energies.
- Total reported-period heating and cooling energies.

Temperature and absolute-plus-relative energy tolerances and the maximum number of refinements are explicit inputs. The accepted output is the finer calculation. This comparison is a numerical consistency check; it is not a rigorous continuous-time error bound, a check of weather resolution or an assessment of model accuracy. Substep peaks and event timing are reported, but are not certified by this endpoint-temperature/energy test.

If a refinement fails, completed numeric results and the comparison remain in the result with `status: failed`. If a solve fails partway through an interval, previously completed intervals and the attempted substep temperatures, powers and residuals are retained. A failed result has no accepted timestep and cannot enter the public energy account tool. There is no silent time truncation, interval repetition or substitution of a zero load.

Bounds protect the browser/worker process: 64 thermal nodes, 32 room nodes, 20,000 input intervals, at most 120,000 node×interval entries and 60,000 room×interval entries, plus 300,000 attempted substeps and a declared numerical-operation budget across refinement passes. These limits are computational, not engineering design limits.

## Time coverage, initial state and energy mapping

The model accepts a continuous positive period of at most 366 days, with explicit time zones and valid civil dates. A complete January 1 to January 1 period in the same fixed time offset is identified as a calendar year. A different or shorter period stays a partial period. No power or energy is multiplied to imply an annual result. Actual simulated hours and any uncomputed hours after a numerical failure remain visible.

Initial temperatures come directly from the input. There is no hidden warmup or repeated design day. Even a complete calendar-year file is not established as a valid annual building simulation until its weather, schedules, initial-state treatment, construction representation and HVAC service scope have been independently reviewed.

Energy-accounting records reference thermal step IDs exactly once; their order is normalized to the computed thermal chronology. The bridge derives mean heating/cooling kW from actual integrated delivered thermal energy divided by that interval's actual duration. It derives floor area from zone areas, preserves sources and a change fingerprint, and records the thermal service boundary explicitly. A caller cannot overwrite heating demand in an accounting record.

Each record separately supplies device performance, auxiliary/end-use electrical loads, AC-side usable PV generation and purchased-electricity/heat carbon factors. The existing energy ledger then computes purchased energy, self-consumption, export, curtailment and gross-purchase carbon. It does not infer PV generation from roof area. It does not conceal capacity-induced unmet service as a valid like-for-like energy saving, and it does not invent latent service energy that the sensible model did not calculate.

## Verification actually executed

Commands in the reviewed checkout:

```bash
node --test tests/building-thermal.test.mjs
python scripts/validate-building-thermal-independent.py --output docs/validation/building-thermal-independent-v020.json
```

The Node tests cover analytical free decay, constant gains, heating/cooling balances, explicit finite capacity and unmet service, ventilation/recovery, solar gain multiplication, isolated interzone conservation, coupled opposing thermostats, a series envelope, continuous state across changed schedules, leap-year coverage, refinement/control/budget failures and strict references/inputs. They also exercise the complete thermal-to-energy bridge.

The independent Python program uses **independently entered physical matrices** and SciPy's continuous matrix exponential, not a Python translation of this module's implicit stepping. It also uses independent steady-equilibrium and capacity-limited continuous closed forms. The checked report records package versions and the module SHA-256.

Observed independent three-node maximum temperature errors were 0.0045237671, 0.0022641648, 0.0011326537 and 0.0005664698 K for actual steps of 60, 30, 15 and 7.5 s. Error ratios were 1.99798, 1.99899 and 1.99950, consistent with the implemented first-order time integration. The corresponding maximum relative substep energy residual remained below 3.13e-12.

The independent coupled steady control case requires 1,400 W heating in one room and 360 W cooling in the other. Both services were separately recovered. In a different run with the first room limited to 1,000 W, the continuous solution gives 19.6285546038 °C at one hour and 0.3409635975 kWh of cooling in the other room. At 7.5 s, temperature error was 0.0000537837 K and cooling-energy error 0.0000358558 kWh; the heating deficit remained reported.

These tests verify this bounded mathematical implementation. They do not establish geometry derivation, weather calibration, complete HVAC physics, compliance with Chinese design standards, or readiness to construct an actual building.

## Primary method references

- U.S. DOE, [EnergyPlus 26.2 Engineering Reference — Basis for the Zone and Air System Integration](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/2.1-basis-for-the-zone-and-air-system-integration.html). Physical sensible heat balance; the present reduction and integration algorithm are independently implemented.
- U.S. DOE, [EnergyPlus 26.2 Engineering Reference — Ideal Loads Air System](https://energyplus.readthedocs.io/en/v26.2.0/guides/engineering-reference/17.6-ideal-loads-air-system.html). Service, capacity and energy distinctions; this implementation does not reproduce that full system.
- SciPy, [official `scipy.linalg.expm` documentation](https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.expm.html). Independent matrix-exponential reference implementation used only during verification.
