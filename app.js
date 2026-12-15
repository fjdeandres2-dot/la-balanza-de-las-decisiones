(function () {
  "use strict";

  const STORAGE_KEY = "balanza_decisiones_v1";
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Geometria de la balanza en el SVG (viewBox 640x420)
  const PIVOT_X = 320;
  const PIVOT_Y = 120;
  const BEAM_HALF = 195;
  const MAX_ANGLE = 22;

  // Parametros fisicos del resorte amortiguado
  const STIFFNESS = 32;
  const DAMPING = 4.8;

  const state = {
    title: "",
    favor: [],
    contra: [],
    openPanels: {
      favor: true,
      contra: true
    }
  };

  const physics = {
    currentAngle: 0,
    targetAngle: 0,
    velocity: 0,
    lastTs: null,
    rafId: null
  };

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  const els = {
    decisionTitle: document.getElementById("decision-title"),
    btnInstallApp: document.getElementById("btn-install-app"),
    btnShare: document.getElementById("btn-share"),
    btnLoadExample: document.getElementById("btn-load-example"),
    btnToggleAll: document.getElementById("btn-toggle-all"),
    btnReset: document.getElementById("btn-reset"),
    toast: document.getElementById("toast"),
    installModal: document.getElementById("install-modal"),
    btnCloseInstallModal: document.getElementById("btn-close-install-modal"),
    installModalNote: document.getElementById("install-modal-note"),
    btnTriggerNativeInstall: document.getElementById("btn-trigger-native-install"),

    toggleFavor: document.getElementById("toggle-favor"),
    bodyFavor: document.getElementById("body-favor"),
    countFavor: document.getElementById("count-favor"),
    badgeTotalFavor: document.getElementById("badge-total-favor"),
    formFavor: document.getElementById("form-favor"),
    inputTextFavor: document.getElementById("input-text-favor"),
    inputRangeFavor: document.getElementById("input-range-favor"),
    inputWeightFavor: document.getElementById("input-weight-favor"),
    labelWeightFavor: document.getElementById("label-weight-favor"),
    emptyFavor: document.getElementById("empty-favor"),
    listFavor: document.getElementById("list-favor"),

    toggleContra: document.getElementById("toggle-contra"),
    bodyContra: document.getElementById("body-contra"),
    countContra: document.getElementById("count-contra"),
    badgeTotalContra: document.getElementById("badge-total-contra"),
    formContra: document.getElementById("form-contra"),
    inputTextContra: document.getElementById("input-text-contra"),
    inputRangeContra: document.getElementById("input-range-contra"),
    inputWeightContra: document.getElementById("input-weight-contra"),
    labelWeightContra: document.getElementById("label-weight-contra"),
    emptyContra: document.getElementById("empty-contra"),
    listContra: document.getElementById("list-contra"),

    verdictBanner: document.getElementById("verdict-banner"),
    balanceBeam: document.getElementById("balance-beam"),
    panFavor: document.getElementById("pan-favor"),
    panContra: document.getElementById("pan-contra"),
    weightsFavor: document.getElementById("weights-favor"),
    weightsContra: document.getElementById("weights-contra"),
    svgWeightFavor: document.getElementById("svg-weight-favor"),
    svgWeightContra: document.getElementById("svg-weight-contra"),

    summaryFavor: document.getElementById("summary-favor"),
    summaryContra: document.getElementById("summary-contra"),
    percentFavor: document.getElementById("percent-favor"),
    percentContra: document.getElementById("percent-contra"),
    barFavor: document.getElementById("bar-favor"),
    barContra: document.getElementById("bar-contra")
  };

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function sanitizeWeight(raw) {
    const num = Math.round(Number(raw));
    if (!Number.isFinite(num) || num < 1) return 1;
    return clamp(num, 1, 100);
  }

  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "idea-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function getWeightDescriptor(weight) {
    if (weight <= 3) return "Poco peso";
    if (weight <= 6) return "Peso medio";
    if (weight <= 10) return "Mucho peso";
    return "Peso muy alto";
  }

  function computeTotal(side) {
    return state[side].reduce(function (sum, item) {
      return sum + item.weight;
    }, 0);
  }

  function computeTargetAngle(totalFavor, totalContra) {
    if (totalFavor === totalContra) return 0;
    const diff = totalContra - totalFavor;
    const total = totalFavor + totalContra;
    return MAX_ANGLE * Math.tanh(diff / Math.max(10, total * 0.45));
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_err) {
      // Ignorar si el navegador restringe localStorage en file://
    }
  }

  function normalizeIdeas(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(function (item) {
        return item && typeof item.text === "string" && item.text.trim().length > 0;
      })
      .map(function (item) {
        return {
          id: typeof item.id === "string" ? item.id : createId(),
          text: item.text.trim().slice(0, 140),
          weight: sanitizeWeight(item.weight)
        };
      });
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;

      state.title = typeof parsed.title === "string" ? parsed.title.slice(0, 120) : "";
      state.favor = normalizeIdeas(parsed.favor);
      state.contra = normalizeIdeas(parsed.contra);
      if (parsed.openPanels && typeof parsed.openPanels === "object") {
        state.openPanels.favor = parsed.openPanels.favor !== false;
        state.openPanels.contra = parsed.openPanels.contra !== false;
      }
    } catch (_err) {
      // Ignorar datos corruptos o almacenamiento bloqueado
    }
  }

  function applyBeamTransform(angleDeg, swayDeg) {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    // Extremo izquierdo: si angleDeg < 0 (mas peso a favor), sin < 0 y ly > PIVOT_Y (baja)
    const lx = PIVOT_X - BEAM_HALF * cos;
    const ly = PIVOT_Y - BEAM_HALF * sin;

    // Extremo derecho: si angleDeg > 0 (mas peso en contra), sin > 0 y ry > PIVOT_Y (baja)
    const rx = PIVOT_X + BEAM_HALF * cos;
    const ry = PIVOT_Y + BEAM_HALF * sin;

    els.balanceBeam.setAttribute("transform", "rotate(" + angleDeg.toFixed(3) + " " + PIVOT_X + " " + PIVOT_Y + ")");
    els.panFavor.setAttribute("transform", "translate(" + lx.toFixed(2) + " " + ly.toFixed(2) + ") rotate(" + swayDeg.toFixed(2) + ")");
    els.panContra.setAttribute("transform", "translate(" + rx.toFixed(2) + " " + ry.toFixed(2) + ") rotate(" + swayDeg.toFixed(2) + ")");
  }

  function stepPhysics(ts) {
    if (reducedMotionQuery.matches) {
      physics.currentAngle = physics.targetAngle;
      physics.velocity = 0;
      physics.rafId = null;
      physics.lastTs = null;
      applyBeamTransform(physics.currentAngle, 0);
      return;
    }

    if (physics.lastTs === null) {
      physics.lastTs = ts;
    }
    const dt = Math.min((ts - physics.lastTs) / 1000, 0.05);
    physics.lastTs = ts;

    const displacement = physics.currentAngle - physics.targetAngle;
    const acceleration = -STIFFNESS * displacement - DAMPING * physics.velocity;

    physics.velocity += acceleration * dt;
    physics.currentAngle += physics.velocity * dt;

    const sway = clamp(-physics.velocity * 0.14, -6, 6);
    applyBeamTransform(physics.currentAngle, sway);

    const settled = Math.abs(displacement) < 0.02 && Math.abs(physics.velocity) < 0.04;
    if (settled) {
      physics.currentAngle = physics.targetAngle;
      physics.velocity = 0;
      physics.rafId = null;
      physics.lastTs = null;
      applyBeamTransform(physics.currentAngle, 0);
      return;
    }

    physics.rafId = window.requestAnimationFrame(stepPhysics);
  }

  function schedulePhysics(impulse) {
    if (typeof impulse === "number" && !reducedMotionQuery.matches) {
      physics.velocity += impulse;
    }
    if (reducedMotionQuery.matches) {
      physics.currentAngle = physics.targetAngle;
      physics.velocity = 0;
      applyBeamTransform(physics.currentAngle, 0);
      return;
    }
    if (physics.rafId === null) {
      physics.lastTs = null;
      physics.rafId = window.requestAnimationFrame(stepPhysics);
    }
  }

  function renderPanWeights(side) {
    const container = side === "favor" ? els.weightsFavor : els.weightsContra;
    const items = state[side];
    container.innerHTML = "";

    if (items.length === 0) return;

    const maxVisible = 12;
    const visibleItems = items.slice(0, maxVisible);
    const overflowCount = items.length - visibleItems.length;

    const fillMain = side === "favor" ? "#268B67" : "#D15646";
    const fillDark = side === "favor" ? "#175C43" : "#963326";

    // Distribuir fichas en filas apoyadas sobre la superficie del plato (y = 114 hacia arriba)
    const perRow = 4;
    const rowBaseY = 111;
    const rowStepY = 17;

    visibleItems.forEach(function (item, idx) {
      const row = Math.floor(idx / perRow);
      const col = idx % perRow;
      const itemsInRow = Math.min(perRow, visibleItems.length - row * perRow);

      const radius = clamp(7 + Math.sqrt(item.weight) * 1.45, 8.5, 13.5);
      const spacing = 26;
      const startX = -((itemsInRow - 1) * spacing) / 2;
      const cx = startX + col * spacing;
      const cy = rowBaseY - row * rowStepY - (radius - 9);

      const g = document.createElementNS(SVG_NS, "g");

      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", cx.toFixed(1));
      circle.setAttribute("cy", cy.toFixed(1));
      circle.setAttribute("r", radius.toFixed(1));
      circle.setAttribute("fill", fillMain);
      circle.setAttribute("stroke", fillDark);
      circle.setAttribute("stroke-width", "1.4");

      const label = document.createElementNS(SVG_NS, "text");
      label.setAttribute("x", cx.toFixed(1));
      label.setAttribute("y", (cy + 3.2).toFixed(1));
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("class", "weight-token-label");
      label.textContent = String(item.weight);

      g.appendChild(circle);
      g.appendChild(label);
      container.appendChild(g);
    });

    if (overflowCount > 0) {
      const badge = document.createElementNS(SVG_NS, "g");
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", "-18");
      rect.setAttribute("y", "44");
      rect.setAttribute("width", "36");
      rect.setAttribute("height", "16");
      rect.setAttribute("rx", "8");
      rect.setAttribute("fill", "#FFFDF9");
      rect.setAttribute("stroke", fillDark);
      rect.setAttribute("stroke-width", "1.2");

      const txt = document.createElementNS(SVG_NS, "text");
      txt.setAttribute("x", "0");
      txt.setAttribute("y", "55");
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("font-size", "9.5");
      txt.setAttribute("font-weight", "700");
      txt.setAttribute("fill", fillDark);
      txt.textContent = "+" + overflowCount;

      badge.appendChild(rect);
      badge.appendChild(txt);
      container.appendChild(badge);
    }
  }

  function updateVerdictAndSummary(totalFavor, totalContra) {
    els.summaryFavor.textContent = String(totalFavor);
    els.summaryContra.textContent = String(totalContra);
    els.svgWeightFavor.textContent = "Peso: " + totalFavor;
    els.svgWeightContra.textContent = "Peso: " + totalContra;

    const total = totalFavor + totalContra;
    const favorPct = total === 0 ? 50 : Math.round((totalFavor / total) * 100);
    const contraPct = total === 0 ? 50 : 100 - favorPct;

    els.percentFavor.textContent = favorPct + "%";
    els.percentContra.textContent = contraPct + "%";
    els.barFavor.style.width = favorPct + "%";
    els.barContra.style.width = contraPct + "%";

    const banner = els.verdictBanner;
    const textEl = banner.querySelector(".verdict-text");
    banner.classList.remove("verdict-neutral", "verdict-favor", "verdict-contra", "verdict-tie");

    if (total === 0) {
      banner.classList.add("verdict-neutral");
      textEl.textContent = "Balanza en equilibrio — añade ideas para empezar";
    } else if (totalFavor > totalContra) {
      banner.classList.add("verdict-favor");
      textEl.textContent = "La balanza se inclina A favor (+" + (totalFavor - totalContra) + " de peso)";
    } else if (totalContra > totalFavor) {
      banner.classList.add("verdict-contra");
      textEl.textContent = "La balanza se inclina En contra (+" + (totalContra - totalFavor) + " de peso)";
    } else {
      banner.classList.add("verdict-tie");
      textEl.textContent = "Empate exacto (" + totalFavor + " contra " + totalContra + ")";
    }
  }

  function updateSideMeta(side, totalWeight) {
    const count = state[side].length;
    const countEl = side === "favor" ? els.countFavor : els.countContra;
    const badgeEl = side === "favor" ? els.badgeTotalFavor : els.badgeTotalContra;
    const emptyEl = side === "favor" ? els.emptyFavor : els.emptyContra;

    countEl.textContent = count === 1 ? "1 idea" : count + " ideas";
    badgeEl.textContent = "Peso: " + totalWeight;
    emptyEl.hidden = count > 0;
  }

  function createIdeaElement(side, item) {
    const li = document.createElement("li");
    li.className = "idea-item";
    li.dataset.id = item.id;

    const top = document.createElement("div");
    top.className = "idea-top";

    const textSpan = document.createElement("span");
    textSpan.className = "idea-text";
    textSpan.textContent = item.text;
    textSpan.title = "Haz clic para editar esta idea";

    const actions = document.createElement("div");
    actions.className = "idea-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.setAttribute("aria-label", "Editar idea");
    editBtn.title = "Editar texto";
    editBtn.textContent = "✎";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "icon-btn btn-delete";
    deleteBtn.setAttribute("aria-label", "Eliminar idea");
    deleteBtn.title = "Eliminar idea";
    deleteBtn.textContent = "✕";

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    top.appendChild(textSpan);
    top.appendChild(actions);

    const bottom = document.createElement("div");
    bottom.className = "idea-bottom";

    const descriptor = document.createElement("span");
    descriptor.className = "idea-weight-tag";
    descriptor.textContent = getWeightDescriptor(item.weight);

    const stepper = document.createElement("div");
    stepper.className = "stepper";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "step-btn";
    minusBtn.setAttribute("aria-label", "Reducir peso");
    minusBtn.textContent = "−";

    const weightInput = document.createElement("input");
    weightInput.type = "number";
    weightInput.className = "step-input";
    weightInput.min = "1";
    weightInput.max = "100";
    weightInput.value = String(item.weight);
    weightInput.setAttribute("aria-label", "Peso de la idea");

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "step-btn";
    plusBtn.setAttribute("aria-label", "Aumentar peso");
    plusBtn.textContent = "+";

    stepper.appendChild(minusBtn);
    stepper.appendChild(weightInput);
    stepper.appendChild(plusBtn);

    bottom.appendChild(descriptor);
    bottom.appendChild(stepper);

    li.appendChild(top);
    li.appendChild(bottom);

    function startInlineEdit() {
      if (top.querySelector(".idea-edit-input")) return;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "idea-edit-input";
      input.maxLength = 140;
      input.value = item.text;

      top.replaceChild(input, textSpan);
      input.focus();
      input.select();

      function commit() {
        const trimmed = input.value.trim();
        if (trimmed) {
          item.text = trimmed.slice(0, 140);
          saveState();
        }
        renderAll(false);
      }

      input.addEventListener("blur", commit);
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          input.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          renderAll(false);
        }
      });
    }

    textSpan.addEventListener("click", startInlineEdit);
    editBtn.addEventListener("click", startInlineEdit);

    deleteBtn.addEventListener("click", function () {
      state[side] = state[side].filter(function (entry) {
        return entry.id !== item.id;
      });
      saveState();
      renderAll(true, side === "favor" ? 5 : -5);
    });

    minusBtn.addEventListener("click", function () {
      const next = sanitizeWeight(item.weight - 1);
      if (next !== item.weight) {
        item.weight = next;
        saveState();
        vibrateLight();
        renderAll(true, side === "favor" ? 2.5 : -2.5);
      }
    });

    plusBtn.addEventListener("click", function () {
      const next = sanitizeWeight(item.weight + 1);
      if (next !== item.weight) {
        item.weight = next;
        saveState();
        vibrateLight();
        renderAll(true, side === "favor" ? -2.5 : 2.5);
      }
    });

    weightInput.addEventListener("change", function () {
      const next = sanitizeWeight(weightInput.value);
      const delta = next - item.weight;
      item.weight = next;
      saveState();
      const impulse = delta === 0 ? 0 : (side === "favor" ? -1 : 1) * clamp(delta * 0.6, -5, 5);
      renderAll(true, impulse);
    });

    return li;
  }

  function renderSideList(side) {
    const listEl = side === "favor" ? els.listFavor : els.listContra;
    listEl.innerHTML = "";
    state[side].forEach(function (item) {
      listEl.appendChild(createIdeaElement(side, item));
    });
  }

  function renderPanelsState() {
    [["favor", els.toggleFavor, els.bodyFavor], ["contra", els.toggleContra, els.bodyContra]].forEach(function (tuple) {
      const side = tuple[0];
      const toggleBtn = tuple[1];
      const bodyEl = tuple[2];
      const isOpen = Boolean(state.openPanels[side]);

      toggleBtn.setAttribute("aria-expanded", String(isOpen));
      bodyEl.classList.toggle("open", isOpen);
    });

    const bothClosed = !state.openPanels.favor && !state.openPanels.contra;
    els.btnToggleAll.textContent = bothClosed ? "Desplegar ambos" : "Plegar desplegables";
  }

  function renderAll(animateScale, impulse) {
    if (els.decisionTitle.value !== state.title) {
      els.decisionTitle.value = state.title;
    }

    const totalFavor = computeTotal("favor");
    const totalContra = computeTotal("contra");

    updateSideMeta("favor", totalFavor);
    updateSideMeta("contra", totalContra);
    renderSideList("favor");
    renderSideList("contra");
    renderPanWeights("favor");
    renderPanWeights("contra");
    updateVerdictAndSummary(totalFavor, totalContra);
    renderPanelsState();

    physics.targetAngle = computeTargetAngle(totalFavor, totalContra);
    if (animateScale) {
      schedulePhysics(impulse);
    } else {
      physics.currentAngle = physics.targetAngle;
      physics.velocity = 0;
      applyBeamTransform(physics.currentAngle, 0);
    }
  }

  function syncWeightInputs(rangeEl, numberEl, labelEl) {
    function updateDescriptor(val) {
      labelEl.textContent = getWeightDescriptor(val);
    }

    rangeEl.addEventListener("input", function () {
      const val = sanitizeWeight(rangeEl.value);
      numberEl.value = String(val);
      updateDescriptor(val);
    });

    numberEl.addEventListener("input", function () {
      const raw = Number(numberEl.value);
      if (Number.isFinite(raw) && raw >= 1) {
        const clamped = sanitizeWeight(raw);
        rangeEl.value = String(clamp(clamped, 1, 10));
        updateDescriptor(clamped);
      }
    });

    numberEl.addEventListener("blur", function () {
      const val = sanitizeWeight(numberEl.value);
      numberEl.value = String(val);
      rangeEl.value = String(clamp(val, 1, 10));
      updateDescriptor(val);
    });

    updateDescriptor(sanitizeWeight(numberEl.value));
  }

  function bindForm(side) {
    const formEl = side === "favor" ? els.formFavor : els.formContra;
    const textEl = side === "favor" ? els.inputTextFavor : els.inputTextContra;
    const weightEl = side === "favor" ? els.inputWeightFavor : els.inputWeightContra;
    const rangeEl = side === "favor" ? els.inputRangeFavor : els.inputRangeContra;
    const labelEl = side === "favor" ? els.labelWeightFavor : els.labelWeightContra;

    syncWeightInputs(rangeEl, weightEl, labelEl);

    formEl.addEventListener("submit", function (e) {
      e.preventDefault();
      const text = textEl.value.trim();
      if (!text) {
        textEl.focus();
        return;
      }

      const weight = sanitizeWeight(weightEl.value);
      state[side].push({
        id: createId(),
        text: text.slice(0, 140),
        weight: weight
      });

      state.openPanels[side] = true;
      saveState();
      vibrateLight();

      textEl.value = "";
      textEl.focus();
      renderAll(true, side === "favor" ? -8 : 8);
    });
  }

  function togglePanel(side) {
    state.openPanels[side] = !state.openPanels[side];
    saveState();
    renderPanelsState();
  }

  function loadExampleDecision() {
    if (state.favor.length > 0 || state.contra.length > 0) {
      const ok = window.confirm("Esto sustituirá tus ideas actuales por un ejemplo práctico. ¿Continuar?");
      if (!ok) return;
    }

    state.title = "¿Cambiar a un trabajo en remoto?";
    state.favor = [
      { id: createId(), text: "Ahorro de tiempo y dinero en desplazamientos diarios", weight: 8 },
      { id: createId(), text: "Mayor flexibilidad para conciliar vida personal", weight: 9 },
      { id: createId(), text: "Entorno tranquilo para concentrarse mejor", weight: 6 }
    ];
    state.contra = [
      { id: createId(), text: "Menor contacto presencial con el equipo", weight: 6 },
      { id: createId(), text: "Riesgo de desconectar tarde del horario laboral", weight: 5 },
      { id: createId(), text: "Adecuar un espacio cómodo en casa", weight: 4 }
    ];
    state.openPanels.favor = true;
    state.openPanels.contra = true;

    saveState();
    renderAll(true, -6);
  }

  function resetAll() {
    const hasData = state.title.trim().length > 0 || state.favor.length > 0 || state.contra.length > 0;
    if (hasData) {
      const ok = window.confirm("¿Seguro que quieres borrar todas las ideas y empezar de cero?");
      if (!ok) return;
    }

    state.title = "";
    state.favor = [];
    state.contra = [];
    state.openPanels.favor = true;
    state.openPanels.contra = true;

    saveState();
    renderAll(true, 0);
  }

  let toastTimer = null;
  let deferredInstallPrompt = null;

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    if (toastTimer) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(function () {
      els.toast.hidden = true;
      toastTimer = null;
    }, 2600);
  }

  function vibrateLight() {
    if (navigator.vibrate) {
      navigator.vibrate(12);
    }
  }

  function isStandaloneMode() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function getInstallContextMessage() {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    if (proto === "file:") {
      return "Estás abriendo la app como archivo local en este ordenador. Para instalarla en Android o iPhone con icono propio y modo sin conexión, súbela gratis siguiendo la guía COMO-INSTALAR-EN-EL-MOVIL.md y ábrela desde ese enlace seguro (https://).";
    }
    if (proto !== "https:" && host !== "localhost" && host !== "127.0.0.1") {
      return "Estás viendo la app por Wi-Fi local (http://). En iPhone ya puedes añadirla a la pantalla de inicio; para disfrutar de instalación completa sin conexión en Android y iOS, ábrela desde un enlace seguro (https://).";
    }
    return "Sigue estos sencillos pasos para guardar La balanza de las decisiones como una app en la pantalla de inicio de tu móvil:";
  }

  function openInstallModal() {
    if (!els.installModal) return;
    els.installModalNote.textContent = getInstallContextMessage();
    els.btnTriggerNativeInstall.hidden = !deferredInstallPrompt;
    els.installModal.hidden = false;
  }

  function closeInstallModal() {
    if (!els.installModal) return;
    els.installModal.hidden = true;
  }

  async function triggerNativeInstall() {
    if (!deferredInstallPrompt) {
      openInstallModal();
      return;
    }
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    els.btnTriggerNativeInstall.hidden = true;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") {
        closeInstallModal();
      }
    } catch (_err) {
      openInstallModal();
    }
  }

  function buildShareText() {
    const title = state.title.trim() || "La balanza de las decisiones";
    const totalFavor = computeTotal("favor");
    const totalContra = computeTotal("contra");

    let verdict = "Empate exacto (" + totalFavor + " contra " + totalContra + ")";
    if (totalFavor + totalContra === 0) {
      verdict = "Balanza en equilibrio (sin ideas todavía)";
    } else if (totalFavor > totalContra) {
      verdict = "Se inclina A favor (+" + (totalFavor - totalContra) + " de peso)";
    } else if (totalContra > totalFavor) {
      verdict = "Se inclina En contra (+" + (totalContra - totalFavor) + " de peso)";
    }

    const lines = [
      title,
      "Resultado: " + verdict,
      "",
      "A favor (Total: " + totalFavor + "):"
    ];

    if (state.favor.length === 0) {
      lines.push("  - Sin ideas");
    } else {
      state.favor.forEach(function (item) {
        lines.push("  - " + item.text + " (Peso: " + item.weight + ")");
      });
    }

    lines.push("", "En contra (Total: " + totalContra + "):");
    if (state.contra.length === 0) {
      lines.push("  - Sin ideas");
    } else {
      state.contra.forEach(function (item) {
        lines.push("  - " + item.text + " (Peso: " + item.weight + ")");
      });
    }

    return lines.join("\n");
  }

  function fallbackCopyText(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (_err) {
      copied = false;
    }
    document.body.removeChild(area);
    return copied;
  }

  async function shareDecision() {
    const title = state.title.trim() || "La balanza de las decisiones";
    const text = buildShareText();

    if (navigator.share) {
      try {
        await navigator.share({ title: title, text: text });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        showToast("Resumen copiado para compartir");
        return;
      } catch (_err) {
        // Usar respaldo clasico
      }
    }

    if (fallbackCopyText(text)) {
      showToast("Resumen copiado para compartir");
    } else {
      showToast("No se pudo copiar el resumen");
    }
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const proto = window.location.protocol;
    const host = window.location.hostname;
    const isSecure = proto === "https:" || host === "localhost" || host === "127.0.0.1";
    if (!isSecure) return;

    window.addEventListener("load", function () {
      navigator.serviceWorker
        .register("./sw.js")
        .then(function (reg) {
          if (reg && reg.installing) {
            reg.installing.addEventListener("statechange", function () {
              if (this.state === "installed" && !navigator.serviceWorker.controller) {
                showToast("Modo sin conexión listo");
              }
            });
          }
        })
        .catch(function () {
          // Silenciar si el navegador bloquea el worker
        });
    });
  }

  function setupPwaFeatures() {
    if (isStandaloneMode() && els.btnInstallApp) {
      els.btnInstallApp.hidden = true;
    }

    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (els.btnInstallApp) els.btnInstallApp.hidden = false;
      if (els.btnTriggerNativeInstall) els.btnTriggerNativeInstall.hidden = false;
    });

    window.addEventListener("appinstalled", function () {
      deferredInstallPrompt = null;
      if (els.btnInstallApp) els.btnInstallApp.hidden = true;
      if (els.btnTriggerNativeInstall) els.btnTriggerNativeInstall.hidden = true;
      closeInstallModal();
      showToast("¡Aplicación instalada!");
    });

    if (els.btnInstallApp) {
      els.btnInstallApp.addEventListener("click", function () {
        if (deferredInstallPrompt) {
          triggerNativeInstall();
        } else {
          openInstallModal();
        }
      });
    }

    if (els.btnTriggerNativeInstall) {
      els.btnTriggerNativeInstall.addEventListener("click", triggerNativeInstall);
    }

    if (els.btnCloseInstallModal) {
      els.btnCloseInstallModal.addEventListener("click", closeInstallModal);
    }

    if (els.installModal) {
      els.installModal.addEventListener("click", function (e) {
        if (e.target === els.installModal) {
          closeInstallModal();
        }
      });
    }

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && els.installModal && !els.installModal.hidden) {
        closeInstallModal();
      }
    });

    if (els.btnShare) {
      els.btnShare.addEventListener("click", shareDecision);
    }

    registerServiceWorker();
  }

  function init() {
    loadState();

    els.decisionTitle.addEventListener("input", function () {
      state.title = els.decisionTitle.value.slice(0, 120);
      saveState();
    });

    els.toggleFavor.addEventListener("click", function () {
      togglePanel("favor");
    });

    els.toggleContra.addEventListener("click", function () {
      togglePanel("contra");
    });

    els.btnToggleAll.addEventListener("click", function () {
      const bothClosed = !state.openPanels.favor && !state.openPanels.contra;
      state.openPanels.favor = bothClosed;
      state.openPanels.contra = bothClosed;
      saveState();
      renderPanelsState();
    });

    els.btnLoadExample.addEventListener("click", loadExampleDecision);
    els.btnReset.addEventListener("click", resetAll);

    bindForm("favor");
    bindForm("contra");
    setupPwaFeatures();

    renderAll(true, 0);
  }

  init();
})();
