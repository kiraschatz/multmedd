import importlib.util
import subprocess
import sys


def main() -> int:
    if importlib.util.find_spec("PyInstaller") is None:
        print("Установка PyInstaller...")
        rc = subprocess.call([sys.executable, "-m", "pip", "install", "pyinstaller"])
        if rc != 0:
            return rc

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "Миксель",
        "--add-data",
        "templates;templates",
        "--add-data",
        "static;static",
        "--hidden-import",
        "modules.vector.routes",
        "--hidden-import",
        "modules.three_d.routes",
        "--collect-all",
        "open3d",
        "--collect-all",
        "trimesh",
        "app.py",
    ]
    print("Запуск сборки:", " ".join(cmd))
    rc = subprocess.call(cmd)
    if rc == 0:
        print("\nГотово! Папка dist\\Миксель готова к переносу на любой Windows-ПК.")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
