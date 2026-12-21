# Paired native metering profiles: keep alternate source evidence

WP-015 / REQ-024 / SCN-008. Fixed base 5dec522bb2530cf992975536aa19882d291cc514. Independent public synthetic interface fixture, not actual native CAD or project approval. Integration follow-up #54.

Two rectangular source references 6 m x 4 m, 0.1 m parallel displacement. Each area 24 m², overlap analytically 23.4 m², each exclusive strip 0.6 m², symmetric difference 1.2 m². Selected model and replay ring coincide; alternate remains unresolved. No area-text selection. Missing alternate, bad perimeter and falsely declared zero difference previously permitted caller-confirmed cost. Revised receiver retains both source handles, coordinates, layer (when present), area/perimeter, candidate geometric-difference receipt and explicit unresolved adoption. It checks scalar conservation and geometric equivalence; it does not replace native polygon intersection, provenance replay or professional confirmation. Distinct or conflicting evidence blocks confirmation but preserves the candidate finish calculation. Equal equivalent rings preserve existing caller-confirmed synthetic subset behavior.

Actual isolated V8 execution of exact production-data, wall-finish-detail and window-finish-revision source, existing confirmedFixture plus new dualProfileFixture. Runtime adapters for JSON clone/UTF-8/SHA-256 only; standard SHA-256 abc and SHA-1 abc vectors checked. Before and after cases:
```json
[
  {
    "stage": "before",
    "kind": "equivalent",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "before",
    "kind": "reversed",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "before",
    "kind": "shifted",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "before",
    "kind": "forged-zero",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "before",
    "kind": "missing",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "before",
    "kind": "bad-perimeter",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": null,
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": null,
    "symmetricDifference": null
  },
  {
    "stage": "after",
    "kind": "equivalent",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": "equivalent-candidate",
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": 0,
    "symmetricDifference": 0
  },
  {
    "stage": "after",
    "kind": "reversed",
    "delta": -0.5999999999999996,
    "blocked": false,
    "pair": "equivalent-candidate",
    "cost": -17.999999999999915,
    "error": null,
    "areaDelta": 0,
    "symmetricDifference": 0
  },
  {
    "stage": "after",
    "kind": "shifted",
    "delta": -0.5999999999999996,
    "blocked": true,
    "pair": "distinct-unresolved",
    "cost": null,
    "error": "RangeError: Window finish: quantity confirmation requires resolved metering evidence",
    "areaDelta": 0,
    "symmetricDifference": 1.2
  },
  {
    "stage": "after",
    "kind": "forged-zero",
    "delta": -0.5999999999999996,
    "blocked": true,
    "pair": "missing-or-conflicting",
    "cost": null,
    "error": "RangeError: Window finish: quantity confirmation requires resolved metering evidence",
    "areaDelta": 0,
    "symmetricDifference": 0
  },
  {
    "stage": "after",
    "kind": "missing",
    "delta": -0.5999999999999996,
    "blocked": true,
    "pair": "missing-or-conflicting",
    "cost": null,
    "error": "RangeError: Window finish: quantity confirmation requires resolved metering evidence",
    "areaDelta": null,
    "symmetricDifference": 0
  },
  {
    "stage": "after",
    "kind": "bad-perimeter",
    "delta": -0.5999999999999996,
    "blocked": true,
    "pair": "missing-or-conflicting",
    "cost": null,
    "error": "RangeError: Window finish: quantity confirmation requires resolved metering evidence",
    "areaDelta": null,
    "symmetricDifference": 0
  }
]
```
Reproduce on exact branch: node --test tests/interiors/window-finish-revision.test.mjs; existing native receiving CI and planning gate required. Native Git checkout failed DNS 128; no local Node filesystem/native replay execution. No shared producer registration, no private source, no merge or deploy. Derived drawing/equipment binding remains integration owner responsibility.
