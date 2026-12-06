// --- Lógica del Chat bot (F-DC-124) ---
const modalChatbot = document.getElementById("modal-chatbot");
const contenedorMensajes = document.getElementById("mensajes-chatbot");

function agregarMensajeChat(autor, texto, leerEnVoz = true) {
    const esBot = autor === "Bot";
    const burbuja = document.createElement("div");
    burbuja.className = `mb-2 p-2 rounded ${esBot ? "bg-light border" : "bg-success text-white ms-4"}`;
    burbuja.innerHTML = `<div class="fw-bold small mb-1">${esBot ? "Asistente UTS" : "Tú"}</div><div>${texto}</div>`;
    contenedorMensajes.appendChild(burbuja);
    contenedorMensajes.scrollTop = contenedorMensajes.scrollHeight;
    if (esBot && leerEnVoz) {
        hablar(texto.replace(/<[^>]+>/g, " "));
    }
}

document.getElementById("btn-abrir-chatbot").addEventListener("click", () => {
    modalChatbot.classList.remove("d-none");
    if (contenedorMensajes.children.length === 0) {
        agregarMensajeChat(
            "Bot",
            "Hola, soy el asistente de UTS Accesible. Puedes pedirme ver <b>reportes</b>, trazar una <b>ruta a UTS</b> o tocar en el mapa tu destino."
        );
    }
});

document.getElementById("btn-cerrar-chatbot").addEventListener("click", () => {
    modalChatbot.classList.add("d-none");
});

async function responderChatBot(textoUsuario) {
    const limpia = textoUsuario.trim();
    if (!limpia) return;
    agregarMensajeChat("Tú", limpia, false);

    const q = limpia.toLowerCase();

    if (q.includes("reporte") || q.includes("peligro") || q.includes("barrera") || q.includes("hueco")) {
        if (!reportesActuales.length) {
            agregarMensajeChat("Bot", "Por ahora no hay reportes activos registrados en la Comuna 17.");
            return;
        }
        const altos = reportesActuales.filter((r) => r.severidad === "alta").length;
        const resumen = reportesActuales
            .slice(0, 4)
            .map((r) => `• ${r.tipo_barrera} (${r.severidad}): ${r.descripcion}`)
            .join("<br>");
        agregarMensajeChat(
            "Bot",
            `Hay <b>${reportesActuales.length}</b> reporte(s) activo(s) (${altos} de severidad alta):<br>${resumen}`
        );
        return;
    }

    if (q.includes("uts") || q.includes("ruta") || q.includes("ir")) {
        if (!puntoOrigen) {
            fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS");
        }
        puntoDestino = { lat: FALLBACK_UTS.lat + 0.0012, lng: FALLBACK_UTS.lng + 0.0010 };
        if (marcadorDestino) mapa.removeLayer(marcadorDestino);
        marcadorDestino = L.circleMarker([puntoDestino.lat, puntoDestino.lng], {
            radius: 8,
            color: "#0d6efd",
            fillColor: "#0d6efd",
            fillOpacity: 0.9
        }).addTo(mapa).bindPopup("Destino UTS");

        agregarMensajeChat("Bot", "Calculando ruta peatonal hacia el sector UTS...");
        await trazarRutaInteligente();
        return;
    }

    if (q.includes("reportar")) {
        abrirModalReporte();
        agregarMensajeChat("Bot", "Abrí el cuadro de reporte. Toca en el mapa para marcar el punto y guarda la barrera.");
        return;
    }

    agregarMensajeChat(
        "Bot",
        "Puedo mostrarte los <b>reportes</b> activos, trazar una <b>ruta a UTS</b> o abrir el formulario para <b>reportar</b> una barrera. También puedes tocar cualquier punto del mapa para enrutar."
    );
}

document.getElementById("form-chatbot").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("input-chatbot");
    const texto = input.value;
    input.value = "";
    await responderChatBot(texto);
});

document.querySelectorAll(".chip-chat").forEach((btn) => {
    btn.addEventListener("click", () => {
        modalChatbot.classList.remove("d-none");
        responderChatBot(btn.dataset.msg);
    });
});