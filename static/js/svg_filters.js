/**
 * Модуль визуальных эффектов и SVG-фильтров (Участник №4, ПР №10).
 * Поддерживает: размытие, тень, внутреннее/внешнее свечение, рельеф,
 * инверсию цветов, неон, хром, дым и комбинирование фильтров в цепочки.
 */
(function () {
    const NS = "http://www.w3.org/2000/svg";

    const EFFECTS = [
        { id: "blur", label: "Размытие" },
        { id: "shadow", label: "Тень" },
        { id: "outer-glow", label: "Внешнее свечение" },
        { id: "inner-glow", label: "Внутреннее свечение" },
        { id: "emboss", label: "Рельеф" },
        { id: "invert", label: "Инверсия цветов" },
        { id: "neon", label: "Неон" },
        { id: "chrome", label: "Хром" },
        { id: "smoke", label: "Дым" },
    ];

    let ctx = null;

    function el(tag, attrs = {}) {
        const node = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) {
            node.setAttribute(k, String(v));
        }
        return node;
    }

    function appendEffectStep(filterEl, effectId, inputName, outputName, color, intensity) {
        const k = Math.max(0.2, Math.min(3, intensity || 1));

        switch (effectId) {
            case "blur": {
                filterEl.appendChild(
                    el("feGaussianBlur", {
                        in: inputName,
                        stdDeviation: (4 * k).toFixed(1),
                        result: outputName,
                    })
                );
                break;
            }
            case "shadow": {
                filterEl.appendChild(
                    el("feDropShadow", {
                        in: inputName,
                        dx: (4 * k).toFixed(1),
                        dy: (6 * k).toFixed(1),
                        stdDeviation: (4 * k).toFixed(1),
                        "flood-color": "#000000",
                        "flood-opacity": "0.65",
                        result: outputName,
                    })
                );
                break;
            }
            case "outer-glow": {
                const blur = `${outputName}-blur`;
                const flood = `${outputName}-flood`;
                const comp = `${outputName}-comp`;
                filterEl.appendChild(el("feGaussianBlur", { in: inputName, stdDeviation: (6 * k).toFixed(1), result: blur }));
                filterEl.appendChild(el("feFlood", { "flood-color": color, "flood-opacity": "0.9", result: flood }));
                filterEl.appendChild(el("feComposite", { in: flood, in2: blur, operator: "in", result: comp }));
                const merge = el("feMerge", { result: outputName });
                merge.appendChild(el("feMergeNode", { in: comp }));
                merge.appendChild(el("feMergeNode", { in: inputName }));
                filterEl.appendChild(merge);
                break;
            }
            case "inner-glow": {
                const flood = `${outputName}-flood`;
                const inv = `${outputName}-inv`;
                const blur = `${outputName}-blur`;
                const clip = `${outputName}-clip`;
                filterEl.appendChild(el("feFlood", { "flood-color": color, "flood-opacity": "0.95", result: flood }));
                filterEl.appendChild(el("feComposite", { in: flood, in2: inputName, operator: "out", result: inv }));
                filterEl.appendChild(el("feGaussianBlur", { in: inv, stdDeviation: (5 * k).toFixed(1), result: blur }));
                filterEl.appendChild(el("feComposite", { in: blur, in2: inputName, operator: "atop", result: clip }));
                const merge = el("feMerge", { result: outputName });
                merge.appendChild(el("feMergeNode", { in: inputName }));
                merge.appendChild(el("feMergeNode", { in: clip }));
                filterEl.appendChild(merge);
                break;
            }
            case "emboss": {
                const blur = `${outputName}-blur`;
                const spec = `${outputName}-spec`;
                const comp = `${outputName}-comp`;
                filterEl.appendChild(el("feGaussianBlur", { in: inputName, stdDeviation: "1.5", result: blur }));
                const light = el("feSpecularLighting", {
                    in: blur,
                    surfaceScale: (4 * k).toFixed(1),
                    specularConstant: "0.9",
                    specularExponent: "18",
                    "lighting-color": "#ffffff",
                    result: spec,
                });
                light.appendChild(el("feDistantLight", { azimuth: "225", elevation: "45" }));
                filterEl.appendChild(light);
                filterEl.appendChild(el("feComposite", { in: spec, in2: inputName, operator: "in", result: comp }));
                filterEl.appendChild(el("feBlend", { in: inputName, in2: comp, mode: "screen", result: outputName }));
                break;
            }
            case "invert": {
                const ct = el("feComponentTransfer", { in: inputName, result: outputName });
                ct.appendChild(el("feFuncR", { type: "table", tableValues: "1 0" }));
                ct.appendChild(el("feFuncG", { type: "table", tableValues: "1 0" }));
                ct.appendChild(el("feFuncB", { type: "table", tableValues: "1 0" }));
                filterEl.appendChild(ct);
                break;
            }
            case "neon": {
                const b1 = `${outputName}-b1`;
                const b2 = `${outputName}-b2`;
                const flood = `${outputName}-flood`;
                const g1 = `${outputName}-g1`;
                const g2 = `${outputName}-g2`;
                filterEl.appendChild(el("feGaussianBlur", { in: inputName, stdDeviation: (2.5 * k).toFixed(1), result: b1 }));
                filterEl.appendChild(el("feGaussianBlur", { in: inputName, stdDeviation: (8 * k).toFixed(1), result: b2 }));
                filterEl.appendChild(el("feFlood", { "flood-color": color, "flood-opacity": "1", result: flood }));
                filterEl.appendChild(el("feComposite", { in: flood, in2: b1, operator: "in", result: g1 }));
                filterEl.appendChild(el("feComposite", { in: flood, in2: b2, operator: "in", result: g2 }));
                const merge = el("feMerge", { result: outputName });
                merge.appendChild(el("feMergeNode", { in: g2 }));
                merge.appendChild(el("feMergeNode", { in: g1 }));
                merge.appendChild(el("feMergeNode", { in: inputName }));
                filterEl.appendChild(merge);
                break;
            }
            case "chrome": {
                const blur = `${outputName}-blur`;
                const spec = `${outputName}-spec`;
                const clip = `${outputName}-clip`;
                const gray = `${outputName}-gray`;
                filterEl.appendChild(
                    el("feColorMatrix", { in: inputName, type: "saturate", values: "0.15", result: gray })
                );
                filterEl.appendChild(el("feGaussianBlur", { in: inputName, stdDeviation: (2 * k).toFixed(1), result: blur }));
                const light = el("feSpecularLighting", {
                    in: blur,
                    surfaceScale: (6 * k).toFixed(1),
                    specularConstant: "1.4",
                    specularExponent: "28",
                    "lighting-color": "#e2e8f0",
                    result: spec,
                });
                light.appendChild(el("fePointLight", { x: "-120", y: "-160", z: "260" }));
                filterEl.appendChild(light);
                filterEl.appendChild(el("feComposite", { in: spec, in2: inputName, operator: "in", result: clip }));
                filterEl.appendChild(el("feBlend", { in: gray, in2: clip, mode: "screen", result: outputName }));
                break;
            }
            case "smoke": {
                const turb = `${outputName}-turb`;
                const disp = `${outputName}-disp`;
                filterEl.appendChild(
                    el("feTurbulence", {
                        type: "fractalNoise",
                        baseFrequency: "0.035",
                        numOctaves: "3",
                        seed: "7",
                        result: turb,
                    })
                );
                filterEl.appendChild(
                    el("feDisplacementMap", {
                        in: inputName,
                        in2: turb,
                        scale: (18 * k).toFixed(1),
                        xChannelSelector: "R",
                        yChannelSelector: "G",
                        result: disp,
                    })
                );
                filterEl.appendChild(
                    el("feGaussianBlur", {
                        in: disp,
                        stdDeviation: (2.2 * k).toFixed(1),
                        result: outputName,
                    })
                );
                break;
            }
            default: {
                filterEl.appendChild(el("feOffset", { in: inputName, dx: "0", dy: "0", result: outputName }));
            }
        }
    }

    function getElementChain(target) {
        if (!target) return [];
        const raw = target.getAttribute("data-effects") || "";
        return raw
            .split(",")
            .map((s) => s.trim())
            .filter((s) => EFFECTS.some((e) => e.id === s));
    }

    function applyFilterChain(target, chain, save = true) {
        if (!ctx || !target) return;
        const defs = ctx.ensureDefs();

        // Удаляем старый фильтр этого элемента, если он был
        const oldFilterAttr = target.getAttribute("filter") || "";
        const match = oldFilterAttr.match(/url\(#([^)]+)\)/);
        if (match) {
            const oldNode = defs.querySelector(`#${CSS.escape(match[1])}`);
            if (oldNode) oldNode.remove();
        }

        if (!chain.length) {
            target.removeAttribute("filter");
            target.removeAttribute("data-effects");
            renderChainList([]);
            if (save) ctx.saveHistory();
            ctx.setStatus("Фильтры сняты");
            return;
        }

        const color = document.getElementById("effect-color")?.value || "#38bdf8";
        const intensity = Number(document.getElementById("effect-intensity")?.value || 1);
        const filterId = ctx.nextId("flt");

        const filterEl = el("filter", {
            id: filterId,
            x: "-35%",
            y: "-35%",
            width: "170%",
            height: "170%",
            "color-interpolation-filters": "sRGB",
        });

        let prev = "SourceGraphic";
        chain.forEach((effectId, idx) => {
            const out = `step-${idx}`;
            appendEffectStep(filterEl, effectId, prev, out, color, intensity);
            prev = out;
        });

        defs.appendChild(filterEl);
        target.setAttribute("filter", `url(#${filterId})`);
        target.setAttribute("data-effects", chain.join(","));
        target.setAttribute("data-effect-color", color);
        target.setAttribute("data-effect-intensity", String(intensity));

        renderChainList(chain);
        if (save) ctx.saveHistory();
        ctx.setStatus(`Применены фильтры: ${chain.length}`);
    }

    function renderChainList(chain) {
        const list = document.getElementById("effects-chain-list");
        if (!list) return;
        list.innerHTML = "";
        if (!chain.length) {
            list.innerHTML = '<span class="effects-empty">Нет активных эффектов</span>';
            return;
        }
        chain.forEach((effectId, index) => {
            const meta = EFFECTS.find((e) => e.id === effectId);
            const chip = document.createElement("div");
            chip.className = "effect-chip";

            const name = document.createElement("span");
            name.textContent = `${index + 1}. ${meta ? meta.label : effectId}`;

            const rm = document.createElement("button");
            rm.type = "button";
            rm.title = "Убрать эффект из цепочки";
            rm.textContent = "✕";
            rm.addEventListener("click", () => {
                const target = ctx.getSelected();
                if (!target) return;
                const next = getElementChain(target).filter((_, i) => i !== index);
                applyFilterChain(target, next, true);
            });

            chip.append(name, rm);
            list.appendChild(chip);
        });
    }

    function syncUI(target) {
        if (!target) {
            renderChainList([]);
            return;
        }
        const savedColor = target.getAttribute("data-effect-color");
        const savedIntensity = target.getAttribute("data-effect-intensity");
        if (savedColor && document.getElementById("effect-color")) {
            document.getElementById("effect-color").value = savedColor;
        }
        if (savedIntensity && document.getElementById("effect-intensity")) {
            document.getElementById("effect-intensity").value = savedIntensity;
        }
        renderChainList(getElementChain(target));
    }

    function init(context) {
        ctx = context;

        document.getElementById("add-effect-btn")?.addEventListener("click", () => {
            const target = ctx.getSelected();
            if (!target) {
                ctx.setStatus("Сначала выберите объект на холсте");
                return;
            }
            const effectId = document.getElementById("effect-preset")?.value;
            if (!effectId) return;
            const chain = getElementChain(target);
            chain.push(effectId);
            applyFilterChain(target, chain, true);
        });

        document.getElementById("clear-effects-btn")?.addEventListener("click", () => {
            const target = ctx.getSelected();
            if (!target) return;
            applyFilterChain(target, [], true);
        });

        ["effect-color", "effect-intensity"].forEach((id) => {
            document.getElementById(id)?.addEventListener("change", () => {
                const target = ctx.getSelected();
                if (!target) return;
                const chain = getElementChain(target);
                if (chain.length) applyFilterChain(target, chain, true);
            });
        });

        renderChainList([]);
    }

    window.SvgFilters = { init, syncUI };
})();
