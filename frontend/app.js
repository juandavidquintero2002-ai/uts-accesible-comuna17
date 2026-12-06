const API_URL = (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://127.0.0.1:8000"
    : "https://TU-SERVICIO.onrender.com"; // Reemplazaremos esto con tu URL real de Render

// Centrado inicial en el sector UTS / Ciudadela Real de Minas (Comuna 17, Bucaramanga)
const mapa = L.map("mapa").setView([7.1065, -73.1215], 16);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
}).addTo(mapa);

let marcadorTemporal = null;
const capaReportes = L.layerGroup().addTo(mapa);

mapa.on("click", (e) => {
    const { lat, lng } = e.latlng;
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

async function cargarReportes() {
    const res = await fetch(`${API_URL}/reportes`);
    const datos = await res.json();

    capaReportes.clearLayers();
    const lista = document.getElementById("lista-reportes");
    lista.innerHTML = "";
    document.getElementById("contador-reportes").textContent = datos.length;

    datos.forEach((r) => {
        const marcador = L.marker([r.latitud, r.longitud])
            .bindPopup(`<b>${r.tipo_barrera}</b> (${r.severidad})<br>${r.descripcion}`);
        capaReportes.addLayer(marcador);

        const item = document.createElement("li");
        item.className = "list-group-item px-0 py-1";
        item.textContent = `${r.tipo_barrera} [${r.severidad}]: ${r.descripcion}`;
        lista.appendChild(item);
    });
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

cargarReportes();