"""Local single-solid, small displacement study. Input units are mm, N and MPa."""
import json
import sys
import tempfile
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def mesh_part(step, divisions, axis):
    with tempfile.TemporaryDirectory() as folder:
        file = Path(folder) / "part.step"
        file.write_text(step, encoding="utf-8")
        gmsh.initialize([], readConfigFiles=False)
        try:
            gmsh.option.setNumber("General.Terminal", 0)
            gmsh.option.setNumber("General.NumThreads", 1)
            gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
            model = gmsh.model
            model.occ.importShapes(str(file))
            model.occ.synchronize()
            require(len(model.getEntities(3)) == 1, "Select one closed solid.")
            bounds = np.array(model.getBoundingBox(-1, -1)).reshape(2, 3)
            planes = [np.array(model.getBoundingBox(2, tag)).reshape(2, 3)[:, axis]
                      for _, tag in model.getEntities(2) if model.getType(2, tag) == "Plane"]
            for end in bounds[:, axis]:
                require(any(np.max(abs(plane - end)) < 1.e-5 for plane in planes),
                        "Both ends need flat faces. Try another support axis.")
            h = max(bounds[1] - bounds[0]) / divisions
            gmsh.option.setNumber("Mesh.MeshSizeMin", h)
            gmsh.option.setNumber("Mesh.MeshSizeMax", h)
            model.mesh.generate(3)
            tags, xyz, _ = model.mesh.getNodes()
            types, _, cells = model.mesh.getElements(3)
            require(list(types) == [4], "Could not generate linear tetrahedra.")
            require(len(tags) <= 6000 and len(cells[0]) <= 120000,
                    "Mesh too large. Reduce divisions or simplify the part.")
            # Node tags need not be contiguous or in coordinate order.
            ids, inverse = np.unique(cells[0], return_inverse=True)
            order = np.argsort(tags)
            points = xyz.reshape(-1, 3)[order[np.searchsorted(tags[order], ids)]]
            return MeshTet(points.T.copy(), inverse.reshape(-1, 4).T.copy())
        finally:
            gmsh.finalize()


def study(data):
    mesh = mesh_part(data["step"], data["divisions"], data["axis"])
    axis = data["axis"]
    coords = mesh.p[axis]
    tol = max(1.e-7, np.ptp(coords) * 1.e-8)
    # Use exterior triangles, not just nodes near an extremum. An isolated
    # vertex or edge cannot be a clamped or uniformly loaded plane.
    faces = mesh.facets[:, mesh.boundary_facets()]

    def end(value):
        group = faces[:, np.all(np.abs(coords[faces] - value) <= tol, axis=0)]
        require(group.size > 0, "Both ends need flat faces. Try another support axis.")
        return group

    fixed = end(coords.min())
    loaded = end(coords.max())
    a, b, c = (mesh.p[:, group].T for group in loaded)
    areas = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
    basis = Basis(mesh, ElementVector(ElementTetP1()))
    stiffness = asm(linear_elasticity(*lame_parameters(data["young"], data["poisson"])), basis)
    force = np.zeros(basis.N)
    # Consistent nodal forces for constant traction on a linear triangle.
    load_dofs = basis.nodal_dofs[data["direction"], loaded]
    for dofs in load_dofs:
        np.add.at(force, dofs, data["force"] * areas / (3 * areas.sum()))
    clamped = basis.nodal_dofs[:, np.unique(fixed)].ravel()
    u = solve(*condense(stiffness, force, D=clamped))
    residual = stiffness @ u - force
    reaction = residual[basis.nodal_dofs[data["direction"], np.unique(fixed)]].sum()
    require(np.isfinite(u).all() and np.isclose(reaction, -data["force"], rtol=1.e-5, atol=1.e-8),
            "Unbalanced result. Check supports and geometry.")
    magnitude = np.linalg.norm(u[basis.nodal_dofs], axis=0)
    peak = magnitude.argmax()
    return dict(nodes=int(mesh.nvertices), elements=int(mesh.nelements),
                displacement=float(magnitude[peak]), position=mesh.p[:, peak].tolist(),
                reaction=float(reaction), loadedArea=float(areas.sum()))


try:
    import gmsh
    import numpy as np
    from skfem import MeshTet, ElementTetP1, ElementVector, Basis, asm, solve, condense
    from skfem.models.elasticity import lame_parameters, linear_elasticity
except (ImportError, OSError):
    print(json.dumps({"error": "Install Gmsh and scikit-fem in the local solver environment."}))
else:
    try:
        print(json.dumps(study(json.load(sys.stdin)), allow_nan=False))
    except ValueError as error:
        print(json.dumps({"error": str(error)[:180]}))
    except Exception:
        print(json.dumps({"error": "Could not mesh or solve this part. Try another mesh or a simpler solid."}))
