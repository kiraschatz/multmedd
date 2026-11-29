import os
import sys
import uuid
import importlib
import pkgutil
import webbrowser
from threading import Timer

from flask import (
    Flask,
    render_template,
    request,
    redirect,
    url_for,
    flash,
    send_from_directory,
)

from werkzeug.utils import secure_filename
from werkzeug.exceptions import RequestEntityTooLarge
from PIL import Image
from modules import raster_pil, raster_cv


# ==========================================
# 1. НАСТРОЙКИ ПРИЛОЖЕНИЯ
# ==========================================

IS_FROZEN = getattr(sys, "frozen", False)
BASE_DIR = os.path.dirname(sys.executable) if IS_FROZEN else os.path.abspath(os.path.dirname(__file__))
RESOURCE_DIR = getattr(sys, "_MEIPASS", BASE_DIR)
UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")

ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "bmp", "tiff"}
MAX_FILE_SIZE = 20 * 1024 * 1024
MAX_PIXELS = 40_000_000

app = Flask(
    __name__,
    template_folder=os.path.join(RESOURCE_DIR, "templates"),
    static_folder=os.path.join(RESOURCE_DIR, "static"),
)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "dev-secret-key-change-me")
app.config["UPLOAD_FOLDER"] = UPLOAD_FOLDER
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_SIZE

os.makedirs(UPLOAD_FOLDER, exist_ok=True)


# ==========================================
# 2. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
# ==========================================

def allowed_file(filename):
    """Проверяет расширение загружаемого файла."""
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


def get_display_filename(filename):
    """Возвращает безопасное отображаемое имя файла, сохраняя имя при кириллице."""
    base_name = os.path.basename(filename or "").strip()
    safe_name = secure_filename(base_name)
    if "." in safe_name and safe_name.rsplit(".", 1)[0]:
        return safe_name
    return base_name or "image"


def valid_image_id(image_id):
    """Проверяет, что ID имеет формат UUID hex, созданный сервером."""
    return (
        len(image_id) == 32
        and all(char in "0123456789abcdef" for char in image_id)
    )


def find_raster_file(image_id, suffix):
    """Находит файл редактора по серверному ID и окончанию имени."""
    prefix = f"raster-{image_id}-{suffix}."
    matches = [
        name for name in os.listdir(UPLOAD_FOLDER)
        if name.startswith(prefix)
    ]
    return sorted(matches)[-1] if matches else None


def delete_raster_files(image_id, suffix):
    """Удаляет старые файлы указанного типа для одного изображения."""
    prefix = f"raster-{image_id}-{suffix}."
    for name in os.listdir(UPLOAD_FOLDER):
        if name.startswith(prefix):
            path = os.path.join(UPLOAD_FOLDER, name)
            if os.path.isfile(path):
                os.remove(path)


def get_raster_template_context(image_id=None, source_name=None, form_data=None,
                                selected_operation=None):
    """Собирает единый контекст редактора, в том числе после ошибки."""
    context = {
        "image_id": image_id or None,
        "source_name": source_name,
        "form_data": form_data or {},
        "selected_operation": selected_operation or (
            (form_data or {}).get("operation", "negative")
        ),
        "result_ready": False,
    }

    if image_id and valid_image_id(image_id):
        found_source = find_raster_file(image_id, "source")
        if found_source:
            source_path = os.path.join(UPLOAD_FOLDER, found_source)
            try:
                with Image.open(source_path) as src_image:
                    context["source_size"] = src_image.size
                context["source_format"] = os.path.splitext(found_source)[1][1:].upper()
            except OSError:
                pass

        result_name = find_raster_file(image_id, "result")
        if result_name:
            result_path = os.path.join(UPLOAD_FOLDER, result_name)
            try:
                with Image.open(result_path) as result_image:
                    context["result_size"] = result_image.size
                context["result_format"] = os.path.splitext(result_name)[1][1:].upper()
                context["result_ready"] = True
            except OSError:
                context["result_ready"] = False

        context["histogram_ready"] = bool(find_raster_file(image_id, "histogram"))

        if not source_name:
            context["source_name"] = found_source

    return context


def _parse_int(value, field_label):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise ValueError(f"Поле «{field_label}» должно быть целым числом.")


def _parse_float(value, field_label):
    try:
        return float(value)
    except (TypeError, ValueError):
        raise ValueError(f"Поле «{field_label}» должно быть числом.")


def render_raster_error(message, image_id=None, status=400, form_data=None):
    flash(message, "error")
    context = get_raster_template_context(
        image_id=image_id,
        form_data=form_data,
    )
    return render_template("raster.html", **context), status


# ==========================================
# 3. ГЛАВНАЯ СТРАНИЦА И РЕДАКТОРЫ
# ==========================================

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/raster")
def raster():
    return render_template("raster.html", form_data={}, selected_operation="negative")


@app.route("/vector")
def vector():
    return render_template("vector.html")


@app.route("/3d")
def three_d():
    return render_template("three_d.html")


# ==========================================
# 4. ЗАГРУЗКА ИСХОДНОГО ИЗОБРАЖЕНИЯ
# ==========================================

@app.route("/raster/upload", methods=["POST"])
def raster_upload():
    image_file = request.files.get("image")

    if image_file is None or not image_file.filename:
        return render_raster_error("Выберите изображение для загрузки.")

    if not allowed_file(image_file.filename):
        return render_raster_error(
            "Поддерживаются PNG, JPG, WEBP, BMP и TIFF."
        )

    extension = image_file.filename.rsplit(".", 1)[-1].lower()
    display_name = get_display_filename(image_file.filename)
    image_id = uuid.uuid4().hex
    filename = f"raster-{image_id}-source.{extension}"
    path = os.path.join(UPLOAD_FOLDER, filename)

    try:
        image_file.save(path)

        with raster_pil.open_image(path) as image:
            if image.width * image.height > MAX_PIXELS:
                raise ValueError(
                    "Изображение слишком большое (максимум 40 мегапикселей)."
                )
            histogram_name = f"raster-{image_id}-histogram.png"
            raster_pil.save_histogram(
                image, os.path.join(UPLOAD_FOLDER, histogram_name)
            )

        context = get_raster_template_context(
            image_id=image_id,
            source_name=display_name,
        )
        return render_template("raster.html", **context)

    except Exception as error:
        if os.path.exists(path):
            os.remove(path)

        app.logger.info("Ошибка загрузки в растровый редактор: %s", error)
        message = (
            str(error)
            if isinstance(error, ValueError)
            else "Не удалось прочитать файл как изображение."
        )
        return render_raster_error(message)


# ==========================================
# 5. ОБРАБОТКА ИЗОБРАЖЕНИЯ
# ==========================================

@app.route("/raster/apply", methods=["POST"])
def raster_apply():
    image_id = request.form.get("image_id", "")
    form_data = request.form.to_dict()
    operation = request.form.get("operation", "")

    try:
        if not valid_image_id(image_id):
            raise ValueError("Сначала загрузите изображение.")

        source_name = find_raster_file(image_id, "source")
        if not source_name:
            raise ValueError(
                "Исходное изображение не найдено. Загрузите его ещё раз."
            )

        apply_to = request.form.get("apply_to", "original")
        if apply_to not in {"original", "current"}:
            apply_to = "original"

        current_name = find_raster_file(image_id, "result")
        if apply_to == "current" and current_name:
            input_name = current_name
        else:
            input_name = source_name
            if apply_to == "current" and not current_name:
                flash(
                    "Текущего результата ещё нет — операция применена к исходному изображению.",
                    "info",
                )

        input_path = os.path.join(UPLOAD_FOLDER, input_name)

        # Важно: сначала полностью открываем и обрабатываем входной файл.
        # Старый результат удаляем только после обработки, чтобы не потерять
        # изображение, если пользователь выбрал «Применить к текущему».
        with raster_pil.open_image(input_path) as image:
            if operation == "negative":
                result = raster_pil.negative_effect(image)

            elif operation == "sepia":
                result = raster_pil.sepia_effect(image)

            elif operation == "grayscale":
                result = raster_pil.grayscale_effect(image)

            elif operation == "channels":
                result = raster_pil.swap_channels_merge(
                    image, request.form.get("channel_order", "BRG")
                )

            elif operation == "channel_split":
                channel_name = request.form.get("split_channel", "R").upper()
                r_ch, g_ch, b_ch = raster_pil.get_channels(image)
                channel_map = {"R": r_ch, "G": g_ch, "B": b_ch}
                if channel_name not in channel_map:
                    raise ValueError("Выберите канал R, G или B.")
                result = channel_map[channel_name]

            elif operation == "thumbnail":
                width = _parse_int(request.form.get("thumb_width", ""), "Макс. ширина")
                height = _parse_int(request.form.get("thumb_height", ""), "Макс. высота")
                if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
                    raise ValueError("Проверьте максимальные размеры миниатюры.")
                result = raster_pil.thumbnail_image(image, (width, height))

            elif operation == "flip_horizontal":
                result = raster_pil.flip_horizontal(image)

            elif operation == "flip_vertical":
                result = raster_pil.flip_vertical(image)

            elif operation == "cv_resize":
                width = _parse_int(request.form.get("width", ""), "Ширина")
                height = _parse_int(request.form.get("height", ""), "Высота")
                interpolation = request.form.get("interpolation", "auto")

                if width <= 0 or height <= 0:
                    raise ValueError("Ширина и высота должны быть больше нуля.")
                if width * height > MAX_PIXELS:
                    raise ValueError(
                        "Размер результата не должен превышать 40 мегапикселей."
                    )

                result = raster_cv.resize_image(image, width, height, interpolation)

            elif operation == "cv_crop":
                x = _parse_int(request.form.get("x", ""), "Координата X")
                y = _parse_int(request.form.get("y", ""), "Координата Y")
                width = _parse_int(request.form.get("crop_width", ""), "Ширина области")
                height = _parse_int(request.form.get("crop_height", ""), "Высота области")
                result = raster_cv.crop_rectangle(image, x, y, width, height)

            elif operation == "cv_crop_mask":
                mask_file = request.files.get("mask")
                if mask_file is None or not mask_file.filename:
                    raise ValueError("Для обрезки по маске загрузите файл маски.")

                if not allowed_file(mask_file.filename):
                    raise ValueError("Файл маски должен быть изображением.")

                with Image.open(mask_file.stream) as mask_image:
                    mask = mask_image.convert("L").copy()

                if mask.size != image.size:
                    raise ValueError(
                        "Размер маски должен совпадать с размером обрабатываемого изображения."
                    )

                result = raster_cv.crop_by_mask(image, mask)

            elif operation == "cv_flip":
                direction = request.form.get("direction", "horizontal")
                result = raster_cv.flip_image(image, direction)

            elif operation == "cv_rotate":
                angle = _parse_float(request.form.get("angle", "0"), "Угол поворота")
                center_x_text = request.form.get("center_x", "").strip()
                center_y_text = request.form.get("center_y", "").strip()

                if not -360 <= angle <= 360:
                    raise ValueError("Угол должен быть от −360 до 360 градусов.")

                center_x = _parse_float(center_x_text, "Центр X") if center_x_text else None
                center_y = _parse_float(center_y_text, "Центр Y") if center_y_text else None

                result = raster_cv.rotate_image(
                    image,
                    angle,
                    center_x=center_x,
                    center_y=center_y,
                    expand=True,
                )

            elif operation == "brightness_contrast":
                brightness = _parse_float(request.form.get("brightness", "0"), "Яркость")
                contrast = _parse_float(request.form.get("contrast", "1"), "Контраст")

                if not -100 <= brightness <= 100:
                    raise ValueError("Яркость должна быть от −100 до 100.")
                if not 0 <= contrast <= 3:
                    raise ValueError("Контраст должен быть от 0 до 3.")

                result = raster_cv.adjust_brightness_contrast(
                    image, brightness, contrast
                )

            elif operation == "rgb_balance":
                red = _parse_float(request.form.get("red", "1"), "Красный (R)")
                green = _parse_float(request.form.get("green", "1"), "Зелёный (G)")
                blue = _parse_float(request.form.get("blue", "1"), "Синий (B)")

                if any(value < 0 or value > 3 for value in (red, green, blue)):
                    raise ValueError("Значения RGB должны быть от 0 до 3.")

                result = raster_cv.adjust_rgb(image, red, green, blue)

            elif operation == "gaussian_noise":
                mean = _parse_float(request.form.get("noise_mean", "0"), "Среднее значение шума")
                sigma = _parse_float(request.form.get("noise_sigma", "20"), "Сила шума")

                if not -50 <= mean <= 50:
                    raise ValueError("Среднее значение шума должно быть от −50 до 50.")
                if not 0 <= sigma <= 100:
                    raise ValueError("Сила гауссовского шума должна быть от 0 до 100.")

                result = raster_cv.add_gaussian_noise(image, mean, sigma)

            elif operation == "salt_pepper_noise":
                amount = _parse_float(request.form.get("noise_amount", "0.03"), "Количество шума")

                if not 0 <= amount <= 0.5:
                    raise ValueError("Количество шума должно быть от 0 до 0.5.")

                result = raster_cv.add_salt_pepper_noise(image, amount)

            elif operation == "blur":
                blur_type = request.form.get("blur_type", "gaussian")
                kernel_size = _parse_int(request.form.get("kernel_size", "5"), "Размер ядра")

                if kernel_size < 1 or kernel_size > 99:
                    raise ValueError("Размер ядра размытия должен быть от 1 до 99.")

                if kernel_size % 2 == 0:
                    kernel_size += 1

                result = raster_cv.blur_image(image, blur_type, kernel_size)

            elif operation == "rotate":
                angle = _parse_float(request.form.get("angle", "90"), "Угол поворота")
                if not -360 <= angle <= 360:
                    raise ValueError("Угол должен быть от −360 до 360 градусов.")
                result = raster_pil.rotate_image_expand(image, angle)

            elif operation == "resize":
                width = _parse_int(request.form.get("width", ""), "Ширина")
                height = _parse_int(request.form.get("height", ""), "Высота")
                if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
                    raise ValueError("Проверьте ширину и высоту изображения.")
                result = raster_pil.resize_image(image, (width, height))

            elif operation == "crop":
                coords = (
                    _parse_int(request.form.get("left", ""), "Левая граница"),
                    _parse_int(request.form.get("top", ""), "Верхняя граница"),
                    _parse_int(request.form.get("right", ""), "Правая граница"),
                    _parse_int(request.form.get("bottom", ""), "Нижняя граница"),
                )
                result = raster_pil.crop_image(image, coords)

            else:
                raise ValueError("Выберите операцию обработки.")

        if result.width * result.height > MAX_PIXELS:
            raise ValueError("Размер результата не должен превышать 40 мегапикселей.")

        output_format = request.form.get("output_format", "PNG").upper()
        if output_format not in {"PNG", "JPEG", "TIFF"}:
            raise ValueError("Выберите PNG, JPEG или TIFF.")

        extension = {"PNG": "png", "JPEG": "jpg", "TIFF": "tiff"}[output_format]
        result_name = f"raster-{image_id}-result.{extension}"
        result_path = os.path.join(UPLOAD_FOLDER, result_name)

        if output_format == "JPEG":
            quality = _parse_int(request.form.get("jpeg_quality", "90"), "Качество JPEG")
            if not 1 <= quality <= 100:
                raise ValueError("Качество JPEG должно быть от 1 до 100.")

        # Удаляем предыдущий результат любого формата, чтобы не оставалось
        # нескольких файлов result с разными расширениями.
        delete_raster_files(image_id, "result")

        if output_format == "JPEG":
            raster_pil._to_rgb(result).save(
                result_path, format="JPEG", quality=quality, optimize=True
            )
        else:
            result.save(result_path, format=output_format)

        histogram_name = f"raster-{image_id}-histogram.png"
        raster_pil.save_histogram(
            result, os.path.join(UPLOAD_FOLDER, histogram_name)
        )

        context = get_raster_template_context(
            image_id=image_id,
            source_name=source_name,
            form_data=form_data,
            selected_operation=operation,
        )
        return render_template("raster.html", **context)

    except (ValueError, TypeError, OSError) as error:
        return render_raster_error(
            str(error), image_id=image_id, form_data=form_data
        )

    except Exception:
        app.logger.exception("Ошибка обработки растрового изображения")
        return render_raster_error(
            "Не удалось обработать изображение. Проверьте параметры и попробуйте снова.",
            image_id=image_id,
            status=500,
            form_data=form_data,
        )


# ==========================================
# 6. ПРОСМОТР И СКАЧИВАНИЕ ФАЙЛОВ
# ==========================================

@app.route("/raster/image/<image_id>/<kind>")
def raster_image(image_id, kind):
    if not valid_image_id(image_id):
        return "Файл не найден.", 404

    if kind not in {"source", "result", "histogram"}:
        return "Файл не найден.", 404

    filename = find_raster_file(image_id, kind)
    if filename:
        response = send_from_directory(UPLOAD_FOLDER, filename, max_age=0)
        response.headers["Cache-Control"] = "no-store"
        return response

    return "Файл не найден.", 404


@app.route("/raster/download/<image_id>")
def raster_download(image_id):
    if not valid_image_id(image_id):
        return "Файл не найден.", 404

    filename = find_raster_file(image_id, "result")
    if not filename:
        return "Файл не найден.", 404

    return send_from_directory(UPLOAD_FOLDER, filename, as_attachment=True)


# ==========================================
# 7. ОБЩАЯ ЗАГРУЗКА ФАЙЛОВ
# ==========================================

@app.route("/upload", methods=["POST"])
def upload_file():
    try:
        if "file" not in request.files:
            flash("Файл не был передан.", "error")
            return redirect(request.referrer or url_for("index"))

        file = request.files["file"]

        if not file.filename:
            flash("Вы не выбрали файл.", "error")
            return redirect(request.referrer or url_for("index"))

        if not allowed_file(file.filename):
            flash(
                "Неподдерживаемый формат файла. Разрешены PNG, JPG, JPEG, WEBP, BMP, TIFF.",
                "error",
            )
            return redirect(request.referrer or url_for("index"))

        if not file.stream.read(1):
            flash("Загруженный файл пустой.", "error")
            return redirect(request.referrer or url_for("index"))

        file.stream.seek(0)
        original_filename = get_display_filename(file.filename)
        extension = file.filename.rsplit(".", 1)[1].lower()
        new_filename = f"{uuid.uuid4().hex}.{extension}"
        save_path = os.path.join(UPLOAD_FOLDER, new_filename)
        file.save(save_path)

        flash(f"Файл {original_filename} успешно загружен!", "success")
        return redirect(request.referrer or url_for("index"))

    except RequestEntityTooLarge:
        flash("Размер файла превышает допустимые 20 МБ.", "error")
        return redirect(request.referrer or url_for("index"))

    except Exception:
        app.logger.exception("Ошибка при загрузке изображения")
        flash("Произошла ошибка при обработке файла.", "error")
        return redirect(request.referrer or url_for("index"))


# ==========================================
# 8. ПОДКЛЮЧЕНИЕ МОДУЛЕЙ УЧАСТНИКОВ
# ==========================================

def register_modules():
    import modules

    discovered = [
        f"modules.{info.name}.routes"
        for info in pkgutil.iter_modules(modules.__path__)
    ]
    # В собранном .exe (PyInstaller) pkgutil не всегда видит подмодули, поэтому дублируем явно
    for explicit in ("modules.vector.routes", "modules.three_d.routes"):
        if explicit not in discovered:
            discovered.append(explicit)

    for route_module in discovered:
        try:
            module = importlib.import_module(route_module)
        except ModuleNotFoundError as error:
            if error.name == route_module:
                continue
            raise

        blueprint = getattr(module, "bp", None)
        if blueprint is not None and blueprint.name not in app.blueprints:
            app.register_blueprint(blueprint)
            app.logger.info("Подключён модуль: %s", route_module)


register_modules()


# ==========================================
# 9. ОБРАБОТКА ОШИБОК
# ==========================================

@app.errorhandler(404)
def page_not_found(error):
    return "Страница не найдена (404).", 404


@app.errorhandler(413)
def file_too_large(error):
    flash("Файл слишком большой. Максимум — 20 МБ.", "error")
    return redirect(request.referrer or url_for("index"))


@app.errorhandler(500)
def internal_error(error):
    app.logger.exception("Внутренняя ошибка сервера")
    return "Внутренняя ошибка сервера (500).", 500


# ==========================================
# 10. ЗАПУСК СЕРВЕРА
# ==========================================

if __name__ == "__main__":
    if IS_FROZEN:
        Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:5000")).start()
        app.run(host="127.0.0.1", port=5000, debug=False, use_reloader=False)
    else:
        app.run(host="127.0.0.1", port=5000, debug=True)
