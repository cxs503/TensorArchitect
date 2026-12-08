# Advanced MEP calculation tools

These two production tools execute bounded hydraulic and electrical calculations from explicit, sourced inputs. They do not select Chinese-code coefficients, infer supply conditions or certify an engineering design. No real project data appears in the examples or validation artifacts.

The existing BIM `solveMepNetwork` already handled looped networks with fixed pressure boundaries. This change exposes a professional production workflow and extends the supported physics with explicit pump curves and pressure-dependent outlets. It reuses the existing Darcy–Weisbach/Colebrook fluid-loss kernel, rather than presenting that pre-existing kernel as a new feature.

## API and integration

`dist/core/mep-advanced-tools.js` exports:

- `listMepAdvancedTools()` — detached descriptors, examples, references, limitations, bindable numeric input/output units.
- `runMepAdvancedTool(toolId, input)` — synchronous calculation; production-compatible `results`, `tables`, `diagrams`, `quantities`, `issues`, sources and limitations.
- `MEP_ADVANCED_VERSION` and `MEP_ADVANCED_LIMITS`.

The IDs are `plumbing.hydraulic-network` and `electrical.short-circuit-coordination`. Root integration should register descriptors and dispatch these IDs in the production catalog, Agent tools and UI. Each returns `calculated`, `requires-review` or `requires-correction`. Input/schema/topology errors throw with an explicit code/path. Missing physics and numerical failure are never replaced by synthetic success. Every result retains `sourceEvidenceVerified`, `engineeringApproved`, `regulatoryComplianceChecked` and `readyForConstruction` as `false`.

Numeric paths advertised by descriptors can be linked to other tasks. Variable-exponent resistance and emitter coefficients deliberately have no fixed bindable unit: their units depend on the explicit exponent. Their meanings are stated in `inputUnits` and below.

## 1. Hydraulic network, pump curves and outlets

### Physical model

Each node has an explicit elevation. A reservoir fixes total hydraulic head `H` in metres. A junction has an explicit simultaneous volumetric demand and may also have a pressure-dependent outlet. Pipe ends define hydraulic connectivity; geometrical line crossings do not create hidden tees.

For every junction:

```text
sum(outgoing signed Q) + prescribed demand + emitter flow = 0
```

For a passive link:

```text
H(from) − H(to) = h_loss(Q)
```

Circular physical pipes use Darcy–Weisbach, the exact circular Hagen–Poiseuille laminar resistance, implicit Colebrook turbulent friction, and the platform's explicitly flagged smooth interpolation at Reynolds numbers 2,000–4,000. Pressure is gauge pressure `rho * g * (H − elevation)`. Local loss coefficients, dimensions, roughness, density, dynamic viscosity and gravity are all required inputs.

An alternative explicit link has `h_loss = r Q |Q|^(n−1)`, where `n` is explicitly 1 or 2 and `r` is a sourced resistance in `m/(m³/s)^n`. It is useful for validated component or laboratory resistance; it is not an automatically selected pipe sizing method.

A pump uses an explicitly supplied quadratic curve:

```text
head gain = shutoffHeadM − coefficientMPerFlowSquared * Q²
```

The curve coefficient has units `m/(m³/s)²`. The valid flow interval and overall electric-to-hydraulic efficiency are required. The tool calculates hydraulic power and input electric power only when the final forward-flow operating point lies within the published interval and has nonnegative head gain. The numerical iteration uses an odd signed extension of the flow-dependent curve term; final reverse-flow, negative-gain or out-of-domain roots are marked physically inadmissible, with power set to `null`. The solver does not silently close valves or turn pumps off.

An outlet uses:

```text
Q_emitter = C * max(H − elevation − thresholdHeadM, 0)^n
```

`C` has units `(m³/s)/m^n`; `n` and threshold are explicit. This can represent a supplied sprinkler/orifice/leak characteristic. The tool does not choose sprinkler K-factors, layouts, design areas or fire-code operating conditions. A deficient fixed-demand pressure remains a failure; prescribed demand is not quietly reduced to force compliance.

### Numerical treatment and output

The solver inverts each monotone link equation, assembles a nodal Jacobian and uses a scaled positive-definite solution with backtracking. Zero-head quadratic slopes are regularized only in the Jacobian; the final equations and residuals retain the exact supplied physical law. Each connected component must contain a fixed-head boundary. Isolated nodes, invalid link endpoints, singular systems, unbracketable flow and non-finite values are rejected.

The final result separately records numerical convergence, physical admissibility, continuity residual in m³/s, link energy residual in m, global continuity, global hydraulic power balance, iteration history, boundary supply, signed flows, actual pressure and all explicit pressure/velocity comparisons. Iteration-limit/stalled results retain their last values but clearly identify them as unusable non-converged iterations. A negative supply at a lower fixed-head boundary means water flows into that boundary.

Limits: 120 nodes, 300 links, 500 maximum iterations, 8 MiB strict JSON. The model is steady, isothermal and incompressible; transients, cavitation, pressure-control/check-valve state changes, water quality and full firefighting design remain outside its scope.

## 2. Balanced three-phase short circuit and time-current envelopes

### Fault calculation

Every scenario supplies its own voltage factor, source positive-sequence resistance and reactance. Each circuit supplies its per-phase impedance, parent node and a sourced resistance multiplier for each scenario. All impedances must already be referred to the same voltage side. No source contribution, transformer correction or hot-cable factor is inferred.

For a radial fault path:

```text
Z = Z_source + sum(Z_branch)
I_complex = (voltageFactor * lineVoltageV / sqrt(3)) / Z
I_RMS = |I_complex|
```

Both real and imaginary current components are reported. The positive-sequence network uses nonnegative resistance/reactance and excludes zero total/source impedances, loops and disconnected circuits. The calculated extrema are explicitly extrema of the supplied scenarios, not automatically statutory maximum/minimum currents.

Each protective device is at its circuit's sending end. Its breaking-capacity comparison therefore uses the fault current at that installation node. Using the smaller remote cable-end current would understate this duty. Remote-end current is used to evaluate the stated primary protection clearing time.

### Complete stated interval, not endpoint sampling

The supplied curve must contain increasing current values and nonincreasing time bounds: earliest upstream operation and latest full downstream clearing. Curves must explicitly be applicable to non-current-limiting time-delayed devices. The product uses piecewise log-log interpolation and never extrapolates outside the supplied current range. Missing curve coverage yields `not-covered` and prevents an all-checks-passed result.

For each adjacent protective pair, the tested current interval extends from the lowest downstream descendant fault current across the supplied scenarios to the largest current at the downstream device's installation point. The algorithm checks the entire stated interval. It partitions at both curves' knots and evaluates endpoints plus interior stationary points of the difference between their power-law segments. It reports the actual minimum time separation, its current and the explicit required-margin difference.

This numeric comparison is not a manufacturer's selectivity certification. It does not establish current-limiting/instantaneous device coordination, Icw, energy selectivity, cable thermal withstand, peak making capability, backup protection, earthing-fault protection or automatic-disconnection compliance. `selectivityCertified` and `manufacturerPairTestVerified` stay false even when all supplied arithmetic checks pass.

Limits: 200 circuits, 12 explicit scenarios, 100 points per protection band, 8 MiB strict JSON.

## Verification and reproducibility

Run deterministic closed-form, failure and data-integrity checks:

```sh
node --test tests/mep-advanced-tools.test.mjs
```

Run actual independent references with the pinned engineering environment:

```sh
python scripts/validate-mep-advanced-independent.py
```

The script runs the product to produce fresh synthetic inputs/results, checks source hashes before/after, invokes the EPA EPANET 2.2 native engine through WNTR, builds an independent complex nodal-admittance network with SciPy's general LAPACK solver, and numerically minimizes protection-curve intervals with NumPy interpolation/SciPy scalar optimization. It exits nonzero on a failed comparison. `docs/mep-advanced-independent-validation.json` records versions, source/case hashes, per-case errors, explicit predefined tolerances and limitations.

The acceptance set contains 28 Node tests, six independent EPANET networks, three electrical networks with 23 scenario/node faults, and seven independently minimized protective pairs. EPANET fixtures include multiple reservoirs, a reverse-flow loop, three independent loops, a laminar pipe, an explicit quadratic pump and a pressure-dependent outlet. Node tests additionally cover exact parallel-pipe splitting, a nonzero outlet threshold and non-square-root exponent, hydrostatics, invalid pump direction/range, inadequate pressure, non-convergence, incomplete protection curves and an interior time-margin minimum.

In the recorded independent run, the maximum EPANET flow difference normalized by network flow was approximately 0.159%; maximum head difference normalized by actual head change was approximately 1.021%. Both are below the predefined 2% tolerance for implicit Colebrook versus EPANET's approximation and EPANET's float32 output. The largest complex-current component error was approximately 6.27e-16, below 1e-10. The largest independently minimized time-envelope error was approximately 1.12e-16, below 1e-8. These are software/physics verification measurements for the stated synthetic cases, not accuracy claims for all real systems.

### Retained reference failure

The first independent electrical audit failed its own Kirchhoff residual checks, with a maximum normalized residual over 152. The failed report is retained at `docs/mep-advanced-reference-initial-validation.json`. Investigation reproduced the error in the pinned SciPy 1.17.0 default structure selection for a complex-symmetric, non-Hermitian matrix. Explicit `assume_a="gen"` and an independent NumPy solve both satisfied the equations; the reference now explicitly uses general LU. The product calculation and comparison tolerances were unchanged. This is why reference solvers also need equation-residual checks.

The WNTR API also rejects exactly zero pipe roughness even for a laminar pipe. Its comparison fixture therefore supplies the same positive synthetic roughness to both solvers; the laminar solution is independent of roughness. A separate closed-form Node test still uses zero roughness.

## Primary technical references

- US EPA, [EPANET 2.2 network model](https://usepa.github.io/EPANET2.2/3_network_model.html): physical link/flow/head/pump/outlet definitions.
- US EPA, [EPANET 2.2 analysis algorithms](https://usepa.github.io/EPANET2.2/12_analysis_algorithms.html): conservation, low-flow numerical handling and explicit convergence tests.
- Schneider Electric, [three-phase short-circuit current at a point in an LV installation](https://www.electrical-installation.org/enwiki/3-phase_short-circuit_current_(Isc)_at_any_point_within_a_LV_installation): series positive-sequence resistance/reactance calculation.
- ABB, [standard requirements for selectivity](https://new.abb.com/low-voltage/solutions/selectivity/focus-on/standard-requirements): operation/clearing envelopes and the limitations of characteristic comparisons for high-current or instantaneous operation.
- SciPy, [`scipy.linalg.solve`](https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.solve.html): general, symmetric and Hermitian solver selection.

These references support the implemented calculation methods; they do not identify the current Chinese-code applicability or project-specific design criteria, which must be separately sourced and reviewed.
