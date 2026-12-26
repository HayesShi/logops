"""Validate and preserve editable worker flows before handing them to the executor."""
import re
from automation import DEPENDENCIES
from worker_catalog import arguments, READERS, RULES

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
    if (not isinstance(nodes, list) or not 1 <= len(nodes) <= 36
            or not isinstance(edges, list) or len(edges) > 60):
        raise ValueError("请保留 1 到 36 个节点，连线不超过 60 条")
    ids = {}
    by_action = {}
    for raw in nodes:
        if not isinstance(raw, dict):
            raise ValueError("无效节点")
        node_id, action = raw.get("id"), raw.get("action")
        if (not isinstance(node_id, str) or not NODE_ID.fullmatch(node_id)
                or node_id in ids or not isinstance(action, str) or action not in catalog):
            raise ValueError("节点标识或动作无效")
        if action in by_action and action not in READERS:
            raise ValueError(catalog[action][0] + " 在一次流程中只能添加一次")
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
    def add_edge(left, right, rule='', required=False):
        if not isinstance(left, str) or not isinstance(right, str) or left == right or left not in ids or right not in ids:
            raise ValueError("连接必须指向两个不同的有效节点")
        if not isinstance(rule, str) or rule and rule not in RULES.get(ids[left]["action"], {}):
            raise ValueError("该上游节点不支持所选条件")
        if (left, right) in links:
            if required:
                return
            raise ValueError("不能重复连接同一对节点")
        links.add((left, right))
        edge = {"from": left, "to": right}
        if rule:
            edge["when"] = rule
        ordered_edges.append(edge)
    for edge in edges:
        if not isinstance(edge, dict):
            raise ValueError("无效连接")
        add_edge(edge.get("from"), edge.get("to"), edge.get("when", ""))

    # Mandatory engineering dependencies cannot be bypassed by deleting a visual wire.
    for before, after in DEPENDENCIES:
        if before in by_action and after in by_action:
            add_edge(by_action[before], by_action[after], required=True)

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
    steps = []
    for node_id in plan["order"]:
        node = nodes[node_id]
        step = dict(node_id=node_id, action=node["action"], title=node["label"], status="waiting", detail="")
        if "args" in node:
            step["args"] = dict(node["args"])
        conditions = []
        for edge in plan["graph"]["edges"]:
            if edge["to"] == node_id and edge.get("when"):
                parent = nodes[edge["from"]]
                conditions.append(parent["label"] + " · " + RULES[parent["action"]][edge["when"]][0])
        if conditions:
            step["condition"] = " 且 ".join(conditions)
        steps.append(step)
    return steps


def skip_reason(edges, executed, node_id):
    """All incoming edges must match. A skipped branch cannot trigger a write."""
    for edge in edges:
        if edge["to"] != node_id:
            continue
        parent = executed[edge["from"]]
        if parent["status"] != "ok":
            return "前置节点未执行，跳过此分支：" + parent["title"]
        if edge.get("when"):
            label, predicate = RULES[parent["action"]][edge["when"]]
            if not predicate(parent["evidence"]):
                return "条件不满足：" + parent["title"] + " · " + label
    return ""
