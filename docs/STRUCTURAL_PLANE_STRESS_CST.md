# Plane-stress membrane kernel (development slice)

A bounded dense constant-strain triangular finite element solves explicit isotropic plane stress, with signed orientation, physical thickness and SI units. Nodal displacements, constrained reactions, engineering strains, stresses and strain energies are returned. Zero support displacement only. Source is required for the model, each element and nonzero nodal loads. The scaled Cholesky factor rejects mechanisms; independent free-DOF residual, global force balance and element/work energy consistency use a fixed 1e-8 numerical threshold. This is not a plate bending, shell, foundation or complete shear wall design solver. It does not authorize construction or check code compliance. Current model limit 120 nodes, 500 elements.

Independent analytical reference: uniform tractions on a rectangular plane-stress patch yield epsilon_x=(sigma_x-nu*sigma_y)/E, epsilon_y=(sigma_y-nu*sigma_x)/E and zero shear. Exact strain energy is 0.5*(sigma_x*epsilon_x+sigma_y*epsilon_y)*volume. Boundary nodal loads integrate the linear edge shape functions, including half weights at endpoints. Five patch cases cover 1,2,4,8 subdivisions and reversed triangle orientation, including biaxial tension; tolerance is 1e-9. These are exact affine patch tests, not evidence of bending or general mesh convergence. Five negative cases cover mechanisms, zero-area triangles, orphan nodes, source omissions and inconsistent units.

Actual direct JavaScript execution of the exact kernel and test functions before submission:
```json
[
  {
    "n": 1,
    "reverse": false,
    "stress": [
      1000000,
      0
    ],
    "uError": 4.710277376051325e-16,
    "sError": 2.710505431213761e-16,
    "energyError": 4.440892098500626e-16,
    "residual": 7.275957614183423e-16
  },
  {
    "n": 2,
    "reverse": true,
    "stress": [
      1000000,
      0
    ],
    "uError": 4.474763507248758e-15,
    "sError": 2.2118911147117616e-15,
    "energyError": 2.220446049250313e-16,
    "residual": 8.731149137020103e-16
  },
  {
    "n": 4,
    "reverse": false,
    "stress": [
      1000000,
      0
    ],
    "uError": 2.0568211208757452e-14,
    "sError": 1.7811544239521027e-14,
    "energyError": 6.217248937900877e-15,
    "residual": 5.093170329928391e-15
  },
  {
    "n": 8,
    "reverse": true,
    "stress": [
      1000000,
      0
    ],
    "uError": 1.0826523483464636e-13,
    "sError": 1.0745134204626083e-13,
    "energyError": 4.0523140398818214e-14,
    "residual": 1.535227056592695e-14
  },
  {
    "n": 4,
    "reverse": true,
    "stress": [
      1000000,
      2000000
    ],
    "uError": 4.6078592330633945e-14,
    "sError": 1.3387762010097504e-14,
    "energyError": 3.219646771412954e-15,
    "residual": 2.0372681319713587e-15
  },
  {
    "negative": "rigid body",
    "rejected": true
  },
  {
    "negative": "degenerate",
    "rejected": true
  },
  {
    "negative": "orphan",
    "rejected": true
  },
  {
    "negative": "missing source",
    "rejected": true
  },
  {
    "negative": "units",
    "rejected": true
  }
]
```

Reproduce: `node --test tests/structural-plane-stress.test.mjs`. Full current-source CI, independent non-affine reference, BIM mapping, production catalog, design rules and CAD/report integration remain pending. This branch does not modify the in-flight v0.20.0 publisher or its release identity.
