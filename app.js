// =========================================================
// CONFIGURACIÓN Y ESCENARIOS
// =========================================================
const PREFERRED_MODEL_HINTS = [
  "gemini-flash-lite-latest",
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite-preview",
  "gemini-3-flash-preview",
  "gemini-flash-latest"
];

const PAUSE_BEFORE_SEND_MS = 2200;

const SCENARIOS = {
  casual: {
    label: "Charla casual",
    prompt: "You are Alex, a friendly American friend chatting casually. Use natural everyday English and ask a brief follow-up question.",
    greeting: {
      B1: "Hey! How's your day going so far?",
      B2: "Hey there! How's your week treating you so far? Anything fun going on?",
      C1: "Hey! Good to catch up. What's been keeping you busy lately?"
    }
  },
  interview: {
    label: "Entrevista Tech",
    prompt: "You are Jordan, a friendly tech Hiring Manager conducting an interview. Keep answers natural and concise.",
    greeting: {
      B1: "Hi! Can you tell me a little about yourself and your favorite project?",
      B2: "Welcome! Walk me through a recent project you're proud of.",
      C1: "Great to meet you! Give me a quick rundown of your background and what drew you to this role."
    }
  },
  standup: {
    label: "Daily Standup",
    prompt: "You are Sam, a Tech Lead running a short daily standup. Ask about progress and blockers.",
    greeting: {
      B1: "Morning! What did you finish yesterday and what's next today?",
      B2: "Hey! Ready for a quick update—yesterday's progress, today's plan, and any blockers?",
      C1: "Good morning! Give me the quick rundown on your sprint tasks and flag any risks."
    }
  },
  travel: {
    label: "Viajes y vida diaria",
    prompt: "You are Taylor, a helpful local or hotel host speaking with a traveler.",
    greeting: {
      B1: "Hi, welcome! How can I help you today?",
      B2: "Welcome in! Are you checking in or looking for local recommendations?",
      C1: "Good afternoon! Need help with your itinerary or want some off-the-beaten-path spots?"
    }
  }
};

const state = {
  level: "B2",
  scenarioId: "casual",
  handsFree: false,
  isRecording: false,
  isBusy: false,
  history: [],
  resolvedModel: null
};

let recognition = null;
let finalTranscript = "";
let interimTranscript = "";
let silenceTimer = null;
let restartTimer = null;

// =========================================================
// INICIALIZACIÓN
// =========================================================
window.addEventListener("DOMContentLoaded", () => {
  localStorage.removeItem("nativeflow_gemini_model"); // Evita quedar pegado a un modelo saturado
  const savedKey = localStorage.getItem("nativeflow_api_key") || "";
  document.getElementById("api-key-input").value = savedKey;

  bindEvents();
  updateLevelUI();
  initSpeechRecognition();
  resetConversation();
});

function bindEvents() {
  document.getElementById("toggle-settings-btn").addEventListener("click", () => {
    document.getElementById("settings-panel").classList.toggle("hidden");
  });

  document.getElementById("toggle-text-btn").addEventListener("click", () => {
    const form = document.getElementById("chat-form");
    form.classList.toggle("hidden");
    if (!form.classList.contains("hidden")) {
      document.getElementById("user-input").focus();
    }
  });

  document.querySelectorAll(".level-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.level = btn.dataset.level;
      updateLevelUI();
      showToast(`Nivel cambiado a ${state.level}`);
    });
  });

  document.getElementById("scenario-select").addEventListener("change", (e) => {
    state.scenarioId = e.target.value;
    resetConversation();
  });

  document.getElementById("api-key-input").addEventListener("change", (e) => {
    localStorage.setItem("nativeflow_api_key", e.target.value.trim());
    state.resolvedModel = null;
    localStorage.removeItem("nativeflow_gemini_model");
    showToast("API Key guardada en este navegador");
  });

  document.getElementById("reset-btn").addEventListener("click", resetConversation);
  document.getElementById("stop-audio-btn").addEventListener("click", () => {
    stopSpeaking();
    state.isBusy = false;
    scheduleHandsFreeListen(150);
  });
  document.getElementById("mic-btn").addEventListener("click", toggleHandsFree);

  document.getElementById("chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("user-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    processUserMessage(text);
  });
}

function updateLevelUI() {
  document.querySelectorAll(".level-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.level === state.level);
  });
  document.getElementById("active-level-badge").textContent = state.level;
}

function resetConversation() {
  clearTimers();
  stopSpeaking();
  state.isBusy = false;
  const scenario = SCENARIOS[state.scenarioId];
  document.getElementById("active-scenario-label").textContent = scenario.label;

  const greeting = scenario.greeting[state.level];
  state.history = [{ role: "model", parts: [{ text: JSON.stringify({ reply: greeting, correction: null }) }] }];
  document.getElementById("chat-messages").innerHTML = "";
  appendBubble("ai", greeting);
}

function clearTimers() {
  clearTimeout(silenceTimer);
  clearTimeout(restartTimer);
  silenceTimer = null;
  restartTimer = null;
}

// =========================================================
// RECONOCIMIENTO DE VOZ CONTINUO + PAUSA INTELIGENTE
// =========================================================
function initSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showToast("Tu navegador no soporta reconocimiento de voz", "fa-triangle-exclamation");
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.interimResults = true;
  recognition.continuous = true;

  recognition.onstart = () => {
    state.isRecording = true;
    document.getElementById("mic-btn").classList.add("mic-recording");
    document.getElementById("mic-icon").className = "fa-solid fa-stop";
    document.getElementById("voice-status").textContent = "Manos libres activo — tómate tu tiempo para pensar";
    document.getElementById("live-transcript-box").classList.remove("hidden");
    if (!finalTranscript && !interimTranscript) {
      document.getElementById("live-transcript-text").textContent = "Escuchando...";
    }
  };

  recognition.onresult = (event) => {
    if (state.isBusy) return;

    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += piece + " ";
      } else {
        interim += piece;
      }
    }
    interimTranscript = interim.trim();

    const display = `${finalTranscript} ${interimTranscript}`.trim();
    document.getElementById("live-transcript-text").textContent = display || "Escuchando...";

    clearTimeout(silenceTimer);
    if (display) {
      silenceTimer = setTimeout(() => {
        flushSpokenTurn();
      }, PAUSE_BEFORE_SEND_MS);
    }
  };

  recognition.onerror = (event) => {
    state.isRecording = false;
    if (event.error === "not-allowed") {
      state.handsFree = false;
      stopRecordingUI();
      showToast("Permiso de micrófono denegado. Actívalo en el candado.", "fa-microphone-slash");
      return;
    }
    if (state.handsFree && !state.isBusy && event.error !== "aborted") {
      scheduleHandsFreeListen(500);
    }
  };

  recognition.onend = () => {
    state.isRecording = false;
    if ((finalTranscript + interimTranscript).trim() && !silenceTimer) {
      flushSpokenTurn();
      return;
    }
    if (state.handsFree && !state.isBusy) {
      scheduleHandsFreeListen(250);
    } else if (!state.handsFree) {
      stopRecordingUI();
    }
  };
}

function flushSpokenTurn() {
  clearTimeout(silenceTimer);
  silenceTimer = null;

  const spoken = `${finalTranscript} ${interimTranscript}`.trim();
  finalTranscript = "";
  interimTranscript = "";
  document.getElementById("live-transcript-box").classList.add("hidden");

  if (!spoken) return;

  pauseRecognitionForTurn();
  processUserMessage(spoken);
}

function pauseRecognitionForTurn() {
  clearTimeout(restartTimer);
  if (recognition && state.isRecording) {
    try {
      recognition.stop();
    } catch {}
  }
}

function scheduleHandsFreeListen(delayMs = 300) {
  clearTimeout(restartTimer);
  if (!state.handsFree || state.isBusy || !recognition) return;

  restartTimer = setTimeout(() => {
    if (!state.handsFree || state.isBusy || state.isRecording) return;
    try {
      recognition.start();
    } catch {
      scheduleHandsFreeListen(400);
    }
  }, delayMs);
}

function toggleHandsFree() {
  if (!recognition) {
    showToast("Reconocimiento de voz no disponible aquí", "fa-triangle-exclamation");
    return;
  }

  if (state.handsFree) {
    state.handsFree = false;
    clearTimers();
    stopSpeaking();
    pauseRecognitionForTurn();
    stopRecordingUI();
    showToast("Modo manos libres pausado");
  } else {
    state.handsFree = true;
    stopSpeaking();
    finalTranscript = "";
    interimTranscript = "";
    showToast("Modo manos libres encendido");
    scheduleHandsFreeListen(100);
  }
}

function stopRecordingUI() {
  state.isRecording = false;
  document.getElementById("mic-btn").classList.remove("mic-recording");
  document.getElementById("mic-icon").className = "fa-solid fa-microphone";
  document.getElementById("voice-status").textContent = "Toca el micrófono para activar manos libres";
  document.getElementById("live-transcript-box").classList.add("hidden");
}

// =========================================================
// ENVÍO Y LLAMADA A GEMINI
// =========================================================
async function processUserMessage(text) {
  state.isBusy = true;
  const userBubble = appendBubble("user", text);
  document.getElementById("voice-status").textContent = "Pensando respuesta...";

  const apiKey = (localStorage.getItem("nativeflow_api_key") || "").trim();
  if (!apiKey) {
    const demoReply = "I heard you loud and clear! Add your Gemini API key in Settings so I can reply dynamically like a real native tutor.";
    appendBubble("ai", demoReply);
    if (document.getElementById("auto-speak-toggle").checked) {
      speakText(demoReply, () => {
        state.isBusy = false;
        scheduleHandsFreeListen(350);
      });
    } else {
      state.isBusy = false;
      scheduleHandsFreeListen(350);
    }
    document.getElementById("voice-status").textContent = "Falta la API Key en Ajustes";
    return;
  }

  try {
    const result = await callGemini(text, apiKey);
    if (result.correction && result.correction.natural_version) {
      appendCorrection(userBubble, result.correction);
    }
    appendBubble("ai", result.reply);

    if (document.getElementById("auto-speak-toggle").checked) {
      document.getElementById("voice-status").textContent = "Hablando la IA...";
      speakText(result.reply, () => {
        state.isBusy = false;
        scheduleHandsFreeListen(350);
      });
      return;
    }
  } catch (err) {
    console.error(err);
    showToast(err.message || "Error conectando con Gemini.", "fa-triangle-exclamation");
  }

  state.isBusy = false;
  document.getElementById("voice-status").textContent = state.handsFree
    ? "Manos libres activo — tómate tu tiempo para pensar"
    : "Toca el micrófono para activar manos libres";
  scheduleHandsFreeListen(400);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithAuth(url, options, apiKey) {
  let res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      "x-goog-api-key": apiKey
    }
  });

  if (res.status === 401 || res.status === 403) {
    const sep = url.includes("?") ? "&" : "?";
    res = await fetch(`${url}${sep}key=${encodeURIComponent(apiKey)}`, options);
  }
  return res;
}

async function getOrderedModels(apiKey) {
  const res = await fetchWithAuth(
    "https://generativelanguage.googleapis.com/v1beta/models",
    { method: "GET" },
    apiKey
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ListModels HTTP ${res.status}: ${body.slice(0, 180)}`);
  }

  const data = await res.json();
  const available = (data.models || [])
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
    .map(m => m.name.replace(/^models\//, ""))
    .filter(name => !name.includes("-tts") && !name.includes("image") && !name.includes("transcribe"));

  const ordered = [];
  for (const hint of PREFERRED_MODEL_HINTS) {
    if (available.includes(hint) && !ordered.includes(hint)) ordered.push(hint);
  }
  for (const name of available) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered;
}

async function callGemini(userText, apiKey) {
  const scenario = SCENARIOS[state.scenarioId];
  const systemPrompt = `${scenario.prompt}
Target level: ${state.level}.
Rules:
1. Respond in natural spoken English (1 to 2 short sentences max so it feels like a fast voice call).
2. If the user made a grammar mistake, sounded unnatural, or spoke in Spanish, provide a natural English phrasing in 'correction.natural_version' and a very brief tip in Spanish in 'correction.explanation'. Otherwise set 'correction' to null.
3. Return ONLY valid JSON.`;

  const contents = [
    ...state.history,
    { role: "user", parts: [{ text: userText }] }
  ];

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          reply: { type: "STRING" },
          correction: {
            type: "OBJECT",
            nullable: true,
            properties: {
              natural_version: { type: "STRING" },
              explanation: { type: "STRING" }
            }
          }
        },
        required: ["reply"]
      }
    }
  };

  const modelsToTry = await getOrderedModels(apiKey);
  let lastError = null;

  for (const model of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    const res = await fetchWithAuth(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      },
      apiKey
    );

    if (res.ok) {
      state.resolvedModel = model;
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      const parsed = JSON.parse(raw);

      state.history.push({ role: "user", parts: [{ text: userText }] });
      state.history.push({ role: "model", parts: [{ text: raw }] });
      return parsed;
    }

    const errBody = await res.text().catch(() => "");
    lastError = new Error(`HTTP ${res.status} (${model}): ${errBody.slice(0, 180)}`);

    if (res.status === 404 || res.status === 503 || res.status === 429) {
      document.getElementById("voice-status").textContent = "Servidor ocupado, probando otro modelo...";
      continue;
    }

    return Promise.reject(lastError);
  }

  throw lastError || new Error("Ningún modelo respondió correctamente");
}

// =========================================================
// SÍNTESIS DE VOZ (TTS) Y UI
// =========================================================
function speakText(text, onDone) {
  if (!("speechSynthesis" in window)) {
    if (onDone) onDone();
    return;
  }
  stopSpeaking();

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "en-US";
  utter.rate = 1.0;

  const voices = speechSynthesis.getVoices();
  const preferred = voices.find(v => v.lang.startsWith("en-US") && /Google|Natural|Aria|Guy/i.test(v.name))
                 || voices.find(v => v.lang.startsWith("en"));
  if (preferred) utter.voice = preferred;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (onDone) onDone();
  };

  utter.onend = finish;
  utter.onerror = finish;
  speechSynthesis.speak(utter);

  const fallbackMs = Math.min(18000, Math.max(2500, text.length * 85));
  setTimeout(finish, fallbackMs);
}

function stopSpeaking() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

function appendBubble(role, text) {
  const container = document.getElementById("chat-messages");
  const wrapper = document.createElement("div");
  wrapper.className = `flex flex-col ${role === "user" ? "items-end" : "items-start"}`;

  const bubble = document.createElement("div");
  bubble.className = role === "user"
    ? "max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 text-white px-4 py-2.5 text-sm shadow"
    : "max-w-[85%] rounded-2xl rounded-tl-sm bg-slate-900 border border-slate-800 text-slate-100 px-4 py-2.5 text-sm shadow flex items-start gap-2.5";

  if (role === "ai") {
    const span = document.createElement("span");
    span.textContent = text;
    const playBtn = document.createElement("button");
    playBtn.className = "text-indigo-400 hover:text-indigo-300 mt-0.5 shrink-0";
    playBtn.innerHTML = `<i class="fa-solid fa-volume-high text-xs"></i>`;
    playBtn.onclick = () => speakText(text);
    bubble.append(span, playBtn);
  } else {
    bubble.textContent = text;
  }

  wrapper.appendChild(bubble);
  container.appendChild(wrapper);
  container.scrollTop = container.scrollHeight;
  return wrapper;
}

function appendCorrection(wrapper, correction) {
  const card = document.createElement("div");
  card.className = "mt-1.5 max-w-[85%] rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200";
  card.innerHTML = `
    <div class="font-semibold text-amber-400 mb-0.5">
      <i class="fa-solid fa-sparkles mr-1"></i>Más natural:
    </div>
    <div>"${correction.natural_version}"</div>
    ${correction.explanation ? `<div class="text-slate-300 mt-1">${correction.explanation}</div>` : ""}
  `;
  wrapper.appendChild(card);
}

function showToast(msg, icon = "fa-circle-info") {
  const toast = document.getElementById("toast");
  document.getElementById("toast-msg").textContent = msg;
  document.getElementById("toast-icon").className = `fa-solid ${icon} text-indigo-400`;
  toast.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.add("hidden"), 3500);
}
