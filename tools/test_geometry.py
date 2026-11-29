"""Unit tests for tract simplification.

run: python3 -m unittest discover -s tools -p 'test_*.py' -v
"""
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geometry import (  # noqa: E402
    count_points,
    douglas_peucker,
    round_ring,
    simplify_features_topology,
    simplify_geometry,
    simplify_ring,
)

SQUARE = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0], [0.0, 0.0]]


def point_in_ring(x, y, ring):
    """Ray casting, mirroring inRing() in app.js."""
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class TestDouglasPeucker(unittest.TestCase):
    def test_keeps_both_endpoints(self):
        pts = [[0, 0], [1, 0.0001], [2, 0], [3, 0]]
        out = douglas_peucker(pts, 1.0)
        self.assertEqual(out[0], pts[0])
        self.assertEqual(out[-1], pts[-1])

    def test_drops_collinear_points(self):
        line = [[float(i), 0.0] for i in range(50)]
        self.assertEqual(douglas_peucker(line, 1e-9), [[0.0, 0.0], [49.0, 0.0]])

    def test_keeps_a_real_corner(self):
        pts = [[0, 0], [1, 1], [2, 0]]
        self.assertEqual(len(douglas_peucker(pts, 0.1)), 3)

    def test_short_inputs_pass_through(self):
        self.assertEqual(douglas_peucker([[0, 0]], 1.0), [[0, 0]])
        self.assertEqual(douglas_peucker([[0, 0], [1, 1]], 1.0), [[0, 0], [1, 1]])

    def test_respects_tolerance(self):
        """Every dropped point must sit within eps of the kept outline."""
        pts = [[i / 10, math.sin(i / 10) * 0.5] for i in range(200)]
        eps = 0.01
        kept = douglas_peucker(pts, eps)
        kept_set = {tuple(p) for p in kept}
        for p in pts:
            if tuple(p) in kept_set:
                continue
            best = min(
                _dist_to_segment(p, kept[i], kept[i + 1]) for i in range(len(kept) - 1)
            )
            self.assertLessEqual(best, eps * 1.0001, f"{p} strayed {best} from the outline")

    def test_deep_split_does_not_hit_the_recursion_limit(self):
        """A convex arc keeps every point, so the split depth is O(n).

        3000 points is well past Python's 1000-frame limit and well past
        Chicago's largest real ring (543), while staying fast: the O(n^2)
        worst case here is ~9M operations.
        """
        arc = [[i / 1000, (i / 1000) ** 2] for i in range(3000)]
        self.assertEqual(len(douglas_peucker(arc, 1e-12)), 3000)


def _dist_to_segment(p, a, b):
    (px, py), (ax, ay), (bx, by) = p, a, b
    dx, dy = bx - ax, by - ay
    len_sq = dx * dx + dy * dy
    t = ((px - ax) * dx + (py - ay) * dy) / len_sq if len_sq else 0.0
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


class TestRounding(unittest.TestCase):
    def test_rounds_and_dedupes(self):
        ring = [[0.000001, 0.000001], [0.000002, 0.000002], [1.0, 1.0]]
        self.assertEqual(round_ring(ring, 5), [[0.0, 0.0], [1.0, 1.0]])

    def test_keeps_distinct_points(self):
        self.assertEqual(len(round_ring([[0, 0], [0.5, 0.5], [1, 1]], 5)), 3)


class TestSimplifyRing(unittest.TestCase):
    def test_stays_closed(self):
        out = simplify_ring(SQUARE)
        self.assertEqual(out[0], out[-1])

    def test_stays_a_legal_ring(self):
        """Over-aggressive settings must not produce a sub-4-point ring."""
        tiny = [[0, 0], [1e-9, 0], [1e-9, 1e-9], [0, 1e-9], [0, 0]]
        self.assertGreaterEqual(len(simplify_ring(tiny, eps=1.0, precision=5)), 4)

    def test_square_survives(self):
        out = simplify_ring(SQUARE, eps=1e-6, precision=5)
        self.assertEqual(len(out), 5)

    def test_preserves_containment_away_from_the_edge(self):
        """A point well inside stays inside; the shift is bounded by eps."""
        circle = [
            [math.cos(t / 400 * 2 * math.pi) * 0.01, math.sin(t / 400 * 2 * math.pi) * 0.01]
            for t in range(401)
        ]
        out = simplify_ring(circle, eps=2e-5, precision=5)
        self.assertLess(len(out), len(circle))
        for x, y in [[0.0, 0.0], [0.005, 0.0], [0.0, -0.005]]:
            self.assertTrue(point_in_ring(x, y, out), f"({x},{y}) fell out of the ring")
        self.assertFalse(point_in_ring(0.05, 0.05, out))


class TestSimplifyGeometry(unittest.TestCase):
    def test_polygon(self):
        geom = simplify_geometry({"type": "Polygon", "coordinates": [SQUARE]})
        self.assertEqual(geom["type"], "Polygon")
        self.assertEqual(len(geom["coordinates"]), 1)

    def test_multipolygon_keeps_its_nesting(self):
        geom = simplify_geometry({"type": "MultiPolygon", "coordinates": [[SQUARE], [SQUARE]]})
        self.assertEqual(geom["type"], "MultiPolygon")
        self.assertEqual(len(geom["coordinates"]), 2)
        self.assertEqual(geom["coordinates"][0][0][0], geom["coordinates"][0][0][-1])

    def test_holes_survive(self):
        hole = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8], [0.2, 0.2]]
        geom = simplify_geometry({"type": "Polygon", "coordinates": [SQUARE, hole]})
        self.assertEqual(len(geom["coordinates"]), 2, "the hole was dropped")

    def test_rejects_unsupported_types(self):
        with self.assertRaises(ValueError):
            simplify_geometry({"type": "LineString", "coordinates": [[0, 0], [1, 1]]})


def _wobble(x0, x1, y, n, amp):
    """A wiggly horizontal border from (x0,y) to (x1,y), shared by two polygons."""
    return [
        [x0 + (x1 - x0) * i / n, y + math.sin(i * 1.7) * amp]
        for i in range(n + 1)
    ]


class TestSharedBorderSimplification(unittest.TestCase):
    """The property the tract layer depends on: neighbours must not drift apart."""

    def _two_neighbours(self):
        """Two polygons stacked either side of one wiggly shared border.

        Each ring traverses the border continuously and then returns around its
        own three outer sides, the way real tract rings do. The upper polygon
        walks the border in the opposite direction, which is also what a real
        shared border looks like and what the arc matching has to canonicalise.
        """
        border = _wobble(0.0, 0.02, 0.01, 60, 3e-5)
        lower = border + [[0.02, 0.0], [0.0, 0.0], list(border[0])]
        rev = list(reversed(border))
        upper = rev + [[0.0, 0.02], [0.02, 0.02], list(rev[0])]
        return (
            {"type": "Polygon", "coordinates": [lower]},
            {"type": "Polygon", "coordinates": [upper]},
        )

    def test_topology_keeps_the_border_identical(self):
        a, b = self._two_neighbours()
        sa, sb = simplify_features_topology([a, b], eps=2e-5, precision=5)
        pts_a = {tuple(p) for p in sa["coordinates"][0]}
        pts_b = {tuple(p) for p in sb["coordinates"][0]}
        border_a = {p for p in pts_a if 0.0 < p[0] < 0.02}
        border_b = {p for p in pts_b if 0.0 < p[0] < 0.02}
        self.assertEqual(border_a, border_b, "shared border drifted between neighbours")

    def test_topology_actually_simplifies(self):
        a, b = self._two_neighbours()
        sa, sb = simplify_features_topology([a, b], eps=2e-5, precision=5)
        before = count_points(a) + count_points(b)
        after = count_points(sa) + count_points(sb)
        self.assertLess(after, before)

    def test_no_point_falls_between_neighbours(self):
        """Sweep across the shared border; every sample must stay in one polygon."""
        a, b = self._two_neighbours()
        sa, sb = simplify_features_topology([a, b], eps=2e-5, precision=5)
        ring_a, ring_b = sa["coordinates"][0], sb["coordinates"][0]
        orphans = 0
        for i in range(400):
            x = 0.0005 + 0.019 * i / 400
            for j in range(40):
                y = 0.0095 + 0.001 * j / 40
                if not point_in_ring(x, y, ring_a) and not point_in_ring(x, y, ring_b):
                    orphans += 1
        self.assertEqual(orphans, 0, f"{orphans} samples fell into a gap")

    def test_multipolygon_and_holes_survive(self):
        hole = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8], [0.2, 0.2]]
        geoms = simplify_features_topology(
            [{"type": "Polygon", "coordinates": [SQUARE, hole]},
             {"type": "MultiPolygon", "coordinates": [[SQUARE], [SQUARE]]}],
            eps=1e-6, precision=5)
        self.assertEqual(len(geoms[0]["coordinates"]), 2, "hole dropped")
        self.assertEqual(geoms[1]["type"], "MultiPolygon")
        self.assertEqual(len(geoms[1]["coordinates"]), 2)

    def test_rings_stay_closed(self):
        a, b = self._two_neighbours()
        for geom in simplify_features_topology([a, b], eps=2e-5, precision=5):
            for ring in geom["coordinates"]:
                self.assertEqual(ring[0], ring[-1])
                self.assertGreaterEqual(len(ring), 4)

    def test_rejects_unsupported_types(self):
        with self.assertRaises(ValueError):
            simplify_features_topology([{"type": "Point", "coordinates": [0, 0]}])


class TestCountPoints(unittest.TestCase):
    def test_polygon(self):
        self.assertEqual(count_points({"type": "Polygon", "coordinates": [SQUARE]}), 5)

    def test_multipolygon(self):
        self.assertEqual(
            count_points({"type": "MultiPolygon", "coordinates": [[SQUARE], [SQUARE]]}), 10
        )


if __name__ == "__main__":
    unittest.main()
