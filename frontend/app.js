const API_URL = (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ? "http://127.0.0.1:8000"
    : "https://uts-accesible-api.onrender.com";

// Respaldo sector UTS / Comuna 17
const FALLBACK_UTS = { lat: 7.1065, lng: -73.1215 };
const UMBRAL_AJUSTE_VIA_METROS = 25;
const UMBRAL_DESCARTE_METROS = 65;

const mapa = L.map("mapa").setView([FALLBACK_UTS.lat, FALLBACK_UTS.lng], 16);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
}).addTo(mapa);

let marcadorTemporal = null;
let marcadorOrigen = null;
let circuloPrecision = null;
let marcadorDestino = null;
let lineaRuta = null;
let puntoOrigen = null;
let puntoDestino = null;
let ultimaPrecisionValida = null;
let watchId = null;
let seguimientoActivo = false;
let modoSeleccionPunto = "destino";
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

const btnToggleVoz = document.getElementById("btn-toggle-voz");
if (btnToggleVoz) {
    btnToggleVoz.addEventListener("click", (e) => {
        vozActiva = !vozActiva;
        e.target.textContent = vozActiva ? "Voz IA: ON" : "Voz IA: OFF";
        if (vozActiva) hablar("Voz activada.");
        else if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    });
}

// Cajita flotante exclusiva para reportar barreras en andenes
const modalReporte = document.getElementById("modal-reporte");

function abrirModalReporte(lat = null, lng = null) {
    if (!modalReporte) return;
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
    if (!modalReporte) return;
    modalReporte.classList.add("d-none");
}

const btnAbrirReporte = document.getElementById("btn-abrir-reporte");
if (btnAbrirReporte) {
    btnAbrirReporte.addEventListener("click", () => abrirModalReporte());
}

const btnCerrarReporte = document.getElementById("btn-cerrar-reporte");
if (btnCerrarReporte) {
    btnCerrarReporte.addEventListener("click", cerrarModalReporte);
}

const btnUsarUbicacionReporte = document.getElementById("btn-usar-ubicacion-reporte");
if (btnUsarUbicacionReporte) {
    btnUsarUbicacionReporte.addEventListener("click", () => {
        const base = puntoOrigen || FALLBACK_UTS;
        document.getElementById("latitud").value = base.lat.toFixed(6);
        document.getElementById("longitud").value = base.lng.toFixed(6);
    });
}

function actualizarCirculoPrecision(lat, lng, accuracy) {
    if (circuloPrecision) {
        mapa.removeLayer(circuloPrecision);
        circuloPrecision = null;
    }
    if (accuracy && accuracy > 0 && accuracy <= 120) {
        circuloPrecision = L.circle([lat, lng], {
            radius: Math.min(accuracy, 80),
            color: "#198754",
            fillColor: "#198754",
            fillOpacity: 0.12,
            weight: 1
        }).addTo(mapa);
    }
}

// Ajusta una coordenada al tramo peatonal / andén más cercano en OSRM
async function ajustarAAndenOViaPeatonal(lat, lng) {
    try {
        const url = `https://routing.openstreetmap.de/routed-foot/nearest/v1/foot/${lng},${lat}?number=1`;
        const res = await fetch(url);
        const data = await res.json();
        if (data.waypoints && data.waypoints.length > 0) {
            const [adjLng, adjLat] = data.waypoints[0].location;
            const nombreAnden = data.waypoints[0].name || "andén / cuadra peatonal";
            return { lat: adjLat, lng: adjLng, nombreAnden, ajustado: true };
        }
    } catch (err) {
        console.warn("No se pudo ajustar al andén cercano:", err);
    }
    return { lat, lng, nombreAnden: "andén", ajustado: false };
}

async function fijarOrigenManual(lat, lng, centrarMapa = false) {
    detenerSeguimientoMovil();
    if (circuloPrecision) {
        mapa.removeLayer(circuloPrecision);
        circuloPrecision = null;
    }

    const anden = await ajustarAAndenOViaPeatonal(lat, lng);
    puntoOrigen = { lat: Number(anden.lat), lng: Number(anden.lng) };
    if (marcadorOrigen) mapa.removeLayer(marcadorOrigen);

    marcadorOrigen = L.circleMarker([puntoOrigen.lat, puntoOrigen.lng], {
        radius: 8,
        color: "#198754",
        fillColor: "#198754",
        fillOpacity: 0.92
    }).addTo(mapa).bindPopup(`Origen en andén (${anden.nombreAnden})`);

    const estadoOrigen = document.getElementById("estado-origen");
    const bannerRuta = document.getElementById("banner-ruta");
    if (estadoOrigen) {
        estadoOrigen.textContent = `Origen en andén: ${anden.nombreAnden}`;
    }
    if (bannerRuta) bannerRuta.classList.remove("d-none");

    if (centrarMapa) {
        mapa.setView([puntoOrigen.lat, puntoOrigen.lng], 17);
    }

    if (puntoDestino) {
        trazarRutaInteligente();
    }
}

async function fijarDestinoManual(lat, lng) {
    const anden = await ajustarAAndenOViaPeatonal(lat, lng);
    puntoDestino = { lat: Number(anden.lat), lng: Number(anden.lng) };
    if (marcadorDestino) mapa.removeLayer(marcadorDestino);

    marcadorDestino = L.circleMarker([puntoDestino.lat, puntoDestino.lng], {
        radius: 8,
        color: "#0d6efd",
        fillColor: "#0d6efd",
        fillOpacity: 0.92
    }).addTo(mapa).bindPopup(`Destino en andén (${anden.nombreAnden})`);

    if (!puntoOrigen) {
        await fijarOrigenManual(FALLBACK_UTS.lat, FALLBACK_UTS.lng, false);
    }

    trazarRutaInteligente();
}

async function procesarLecturaMovil(pos, centrarMapa = true) {
    const { latitude, longitude, accuracy } = pos.coords;

    if (puntoOrigen && ultimaPrecisionValida && accuracy > UMBRAL_DESCARTE_METROS && accuracy > ultimaPrecisionValida * 2) {
        return;
    }

    let latFinal = latitude;
    let lngFinal = longitude;
    let etiqueta = `Andén/GPS (±${Math.round(accuracy || 15)}m)`;

    if (!accuracy || accuracy > UMBRAL_AJUSTE_VIA_METROS) {
        const anden = await ajustarAAndenOViaPeatonal(latitude, longitude);
        if (anden.ajustado) {
            latFinal = anden.lat;
            lngFinal = anden.lng;
            etiqueta = `${anden.nombreAnden} (±${Math.round(accuracy || 30)}m)`;
        }
    }

    ultimaPrecisionValida = accuracy || 20;
    const movimientoMetros = puntoOrigen
        ? distanciaMetros(puntoOrigen.lat, puntoOrigen.lng, latFinal, lngFinal)
        : Infinity;

    puntoOrigen = { lat: latFinal, lng: lngFinal };
    if (marcadorOrigen) mapa.removeLayer(marcadorOrigen);

    marcadorOrigen = L.circleMarker([puntoOrigen.lat, puntoOrigen.lng], {
        radius: 9,
        color: "#198754",
        fillColor: "#20c997",
        fillOpacity: 0.95
    }).addTo(mapa).bindPopup(`Tu posición en andén: ${etiqueta}`);

    actualizarCirculoPrecision(puntoOrigen.lat, puntoOrigen.lng, accuracy);

    const estadoOrigen = document.getElementById("estado-origen");
    const bannerRuta = document.getElementById("banner-ruta");
    if (estadoOrigen) estadoOrigen.textContent = `En movimiento: ${etiqueta}`;
    if (bannerRuta) bannerRuta.classList.remove("d-none");

    if (centrarMapa) {
        mapa.panTo([puntoOrigen.lat, puntoOrigen.lng], { animate: true });
    }

    const cercana = reportesActuales
        .map((r) => ({ ...r, distancia: Math.round(distanciaMetros(puntoOrigen.lat, puntoOrigen.lng, r.latitud, r.longitud)) }))
        .find((r) => r.distancia <= 25);

    if (cercana && !barreraEnConsulta) {
        preguntarSiEstaEnfrente(cercana);
    }

    if (puntoDestino && movimientoMetros >= 12) {
        trazarRutaInteligente();
    }
}

function iniciarSeguimientoMovil() {
    const estadoOrigen = document.getElementById("estado-origen");
    const bannerRuta = document.getElementById("banner-ruta");
    if (bannerRuta) bannerRuta.classList.remove("d-none");

    if (!navigator.geolocation) {
        if (estadoOrigen) estadoOrigen.textContent = "GPS no disponible; marca el andén en el mapa";
        return;
    }

    detenerSeguimientoMovil();
    seguimientoActivo = true;
    if (estadoOrigen) estadoOrigen.textContent = "Iniciando GPS peatonal en movimiento...";

    watchId = navigator.geolocation.watchPosition(
        (pos) => procesarLecturaMovil(pos, true),
        async () => {
            if (!puntoOrigen) {
                await fijarOrigenManual(FALLBACK_UTS.lat, FALLBACK_UTS.lng, true);
            }
            if (estadoOrigen) {
                estadoOrigen.textContent = "Sin señal GPS precisa; toca el andén en el mapa";
            }
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 6000 }
    );
}

function detenerSeguimientoMovil() {
    seguimientoActivo = false;
    if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
}

const btnRefrescarGps = document.getElementById("btn-refrescar-gps");
if (btnRefrescarGps) {
    btnRefrescarGps.addEventListener("click", () => {
        if (seguimientoActivo) {
            detenerSeguimientoMovil();
            hablar("Seguimiento GPS pausado. Puedes marcar origen y destino en los andenes.");
            const estadoOrigen = document.getElementById("estado-origen");
            if (estadoOrigen && puntoOrigen) {
                estadoOrigen.textContent = `Origen fijo (${puntoOrigen.lat.toFixed(5)}, ${puntoOrigen.lng.toFixed(5)})`;
            }
        } else {
            iniciarSeguimientoMovil();
        }
    });
}

document.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
    if (e.key.toLowerCase() === "o") {
        modoSeleccionPunto = "origen";
        hablar("Haz clic sobre el andén para fijar el origen.");
    } else if (e.key.toLowerCase() === "d") {
        modoSeleccionPunto = "destino";
        hablar("Haz clic sobre el andén para fijar el destino.");
    }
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

function distanciaMinimaABarrera(coordenadasRuta, barrera) {
    let minDist = Infinity;
    for (let i = 0; i < coordenadasRuta.length; i++) {
        const [lat, lng] = coordenadasRuta[i];
        const d = distanciaMetros(lat, lng, barrera.latitud, barrera.longitud);
        if (d < minDist) minDist = d;
    }
    return minDist;
}

function buscarBarrerasCercanas(coordenadasRuta, umbralMetros = 25) {
    const cercanas = [];
    reportesActuales.forEach((rep) => {
        const minDist = distanciaMinimaABarrera(coordenadasRuta, rep);
        if (minDist <= umbralMetros) {
            cercanas.push({ ...rep, distancia: Math.round(minDist) });
        }
    });
    return cercanas;
}

function analizarTramosPeatonales(ruta) {
    const leg = ruta.legs && ruta.legs[0];
    const steps = (leg && leg.steps) || [];
    let metrosViaVehicularAmplia = 0;
    const viasVehiculares = new Set();

    steps.forEach((step) => {
        const nombre = (step.name || "").trim();
        const ref = (step.ref || "").trim();
        const etiqueta = `${nombre} ${ref}`.toLowerCase();
        const esViaPrincipal =
            etiqueta.includes("autopista") ||
            etiqueta.includes("avenida") ||
            etiqueta.includes("bulevar") ||
            etiqueta.includes("boulevard") ||
            etiqueta.includes("troncal") ||
            etiqueta.includes("vía rápida");

        if (esViaPrincipal && step.distance > 25) {
            metrosViaVehicularAmplia += step.distance;
            if (nombre) viasVehiculares.add(nombre);
        }
    });

    return {
        tieneTramoVehicular: metrosViaVehicularAmplia > 25,
        metrosViaVehicular: Math.round(metrosViaVehicularAmplia),
        viasVehiculares: Array.from(viasVehiculares)
    };
}

function preguntarSiEstaEnfrente(barrera) {
    const tarjeta = document.getElementById("tarjeta-pregunta");
    const texto = document.getElementById("texto-pregunta");
    if (!tarjeta || !texto) return;

    barreraEnConsulta = barrera;
    const preguntasPorTipo = {
        hueco: "¿El hueco en el andén se encuentra justo enfrente tuyo?",
        anden_danado: "¿El andén dañado está justo enfrente tuyo bloqueando el paso peatonal?",
        sin_rampa: "¿La ausencia de rampa está justo enfrente tuyo en el andén o cruce?",
        obstaculo: "¿El obstáculo en el andén está justo enfrente tuyo?",
        pendiente_alta: "¿La pendiente pronunciada en el andén o rampa está justo enfrente tuyo?"
    };

    texto.textContent = preguntasPorTipo[barrera.tipo_barrera] || "¿Esta barrera en el andén se encuentra justo enfrente tuyo?";
    tarjeta.classList.remove("d-none");
    hablar(texto.textContent);
}

const btnCerrarPregunta = document.getElementById("btn-cerrar-pregunta");
if (btnCerrarPregunta) {
    btnCerrarPregunta.addEventListener("click", () => {
        barreraEnConsulta = null;
        document.getElementById("tarjeta-pregunta").classList.add("d-none");
    });
}

const btnConfirmarCuidado = document.getElementById("btn-confirmar-cuidado");
if (btnConfirmarCuidado) {
    btnConfirmarCuidado.addEventListener("click", () => {
        document.getElementById("tarjeta-pregunta").classList.add("d-none");
        hablar("Entendido, avanza con precaución por el andén.");
    });
}

const btnConfirmarEnfrente = document.getElementById("btn-confirmar-enfrente");
if (btnConfirmarEnfrente) {
    btnConfirmarEnfrente.addEventListener("click", async () => {
        document.getElementById("tarjeta-pregunta").classList.add("d-none");
        if (!barreraEnConsulta) return;
        barreraEnConsulta.confirmadoEnfrente = true;
        hablar("Confirmado frente a ti en el andén. Buscando desvío peatonal por otra cuadra.");
        await trazarRutaInteligente(barreraEnConsulta);
    });
}

async function consultarOSRM(origen, destino, waypoint = null) {
    const coords = waypoint
        ? `${origen.lng},${origen.lat};${waypoint.lng},${waypoint.lat};${destino.lng},${destino.lat}`
        : `${origen.lng},${origen.lat};${destino.lng},${destino.lat}`;

    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coords}?overview=full&steps=true&geometries=geojson`;
    const res = await fetch(url);
    const data = await res.json();
    if (!data.routes || data.routes.length === 0) return null;
    return data.routes[0];
}

// Genera candidatos de desvío alrededor de la cuadra/manzana (~95m) para rodear la barrera peatonalmente
function generarCandidatosDesvioCuadra(barrera) {
    const deltaLat = 0.00085; // ~95m norte/sur (aprox. 1 cuadra)
    const deltaLng = 0.00085; // ~95m este/oeste (aprox. 1 cuadra)

    return [
        { lat: barrera.latitud + deltaLat, lng: barrera.longitud },
        { lat: barrera.latitud - deltaLat, lng: barrera.longitud },
        { lat: barrera.latitud, lng: barrera.longitud + deltaLng },
        { lat: barrera.latitud, lng: barrera.longitud - deltaLng }
    ];
}

async function buscarMejorDesvioPeatonal(origen, destino, barreraCritica, rutaBase) {
    const coordsBase = rutaBase.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const distBaseABarrera = distanciaMinimaABarrera(coordsBase, barreraCritica);
    const candidatos = generarCandidatosDesvioCuadra(barreraCritica);

    let mejorOpcion = null;

    for (const cand of candidatos) {
        const wp = await ajustarAAndenOViaPeatonal(cand.lat, cand.lng);
        const rutaCand = await consultarOSRM(origen, destino, wp);
        if (!rutaCand) continue;

        const coordsCand = rutaCand.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        const distCandABarrera = distanciaMinimaABarrera(coordsCand, barreraCritica);
        const barrerasCand = buscarBarrerasCercanas(coordsCand, 25);
        const tieneAlta = barrerasCand.some((b) => b.severidad === "alta" || b.confirmadoEnfrente);

        // Debe alejarse más de la barrera que la ruta original y no ser excesivamente más larga
        const mejoraDistanciaBarrera = distCandABarrera > Math.max(distBaseABarrera + 15, 28);
        const largoRazonable = rutaCand.distance <= rutaBase.distance * 2.1;

        if (mejoraDistanciaBarrera && largoRazonable) {
            const puntaje = distCandABarrera - (tieneAlta ? 40 : 0) - (rutaCand.distance - rutaBase.distance) * 0.15;
            if (!mejorOpcion || puntaje > mejorOpcion.puntaje) {
                mejorOpcion = {
                    ruta: rutaCand,
                    coords: coordsCand,
                    barreras: barrerasCand,
                    puntaje
                };
            }
        }
    }

    return mejorOpcion;
}

async function trazarRutaInteligente(barreraAEvitar = null) {
    if (!puntoOrigen || !puntoDestino) return;

    const banner = document.getElementById("banner-ruta");
    const infoBox = document.getElementById("info-ruta");
    if (banner) banner.classList.remove("d-none");
    if (infoBox) {
        infoBox.className = "small mt-1 alert alert-secondary p-2 mb-0";
        infoBox.textContent = "Calculando ruta peatonal por andenes...";
    }

    let ruta = await consultarOSRM(puntoOrigen, puntoDestino);
    if (!ruta) {
        if (infoBox) {
            infoBox.className = "small mt-1 alert alert-danger p-2 mb-0";
            infoBox.textContent = "No se encontró ruta peatonal disponible entre esos andenes.";
        }
        hablar("No se encontró una ruta peatonal disponible.");
        return;
    }

    let coordsLatLng = ruta.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    let barrerasCercanas = buscarBarrerasCercanas(coordsLatLng, 25);

    const barreraCritica = barreraAEvitar || barrerasCercanas.find(
        (b) => b.severidad === "alta" || b.confirmadoEnfrente
    );

    let seDesvio = false;
    let sinAlternativaSegura = false;

    if (barreraCritica) {
        const desvio = await buscarMejorDesvioPeatonal(puntoOrigen, puntoDestino, barreraCritica, ruta);
        if (desvio) {
            ruta = desvio.ruta;
            coordsLatLng = desvio.coords;
            barrerasCercanas = desvio.barreras;
            seDesvio = true;
        } else {
            sinAlternativaSegura = true;
        }
    }

    if (lineaRuta) mapa.removeLayer(lineaRuta);

    const analisisVia = analizarTramosPeatonales(ruta);
    const hayAlta = barrerasCercanas.some((b) => b.severidad === "alta" || b.confirmadoEnfrente) || sinAlternativaSegura;
    const zonaSaturada = barrerasCercanas.length >= 3;

    lineaRuta = L.polyline(coordsLatLng, {
        color: hayAlta ? "#dc3545" : (zonaSaturada || barrerasCercanas.length > 0 || analisisVia.tieneTramoVehicular ? "#fd7e14" : "#198754"),
        weight: 6,
        opacity: 0.88
    }).addTo(mapa);

    if (!seguimientoActivo) {
        mapa.fitBounds(lineaRuta.getBounds(), { padding: [35, 35] });
    }

    const km = (ruta.distance / 1000).toFixed(2);
    const min = Math.max(1, Math.round(ruta.duration / 60));

    let msgVoz = `Ruta peatonal por andenes: ${km} kilómetros, unos ${min} minutos a pie.`;
    if (seDesvio) {
        msgVoz += " Se calculó un desvío peatonal por otra cuadra para evitar la barrera.";
    } else if (sinAlternativaSegura) {
        msgVoz += " No hay desvío peatonal más seguro disponible; avanza con extrema precaución por el andén.";
    }
    if (analisisVia.tieneTramoVehicular) {
        msgVoz += ` Atención: tramo cerca de ${analisisVia.viasVehiculares.join(", ") || "vía principal"}; mantente en el andén.`;
    }
    if (zonaSaturada) {
        msgVoz += ` Precaución: hay ${barrerasCercanas.length} barreras reportadas en este sector, avanza con cuidado.`;
    } else if (barrerasCercanas.length > 0) {
        const primera = barrerasCercanas[0];
        msgVoz += ` Atención: ${primera.tipo_barrera} de severidad ${primera.severidad} a unos ${primera.distancia} metros.`;
    } else if (!seDesvio && !analisisVia.tieneTramoVehicular) {
        msgVoz += " Trayecto peatonal sin barreras reportadas cerca.";
    }

    hablar(msgVoz);

    if (infoBox) {
        const notaVehicular = analisisVia.tieneTramoVehicular
            ? `<div class="text-danger-emphasis"><strong>Tramo junto a vía principal (~${analisisVia.metrosViaVehicular}m):</strong> circula siempre por el andén o cruce peatonal.</div>`
            : `<div class="text-success-emphasis">Ruta peatonal por andenes y cuadras locales (sin sentido vehicular).</div>`;

        if (zonaSaturada || sinAlternativaSegura) {
            infoBox.className = "small mt-1 alert alert-danger p-2 mb-0";
            const notaRiesgo = sinAlternativaSegura ? "<em>Sin desvío alternativo más seguro:</em> avanza con extrema precaución.<br>" : "";
            const notaSat = zonaSaturada ? `<strong>Zona saturada (${barrerasCercanas.length} reportes):</strong> avanza con mucho cuidado.<br>` : "";
            infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min a pie)${notaVehicular}${notaRiesgo}${notaSat}`;
        } else if (barrerasCercanas.length > 0 || seDesvio || analisisVia.tieneTramoVehicular) {
            infoBox.className = "small mt-1 alert alert-warning p-2 mb-0";
            const extraDesvio = seDesvio ? "<em>Desvío peatonal aplicado por otra cuadra.</em><br>" : "";
            const detalle = barrerasCercanas.map((b) => `• ${b.tipo_barrera} (${b.severidad}, ~${b.distancia}m)`).join("<br>");
            infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min a pie)${notaVehicular}${extraDesvio}${detalle}`;
        } else {
            infoBox.className = "small mt-1 alert alert-success p-2 mb-0";
            infoBox.innerHTML = `<strong>${km} km</strong> (~${min} min a pie)${notaVehicular}Sin barreras reportadas cerca del andén.`;
        }
    }

    const cercanaAlOrigen = barrerasCercanas.find((b) => b.distancia <= 25);
    if (cercanaAlOrigen) {
        preguntarSiEstaEnfrente(cercanaAlOrigen);
    }
}

mapa.on("click", async (e) => {
    const { lat, lng } = e.latlng;

    if (modalReporte && !modalReporte.classList.contains("d-none")) {
        const anden = await ajustarAAndenOViaPeatonal(lat, lng);
        document.getElementById("latitud").value = anden.lat.toFixed(6);
        document.getElementById("longitud").value = anden.lng.toFixed(6);
        if (marcadorTemporal) mapa.removeLayer(marcadorTemporal);
        marcadorTemporal = L.circleMarker([anden.lat, anden.lng], { radius: 8, color: "#dc3545" })
            .addTo(mapa)
            .bindPopup("Punto en andén para reporte")
            .openPopup();
        return;
    }

    if (modoSeleccionPunto === "origen") {
        await fijarOrigenManual(lat, lng, false);
        modoSeleccionPunto = "destino";
        return;
    }

    if (!puntoOrigen) {
        await fijarOrigenManual(lat, lng, false);
        return;
    }

    await fijarDestinoManual(lat, lng);
});

const btnLimpiarRuta = document.getElementById("btn-limpiar-ruta");
if (btnLimpiarRuta) {
    btnLimpiarRuta.addEventListener("click", () => {
        puntoDestino = null;
        barreraEnConsulta = null;
        modoSeleccionPunto = "origen";
        if (marcadorDestino) mapa.removeLayer(marcadorDestino);
        if (lineaRuta) mapa.removeLayer(lineaRuta);
        marcadorDestino = null;
        lineaRuta = null;
        const infoBox = document.getElementById("info-ruta");
        const tarjeta = document.getElementById("tarjeta-pregunta");
        if (infoBox) infoBox.innerHTML = "1er clic en el andén: fija <b>Origen</b>. 2do clic: fija <b>Destino</b>.";
        if (tarjeta) tarjeta.classList.add("d-none");
    });
}

async function cargarReportes() {
    try {
        const res = await fetch(`${API_URL}/reportes`);
        const datos = await res.json();
        reportesActuales = datos;

        const contador = document.getElementById("contador-reportes");
        const lista = document.getElementById("lista-reportes");
        if (contador) contador.textContent = datos.length;
        if (lista) lista.innerHTML = "";

        capaReportes.clearLayers();
        datos.forEach((r) => {
            const marcador = L.circleMarker([r.latitud, r.longitud], {
                radius: 7,
                color: r.severidad === "alta" ? "#dc3545" : (r.severidad === "media" ? "#fd7e14" : "#0d6efd"),
                fillOpacity: 0.85
            }).bindPopup(`<b>${r.tipo_barrera}</b> (${r.severidad})<br>${r.descripcion}`);

            capaReportes.addLayer(marcador);

            if (lista) {
                const item = document.createElement("li");
                item.className = "list-group-item px-0 py-1";
                item.textContent = `${r.tipo_barrera} [${r.severidad}]: ${r.descripcion}`;
                lista.appendChild(item);
            }
        });
    } catch (err) {
        console.error("Error cargando reportes:", err);
    }
}

const formReporte = document.getElementById("form-reporte");
if (formReporte) {
    formReporte.addEventListener("submit", async (e) => {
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

            const base = puntoOrigen || FALLBACK_UTS;
            const dist = distanciaMetros(base.lat, base.lng, payload.latitud, payload.longitud);
            if (dist <= 30) {
                preguntarSiEstaEnfrente(payload);
            } else {
                hablar("Reporte guardado en el andén.");
            }

            if (puntoDestino) {
                await trazarRutaInteligente(payload.severidad === "alta" ? payload : null);
            }
        }
    });
}

// --- Lógica del Chat bot (F-DC-124) ---
const modalChatbot = document.getElementById("modal-chatbot");
const contenedorMensajes = document.getElementById("mensajes-chatbot");

function agregarMensajeChat(autor, texto, leerEnVoz = true) {
    if (!contenedorMensajes) return;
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

const btnAbrirChatbot = document.getElementById("btn-abrir-chatbot");
if (btnAbrirChatbot && modalChatbot) {
    btnAbrirChatbot.addEventListener("click", () => {
        modalChatbot.classList.remove("d-none");
        if (contenedorMensajes && contenedorMensajes.children.length === 0) {
            agregarMensajeChat(
                "Bot",
                "Hola, soy el asistente de UTS Accesible. Las rutas son peatonales por andenes: en la web marca <b>origen</b> y <b>destino</b> con clics; en celular usa el seguimiento GPS."
            );
        }
    });
}

const btnCerrarChatbot = document.getElementById("btn-cerrar-chatbot");
if (btnCerrarChatbot && modalChatbot) {
    btnCerrarChatbot.addEventListener("click", () => modalChatbot.classList.add("d-none"));
}

async function responderChatBot(textoUsuario) {
    const limpia = textoUsuario.trim();
    if (!limpia) return;
    agregarMensajeChat("Tú", limpia, false);

    const q = limpia.toLowerCase();

    if (q.includes("reporte") || q.includes("peligro") || q.includes("barrera") || q.includes("hueco")) {
        if (!reportesActuales.length) {
            agregarMensajeChat("Bot", "Por ahora no hay reportes activos en los andenes de la Comuna 17.");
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
            await fijarOrigenManual(FALLBACK_UTS.lat, FALLBACK_UTS.lng, false);
        }
        await fijarDestinoManual(FALLBACK_UTS.lat + 0.0012, FALLBACK_UTS.lng + 0.0010);
        agregarMensajeChat("Bot", "Calculando ruta peatonal por andenes hacia el sector UTS...");
        return;
    }

    if (q.includes("reportar")) {
        abrirModalReporte();
        agregarMensajeChat("Bot", "Abrí el cuadro de reporte. Marca el punto en el andén y guarda la barrera.");
        return;
    }

    agregarMensajeChat(
        "Bot",
        "Puedo mostrarte los <b>reportes</b> en andenes, trazar una <b>ruta a UTS</b> o abrir el formulario para <b>reportar</b> una barrera."
    );
}

const formChatbot = document.getElementById("form-chatbot");
if (formChatbot) {
    formChatbot.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = document.getElementById("input-chatbot");
        const texto = input.value;
        input.value = "";
        await responderChatBot(texto);
    });
}

document.querySelectorAll(".chip-chat").forEach((btn) => {
    btn.addEventListener("click", () => {
        if (modalChatbot) modalChatbot.classList.remove("d-none");
        responderChatBot(btn.dataset.msg);
    });
});

const esDispositivoMovil = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
if (esDispositivoMovil) {
    iniciarSeguimientoMovil();
} else {
    const bannerRuta = document.getElementById("banner-ruta");
    const estadoOrigen = document.getElementById("estado-origen");
    const infoBox = document.getElementById("info-ruta");
    if (bannerRuta) bannerRuta.classList.remove("d-none");
    if (estadoOrigen) estadoOrigen.textContent = "Modo manual peatonal: marca origen y destino en los andenes";
    if (infoBox) infoBox.innerHTML = "1er clic: <b>Origen</b> · 2do clic: <b>Destino</b> (desvíos peatonales por cuadra).";
}

cargarReportes();