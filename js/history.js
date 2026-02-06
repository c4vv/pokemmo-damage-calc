/* Pokemon side history bar (5 slots) for pokemmo-damage-calc
 * - Minimal invasive history addition to not interfere with shared_controls etc.
 * - Inserts a 5-cell table below each #p1/#p2 fieldset
 * - Stores snapshots on Select2 set-selector changes or on loading in from history.
 * - Lock per slot prevents overwrite
 * - Clicking a slot restores: select set via Select2/shared_controls, then applies fields.
 * - Ai generated than manually bug fixed.
 * - Gifs taken from  -> https://forums.pokemmo.com/index.php?/topic/74169-animated-battle-sprites202601/  
 */

(() => {
    const LOG = false;
    const log = (...a) => LOG && console.log("[HISTORY]", ...a);
    const warn = (...a) => console.warn("[HISTORY]", ...a);

    const MAX = 5;

    //Replace this with in-repo sprites
    const SPRITE_BASE = "./img/sprites/";
    const toId = (s) =>
        String(s || "")
            .toLowerCase()
            .replace(/[\u2019'`.]/g, "")
            .replace(/[^a-z0-9]+/g, "")
            .replace(/(^-|-$)/g, "");
    const spriteUrlFromName = (name) => (name ? `${SPRITE_BASE}${toId(name)}.gif` : "");

    // Visible placeholder for empty slots (tiny inline SVG)
    const EMPTY_IMG =
        "data:image/svg+xml;utf8," +
        encodeURIComponent(
            `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40' viewBox='0 0 40 40'>` +
            `<rect x='0' y='0' width='40' height='40' rx='6' ry='6' fill='rgba(255,255,255,0.06)'/>` +
            `<path d='M12 20h16' stroke='rgba(255,255,255,0.25)' stroke-width='2' stroke-linecap='round'/>` +
            `<path d='M20 12v16' stroke='rgba(255,255,255,0.25)' stroke-width='2' stroke-linecap='round'/>` +
            `</svg>`
        );

    const state = {
        p1: {
            slots: Array(MAX).fill(null),
            locks: Array(MAX).fill(false),
            lastSnap: null,
            lastSetId: "",
            restoreUntil: 0,
            pendingSwitch: null
        },
        p2: {
            slots: Array(MAX).fill(null),
            locks: Array(MAX).fill(false),
            lastSnap: null,
            lastSetId: "",
            restoreUntil: 0,
            pendingSwitch: null
        },
        restoring: false,
    };

    window.__pokeHistory = {state};

    const storageKey = (side) => `pokeHistory:${side}:v1`;
    const loadState = (side) => {
        try {
            const raw = localStorage.getItem(storageKey(side));
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.locks)) state[side].locks = parsed.locks.slice(0, MAX).map(Boolean);
            if (Array.isArray(parsed?.slots)) state[side].slots = parsed.slots.slice(0, MAX);
        } catch (e) {
            warn("loadState failed", side, e);
        }
    };
    const saveState = (side) => {
        try {
            localStorage.setItem(storageKey(side), JSON.stringify({
                locks: state[side].locks,
                slots: state[side].slots
            }));
        } catch (e) {
            warn("saveState failed", side, e);
        }
    };

    const cssEscapeAttr = (s) => String(s).replace(/\\/g, "\\\\").replace(/\"/g, "\\\"");

    function getRoot(side) {
        return document.getElementById(side);
    }

    function bindWrapToFieldsetWidth(fieldset, wrap) {
        // Match the fieldset width so it aligns with the UI above.
        const apply = () => {
            const w = Math.round(fieldset.getBoundingClientRect().width);
            wrap.style.width = w > 0 ? `${w}px` : "";
        };

        apply();

        try {
            const ro = new ResizeObserver(apply);
            ro.observe(fieldset);
            wrap.__ro = ro;
        } catch (_) {
            window.addEventListener("resize", apply);
        }
    }

    function getSetSelectorEl(root) {
        return root?.querySelector("input.set-selector, select.set-selector") || null;
    }

    function getSelect2ContainerForRoot(root) {
        const el = getSetSelectorEl(root);
        if (el?.id) {
            const c = document.getElementById(`s2id_${el.id}`);
            if (c) return c;
        }
        return root?.querySelector(".select2-container") || null;
    }

    function getChosenText(root) {
        const c = getSelect2ContainerForRoot(root);
        const t = c?.querySelector(".select2-chosen")?.textContent;
        return t ? String(t).trim() : "";
    }

    function getSelect2Data(root) {
        const el = getSetSelectorEl(root);
        if (!el) return null;
        try {
            const jq = window.$;
            if (jq && typeof jq(el).select2 === "function") return jq(el).select2("data");
        } catch (_) {
        }
        return null;
    }

    function getFullSetId(root) {
        // Prefer what the UI actually shows (Select2 chosen label). In this repo Select2 data can lag/stick.
        const chosen = getChosenText(root);
        if (chosen) return chosen;

        const d = getSelect2Data(root);
        const txt = d && (d.text || d.id);
        if (txt) return String(txt).trim();

        const el = getSetSelectorEl(root);
        return el ? String(el.value || "").trim() : "";
    }

    function setFullSetId(root, fullSetId) {
        const el = getSetSelectorEl(root);
        if (!el) return false;
        const id = String(fullSetId || "").trim();
        if (!id) return false;

        try {
            const jq = window.$;
            if (jq && typeof jq(el).select2 === "function") {
                jq(el).select2("data", {id, text: id});
                jq(el).trigger("change");
                try {
                    jq(el).select2("close");
                } catch (_) {
                }
                const c = getSelect2ContainerForRoot(root);
                const chosenEl = c?.querySelector(".select2-chosen");
                if (chosenEl) chosenEl.textContent = id;
                return true;
            }
            el.value = id;
            el.dispatchEvent(new Event("change", {bubbles: true}));
            return true;
        } catch (e) {
            warn("setFullSetId error", e);
            return false;
        }
    }


    function isSelect2Chrome(el) {
        if (!el || !(el instanceof HTMLElement)) return false;
        if (el.id && String(el.id).startsWith("s2id_")) return true;
        if (el.classList?.contains("select2-input")) return true;
        if (el.classList?.contains("select2-focusser")) return true;
        // Elements inside the select2 container (the visible UI), not the underlying select2-offscreen input/select
        if (el.closest?.(".select2-container")) return true;
        return false;
    }

    function makeLocator(root, el) {
        const tag = (el.tagName || "").toLowerCase();
        if (el.id) return {kind: "css", sel: `#${CSS.escape(el.id)}`};
        if (el.name) return {kind: "css", sel: `${tag}[name=\"${cssEscapeAttr(el.name)}\"]`};

        const clsPriority = [
            "level",
            "current-hp",
            "percent-hp",
            "base",
            "ivs",
            "evs",
            "dvs",
            "weight",
            "forme",
            "gender",
            "nature",
            "ability",
            "item",
            "status",
            "boost",
            "toxic-counter",
            "move-selector",
            "move-bp",
            "move-type",
            "move-cat",
            "move-crit",
            "move-z",
            "move-hits",
            "stat-drops",
            "metronome",
            "type1",
            "type2",
            "teraType",
            "teraToggle",
            "abilityToggle",
        ];
        const hit = clsPriority.find((c) => el.classList && el.classList.contains(c));
        if (!hit) return null;
        const sel = `.${hit}`;
        const all = Array.from(root.querySelectorAll(sel));
        const idx = all.indexOf(el);
        if (idx < 0) return null;
        return {kind: "nth", sel, idx};
    }

    function resolveLocator(root, locator) {
        if (!locator) return null;
        if (locator.kind === "css") return root.querySelector(locator.sel);
        if (locator.kind === "nth") {
            const all = Array.from(root.querySelectorAll(locator.sel));
            return all[locator.idx] || null;
        }
        return null;
    }

    // Fire user events manually as we don't want to interfere with shared_controls.js and we're setting data through here.
    function fireUserEvents(el, isTextLike) {
        const jq = window.$;
        if (isTextLike) {
            el.dispatchEvent(new Event("input", {bubbles: true}));
            if (jq) jq(el).trigger("input");
        }
        el.dispatchEvent(new Event("change", {bubbles: true}));
        if (jq) jq(el).trigger("change");
    }

    function extractPokemonName(chosenText) {
        const t = String(chosenText || "").trim();
        if (!t) return "";
        const idx = t.indexOf(" (");
        const base = idx >= 0 ? t.slice(0, idx) : t;
        return base.replace(/\s*\[[^\]]*\]\s*$/g, "").trim();
    }

    function flushActiveControl(root) {
        // If the user just changed a <select> (moves, etc.) and immediately clicks the set selector,
        // some browsers won't dispatch the 'change' until blur. Force it so captureSide sees the new value.
        const ae = document.activeElement;
        if (!ae || !(ae instanceof HTMLElement)) return;
        if (!root.contains(ae)) return;

        const tag = (ae.tagName || "").toLowerCase();
        if (tag === "select" || tag === "input" || tag === "textarea") {
            try {
                ae.dispatchEvent(new Event("change", {bubbles: true}));
            } catch (_) {
            }
            try {
                ae.dispatchEvent(new Event("input", {bubbles: true}));
            } catch (_) {
            }
            try {
                ae.blur();
            } catch (_) {
            }
        }
    }

    function captureSide(side) {
        const root = getRoot(side);
        if (!root) return null;

        const setEl = getSetSelectorEl(root);
        const fullSetId = getFullSetId(root);
        const chosen = getChosenText(root) || fullSetId;
        const name = extractPokemonName(chosen);

        const fields = [];
        const all = Array.from(root.querySelectorAll("input, select, textarea"));
        for (const el of all) {
            if (!el || el.disabled || el.readOnly) continue;
            if (el === setEl) continue;
            if (el.classList?.contains("set-selector")) continue;
            // Skip only Select2 chrome (keep real form/gender/etc selects)
            if (isSelect2Chrome(el)) continue;

            const locator = makeLocator(root, el);
            if (!locator) continue;

            const tag = (el.tagName || "").toLowerCase();
            const type = (el.getAttribute("type") || "").toLowerCase();
            let value;
            if (type === "checkbox" || type === "radio") value = !!el.checked;
            else value = el.value;

            fields.push({locator, tag, type, value});
        }

        const moves = Array.from(root.querySelectorAll("select.move-selector")).map((s) => s.value || "");

        log(`captureSide(${side}) chosen="${chosen}" fullSetId="${fullSetId}" fields=${fields.length}`);
        const snap = {
            side,
            fullSetId,
            chosenText: chosen,
            name,
            img: spriteUrlFromName(name),
            fields,
            moves,
            ts: Date.now()
        };
        // Log a compact view + raw (for debugging)
        logSnapshot(side, snap, "captured");
        return snap;
    }

    function logSnapshot(side, snap, label = "snapshot") {
        if (!LOG) return;
        if (!snap) {
            log(`${label}(${side}) = null`);
            return;
        }

        try {
            const bySel = {};
            for (const f of snap.fields || []) {
                const key = f.locator?.kind === "nth" ? `${f.locator.sel}[${f.locator.idx}]` : (f.locator?.sel || "?");
                bySel[key] = f.value;
            }

            const summary = {
                fullSetId: snap.fullSetId,
                chosenText: snap.chosenText,
                fieldsCount: (snap.fields || []).length,
                moves: snap.moves,
                // quick sanity checks
                evs: Array.from({length: 6}).map((_, i) => bySel[`.evs[${i}]`] ?? null),
                ivs: Array.from({length: 6}).map((_, i) => bySel[`.ivs[${i}]`] ?? null),
                base: Array.from({length: 6}).map((_, i) => bySel[`.base[${i}]`] ?? null),
                level: bySel[`.level[0]`] ?? bySel["input.level"] ?? null,
                nature: bySel["#natureL1"] ?? bySel["#natureR1"] ?? null,
                item: bySel["#itemL1"] ?? bySel["#itemR1"] ?? null,
                ability: bySel["#abilityL1"] ?? bySel["#abilityR1"] ?? null,
                status: bySel["#statusL1"] ?? bySel["#statusR1"] ?? null,
            };

            log(`${label}(${side})`, summary, snap);
        } catch (e) {
            warn(`logSnapshot(${side}) failed`, e);
            log(`${label}(${side}) raw`, snap);
        }
    }

    function insertHistory(side, snap) {
        const s = state[side];
        if (!snap?.fullSetId) return;

        // 1) If Pokémon already exists anywhere, UPDATE IN PLACE (no reordering)
        for (let i = 0; i < MAX; i++) {
            const existing = s.slots[i];
            if (existing?.fullSetId === snap.fullSetId) {
                s.slots[i] = snap;
                saveState(side);
                renderBar(side);
                log(`${side} insertHistory updated idx=${i}: "${snap.fullSetId}"`);
                return;
            }
        }

        // 2) First EMPTY unlocked slot
        for (let i = 0; i < MAX; i++) {
            if (s.locks[i]) continue;
            if (!s.slots[i]) {
                s.slots[i] = snap;
                saveState(side);
                renderBar(side);
                log(`${side} insertHistory inserted into empty idx=${i}: "${snap.fullSetId}"`);
                return;
            }
        }

        // 3) Otherwise overwrite the FIRST unlocked slot (leftmost)
        for (let i = 0; i < MAX; i++) {
            if (s.locks[i]) continue;
            s.slots[i] = snap;
            saveState(side);
            renderBar(side);
            log(`${side} insertHistory overwrote idx=${i}: "${snap.fullSetId}"`);
            return;
        }

        // All locked
        log(`${side} insertHistory skipped (all slots locked): "${snap.fullSetId}"`);
    }

    function waitForSetApplied(root, wantedId, cb, tries = 200) {
        const want = String(wantedId || "").trim();
        const tick = (n) => {
            const shown = getChosenText(root);
            const cur = getFullSetId(root);
            const baseFilled = Array.from(root.querySelectorAll("input.base")).some((b) => String(b.value || "").trim() !== "");

            // shared_controls populates options after the set is actually loaded; use that as a readiness signal.
            const abilityReady = root.querySelectorAll("select.ability option").length > 1;
            const itemReady = root.querySelectorAll("select.item option").length > 1;
            const moveReady = root.querySelectorAll("select.move-selector option").length > 1;
            const optionsReady = abilityReady || itemReady || moveReady;

            // Consider the set applied when the UI shows it (or our computed id matches) AND base stats are populated AND options are populated.
            const okId = (shown && shown === want) || (cur && cur === want);
            if (okId && baseFilled && optionsReady) return cb(true);

            if (n <= 0) {
                warn(`waitForSetApplied timeout want="${want}" shown="${shown}" cur="${cur}" baseFilled=${baseFilled} optionsReady=${optionsReady}`);
                return cb(false);
            }
            setTimeout(() => tick(n - 1), 25);
        };
        tick(tries);
    }

    function applySnapshot(side, snap) {
        const root = getRoot(side);
        if (!root || !snap) return;

        state.restoring = true;
        state[side].restoreUntil = Date.now() + 800;

        const ok = setFullSetId(root, snap.fullSetId);
        log(`applySnapshot(${side}) selecting setId="${snap.fullSetId}" (shown="${getChosenText(root)}")`);
        logSnapshot(side, snap, "applying");
        if (!ok) {
            warn(`applySnapshot(${side}) could not set setId="${snap.fullSetId}"`);
            state[side].restoreUntil = Date.now() + 800;
            setTimeout(() => {
                state.restoring = false;
            }, 250);
            return;
        }

        waitForSetApplied(root, snap.fullSetId, (ready) => {
            if (!ready) {
                warn(`applySnapshot(${side}) set not ready wanted="${snap.fullSetId}" got="${getFullSetId(root)}"`);
                state[side].restoreUntil = Date.now() + 800;
                setTimeout(() => {
                    state.restoring = false;
                }, 250);
                return;
            }

            const doRestore = () => {
                const isFormField = (f) => {
                    const loc = f?.locator;
                    if (!loc) return false;
                    return (loc.kind === "nth" && loc.sel === ".forme") || (loc.kind === "css" && String(loc.sel).includes("forme"));
                };

                const locatorKey = (loc) => {
                    if (!loc) return "";
                    if (loc.kind === "nth") return `${loc.sel}[${loc.idx}]`;
                    return String(loc.sel || "");
                };

                const isMoveSelectorField = (f) => {
                    const k = locatorKey(f?.locator);
                    return k.startsWith(".move-selector[");
                };

                const isMoveDerivedField = (f) => {
                    const k = locatorKey(f?.locator);
                    // These are owned/derived by shared_controls; do not drive them from history.
                    return k.startsWith(".move-type[") || k.startsWith(".move-cat[") || k.startsWith(".move-bp[");
                };

                const applyField = (f) => {
                    const el = resolveLocator(root, f.locator);
                    if (!el || el.disabled || el.readOnly) return;
                    // Skip only Select2 chrome
                    if (isSelect2Chrome(el)) return;
                    if (el.classList?.contains("set-selector")) return;
                    if (el === getSetSelectorEl(root)) return;

                    if (f.type === "checkbox" || f.type === "radio") {
                        el.checked = !!f.value;
                        fireUserEvents(el, false);
                        return;
                    }

                    el.value = String(f.value ?? "");
                    const tag = (el.tagName || "").toLowerCase();
                    const isTextLike = tag === "input" || tag === "textarea";
                    fireUserEvents(el, isTextLike);
                };

                const fields = Array.isArray(snap.fields) ? snap.fields : [];

                // A) Form first (only if explicitly set AND the current UI actually supports formes)
                const formFields = fields.filter(isFormField);
                let appliedForm = false;

                for (const f of formFields) {
                    const v = f?.value;
                    if (v === null || v === undefined) continue;
                    const sv = String(v).trim();
                    if (!sv) continue; // do NOT touch forme when empty/unset

                    // Skip if this side doesn't have a forme selector (or it has no real options)
                    const el = resolveLocator(root, f.locator);
                    if (!el) continue;
                    const tag = (el.tagName || "").toLowerCase();
                    if (tag === "select") {
                        const optCount = el.querySelectorAll("option").length;
                        if (optCount <= 1) continue; // no formes to pick from
                    }

                    applyField(f);
                    appliedForm = true;
                }

                if (appliedForm) flushActiveControl(root);

                // B) Everything except form + move selectors + move-derived (move-derived applied after moves)
                const baseFields = fields.filter((f) => !isFormField(f) && !isMoveSelectorField(f) && !isMoveDerivedField(f));
                for (const f of baseFields) applyField(f);

                // C1) Move selectors
                const moveSelFields = fields.filter(isMoveSelectorField);
                for (const f of moveSelFields) applyField(f);

                // Also apply the dedicated `snap.moves` array
                const moveSels = Array.from(root.querySelectorAll("select.move-selector"));
                for (let i = 0; i < moveSels.length; i++) {
                    moveSels[i].value = String(snap.moves?.[i] ?? moveSels[i].value ?? "");
                    fireUserEvents(moveSels[i], false);
                }

                // C2) Apply move-derived fields AFTER moves are selected (bp/type/cat)
                const moveDerivedFields = fields.filter(isMoveDerivedField);
                for (const f of moveDerivedFields) applyField(f);

            };

            // Restore now; forme will only be applied when explicitly set (non-empty).
            doRestore();

            log(`applySnapshot(${side}) applied "${snap.fullSetId}"`);
            // After restoring, align tracking to the restored Pokémon
            state[side].lastSetId = snap.fullSetId;
            state[side].lastSnap = captureSide(side);
            state[side].pendingSwitch = null;
            state[side].restoreUntil = Date.now() + 800;
            setTimeout(() => {
                state.restoring = false;
            }, 250);
        });
    }

    function ensureStyles() {
        let st = document.getElementById("poke-history-style");
        if (!st) {
            st = document.createElement("style");
            st.id = "poke-history-style";
            document.head.appendChild(st);
        }
        st.textContent = `
      .poke-history-wrap { margin-top: 10px; box-sizing: border-box; }
      .poke-history { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 6px; }
      .poke-history-cell { padding: 0; }

      .poke-history-btn {
        width: 100%;
        height: 56px;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 8px;
        position: relative;
        box-sizing: border-box;
        padding: 6px 44px 6px 6px; /* reserve space for lock on the right */
        overflow: hidden;
      }

      /* Fixed sprite box so layout never shifts */
      .poke-history-sprite {
        width: 40px;
        height: 40px;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 6px;
        overflow: hidden;
        flex: 0 0 40px;
      }
      
      .poke-history-btn.is-empty .poke-history-lock {
        visibility: hidden; /* NOT display:none */
        pointer-events: none;
      }
      
      .poke-history-sprite img {
        width: 100%;
        height: 100%;
        object-fit: contain; /* scale into the 40x40 box */
        display: block;
        image-rendering: pixelated;
      }
      .poke-history-btn.is-empty .poke-history-sprite img { opacity: 0.55; }

      /* Lock control: absolute so it never pushes content */
      .poke-history-lock {
        position: absolute;
        right: 0px;
        top: 50%;
        transform: translateY(-50%);
        width: 30px;
        height: 30px;
        display:flex;
        align-items:center;
        justify-content:center;
        border-radius: 8px;
        font-size: 18px;
        border: 2px solid rgba(255,255,255,0.25);
        margin: 0;
        padding: 0;
        cursor: pointer;
        user-select: none;
      }
      .poke-history-lock[data-locked="false"] { background: rgba(255,255,255,0.08); }
      .poke-history-lock[data-locked="true"]  { background: rgba(255, 60, 60, 0.22); border-color: rgba(255, 60, 60, 0.55); }

      /* Slot ring when locked */
      .poke-history-btn[data-locked="true"]::after {
        content: "";
        position: absolute;
        inset: -2px;
        border-radius: 10px;
        border: 2px solid rgba(255, 60, 60, 0.75);
        pointer-events: none;
      }
    `;
    }

    function createBar(side) {
        ensureStyles();

        const root = getRoot(side);
        if (!root) return null;

        const fieldset = root;
        const wrap = document.createElement("div");
        wrap.className = "poke-history-wrap";
        wrap.dataset.side = side;

        const table = document.createElement("table");
        table.className = "poke-history";
        table.id = `pokeHistory-${side}`;

        const tr = document.createElement("tr");

        for (let i = 0; i < MAX; i++) {
            const td = document.createElement("td");
            td.className = "poke-history-cell";

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn poke-history-btn";
            btn.dataset.side = side;
            btn.dataset.idx = String(i);

            const sprite = document.createElement("div");
            sprite.className = "poke-history-sprite";

            const img = document.createElement("img");
            img.alt = "";
            img.decoding = "async";
            img.loading = "lazy";
            img.src = "";
            img.addEventListener("error", () => {
                img.style.display = "none";
            });
            sprite.appendChild(img);

            const lock = document.createElement("span");
            lock.className = "poke-history-lock";
            lock.dataset.side = side;
            lock.dataset.idx = String(i);
            lock.dataset.locked = "false";
            lock.textContent = "🔓";

            lock.addEventListener("click", (e) => {
                e.stopPropagation();
                const s = state[side];
                s.locks[i] = !s.locks[i];
                saveState(side);
                renderBar(side);
            });

            btn.addEventListener("click", () => {
                const target = state[side].slots[i];
                if (!target) return;

                // Save the currently active Pokémon before switching to the history target
                try {
                    const root = getRoot(side);
                    if (root) {
                        flushActiveControl(root);
                        const cur = captureSide(side);
                        if (cur?.fullSetId && cur.fullSetId !== target.fullSetId) {
                            insertHistory(side, cur);
                        }
                    }
                } catch (_) {
                }

                applySnapshot(side, target);
            });

            btn.appendChild(sprite);
            btn.appendChild(lock);
            td.appendChild(btn);
            tr.appendChild(td);
        }

        table.appendChild(tr);
        wrap.appendChild(table);

        fieldset.insertAdjacentElement("afterend", wrap);
        bindWrapToFieldsetWidth(fieldset, wrap);

        log(`inserted history bar after ${side}`);
        return wrap;
    }

    function renderBar(side) {
        const wrap = document.querySelector(`.poke-history-wrap[data-side='${side}']`);
        if (!wrap) return;

        const s = state[side];
        const buttons = wrap.querySelectorAll(".poke-history-btn");

        buttons.forEach((btn) => {
            const idx = Number(btn.dataset.idx);
            const snap = s.slots[idx];
            const img = btn.querySelector(".poke-history-sprite img");
            const lock = btn.querySelector(".poke-history-lock");

            lock.dataset.locked = String(!!s.locks[idx]);
            lock.textContent = s.locks[idx] ? "🔒" : "🔑";
            btn.dataset.locked = String(!!s.locks[idx]);

            if (!snap) {
                btn.classList.add("is-empty");
                // Keep enabled so the lock button remains usable
                btn.disabled = false;
                if (img) {
                    img.style.display = "block";
                    img.src = EMPTY_IMG;
                }
                return;
            }

            btn.classList.remove("is-empty");
            btn.disabled = false;
            if (img) {
                img.style.display = "block";
                img.src = snap.img || "";
            }
        });
    }

    function wireSide(side) {
        const root = getRoot(side);
        if (!root) return;

        loadState(side);
        createBar(side);
        renderBar(side);

        state[side].lastSnap = captureSide(side);
        state[side].lastSetId = state[side].lastSnap?.fullSetId || getFullSetId(root) || "";

        // Keep lastSnap fresh as user edits fields
        const fieldListener = (e) => {
            const s = state[side];
            if (state.restoring || Date.now() < s.restoreUntil) return;

            const t = e.target;
            if (!t || !(t instanceof HTMLElement)) return;
            if (t === getSetSelectorEl(root)) return;
            if (t.classList?.contains("set-selector")) return;
            // Only skip Select2 chrome elements (not real inputs/selects inside the panel)
            if (isSelect2Chrome(t)) return;
            if (!(t.matches && t.matches("input,select,textarea"))) return;

            // always keep the outgoing snapshot current (includes moves)
            s.lastSnap = captureSide(side);
        };
        root.addEventListener("input", fieldListener, true);
        root.addEventListener("change", fieldListener, true);

        const setEl = getSetSelectorEl(root);
        if (!setEl) {
            warn(`${side}: no set-selector element found`);
            return;
        }

        const onSetChange = (reason) => {
            const s = state[side];
            if (state.restoring || Date.now() < s.restoreUntil) return;

            const newId = getFullSetId(root);
            const oldId = s.lastSetId;
            if (!newId || newId === oldId) return;

            // Prefer the snapshot captured right before switching
            if (s.pendingSwitch && s.pendingSwitch.fromId === oldId && s.pendingSwitch.toId === newId) {
                log(`${side} selection changed via ${reason}: "${oldId}" -> "${newId}" (pending snapshot)`);
                insertHistory(side, s.pendingSwitch.snap);
                s.pendingSwitch = null;
            } else {
                // fallback: store latest snapshot for oldId
                if (!s.lastSnap || s.lastSnap.fullSetId !== oldId) {
                    flushActiveControl(root);
                    s.lastSnap = captureSide(side);
                }
                if (s.lastSnap?.fullSetId) {
                    log(`${side} selection changed via ${reason}: "${oldId}" -> "${newId}" (fallback snapshot)`);
                    insertHistory(side, s.lastSnap);
                }
            }

            waitForSetApplied(root, newId, (ok) => {
                s.lastSetId = newId;
                if (ok) s.lastSnap = captureSide(side);
            });
        };

        // Native change
        setEl.addEventListener("change", () => onSetChange("native"), true);

        // jQuery/select2 events
        try {
            const jq = window.$;
            if (jq) {
                jq(setEl)
                    .off("select2-selecting.history select2-close.history select2-change.history")
                    .on("select2-selecting.history", (ev) => {
                        const s = state[side];
                        if (state.restoring || Date.now() < s.restoreUntil) return;

                        const fromId = s.lastSetId || getFullSetId(root);
                        const toId =
                            ev && ev.object && (ev.object.text || ev.object.id)
                                ? String(ev.object.text || ev.object.id).trim()
                                : "";

                        // FLUSH active control so we see latest edits before snapshot
                        flushActiveControl(root);
                        // capture RIGHT NOW (before shared_controls loads new set)
                        const snap = captureSide(side);
                        s.pendingSwitch = {fromId, toId, snap};
                        log(`${side} select2-selecting captured pending from="${fromId}" to="${toId}"`);
                    })
                    .on("select2-change.history", () => setTimeout(() => onSetChange("select2-change"), 0))
                    .on("select2-close.history", () => setTimeout(() => onSetChange("select2-close"), 0));
            }
        } catch (_) {
        }

        // Poll fallback
        let lastId = state[side].lastSetId || getFullSetId(root);
        setInterval(() => {
            const s = state[side];
            if (state.restoring || Date.now() < s.restoreUntil) return;
            const now = getFullSetId(root);
            if (now && now !== lastId) {
                lastId = now;
                onSetChange("poll");
            }
        }, 200);
    }


    function onLoad() {
        log("init history");
        wireSide("p1");
        wireSide("p2");
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onLoad);
    else onLoad();
})();