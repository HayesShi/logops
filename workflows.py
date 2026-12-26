"""Validate and preserve editable worker flows before handing them to the executor."""
import re
from automation import DEPENDENCIES
from worker_catalog import arguments

NODE_ID = re.compile(r"[A-Za-z0-9_-]{1,32}")
NAME = re.compile(r"[\w .·（）()/-]{1,32}")


def valid_name(value):
    if not isinstance(value, str) or not NAME.fullmatch(value.strip()):
        raise ValueError("名称须为 1–32 个文字、数字或常用连接符")
    return value.strip()


def linear_graph(actions, catalog):
    nodes = []
    edges = []
    for index, action in enumerate(actions):
        node_id = "n" + str(index + 1)
        nodes.append({"id": node_id, "action": action, "label": catalog[action][0],
                      "x": 45 + (index % 4) * 195, "y": 50 + (index // 4) * 120})
        if index:
            edges.append({"from": nodes[index - 1]["id"], "to": node_id})
    return {"nodes": nodes, "edges": edges}


def validate_graph(graph, catalog):
    if not isinstance(graph, dict):
        raise ValueError("无效工作流")
    nodes, edges = graph.get("nodes"), graph.get("edges")
    if (not isinstance(nodes, list) or not 1 <= len(nodes) <= len(catalog)
            or not isinstance(edges, list) or len(edges) > 60):
        raise ValueError("请添加至少一个 Worker，每类动作在一次执行中使用一次")
    ids = {}
    by_action = {}
    for raw in nodes:
        if not isinstance(raw, dict):
            raise ValueError("无效节点")
        node_id, action = raw.get("id"), raw.get("action")
        if (not isinstance(node_id, str) or not NODE_ID.fullmatch(node_id)
                or node_id in ids or not isinstance(action, str) or action not in catalog):
            raise ValueError("节点标识或动作无效")
        if action in by_action:
            raise ValueError("每种动作在同一工作流中只能执行一次")
        x, y = raw.get("x"), raw.get("y")
        if type(x) is not int or type(y) is not int or not 0 <= x <= 7400 or not 0 <= y <= 4100:
            raise ValueError("节点坐标无效")
        node = {"id": node_id, "action": action, "label": valid_name(raw.get("label")),
                "x": x, "y": y}
        args = arguments(action, raw.get("args", {}))
        if args:
            node["args"] = args
        ids[node_id] = node
        by_action[action] = node_id
    links = set()
    ordered_edges = []
    def add_edge(left, right):
        if not isinstance(left, str) or not isinstance(right, str) or left == right or left not in ids or right not in ids:
            raise ValueError("连接必须指向两个不同的有效节点")
        if (left, right) not in links:
            links.add((left, right))
            ordered_edges.append({"from": left, "to": right})
    for edge in edges:
        if not isinstance(edge, dict):
            raise ValueError("无效连接")
        add_edge(edge.get("from"), edge.get("to"))

    # Mandatory engineering dependencies cannot be bypassed by deleting a visual wire.
    for before, after in DEPENDENCIES:
        if before in by_action and after in by_action:
            add_edge(by_action[before], by_action[after])

    remaining = list(ids)
    order = []
    while remaining:
        ready = [node_id for node_id in remaining
                 if not any(to == node_id and start in remaining for start, to in links)]
        if not ready:
            raise ValueError("连线存在循环或违反任务依赖，请调整后重新校验")
        for node_id in ready:
            order.append(node_id)
            remaining.remove(node_id)
    return {
        "graph": {"nodes": list(ids.values()), "edges": ordered_edges},
        "actions": [ids[node_id]["action"] for node_id in order],
        "order": order,
    }


def graph_steps(plan, catalog):
    nodes = {node["id"]: node for node in plan["graph"]["nodes"]}
    return [{
        "node_id": node_id, "action": nodes[node_id]["action"],
        **({"args": nodes[node_id]["args"]} if "args" in nodes[node_id] else {}),
        "title": nodes[node_id]["label"], "status": "waiting", "detail": ""
    } for node_id in plan["order"]]
