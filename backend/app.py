from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from datetime import datetime
from database import get_connection, init_db

app = FastAPI(title="API Enrutamiento Accesible - Comuna 17 UTS")

# Permitir peticiones desde el frontend local
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Inicializar base de datos al arrancar
init_db()

class ReporteCreate(BaseModel):
    tipo_barrera: str      # Ej: "anden_danado", "sin_rampa", "obstaculo", "pendiente_alta"
    descripcion: str
    severidad: str         # "baja", "media", "alta"
    latitud: float
    longitud: float

@app.get("/")
def inicio():
    return {"mensaje": "API UTS Accesible operativa - Comuna 17 Bucaramanga"}

@app.post("/reportes")
def crear_reporte(reporte: ReporteCreate):
    conn = get_connection()
    cursor = conn.cursor()
    fecha = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute("""
        INSERT INTO reportes (tipo_barrera, descripcion, severidad, latitud, longitud, fecha_creacion)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (reporte.tipo_barrera, reporte.descripcion, reporte.severidad, reporte.latitud, reporte.longitud, fecha))
    conn.commit()
    nuevo_id = cursor.lastrowid
    conn.close()
    return {"id": nuevo_id, "mensaje": "Reporte registrado con éxito"}

@app.get("/reportes")
def listar_reportes():
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM reportes WHERE estado = 'activo' ORDER BY id DESC")
    filas = [dict(row) for row in cursor.fetchall()]
    conn.close()
    return filas