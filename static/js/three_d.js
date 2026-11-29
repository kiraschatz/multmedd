import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const $ = (id) => document.getElementById(id);

const wrap = $("three-canvas-wrap");
const emptyHint = $("viewport-empty");
const statusLabel = $("threed-status");
const dimsLabel = $("scene-dims-label");
const countLabel = $("objects-count-label");
const objectsListEl = $("scene-objects-list");
const inspectorEl = $("object-inspector");
const paramsFieldsEl = $("primitive-params-fields");
const open3dStatsEl = $("open3d-stats");

let currentScene = null;
let selectedObjId = null;
let showGrid = true;
let showBounds = true;

const setStatus = (msg) => {
    if (statusLabel) statusLabel.textContent = msg;
};

// ==========================================
// 1. ИНИЦИАЛИЗАЦИЯ THREE.JS СЦЕНЫ
// ==========================================

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(wrap.clientWidth || 800, wrap.clientHeight || 600);
renderer.outputColorSpace = THREE.SRGBColorSpace;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
    45,
    (wrap.clientWidth || 800) / (wrap.clientHeight || 600),
    0.1,
    1000
);
camera.position.set(8, 7, 10);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

scene.add(new THREE.AmbientLight(0xffffff, 0.75));
scene.add(new THREE.HemisphereLight(0xc7d2fe, 0x1e293b, 0.65));

const dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
dirLight.position.set(10, 16, 12);
scene.add(dirLight);

const backLight = new THREE.DirectionalLight(0x8b83ff, 0.45);
backLight.position.set(-10, -6, -10);
scene.add(backLight);

let gridHelper = null;
let boundsHelper = null;
let glbRoot = null;
const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function rebuildSceneHelpers(size) {
    if (gridHelper) scene.remove(gridHelper);
    if (boundsHelper) scene.remove(boundsHelper);

    const [sx, sy, sz] = size;
    const maxXZ = Math.max(sx, sz);
    gridHelper = new THREE.GridHelper(maxXZ, Math.max(4, Math.round(maxXZ)), 0x6366f1, 0x26314d);
    gridHelper.position.y = -sy / 2;
    gridHelper.visible = showGrid;
    scene.add(gridHelper);

    const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
    const edges = new THREE.EdgesGeometry(boxGeo);
    boundsHelper = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: 0x8b83ff, transparent: true, opacity: 0.45 })
    );
    boundsHelper.visible = showBounds;
    scene.add(boundsHelper);
}

function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}
animate();

window.addEventListener("resize", () => {
    const w = wrap.clientWidth || 800;
    const h = wrap.clientHeight || 600;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
});

// ==========================================
// 2. ЗАГРУЗКА GLB ИЗ PYTHON (trimesh)
// ==========================================

function buildDirectMesh(obj) {
    const p = obj.params || {};
    let geo;
    if (obj.type === "cube") {
        geo = new THREE.BoxGeometry(p.width || 1.5, p.height || 1.5, p.depth || 1.5);
    } else if (obj.type === "sphere") {
        geo = new THREE.SphereGeometry(p.radius || 0.9, 32, 24);
    } else if (obj.type === "cylinder") {
        geo = new THREE.CylinderGeometry(p.radius || 0.75, p.radius || 0.75, p.height || 1.8, 36);
    } else if (obj.type === "cone") {
        geo = new THREE.ConeGeometry(p.radius || 0.85, p.height || 1.8, 36);
    } else {
        geo = new THREE.TorusGeometry(p.major_radius || 0.9, p.minor_radius || 0.3, 24, 40);
    }
    const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(obj.color || "#8b83ff"),
        roughness: 0.45,
        metalness: 0.1,
        emissive: new THREE.Color(selectedObjId === obj.id ? 0x3b3599 : 0x000000),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = obj.id;
    const pos = obj.position || [0, 0, 0];
    const rot = obj.rotation || [0, 0, 0];
    const scl = obj.scale || [1, 1, 1];
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(
        THREE.MathUtils.degToRad(rot[0]),
        THREE.MathUtils.degToRad(rot[1]),
        THREE.MathUtils.degToRad(rot[2])
    );
    mesh.scale.set(scl[0], scl[1], scl[2]);
    return mesh;
}

function renderDirectObjects() {
    if (glbRoot) scene.remove(glbRoot);
    glbRoot = new THREE.Group();
    (currentScene?.objects || []).forEach((obj) => {
        glbRoot.add(buildDirectMesh(obj));
    });
    scene.add(glbRoot);
}

async function reloadGlb() {
    if (!currentScene) return;
    if (!currentScene.objects || currentScene.objects.length === 0) {
        if (glbRoot) scene.remove(glbRoot);
        glbRoot = null;
        return;
    }
    // Сразу отображаем сцену, затем синхронизируем с GLB от trimesh
    renderDirectObjects();
    const url = `/api/3d/scene/${currentScene.scene_id}/glb?t=${Date.now()}`;
    return new Promise((resolve) => {
        loader.load(
            url,
            (gltf) => {
                let meshCount = 0;
                gltf.scene.traverse((child) => {
                    if (child.isMesh) meshCount++;
                });
                if (meshCount === 0) {
                    resolve();
                    return;
                }
                if (glbRoot) scene.remove(glbRoot);
                glbRoot = gltf.scene;
                glbRoot.traverse((child) => {
                    if (child.isMesh && child.material) {
                        child.material = child.material.clone();
                        child.material.roughness = 0.45;
                        child.material.metalness = 0.1;
                        const nodeName = child.name || child.parent?.name;
                        if (selectedObjId && nodeName === selectedObjId) {
                            child.material.emissive = new THREE.Color(0x3b3599);
                        }
                    }
                });
                scene.add(glbRoot);
                resolve();
            },
            undefined,
            (err) => {
                console.warn("GLB load fallback to direct Three.js:", err);
                resolve();
            }
        );
    });
}

// Выбор объекта кликом по 3D-вьюпорту
let pointerDownPos = null;
renderer.domElement.addEventListener("pointerdown", (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener("pointerup", (e) => {
    if (!pointerDownPos || !glbRoot) return;
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 5) return; // Это было вращение камеры, а не клик

    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(glbRoot.children, true);
    if (hits.length > 0) {
        let obj = hits[0].object;
        while (obj && !currentScene.objects.some((o) => o.id === obj.name)) {
            obj = obj.parent;
        }
        if (obj) {
            selectObject(obj.name);
        }
    }
});

// ==========================================
// 3. API-ЗАПРОСЫ И ОБНОВЛЕНИЕ UI
// ==========================================

async function apiJson(url, options = {}) {
    const resp = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        ...options,
    });
    const data = await resp.json();
    if (!resp.ok || !data.success) {
        throw new Error(data.error || "Ошибка сервера 3D-модуля");
    }
    return data;
}

async function createNewScene() {
    const name = $("scene-name")?.value || "Новая 3D-сцена";
    const size = [
        Number($("scene-size-x")?.value) || 10,
        Number($("scene-size-y")?.value) || 10,
        Number($("scene-size-z")?.value) || 10,
    ];
    setStatus("Создание сцены...");
    const data = await apiJson("/api/3d/scene", {
        method: "POST",
        body: JSON.stringify({ name, size }),
    });
    currentScene = data.scene;
    selectedObjId = null;
    localStorage.setItem("threed-scene-id", currentScene.scene_id);
    rebuildSceneHelpers(currentScene.size);
    renderSceneUI();
    await reloadGlb();
    setStatus(`Создана сцена ${currentScene.size.join(" × ")}`);
}

async function initScene() {
    const savedId = localStorage.getItem("threed-scene-id");
    if (savedId) {
        try {
            const data = await apiJson(`/api/3d/scene/${savedId}`);
            currentScene = data.scene;
            if ($("scene-name")) $("scene-name").value = currentScene.name;
            if ($("scene-size-x")) $("scene-size-x").value = currentScene.size[0];
            if ($("scene-size-y")) $("scene-size-y").value = currentScene.size[1];
            if ($("scene-size-z")) $("scene-size-z").value = currentScene.size[2];
            rebuildSceneHelpers(currentScene.size);
            renderSceneUI();
            await reloadGlb();
            setStatus("Сцена загружена");
            return;
        } catch (_) {
            localStorage.removeItem("threed-scene-id");
        }
    }
    await createNewScene();
}

function renderSceneUI() {
    if (!currentScene) return;
    const objs = currentScene.objects || [];
    if (dimsLabel) dimsLabel.textContent = currentScene.size.join(" × ");
    if (countLabel) countLabel.textContent = `Объектов: ${objs.length}`;
    if (emptyHint) emptyHint.hidden = objs.length > 0;

    if (objectsListEl) {
        objectsListEl.innerHTML = "";
        if (!objs.length) {
            objectsListEl.innerHTML = '<p class="muted-hint">Пока нет объектов</p>';
        } else {
            objs.forEach((obj) => {
                const row = document.createElement("div");
                row.className = "scene-obj-item" + (obj.id === selectedObjId ? " active" : "");

                const swatch = document.createElement("span");
                swatch.className = "scene-obj-swatch";
                swatch.style.background = obj.color || "#8b83ff";

                const nameSpan = document.createElement("span");
                nameSpan.className = "scene-obj-name";
                nameSpan.textContent = obj.name;

                row.append(swatch, nameSpan);
                row.addEventListener("click", () => selectObject(obj.id));
                objectsListEl.appendChild(row);
            });
        }
    }

    renderInspector();
}

function selectObject(objId) {
    selectedObjId = objId;
    renderSceneUI();
    reloadGlb();
}

const PARAM_LABELS = {
    width: "Ширина",
    height: "Высота",
    depth: "Глубина",
    radius: "Радиус",
    major_radius: "Большой радиус",
    minor_radius: "Радиус трубки",
};

function renderInspector() {
    if (!inspectorEl || !currentScene) return;
    const obj = currentScene.objects.find((o) => o.id === selectedObjId);
    if (!obj) {
        inspectorEl.hidden = true;
        return;
    }
    inspectorEl.hidden = false;

    $("selected-obj-title").textContent = obj.name;
    $("obj-name").value = obj.name;
    $("obj-color").value = obj.color || "#8b83ff";

    $("pos-x").value = obj.position[0];
    $("pos-y").value = obj.position[1];
    $("pos-z").value = obj.position[2];

    $("scale-x").value = obj.scale[0];
    $("scale-y").value = obj.scale[1];
    $("scale-z").value = obj.scale[2];

    $("rot-x").value = obj.rotation[0];
    $("rot-y").value = obj.rotation[1];
    $("rot-z").value = obj.rotation[2];

    // Динамические поля размеров примитива
    paramsFieldsEl.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "two-cols";
    Object.entries(obj.params || {}).forEach(([key, val]) => {
        const box = document.createElement("div");
        const lbl = document.createElement("label");
        lbl.textContent = PARAM_LABELS[key] || key;
        const inp = document.createElement("input");
        inp.type = "number";
        inp.step = "0.1";
        inp.min = "0.05";
        inp.max = "100";
        inp.value = val;
        inp.dataset.paramKey = key;
        inp.addEventListener("change", pushObjectUpdate);
        box.append(lbl, inp);
        grid.appendChild(box);
    });
    paramsFieldsEl.appendChild(grid);

    // Статистика Open3D
    const info = obj.geometry_info || {};
    open3dStatsEl.innerHTML = `
        <div class="open3d-stat"><span>Вершин</span><strong>${info.vertices ?? "—"}</strong></div>
        <div class="open3d-stat"><span>Треугольников</span><strong>${info.triangles ?? "—"}</strong></div>
        <div class="open3d-stat"><span>Площадь</span><strong>${info.surface_area ?? "—"}</strong></div>
        <div class="open3d-stat"><span>Объём</span><strong>${info.volume ?? "—"}</strong></div>
        <div class="open3d-stat"><span>Замкнутый меш</span><strong>${info.is_watertight ? "Да" : "Нет"}</strong></div>
        <div class="open3d-stat"><span>В границах сцены</span><strong>${info.within_scene_bounds ? "Да" : "Выход"}</strong></div>
    `;
}

async function pushObjectUpdate() {
    if (!currentScene || !selectedObjId) return;
    const obj = currentScene.objects.find((o) => o.id === selectedObjId);
    if (!obj) return;

    const params = {};
    paramsFieldsEl.querySelectorAll("input[data-param-key]").forEach((inp) => {
        params[inp.dataset.paramKey] = Number(inp.value) || 0.1;
    });

    let sx = Number($("scale-x").value) || 1;
    let sy = Number($("scale-y").value) || 1;
    let sz = Number($("scale-z").value) || 1;
    if ($("uniform-scale")?.checked && document.activeElement === $("scale-x")) {
        sy = sx;
        sz = sx;
        $("scale-y").value = sx;
        $("scale-z").value = sx;
    }

    const payload = {
        name: $("obj-name").value,
        color: $("obj-color").value,
        params,
        position: [
            Number($("pos-x").value) || 0,
            Number($("pos-y").value) || 0,
            Number($("pos-z").value) || 0,
        ],
        scale: [sx, sy, sz],
        rotation: [
            Number($("rot-x").value) || 0,
            Number($("rot-y").value) || 0,
            Number($("rot-z").value) || 0,
        ],
    };

    try {
        setStatus("Обновление объекта...");
        const data = await apiJson(
            `/api/3d/scene/${currentScene.scene_id}/object/${selectedObjId}`,
            { method: "PUT", body: JSON.stringify(payload) }
        );
        currentScene = data.scene;
        renderSceneUI();
        await reloadGlb();
        setStatus("Объект обновлён");
    } catch (err) {
        setStatus(err.message);
    }
}

// ==========================================
// 4. СОБЫТИЯ КНОПОК И ИНСПЕКТОРА
// ==========================================

document.querySelectorAll(".prim-button[data-primitive]").forEach((btn) => {
    btn.addEventListener("click", async () => {
        const type = btn.dataset.primitive;
        try {
            if (!currentScene) {
                await createNewScene();
            }
            setStatus(`Добавление (${type})...`);
            const data = await apiJson(`/api/3d/scene/${currentScene.scene_id}/object`, {
                method: "POST",
                body: JSON.stringify({ type }),
            });
            currentScene = data.scene;
            selectedObjId = data.object.id;
            renderSceneUI();
            await reloadGlb();
            setStatus(`Добавлен: ${data.object.name}`);
        } catch (err) {
            setStatus(err.message);
        }
    });
});

$("new-scene-btn")?.addEventListener("click", () => {
    createNewScene().catch((err) => setStatus(err.message));
});

$("delete-obj-btn")?.addEventListener("click", async () => {
    if (!currentScene || !selectedObjId) return;
    try {
        const data = await apiJson(
            `/api/3d/scene/${currentScene.scene_id}/object/${selectedObjId}`,
            { method: "DELETE" }
        );
        currentScene = data.scene;
        selectedObjId = currentScene.objects[currentScene.objects.length - 1]?.id || null;
        renderSceneUI();
        await reloadGlb();
        setStatus("Объект удалён");
    } catch (err) {
        setStatus(err.message);
    }
});

$("toggle-grid-btn")?.addEventListener("click", (e) => {
    showGrid = !showGrid;
    if (gridHelper) gridHelper.visible = showGrid;
    e.currentTarget.classList.toggle("active", showGrid);
});

$("toggle-bounds-btn")?.addEventListener("click", (e) => {
    showBounds = !showBounds;
    if (boundsHelper) boundsHelper.visible = showBounds;
    e.currentTarget.classList.toggle("active", showBounds);
});

$("reset-camera-btn")?.addEventListener("click", () => {
    camera.position.set(8, 7, 10);
    controls.target.set(0, 0, 0);
    controls.update();
});

$("download-glb-btn")?.addEventListener("click", () => {
    if (!currentScene) return;
    window.location.href = `/api/3d/scene/${currentScene.scene_id}/glb?download=1`;
});

["obj-name", "obj-color", "pos-x", "pos-y", "pos-z", "scale-x", "scale-y", "scale-z", "rot-x", "rot-y", "rot-z"].forEach(
    (id) => $(id)?.addEventListener("change", pushObjectUpdate)
);

$("uniform-scale")?.addEventListener("change", () => {
    const uniform = $("uniform-scale").checked;
    $("scale-y").disabled = uniform;
    $("scale-z").disabled = uniform;
    if (uniform) {
        $("scale-y").value = $("scale-x").value;
        $("scale-z").value = $("scale-x").value;
        pushObjectUpdate();
    }
});

if ($("toggle-grid-btn")) $("toggle-grid-btn").classList.add("active");
if ($("toggle-bounds-btn")) $("toggle-bounds-btn").classList.add("active");
if ($("uniform-scale")?.checked) {
    $("scale-y").disabled = true;
    $("scale-z").disabled = true;
}

initScene().catch((err) => setStatus(err.message));
