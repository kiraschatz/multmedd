
import io
import re
import uuid
import tempfile
from pathlib import Path

from flask import (
    Blueprint,
    current_app,
    jsonify,
    request,
    send_file
)

from . import editor


bp = Blueprint("vector", __name__)


# --------------------------------------------------
# ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
# --------------------------------------------------

def get_upload_folder():
    """Возвращает папку для загруженных файлов."""

    folder = current_app.config.get("UPLOAD_FOLDER")

    if not folder:
        folder = Path(current_app.root_path) / "uploads"

    return Path(folder)


# --------------------------------------------------
# 1. СОХРАНЕНИЕ ПРОЕКТА В .VDRAW
# --------------------------------------------------

@bp.route("/api/vector/save", methods=["POST"])
def save_project():

    try:
        project_data = request.get_json(silent=True)

        if not project_data:
            return jsonify({
                "success": False,
                "error": "Не переданы данные проекта."
            }), 400

        project_id = editor.save_vdraw(
            project_data,
            get_upload_folder()
        )

        return jsonify({
            "success": True,
            "project_id": project_id,
            "message": "Проект успешно сохранён."
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 400

    except Exception:
        current_app.logger.exception("Ошибка сохранения проекта")

        return jsonify({
            "success": False,
            "error": "Не удалось сохранить проект."
        }), 500


# --------------------------------------------------
# 2. ЗАГРУЗКА ПРОЕКТА ИЗ .VDRAW
# --------------------------------------------------

@bp.route("/api/vector/load/<project_id>", methods=["GET"])
def load_project(project_id):

    try:
        project = editor.load_vdraw(
            project_id,
            get_upload_folder()
        )

        return jsonify({
            "success": True,
            "project": project
        })

    except FileNotFoundError:
        return jsonify({
            "success": False,
            "error": "Проект не найден."
        }), 404

    except ValueError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 400

    except Exception:
        current_app.logger.exception("Ошибка загрузки проекта")

        return jsonify({
            "success": False,
            "error": "Не удалось загрузить проект."
        }), 500


@bp.route("/api/vector/projects", methods=["GET"])
def list_projects():
    try:
        projects = editor.list_vdraw_projects(get_upload_folder())
        return jsonify({"success": True, "projects": projects})
    except Exception:
        current_app.logger.exception("Ошибка получения списка проектов")
        return jsonify({
            "success": False,
            "error": "Не удалось получить список проектов."
        }), 500


@bp.route("/api/vector/download/<project_id>", methods=["GET"])
def download_vdraw(project_id):
    try:
        project = editor.load_vdraw(project_id, get_upload_folder())
        file_path = get_upload_folder() / "vector_projects" / f"{project_id}.vdraw"
        safe_name = re.sub(r"[^\w\-]+", "_", project.get("name") or "project").strip("_") or "project"
        return send_file(
            file_path,
            mimetype="application/json",
            as_attachment=True,
            download_name=f"{safe_name}.vdraw"
        )
    except FileNotFoundError:
        return jsonify({"success": False, "error": "Проект не найден."}), 404
    except ValueError as error:
        return jsonify({"success": False, "error": str(error)}), 400
    except Exception:
        current_app.logger.exception("Ошибка скачивания проекта")
        return jsonify({"success": False, "error": "Не удалось скачать проект."}), 500


@bp.route("/api/vector/export/svg", methods=["POST"])
def export_svg():
    try:
        data = request.get_json(silent=True) or {}
        svg_code = data.get("svg")
        editor.validate_svg(svg_code)

        return send_file(
            io.BytesIO(svg_code.encode("utf-8")),
            mimetype="image/svg+xml",
            as_attachment=True,
            download_name="project.svg"
        )
    except ValueError as error:
        return jsonify({"success": False, "error": str(error)}), 400
    except Exception:
        current_app.logger.exception("Ошибка экспорта SVG")
        return jsonify({
            "success": False,
            "error": "Не удалось экспортировать SVG."
        }), 500


# --------------------------------------------------
# 3. ЭКСПОРТ SVG В PNG
# --------------------------------------------------

@bp.route("/api/vector/export/png", methods=["POST"])
def export_png():

    try:
        data = request.get_json(silent=True) or {}
        svg_code = data.get("svg")

        with tempfile.TemporaryDirectory() as temp_folder:
            output_path = Path(temp_folder) / f"{uuid.uuid4()}.png"
            editor.export_svg_to_png(svg_code, output_path)
            payload = output_path.read_bytes()

        return send_file(
            io.BytesIO(payload),
            mimetype="image/png",
            as_attachment=True,
            download_name="project.png"
        )

    except ValueError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 400

    except RuntimeError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 500

    except Exception:
        current_app.logger.exception("Ошибка экспорта PNG")

        return jsonify({
            "success": False,
            "error": "Не удалось экспортировать PNG."
        }), 500


# --------------------------------------------------
# 4. ЭКСПОРТ SVG В PDF
# --------------------------------------------------

@bp.route("/api/vector/export/pdf", methods=["POST"])
def export_pdf():

    try:
        data = request.get_json(silent=True) or {}
        svg_code = data.get("svg")

        with tempfile.TemporaryDirectory() as temp_folder:
            output_path = Path(temp_folder) / f"{uuid.uuid4()}.pdf"
            editor.export_svg_to_pdf(svg_code, output_path)
            payload = output_path.read_bytes()

        return send_file(
            io.BytesIO(payload),
            mimetype="application/pdf",
            as_attachment=True,
            download_name="project.pdf"
        )

    except ValueError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 400

    except RuntimeError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 500

    except Exception:
        current_app.logger.exception("Ошибка экспорта PDF")

        return jsonify({
            "success": False,
            "error": "Не удалось экспортировать PDF."
        }), 500


# --------------------------------------------------
# 5. ТРАССИРОВКА РАСТРОВОГО ИЗОБРАЖЕНИЯ В SVG
# --------------------------------------------------

@bp.route("/api/vector/trace", methods=["POST"])
def trace_image():

    try:
        image_file = request.files.get("image")

        if not image_file or not image_file.filename:
            return jsonify({
                "success": False,
                "error": "Не выбрано изображение."
            }), 400

        extension = Path(image_file.filename).suffix.lower()

        allowed_extensions = {
            ".png", ".jpg", ".jpeg",
            ".bmp", ".tif", ".tiff", ".webp"
        }

        if extension not in allowed_extensions:
            return jsonify({
                "success": False,
                "error": "Неподдерживаемый формат изображения."
            }), 400

        threshold_value = request.form.get("threshold", "127")
        auto_value = request.form.get("auto_threshold", "false")
        auto_threshold = auto_value.lower() in (
            "true", "1", "yes"
        )

        if auto_threshold:
            threshold = 127
        else:
            try:
                threshold = int(threshold_value)
            except (TypeError, ValueError):
                return jsonify({
                    "success": False,
                    "error": "Порог должен быть числом."
                }), 400

        with tempfile.TemporaryDirectory() as temp_folder:

            image_path = (
                Path(temp_folder) /
                f"{uuid.uuid4()}{extension}"
            )

            image_file.save(image_path)

            if image_path.stat().st_size > editor.MAX_FILE_SIZE:
                return jsonify({
                    "success": False,
                    "error": "Изображение слишком большое."
                }), 400

            svg_code = editor.trace_raster_to_svg(
                image_path,
                threshold=threshold,
                auto_threshold=auto_threshold
            )

        return jsonify({
            "success": True,
            "svg": svg_code,
            "message": "Изображение успешно преобразовано в SVG."
        })

    except ValueError as error:
        return jsonify({
            "success": False,
            "error": str(error)
        }), 400

    except Exception:
        current_app.logger.exception("Ошибка трассировки")

        return jsonify({
            "success": False,
            "error": "Не удалось преобразовать изображение."
        }), 500


@bp.route("/api/vector/delete/<project_id>", methods=["DELETE", "POST"])
def delete_project(project_id):
    try:
        editor.delete_vdraw(project_id, get_upload_folder())
        return jsonify({"success": True, "message": "Проект удалён."})
    except FileNotFoundError:
        return jsonify({"success": False, "error": "Проект не найден."}), 404
    except ValueError as error:
        return jsonify({"success": False, "error": str(error)}), 400
    except Exception:
        current_app.logger.exception("Ошибка удаления проекта")
        return jsonify({"success": False, "error": "Не удалось удалить проект."}), 500


@bp.route("/api/vector/text-to-path", methods=["POST"])
def text_to_path():
    try:
        data = request.get_json(silent=True) or {}
        d = editor.text_to_svg_path(
            text=data.get("text", ""),
            font_family=data.get("font_family", "Arial"),
            font_size=data.get("font_size", 28),
            x=data.get("x", 0),
            y=data.get("y", 0),
            bold=bool(data.get("bold", False)),
            italic=bool(data.get("italic", False)),
        )
        return jsonify({"success": True, "d": d})
    except (ValueError, FileNotFoundError) as error:
        return jsonify({"success": False, "error": str(error)}), 400
    except Exception:
        current_app.logger.exception("Ошибка преобразования текста в контуры")
        return jsonify({"success": False, "error": "Не удалось преобразовать текст."}), 500
