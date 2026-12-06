const API_URL = (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://127.0.0.1:8000"
    : "https://uts-accesible-api.onrender.com";

// Coordenada de respaldo sector UTS / Comuna 17 si el GPS no está disponible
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

const capaReportes = L.layerGroup().addTo(mapa);

function obtenerModoActual() {
    return document.querySelector('input[name="modoMapa"]:checked').value;
}

function alternarPaneles() {
    const modo = obtenerModoActual();
    const panelRuta = document.getElementById("panel-ruta");
    const formReporte = document.getElementById("form-reporte");

    if (modo === "ruta") {
        panelRuta.classList.remove("d-none");
        formReporte.classList.add("d-none");
        if (!puntoOrigen) {
            obtenerUbicacionGPS(false);
        }
    } else {
        panelRuta.classList.add("d-none");
        formReporte.classList.remove("d-none");
    }
}

document.querySelectorAll('input[name="modoMapa"]').forEach((radio) => {
    radio.addEventListener("change", alternarPaneles);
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

    document.getElementById("texto-origen").textContent = etiqueta;
}

function obtenerUbicacionGPS(centrarMapa = true) {
    const textoOrigen = document.getElementById("texto-origen");
    textoOrigen.textContent = "Buscando GPS...";

    if (!navigator.geolocation) {
        fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS (sin GPS)");
        return;
    }

    let resuelto = false;
    const temporizadorRespaldo = setTimeout(() => {
        if (!resuelto) {
            resuelto = true;
            fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS (respaldo rápido)");
        }
    }, 3500);

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            if (resuelto) return;
            resuelto = true;
            clearTimeout(temporizadorRespaldo);
            const { latitude, longitude } = pos.coords;
            fijarOrigen(latitude, longitude, `GPS (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`);
            if (centrarMapa) {
                mapa.setView([latitude, longitude], 17);
            }
            if (puntoDestino) {
                calcularRutaPeatonal();
            }
        },
        () => {
            if (resuelto) return;
            resuelto = true;
            clearTimeout(temporizadorRespaldo);
            fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS (GPS no habilitado)");
        },
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 3000 }
    );
}

function fijarDestinoYCalcular(lat, lng) {
    puntoDestino = { lat: Number(lat), lng: Number(lng) };
    if (marcadorDestino) mapa.removeLayer(marcadorDestino);

    marcadorDestino = L.circleMarker([puntoDestino.lat, puntoDestino.lng], {
        radius: 8,
        color: "#0d6efd",
        fillColor: "#0d6efd",
        fillOpacity: 0.9
    }).addTo(mapa).bindPopup("Destino seleccionado");

    document.getElementById("texto-destino").textContent =
        `${puntoDestino.lat.toFixed(5)}, ${puntoDestino.lng.toFixed(5)}`;

    if (!puntoOrigen) {
        fijarOrigen(FALLBACK_UTS.lat, FALLBACK_UTS.lng, "Sector UTS (referencia)");
    }

    calcularRutaPeatonal();
}

mapa.on("click", (e) => {
    const { lat, lng } = e.latlng;

    if (obtenerModoActual() === "ruta") {
        fijarDestinoYCalcular(lat, lng);
        return;
    }

    document.getElementById("latitud").value = lat.toFixed(6);
    document.getElementById("longitud").value = lng.toFixed(6);

    if (marcadorTemporal) {
        mapa.removeLayer(marcadorTemporal);
    }
    marcadorTemporal = L.circleMarker([lat, lng], { radius: 8, color: "#dc3545" })
        .addTo(mapa)
        .bindPopup("Punto seleccionado para reporte")
        .openPopup();
});

document.getElementById("btn-actualizar-gps").addEventListener("click", () => {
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

async function calcularRutaPeatonal() {
    const infoBox = document.getElementById("info-ruta");
    infoBox.classList.remove("d-none");

    if (!puntoOrigen || !puntoDestino) {
        infoBox.className = "small mt-2 alert alert-warning p-2 mb-0";
        infoBox.textContent = "Toca o haz clic en el mapa para fijar el destino.";
        return;
    }

    infoBox.className = "small mt-2 alert alert-secondary p-2 mb-0";
    infoBox.textContent = "Calculando ruta peatonal...";

    try {
        const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${puntoOrigen.lng},${puntoOrigen.lat};${puntoDestino.lng},${puntoDestino.lat}?overview=full&geometries=geojson`;
        const res = await fetch(url);
        const data = await res.json();

        if (!data.routes || data.routes.length === 0) {
            infoBox.className = "small mt-2 alert alert-danger p-2 mb-0";
            infoBox.textContent = "No se encontró una ruta peatonal hacia ese punto.";
            return;
        }

        const ruta = data.routes[0];
        const coordsLatLng = ruta.geometry.coordinates.map(([lng, lat]) => [lat, lng]);

        if (lineaRuta) mapa.removeLayer(lineaRuta);

        const barrerasCercanas = buscarBarrerasCercanas(coordsLatLng, 35);
        const hayCritica = barrerasCercanas.some((b) => b.severidad === "alta" || b.severidad === "media");

        lineaRuta = L.polyline(coordsLatLng, {
            color: hayCritica ? "#dc3545" : "#198754",
            weight: 6,
            opacity: 0.85
        }).addTo(mapa);

        mapa.fitBounds(lineaRuta.getBounds(), { padding: [30, 30] });

        const distanciaKm = (ruta.distance / 1000).toFixed(2);
        const minutos = Math.max(1, Math.round(ruta.duration / 60));

        if (barrerasCercanas.length > 0) {
            infoBox.className = "small mt-2 alert alert-warning p-2 mb-0";
            const detalle = barrerasCercanas
                .map((b) => `• ${b.tipo_barrera} (${b.severidad}, ~${b.distancia}m)`)
                .join("<br>");
            infoBox.innerHTML = `<strong>${distanciaKm} km</strong> (~${minutos} min a pie)<br><strong>Barreras cerca de la ruta:</strong><br>${detalle}`;
        } else {
            infoBox.className = "small mt-2 alert alert-success p-2 mb-0";
            infoBox.innerHTML = `<strong>${distanciaKm} km</strong> (~${minutos} min a pie)<br>Sin barreras reportadas cerca del trayecto.`;
        }
    } catch (err) {
        console.error("Error calculando ruta:", err);
        infoBox.className = "small mt-2 alert alert-danger p-2 mb-0";
        infoBox.textContent = "Error al consultar el servicio de rutas de OpenStreetMap.";
    }
}

document.getElementById("btn-limpiar-ruta").addEventListener("click", () => {
    puntoDestino = null;
    if (marcadorDestino) mapa.removeLayer(marcadorDestino);
    if (lineaRuta) mapa.removeLayer(lineaRuta);
    marcadorDestino = null;
    lineaRuta = null;
    document.getElementById("texto-destino").textContent = "Toca o haz clic en el mapa";
    const infoBox = document.getElementById("info-ruta");
    infoBox.className = "small mt-2 d-none";
    infoBox.textContent = "";
});

async function cargarReportes() {
    try {
        const res = await fetch(`${API_URL}/reportes`);
        const datos = await res.json();
        reportesActuales = datos;

        capaReportes.clearLayers();
        const lista = document.getElementById("lista-reportes");
        lista.innerHTML = "";
        document.getElementById("contador-reportes").textContent = datos.length;

        datos.forEach((r) => {
            const marcador = L.circleMarker([r.latitud, r.longitud], {
                radius: 7,
                color: r.severidad === "alta" ? "#dc3545" : (r.severidad === "media" ? "#fd7e14" : "#0d6efd"),
                fillOpacity: 0.8
            }).bindPopup(`<b>${r.tipo_barrera}</b> (${r.severidad})<br>${r.descripcion}`);

            capaReportes.addLayer(marcador);

            const item = document.createElement("li");
            item.className = "list-group-item px-0 py-1";
            item.textContent = `${r.tipo_barrera} [${r.severidad}]: ${r.descripcion}`;
            lista.appendChild(item);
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
        await cargarReportes();
    }
});

alternarPaneles();
cargarReportes();