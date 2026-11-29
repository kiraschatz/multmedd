
import json
import re
import uuid
from pathlib import Path
import xml.etree.ElementTree as ET

import cv2
import numpy as np
import svgwrite
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen


def _get_cairosvg():
    try:
        import cairosvg
        return cairosvg
    except OSError as exc:
        raise RuntimeError(
            "Для экспорта в PNG/PDF требуется системная библиотека Cairo (libcairo-2)."
        ) from exc


# Максимальный размер проекта и SVG — 10 МБ
MAX_FILE_SIZE = 10 * 1024 * 1024

# Максимальные размеры изображения для трассировки
MAX_IMAGE_PIXELS = 20_000_000


# --------------------------------------------------
# 1. СОЗДАНИЕ SVG-ХОЛСТА
# --------------------------------------------------

def create_svg_canvas(width=800, height=600):
    """
    Создаёт пустой SVG-холст заданного размера.
    """

    if not isinstance(width, int) or not isinstance(height, int):
        raise ValueError("Размеры холста должны быть целыми числами.")

    if not (1 <= width <= 10000 and 1 <= height <= 10000):
        raise ValueError("Недопустимый размер холста.")

    drawing = svgwrite.Drawing(
        size=(f"{width}px", f"{height}px"),
        profile="full"
    )

    return drawing.tostring()


# --------------------------------------------------
# 2. ПРОВЕРКА SVG
# --------------------------------------------------

def validate_svg(svg_code):
    """
    Проверяет SVG перед сохранением и экспортом.
    Запрещает скрипты и внешние ресурсы.
    """

    if not isinstance(svg_code, str) or not svg_code.strip():
        raise ValueError("SVG-код отсутствует.")

    if len(svg_code.encode("utf-8")) > MAX_FILE_SIZE:
        raise ValueError("SVG-файл слишком большой.")

    try:
        root = ET.fromstring(svg_code)
    except ET.ParseError:
        raise ValueError("Некорректный SVG-код.")

    if root.tag.split("}")[-1] != "svg":
        raise ValueError("Документ не является SVG.")

    forbidden_tags = {
        "script",
        "foreignObject"
    }

    for element in root.iter():

        tag = element.tag.split("}")[-1]

        if tag in forbidden_tags:
            raise ValueError(f"Запрещённый элемент SVG: {tag}")

        for attribute, value in element.attrib.items():

            attribute_name = attribute.split("}")[-1].lower()
            value_lower = value.strip().lower()

            if attribute_name.startswith("on"):
                raise ValueError("Обработчики событий запрещены.")

            if attribute_name in ("href", "src"):
                if value_lower and not (
                    value.startswith("#")
                    or (
                        value_lower.startswith("data:image/")
                        and not value_lower.startswith("data:image/svg+xml")
                    )
                ):
                    raise ValueError("Внешние ресурсы запрещены.")

            if "url(" in value_lower:
                urls = re.findall(r"url\(\s*([^)]*)\)", value_lower)
                if not urls or any(
                    not re.fullmatch(r"['\"]?#[-\w.]+['\"]?", u.strip())
                    for u in urls
                ):
                    raise ValueError("Внешние ссылки в SVG запрещены.")

        if tag == "style" and element.text:
            style_lower = element.text.lower()
            if "@import" in style_lower:
                raise ValueError("Внешние стили в SVG запрещены.")
            if "url(" in style_lower:
                urls = re.findall(r"url\(\s*([^)]*)\)", style_lower)
                if not urls or any(
                    not re.fullmatch(r"['\"]?#[-\w.]+['\"]?", u.strip())
                    for u in urls
                ):
                    raise ValueError("Внешние ссылки в SVG запрещены.")

    return True


# --------------------------------------------------
# 3. СОХРАНЕНИЕ ПРОЕКТА В .VDRAW
# --------------------------------------------------

def save_vdraw(project_data, upload_folder):
    """
    Сохраняет векторный проект в формате .vdraw.

    project_data:
    {
        "canvas": {
            "width": 800,
            "height": 600,
            "units": "px"
        },
        "svg": "<svg>...</svg>"
    }
    """

    if not isinstance(project_data, dict):
        raise ValueError("Данные проекта должны быть объектом.")

    canvas = project_data.get("canvas")
    svg_code = project_data.get("svg")

    if not isinstance(canvas, dict):
        raise ValueError("Не указаны параметры холста.")

    width = canvas.get("width")
    height = canvas.get("height")

    if (
        not isinstance(width, int)
        or isinstance(width, bool)
        or not isinstance(height, int)
        or isinstance(height, bool)
        or not (1 <= width <= 10000)
        or not (1 <= height <= 10000)
    ):
        raise ValueError("Некорректные размеры холста.")

    validate_svg(svg_code)

    project_id = str(uuid.uuid4())
    project_name = str(project_data.get("name") or "").strip()[:80] or "Без названия"

    project = {
        "version": 1,
        "name": project_name,
        "canvas": {
            "width": width,
            "height": height,
            "units": str(canvas.get("units", "px"))
        },
        "svg": svg_code
    }

    folder = Path(upload_folder) / "vector_projects"
    folder.mkdir(parents=True, exist_ok=True)

    file_path = folder / f"{project_id}.vdraw"

    with open(file_path, "w", encoding="utf-8") as file:
        json.dump(
            project,
            file,
            ensure_ascii=False,
            indent=4
        )

    return project_id


# --------------------------------------------------
# 4. ЗАГРУЗКА ПРОЕКТА ИЗ .VDRAW
# --------------------------------------------------

def load_vdraw(project_id, upload_folder):
    """
    Загружает ранее сохранённый проект .vdraw.
    """

    if not re.fullmatch(r"[a-f0-9-]{36}", str(project_id)):
        raise ValueError("Некорректный идентификатор проекта.")

    folder = Path(upload_folder) / "vector_projects"
    file_path = folder / f"{project_id}.vdraw"

    if not file_path.is_file():
        raise FileNotFoundError("Проект не найден.")

    if file_path.stat().st_size > MAX_FILE_SIZE:
        raise ValueError("Файл проекта слишком большой.")

    with open(file_path, "r", encoding="utf-8") as file:
        project = json.load(file)

    if not isinstance(project, dict) or project.get("version") != 1:
        raise ValueError("Неподдерживаемый формат проекта.")

    canvas = project.get("canvas")

    if not isinstance(canvas, dict):
        raise ValueError("Повреждены данные холста.")

    width = canvas.get("width")
    height = canvas.get("height")

    if (
        not isinstance(width, int)
        or isinstance(width, bool)
        or not isinstance(height, int)
        or isinstance(height, bool)
        or not (1 <= width <= 10000)
        or not (1 <= height <= 10000)
    ):
        raise ValueError("Некорректные размеры холста.")

    validate_svg(project.get("svg"))

    return project


def list_vdraw_projects(upload_folder):
    """Возвращает список сохранённых .vdraw-проектов, отсортированный по дате."""
    folder = Path(upload_folder) / "vector_projects"
    if not folder.is_dir():
        return []

    items = []
    for file_path in folder.glob("*.vdraw"):
        project_id = file_path.stem
        if not re.fullmatch(r"[a-f0-9-]{36}", project_id):
            continue
        try:
            with open(file_path, "r", encoding="utf-8") as file:
                data = json.load(file)
            canvas = data.get("canvas") or {}
            items.append({
                "project_id": project_id,
                "name": str(data.get("name") or "Проект " + project_id[:8]),
                "width": canvas.get("width", 800),
                "height": canvas.get("height", 600),
                "mtime": file_path.stat().st_mtime,
            })
        except (OSError, ValueError, TypeError):
            continue

    items.sort(key=lambda item: item["mtime"], reverse=True)
    return items


# --------------------------------------------------
# 5. ЭКСПОРТ SVG В PNG
# --------------------------------------------------

def export_svg_to_png(svg_code, output_path):
    """
    Преобразует SVG в PNG.
    """

    validate_svg(svg_code)

    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    _get_cairosvg().svg2png(
        bytestring=svg_code.encode("utf-8"),
        write_to=str(output_path)
    )

    return str(output_path)


# --------------------------------------------------
# 6. ЭКСПОРТ SVG В PDF
# --------------------------------------------------

def export_svg_to_pdf(svg_code, output_path):
    """
    Преобразует SVG в PDF.
    """

    validate_svg(svg_code)

    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    _get_cairosvg().svg2pdf(
        bytestring=svg_code.encode("utf-8"),
        write_to=str(output_path)
    )

    return str(output_path)


# --------------------------------------------------
# 7. ТРАССИРОВКА РАСТРОВОГО ИЗОБРАЖЕНИЯ В SVG
# --------------------------------------------------

def trace_raster_to_svg(
    image_path,
    threshold=127,
    auto_threshold=False
):
    """
    Преобразует растровое изображение в SVG
    с помощью OpenCV.

    threshold — порог бинаризации от 0 до 255.
    auto_threshold — автоматический подбор порога.
    """

    try:
        raw_bytes = np.fromfile(str(image_path), dtype=np.uint8)
        image = cv2.imdecode(raw_bytes, cv2.IMREAD_UNCHANGED)
    except OSError:
        image = None

    if image is None:
        raise ValueError("Не удалось открыть изображение.")

    if image.dtype == np.uint16:
        image = (image >> 8).astype(np.uint8)
    elif image.dtype != np.uint8:
        image = np.clip(image, 0, 255).astype(np.uint8)

    height, width = image.shape[:2]

    if width * height > MAX_IMAGE_PIXELS:
        raise ValueError("Изображение слишком большое.")

    # Преобразуем изображение в оттенки серого
    if len(image.shape) == 2:
        gray = image

    elif image.shape[2] == 4:
        # Учитываем прозрачность
        alpha = image[:, :, 3] / 255.0
        rgb = image[:, :, :3]

        gray = cv2.cvtColor(
            rgb,
            cv2.COLOR_BGR2GRAY
        )

        gray = (
            gray * alpha + 255 * (1 - alpha)
        ).astype(np.uint8)

    else:
        gray = cv2.cvtColor(
            image,
            cv2.COLOR_BGR2GRAY
        )

    # Бинаризация изображения
    if auto_threshold:
        _, binary = cv2.threshold(
            gray,
            0,
            255,
            cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU
        )
    else:
        if not isinstance(threshold, int) or not 0 <= threshold <= 255:
            raise ValueError("Порог должен быть числом от 0 до 255.")

        _, binary = cv2.threshold(
            gray,
            threshold,
            255,
            cv2.THRESH_BINARY_INV
        )

    # Поиск контуров
    contours, hierarchy = cv2.findContours(
        binary,
        cv2.RETR_TREE,
        cv2.CHAIN_APPROX_SIMPLE
    )

    drawing = svgwrite.Drawing(
        size=(f"{width}px", f"{height}px"),
        profile="full"
    )

    # Преобразование контуров в SVG
    path_data = []

    for contour in contours:

        if len(contour) < 3:
            continue

        # Упрощение контуров
        epsilon = 0.002 * cv2.arcLength(contour, True)

        approx = cv2.approxPolyDP(
            contour,
            epsilon,
            True
        )

        points = approx.reshape(-1, 2)

        if len(points) < 3:
            continue

        # Формирование SVG path
        path = (
            f"M {points[0][0]} {points[0][1]} "
        )

        for point in points[1:]:
            path += f"L {point[0]} {point[1]} "

        path += "Z"

        path_data.append(path)

    if path_data:
        drawing.add(
            drawing.path(
                d=" ".join(path_data),
                fill="black",
                stroke="none",
                fill_rule="evenodd"
            )
        )

    return drawing.tostring()


# --------------------------------------------------
# 8. УДАЛЕНИЕ ПРОЕКТА И ПРЕОБРАЗОВАНИЕ ТЕКСТА В КОНТУРЫ
# --------------------------------------------------

def delete_vdraw(project_id, upload_folder):
    """Удаляет сохранённый проект .vdraw по идентификатору."""
    if not re.fullmatch(r"[a-f0-9-]{36}", str(project_id)):
        raise ValueError("Некорректный идентификатор проекта.")

    folder = Path(upload_folder) / "vector_projects"
    file_path = folder / f"{project_id}.vdraw"

    if not file_path.is_file():
        raise FileNotFoundError("Проект не найден.")

    file_path.unlink()
    return True


_FONT_MAP = {
    ("arial", False, False): ["arial.ttf", "DejaVuSans.ttf"],
    ("arial", True, False): ["arialbd.ttf", "arial.ttf"],
    ("arial", False, True): ["ariali.ttf", "arial.ttf"],
    ("arial", True, True): ["arialbi.ttf", "arial.ttf"],
    ("verdana", False, False): ["verdana.ttf", "arial.ttf"],
    ("verdana", True, False): ["verdanab.ttf", "verdana.ttf"],
    ("verdana", False, True): ["verdanai.ttf", "verdana.ttf"],
    ("verdana", True, True): ["verdanaz.ttf", "verdana.ttf"],
    ("georgia", False, False): ["georgia.ttf", "times.ttf"],
    ("georgia", True, False): ["georgiab.ttf", "georgia.ttf"],
    ("georgia", False, True): ["georgiai.ttf", "georgia.ttf"],
    ("georgia", True, True): ["georgiaz.ttf", "georgia.ttf"],
    ("times new roman", False, False): ["times.ttf", "georgia.ttf"],
    ("times new roman", True, False): ["timesbd.ttf", "times.ttf"],
    ("times new roman", False, True): ["timesi.ttf", "times.ttf"],
    ("times new roman", True, True): ["timesbi.ttf", "times.ttf"],
    ("courier new", False, False): ["cour.ttf", "arial.ttf"],
    ("courier new", True, False): ["courbd.ttf", "cour.ttf"],
    ("courier new", False, True): ["couri.ttf", "cour.ttf"],
    ("courier new", True, True): ["courbi.ttf", "cour.ttf"],
    ("impact", False, False): ["impact.ttf", "arialbd.ttf", "arial.ttf"],
    ("impact", True, False): ["impact.ttf", "arialbd.ttf"],
    ("impact", False, True): ["impact.ttf", "arial.ttf"],
    ("impact", True, True): ["impact.ttf", "arialbd.ttf"],
}


def _find_font_path(font_family, bold=False, italic=False):
    """Находит файл системного шрифта TTF для преобразования текста в кривые."""
    key = (str(font_family or "Arial").strip().lower(), bool(bold), bool(italic))
    candidates = _FONT_MAP.get(key, ["arial.ttf"])
    font_dirs = [
        Path(r"C:\Windows\Fonts"),
        Path("/usr/share/fonts"),
        Path("/System/Library/Fonts"),
    ]
    for directory in font_dirs:
        if not directory.is_dir():
            continue
        for name in candidates:
            candidate = directory / name
            if candidate.is_file():
                return candidate
    raise FileNotFoundError("Не найден системный шрифт для преобразования текста.")


def text_to_svg_path(text, font_family="Arial", font_size=28, x=0.0, y=0.0, bold=False, italic=False):
    """Преобразует строку текста в SVG path-контур с помощью fontTools."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Текст не должен быть пустым.")

    font_size = float(font_size)
    if not (1 <= font_size <= 500):
        raise ValueError("Некорректный размер шрифта.")

    font_path = _find_font_path(font_family, bold=bold, italic=italic)
    with TTFont(str(font_path)) as tt_font:
        cmap = tt_font.getBestCmap() or {}
        glyph_set = tt_font.getGlyphSet()
        units_per_em = float(tt_font["head"].unitsPerEm or 1000)
        scale = font_size / units_per_em

        hmtx = tt_font["hmtx"].metrics if "hmtx" in tt_font else {}
        cursor_x = float(x)
        baseline_y = float(y)

        commands = []
        for char in text:
            code = ord(char)
            glyph_name = cmap.get(code)
            if not glyph_name:
                glyph_name = cmap.get(ord(" ")) or ".notdef"

            if glyph_name in glyph_set:
                pen = SVGPathPen(glyph_set)
                glyph_set[glyph_name].draw(pen)
                raw_path = pen.getCommands()
                if raw_path:
                    transformed = _transform_svg_path(raw_path, scale, cursor_x, baseline_y)
                    if transformed:
                        commands.append(transformed)

            advance_width = hmtx.get(glyph_name, (units_per_em * 0.5, 0))[0]
            cursor_x += advance_width * scale

    if not commands:
        raise ValueError("Не удалось построить контур для указанного текста.")

    return " ".join(commands)


def _transform_svg_path(path_str, scale, offset_x, offset_y):
    """Масштабирует и инвертирует Y координаты контура шрифта в систему координат SVG."""
    tokens = re.findall(r"[A-Za-z]|[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", path_str)
    out = []
    idx = 0
    cmd = ""
    while idx < len(tokens):
        tok = tokens[idx]
        if tok.isalpha():
            cmd = tok
            out.append(cmd)
            idx += 1
            continue

        if cmd in ("M", "L", "T"):
            px = float(tokens[idx]) * scale + offset_x
            py = -float(tokens[idx + 1]) * scale + offset_y
            out.append(f"{px:.2f} {py:.2f}")
            idx += 2
        elif cmd == "H":
            px = float(tokens[idx]) * scale + offset_x
            out.append(f"{px:.2f}")
            idx += 1
        elif cmd == "V":
            py = -float(tokens[idx]) * scale + offset_y
            out.append(f"{py:.2f}")
            idx += 1
        elif cmd == "Q":
            x1 = float(tokens[idx]) * scale + offset_x
            y1 = -float(tokens[idx + 1]) * scale + offset_y
            x2 = float(tokens[idx + 2]) * scale + offset_x
            y2 = -float(tokens[idx + 3]) * scale + offset_y
            out.append(f"{x1:.2f} {y1:.2f} {x2:.2f} {y2:.2f}")
            idx += 4
        elif cmd == "C":
            x1 = float(tokens[idx]) * scale + offset_x
            y1 = -float(tokens[idx + 1]) * scale + offset_y
            x2 = float(tokens[idx + 2]) * scale + offset_x
            y2 = -float(tokens[idx + 3]) * scale + offset_y
            x3 = float(tokens[idx + 4]) * scale + offset_x
            y3 = -float(tokens[idx + 5]) * scale + offset_y
            out.append(f"{x1:.2f} {y1:.2f} {x2:.2f} {y2:.2f} {x3:.2f} {y3:.2f}")
            idx += 6
        else:
            out.append(tok)
            idx += 1
    return " ".join(out)
