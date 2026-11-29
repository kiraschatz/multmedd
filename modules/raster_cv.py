"""
OpenCV-операции растрового редактора.

Публичный интерфейс принимает PIL.Image.Image и возвращает PIL.Image.Image.
Цветовые каналы внутри NumPy-массивов хранятся в порядке RGB/RGBA.
"""
from __future__ import annotations

from typing import Optional

import cv2
import numpy as np
from PIL import Image


MAX_PIXELS = 40_000_000


def _to_array(image: Image.Image) -> tuple[np.ndarray, Optional[np.ndarray], str]:
    if not isinstance(image, Image.Image):
        raise TypeError("Ожидалось изображение Pillow.")
    if image.width <= 0 or image.height <= 0:
        raise ValueError("Изображение пустое.")
    if image.width * image.height > MAX_PIXELS:
        raise ValueError("Изображение слишком большое (максимум 40 мегапикселей).")

    has_alpha = image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info
    if has_alpha:
        rgba = image.convert("RGBA")
        data = np.asarray(rgba, dtype=np.uint8)
        rgb = data[:, :, :3].copy()
        alpha = data[:, :, 3].copy()
    else:
        rgb_img = image.convert("RGB")
        rgb = np.asarray(rgb_img, dtype=np.uint8).copy()
        alpha = None
    return rgb, alpha, image.mode


def _from_array(rgb: np.ndarray, alpha: Optional[np.ndarray] = None) -> Image.Image:
    rgb = np.clip(rgb, 0, 255).astype(np.uint8)
    if alpha is not None:
        alpha = np.clip(alpha, 0, 255).astype(np.uint8)
        rgba = np.dstack((rgb, alpha))
        return Image.fromarray(rgba, "RGBA")
    return Image.fromarray(rgb, "RGB")


def _odd_kernel(value: int) -> int:
    value = int(value)
    if value < 1 or value > 99:
        raise ValueError("Размер ядра должен быть от 1 до 99.")
    if value % 2 == 0:
        value += 1
    return value


def resize_image(
    image: Image.Image,
    width: int,
    height: int,
    interpolation: str = "auto",
) -> Image.Image:
    """Изменяет размер: nearest, bilinear, bicubic или auto."""
    width, height = int(width), int(height)
    if width < 1 or height < 1:
        raise ValueError("Ширина и высота должны быть положительными.")
    if width * height > MAX_PIXELS:
        raise ValueError("Размер результата не должен превышать 40 мегапикселей.")

    rgb, alpha, _ = _to_array(image)
    old_h, old_w = rgb.shape[:2]
    methods = {
        "nearest": cv2.INTER_NEAREST,
        "bilinear": cv2.INTER_LINEAR,
        "bicubic": cv2.INTER_CUBIC,
    }
    if interpolation == "auto":
        # Для уменьшения — area; для увеличения — cubic.
        method = cv2.INTER_AREA if width < old_w or height < old_h else cv2.INTER_CUBIC
    elif interpolation in methods:
        method = methods[interpolation]
    else:
        raise ValueError("Неизвестный метод интерполяции.")

    resized = cv2.resize(rgb, (width, height), interpolation=method)
    resized_alpha = cv2.resize(alpha, (width, height), interpolation=method) if alpha is not None else None
    return _from_array(resized, resized_alpha)


def crop_rectangle(
    image: Image.Image, x: int, y: int, width: int, height: int
) -> Image.Image:
    """Вырезает прямоугольник по левому верхнему углу и размерам."""
    rgb, alpha, _ = _to_array(image)
    x, y, width, height = map(int, (x, y, width, height))
    img_h, img_w = rgb.shape[:2]
    if x < 0 or y < 0 or width < 1 or height < 1:
        raise ValueError("Координаты и размеры области обрезки указаны неверно.")
    if x + width > img_w or y + height > img_h:
        raise ValueError("Область обрезки выходит за границы изображения.")
    cropped = rgb[y:y + height, x:x + width].copy()
    cropped_alpha = alpha[y:y + height, x:x + width].copy() if alpha is not None else None
    return _from_array(cropped, cropped_alpha)


def crop_by_mask(image: Image.Image, mask: Image.Image) -> Image.Image:
    """Оставляет область, отмеченную белым/ненулевым значением маски."""
    rgb, alpha, _ = _to_array(image)
    if not isinstance(mask, Image.Image):
        raise TypeError("Маска должна быть изображением Pillow.")
    if mask.size != image.size:
        raise ValueError("Размер маски должен совпадать с размером изображения.")
    mask_array = np.asarray(mask.convert("L"), dtype=np.uint8)
    binary = np.where(mask_array > 0, 255, 0).astype(np.uint8)
    result_alpha = binary if alpha is None else cv2.bitwise_and(alpha, binary)
    return _from_array(rgb, result_alpha)


def flip_image(image: Image.Image, direction: str = "horizontal") -> Image.Image:
    """Отражение horizontal, vertical или both."""
    rgb, alpha, _ = _to_array(image)
    codes = {"horizontal": 1, "vertical": 0, "both": -1}
    if direction not in codes:
        raise ValueError("Направление отражения должно быть horizontal, vertical или both.")
    result = cv2.flip(rgb, codes[direction])
    result_alpha = cv2.flip(alpha, codes[direction]) if alpha is not None else None
    return _from_array(result, result_alpha)


def rotate_image(
    image: Image.Image,
    angle: float,
    center_x: Optional[float] = None,
    center_y: Optional[float] = None,
    expand: bool = True,
) -> Image.Image:
    """Поворот против часовой стрелки; интерполяция билинейная."""
    angle = float(angle)
    if not -3600 <= angle <= 3600:
        raise ValueError("Угол должен быть от −3600 до 3600 градусов.")
    rgb, alpha, _ = _to_array(image)
    h, w = rgb.shape[:2]
    cx = w / 2 if center_x is None else float(center_x)
    cy = h / 2 if center_y is None else float(center_y)
    if not (0 <= cx <= w and 0 <= cy <= h):
        raise ValueError("Центр вращения должен находиться внутри изображения.")

    matrix = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
    out_w, out_h = w, h
    if expand:
        corners = np.array(
            [[0, 0, 1], [w, 0, 1], [0, h, 1], [w, h, 1]],
            dtype=np.float64,
        )
        transformed = corners @ matrix.T
        min_x, min_y = transformed.min(axis=0)
        max_x, max_y = transformed.max(axis=0)
        out_w = max(1, int(np.ceil(max_x - min_x)))
        out_h = max(1, int(np.ceil(max_y - min_y)))
        matrix[0, 2] -= min_x
        matrix[1, 2] -= min_y

    result = cv2.warpAffine(
        rgb, matrix, (out_w, out_h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0),
    )
    result_alpha = None
    if alpha is not None:
        result_alpha = cv2.warpAffine(
            alpha, matrix, (out_w, out_h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=0,
        )
    return _from_array(result, result_alpha)


def adjust_brightness_contrast(
    image: Image.Image, brightness: float = 0, contrast: float = 1.0
) -> Image.Image:
    """Яркость в диапазоне -255..255, контраст 0..3."""
    brightness, contrast = float(brightness), float(contrast)
    if not -255 <= brightness <= 255:
        raise ValueError("Яркость должна быть от −255 до 255.")
    if not 0 <= contrast <= 3:
        raise ValueError("Контраст должен быть от 0 до 3.")
    rgb, alpha, _ = _to_array(image)
    result = np.clip(rgb.astype(np.float32) * contrast + brightness, 0, 255)
    return _from_array(result, alpha)


def adjust_rgb(
    image: Image.Image, red: float = 1.0, green: float = 1.0, blue: float = 1.0
) -> Image.Image:
    """Множители каналов RGB; 1.0 означает исходное значение."""
    factors = np.array([float(red), float(green), float(blue)], dtype=np.float32)
    if np.any(factors < 0) or np.any(factors > 3):
        raise ValueError("Коэффициенты RGB должны быть от 0 до 3.")
    rgb, alpha, _ = _to_array(image)
    result = rgb.astype(np.float32) * factors.reshape((1, 1, 3))
    return _from_array(result, alpha)


def add_gaussian_noise(
    image: Image.Image, mean: float = 0, sigma: float = 20
) -> Image.Image:
    """Добавляет гауссов шум с заданными средним и стандартным отклонением."""
    mean, sigma = float(mean), float(sigma)
    if not -50 <= mean <= 50 or not 0 <= sigma <= 100:
        raise ValueError("Для шума: среднее от −50 до 50, sigma от 0 до 100.")
    rgb, alpha, _ = _to_array(image)
    noise = np.random.normal(mean, sigma, rgb.shape)
    result = np.clip(rgb.astype(np.float32) + noise, 0, 255)
    return _from_array(result, alpha)


def add_salt_pepper_noise(image: Image.Image, amount: float = 0.03) -> Image.Image:
    """Добавляет шум «соль-перец»; amount — доля изменяемых пикселей 0..0.5."""
    amount = float(amount)
    if not 0 <= amount <= 0.5:
        raise ValueError("Интенсивность шума должна быть от 0 до 0.5.")
    rgb, alpha, _ = _to_array(image)
    result = rgb.copy()
    h, w = result.shape[:2]
    count = int(h * w * amount)
    pepper = count // 2
    salt = count - pepper
    if pepper:
        ys = np.random.randint(0, h, pepper)
        xs = np.random.randint(0, w, pepper)
        result[ys, xs] = 0
    if salt:
        ys = np.random.randint(0, h, salt)
        xs = np.random.randint(0, w, salt)
        result[ys, xs] = 255
    return _from_array(result, alpha)


def blur_image(
    image: Image.Image, blur_type: str = "gaussian", kernel_size: int = 5
) -> Image.Image:
    """Размытие: average, gaussian или median."""
    kernel = _odd_kernel(kernel_size)
    rgb, alpha, _ = _to_array(image)
    if blur_type == "average":
        result = cv2.blur(rgb, (kernel, kernel))
    elif blur_type == "gaussian":
        result = cv2.GaussianBlur(rgb, (kernel, kernel), 0)
    elif blur_type == "median":
        result = cv2.medianBlur(rgb, kernel)
    else:
        raise ValueError("Тип размытия должен быть average, gaussian или median.")
    result_alpha = alpha
    if alpha is not None:
        result_alpha = (
            cv2.blur(alpha, (kernel, kernel)) if blur_type == "average"
            else cv2.GaussianBlur(alpha, (kernel, kernel), 0) if blur_type == "gaussian"
            else cv2.medianBlur(alpha, kernel)
        )
    return _from_array(result, result_alpha)
