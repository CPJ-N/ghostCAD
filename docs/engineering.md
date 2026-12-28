# Engineering review

Open **Engineering** for the active saved version. Apply pending recipe edits first. Drawings, checks and bills of materials work offline. The solver needs the local server or desktop app. These tools use the actual solids, including imported STEP geometry, without sending a request to a model.

## Drawing and CAD exchange

Choose an assembly or one component. Component placement stays in world coordinates. The A3 SVG shows third-angle top, front and right views, overall dimensions in mm, and a bore schedule. The dashed lines are hidden edges. Click the preview to enlarge it. Read the dimensions directly instead of measuring the sheet.

The schedule uses world coordinates in the two named axes. For example, a Z bore gives its X and Y center. The sheet gives the minimum corner of the bounding box as a reference. Each complete internal cylindrical face parallel to a world axis counts separately. A counterbore can have two entries. THRU means the segment covers the full part envelope along that axis. Other entries give segment length. The first ten appear on the sheet. Download **Bores CSV** for all detected segments.

**View DXF** saves one projection at full size in mm, with VISIBLE and HIDDEN layers and no sheet annotations. Curves are approximated by straight segments. Projected edges can overlap. This is reference geometry for downstream drawing work. Use STEP for exact solids and check any toolpaths independently.

In the desktop app choose **Save and open in CAD** to save the selected STEP and open it with the system application for that extension. Associate .step files with your preferred CAD tool first. Alternatively, open **Export → STEP** and import the file manually. This is a one-way handoff. Import a modified file as a new project to inspect it in GhostCAD.

## Checks and parts

Start with limits from your tool or supplier. The initial values are examples. Minimum bore diameter and maximum depth-to-diameter ratio apply to detected bore segments. The web check compares parallel through bores and flags small distances from through bores to the bounding box. This box gives an upper bound on available edge material. Real walls may be thinner. The gap check compares positioned components, including contact. Interference and failed measurements always appear. Review slots, interrupted or oblique holes, actual wall thickness, tool access, tolerances and material separately.

The bill groups matching operation definitions across component placements. Hardware groups by code and length. Distinct STEP indices remain separate. Volumes describe the modeled geometry, including simplified catalog shapes. Material notes are independent of simulation settings. Export CSV to retain them. Limits and notes reset on closing Engineering.

## Optional local simulation

Install Python 3.12 with venv. On macOS or Linux run the following once.

```sh
python3.12 -m venv ~/.ghostcad/solver
~/.ghostcad/solver/bin/python -m pip install gmsh scikit-fem
```

On Windows use PowerShell.

```powershell
py -3.12 -m venv "$HOME\.ghostcad\solver"
& "$HOME\.ghostcad\solver\Scripts\python.exe" -m pip install gmsh scikit-fem
```

Alternatively set GHOSTCAD_PYTHON to the absolute path of an existing environment's Python executable before starting the app. The optional solver integration tests run when this variable is set. Linux may need the system GLU library for Gmsh.

Select **Simulation** and choose one component. The study fixes all translations on flat faces at the minimum of the support axis. It distributes the signed total force in N over the flat faces at the opposite extreme, weighted by triangle area, along the load axis. Choose Young’s modulus in MPa and Poisson’s ratio for the material. A free-standing sphere has no planar ends and cannot be studied this way.

[Gmsh](https://gmsh.info/doc/texinfo/gmsh.html) meshes a temporary copy of the selected STEP. [scikit-fem](https://scikit-fem.readthedocs.io/en/latest/listofexamples.html) solves small-displacement linear elasticity with first-order tetrahedra. Mesh divisions set the target element size along the longest dimension. The local bridge runs one study at a time, with a 60-second timeout, a 6,000-node limit and a 30,000-element limit. The study returns peak nodal displacement, its position, loaded area and reaction along the load axis. Save **Study JSON** to keep the inputs and results.

To check the setup, use a solid 50 × 10 × 10 mm bar, both axes X, 1,000 N, modulus 100,000 MPa, Poisson’s ratio 0 and 10 divisions. Axial extension should be 0.005 mm and the reaction −1,000 N.

Treat the output as a screening estimate. Repeat with a finer mesh and check sensitivity to supports and loading. Coarse tetrahedra can be too stiff in bending. The study excludes contact with other parts, nonlinear effects, failure, fatigue and thermal loading. It does not establish safe working loads or certify a design.
