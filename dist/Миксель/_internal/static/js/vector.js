document.addEventListener("DOMContentLoaded", () => {
    const svg = document.getElementById("svg-canvas");
    if (!svg) return;

    const NS = "http://www.w3.org/2000/svg";
    const $ = (id) => document.getElementById(id);

    const overlay = $("svg-overlay");
    const defs = $("svg-defs");
    const canvasStage = $("canvas-stage");
    const cursorCoords = $("cursor-coords");
    const canvasSizeLabel = $("canvas-size");
    const zoomIndicator = $("zoom-indicator");
    const statusLabel = $("editor-status");
    const projectNameInput = $("project-name");
    const selectedLabel = $("selected-object");
    const layersList = $("layers-list");
    const modal = $("v-modal");
    const modalTitle = $("v-modal-title");
    const modalBody = $("v-modal-body");

    let canvasW = 800, canvasH = 600, zoom = 1;
    let showGrid = false, snapToGrid = false, gridSize = 20;
    let currentTool = "select";
    let activeLayer = null, layerCounter = 0;
    let selectedElement = null;
    let selectedElements = [];
    let clipboardElement = null;
    let drawingElement = null, startPoint = null, isDrawing = false;
    let polylinePoints = [];
    let dragMode = null, dragStart = null, dragInit = null, dragMeta = null;
    let history = [], historyIndex = -1;
    const MAX_HISTORY = 30;
    let idCounter = 1;
    let currentProjectId = localStorage.getItem("vector-project-id") || null;

    const setStatus = (msg) => { if (statusLabel) statusLabel.textContent = msg; };
    const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${idCounter++}`;

    function createSvgEl(tag, attrs = {}) {
        const el = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        return el;
    }

    function ensureDefs() {
        let d = svg.querySelector("defs");
        if (!d) {
            d = createSvgEl("defs", { id: "svg-defs" });
            svg.insertBefore(d, svg.firstChild);
        }
        return d;
    }

    function getSvgPoint(evt, applySnap = true) {
        const pt = svg.createSVGPoint();
        pt.x = evt.clientX;
        pt.y = evt.clientY;
        const ctm = svg.getScreenCTM();
        const res = ctm ? pt.matrixTransform(ctm.inverse()) : pt;
        if (applySnap && snapToGrid) {
            return { x: Math.round(res.x / gridSize) * gridSize, y: Math.round(res.y / gridSize) * gridSize };
        }
        return { x: res.x, y: res.y };
    }

    function isLayerLocked(el) {
        const layer = el?.closest?.("[data-layer]");
        return layer?.getAttribute("data-locked") === "true";
    }

    function openModal(title, contentNode) {
        if (!modal) return;
        modalTitle.textContent = title;
        modalBody.innerHTML = "";
        if (typeof contentNode === "string") modalBody.innerHTML = contentNode;
        else modalBody.appendChild(contentNode);
        modal.hidden = false;
    }

    function closeModal() {
        if (modal) modal.hidden = true;
    }

    $("v-modal-close")?.addEventListener("click", closeModal);
    modal?.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

    function updateCanvasViewport() {
        svg.setAttribute("viewBox", `0 0 ${canvasW} ${canvasH}`);
        svg.setAttribute("width", canvasW);
        svg.setAttribute("height", canvasH);
        if (overlay) {
            overlay.setAttribute("viewBox", `0 0 ${canvasW} ${canvasH}`);
            overlay.setAttribute("width", canvasW);
            overlay.setAttribute("height", canvasH);
        }
        const bg = $("canvas-background");
        if (bg) { bg.setAttribute("width", canvasW); bg.setAttribute("height", canvasH); }
        if (canvasStage) {
            canvasStage.style.width = `${canvasW * zoom}px`;
            canvasStage.style.height = `${canvasH * zoom}px`;
            svg.style.width = `${canvasW * zoom}px`;
            svg.style.height = `${canvasH * zoom}px`;
            if (overlay) {
                overlay.style.width = `${canvasW * zoom}px`;
                overlay.style.height = `${canvasH * zoom}px`;
            }
        }
        if (canvasSizeLabel) canvasSizeLabel.textContent = `${canvasW} × ${canvasH} px`;
        if (zoomIndicator) zoomIndicator.textContent = `${Math.round(zoom * 100)}%`;
        renderOverlay();
    }

    function renderOverlay() {
        if (!overlay) return;
        overlay.innerHTML = "";
        if (showGrid) {
            const g = createSvgEl("g", { stroke: "rgba(100,116,139,0.22)", "stroke-width": 1 / zoom });
            for (let x = gridSize; x < canvasW; x += gridSize) {
                g.appendChild(createSvgEl("line", { x1: x, y1: 0, x2: x, y2: canvasH }));
            }
            for (let y = gridSize; y < canvasH; y += gridSize) {
                g.appendChild(createSvgEl("line", { x1: 0, y1: y, x2: canvasW, y2: y }));
            }
            overlay.appendChild(g);
        }
        const targets = selectedElements.length ? selectedElements : (selectedElement ? [selectedElement] : []);
        targets.forEach((el) => {
            if (!svg.contains(el)) return;
            try {
                const box = el.getBBox();
                const m = el.getCTM();
                const sm = svg.getCTM();
                if (!m || !sm) return;
                const rel = sm.inverse().multiply(m);
                const toSvg = (x, y) => {
                    const p = svg.createSVGPoint(); p.x = x; p.y = y;
                    return p.matrixTransform(rel);
                };
                const corners = [
                    toSvg(box.x, box.y),
                    toSvg(box.x + box.width, box.y),
                    toSvg(box.x + box.width, box.y + box.height),
                    toSvg(box.x, box.y + box.height)
                ];
                overlay.appendChild(createSvgEl("polygon", {
                    points: corners.map(p => `${p.x},${p.y}`).join(" "),
                    fill: "none", stroke: "#3b82f6", "stroke-width": 1.5 / zoom,
                    "stroke-dasharray": `${5 / zoom} ${3 / zoom}`
                }));

                if (el === selectedElement && targets.length === 1) {
                    const hs = 8 / zoom;
                    const names = ["nw", "ne", "se", "sw"];
                    corners.forEach((p, idx) => {
                        overlay.appendChild(createSvgEl("rect", {
                            x: p.x - hs / 2, y: p.y - hs / 2, width: hs, height: hs,
                            fill: "#ffffff", stroke: "#2563eb", "stroke-width": 1.5 / zoom,
                            class: "overlay-handle", "data-handle": names[idx], cursor: "nwse-resize"
                        }));
                    });
                    const topMid = toSvg(box.x + box.width / 2, box.y);
                    const rotPt = toSvg(box.x + box.width / 2, box.y - 26 / zoom);
                    overlay.appendChild(createSvgEl("line", {
                        x1: topMid.x, y1: topMid.y, x2: rotPt.x, y2: rotPt.y,
                        stroke: "#16a34a", "stroke-width": 1.5 / zoom
                    }));
                    overlay.appendChild(createSvgEl("circle", {
                        cx: rotPt.x, cy: rotPt.y, r: 6 / zoom,
                        fill: "#ffffff", stroke: "#16a34a", "stroke-width": 2 / zoom,
                        class: "overlay-handle", "data-handle": "rotate", cursor: "grab"
                    }));
                    const skewPt = toSvg(box.x + box.width * 0.72, box.y);
                    const d = 5.5 / zoom;
                    overlay.appendChild(createSvgEl("polygon", {
                        points: `${skewPt.x},${skewPt.y - d} ${skewPt.x + d},${skewPt.y} ${skewPt.x},${skewPt.y + d} ${skewPt.x - d},${skewPt.y}`,
                        fill: "#ffffff", stroke: "#d97706", "stroke-width": 1.8 / zoom,
                        class: "overlay-handle", "data-handle": "skew", cursor: "ew-resize"
                    }));
                }
            } catch (_) {}
        });
    }

    function createLayer(name) {
        layerCounter++;
        const layer = createSvgEl("g", { "data-layer": name || `Слой ${layerCounter}` });
        svg.appendChild(layer);
        activeLayer = layer;
        updateLayerList();
        return layer;
    }

    function updateLayerList() {
        if (!layersList) return;
        layersList.innerHTML = "";
        const layers = svg.querySelectorAll("[data-layer]");
        layers.forEach((layer, idx) => {
            const name = layer.getAttribute("data-layer") || `Слой ${idx + 1}`;
            const visible = layer.getAttribute("data-visible") !== "false";
            const locked = layer.getAttribute("data-locked") === "true";
            const item = document.createElement("div");
            item.className = "layer-item" + (layer === activeLayer ? " active" : "");

            const icon = document.createElement("span"); icon.textContent = "◇";
            const label = document.createElement("span"); label.className = "layer-name"; label.textContent = name;
            const upBtn = document.createElement("button"); upBtn.title = "Выше"; upBtn.textContent = "↑";
            const downBtn = document.createElement("button"); downBtn.title = "Ниже"; downBtn.textContent = "↓";
            const renameBtn = document.createElement("button"); renameBtn.className = "layer-rename"; renameBtn.title = "Переименовать"; renameBtn.textContent = "✎";
            const visBtn = document.createElement("button"); visBtn.className = "layer-visibility"; visBtn.title = visible ? "Скрыть" : "Показать"; visBtn.textContent = visible ? "◉" : "○";
            const lockBtn = document.createElement("button"); lockBtn.className = "layer-lock"; lockBtn.title = locked ? "Разблокировать" : "Заблокировать"; lockBtn.textContent = locked ? "🔒" : "🔓";
            const delBtn = document.createElement("button"); delBtn.className = "layer-delete"; delBtn.title = "Удалить слой"; delBtn.textContent = "✕";
            delBtn.disabled = layers.length <= 1;

            item.append(icon, label, upBtn, downBtn, renameBtn, visBtn, lockBtn, delBtn);
            item.addEventListener("click", () => { activeLayer = layer; updateLayerList(); setStatus(`Активен: ${name}`); });
            upBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (layer.nextElementSibling) { svg.insertBefore(layer.nextElementSibling, layer); updateLayerList(); saveHistory(); }
            });
            downBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const prev = layer.previousElementSibling;
                if (prev && prev.hasAttribute("data-layer")) { svg.insertBefore(layer, prev); updateLayerList(); saveHistory(); }
            });
            renameBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const next = prompt("Новое название слоя:", name);
                if (next && next.trim()) { layer.setAttribute("data-layer", next.trim()); updateLayerList(); saveHistory(); }
            });
            visBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const nv = !visible;
                layer.setAttribute("data-visible", String(nv));
                layer.setAttribute("visibility", nv ? "visible" : "hidden");
                updateLayerList(); saveHistory();
            });
            lockBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                layer.setAttribute("data-locked", locked ? "false" : "true");
                updateLayerList(); saveHistory();
            });
            delBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                const allLayers = svg.querySelectorAll("[data-layer]");
                if (allLayers.length <= 1) { setStatus("Нельзя удалить единственный слой"); return; }
                if (selectedElement && layer.contains(selectedElement)) selectElement(null);
                layer.remove();
                const remaining = svg.querySelectorAll("[data-layer]");
                if (activeLayer === layer) activeLayer = remaining[remaining.length - 1];
                updateLayerList(); saveHistory(); setStatus(`Слой «${name}» удалён`);
            });
            layersList.appendChild(item);
        });
    }

    function getCleanSvgString() {
        const clone = svg.cloneNode(true);
        clone.removeAttribute("style");
        return new XMLSerializer().serializeToString(clone);
    }

    function saveHistory() {
        history.splice(historyIndex + 1);
        history.push(svg.innerHTML);
        if (history.length > MAX_HISTORY) history.shift();
        historyIndex = history.length - 1;
        updateHistoryButtons();
    }

    function restoreHistory(idx) {
        if (idx < 0 || idx >= history.length) return;
        svg.innerHTML = history[idx];
        historyIndex = idx;
        selectedElement = null;
        const layers = svg.querySelectorAll("[data-layer]");
        activeLayer = layers.length ? layers[layers.length - 1] : createLayer("Слой 1");
        updateLayerList();
        updateProperties();
        updateHistoryButtons();
        renderOverlay();
        setStatus("История обновлена");
    }

    function updateHistoryButtons() {
        if ($("undo-btn")) $("undo-btn").disabled = historyIndex <= 0;
        if ($("redo-btn")) $("redo-btn").disabled = historyIndex >= history.length - 1;
    }

    function buildFillValue() {
        const mode = $("fill-mode")?.value || "solid";
        if (mode === "none") return "none";
        if (mode === "solid") return $("fill-color")?.value || "#8b83ff";
        const d = ensureDefs();
        if (mode === "linear" || mode === "radial") {
            const c1 = $("grad-color-1")?.value || "#8b83ff";
            const c2 = $("grad-color-2")?.value || "#38bdf8";
            const gid = nextId("grad");
            let g;
            if (mode === "linear") {
                const rad = (Number($("grad-angle")?.value || 45) * Math.PI) / 180;
                const x1 = (50 - Math.cos(rad) * 50).toFixed(1) + "%";
                const y1 = (50 - Math.sin(rad) * 50).toFixed(1) + "%";
                const x2 = (50 + Math.cos(rad) * 50).toFixed(1) + "%";
                const y2 = (50 + Math.sin(rad) * 50).toFixed(1) + "%";
                g = createSvgEl("linearGradient", { id: gid, x1, y1, x2, y2 });
            } else {
                g = createSvgEl("radialGradient", { id: gid, cx: "50%", cy: "50%", r: "50%" });
            }
            g.appendChild(createSvgEl("stop", { offset: "0%", "stop-color": c1 }));
            g.appendChild(createSvgEl("stop", { offset: "100%", "stop-color": c2 }));
            d.appendChild(g);
            return `url(#${gid})`;
        }
        const ptype = $("pattern-type")?.value || "dots";
        const pcolor = $("pattern-color")?.value || "#8b83ff";
        const pbg = $("pattern-bg")?.value || "#1e293b";
        const psize = Math.max(6, Number($("pattern-size")?.value) || 16);
        const pid = nextId("pat");
        const pat = createSvgEl("pattern", { id: pid, width: psize, height: psize, patternUnits: "userSpaceOnUse" });
        pat.appendChild(createSvgEl("rect", { width: psize, height: psize, fill: pbg }));
        if (ptype === "dots") {
            pat.appendChild(createSvgEl("circle", { cx: psize / 2, cy: psize / 2, r: psize / 5, fill: pcolor }));
        } else if (ptype === "stripes") {
            pat.appendChild(createSvgEl("rect", { width: psize / 2, height: psize, fill: pcolor }));
        } else if (ptype === "diagonal") {
            pat.appendChild(createSvgEl("path", { d: `M 0 ${psize} L ${psize} 0`, stroke: pcolor, "stroke-width": 2 }));
        } else if (ptype === "grid") {
            pat.appendChild(createSvgEl("path", { d: `M ${psize} 0 L 0 0 0 ${psize}`, fill: "none", stroke: pcolor, "stroke-width": 1.5 }));
        } else {
            const h = psize / 2;
            pat.appendChild(createSvgEl("rect", { x: 0, y: 0, width: h, height: h, fill: pcolor }));
            pat.appendChild(createSvgEl("rect", { x: h, y: h, width: h, height: h, fill: pcolor }));
        }
        d.appendChild(pat);
        return `url(#${pid})`;
    }

    function applyStrokeStyle(el) {
        const st = $("stroke-style")?.value || "solid";
        if (st === "dashed") el.setAttribute("stroke-dasharray", "10 5");
        else if (st === "dotted") el.setAttribute("stroke-dasharray", "2 5");
        else el.removeAttribute("stroke-dasharray");
    }

    function applyBaseStyles(el, opts = {}) {
        el.setAttribute("fill", opts.noFill ? "none" : buildFillValue());
        el.setAttribute("stroke", opts.noStroke ? "none" : ($("stroke-color")?.value || "#29263d"));
        el.setAttribute("stroke-width", opts.noStroke ? "0" : String(Math.max(0, Number($("stroke-width")?.value ?? 2))));
        el.setAttribute("stroke-linecap", "round");
        el.setAttribute("stroke-linejoin", "round");
        el.setAttribute("opacity", String((Number($("object-opacity")?.value ?? 100)) / 100));
        if (!opts.noStroke) applyStrokeStyle(el);
    }

    function updateFillModeUI() {
        const mode = $("fill-mode")?.value || "solid";
        if ($("solid-fill-controls")) $("solid-fill-controls").hidden = mode !== "solid";
        if ($("gradient-fill-controls")) $("gradient-fill-controls").hidden = mode !== "linear" && mode !== "radial";
        if ($("grad-angle-row")) $("grad-angle-row").hidden = mode !== "linear";
        if ($("pattern-fill-controls")) $("pattern-fill-controls").hidden = mode !== "pattern";
    }

    function selectElement(el, additive = false) {
        if (el && isLayerLocked(el)) { setStatus("Слой заблокирован"); return; }
        if (!el) {
            selectedElement = null;
            selectedElements = [];
        } else if (additive) {
            const idx = selectedElements.indexOf(el);
            if (idx >= 0) selectedElements.splice(idx, 1);
            else selectedElements.push(el);
            selectedElement = selectedElements[selectedElements.length - 1] || null;
        } else {
            selectedElement = el;
            selectedElements = [el];
        }
        updateProperties();
        renderOverlay();
    }

    function parseTransformData(el) {
        const tx = Number(el.dataset.tx || 0), ty = Number(el.dataset.ty || 0);
        const rot = Number(el.dataset.rot || 0);
        const sx = Number(el.dataset.sx || 1), sy = Number(el.dataset.sy || 1);
        const skx = Number(el.dataset.skx || 0), sky = Number(el.dataset.sky || 0);
        return { tx, ty, rot, sx, sy, skx, sky };
    }

    function applyTransformData(el, data) {
        el.dataset.tx = data.tx; el.dataset.ty = data.ty;
        el.dataset.rot = data.rot; el.dataset.sx = data.sx; el.dataset.sy = data.sy;
        el.dataset.skx = data.skx; el.dataset.sky = data.sky;
        let cx = 0, cy = 0;
        try { const b = el.getBBox(); cx = b.x + b.width / 2; cy = b.y + b.height / 2; } catch (_) {}
        const parts = [];
        if (data.tx || data.ty) parts.push(`translate(${data.tx} ${data.ty})`);
        if (data.rot || data.sx !== 1 || data.sy !== 1 || data.skx || data.sky) {
            parts.push(`translate(${cx} ${cy})`);
            if (data.rot) parts.push(`rotate(${data.rot})`);
            if (data.skx) parts.push(`skewX(${data.skx})`);
            if (data.sky) parts.push(`skewY(${data.sky})`);
            if (data.sx !== 1 || data.sy !== 1) parts.push(`scale(${data.sx} ${data.sy})`);
            parts.push(`translate(${-cx} ${-cy})`);
        }
        if (parts.length) el.setAttribute("transform", parts.join(" "));
        else el.removeAttribute("transform");
    }

    function updateProperties() {
        if (!selectedElement || !svg.contains(selectedElement)) {
            if (selectedLabel) selectedLabel.textContent = "Объект не выбран";
            if ($("text-path-controls")) $("text-path-controls").hidden = true;
            window.SvgFilters?.syncUI(null);
            return;
        }
        const tag = selectedElement.tagName.toLowerCase();
        if (selectedLabel) selectedLabel.textContent = tag.toUpperCase();
        const fill = selectedElement.getAttribute("fill") || "";
        if (/^#[0-9a-f]{6}$/i.test(fill) && $("fill-color")) $("fill-color").value = fill;
        const stroke = selectedElement.getAttribute("stroke") || "";
        if (/^#[0-9a-f]{6}$/i.test(stroke) && $("stroke-color")) $("stroke-color").value = stroke;
        const sw = selectedElement.getAttribute("stroke-width");
        if (sw !== null && $("stroke-width")) $("stroke-width").value = sw;
        const op = selectedElement.getAttribute("opacity");
        if ($("object-opacity")) $("object-opacity").value = Math.round((op !== null ? Number(op) : 1) * 100);
        if (tag === "rect" && $("corner-radius")) $("corner-radius").value = selectedElement.getAttribute("rx") || 0;
        if (tag === "polygon") {
            if ($("polygon-sides") && selectedElement.dataset.sides) $("polygon-sides").value = selectedElement.dataset.sides;
            if ($("star-inner-ratio") && selectedElement.dataset.innerRatio) $("star-inner-ratio").value = selectedElement.dataset.innerRatio;
        }
        if (tag === "text") {
            const tp = selectedElement.querySelector("textPath");
            if ($("text-content")) $("text-content").value = (tp || selectedElement).textContent || "";
            if ($("text-font")) $("text-font").value = selectedElement.getAttribute("font-family") || "Arial";
            if ($("text-size")) $("text-size").value = selectedElement.getAttribute("font-size") || 28;
            if ($("text-color") && /^#[0-9a-f]{6}$/i.test(fill)) $("text-color").value = fill;
            if ($("text-path-controls")) $("text-path-controls").hidden = !tp;
            if (tp && $("text-path-offset")) $("text-path-offset").value = parseFloat(tp.getAttribute("startOffset") || "50");
        } else if ($("text-path-controls")) {
            $("text-path-controls").hidden = true;
        }
        try {
            const box = selectedElement.getBBox();
            const td = parseTransformData(selectedElement);
            if ($("object-x")) $("object-x").value = Math.round(box.x + td.tx);
            if ($("object-y")) $("object-y").value = Math.round(box.y + td.ty);
            if ($("object-width")) $("object-width").value = Math.round(box.width * Math.abs(td.sx));
            if ($("object-height")) $("object-height").value = Math.round(box.height * Math.abs(td.sy));
            if ($("object-rotation")) $("object-rotation").value = Math.round(td.rot);
            if ($("object-skew-x")) $("object-skew-x").value = Math.round(td.skx);
            if ($("object-skew-y")) $("object-skew-y").value = Math.round(td.sky);
        } catch (_) {}
        window.SvgFilters?.syncUI(selectedElement);
    }

    function applyStyleFromPanel(save = true) {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        const tag = selectedElement.tagName.toLowerCase();
        if (tag !== "line" && tag !== "polyline") selectedElement.setAttribute("fill", buildFillValue());
        if (tag === "text" && $("fill-mode")?.value === "solid" && $("text-color") && $("fill-color")) {
            $("text-color").value = $("fill-color").value;
        }
        if (tag !== "text") {
            selectedElement.setAttribute("stroke", $("stroke-color")?.value || "#29263d");
            selectedElement.setAttribute("stroke-width", String(Math.max(0, Number($("stroke-width")?.value ?? 2))));
            applyStrokeStyle(selectedElement);
        }
        selectedElement.setAttribute("opacity", String(Math.min(100, Math.max(0, Number($("object-opacity")?.value ?? 100))) / 100));
        if (tag === "rect") {
            const r = Math.max(0, Number($("corner-radius")?.value || 0));
            selectedElement.setAttribute("rx", r); selectedElement.setAttribute("ry", r);
        }
        renderOverlay();
        if (save) saveHistory();
    }

    function updateSelectedPolygonShape(save = true) {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        if (selectedElement.tagName.toLowerCase() !== "polygon") return;
        const kind = selectedElement.dataset.shapeKind || (selectedElement.dataset.innerRatio ? "star" : "polygon");
        const sides = Math.max(3, Math.min(24, Number($("polygon-sides")?.value || 6)));
        const ratio = kind === "star" ? Math.max(0.15, Math.min(0.9, Number($("star-inner-ratio")?.value || 0.45))) : 1;
        const box = selectedElement.getBBox();
        const cx = Number(selectedElement.dataset.cx ?? (box.x + box.width / 2));
        const cy = Number(selectedElement.dataset.cy ?? (box.y + box.height / 2));
        const rx = Number(selectedElement.dataset.rx ?? (box.width / 2)) || 40;
        const ry = Number(selectedElement.dataset.ry ?? (box.height / 2)) || 40;
        const count = kind === "star" ? sides * 2 : sides;
        selectedElement.dataset.sides = String(sides);
        if (kind === "star") selectedElement.dataset.innerRatio = String(ratio);
        selectedElement.setAttribute("points", makePolygonPoints({ x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry }, count, ratio));
        renderOverlay();
        if (save) saveHistory();
    }

    function makePolygonPoints(a, b, sides, innerRatio = 1) {
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        const rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
        const pts = [];
        for (let i = 0; i < sides; i++) {
            const ang = -Math.PI / 2 + (Math.PI * 2 * i) / sides;
            const r = innerRatio < 1 && i % 2 === 1 ? innerRatio : 1;
            pts.push(`${(cx + Math.cos(ang) * rx * r).toFixed(1)},${(cy + Math.sin(ang) * ry * r).toFixed(1)}`);
        }
        return pts.join(" ");
    }

    function createTextEl(x, y, content) {
        const textColor = $("text-color")?.value || buildFillValue();
        const t = createSvgEl("text", {
            x, y,
            fill: textColor,
            stroke: "none", "stroke-width": "0",
            "font-family": $("text-font")?.value || "Arial",
            "font-size": $("text-size")?.value || "28"
        });
        if ($("text-bold-btn")?.classList.contains("active")) t.setAttribute("font-weight", "bold");
        if ($("text-italic-btn")?.classList.contains("active")) t.setAttribute("font-style", "italic");
        t.textContent = content;
        return t;
    }

    svg.addEventListener("pointermove", (evt) => {
        const p = getSvgPoint(evt, false);
        if (cursorCoords) cursorCoords.textContent = `X: ${Math.round(p.x)}, Y: ${Math.round(p.y)}`;

        if (dragMode === "move" && selectedElement && dragStart && dragInit) {
            const cur = getSvgPoint(evt, true);
            const td = { ...dragInit, tx: dragInit.tx + (cur.x - dragStart.x), ty: dragInit.ty + (cur.y - dragStart.y) };
            applyTransformData(selectedElement, td);
            updateProperties();
            renderOverlay();
            return;
        }
        if (!isDrawing || !drawingElement || !startPoint) return;
        let cur = getSvgPoint(evt, true);
        if (evt.shiftKey && ["rect", "ellipse", "polygon", "star"].includes(currentTool)) {
            const d = Math.max(Math.abs(cur.x - startPoint.x), Math.abs(cur.y - startPoint.y));
            cur = { x: startPoint.x + Math.sign(cur.x - startPoint.x || 1) * d, y: startPoint.y + Math.sign(cur.y - startPoint.y || 1) * d };
        }
        if (currentTool === "rect") {
            const w = Math.abs(cur.x - startPoint.x), h = Math.abs(cur.y - startPoint.y);
            const r = Math.min(Math.max(0, Number($("corner-radius")?.value || 0)), w / 2, h / 2);
            drawingElement.setAttribute("x", Math.min(startPoint.x, cur.x));
            drawingElement.setAttribute("y", Math.min(startPoint.y, cur.y));
            drawingElement.setAttribute("width", w); drawingElement.setAttribute("height", h);
            drawingElement.setAttribute("rx", r); drawingElement.setAttribute("ry", r);
        } else if (currentTool === "ellipse") {
            drawingElement.setAttribute("cx", (startPoint.x + cur.x) / 2);
            drawingElement.setAttribute("cy", (startPoint.y + cur.y) / 2);
            drawingElement.setAttribute("rx", Math.abs(cur.x - startPoint.x) / 2);
            drawingElement.setAttribute("ry", Math.abs(cur.y - startPoint.y) / 2);
        } else if (currentTool === "line") {
            drawingElement.setAttribute("x2", cur.x); drawingElement.setAttribute("y2", cur.y);
        } else if (currentTool === "polygon") {
            const sides = Math.max(3, Math.min(24, Number($("polygon-sides")?.value || 6)));
            drawingElement.dataset.shapeKind = "polygon";
            drawingElement.dataset.sides = String(sides);
            drawingElement.dataset.cx = String((startPoint.x + cur.x) / 2);
            drawingElement.dataset.cy = String((startPoint.y + cur.y) / 2);
            drawingElement.dataset.rx = String(Math.abs(cur.x - startPoint.x) / 2);
            drawingElement.dataset.ry = String(Math.abs(cur.y - startPoint.y) / 2);
            drawingElement.setAttribute("points", makePolygonPoints(startPoint, cur, sides, 1));
        } else if (currentTool === "star") {
            const sides = Math.max(3, Math.min(24, Number($("polygon-sides")?.value || 5)));
            const ratio = Math.max(0.15, Math.min(0.9, Number($("star-inner-ratio")?.value || 0.45)));
            drawingElement.dataset.shapeKind = "star";
            drawingElement.dataset.sides = String(sides);
            drawingElement.dataset.innerRatio = String(ratio);
            drawingElement.dataset.cx = String((startPoint.x + cur.x) / 2);
            drawingElement.dataset.cy = String((startPoint.y + cur.y) / 2);
            drawingElement.dataset.rx = String(Math.abs(cur.x - startPoint.x) / 2);
            drawingElement.dataset.ry = String(Math.abs(cur.y - startPoint.y) / 2);
            drawingElement.setAttribute("points", makePolygonPoints(startPoint, cur, sides * 2, ratio));
        } else if (currentTool === "freehand" || currentTool === "text-path") {
            drawingElement.setAttribute("d", `${drawingElement.getAttribute("d")} L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`);
        }
    });

    svg.addEventListener("pointerdown", (evt) => {
        const target = evt.target;
        const pt = getSvgPoint(evt, true);

        if (currentTool === "select") {
            if (target !== svg && target.id !== "canvas-background") {
                const el = target.closest("[data-group='true']") || target.closest("text") || target;
                if (el.hasAttribute("data-layer")) { selectElement(null); return; }
                selectElement(el, evt.shiftKey);
                if (selectedElement && !evt.shiftKey && !isLayerLocked(selectedElement)) {
                    dragMode = "move";
                    dragStart = pt;
                    dragInit = parseTransformData(selectedElement);
                    svg.setPointerCapture(evt.pointerId);
                }
            } else {
                selectElement(null);
            }
            return;
        }

        if (!activeLayer || !svg.contains(activeLayer)) activeLayer = createLayer("Слой 1");
        if (isLayerLocked(activeLayer)) { setStatus("Слой заблокирован"); return; }

        if (currentTool === "text") {
            const val = prompt("Введите текст:", $("text-content")?.value || "Текст");
            if (!val || !val.trim()) return;
            const el = createTextEl(pt.x, pt.y, val);
            activeLayer.appendChild(el);
            selectElement(el); saveHistory(); setStatus("Текст добавлен");
            return;
        }
        if (currentTool === "text-path") {
            const shape = target.id !== "canvas-background"
                ? target.closest("path, line, polyline, polygon, rect, ellipse")
                : null;
            if (shape) {
                const pathEl = ensurePathForText(shape);
                if (pathEl) {
                    const val = prompt("Текст по кривой:", $("text-content")?.value || "Текст по кривой");
                    if (val && val.trim()) {
                        const t = createTextOnPathEl(pathEl.id, val);
                        activeLayer.appendChild(t);
                        selectElement(t); saveHistory(); setStatus("Текст по кривой добавлен");
                    }
                }
                return;
            }
            // Если кликнули по пустому холсту — рисуем новую кривую и сразу привязываем к ней текст
            evt.preventDefault();
            startPoint = pt;
            isDrawing = true;
            drawingElement = createSvgEl("path", { d: `M ${pt.x} ${pt.y}` });
            applyBaseStyles(drawingElement, { noFill: true });
            activeLayer.appendChild(drawingElement);
            svg.setPointerCapture(evt.pointerId);
            return;
        }
        if (currentTool === "text-circle") {
            const val = prompt("Круговой текст:", $("text-content")?.value || "Круговой текст");
            if (!val || !val.trim()) return;
            const r = Math.max(20, Number($("circle-text-radius")?.value || 100));
            const pid = nextId("cpath");
            const cpath = createSvgEl("path", {
                id: pid,
                d: `M ${pt.x - r},${pt.y} a ${r},${r} 0 1,1 ${r * 2},0 a ${r},${r} 0 1,1 ${-r * 2},0`
            });
            ensureDefs().appendChild(cpath);
            const t = createTextEl(0, 0, "");
            t.removeAttribute("x"); t.removeAttribute("y");
            const tp = createSvgEl("textPath", { href: `#${pid}`, startOffset: "50%", "text-anchor": "middle" });
            tp.textContent = val;
            t.appendChild(tp);
            activeLayer.appendChild(t);
            selectElement(t); saveHistory(); setStatus("Круговой текст добавлен");
            return;
        }
        if (currentTool === "polyline") {
            if (!drawingElement) {
                polylinePoints = [[pt.x, pt.y]];
                drawingElement = createSvgEl("polyline", { points: `${pt.x},${pt.y}` });
                applyBaseStyles(drawingElement, { noFill: true });
                activeLayer.appendChild(drawingElement);
                setStatus("Кликайте точки ломаной; двойной клик или Esc — завершить");
            } else {
                polylinePoints.push([pt.x, pt.y]);
                drawingElement.setAttribute("points", polylinePoints.map(p => p.join(",")).join(" "));
            }
            return;
        }

        evt.preventDefault();
        startPoint = pt;
        isDrawing = true;
        if (currentTool === "rect") { drawingElement = createSvgEl("rect", { x: pt.x, y: pt.y, width: 0, height: 0 }); applyBaseStyles(drawingElement); }
        else if (currentTool === "ellipse") { drawingElement = createSvgEl("ellipse", { cx: pt.x, cy: pt.y, rx: 0, ry: 0 }); applyBaseStyles(drawingElement); }
        else if (currentTool === "line") { drawingElement = createSvgEl("line", { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y }); applyBaseStyles(drawingElement, { noFill: true }); }
        else if (currentTool === "polygon" || currentTool === "star") { drawingElement = createSvgEl("polygon", { points: `${pt.x},${pt.y}` }); applyBaseStyles(drawingElement); }
        else if (currentTool === "freehand") { drawingElement = createSvgEl("path", { d: `M ${pt.x} ${pt.y}` }); applyBaseStyles(drawingElement, { noFill: true }); }

        if (drawingElement) {
            activeLayer.appendChild(drawingElement);
            svg.setPointerCapture(evt.pointerId);
        }
    });

    function ensurePathForText(shape) {
        if (!shape) return null;
        const tag = shape.tagName.toLowerCase();
        if (tag === "path") {
            if (!shape.id) shape.id = nextId("tpath");
            return shape;
        }
        let d = "";
        if (tag === "line") {
            d = `M ${shape.getAttribute("x1") || 0} ${shape.getAttribute("y1") || 0} L ${shape.getAttribute("x2") || 0} ${shape.getAttribute("y2") || 0}`;
        } else if (tag === "polyline" || tag === "polygon") {
            const pts = (shape.getAttribute("points") || "").trim().split(/\s+/).filter(Boolean);
            if (!pts.length) return null;
            d = "M " + pts.join(" L ") + (tag === "polygon" ? " Z" : "");
        } else if (tag === "rect") {
            const x = Number(shape.getAttribute("x") || 0);
            const y = Number(shape.getAttribute("y") || 0);
            const w = Number(shape.getAttribute("width") || 0);
            const h = Number(shape.getAttribute("height") || 0);
            d = `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
        } else if (tag === "ellipse") {
            const cx = Number(shape.getAttribute("cx") || 0);
            const cy = Number(shape.getAttribute("cy") || 0);
            const rx = Number(shape.getAttribute("rx") || 0);
            const ry = Number(shape.getAttribute("ry") || 0);
            d = `M ${cx - rx},${cy} a ${rx},${ry} 0 1,1 ${rx * 2},0 a ${rx},${ry} 0 1,1 ${-rx * 2},0`;
        }
        if (!d) return null;
        const pid = nextId("tpath");
        const p = createSvgEl("path", { id: pid, d });
        const tr = shape.getAttribute("transform");
        if (tr) p.setAttribute("transform", tr);
        ensureDefs().appendChild(p);
        return p;
    }

    function createTextOnPathEl(pathId, val) {
        const t = createTextEl(0, 0, "");
        t.removeAttribute("x");
        t.removeAttribute("y");
        const tp = createSvgEl("textPath", {
            href: `#${pathId}`,
            startOffset: `${$("text-path-offset")?.value || 50}%`,
            "text-anchor": "middle"
        });
        tp.textContent = val;
        t.appendChild(tp);
        return t;
    }

    function finishPointer() {
        if (dragMode === "move") { dragMode = null; dragStart = null; dragInit = null; saveHistory(); setStatus("Объект перемещён"); return; }
        if (!isDrawing) return;
        isDrawing = false;
        const el = drawingElement;
        drawingElement = null; startPoint = null;
        if (el && currentTool === "text-path") {
            const len = typeof el.getTotalLength === "function" ? el.getTotalLength() : 0;
            if (len < 10) {
                el.remove();
                setStatus("Нарисуйте кривую или кликните по существующей линии/фигуре");
                return;
            }
            if (!el.id) el.id = nextId("tpath");
            const val = prompt("Текст по кривой:", $("text-content")?.value || "Текст по кривой");
            if (!val || !val.trim()) {
                selectElement(el); saveHistory(); return;
            }
            const t = createTextOnPathEl(el.id, val);
            activeLayer.appendChild(t);
            selectElement(t); saveHistory(); setStatus("Текст по кривой добавлен");
            return;
        }
        if (el) { selectElement(el); saveHistory(); setStatus("Объект создан"); }
    }

    svg.addEventListener("pointerup", finishPointer);
    svg.addEventListener("pointercancel", finishPointer);
    svg.addEventListener("dblclick", () => {
        if (currentTool === "polyline" && drawingElement) {
            const el = drawingElement; drawingElement = null; polylinePoints = [];
            selectElement(el); saveHistory(); setStatus("Ломаная завершена");
        }
    });

    // Интерактивные маркеры масштабирования, поворота и наклона на #svg-overlay
    overlay?.addEventListener("pointerdown", (evt) => {
        const handle = evt.target.dataset?.handle;
        if (!handle || !selectedElement || isLayerLocked(selectedElement)) return;
        evt.stopPropagation();
        evt.preventDefault();
        const box = selectedElement.getBBox();
        const td = parseTransformData(selectedElement);
        dragStart = getSvgPoint(evt, false);
        dragInit = td;
        const cx = box.x + box.width / 2 + td.tx;
        const cy = box.y + box.height / 2 + td.ty;
        dragMeta = {
            handle, box, cx, cy,
            startAngle: Math.atan2(dragStart.y - cy, dragStart.x - cx),
            startDist: Math.hypot(dragStart.x - cx, dragStart.y - cy) || 1
        };
        dragMode = handle === "rotate" ? "rotate" : (handle === "skew" ? "skew" : "resize");
        overlay.setPointerCapture(evt.pointerId);
    });

    overlay?.addEventListener("pointermove", (evt) => {
        if (!dragMode || !selectedElement || !dragInit || !dragMeta) return;
        const cur = getSvgPoint(evt, false);
        const td = { ...dragInit };
        if (dragMode === "rotate") {
            const ang = Math.atan2(cur.y - dragMeta.cy, cur.x - dragMeta.cx);
            let deg = ((ang - dragMeta.startAngle) * 180) / Math.PI;
            if (evt.shiftKey) deg = Math.round(deg / 15) * 15;
            td.rot = Math.round(dragInit.rot + deg);
        } else if (dragMode === "skew") {
            const dx = cur.x - dragStart.x;
            td.skx = Math.max(-75, Math.min(75, Math.round(dragInit.skx + dx * 0.4)));
        } else if (dragMode === "resize") {
            const dist = Math.hypot(cur.x - dragMeta.cx, cur.y - dragMeta.cy);
            const factor = Math.max(0.1, dist / dragMeta.startDist);
            td.sx = Math.sign(dragInit.sx || 1) * Math.abs(dragInit.sx || 1) * factor;
            td.sy = Math.sign(dragInit.sy || 1) * Math.abs(dragInit.sy || 1) * factor;
        }
        applyTransformData(selectedElement, td);
        updateProperties();
        renderOverlay();
    });

    function finishOverlayDrag() {
        if (!dragMode || dragMode === "move") return;
        const m = dragMode;
        dragMode = null; dragStart = null; dragInit = null; dragMeta = null;
        saveHistory();
        setStatus(m === "rotate" ? "Объект повёрнут" : (m === "skew" ? "Объект наклонён" : "Размер изменён"));
    }
    overlay?.addEventListener("pointerup", finishOverlayDrag);
    overlay?.addEventListener("pointercancel", finishOverlayDrag);

    // Инструменты
    document.querySelectorAll(".tool-button").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (currentTool === "polyline" && drawingElement) { drawingElement = null; polylinePoints = []; }
            currentTool = btn.dataset.tool;
            document.querySelectorAll(".tool-button").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            if (currentTool !== "select") selectElement(null);
            setStatus(`Инструмент: ${btn.querySelector("small")?.textContent || currentTool}`);
        });
    });

    // Зум, сетка, привязка, новый холст, настройки холста
    $("zoom-in-btn")?.addEventListener("click", () => { zoom = Math.min(4, +(zoom + 0.25).toFixed(2)); updateCanvasViewport(); });
    $("zoom-out-btn")?.addEventListener("click", () => { zoom = Math.max(0.25, +(zoom - 0.25).toFixed(2)); updateCanvasViewport(); });
    $("zoom-reset-btn")?.addEventListener("click", () => { zoom = 1; updateCanvasViewport(); });
    $("grid-toggle-btn")?.addEventListener("click", (e) => { showGrid = !showGrid; e.currentTarget.classList.toggle("active", showGrid); renderOverlay(); });
    $("snap-toggle-btn")?.addEventListener("click", (e) => { snapToGrid = !snapToGrid; e.currentTarget.classList.toggle("active", snapToGrid); });
    $("undo-btn")?.addEventListener("click", () => restoreHistory(historyIndex - 1));
    $("redo-btn")?.addEventListener("click", () => restoreHistory(historyIndex + 1));
    $("add-layer-btn")?.addEventListener("click", () => { createLayer(); saveHistory(); });

    $("new-canvas-btn")?.addEventListener("click", () => {
        if (!confirm("Очистить холст и создать новый проект?")) return;
        svg.querySelectorAll("[data-layer]").forEach(l => l.remove());
        ensureDefs().innerHTML = "";
        layerCounter = 0; selectedElement = null; currentProjectId = null;
        if (projectNameInput) projectNameInput.value = "Новый проект";
        createLayer("Слой 1"); saveHistory(); updateProperties(); renderOverlay();
        setStatus("Создан новый холст");
    });

    $("canvas-settings-btn")?.addEventListener("click", () => {
        const box = document.createElement("div");
        const bg = $("canvas-background")?.getAttribute("fill") || "#ffffff";
        box.innerHTML = `<label>Ширина (px)<input type="number" id="m-cw" value="${canvasW}" min="50" max="4000"></label>
            <label>Высота (px)<input type="number" id="m-ch" value="${canvasH}" min="50" max="4000"></label>
            <label>Цвет фона<input type="color" id="m-cbg" value="${/^#[0-9a-f]{6}$/i.test(bg) ? bg : "#ffffff"}"></label>
            <button class="v-button primary" id="m-capply" style="margin-top:10px">Применить</button>`;
        openModal("Настройки холста", box);
        box.querySelector("#m-capply").addEventListener("click", () => {
            canvasW = Math.max(50, Math.min(4000, Number(box.querySelector("#m-cw").value) || 800));
            canvasH = Math.max(50, Math.min(4000, Number(box.querySelector("#m-ch").value) || 600));
            $("canvas-background")?.setAttribute("fill", box.querySelector("#m-cbg").value);
            updateCanvasViewport(); saveHistory(); closeModal();
        });
    });

    // Стили и свойства
    $("fill-mode")?.addEventListener("change", () => { updateFillModeUI(); applyStyleFromPanel(true); });
    ["fill-color", "grad-color-1", "grad-color-2", "grad-angle", "pattern-type", "pattern-color", "pattern-bg", "pattern-size", "stroke-color", "stroke-width", "stroke-style", "object-opacity", "corner-radius"]
        .forEach(id => {
            $(id)?.addEventListener("input", () => applyStyleFromPanel(false));
            $(id)?.addEventListener("change", () => applyStyleFromPanel(true));
        });
    ["polygon-sides", "star-inner-ratio"].forEach(id => {
        $(id)?.addEventListener("input", () => updateSelectedPolygonShape(false));
        $(id)?.addEventListener("change", () => updateSelectedPolygonShape(true));
    });
    $("text-color")?.addEventListener("input", () => {
        if (selectedElement?.tagName.toLowerCase() === "text" && !isLayerLocked(selectedElement)) {
            selectedElement.setAttribute("fill", $("text-color").value);
            if ($("fill-color")) $("fill-color").value = $("text-color").value;
        }
    });
    $("text-color")?.addEventListener("change", () => {
        if (selectedElement?.tagName.toLowerCase() === "text" && !isLayerLocked(selectedElement)) {
            selectedElement.setAttribute("fill", $("text-color").value);
            if ($("fill-color")) $("fill-color").value = $("text-color").value;
            saveHistory();
        }
    });

    $("text-content")?.addEventListener("input", () => {
        if (!selectedElement || selectedElement.tagName.toLowerCase() !== "text") return;
        const tp = selectedElement.querySelector("textPath");
        (tp || selectedElement).textContent = $("text-content").value;
        renderOverlay();
    });
    $("text-font")?.addEventListener("change", () => {
        if (selectedElement?.tagName.toLowerCase() === "text") { selectedElement.setAttribute("font-family", $("text-font").value); saveHistory(); }
    });
    $("text-size")?.addEventListener("change", () => {
        if (selectedElement?.tagName.toLowerCase() === "text") { selectedElement.setAttribute("font-size", $("text-size").value); saveHistory(); renderOverlay(); }
    });
    $("text-bold-btn")?.addEventListener("click", (e) => {
        e.currentTarget.classList.toggle("active");
        if (selectedElement?.tagName.toLowerCase() === "text") {
            selectedElement.setAttribute("font-weight", e.currentTarget.classList.contains("active") ? "bold" : "normal");
            saveHistory();
        }
    });
    $("text-italic-btn")?.addEventListener("click", (e) => {
        e.currentTarget.classList.toggle("active");
        if (selectedElement?.tagName.toLowerCase() === "text") {
            selectedElement.setAttribute("font-style", e.currentTarget.classList.contains("active") ? "italic" : "normal");
            saveHistory();
        }
    });
    ["input", "change"].forEach(ev => $("text-path-offset")?.addEventListener(ev, () => {
        const tp = selectedElement?.querySelector?.("textPath");
        if (tp) { tp.setAttribute("startOffset", `${$("text-path-offset").value}%`); if (ev === "change") saveHistory(); }
    }));

    // Геометрия и трансформация
    function applyGeomFromPanel() {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        try {
            const box = selectedElement.getBBox();
            const td = parseTransformData(selectedElement);
            td.tx = (Number($("object-x")?.value) || 0) - box.x;
            td.ty = (Number($("object-y")?.value) || 0) - box.y;
            if (box.width > 0) td.sx = Math.sign(td.sx || 1) * Math.max(0.05, (Number($("object-width")?.value) || box.width) / box.width);
            if (box.height > 0) td.sy = Math.sign(td.sy || 1) * Math.max(0.05, (Number($("object-height")?.value) || box.height) / box.height);
            td.rot = Number($("object-rotation")?.value) || 0;
            td.skx = Number($("object-skew-x")?.value) || 0;
            td.sky = Number($("object-skew-y")?.value) || 0;
            applyTransformData(selectedElement, td);
            renderOverlay(); saveHistory();
        } catch (_) {}
    }
    ["object-x", "object-y", "object-width", "object-height", "object-rotation", "object-skew-x", "object-skew-y"]
        .forEach(id => $(id)?.addEventListener("change", applyGeomFromPanel));

    $("flip-horizontal-btn")?.addEventListener("click", () => {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        const td = parseTransformData(selectedElement); td.sx *= -1;
        applyTransformData(selectedElement, td); renderOverlay(); saveHistory();
    });
    $("flip-vertical-btn")?.addEventListener("click", () => {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        const td = parseTransformData(selectedElement); td.sy *= -1;
        applyTransformData(selectedElement, td); renderOverlay(); saveHistory();
    });

    $("duplicate-btn")?.addEventListener("click", () => {
        if (!selectedElement || isLayerLocked(selectedElement)) return;
        const clone = selectedElement.cloneNode(true);
        if (clone.id) clone.id = nextId("dup");
        const td = parseTransformData(clone); td.tx += 15; td.ty += 15;
        applyTransformData(clone, td);
        selectedElement.parentNode.appendChild(clone);
        selectElement(clone); saveHistory(); setStatus("Объект продублирован");
    });

    $("group-btn")?.addEventListener("click", () => {
        const items = selectedElements.filter(el => svg.contains(el) && !isLayerLocked(el));
        if (items.length < 2) { setStatus("Выберите минимум 2 объекта через Shift+клик"); return; }
        const parent = items[0].parentNode;
        const g = createSvgEl("g", { "data-group": "true" });
        parent.insertBefore(g, items[0]);
        items.forEach(el => g.appendChild(el));
        selectElement(g); saveHistory(); setStatus("Объекты сгруппированы");
    });

    $("ungroup-btn")?.addEventListener("click", () => {
        if (!selectedElement || selectedElement.tagName.toLowerCase() !== "g" || selectedElement.hasAttribute("data-layer")) {
            setStatus("Выберите группу для разгруппировки"); return;
        }
        if (isLayerLocked(selectedElement)) return;
        const parent = selectedElement.parentNode;
        const kids = Array.from(selectedElement.children);
        kids.forEach(child => parent.insertBefore(child, selectedElement));
        selectedElement.remove();
        selectedElements = kids;
        selectedElement = kids[kids.length - 1] || null;
        updateProperties(); renderOverlay(); saveHistory(); setStatus("Группа разгруппирована");
    });

    $("delete-btn")?.addEventListener("click", () => {
        const targets = selectedElements.length ? [...selectedElements] : (selectedElement ? [selectedElement] : []);
        const valid = targets.filter(el => svg.contains(el) && !isLayerLocked(el));
        if (!valid.length) return;
        valid.forEach(el => el.remove());
        selectedElement = null; selectedElements = [];
        updateProperties(); renderOverlay(); saveHistory(); setStatus("Объект удалён");
    });

    document.querySelectorAll(".align-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (!selectedElement || isLayerLocked(selectedElement)) return;
            const b = selectedElement.getBBox();
            const td = parseTransformData(selectedElement);
            const a = btn.dataset.align;
            if (a === "left") td.tx = -b.x;
            else if (a === "center-x") td.tx = canvasW / 2 - (b.x + b.width / 2);
            else if (a === "right") td.tx = canvasW - (b.x + b.width);
            else if (a === "top") td.ty = -b.y;
            else if (a === "center-y") td.ty = canvasH / 2 - (b.y + b.height / 2);
            else if (a === "bottom") td.ty = canvasH - (b.y + b.height);
            applyTransformData(selectedElement, td); updateProperties(); renderOverlay(); saveHistory();
        });
    });

    document.querySelectorAll(".zorder-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (!selectedElement || isLayerLocked(selectedElement)) return;
            const p = selectedElement.parentNode;
            const z = btn.dataset.zorder;
            if (z === "front") p.appendChild(selectedElement);
            else if (z === "back") p.insertBefore(selectedElement, p.firstChild);
            else if (z === "forward" && selectedElement.nextElementSibling) p.insertBefore(selectedElement.nextElementSibling, selectedElement);
            else if (z === "backward" && selectedElement.previousElementSibling) p.insertBefore(selectedElement, selectedElement.previousElementSibling);
            saveHistory();
        });
    });

    // Текст в контуры
    $("text-to-path-btn")?.addEventListener("click", async () => {
        if (!selectedElement || selectedElement.tagName.toLowerCase() !== "text") {
            setStatus("Выберите текстовый объект"); return;
        }
        try {
            const resp = await fetch("/api/vector/text-to-path", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    text: selectedElement.textContent || "",
                    font_family: selectedElement.getAttribute("font-family") || "Arial",
                    font_size: Number(selectedElement.getAttribute("font-size") || 28),
                    x: Number(selectedElement.getAttribute("x") || 40),
                    y: Number(selectedElement.getAttribute("y") || 80),
                    bold: selectedElement.getAttribute("font-weight") === "bold",
                    italic: selectedElement.getAttribute("font-style") === "italic"
                })
            });
            const data = await resp.json();
            if (!resp.ok || !data.success) throw new Error(data.error || "Ошибка преобразования");
            const path = createSvgEl("path", {
                d: data.d,
                fill: selectedElement.getAttribute("fill") || "#111111",
                stroke: "none"
            });
            if (selectedElement.getAttribute("transform")) path.setAttribute("transform", selectedElement.getAttribute("transform"));
            selectedElement.replaceWith(path);
            selectElement(path); saveHistory(); setStatus("Текст преобразован в контуры");
        } catch (err) {
            alert(err.message);
        }
    });

    // Сохранение .vdraw
    $("save-btn")?.addEventListener("click", async () => {
        try {
            const resp = await fetch("/api/vector/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: projectNameInput?.value || "Новый проект",
                    canvas: { width: canvasW, height: canvasH, units: "px" },
                    svg: getCleanSvgString()
                })
            });
            const data = await resp.json();
            if (!resp.ok || !data.success) throw new Error(data.error || "Ошибка сохранения");
            currentProjectId = data.project_id;
            localStorage.setItem("vector-project-id", currentProjectId);
            setStatus("Проект сохранён");
        } catch (err) {
            alert("Ошибка сохранения: " + err.message);
        }
    });

    function loadSvgIntoCanvas(svgText, width, height, name) {
        const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
        if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") {
            throw new Error("Некорректный SVG");
        }
        const loaded = doc.documentElement;
        loaded.querySelectorAll("script, foreignObject").forEach(e => e.remove());
        loaded.querySelectorAll("*").forEach(e => {
            Array.from(e.attributes).forEach(a => { if (a.name.toLowerCase().startsWith("on")) e.removeAttribute(a.name); });
        });
        while (svg.firstChild) svg.removeChild(svg.firstChild);
        while (loaded.firstChild) svg.appendChild(document.importNode(loaded.firstChild, true));
        if (width && height) { canvasW = width; canvasH = height; }
        if (name && projectNameInput) projectNameInput.value = name;
        selectedElement = null;
        const layers = svg.querySelectorAll("[data-layer]");
        activeLayer = layers.length ? layers[layers.length - 1] : createLayer("Слой 1");
        updateCanvasViewport(); updateLayerList(); updateProperties(); saveHistory();
    }

    // Список проектов и загрузка
    $("load-btn")?.addEventListener("click", async () => {
        try {
            const resp = await fetch("/api/vector/projects");
            const data = await resp.json();
            if (!resp.ok || !data.success) throw new Error(data.error || "Ошибка списка проектов");
            const wrap = document.createElement("div");
            if (!data.projects.length) {
                wrap.textContent = "Сохранённых проектов пока нет.";
            } else {
                data.projects.forEach((p) => {
                    const row = document.createElement("div");
                    row.style.cssText = "display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:8px;";
                    const title = document.createElement("span");
                    title.textContent = `${p.name} (${p.width}×${p.height})`;
                    const btns = document.createElement("div");
                    btns.style.cssText = "display:flex;gap:6px;";
                    const openBtn = document.createElement("button"); openBtn.className = "v-button primary"; openBtn.textContent = "Открыть";
                    const delBtn = document.createElement("button"); delBtn.className = "v-button secondary"; delBtn.textContent = "✕";
                    openBtn.addEventListener("click", async () => {
                        const r = await fetch(`/api/vector/load/${encodeURIComponent(p.project_id)}`);
                        const d = await r.json();
                        if (!r.ok || !d.success) { alert(d.error || "Ошибка загрузки"); return; }
                        currentProjectId = p.project_id;
                        localStorage.setItem("vector-project-id", currentProjectId);
                        loadSvgIntoCanvas(d.project.svg, d.project.canvas?.width, d.project.canvas?.height, d.project.name);
                        closeModal(); setStatus("Проект загружен");
                    });
                    delBtn.addEventListener("click", async () => {
                        if (!confirm(`Удалить проект «${p.name}»?`)) return;
                        const r = await fetch(`/api/vector/delete/${encodeURIComponent(p.project_id)}`, { method: "DELETE" });
                        if (r.ok) row.remove();
                    });
                    btns.append(openBtn, delBtn);
                    row.append(title, btns);
                    wrap.appendChild(row);
                });
            }
            openModal("Сохранённые проекты", wrap);
        } catch (err) {
            alert(err.message);
        }
    });

    // Импорт SVG и растровой картинки
    $("import-btn")?.addEventListener("click", () => $("svg-file-input")?.click());
    $("svg-file-input")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            loadSvgIntoCanvas(await file.text(), canvasW, canvasH, file.name.replace(/\.svg$/i, ""));
            setStatus(`Импортирован: ${file.name}`);
        } catch (err) { alert(err.message); }
        finally { e.target.value = ""; }
    });

    $("import-image-btn")?.addEventListener("click", () => $("image-file-input")?.click());
    $("image-file-input")?.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            if (!activeLayer || !svg.contains(activeLayer)) activeLayer = createLayer("Слой 1");
            const img = createSvgEl("image", { href: reader.result, x: 40, y: 40, width: 300, height: 220 });
            activeLayer.appendChild(img);
            selectElement(img); saveHistory(); setStatus("Изображение вставлено");
        };
        reader.readAsDataURL(file);
        e.target.value = "";
    });

    // Трассировка растра
    $("trace-btn")?.addEventListener("click", () => {
        const box = document.createElement("div");
        box.innerHTML = `<label>Изображение<input type="file" id="m-trace-file" accept="image/png,image/jpeg,image/webp,image/bmp,image/tiff"></label>
            <label>Порог (0–255)<input type="number" id="m-trace-thr" value="127" min="0" max="255"></label>
            <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="m-trace-auto" checked> Автоматический порог (Otsu)</label>
            <button class="v-button primary" id="m-trace-go" style="margin-top:10px">Трассировать</button>`;
        openModal("Трассировка изображения в SVG", box);
        box.querySelector("#m-trace-go").addEventListener("click", async () => {
            const file = box.querySelector("#m-trace-file").files?.[0];
            if (!file) { alert("Выберите изображение"); return; }
            const fd = new FormData();
            fd.append("image", file);
            fd.append("threshold", box.querySelector("#m-trace-thr").value);
            fd.append("auto_threshold", String(box.querySelector("#m-trace-auto").checked));
            try {
                const r = await fetch("/api/vector/trace", { method: "POST", body: fd });
                const d = await r.json();
                if (!r.ok || !d.success) throw new Error(d.error || "Ошибка трассировки");
                loadSvgIntoCanvas(d.svg, canvasW, canvasH);
                closeModal(); setStatus("Трассировка выполнена");
            } catch (err) { alert(err.message); }
        });
    });

    // Экспорт SVG / PNG / PDF
    $("export-btn")?.addEventListener("click", () => {
        const box = document.createElement("div");
        box.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";
        [["SVG", "svg"], ["PNG", "png"], ["PDF", "pdf"]].forEach(([label, fmt]) => {
            const btn = document.createElement("button");
            btn.className = "v-button primary"; btn.textContent = `Скачать ${label}`;
            btn.addEventListener("click", async () => {
                try {
                    const r = await fetch(`/api/vector/export/${fmt}`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ svg: getCleanSvgString() })
                    });
                    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || "Ошибка экспорта"); }
                    const blob = await r.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a"); a.href = url; a.download = `project.${fmt}`;
                    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
                    closeModal(); setStatus(`Экспортировано в ${label}`);
                } catch (err) { alert(err.message); }
            });
            box.appendChild(btn);
        });
        const vdrawBtn = document.createElement("button");
        vdrawBtn.className = "v-button secondary"; vdrawBtn.textContent = "Скачать .vdraw";
        vdrawBtn.addEventListener("click", () => {
            const name = ($("project-name")?.value || "").trim() || "project";
            const payload = JSON.stringify({
                version: 1,
                name,
                canvas: { width: canvasW, height: canvasH, units: "px" },
                svg: getCleanSvgString()
            }, null, 2);
            const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a"); a.href = url; a.download = `${name}.vdraw`;
            document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
            closeModal(); setStatus("Экспортировано в .vdraw");
        });
        box.appendChild(vdrawBtn);
        openModal("Экспорт проекта", box);
    });

    canvasContainer?.addEventListener("wheel", (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        zoom = Math.max(0.25, Math.min(4, +(zoom + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)));
        updateCanvasViewport();
    }, { passive: false });

    // Горячие клавиши
    const toolHotkeys = {
        v: "select", r: "rect", e: "ellipse", l: "line",
        y: "polyline", b: "freehand", p: "polygon", s: "star",
        t: "text", w: "text-path", c: "text-circle"
    };
    document.addEventListener("keydown", (e) => {
        const tag = document.activeElement?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        const key = e.key.toLowerCase();
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); $("delete-btn")?.click(); }
        else if (e.ctrlKey && key === "z") { e.preventDefault(); restoreHistory(historyIndex - 1); }
        else if (e.ctrlKey && key === "y") { e.preventDefault(); restoreHistory(historyIndex + 1); }
        else if (e.ctrlKey && key === "s") { e.preventDefault(); $("save-btn")?.click(); }
        else if (e.ctrlKey && key === "c") {
            if (selectedElement) { e.preventDefault(); clipboardElement = selectedElement.cloneNode(true); setStatus("Объект скопирован"); }
        }
        else if (e.ctrlKey && key === "v") {
            if (clipboardElement && activeLayer && !isLayerLocked(activeLayer)) {
                e.preventDefault();
                const clone = clipboardElement.cloneNode(true);
                if (clone.id) clone.id = nextId("paste");
                const td = parseTransformData(clone); td.tx += 20; td.ty += 20;
                applyTransformData(clone, td);
                activeLayer.appendChild(clone);
                clipboardElement = clone.cloneNode(true);
                selectElement(clone); saveHistory(); setStatus("Объект вставлен");
            }
        }
        else if (e.ctrlKey && key === "d") { e.preventDefault(); $("duplicate-btn")?.click(); }
        else if (e.ctrlKey && e.shiftKey && key === "g") { e.preventDefault(); $("ungroup-btn")?.click(); }
        else if (e.ctrlKey && key === "g") { e.preventDefault(); $("group-btn")?.click(); }
        else if (!e.ctrlKey && !e.metaKey && !e.altKey && toolHotkeys[key]) {
            document.querySelector(`.tool-button[data-tool="${toolHotkeys[key]}"]`)?.click();
        }
        else if (e.key === "Escape") {
            if (currentTool === "polyline" && drawingElement) { const el = drawingElement; drawingElement = null; polylinePoints = []; selectElement(el); saveHistory(); }
            else selectElement(null);
        }
    });

    // Инициализация
    updateFillModeUI();
    createLayer("Слой 1");
    updateCanvasViewport();
    window.SvgFilters?.init({
        ensureDefs,
        nextId,
        saveHistory,
        setStatus,
        getSelected: () => (selectedElement && !isLayerLocked(selectedElement) ? selectedElement : null),
    });
    saveHistory();
    setStatus("Редактор готов к работе");
});
