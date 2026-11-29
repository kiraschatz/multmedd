import json
import math
import uuid
from pathlib import Path

import numpy as np
import open3d as o3d
import trimesh


PRIMITIVE_DEFAULTS = {
    "cube": {"width": 1.5, "height": 1.5, "depth": 1.5},
    "sphere": {"radius": 0.9},
    "cylinder": {"radius": 0.75, "height": 1.8},
    "cone": {"radius": 0.85, "height": 1.8},
    "torus": {"major_radius": 0.9, "minor_radius": 0.3},
}

PRIMITIVE_LABELS = {
    "cube": "Куб",
    "sphere": "Сфера",
    "cylinder": "Цилиндр",
    "cone": "Конус",
    "torus": "Тор",
}


def _hex_to_rgba(hex_color: str) -> list[int]:
    """Преобразует HEX-цвет (#RRGGBB) в список [R, G, B, A]."""
    cleaned = (hex_color or "#8b83ff").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    if len(cleaned) != 6:
        return [139, 131, 255, 255]
    try:
        r = int(cleaned[0:2], 16)
        g = int(cleaned[2:4], 16)
        b = int(cleaned[4:6], 16)
        return [r, g, b, 255]
    except ValueError:
        return [139, 131, 255, 255]


def _clamp_positive(value, default: float, min_val: float = 0.05, max_val: float = 100.0) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(min_val, min(max_val, num))


def _safe_float(value, default: float = 0.0, min_val: float = -1000.0, max_val: float = 1000.0) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(min_val, min(max_val, num))


def normalize_scene_size(size) -> list[float]:
    """Проверяет и нормализует размеры 3D-сцены [X, Y, Z]."""
    if not isinstance(size, (list, tuple)) or len(size) != 3:
        return [10.0, 10.0, 10.0]
    return [
        _clamp_positive(size[0], 10.0, 1.0, 200.0),
        _clamp_positive(size[1], 10.0, 1.0, 200.0),
        _clamp_positive(size[2], 10.0, 1.0, 200.0),
    ]


def normalize_primitive_params(kind: str, params: dict | None) -> dict:
    """Нормализует параметры размеров для выбранного примитива."""
    if kind not in PRIMITIVE_DEFAULTS:
        raise ValueError(f"Неподдерживаемый тип примитива: {kind}")
    defaults = PRIMITIVE_DEFAULTS[kind]
    raw = params if isinstance(params, dict) else {}

    if kind == "cube":
        return {
            "width": _clamp_positive(raw.get("width"), defaults["width"]),
            "height": _clamp_positive(raw.get("height"), defaults["height"]),
            "depth": _clamp_positive(raw.get("depth"), defaults["depth"]),
        }
    if kind == "sphere":
        return {
            "radius": _clamp_positive(raw.get("radius"), defaults["radius"]),
        }
    if kind in {"cylinder", "cone"}:
        return {
            "radius": _clamp_positive(raw.get("radius"), defaults["radius"]),
            "height": _clamp_positive(raw.get("height"), defaults["height"]),
        }
    # torus
    major = _clamp_positive(raw.get("major_radius"), defaults["major_radius"], min_val=0.1)
    minor = _clamp_positive(raw.get("minor_radius"), defaults["minor_radius"], min_val=0.03)
    if minor >= major:
        minor = round(major * 0.45, 3)
    return {
        "major_radius": major,
        "minor_radius": minor,
    }


def create_primitive_mesh(kind: str, params: dict) -> trimesh.Trimesh:
    """Создаёт 3D-примитив через trimesh."""
    p = normalize_primitive_params(kind, params)

    if kind == "cube":
        mesh = trimesh.creation.box(extents=[p["width"], p["height"], p["depth"]])
    elif kind == "sphere":
        mesh = trimesh.creation.icosphere(subdivisions=3, radius=p["radius"])
    elif kind == "cylinder":
        mesh = trimesh.creation.cylinder(radius=p["radius"], height=p["height"], sections=36)
        rot = trimesh.transformations.rotation_matrix(math.radians(-90.0), [1, 0, 0])
        mesh.apply_transform(rot)
    elif kind == "cone":
        mesh = trimesh.creation.cone(radius=p["radius"], height=p["height"], sections=36)
        rot = trimesh.transformations.rotation_matrix(math.radians(-90.0), [1, 0, 0])
        mesh.apply_transform(rot)
        mesh.apply_translation([0.0, -p["height"] / 2.0, 0.0])
    elif kind == "torus":
        mesh = trimesh.creation.torus(
            major_radius=p["major_radius"],
            minor_radius=p["minor_radius"],
            major_sections=40,
            minor_sections=24,
        )
        rot = trimesh.transformations.rotation_matrix(math.radians(90.0), [1, 0, 0])
        mesh.apply_transform(rot)
    else:
        raise ValueError(f"Неизвестный примитив: {kind}")

    return mesh


def build_transform_matrix(
    position: list[float],
    rotation: list[float],
    scale: list[float],
) -> np.ndarray:
    """Собирает матрицу 4x4: масштабирование -> вращение (XYZ, град.) -> перемещение."""
    sx, sy, sz = scale
    rx, ry, rz = [math.radians(a) for a in rotation]
    tx, ty, tz = position

    scale_mat = np.diag([sx, sy, sz, 1.0])
    rot_mat = trimesh.transformations.euler_matrix(rx, ry, rz, axes="sxyz")
    trans_mat = trimesh.transformations.translation_matrix([tx, ty, tz])
    return trans_mat @ rot_mat @ scale_mat


def build_transformed_mesh(obj_data: dict) -> trimesh.Trimesh:
    """Создаёт меш объекта и применяет к нему трансформации и цвет."""
    mesh = create_primitive_mesh(obj_data["type"], obj_data.get("params", {}))
    pos = obj_data.get("position", [0.0, 0.0, 0.0])
    rot = obj_data.get("rotation", [0.0, 0.0, 0.0])
    scale = obj_data.get("scale", [1.0, 1.0, 1.0])

    matrix = build_transform_matrix(pos, rot, scale)
    mesh.apply_transform(matrix)

    rgba = _hex_to_rgba(obj_data.get("color", "#8b83ff"))
    face_colors = np.tile(np.array(rgba, dtype=np.uint8), (len(mesh.faces), 1))
    mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, face_colors=face_colors)
    return mesh


def analyze_mesh_with_open3d(mesh: trimesh.Trimesh, scene_size: list[float]) -> dict:
    """Проверяет геометрию созданного/трансформированного объекта через Open3D."""
    o3d_mesh = o3d.geometry.TriangleMesh()
    o3d_mesh.vertices = o3d.utility.Vector3dVector(np.asarray(mesh.vertices, dtype=np.float64))
    o3d_mesh.triangles = o3d.utility.Vector3iVector(np.asarray(mesh.faces, dtype=np.int32))
    o3d_mesh.compute_vertex_normals()

    aabb = o3d_mesh.get_axis_aligned_bounding_box()
    min_b = [round(float(v), 3) for v in aabb.get_min_bound()]
    max_b = [round(float(v), 3) for v in aabb.get_max_bound()]

    half_x, half_y, half_z = [s / 2.0 for s in scene_size]
    within_bounds = (
        min_b[0] >= -half_x - 1e-4
        and max_b[0] <= half_x + 1e-4
        and min_b[1] >= -half_y - 1e-4
        and max_b[1] <= half_y + 1e-4
        and min_b[2] >= -half_z - 1e-4
        and max_b[2] <= half_z + 1e-4
    )

    volume = 0.0
    if o3d_mesh.is_watertight():
        try:
            volume = float(o3d_mesh.get_volume())
        except Exception:
            volume = float(abs(mesh.volume))

    return {
        "vertices": len(o3d_mesh.vertices),
        "triangles": len(o3d_mesh.triangles),
        "surface_area": round(float(o3d_mesh.get_surface_area()), 3),
        "volume": round(volume, 3),
        "is_watertight": bool(o3d_mesh.is_watertight()),
        "is_edge_manifold": bool(o3d_mesh.is_edge_manifold()),
        "bounds_min": min_b,
        "bounds_max": max_b,
        "within_scene_bounds": within_bounds,
    }


def _scene_path(storage_dir: Path, scene_id: str) -> Path:
    storage_dir.mkdir(parents=True, exist_ok=True)
    return storage_dir / f"scene-{scene_id}.json"


def _valid_scene_id(scene_id: str) -> bool:
    return bool(scene_id) and len(scene_id) == 32 and all(c in "0123456789abcdef" for c in scene_id)


def create_scene(storage_dir: Path, name: str = "Новая 3D-сцена", size=None) -> dict:
    """Создаёт новую пустую 3D-сцену заданного размера."""
    scene_id = uuid.uuid4().hex
    scene = {
        "scene_id": scene_id,
        "name": (name or "Новая 3D-сцена").strip()[:80],
        "size": normalize_scene_size(size),
        "objects": [],
    }
    save_scene(storage_dir, scene)
    return scene


def load_scene(storage_dir: Path, scene_id: str) -> dict:
    """Загружает состояние 3D-сцены из JSON."""
    if not _valid_scene_id(scene_id):
        raise ValueError("Некорректный идентификатор 3D-сцены.")
    path = _scene_path(storage_dir, scene_id)
    if not path.is_file():
        raise FileNotFoundError("3D-сцена не найдена.")
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_scene(storage_dir: Path, scene: dict) -> None:
    """Сохраняет состояние 3D-сцены в JSON."""
    path = _scene_path(storage_dir, scene["scene_id"])
    with path.open("w", encoding="utf-8") as fh:
        json.dump(scene, fh, ensure_ascii=False, indent=2)


def add_object_to_scene(storage_dir: Path, scene_id: str, payload: dict) -> tuple[dict, dict]:
    """Добавляет 3D-примитив в сцену и проверяет его геометрию через Open3D."""
    scene = load_scene(storage_dir, scene_id)
    kind = payload.get("type", "cube")
    params = normalize_primitive_params(kind, payload.get("params"))

    pos_raw = payload.get("position") or [0, 0, 0]
    rot_raw = payload.get("rotation") or [0, 0, 0]
    scale_raw = payload.get("scale") or [1, 1, 1]

    obj = {
        "id": uuid.uuid4().hex[:12],
        "name": (payload.get("name") or f"{PRIMITIVE_LABELS[kind]} {len(scene['objects']) + 1}").strip()[:60],
        "type": kind,
        "params": params,
        "position": [_safe_float(v, 0.0, -200.0, 200.0) for v in (pos_raw[:3] if len(pos_raw) >= 3 else [0, 0, 0])],
        "rotation": [_safe_float(v, 0.0, -3600.0, 3600.0) for v in (rot_raw[:3] if len(rot_raw) >= 3 else [0, 0, 0])],
        "scale": [_clamp_positive(v, 1.0, 0.05, 50.0) for v in (scale_raw[:3] if len(scale_raw) >= 3 else [1, 1, 1])],
        "color": payload.get("color") or "#8b83ff",
    }

    mesh = build_transformed_mesh(obj)
    obj["geometry_info"] = analyze_mesh_with_open3d(mesh, scene["size"])

    scene["objects"].append(obj)
    save_scene(storage_dir, scene)
    return scene, obj


def update_object_in_scene(storage_dir: Path, scene_id: str, obj_id: str, payload: dict) -> tuple[dict, dict]:
    """Обновляет размеры, позицию, масштаб, поворот и цвет объекта в сцене."""
    scene = load_scene(storage_dir, scene_id)
    target = next((o for o in scene["objects"] if o["id"] == obj_id), None)
    if target is None:
        raise FileNotFoundError("Объект в сцене не найден.")

    if "name" in payload and isinstance(payload["name"], str) and payload["name"].strip():
        target["name"] = payload["name"].strip()[:60]
    if "params" in payload:
        target["params"] = normalize_primitive_params(target["type"], payload["params"])
    if "position" in payload and isinstance(payload["position"], list) and len(payload["position"]) == 3:
        target["position"] = [_safe_float(v, 0.0, -200.0, 200.0) for v in payload["position"]]
    if "rotation" in payload and isinstance(payload["rotation"], list) and len(payload["rotation"]) == 3:
        target["rotation"] = [_safe_float(v, 0.0, -3600.0, 3600.0) for v in payload["rotation"]]
    if "scale" in payload and isinstance(payload["scale"], list) and len(payload["scale"]) == 3:
        target["scale"] = [_clamp_positive(v, 1.0, 0.05, 50.0) for v in payload["scale"]]
    if "color" in payload and isinstance(payload["color"], str):
        target["color"] = payload["color"]

    mesh = build_transformed_mesh(target)
    target["geometry_info"] = analyze_mesh_with_open3d(mesh, scene["size"])

    save_scene(storage_dir, scene)
    return scene, target


def delete_object_from_scene(storage_dir: Path, scene_id: str, obj_id: str) -> dict:
    """Удаляет объект из 3D-сцены."""
    scene = load_scene(storage_dir, scene_id)
    before = len(scene["objects"])
    scene["objects"] = [o for o in scene["objects"] if o["id"] != obj_id]
    if len(scene["objects"]) == before:
        raise FileNotFoundError("Объект в сцене не найден.")
    save_scene(storage_dir, scene)
    return scene


def export_scene_glb(storage_dir: Path, scene_id: str) -> bytes:
    """Собирает сцену trimesh и экспортирует её в бинарный формат GLB."""
    scene_data = load_scene(storage_dir, scene_id)
    tm_scene = trimesh.Scene()

    for obj in scene_data["objects"]:
        mesh = build_transformed_mesh(obj)
        tm_scene.add_geometry(mesh, node_name=obj["id"], geom_name=obj["id"])

    glb_bytes = tm_scene.export(file_type="glb")
    if isinstance(glb_bytes, str):
        return glb_bytes.encode("utf-8")
    return glb_bytes
