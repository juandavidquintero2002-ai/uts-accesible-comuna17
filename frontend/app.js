const API_URL = (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://127.0.0.1:8000"
    : "https://uts-accesible-api.onrender.com";

// Respaldo sector UTS / Comuna 17 si el GPS tarda o no está disponible en PC
const FALLBACK_UTS = { lat: 7.1065, lng: -73.1215 };

const mapa = L.map("mapa").setView([FALLBACK_UTS.lat, FALLBACK_UTS.lng], 16);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
}).addTo(mapa);

let marcadorTemporal = null;
let marcadorOrigen = null;
let marcadorDestino = null;
let lineaRuta = null;
let puntoOrigen = null;
let puntoDestino = null;
let reportesActuales = [];
let vozActiva = true;
let barreraEnConsulta = null;

const capaReportes = L.layerGroup().addTo(mapa);

function hablar(mensaje) {
    if (!vozActiva || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(mensaje);
    utterance.lang = "es-CO";
    utterance.rate = 1.0;
    window.speechSynthesis.speak(utterance);
}

document.getElementById("btn-toggle-voz").addEventListener("click", (e) => {
    vozActiva = !vozActiva;
    e.target.textContent = vozActiva ? "Voz IA: ON" : "Voz IA: OFF";
    if (vozActiva) hablar("Voz activada.");
    else if ("speechSynthesis" in window) window.speechSynthesis.cancel();
});

// Abrir / cerrar cajita de reporte solo al pulsar el botón
const modalReporte = document.getElementById("modal-reporte");

function abrirModalReporte(lat = null, lng = null) {
    modalReporte.classList.remove("d-none");
    if (lat !== null && lng !== null) {
        document.getElementById("latitud").value = Number(lat).toFixed(6);
        document.getElementById("longitud").value = Number(lng).toFixed(6);
    } else if (puntoOrigen) {
        document.getElementById("latitud").value = puntoOrigen.lat.toFixed(6);
        document.getElementById("longitud").value = puntoOrigen.lng.toFixed(6);
    }
}

function cerrarModalReporte() {
    modalReporte.classList.add("d-none");
}

document.getElementById("btn-abrir-reporte").addEventListener("click", () => {
    abrirModalReporte();
});

document.getElementById("btn-cerrar-reporte").addEventListener("click", cerrarModalReporte);

document.getElementById("btn-usar-ubicacion-reporte").addEventListener("click", () => {
    const base = puntoOrigen || FALLBACK_UTS;
    document.getElementById("latitud").value = base.lat.toFixed(6);
    document.getElementById("longitud").value = base.lng.toFixed(6);
});

function fijarOrigen(lat, lng, etiqueta) {
    puntoOrigen = { lat: Number(lat), lng: Number(lng) };
    if (marcadorOrigen) mapa.removeLayer(marcadorOrigen);

    marcadorOrigen = L.circleMarker([puntoOrigen.lat, puntoOrigen.lng], {
        radius: 8,
        color: "#198754",
        fillColor: "#198754",
        fillOpacity: 0.9
    }).addTo(mapa).bindPopup(`Origen: ${etiqueta}`);

    document.getElementById("estado-origen").textContent = `Origen: ${etiqueta}`;
    document.getElementById("banner-ruta").classList.remove("d-none");
}

function obtenerUbicacionGPS(centrarMapa = false) {
    const estadoOrigen = document.getElementById("estado-origen");
    estadoOrigen.textContent = "Origen: Buscando GPS...";
    document.getElementById("banner-ruta").classList.remove("d-none");

    if (!navigator.geolocation) {
        fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS (sin GPS)");
        return;
    }

    let resuelto = false;
    const temporizador = setTimeout(() => {
        if (!resuelto) {
            resuelto = true;
            fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS");
        }
    }, 3500);

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            if (resuelto) return;
            resuelto = true;
            clearTimeout(temporizador);
            const { latitude, longitude } = pos.coords;
            fijarOrigen(latitude, longitude, "Mi ubicación");
            if (centrarMapa) {
                mapa.setView([latitude, longitude], 17);
            }
            if (puntoDestino) {
                trazarRutaInteligente();
            }
        },
        () => {
            if (resuelto) return;
            resuelto = true;
            clearTimeout(temporizador);
            fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS");
        },
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 3000 }
    );
}

document.getElementById("btn-refrescar-gps").addEventListener("click", () => {
    obtenerUbicacionGPS(true);
});

function distanciaMetros(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (v) => (v * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buscarBarrerasCercanas(coordenadasRuta, umbralMetros = 35) {
    const cercanas = [];
    reportesActuales.forEach((rep) => {
        let minDist = Infinity;
        for (let i = 0; i < coordenadasRuta.length; i++) {
            const [lat, lng] = coordenadasRuta[i];
            const d = distanciaMetros(lat, lng, rep.latitud, rep.longitud);
            if (d < minDist) minDist = d;
        }
        if (minDist <= umbralMetros) {
            cercanas.push({ ...rep, distancia: Math.round(minDist) });
        }
    });
    return cercanas;
}

function preguntarSiEstaEnfrente(barrera) {
    barreraEnConsulta = barrera;
    const tarjeta = document.getElementById("tarjeta-pregunta");
    const texto = document.getElementById("texto-pregunta");

    const preguntasPorTipo = {
        hueco: "¿El hueco se encuentra justo enfrente tuyo en el andén o vía?",
        anden_danado: "¿El andén dañado está justo enfrente tuyo bloqueando el paso?",
        sin_rampa: "¿La ausencia de rampa está justo enfrente tuyo en el cruce o andén?",
        obstaculo: "¿El obstáculo está justo enfrente tuyo en el camino?",
        pendiente_alta: "¿La pendiente pronunciada está justo enfrente tuyo?"
    };

    texto.textContent = preguntasPorTipo[barrera.tipo_barrera] || "¿Esta barrera se encuentra justo enfrente tuyo?";
    tarjeta.classList.remove("d-none");
    hablar(texto.textContent);
}

document.getElementById("btn-cerrar-pregunta").addEventListener("click", () => {
    barreraEnConsulta = null;
    document.getElementById("tarjeta-pregunta").classList.add("d-none");
});

document.getElementById("btn-confirmar-cuidado").addEventListener("click", () => {
    document.getElementById("tarjeta-pregunta").classList.add("d-none");
    hablar("Entendido, avanza con precaución por el sector.");
});

document.getElementById("btn-confirmar-enfrente").addEventListener("click", async () => {
    document.getElementById("tarjeta-pregunta").classList.add("d-none");
    if (!barreraEnConsulta) return;
    barreraEnConsulta.confirmadoEnfrente = true;
    hablar("Confirmado frente a ti. Buscando ruta alternativa de menor riesgo.");
    await trazarRutaInteligente(barreraEnConsulta);
});

async function consultarOSRM(origen, destino, waypoint = null) {
    const coords = waypoint
        ? `${origen.lng},${origen.lat};${waypoint.lng},${waypoint.lat};${destino.lng},${destino.lat}`
        : `${origen.lng},${origen.lat};${destino.lng},${destino.lat}`;

    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coords}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    const data = await res.json();
    if (!data.routes || data.routes.length === 0) return null;
    return data.routes[0];
}

function calcularDesvioCercano(origen, destino, barrera) {
    // Desplazamiento lateral aproximado (~55m) perpendicular al vector origen->destino
    const dx = destino.lng - origen.lng;
    const dy = destino.lat - origen.lat;
    const len = Math.hypot(dx, dy) || 1;
    const perpLat = (-dx / len) * 0.0005;
    const perpLng = (dy / len) * 0.0005;

    const candA = { lat: barrera.latitud + perpLat, lng: barrera.longitud + perpLng };
    const candB = { lat: barrera.latitud - perpLat, lng: barrera.longitud - perpLng };

    const distA = distanciaMetros(origen.lat, origen.lng, candA.lat, candA.lng);
    const distB = distanciaMetros(origen.lat, origen.lng, candB.lat, candB.lng);
    return distA <= distB ? candA : candB;
}

async function trazarRutaInteligente(barreraAEvitar = null) {
    if (!puntoOrigen || !puntoDestino) return;

    const banner = document.getElementById("banner-ruta");
    const infoBox = document.getElementById("info-ruta");
    banner.classList.remove("d-none");
    infoBox.className = "small mt-1 alert alert-secondary p-2 mb-0";
    infoBox.textContent = "Calculando ruta peatonal...";

    let ruta = await consultarOSRM(puntoOrigen, puntoDestino);
    if (!ruta) {
        infoBox.className = "small mt-1 alert alert-danger p-2 mb-0";
        infoBox.textContent = "No se encontró ruta peatonal hacia ese punto.";
        hablar("No se encontró una ruta peatonal disponible.");
        return;
    }

    let coordsLatLng = ruta.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    let barrerasCercanas = buscarBarrerasCercanas(coordsLatLng, 35);

    const barreraCritica = barreraAEvitar || barrerasCercanas.find(
        (b) => b.severidad === "alta" || b.confirmadoEnfrente
    );

    let seDesvio = false;
    if (barreraCritica) {
        const waypoint = calcularDesvioCercano(puntoOrigen, puntoDestino, barreraCritica);
        const rutaAlterna = await consultarOSRM(puntoOrigen, puntoDestino, waypoint);
        if (rutaAlterna) {
            const coordsAlternas = rutaAlterna.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            const barrerasAlternas = buscarBarrerasCercanas(coordsAlternas, 30);
            const sigueCritica = barrerasAlternas.some(
                (b) => (b.latitud === barreraCritica.latitud && b.longitud === barreraCritica.longitud) && b.distancia < 25
            );
            if (!sigueCritica) {
                ruta = rutaAlterna;
                coordsLatLng = coordsAlternas;
                barrerasCercanas = barrerasAlternas;
                seDesvio = true;
            }
        }
    }

    if (lineaRuta) mapa.removeLayer(lineaRuta);

    const hayAlta = barrerasCercanas.some((b) => b.severidad === "alta" || b.confirmadoEnfrente);
    const zonaSaturada = barrerasCercanas.length >= 3;

    lineaRuta = L.polyline(coordsLatLng, {
        color: hayAlta ? "#dc3545" : (zonaSaturada || barrerasCercanas.length > 0 ? "#fd7e14" : "#198754"),
        weight: 6,
        opacity: 0.88
    }).addTo(mapa);

    mapa.fitBounds(lineaRuta.getBounds(), { padding: [35, 35] });

    const km = (ruta.distance / 1000).toFixed(2);
    const min = Math.max(1, Math.round(ruta.duration / 60));

    let msgVoz = `Ruta calculada: ${km} kilómetros, unos ${min} minutos a pie.`;
    if (seDesvio) {
        msgVoz += " Se ajustó la ruta para evitar una barrera de alto riesgo.";
    }
    if (zonaSaturada) {
        msgVoz += ` Precaución: hay ${barrerasCercanas.length} reportes en este sector, avanza con cuidado.`;
    } else if (barrerasCercanas.length > 0) {
        const primera = barrerasCercanas[0];
        msgVoz += ` Atención: ${primera.tipo_barrera} de severidad ${primera.severidad} a unos ${primera.distancia} metros.`;
    } else if (!seDesvio) {
        msgVoz += " Trayecto sin barreras reportadas cerca.";
    }

    hablar(msgVoz);

    if (zonaSaturada) {
        infoBox.className = "small mt-1 alert alert-danger p-2 mb-0";
        infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min)<br><strong>Zona saturada (${barrerasCercanas.length} reportes):</strong> avanza con mucho cuidado.`;
    } else if (barrerasCercanas.length > 0 || seDesvio) {
        infoBox.className = "small mt-1 alert alert-warning p-2 mb-0";
        const extraDesvio = seDesvio ? "<em>Ruta ajustada por riesgo.</em><br>" : "";
        const detalle = barrerasCercanas.map((b) => `• ${b.tipo_barrera} (${b.severidad}, ~${b.distancia}m)`).join("<br>");
        infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min)<br>${extraDesvio}${detalle}`;
    } else {
        infoBox.className = "small mt-1 alert alert-success p-2 mb-0";
        infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min)<br>Sin barreras reportadas cerca.`;
    }

    // Si hay una barrera muy próxima al origen (< 25m), lanzar pregunta inteligente
    const cercanaAlOrigen = barrerasCercanas.find((b) => b.distancia <= 25);
    if (cercanaAlOrigen) {
        preguntarSiEstaEnfrente(cercanaAlOrigen);
    }
}

mapa.on("click", (e) => {
    const { lat, lng } = e.latlng;

    // Si la cajita de reporte está abierta, tomar coordenadas para el reporte
    if (!modalReporte.classList.contains("d-none")) {
        document.getElementById("latitud").value = lat.toFixed(6);
        document.getElementById("longitud").value = lng.toFixed(6);
        if (marcadorTemporal) mapa.removeLayer(marcadorTemporal);
        marcadorTemporal = L.circleMarker([lat, lng], { radius: 8, color: "#dc3545" })
            .addTo(mapa)
            .bindPopup("Punto para reporte")
            .openPopup();
        return;
    }

    // Enrutamiento directo al tocar o hacer clic en el mapa
    if (!puntoOrigen) {
        fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS");
    }

    puntoDestino = { lat, lng };
    if (marcadorDestino) mapa.removeLayer(marcadorDestino);
    marcadorDestino = L.circleMarker([lat, lng], {
        radius: 8,
        color: "#0d6efd",
        fillColor: "#0d6efd",
        fillOpacity: 0.9
    }).addTo(mapa).bindPopup("Destino");

    trazarRutaInteligente();
});

document.getElementById("btn-limpiar-ruta").addEventListener("click", () => {
    puntoDestino = null;
    barreraEnConsulta = null;
    if (marcadorDestino) mapa.removeLayer(marcadorDestino);
    if (lineaRuta) mapa.removeLayer(lineaRuta);
    marcadorDestino = null;
    lineaRuta = null;
    document.getElementById("info-ruta").innerHTML = "";
    document.getElementById("tarjeta-pregunta").classList.add("d-none");
});

async function cargarReportes() {
    try {
        const res = await fetch(`${API_URL}/reportes`);
        const datos = await res.json();
        reportesActuales = datos;

        capaReportes.clearLayers();
        datos.forEach((r) => {
            const marcador = L.circleMarker([r.latitud, r.longitud], {
                radius: 7,
                color: r.severidad === "alta" ? "#dc3545" : (r.severidad === "media" ? "#fd7e14" : "#0d6efd"),
                fillOpacity: 0.85
            }).bindPopup(`<b>${r.tipo_barrera}</b> (${r.severidad})<br>${r.descripcion}`);

            capaReportes.addLayer(marcador);
        });
    } catch (err) {
        console.error("Error cargando reportes:", err);
    }
}

document.getElementById("form-reporte").addEventListener("submit", async (e) => {
    e.preventDefault();

    const payload = {
        tipo_barrera: document.getElementById("tipo_barrera").value,
        severidad: document.getElementById("severidad").value,
        descripcion: document.getElementById("descripcion").value.trim(),
        latitud: parseFloat(document.getElementById("latitud").value),
        longitud: parseFloat(document.getElementById("longitud").value)
    };

    const res = await fetch(`${API_URL}/reportes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });

    if (res.ok) {
        document.getElementById("descripcion").value = "";
        if (marcadorTemporal) {
            mapa.removeLayer(marcadorTemporal);
            marcadorTemporal = null;
        }
        cerrarModalReporte();
        await cargarReportes();

        // Si se reportó cerca de la posición actual, hacer pregunta inteligente
        const base = puntoOrigen || FALLBACK_UTS;
        const dist = distanciaMetros(base.lat, base.lng, payload.latitud, payload.longitud);
        if (dist <= 30) {
            preguntarSiEstaEnfrente(payload);
        } else {
            hablar("Reporte guardado.");
        }

        if (puntoDestino) {
            await trazarRutaInteligente(payload.severidad === "alta" ? payload : null);
        }
    }
});

obtenerUbicacionGPS(false);
cargarReportes();