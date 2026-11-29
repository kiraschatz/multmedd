import io
from pathlib import Path

from flask import Blueprint, current_app, jsonify, request, send_file

from . import model_3d


bp = Blueprint("three_d", __name__)


def _storage_dir() -> Path:
    folder = current_app.config.get("UPLOAD_FOLDER")
    base = Path(folder) if folder else Path(current_app.root_path) / "uploads"
    return base / "three_d"


@bp.route("/api/3d/scene", methods=["POST"])
def create_scene_route():
    """Создаёт новую 3D-сцену заданного размера."""
    try:
        data = request.get_json(silent=True) or {}
        name = data.get("name", "Новая 3D-сцена")
        size = data.get("size", [10, 10, 10])
        scene = model_3d.create_scene(_storage_dir(), name=name, size=size)
        return jsonify({"success": True, "scene": scene})
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except Exception:
        current_app.logger.exception("Ошибка создания 3D-сцены")
        return jsonify({"success": False, "error": "Не удалось создать 3D-сцену."}), 500


@bp.route("/api/3d/scene/<scene_id>", methods=["GET"])
def get_scene_route(scene_id):
    """Возвращает JSON-описание 3D-сцены."""
    try:
        scene = model_3d.load_scene(_storage_dir(), scene_id)
        return jsonify({"success": True, "scene": scene})
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except FileNotFoundError as err:
        return jsonify({"success": False, "error": str(err)}), 404
    except Exception:
        current_app.logger.exception("Ошибка загрузки 3D-сцены")
        return jsonify({"success": False, "error": "Не удалось загрузить 3D-сцену."}), 500


@bp.route("/api/3d/scene/<scene_id>/object", methods=["POST"])
def add_object_route(scene_id):
    """Добавляет примитив (куб, сферу, цилиндр, конус, тор) в сцену."""
    try:
        data = request.get_json(silent=True) or {}
        scene, obj = model_3d.add_object_to_scene(_storage_dir(), scene_id, data)
        return jsonify({"success": True, "scene": scene, "object": obj})
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except FileNotFoundError as err:
        return jsonify({"success": False, "error": str(err)}), 404
    except Exception:
        current_app.logger.exception("Ошибка добавления 3D-объекта")
        return jsonify({"success": False, "error": "Не удалось добавить 3D-объект."}), 500


@bp.route("/api/3d/scene/<scene_id>/object/<obj_id>", methods=["PUT", "PATCH"])
def update_object_route(scene_id, obj_id):
    """Обновляет размеры, позицию, масштаб, поворот и цвет объекта."""
    try:
        data = request.get_json(silent=True) or {}
        scene, obj = model_3d.update_object_in_scene(_storage_dir(), scene_id, obj_id, data)
        return jsonify({"success": True, "scene": scene, "object": obj})
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except FileNotFoundError as err:
        return jsonify({"success": False, "error": str(err)}), 404
    except Exception:
        current_app.logger.exception("Ошибка обновления 3D-объекта")
        return jsonify({"success": False, "error": "Не удалось обновить 3D-объект."}), 500


@bp.route("/api/3d/scene/<scene_id>/object/<obj_id>", methods=["DELETE"])
def delete_object_route(scene_id, obj_id):
    """Удаляет объект из 3D-сцены."""
    try:
        scene = model_3d.delete_object_from_scene(_storage_dir(), scene_id, obj_id)
        return jsonify({"success": True, "scene": scene})
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except FileNotFoundError as err:
        return jsonify({"success": False, "error": str(err)}), 404
    except Exception:
        current_app.logger.exception("Ошибка удаления 3D-объекта")
        return jsonify({"success": False, "error": "Не удалось удалить 3D-объект."}), 500


@bp.route("/api/3d/scene/<scene_id>/glb", methods=["GET"])
def export_glb_route(scene_id):
    """Экспортирует 3D-сцену в формат GLB для отображения в Three.js или скачивания."""
    try:
        glb_bytes = model_3d.export_scene_glb(_storage_dir(), scene_id)
        download = request.args.get("download") == "1"
        return send_file(
            io.BytesIO(glb_bytes),
            mimetype="model/gltf-binary",
            as_attachment=download,
            download_name=f"scene-{scene_id[:8]}.glb",
        )
    except ValueError as err:
        return jsonify({"success": False, "error": str(err)}), 400
    except FileNotFoundError as err:
        return jsonify({"success": False, "error": str(err)}), 404
    except Exception:
        current_app.logger.exception("Ошибка экспорта 3D-сцены в GLB")
        return jsonify({"success": False, "error": "Не удалось экспортировать GLB."}), 500
