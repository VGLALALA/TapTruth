"""Polygon simplification for the census-tract choropleth.

The tract layer is an overlay read at city scale: it is drawn at zoom 11-15 and
fades to 8% opacity at zoom 16 (see DOT_ZOOM in app.js). At zoom 15, Chicago's
latitude gives ~3.6 m per pixel, so geometry detail below ~3 m is invisible no
matter how far the user zooms. The source geometry carries ~1 m detail, which
costs about 5x more bytes than it can ever render.

Defaults below keep worst-case error at ~2.8 m (0.8 px at zoom 15) while cutting
the coordinate count by roughly 8x. Point-in-polygon lookups (tractAt) shift only
for points within ~3 m of a tract boundary.
"""

EPS_DEG = 2e-5  # Douglas-Peucker tolerance, ~2.2 m at Chicago's latitude
PRECISION = 5  # decimal places kept, ~0.5 m of rounding error


def _perp_sq(p, a, b):
    """Squared distance from p to segment a-b (degrees; planar is fine at city scale)."""
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    len_sq = dx * dx + dy * dy
    # A closed ring starts and ends on the same point, making the baseline
    # degenerate. Falling back to distance-from-a is the standard handling and
    # still picks a sensible split point.
    t = ((px - ax) * dx + (py - ay) * dy) / len_sq if len_sq else 0.0
    t = 0.0 if t < 0.0 else 1.0 if t > 1.0 else t
    cx, cy = ax + t * dx, ay + t * dy
    return (px - cx) ** 2 + (py - cy) ** 2


def douglas_peucker(points, eps):
    """Drop points that sit within eps of the line they span. Keeps both ends.

    Iterative rather than recursive: the split depth is O(n) in the worst case
    (a convex arc keeps every point), which would approach Python's recursion
    limit on a large ring. Chicago's largest tract ring is 543 points, so the
    recursive form would survive this dataset, but the explicit stack costs
    nothing and removes the ceiling.

    Runtime is O(n log n) when points are pruned and O(n^2) when they are not.
    At 543 points the worst case is ~300k operations, so it is not worth
    optimising further here.
    """
    n = len(points)
    if n < 3:
        return list(points)
    keep = [False] * n
    keep[0] = keep[n - 1] = True
    eps_sq = eps * eps
    stack = [(0, n - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi - lo < 2:
            continue
        worst, worst_i = -1.0, lo
        a, b = points[lo], points[hi]
        for i in range(lo + 1, hi):
            d = _perp_sq(points[i], a, b)
            if d > worst:
                worst, worst_i = d, i
        if worst > eps_sq:
            keep[worst_i] = True
            stack.append((lo, worst_i))
            stack.append((worst_i, hi))
    return [p for p, k in zip(points, keep) if k]


def round_ring(ring, precision):
    """Round coordinates and drop points the rounding made identical."""
    out = []
    for x, y in ring:
        p = [round(x, precision), round(y, precision)]
        if not out or p != out[-1]:
            out.append(p)
    return out


def _close(ring):
    out = list(ring)
    if out and out[0] != out[-1]:
        out.append(list(out[0]))
    return out


def simplify_ring(ring, eps=EPS_DEG, precision=PRECISION):
    """Simplify one linear ring, keeping it closed and legal (>= 4 points).

    Falls back in stages so the result is never invalid geometry: simplified and
    rounded, then rounded only, then the original coordinates untouched. The
    last stage matters for a ring whose whole extent is below the rounding
    precision -- rounding collapses every point onto one, and no amount of
    re-closing recovers a polygon from that. Chicago has no sub-metre tract, so
    this is a guard rather than a path real data takes.
    """
    if len(ring) < 4:
        return _close([[round(x, precision), round(y, precision)] for x, y in ring])
    for candidate in (
        _close(round_ring(douglas_peucker(ring, eps), precision)),
        _close(round_ring(ring, precision)),
        _close([list(p) for p in ring]),
    ):
        if len(candidate) >= 4:
            return candidate
    return _close([list(p) for p in ring])


def simplify_geometry(geom, eps=EPS_DEG, precision=PRECISION):
    """Simplify a Polygon or MultiPolygon geometry dict in place-safe fashion."""
    kind = geom["type"]
    if kind == "Polygon":
        coords = [simplify_ring(r, eps, precision) for r in geom["coordinates"]]
    elif kind == "MultiPolygon":
        coords = [[simplify_ring(r, eps, precision) for r in poly] for poly in geom["coordinates"]]
    else:
        raise ValueError(f"unsupported geometry type: {kind}")
    return {"type": kind, "coordinates": coords}


def _ring_vertices(geom):
    """Yield each ring of a Polygon/MultiPolygon geometry."""
    if geom["type"] == "Polygon":
        for ring in geom["coordinates"]:
            yield ring
    elif geom["type"] == "MultiPolygon":
        for poly in geom["coordinates"]:
            for ring in poly:
                yield ring
    else:
        raise ValueError(f"unsupported geometry type: {geom['type']}")


def _multiplicity(geoms):
    """How many rings each vertex belongs to, keyed by exact coordinate.

    Census tracts tile the city, so a shared border is stored once per
    neighbouring tract with bit-identical coordinates. That is what makes the
    arc matching below possible.
    """
    counts = {}
    for geom in geoms:
        for ring in _ring_vertices(geom):
            for x, y in ring[:-1]:  # the closing point repeats the first
                counts[(x, y)] = counts.get((x, y), 0) + 1
    return counts


def _node_keys(geoms, mult):
    """Vertices where an arc must start or end.

    A vertex is a node if three or more rings meet there, or if the sharing
    count changes as the ring passes through it (which is where a shared border
    meets an unshared one). Node-ness is collected across every ring and then
    applied to all of them: a transition that is only visible from one side of a
    border still has to split the other side, or the two sides would be
    simplified as different arcs and drift apart.
    """
    nodes = set()
    for geom in geoms:
        for ring in _ring_vertices(geom):
            pts = ring[:-1]
            n = len(pts)
            if n == 0:
                continue
            keys = [(x, y) for x, y in pts]
            for i, key in enumerate(keys):
                m = mult[key]
                if m >= 3 or m != mult[keys[i - 1]] or m != mult[keys[(i + 1) % n]]:
                    nodes.add(key)
    return nodes


def _split_into_arcs(ring, nodes):
    """Cut a closed ring at its node vertices. Returns a list of arcs."""
    pts = [list(p) for p in ring[:-1]]
    n = len(pts)
    if n == 0:
        return []
    starts = [i for i, p in enumerate(pts) if (p[0], p[1]) in nodes]
    if not starts:
        starts = [0]  # an island ring with no junction still needs one cut
    arcs = []
    for a, b in zip(starts, starts[1:] + [starts[0] + n]):
        arc = [pts[i % n] for i in range(a, b + 1)]
        arcs.append(arc)
    return arcs


def simplify_features_topology(geoms, eps=EPS_DEG, precision=PRECISION):
    """Simplify a set of polygons so shared borders stay exactly coincident.

    Simplifying each polygon on its own pulls the two copies of a shared border
    in different directions, opening slivers and gaps a metre or two wide. Points
    then fall between neighbouring tracts and no polygon contains them. Here each
    distinct border is simplified exactly once and both neighbours reuse the
    result, so the tiling stays watertight.

    Takes and returns a list of geometry dicts, positionally matched.
    """
    mult = _multiplicity(geoms)
    nodes = _node_keys(geoms, mult)
    cache = {}

    def simplified_arc(arc):
        fwd = tuple((x, y) for x, y in arc)
        rev = tuple(reversed(fwd))
        key, flipped = (fwd, False) if fwd <= rev else (rev, True)
        if key not in cache:
            cache[key] = round_ring(douglas_peucker([list(p) for p in key], eps), precision)
        out = cache[key]
        return list(reversed(out)) if flipped else out

    def rebuild(ring):
        arcs = _split_into_arcs(ring, nodes)
        if not arcs:
            return simplify_ring(ring, eps, precision)
        out = []
        for arc in arcs:
            piece = simplified_arc(arc)
            out.extend(piece[:-1])
        out = _close(out)
        # Never emit a degenerate ring; fall back to the per-ring path, which has
        # its own staged fallbacks.
        return out if len(out) >= 4 else simplify_ring(ring, eps, precision)

    result = []
    for geom in geoms:
        kind = geom["type"]
        if kind == "Polygon":
            coords = [rebuild(r) for r in geom["coordinates"]]
        else:
            coords = [[rebuild(r) for r in poly] for poly in geom["coordinates"]]
        result.append({"type": kind, "coordinates": coords})
    return result


def count_points(geom):
    """Total coordinate pairs in a geometry, for before/after reporting."""
    total = 0
    stack = [geom["coordinates"]]
    while stack:
        node = stack.pop()
        if node and isinstance(node[0], (int, float)):
            total += 1
        else:
            stack.extend(node)
    return total
