import unittest
from time import perf_counter

from scripts.verification.t5_restore_projection import (
    Checkpoint, Marker, Node, Reference, project_restore,
)


SCOPE = ("guild-a", "board-a")


def node(kind, identity, owner, scope=SCOPE):
    return Node(*scope, kind, identity, owner)


def ref(identity, source, target, category, owner, scope=SCOPE):
    return Reference(*scope, identity, source, target, category, owner)


def checkpoint(nodes, references, scope=SCOPE):
    return Checkpoint(*scope, tuple(nodes), tuple(references))


class T5RestoreProjectionTest(unittest.TestCase):
    def test_nested_chain_prunes_fenced_target_and_descendant_references(self):
        content = node("record", "shape", "author-visible")
        attachment = node("attachment", "asset", "asset-owner")
        export = node("export", "bundle", "export-owner")
        graph = checkpoint(
            [content, attachment, export],
            [ref("shape-asset", "shape", "asset", "attachment", "author-visible"),
             ref("asset-export", "asset", "bundle", "export", "export-owner")],
        )
        result = project_restore(graph, [Marker(*SCOPE, "asset-owner")])
        self.assertEqual(result.records, ("shape",))
        self.assertEqual(result.attachments, ())
        self.assertEqual(result.exports, ())
        self.assertEqual(result.references, ())

    def test_shared_asset_survives_when_one_authorized_reference_survives(self):
        graph = checkpoint(
            [node("record", "private", "deleted"), node("record", "public", "visible"),
             node("attachment", "shared", "storage")],
            [ref("private-link", "private", "shared", "attachment", "deleted"),
             ref("public-link", "public", "shared", "attachment", "visible")],
        )
        result = project_restore(graph, [Marker(*SCOPE, "deleted")])
        self.assertEqual(result.records, ("public",))
        self.assertEqual(result.attachments, ("shared",))
        self.assertEqual(result.references, ("public-link",))

    def test_same_ids_on_unrelated_boards_do_not_collide(self):
        other = ("guild-b", "board-b")
        graph = checkpoint(
            [node("record", "same", "deleted"), node("record", "same", "visible", other)],
            [],
        )
        result = project_restore(graph, [Marker(*SCOPE, "deleted")])
        self.assertEqual(result.records, ())

    def test_whole_board_marker_removes_everything_in_its_scope(self):
        graph = checkpoint(
            [node("record", "r", "author"), node("attachment", "a", "owner")],
            [ref("link", "r", "a", "attachment", "author")],
        )
        result = project_restore(graph, [Marker(*SCOPE, None)])
        self.assertEqual((result.records, result.attachments, result.references), ((), (), ()))

    def test_new_marker_before_publication_is_applied(self):
        graph = checkpoint([node("record", "r1", "one"), node("record", "r2", "two")], [])
        result = project_restore(
            graph, [Marker(*SCOPE, "one")], publication_markers=[Marker(*SCOPE, "two")],
        )
        self.assertEqual(result.records, ())

    def test_rejects_ambiguous_owner_and_incomplete_dependency_data(self):
        ambiguous = checkpoint([node("record", "r", "one"), node("record", "r", "two")], [])
        dangling = checkpoint([node("record", "r", "one")],
                              [ref("edge", "r", "missing", "attachment", "one")])
        for graph in (ambiguous, dangling):
            with self.subTest(graph=graph), self.assertRaises(ValueError):
                project_restore(graph, [])

    def test_deepest_first_dependency_chain_is_traversed_without_rescanning(self):
        edge_count = 6000
        nodes = [node("record", "root", "author")]
        nodes.extend(node("attachment", f"asset-{index}", "storage")
                     for index in range(edge_count))
        references = [
            ref(f"link-{index}", f"asset-{index - 1}", f"asset-{index}",
                "attachment", "author")
            for index in range(1, edge_count)
        ]
        references.append(ref("link-root", "root", "asset-0", "attachment", "author"))
        graph = checkpoint(nodes, list(reversed(references)))

        started = perf_counter()
        result = project_restore(graph, [])
        elapsed = perf_counter() - started

        self.assertEqual(len(result.attachments), edge_count)
        self.assertEqual(len(result.references), edge_count)
        self.assertLess(elapsed, 3.0)


if __name__ == "__main__":
    unittest.main()
