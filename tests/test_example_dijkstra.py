"""examples/dijkstra.pop が動き、Python の heapq 版と同じ答えを出すことを確かめる。"""

import heapq
from pathlib import Path

from popcorn_lang.cli import main

SCRIPT = Path(__file__).resolve().parents[1] / "examples" / "dijkstra.pop"


def _random_edges(n, m, seed):
    # examples/dijkstra.pop の RandomEdges と同じ Park–Miller 乱数
    edges = [[i, i + 1, 50 + i % 7] for i in range(n - 1)]
    x = seed
    while len(edges) < m:
        x1 = 48271 * x % 2147483647
        x2 = 48271 * x1 % 2147483647
        x3 = 48271 * x2 % 2147483647
        edges.append([x1 % n, x2 % n, 1 + x3 % 100])
        x = x3
    return edges


def _dijkstra(n, edges, source):
    graph = [[] for _ in range(n)]
    for u, v, w in edges:
        graph[u].append((v, w))
        graph[v].append((u, w))
    dist = [None] * n
    dist[source] = 0
    heap = [(0, source)]
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist[u]:
            continue
        for v, w in graph[u]:
            if dist[v] is None or d + w < dist[v]:
                dist[v] = d + w
                heapq.heappush(heap, (d + w, v))
    return dist


def test_dijkstra_example_matches_python(capsys):
    assert main([str(SCRIPT)]) == 0
    out = capsys.readouterr().out
    assert "湖畔　　 距離  20   港町 → 森の駅 → 湖畔" in out
    assert "山の宿　 距離  20   港町 → 森の駅 → 城下町 → 山の宿" in out

    dist = _dijkstra(300, _random_edges(300, 1500, 20261211), 0)
    far = max(dist)
    assert f"距離の合計          {sum(dist)}" in out
    assert f"いちばん遠い頂点    {dist.index(far)}（距離 {far}）" in out
    assert f"頂点 123 までの距離 {dist[123]}" in out
