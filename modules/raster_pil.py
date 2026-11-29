"""
raster_pil.py
Модуль растровой обработки изображений для Multimedia Editor.

Зависимости:
    pip install Pillow matplotlib

Все операции создают новый результат и по возможности не изменяют исходное
изображение. Функции принимают PIL.Image.Image; для открытия файлов используйте
open_image().
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

from PIL import Image, ImageChops, ImageOps
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure


Resampling = Image.Resampling


def _validate_image(image: Image.Image) -> None:
    """Проверяет, что передан объект изображения Pillow."""
    if not isinstance(image, Image.Image):
        raise TypeError("Ожидается объект PIL.Image.Image.")
    if image.width <= 0 or image.height <= 0:
        raise ValueError("Изображение должно иметь ненулевые размеры.")


def _to_rgb(image: Image.Image) -> Image.Image:
    """Возвращает RGB-копию изображения, корректно обрабатывая прозрачность."""
    _validate_image(image)
    if image.mode == "RGB":
        return image.copy()
    if image.mode == "RGBA":
        background = Image.new("RGB", image.size, (255, 255, 255))
        background.paste(image, mask=image.getchannel("A"))
        return background
    return image.convert("RGB")


def open_image(path: str | Path) -> Image.Image:
    """Открывает изображение из файла и возвращает независимую копию."""
    file_path = Path(path)
    if not file_path.is_file():
        raise FileNotFoundError(f"Файл не найден: {file_path}")
    try:
        with Image.open(file_path) as source:
            source.load()
            return source.copy()
    except (OSError, ValueError) as exc:
        raise ValueError(f"Не удалось открыть изображение: {exc}") from exc


# ---------------------------------------------------------------------------
# 1. Замена цветовых каналов
# ---------------------------------------------------------------------------

def swap_channels_pixel(image: Image.Image, order: str = "BRG") -> Image.Image:
    """
    Переставляет RGB-каналы попиксельно с помощью getpixel() и putpixel().

    order задаёт порядок каналов результата. Например, "BRG" меняет местами
    красный и синий каналы. Допустимые значения: любая перестановка RGB.
    """
    rgb = _to_rgb(image)
    order = order.upper()
    if len(order) != 3 or set(order) != {"R", "G", "B"}:
        raise ValueError('Порядок каналов должен быть перестановкой "RGB".')

    indexes = {"R": 0, "G": 1, "B": 2}
    result = Image.new("RGB", rgb.size)
    for y in range(rgb.height):
        for x in range(rgb.width):
            pixel = rgb.getpixel((x, y))
            result.putpixel((x, y), tuple(pixel[indexes[channel]] for channel in order))
    return result


def swap_channels_merge(image: Image.Image, order: str = "BRG") -> Image.Image:
    """Переставляет RGB-каналы через split() и Image.merge()."""
    rgb = _to_rgb(image)
    order = order.upper()
    if len(order) != 3 or set(order) != {"R", "G", "B"}:
        raise ValueError('Порядок каналов должен быть перестановкой "RGB".')
    channels = dict(zip("RGB", rgb.split()))
    return Image.merge("RGB", tuple(channels[channel] for channel in order))


# ---------------------------------------------------------------------------
# 2. Получение и объединение каналов
# ---------------------------------------------------------------------------

def get_channels(image: Image.Image) -> tuple[Image.Image, Image.Image, Image.Image]:
    """Возвращает три отдельных канала R, G и B в виде полутоновых изображений."""
    return _to_rgb(image).split()


def merge_channels(
    red: Image.Image, green: Image.Image, blue: Image.Image
) -> Image.Image:
    """Объединяет три одноразмерных полутоновых канала в RGB-изображение."""
    channels = (red, green, blue)
    for channel in channels:
        _validate_image(channel)
        if channel.mode != "L":
            raise ValueError("Каждый канал должен иметь режим L (grayscale).")
    if len({channel.size for channel in channels}) != 1:
        raise ValueError("Размеры всех каналов должны совпадать.")
    return Image.merge("RGB", channels)


def merge_two_channels(
    first: Image.Image, second: Image.Image, third_value: int = 0
) -> Image.Image:
    """
    Создаёт RGB-изображение из двух каналов и постоянного значения третьего.

    first становится красным каналом, second — зелёным, а синий канал
    заполняется значением third_value от 0 до 255.
    """
    for channel in (first, second):
        _validate_image(channel)
        if channel.mode != "L":
            raise ValueError("Входные каналы должны иметь режим L.")
    if first.size != second.size:
        raise ValueError("Размеры каналов должны совпадать.")
    if not isinstance(third_value, int) or not 0 <= third_value <= 255:
        raise ValueError("third_value должен быть целым числом от 0 до 255.")
    third = Image.new("L", first.size, third_value)
    return Image.merge("RGB", (first.copy(), second.copy(), third))


def merge_channels_from_images(
    image_one: Image.Image,
    image_two: Image.Image,
    channels_from_first: Sequence[str] = ("R", "G"),
    channel_from_second: str = "B",
) -> Image.Image:
    """
    Собирает RGB из двух каналов первого изображения и одного второго.

    По умолчанию берутся R и G первого изображения и B второго изображения.
    Изображения должны иметь одинаковые размеры.
    """
    first = _to_rgb(image_one)
    second = _to_rgb(image_two)
    if first.size != second.size:
        raise ValueError("Исходные изображения должны иметь одинаковые размеры.")
    if len(channels_from_first) != 2:
        raise ValueError("Нужно указать ровно два канала первого изображения.")

    first_names = [name.upper() for name in channels_from_first]
    second_name = channel_from_second.upper()
    if any(name not in "RGB" or len(name) != 1 for name in first_names):
        raise ValueError("Названия каналов должны быть R, G или B.")
    if second_name not in ("R", "G", "B"):
        raise ValueError("Название канала второго изображения должно быть R, G или B.")

    first_channels = dict(zip("RGB", first.split()))
    second_channels = dict(zip("RGB", second.split()))
    return Image.merge(
        "RGB",
        (
            first_channels[first_names[0]],
            first_channels[first_names[1]],
            second_channels[second_name],
        ),
    )


# ---------------------------------------------------------------------------
# 3. Эффекты
# ---------------------------------------------------------------------------

def negative_effect(image: Image.Image) -> Image.Image:
    """Создаёт негатив изображения, инвертируя значения RGB-пикселей."""
    rgb = _to_rgb(image)
    return ImageOps.invert(rgb)


def sepia_effect(image: Image.Image) -> Image.Image:
    """
    Применяет эффект сепии с коэффициентами 0.393, 0.769 и 0.189.

    Расчёт выполняется по каналам, полученным через split(), после чего
    результат собирается методом merge().
    """
    rgb = _to_rgb(image)
    red, green, blue = rgb.split()

    # Формулы классической сепии для каждого выходного канала.
    out_red = ImageChops.add(
        ImageChops.add(red.point(lambda p: int(p * 0.393)),
                       green.point(lambda p: int(p * 0.769))),
        blue.point(lambda p: int(p * 0.189)),
    )
    out_green = ImageChops.add(
        ImageChops.add(red.point(lambda p: int(p * 0.349)),
                       green.point(lambda p: int(p * 0.686))),
        blue.point(lambda p: int(p * 0.168)),
    )
    out_blue = ImageChops.add(
        ImageChops.add(red.point(lambda p: int(p * 0.272)),
                       green.point(lambda p: int(p * 0.534))),
        blue.point(lambda p: int(p * 0.131)),
    )
    return Image.merge("RGB", (out_red, out_green, out_blue))


def grayscale_effect(image: Image.Image) -> Image.Image:
    """
    Создаёт чёрно-белое RGB-изображение через split() и merge().

    Яркость рассчитывается по формуле 0.299R + 0.587G + 0.114B.
    Полученный канал объединяется сам с собой три раза.
    """
    red, green, blue = _to_rgb(image).split()
    red_part = red.point(lambda p: int(p * 0.299))
    green_part = green.point(lambda p: int(p * 0.587))
    blue_part = blue.point(lambda p: int(p * 0.114))
    gray = ImageChops.add(ImageChops.add(red_part, green_part), blue_part)
    return Image.merge("RGB", (gray, gray, gray))


# ---------------------------------------------------------------------------
# 4. Гистограмма
# ---------------------------------------------------------------------------

def get_histogram(image: Image.Image) -> list[int]:
    """Возвращает данные гистограммы Pillow для изображения."""
    _validate_image(image)
    return image.histogram()


def save_histogram(
    image: Image.Image,
    output_path: str | Path = "histogram.png",
    separate_channels: bool = True,
) -> str:
    """
    Строит гистограмму с помощью matplotlib и сохраняет её в PNG.

    Для RGB/RGBA при separate_channels=True отображаются линии R, G и B.
    Возвращает абсолютный путь к созданному PNG-файлу.
    """
    _validate_image(image)
    path = Path(output_path)
    if path.suffix.lower() != ".png":
        raise ValueError("Гистограмму необходимо сохранять в файл с расширением .png.")
    path.parent.mkdir(parents=True, exist_ok=True)

    fig = Figure(figsize=(9, 5))
    FigureCanvasAgg(fig)
    ax = fig.add_subplot(111)
    if separate_channels and image.mode in ("RGB", "RGBA"):
        rgb = _to_rgb(image)
        for channel, label, color in zip(
            rgb.split(), ("Red", "Green", "Blue"), ("red", "green", "blue")
        ):
            ax.plot(channel.histogram(), label=label, color=color)
        ax.legend()
        ax.set_title("Гистограмма RGB-изображения")
    else:
        ax.plot(image.histogram())
        ax.set_title("Гистограмма изображения")
    ax.set_xlabel("Значение пикселя")
    ax.set_ylabel("Количество пикселей")
    ax.grid(True, alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, format="png", dpi=150)
    return str(path.resolve())


# ---------------------------------------------------------------------------
# 5. Копирование, размер, обрезка и вставка
# ---------------------------------------------------------------------------

def copy_image(image: Image.Image) -> Image.Image:
    """Возвращает независимую копию изображения методом copy()."""
    _validate_image(image)
    return image.copy()


def thumbnail_image(
    image: Image.Image,
    max_size: tuple[int, int],
    resample: Image.Resampling = Resampling.LANCZOS,
) -> Image.Image:
    """
    Создаёт уменьшенную копию методом thumbnail(), сохраняя пропорции.

    В отличие от прямого вызова thumbnail() на исходном объекте, здесь
    изменяется только копия.
    """
    _validate_image(image)
    _validate_size(max_size)
    result = image.copy()
    result.thumbnail(max_size, resample=resample)
    return result


def _validate_size(size: tuple[int, int]) -> None:
    """Проверяет кортеж ширины и высоты."""
    if (
        not isinstance(size, (tuple, list))
        or len(size) != 2
        or any(not isinstance(value, int) or value <= 0 for value in size)
    ):
        raise ValueError("Размер должен содержать два положительных целых числа.")


def resize_image(
    image: Image.Image,
    size: tuple[int, int],
    resample: Image.Resampling = Resampling.LANCZOS,
) -> Image.Image:
    """Изменяет размер изображения методом resize() до точных размеров."""
    _validate_image(image)
    _validate_size(size)
    return image.resize(tuple(size), resample=resample)


def crop_image(
    image: Image.Image, box: tuple[int, int, int, int]
) -> Image.Image:
    """Вырезает прямоугольную область (left, top, right, bottom)."""
    _validate_image(image)
    if (
        not isinstance(box, (tuple, list))
        or len(box) != 4
        or any(not isinstance(value, int) for value in box)
    ):
        raise ValueError("box должен содержать четыре целых координаты.")
    left, top, right, bottom = box
    if left < 0 or top < 0 or right > image.width or bottom > image.height:
        raise ValueError("Область обрезки выходит за границы изображения.")
    if right <= left or bottom <= top:
        raise ValueError("Правая и нижняя координаты должны быть больше левой и верхней.")
    return image.crop(tuple(box))


def paste_thumbnail(
    image: Image.Image,
    crop_box: tuple[int, int, int, int],
    position: tuple[int, int],
    thumbnail_size: tuple[int, int],
    resample: Image.Resampling = Resampling.LANCZOS,
) -> Image.Image:
    """
    Вставляет уменьшенную копию фрагмента изображения в исходное изображение.

    crop_box задаёт фрагмент, position — левый верхний угол вставки.
    Возвращает новое изображение, не изменяя оригинал.
    """
    _validate_image(image)
    _validate_size(thumbnail_size)
    if (
        not isinstance(position, (tuple, list))
        or len(position) != 2
        or any(not isinstance(value, int) for value in position)
    ):
        raise ValueError("position должен содержать две целые координаты.")
    x, y = position
    if x < 0 or y < 0 or x + thumbnail_size[0] > image.width or y + thumbnail_size[1] > image.height:
        raise ValueError("Уменьшенный фрагмент не помещается в исходное изображение.")

    fragment = crop_image(image, crop_box)
    fragment.thumbnail(thumbnail_size, resample=resample)
    result = image.copy()
    if result.mode == "RGBA" and fragment.mode == "RGBA":
        result.paste(fragment, (x, y), fragment)
    else:
        if result.mode != fragment.mode:
            fragment = fragment.convert(result.mode)
        result.paste(fragment, (x, y))
    return result


# ---------------------------------------------------------------------------
# 6. Трансформации
# ---------------------------------------------------------------------------

def rotate_image(
    image: Image.Image,
    angle: float,
    resample: Image.Resampling = Resampling.BICUBIC,
    expand: bool = False,
) -> Image.Image:
    """Поворачивает изображение на угол в градусах; expand=True сохраняет всё."""
    _validate_image(image)
    if not isinstance(angle, (int, float)):
        raise TypeError("Угол поворота должен быть числом.")
    return image.rotate(angle, resample=resample, expand=expand)


def rotate_image_expand(
    image: Image.Image,
    angle: float,
    resample: Image.Resampling = Resampling.BICUBIC,
) -> Image.Image:
    """Поворачивает изображение с expand=True, увеличивая холст при необходимости."""
    return rotate_image(image, angle, resample=resample, expand=True)


def flip_horizontal(image: Image.Image) -> Image.Image:
    """Отражает изображение по горизонтали (слева направо)."""
    _validate_image(image)
    return ImageOps.mirror(image)


def flip_vertical(image: Image.Image) -> Image.Image:
    """Отражает изображение по вертикали (сверху вниз)."""
    _validate_image(image)
    return ImageOps.flip(image)


# ---------------------------------------------------------------------------
# Пример использования всех функций
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    # Положите example.jpg рядом с файлом либо измените путь ниже.
    img = open_image("example.jpg")

    # 1. Замена каналов двумя способами.
    swap_channels_pixel(img, "BRG").save("01_swap_pixel.png")
    swap_channels_merge(img, "BRG").save("02_swap_merge.png")

    # 2. Извлечение и объединение каналов.
    r, g, b = get_channels(img)
    r.save("03_red_channel.png")
    g.save("04_green_channel.png")
    b.save("05_blue_channel.png")
    merge_channels(r, g, b).save("06_merged.png")
    merge_two_channels(r, g, third_value=128).save("07_two_channels.png")
    second = open_image("example2.jpg")  # Второе изображение того же размера.
    merge_channels_from_images(img, second, ("R", "G"), "B").save("08_mixed_channels.png")

    # 3. Эффекты.
    negative_effect(img).save("09_negative.png")
    sepia_effect(img).save("10_sepia.png")
    grayscale_effect(img).save("11_grayscale.png")

    # 4. Гистограмма.
    histogram_data = get_histogram(img)
    print("Количество значений гистограммы:", len(histogram_data))
    print("Гистограмма сохранена:", save_histogram(img, "12_histogram.png"))

    # 5. Копирование, изменение размера, обрезка и вставка.
    copy_image(img).save("13_copy.png")
    thumbnail_image(img, (300, 200)).save("14_thumbnail.png")
    resize_image(img, (400, 400)).save("15_resize.png")
    crop_image(img, (10, 10, min(200, img.width), min(200, img.height))).save("16_crop.png")
    paste_thumbnail(
        img,
        (0, 0, min(300, img.width), min(200, img.height)),
        (10, 10),
        (100, 70),
    ).save("17_paste_thumbnail.png")

    # 6. Повороты и отражения.
    rotate_image(img, 45).save("18_rotate.png")
    rotate_image_expand(img, 45).save("19_rotate_expand.png")
    flip_horizontal(img).save("20_flip_horizontal.png")
    flip_vertical(img).save("21_flip_vertical.png")

    print("Все примеры обработки выполнены.")
